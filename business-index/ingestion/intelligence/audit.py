"""Local, append-only evidence store. Never mutate the publisher export."""
import csv, hashlib, html, itertools, json, os, re, sqlite3, sys
from collections import Counter, defaultdict
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.parse import urlsplit
ROOT=Path(__file__).resolve().parent
_CANONICAL_PRIVATE=(ROOT/'private').resolve()
def get_private_dir():
    return Path(os.environ['SENTINEL_PRIVATE_DIR']).resolve() if os.environ.get('SENTINEL_PRIVATE_DIR') else _CANONICAL_PRIVATE
PRIVATE=get_private_dir()
RULES=json.loads((ROOT/'templates.json').read_text(encoding='utf-8-sig'))
FIELDS='name parent franchise establishment address suite phone website coordinates industry hours status historical social imagery'.split()
CITIES={'Ocala','Silver Springs','Belleview','Summerfield'}
def now(): return datetime.now(timezone.utc).isoformat(timespec='seconds')
def pack(x): return json.dumps(x,ensure_ascii=False,sort_keys=True,separators=(',',':'))
def digest(x): return hashlib.sha256(x if isinstance(x,bytes) else pack(x).encode()).hexdigest()
def key(s): return ' '.join(re.findall('[a-z0-9]+',str(s or '').casefold()))
def phone(s): return re.sub(r'\D','',s or '')[-10:]
def namekey(s): return re.sub(r' (inc|llc|corp|company|pllc|l l c)$','',key(s))
def street(s):
    d=dict(street='st',avenue='ave',boulevard='blvd',road='rd',drive='dr',suite='ste',highway='hwy',lane='ln',court='ct',north='n',south='s',east='e',west='w')
    return ' '.join(d.get(x,x) for x in key(s).split())
def template(s):
    if s in OVERRIDES: return OVERRIDES[s]
    return next((k for k,(rule,_) in RULES.items() if re.search(rule,s,re.I)), 'general')
OVERRIDES=json.loads((ROOT/'industry-overrides.json').read_text(encoding='utf-8-sig')) if (ROOT/'industry-overrides.json').exists() else {}
def connect(folder=None, *, readonly=False):
    folder=Path(folder).resolve() if folder is not None else get_private_dir()
    if os.environ.get('SENTINEL_TEST_MODE')=='1' and not readonly and folder==_CANONICAL_PRIVATE:
        raise RuntimeError('Refusing read-write connection to canonical private database in SENTINEL_TEST_MODE')
    if readonly:
        c=sqlite3.connect((folder/'evidence.sqlite').as_uri()+'?mode=ro&immutable=1',uri=True,timeout=10)
        c.row_factory=sqlite3.Row
        c.execute('PRAGMA busy_timeout=10000')
        c.execute('PRAGMA foreign_keys=ON')
        return c
    folder.mkdir(exist_ok=True,parents=True)
    c=sqlite3.connect(folder/'evidence.sqlite',timeout=10)
    c.execute('PRAGMA foreign_keys=ON')
    c.execute('PRAGMA busy_timeout=10000')
    c.row_factory=sqlite3.Row
    c.executescript("""
    pragma journal_mode=WAL;
    pragma cache_size=-98304;
    create table if not exists originals(id text primary key,sha text,source text,data text,created text);
    create table if not exists facts(seq integer primary key,id text,field text,value text,source text,ref text,confidence real,observed text,verified text,kind text,fingerprint text unique);
    create index if not exists factid on facts(id,field,seq);
    create table if not exists issues(id text,field text,reason text,priority integer,detail text,seen text,resolved text,primary key(id,field,reason));
    create table if not exists pairs(a text,b text,reason text,score real,primary key(a,b));
    create table if not exists jobs(id text primary key,url text,due text,attempts integer default 0,last_http integer,etag text,signature text,checked text);
    create table if not exists events(seq integer primary key,at text,task text,id text,result text,cost real default 0);
    create table if not exists imports(sha text primary key,source text,at text);
    create table if not exists match_reviews(seq integer primary key, observed text not null, action text not null check(action in ('merge','separate','flag','undo')), a text not null,b text not null,note text not null,undone_seq integer unique references match_reviews(seq),prior_link text);
    create table if not exists identity_links(a text,b text,reason text,first_seen text,last_seen text,active integer,primary key(a,b));
    create table if not exists media(sha text primary key,id text,path text,license text,source text,credit text,expires text,kind text,checked text,ok integer);
    """)
    return c
def event(c,task,i,result): c.execute('insert into events(at,task,id,result) values(?,?,?,?)',(now(),task,i,result))
def issue(c,i,f,reason,priority,detail=''):
    c.execute("""insert into issues values(?,?,?,?,?,?,null) on conflict(id,field,reason)
    do update set detail=excluded.detail,seen=excluded.seen,resolved=null,priority=excluded.priority""",(i,f,reason,priority,str(detail)[:900],now()))
