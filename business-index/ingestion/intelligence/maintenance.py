"""Offline incremental source ingestion and branch-aware triage. All discoveries remain private."""
from engine import *
def local_feeds(c):
    raise ValueError('Marion DBPR and Sunbiz only. Use a prefiltered input with marion_import.py.')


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
