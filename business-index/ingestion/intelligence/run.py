"""Run the private pipeline. Public site changes require a separate preview build."""
from webcheck import *
from report import report
from maintenance import local_feeds, signals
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
                reconcile(c,data);signals(c,data)
                for i,d in data.items():
                    if d.get('template')!=template(d['industry']):issue(c,i,'industry','template changed',55,d['industry'])
                c.commit()
                batch=PRIVATE/'address-batch.json'
                argv=['node',str(ROOT/'../../milestone3/search-ui/coverage.mjs'),(PRIVATE/'source.txt').read_text(encoding='utf-8-sig').strip(),str(PRIVATE/'coordinates.json')]
                if batch.exists():argv.append(str(batch))
                subprocess.run(argv,check=True,timeout=300)
            prepare(c,data)
            if args.mode=='cycle':event(c,'cycle',None,'complete')
            c.commit()
        report(c)
if __name__=='__main__':run()