def fact(c,i,f,v,source,ref,confidence,kind='candidate',observed=None,verified=None):
    sig=digest([i,f,v,source,ref,kind,verified[:10] if verified else None])
    return c.execute('insert or ignore into facts(id,field,value,source,ref,confidence,observed,verified,kind,fingerprint) values(?,?,?,?,?,?,?,?,?,?)',
        (i,f,pack(v),source,ref,confidence,observed or now(),verified,kind,sig)).rowcount
def originals(c):
    return {r['id']:json.loads(r['data']) for r in c.execute('select id,data from originals')}
def present(value):
    """Effective-field presence. None, blanks, empty list/dict are missing.

    Falsy-but-real values such as 0 or False count as present; only the
    missing shapes used by FIELDS are treated as absent.
    """
    if value is None or value == [] or value == {} or value == '':
        return False
    if isinstance(value, str):
        return bool(value.strip())
    return True
def reconcile_missing_issues(c):
    """Reconcile open 'missing' issues against effective record state.

    Resolves an issue when the effective value (baseline plus accepted facts,
    corrections and undo) is populated; reopens a previously resolved issue
    when an undo leaves the effective value missing again. Idempotent.
    """
    data = effective(c)
    resolved = 0
    for iid, field in c.execute("SELECT id, field FROM issues WHERE reason='missing' AND resolved IS NULL").fetchall():
        record = data.get(iid)
        if not record or field not in FIELDS or not present(record.get(field)):
            continue
        resolved += c.execute(
            "UPDATE issues SET resolved=? WHERE id=? AND field=? AND reason='missing' AND resolved IS NULL",
            (now(), iid, field)).rowcount
    reopened = 0
    for iid, field in c.execute("SELECT id, field FROM issues WHERE reason='missing' AND resolved IS NOT NULL").fetchall():
        record = data.get(iid)
        if record and field in FIELDS and not present(record.get(field)):
            reopened += c.execute(
                "UPDATE issues SET resolved=NULL WHERE id=? AND field=? AND reason='missing'",
                (iid, field)).rowcount
    return resolved, reopened
def effective(c):
    data=originals(c)
    for r in c.execute("select * from facts where kind in ('accepted','correction','undo') order by case when kind='accepted' then 0 else 1 end,seq"):
        if r['id'] in data: data[r['id']][r['field']]=json.loads(r['value'])
    return data
def read_profile(root,row,coords):
    name,i,city,county,industry=row
    if not re.fullmatch('place-[a-f0-9-]{36}',i) or county!='Marion County' or city not in CITIES: raise ValueError(i)
    content=(root/'profiles'/(i+'.html')).read_bytes()
    h=content.decode('utf-8-sig')
    m=re.search(r'<script type="application/ld\+json">(.*?)</script>',h,re.S)
    if not m:raise ValueError(i)
    x=json.loads(m[1])
    obj=x[0] if isinstance(x,list) else x
    a=obj['address']
    if a['addressRegion']!='FL' or a['addressLocality']!=city or obj['name']!=name or i not in obj['@id']: raise ValueError(i)
    m=re.search(r'<dt>Published address</dt><dd>([^<]+)',h)
    if not m:raise ValueError(i)
    address=html.unescape(m[1])
    suite=re.search(r'(?:\b(?:suite|ste|unit|apt|bldg|floor|flr|building)\.?\s*|#\s*)([a-z0-9-]+)\b',a['streetAddress'],re.I)
    links=[(html.unescape(url),label) for url,label in re.findall(r'href="(https?://[^"]+)"[^>]*>([^<]*)</a>',h) if 'website' in label.lower() or 'social' in label.lower()]
    web=next((u for u,l in links if 'website' in l.lower()),None)
    social=[u for u,l in links if 'social' in l.lower()]
    if web and (urlsplit(web).hostname or '').removeprefix('www.') in ('facebook.com','instagram.com','twitter.com','linkedin.com','yelp.com'):
        social.append(web);web=None
    d=dict.fromkeys(FIELDS)
    d.update(id=i,city=city,name=name,address=address,street=a['streetAddress'],suite=suite[1] if suite else None,
        industry=industry,template=template(industry),coordinates=coords.get(i),phone=obj.get('telephone'),website=web,
        social=social or None,hours=obj.get('openingHours') or obj.get('openingHoursSpecification'),status=None)
    return d,digest(content)
