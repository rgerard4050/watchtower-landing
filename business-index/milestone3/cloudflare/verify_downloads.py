import pathlib,os,sys,json,base64,re
from public_downloads import PublicDownloads
base=pathlib.Path(os.environ['WT_BI_CANDIDATE'])/'business-index'
builder=PublicDownloads(pathlib.Path(sys.argv[1]))
count=0
for name in ['developers.html','sources.html']+['profiles/'+slug+'.html' for slug in builder.rows]:
    source=(base/name).read_text(encoding='utf8')
    html=builder.render(name,source)
    if name.startswith('profiles/'):
        record=json.loads(base64.b64decode(re.search('base64,([^"]+)',html)[1]))
        assert record==builder.rows[name[9:-5]] and 'action="/business-index/intake"' not in html
        count+=1
        if record['name']=='Boulon Brasserie and Bakery' and len(sys.argv)>2:
            pathlib.Path(sys.argv[2]).write_bytes(html.encode())
    else:
        assert html!=source and 'href="/api/v1/coverage"' not in html
print(count,'full profile round trips')
