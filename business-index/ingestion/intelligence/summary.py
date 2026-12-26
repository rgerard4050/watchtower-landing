"""Human-readable coverage reports, private by default."""
from report import *
def create(c):
    summary=json.loads((PRIVATE/'quality.json').read_text(encoding='utf8'))
    m=summary['current'];base=summary['baseline']
    checks=[json.loads(r[0]) for r in c.execute("select result from events where task='website' order by seq")]
    counts=Counter(r['template'] for r in checks)
    parsed=Counter(r['template'] for r in checks if r['result']=='parsed')
    data=effective(c);items=defaultdict(list)
    for i,d in data.items():items[d['industry']].append(d)
    verified=Counter(template(d['industry']) for d in data.values() if d.get('identity')=='corroborated')
    by_template=Counter(template(d['industry']) for d in data.values())
    with (PRIVATE/'industry-audit.csv').open('w',encoding='utf-8-sig',newline='') as f:
        media={r[0] for r in c.execute("select distinct id from media where ok=1")}
        writer=csv.writer(f);writer.writerow(['Industry','Template','Businesses','Matched identity','Address','Phone','Website','Coordinates','Hours','Authorized photos'])
        for k,v in sorted(items.items()):
            writer.writerow([k,template(k),len(v),sum(x.get('identity')=='corroborated' for x in v),*[sum(bool(d[f]) for d in v) for f in ('address','phone','website','coordinates','hours')],sum(d['id'] in media for d in v)])
    def table(titles,rows):
        return '<table><thead><tr>'+''.join('<th>'+html.escape(x)+'</th>' for x in titles)+'</tr></thead><tbody>'+''.join('<tr>'+''.join('<td>'+html.escape(str(x))+'</td>' for x in row)+'</tr>' for row in rows)+'</tbody></table>'
    page="""<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sentinel | Marion County evidence audit</title><style>body{background:#08151b;color:#e8f1ee;max-width:1000px;padding:4vw;margin:auto;font:16px/1.55 system-ui}h1{font:42px Georgia}small{color:#e5c383}h2{margin-top:2em;color:#80d8be}table{display:block;overflow:auto;border-collapse:collapse}th,td{padding:9px 18px;border-bottom:1px solid #345;text-align:right}td:first-child,th:first-child{text-align:left}td:last-child{color:#9af4d1}p{color:#c1d4d4}</style>"""
    page+='<small>SENTINEL BUSINESS INDEX · '+m['at']+'</small><h1>Marion County evidence audit</h1>'
    page+=f"<p>{m['total']:,} businesses across {m['categories']} industries. Every original record is preserved. Counts measure evidence coverage. Without an independently labeled reference set, population accuracy is unknown.</p>"
    page+='<h2>Evidence before and after</h2>'
    fields=[('Name, address and phone corroborated',0,m['verified'])]
    fields.extend((k.replace('_',' ').title(),base['present'][k],m['coverage'][k]) for k in base['present'])
    page+=table(['Field','Baseline','Current','Difference','Coverage'],[(k,f'{a:,}',f'{b:,}',f'{b-a:+,}',f'{b/m["total"]:.2%}') for k,a,b in fields])
    page+='<h2>Cross-industry extraction</h2><p>The first 13 sites yielded 8 HTML pages. Counts below include subsequent checks. Public HTTPS sites with usable contacts were favored. A successful request does not prove identity or grant media rights.</p>'
    page+=table(['Rule group','Businesses','Requests','Parsed','Corroborated'],[(k.title(),by_template[k],counts[k],parsed[k],verified[k]) for k in RULES])
    page+=f"<h2>Exceptions</h2><p>{m['duplicate_pairs']} possible pairs. {m['identity_links']} internal identity links. {m['classification_conflicts']} categories needing review. No automatic merges, closures or relocations. Missing fields remain unknown.</p>"
    page+=f"<h2>Costs</h2><p>One included Firecrawl credit for a separate website cross-check. Additional API spend USD {m['cost_usd']:.2f}. Existing device and connectivity costs are excluded.</p></html>"
    (PRIVATE/'quality.html').write_text(page,encoding='utf8')
if __name__=='__main__':
    with connect() as c:create(c)