def reconcile(c,data):
    buckets=defaultdict(list);sites=Counter();names=Counter()
    c.execute('delete from pairs')
    for i,d in data.items():
        n=namekey(d['name']);p=phone(d['phone']);s=street(d['street']);loc=street(re.split(r'\s+(?:#|ste\b|suite\b|unit\b)',d['street'],flags=re.I)[0])
        sites[(d['city'],loc)]+=1;names[n]+=1
        for k in [('address',d['city'],s),('phone',p),('name',n),('url',d['website'])]:
            if k[-1]: buckets[k].append(i)
    pairs=set()
    for b in buckets.values():
        if len(b)<=60:pairs.update(itertools.combinations(sorted(b),2))
    for a,b in sorted(pairs):
        x,y=data[a],data[b]
        same=lambda f:bool(x[f]) and x[f]==y[f]
        addr=street(x['street'])==street(y['street']) and same('city')
        pn=bool(phone(x['phone'])) and phone(x['phone'])==phone(y['phone'])
        nm=namekey(x['name'])==namekey(y['name'])
        url=same('website')
        if (addr and (nm or pn or url)) or (pn and nm):
            why=','.join(k for k,v in [('name',nm),('address',addr),('phone',pn),('site',url)] if v)
            score=.35*nm+.30*addr+.25*pn+.10*url
            c.execute('insert into pairs values(?,?,?,?)',(a,b,why,score))
            if not addr and nm and pn:issue(c,a,'address','possible branch or relocation',75,b)
    return sites,names
def offline(c,path):
    root=path/'business-index'
    rows=json.loads((root/'assets/search-fl.json').read_bytes())
    coords=json.loads((root/'assets/marion-coordinates.json').read_bytes())
    if len(rows)!=8340 or len(set(r[1] for r in rows))!=8340 or len({r[4] for r in rows})!=921: raise ValueError('Unexpected cohort')
    if len(coords)!=7475 or set(coords)-{r[1] for r in rows}:raise ValueError('Unexpected point coverage')
    stamp=now();source='Overture Places 2026-11-18'
    for j,r in enumerate(rows):
        d,sha=read_profile(root,r,coords);i=d['id']
        current=c.execute('select sha from originals where id=?',(i,)).fetchone()
        if current:
            if current[0]!=sha:issue(c,i,'source','baseline changed',90,sha)
            continue
        c.execute('insert into originals values(?,?,?,?,?)',(i,sha,source,pack(d),stamp))
        for f in FIELDS:
            fact(c,i,f,d[f],source,i+'#'+sha,None,'baseline','2026-11-18')
        if d['website']:c.execute('insert or ignore into jobs(id,url,due) values(?,?,?)',(i,d['website'],stamp))
        for f in ('website','coordinates','phone','industry','address'):
            if not d[f]:issue(c,i,f,'missing',40 if f=='coordinates' else 20)
        if not re.search('[a-zA-Z]',d['name']) or re.search(r'https?://|^["#]',d['name']):issue(c,i,'name','review display name',55,d['name'])
        if j%1500==0:print('Inspected',j,flush=True)
    data=originals(c)
    if set(data)!={r[1] for r in rows}:raise ValueError('Wrong evidence database')
    sites,names=reconcile(c,data)
    indicators={'kiosk':r'\b(kiosk|atm|vending)\b','department':r'\b(department|pharmacy|vision center|dept)\b','branch':r'\b(branch|location)\b|#\d+','service-area':r'\b(mobile|on site|traveling)\b','secondary service':r'\b(inside|located in|at walmart)\b'}
    with (PRIVATE/'audit.csv').open('w',encoding='utf-8-sig',newline='') as fh:
        fields=['id','city','template',*FIELDS,'shared_address','repeated_name','relationship_signals']
        out=csv.DictWriter(fh,fields);out.writeheader()
        for i,d in data.items():
            loc=street(re.split(r'\s+(?:#|ste\b|suite\b|unit\b)',d['street'],flags=re.I)[0])
            record={k:d.get(k) for k in fields}
            record.update(shared_address=sites[(d['city'],loc)]>1,repeated_name=names[namekey(d['name'])]>1,
                relationship_signals='; '.join(k for k,v in indicators.items() if re.search(v,d['name'],re.I)) or 'unknown')
            out.writerow({k:("'"+v if isinstance(v,str) and v.startswith(('=','+','-','@')) else v) for k,v in record.items()})
    summary={'records':len(data),'industries':len(set(d['industry'] for d in data.values())),
        'present':{f:sum(bool(d[f]) for d in data.values()) for f in FIELDS},
        'templates':dict(Counter(d['template'] for d in data.values())),
        'shared_addresses':sum(n>1 for n in sites.values()),'duplicate_pairs':c.execute('select count(*) from pairs').fetchone()[0],
        'publisher':'Overture 2026-11-18','audited':stamp,'independently_verified':0}
    (PRIVATE/'baseline.json').write_text(pack(summary),encoding='utf8')
    (PRIVATE/'category-coverage.json').write_text(pack({k:{'count':v,'template':template(k)} for k,v in Counter(d['industry'] for d in data.values()).items()}),encoding='utf8')
    event(c,'offline',None,pack(summary));print(pack(summary))
if __name__=='__main__':
    with connect() as c:offline(c,Path(sys.argv[1]))
