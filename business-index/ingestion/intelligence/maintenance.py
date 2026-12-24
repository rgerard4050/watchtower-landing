"""Offline incremental source ingestion and branch-aware triage. All discoveries remain private."""
from engine import *
def local_feeds(c):
    import duckdb
    from pathlib import Path
    rings=json.loads((ROOT/'../../milestone3/search-ui/marion-rings.json').read_text())
    def inside(y,x):
        return sum((b>y)!=(d>y) and x<(p-a)*(y-b)/(d-b)+a for ring in rings for (a,b),(p,d) in zip(ring,ring[1:]))%2
    # Each inbox has a sidecar. Only pre-authorized local snapshots are queried.
    for manifest in (PRIVATE/'snapshots').glob('*.json'):
        m=json.loads(manifest.read_text(encoding='utf-8-sig'))
        path=manifest.with_suffix('.parquet')
        if m.get('approved') is not True or not m.get('license') or not m.get('release') or not path.is_file():continue
        if path.stat().st_size>1_000_000_000:continue
        with path.open('rb') as f:sha=hashlib.file_digest(f,'sha256').hexdigest()
        if m.get('sha256')!=sha:continue
        target=PRIVATE/'feeds'/(sha+'.json')
        if target.exists():continue
        if m['source']=='Overture':
            sql="""select id,names.primary,addresses[1].freeform,addresses[1].locality,phones[1],websites[1],taxonomy.primary,operating_status,bbox.ymin,bbox.xmin
              from read_parquet(?) where addresses[1].region='FL' and bbox.ymin between 28.9 and 29.6 and bbox.xmin between -82.6 and -81.5"""
        elif m['source']=='Foursquare OS Places':
            sql="""select fsq_place_id,name,address,locality,tel,website,fsq_category_labels[1],case when date_closed is null then null else 'closed' end,latitude,longitude
              from read_parquet(?) where region='FL' and latitude between 28.9 and 29.6 and longitude between -82.6 and -81.5"""
        else:continue
        with duckdb.connect(config={'threads':2,'memory_limit':'384MB','autoinstall_known_extensions':False}) as db:
            rows=db.execute(sql+' limit 50001',[str(path)]).fetchall()
        if len(rows)>50000:raise ValueError('Snapshot cap exceeded')
        records=[]
        for sid,name,address,city,tel,url,category,status,lat,lon in rows:
            if city not in CITIES or not address or not name or not inside(lat,lon):continue
            records.append(dict(source_id=sid,name=name,address=address,street=address,city=city,state='FL',county='12083',
                phone=tel,website=url,industry=str(category or '').split('>')[-1].replace('_',' ').strip(),status=status,
                closed=status in ('closed','permanently_closed'),coordinates=[lat,lon]))
        target.parent.mkdir(exist_ok=True)
        target.write_text(pack(dict(source=m['source'],release=m['release'],license=m['license'],records=records)),encoding='utf8')
def signals(c,data):
    triggers={'education':r'\b(preschool|elementary school|high school|kindergarten)\b',
      'healthcare':r'\b(pediatrician|dentistry|dental clinic|medical center|orthodontics)\b',
      'restaurant':r'\b(pizzeria|restaurant|taqueria|steakhouse)\b',
      'lodging':r'\b(hotel|motel)\b','fuel':r'\b(gas station|fuel center)\b',
      'automotive':r'\b(auto repair|tire shop|car wash)\b','personal':r'\b(nail salon|barber shop)\b',
      'contractor':r'\b(roofing|plumbing|electrician)\b'}
    for i,d in data.items():
        for group,rule in triggers.items():
            if template(d['industry'])!=group and re.search(rule,d['name'],re.I):
                issue(c,i,'industry','classification conflict',57,d['industry']+' / review '+group)
                break
        if re.search(r'\b(kiosk|atm|inside|department|mobile service|branch)\b',d['name'],re.I):
            issue(c,i,'establishment','verify relationship or service area',45,d['name'])
        if re.search(r'\b(closed|formerly|relocated|moved)\b',d['name'],re.I):issue(c,i,'status','review history',88,d['name'])

def resolve_pairs(c,data):
    """Link strong duplicate identities privately without suppressing source profiles."""
    from review import decisions
    manual={pair:d['action'] for pair,d in decisions(c).items() if d['action']!='flag'}
    c.execute('create table if not exists identity_links(a text,b text,reason text,first_seen text,last_seen text,active integer,primary key(a,b))')
    stamp=now()
    previous={(r['a'],r['b']) for r in c.execute('select * from identity_links where active=1')}
    active={pair for pair,action in manual.items() if action=='merge'}
    for row in c.execute("select * from pairs where reason='name,address,phone,site' ORDER BY a, b"):
        a,b=row['a'],row['b'];x,y=data[a],data[b]
        if (a,b) in manual:continue
        if len(phone(x['phone']))!=10 or not domain(x.get('website')):continue
        if x['suite']!=y['suite'] or x['city']!=y['city'] or key(x['name'])!=key(y['name']):continue
        if any(x.get(k)!=y.get(k) for k in ['parent','establishment','franchise']):continue
        if x.get('coordinates') and y.get('coordinates'):
            if math.dist(x['coordinates'],y['coordinates'])>0.00045:
                issue(c,a,'coordinates','matching identifiers but distinct points',90,b);continue
        if template(x['industry']) != template(y['industry']):
            issue(c,a,'industry','incompatible industry templates require manual review',90,b);continue
        if x['industry']!=y['industry']:issue(c,a,'industry','linked identity has different categories',88,b)
        active.add((a,b))
        c.execute('insert into identity_links values(?,?,?,?,?,1) on conflict(a,b) do update set active=1,last_seen=excluded.last_seen',(a,b,row['reason'],stamp,stamp))
        if (a,b) not in previous:event(c,'linked identity',a,b)
    for a,b in previous-active:
        c.execute('update identity_links set active=0 where a=? and b=?',(a,b))
        event(c,'unlinked identity',a,b)
    return len(active)
