"""Identity reconciliation, field decisions and operator corrections."""
from audit import *
from uuid import uuid4
from difflib import SequenceMatcher
from urllib.parse import urljoin, urlsplit
import math
import re
SOCIAL={'facebook.com','instagram.com','linkedin.com','twitter.com','x.com','youtube.com','tiktok.com'}
ACTIONS={'menu':'Menu','order':'Order online','reservations':'Reservations','booking':'Book','appointments':'Appointments','inventory':'Inventory','estimate':'Request estimate','shopping':'Shop','products':'Products','consultations':'Consultation','services':'Services','admissions':'Admissions','events':'Events','locations':'Locations','programs':'Programs'}
def domain(u):
    try:
        p=urlsplit(u or '')
        if p.scheme in ('https','http') and not p.username and not p.password and p.hostname:return p.hostname.lower().removeprefix('www.')
    except ValueError:pass
    return ''
def admissible(d):
    return d.get('city') in CITIES and d.get('county')=='12083' and d.get('state')=='FL'
def local_candidate(c,d,source,ref):
    if not admissible(d) or not d.get('name') or not d.get('address'):return
    i='discovery:'+digest([namekey(d['name']),street(d['address']),d['city']])
    fact(c,i,'discovery',d,source,ref,None)
    issue(c,i,'identity','new establishment review',70,d['name'])
def get(c,i):
    r=c.execute('select data from originals where id=?',(i,)).fetchone()
    if not r:raise ValueError('Outside directory')
    d=json.loads(r[0])
    for r in c.execute("select * from facts where id=? and kind in ('accepted','correction','undo') order by case when kind='accepted' then 0 else 1 end,seq",(i,)):
        d[r['field']]=json.loads(r['value'])
    return d
def correct(c,i,f,v,reason,undo=False):
    d=get(c,i)
    if f not in FIELDS+['actions','identity'] or not reason.strip():raise ValueError('Field and evidence required')
    if undo:
        # Undo removes the last effective correction, not the last event.
        # Two consecutive undos must walk V2 -> V1 -> baseline, never oscillate.
        history=list(c.execute("select kind,value from facts where id=? and field=? and kind in ('correction','undo') order by seq",(i,f)))
        stack=[]
        for entry in history:
            if entry['kind']=='correction':
                stack.append(json.loads(entry['value']))
            elif stack:
                stack.pop()
        if not stack:
            raise ValueError('No correction left to undo')
        stack.pop()
        if stack:
            v=stack[-1]
        else:
            previous=c.execute("select value from facts where id=? and field=? and kind in ('baseline','accepted') order by seq desc limit 1",(i,f)).fetchone()
            v=json.loads(previous[0]) if previous else originals(c)[i].get(f)
    if f in ('coordinates','address','imagery','actions','identity'):raise ValueError('Use the boundary or media review pipeline')
    if f=='industry' and v not in {x['industry'] for x in originals(c).values()}:raise ValueError('Unknown category')
    if f=='website' and v and not domain(v):raise ValueError('Invalid website')
    if f=='phone' and v and not re.fullmatch(r'\+?[\d(). -]{7,24}',v):raise ValueError('Invalid telephone')
    if f=='name' and not str(v or '').strip():raise ValueError('Missing name')
    stamp=now()
    fact(c,i,f,v,'operator',reason+' #'+uuid4().hex,1,'undo' if undo else 'correction',stamp,stamp)
    if undo:
        c.execute('update issues set resolved=null where id=? and field=? and reason=?',(i,f,reason))
    else:
        c.execute('update issues set resolved=? where id=? and field=? and reason=?',(stamp,i,f,reason))
    event(c,'undo' if undo else 'correction',i,f)
def relation(v):
    if isinstance(v,dict):return v.get('name') or v.get('@id')
    if isinstance(v,str):return v
