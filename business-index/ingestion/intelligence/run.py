"""Run the private pipeline. Public site changes require a separate preview build."""
from webcheck import *
from audit import reconcile_missing_issues
from report import report
from maintenance import local_feeds, signals, resolve_pairs
import argparse,concurrent.futures,subprocess
def execute(c,policy,limit,benchmark=False):
    # Only explicitly reviewed hosts. No paid service requests by this runner.
    allow=set(policy['approved_hosts'])
    today=now()[:10]
    spent=c.execute("select count(*) from events where task='website' and substr(at,1,10)=?",(today,)).fetchone()[0]
    limit=max(0,min(limit,policy['daily_limit']-spent,50))
    selected=[];used=set()
    if not limit:return []
    for j in c.execute('select * from jobs where due<=? and attempts<3 order by due,id',(now(),)):
        host=domain(j['url'])
        if host not in allow or host in used:continue
        selected.append(dict(j));used.add(host)
        if len(selected)>=limit:break
    def check(job):
        with connect() as db:return refresh(db,job)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        results=list(pool.map(check,selected))
    if benchmark:
        if not results:raise ValueError('No eligible benchmark jobs')
        (PRIVATE/'benchmark.json').write_text(json.dumps(results,indent=2),encoding='utf8')
    print(pack(Counter(r['result'] for r in results)))
    return results
def run():
    parser=argparse.ArgumentParser()
    parser.add_argument('mode',choices=['benchmark','cycle','report','correct','undo','publish-input'])
    parser.add_argument('--limit',type=int,default=15)
    for f in ('id','field','reason','value'):parser.add_argument('--'+f)
    args=parser.parse_args()
    with connect() as c:
        if not (PRIVATE/'baseline.json').exists() or c.execute('select count(*) from originals').fetchone()[0]!=8340:raise ValueError('Offline audit incomplete')
        if args.mode in ('correct','undo'):
            correct(c,args.id,args.field,args.value,args.reason,args.mode=='undo');c.commit()
        if args.mode in ('benchmark','cycle'):
            policy=json.loads((ROOT/'policy.json').read_text(encoding='utf-8-sig'))
            if args.mode=='cycle':
                if not (PRIVATE/'benchmark.json').exists():raise ValueError('First complete benchmark')
                local_feeds(c)
                for f in (PRIVATE/'feeds').glob('*.json'):
                    try:
                        with c:ingest_batch(c,f)
                    except Exception as ex:event(c,'feed error',f.name,type(ex).__name__);c.commit()
            execute(c,policy,args.limit,args.mode=='benchmark')
        if args.mode in ('cycle','publish-input','correct','undo'):
            from media import prepare
            data=effective(c)
            if args.mode=='cycle':
                reconcile(c,data);signals(c,data);resolve_pairs(c,data)
                for i,d in data.items():
                    if d.get('template')!=template(d['industry']):issue(c,i,'industry','template changed',55,d['industry'])
                c.commit()
                batch=PRIVATE/'address-batch.json'
                source=Path((PRIVATE/'source.txt').read_text(encoding='utf-8-sig').strip())
                if not source.exists():
                    from archive import restore
                    source=PRIVATE/'restored-release'
                    if not source.exists():
                        archive=PRIVATE/'archive'/(PRIVATE/'map-archive.txt').read_text().strip()
                        restore(archive,source)
                signature=digest([digest(batch.read_bytes()) if batch.exists() else None,digest((ROOT/'../../milestone3/search-ui/coverage.mjs').read_bytes()),digest((source/'business-index/assets/marion-coordinates.json').read_bytes())])
                last=PRIVATE/'geo.cache'
                argv=['node',str(ROOT/'../../milestone3/search-ui/coverage.mjs'),str(source),str(PRIVATE/'coordinates.json')]
                if batch.exists():argv.append(str(batch))
                if not last.exists() or last.read_text()!=signature or not (PRIVATE/'coordinates.json').exists():
                    subprocess.run(argv,check=True,timeout=300)
                    last.write_text(signature)
                if (PRIVATE/'coordinates.json').exists():
                    for entry in json.loads((PRIVATE/'coordinates.json').read_text(encoding='utf8'))['review']:
                        if entry['proposal']:
                            proposal=entry['proposal']
                            for r in entry['records']:
                                if r['id'] not in data or data[r['id']]['coordinates']:continue
                                fact(c,r['id'],'coordinates',proposal['latLon'],proposal['source'],proposal['sourceId'],proposal['confidence'])
                                issue(c,r['id'],'coordinates','pending map review',70,entry['address'])
            prepare(c,data)
            if args.mode=='cycle':event(c,'cycle',None,'complete')
            c.commit()
        resolved, reopened = reconcile_missing_issues(c)
        c.commit()
        print(pack({'missing_reconciled': resolved, 'missing_reopened': reopened}))
        report(c)
        from summary import create
        create(c)
        if args.mode=='cycle':
            result=subprocess.run([sys.executable,'-B','-m','unittest','test_real'],cwd=ROOT,capture_output=True,text=True,timeout=240)
            event(c,'regression',None,result.stderr[-2000:])
            c.commit()
            result.check_returncode()
if __name__=='__main__':run()
