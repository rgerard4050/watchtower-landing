from engine import *
def metrics(c, *, dashboard=False):
    data=effective(c)
    cutoff=(datetime.now(timezone.utc)-timedelta(days=90)).isoformat()[:10]
    scalar=lambda q:c.execute(q).fetchone()[0]
    present={f:sum(bool(d.get(f)) for d in data.values()) for f in FIELDS}
    present['imagery']=scalar("select count(distinct id) from media where ok=1 and expires>date('now')")
    verified={i for i,d in data.items() if d.get('identity')=='corroborated'}
    conflicts={r[0] for r in c.execute("select distinct id from issues where field='industry' and resolved is null")}
    issues=[dict(r) for r in c.execute('select * from issues where resolved is null order by priority desc,id,field,reason limit ?',(-1 if dashboard else 100,))]
    for e in issues:e['name']=data.get(e['id'],{}).get('name',e['id'])
    corrections=[dict(r) for r in c.execute("select id,field,kind,observed,value from facts where kind in ('correction','undo') order by seq desc limit 25")]
    return dict(at=now(),total=len(data),categories=len(set(d['industry'] for d in data.values())),coverage=present,
        verified=len(verified),identity_links=scalar("select count(*) from identity_links where active=1") if scalar("select count(*) from sqlite_master where name='identity_links'") else 0,duplicate_pairs=scalar('select count(*) from pairs'),
        classification_conflicts=len(conflicts),missing_websites=len(data)-present['website'],missing_coordinates=len(data)-present['coordinates'],
        stale=sum(not r[0] or r[0][:10]<cutoff for r in c.execute("select max(case when kind='baseline' or verified is not null then observed end) from facts where field in ('name','identity') group by id")),
        stale_days=90,website_jobs=scalar('select count(*) from jobs'),
        website_never_checked=scalar('select count(*) from jobs where checked is null'),
        website_checked=scalar('select count(*) from jobs where checked is not null'),
        website_refreshed=scalar('select count(*) from jobs where signature is not null'),
        website_retry_paused=scalar("select count(*) from issues where field='website' and reason='refresh paused after retries' and resolved is null"),
        exceptions=scalar('select count(*) from issues where resolved is null'),
        cost_usd=scalar('select coalesce(sum(cost),0) from events'),recent_corrections=corrections,issues=issues,
        discovery=scalar("select count(*) from issues where reason='new establishment review' and resolved is null"),
        website_calls=scalar("select count(*) from events where task='website'"),
        review_pairs=[dict(r) for r in c.execute("select a,b,score,reason from pairs order by score desc,a limit 30")])
def report(c):
    m=metrics(c)
    baseline=json.loads((PRIVATE/'baseline.json').read_text())
    report={'baseline':baseline,'current':m,'coverage_delta':{k:m['coverage'][k]-v for k,v in baseline['present'].items()},
      'accuracy':{'independent_ground_truth':None,'corroborated':m['verified'],'statement':'No accuracy percentage is inferred from completeness or website availability.'}}
    (PRIVATE/'quality.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf8')
    print(pack({k:v for k,v in m.items() if not isinstance(v,list)}))
    return m
def sample(c):
    data=originals(c)
    pool=defaultdict(list)
    for i,d in data.items():
        url=d['website'];host=domain(url)
        if not host or not url.startswith('https://') or '?' in url or len(url)>180:continue
        if not re.fullmatch(r'[a-zA-Z0-9./:_-]+',url):continue
        weight=(5 if 'ocala' in host or 'marion' in host else 0)+(4 if 'ocala' in url.lower().split(host)[-1] else 0)+(3 if d['phone'] else 0)
        pool[d['template']].append((-weight,digest(i),i,url))
    for t,group in pool.items():
        print(t,[(data[i]['name'],url) for _,_,i,url in sorted(group)[:3]])
if __name__=='__main__':
    with connect() as c:
        if 'sample' in sys.argv:sample(c)
        else:report(c)