def compare(c,d,e,source,ref):
    """Only unambiguous exact three-key corroboration auto-links. No physical merges."""
    i=d['id'];h=e.get('phone');p=phone(h);s=e.get('street')
    normalize=lambda n:re.sub(r' (pa|p a)$','',namekey(n))
    nm=bool(normalize(e.get('name'))) and normalize(e.get('name'))==normalize(d['name'])
    tel=len(p)==10 and p==phone(d.get('phone'))
    addr=bool(s) and street(s)==street(d['street']) and key(e.get('city'))==key(d['city']) and (key(e.get('state')) in ('fl','florida') or (not e.get('state') and bool(re.search(r'\b\d{5}\b',str(e.get('address')))) and re.findall(r'\b\d{5}\b',str(e.get('address')))[-1] in d['address'].split(',')[-1]))
    high=nm and tel and addr and not e.get('multiple')
    rank=round(.35*nm+.35*addr+.28*tel,2)
    stamp=now()
    if high and source=='Overture':high=False
    if high:
        fact(c,i,'identity','corroborated',source,ref,rank,'accepted',stamp,stamp)
    if nm and tel and s and not addr:issue(c,i,'address','possible relocation or shared telephone',94,s)
    if e.get('closed') or e.get('historical'):issue(c,i,'status','historical or closure signal, confirm independently',98,ref)
    if e.get('industry') and key(e['industry'])!=key(d['industry']) and (high or nm and addr):
        issue(c,i,'industry','classification conflict',78,e['industry'])
    if e.get('media'):issue(c,i,'imagery','rights not established',12,ref)
    for f,v in e.items():
        if f not in FIELDS+['actions','media','cuisine','amenities','services','specialties','affiliations','district','campus','fuel_brand','service_area','credentials','products','accommodations','store','locations','pricing','programs','events','closed'] or not v:continue
        same=(nm if f=='name' else tel if f=='phone' else addr if f=='address' else v==d.get(f))
        locked=c.execute("select 1 from facts where id=? and field=? and kind in ('correction','undo')",(i,f)).fetchone()
        accept=high and not locked and (same or not d.get(f) and f in ('hours','actions','cuisine','amenities','services','specialties','service_area')) and f not in ('media','imagery','status','coordinates','closed')
        if same and accept:v=d.get(f,v)
        fact(c,i,f,v,source,ref,rank,'accepted' if accept else 'candidate',stamp,stamp if accept else None)
        if not same and d.get(f) and f in FIELDS and (nm or addr or tel):
            issue(c,i,f,'conflicting evidence',90 if f in ('address','phone','name') else 60,ref)
    return rank,high
def index_records(data):
    index=defaultdict(set)
    for i,d in data.items():
        for k in [phone(d.get('phone')),namekey(d.get('name')),street(d.get('street'))]:
            if k:index[k].add(i)
    return index
def ingest_batch(c,path):
    raw=path.read_bytes();sha=digest(raw)
    if c.execute('select 1 from imports where sha=?',(sha,)).fetchone():return
    obj=json.loads(raw)
    if obj.get('source') not in ('Overture','Foursquare OS Places','public registry','approved website') or not obj.get('license') or not obj.get('release'):raise ValueError('Source metadata required')
    policy=json.loads((ROOT/'policy.json').read_text(encoding='utf-8-sig'))
    approved_hosts=set(policy.get('approved_hosts',[]))
    rights_path=ROOT/'rights.json'
    rights=json.loads(rights_path.read_text(encoding='utf-8-sig')) if rights_path.exists() else []
    rights_ids={r['id'] for r in rights if r.get('approved')}
    data=effective(c);index=index_records(data)
    for e in obj['records']:
        if not admissible(e) or not e.get('source_id'):continue
        stable='place-'+str(e['source_id']).removeprefix('place-')
        if obj.get('source')=='approved website':
            host=domain(e.get('website') or '')
            if host and host not in approved_hosts:raise ValueError('Host not approved by policy')
        if e.get('media') and stable not in rights_ids:raise ValueError('Media without rights grant')
        ref='|'.join((obj['license'],obj['release'],str(e['source_id']),sha))
        keys=[phone(e.get('phone')),namekey(e.get('name')),street(e.get('street'))]
        votes=Counter(i for k in set(keys) if k for i in index.get(k,()))
        matches=[i for i,n in votes.items() if n>=2]
        stable='place-'+str(e['source_id']).removeprefix('place-')
        if obj['source']=='Overture' and stable in data:
            # Publisher refresh is not independent verification.
            for field in FIELDS:
                if not e.get(field):continue
                fact(c,stable,field,e[field],obj['source'],ref,None,'candidate',obj['release'])
                if field in ('address','phone','website','name','industry') and key(data[stable].get(field))!=key(e[field]):
                    issue(c,stable,field,'publisher change',80,ref)
            if e.get('closed'):issue(c,stable,'status','closure signal requires review',98,ref)
        elif len(matches)==1:compare(c,data[matches[0]],e,obj['source'],ref)
        elif not matches:local_candidate(c,e,obj['source'],ref)
        else:
            for i in matches:issue(c,i,'identity','ambiguous external match',85,ref)
    c.execute('insert into imports values(?,?,?)',(sha,obj['source'],now()))
    event(c,'import',None,sha)

