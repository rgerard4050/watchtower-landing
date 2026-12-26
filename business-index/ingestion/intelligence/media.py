from engine import *
import audit as _audit
def check_media(c,data):
    priv=_audit.get_private_dir()
    try:entries=json.loads((ROOT/'rights.json').read_text(encoding='utf-8-sig'))
    except FileNotFoundError:raise FileNotFoundError(f'rights manifest not found: {ROOT/"rights.json"}')
    if (priv/'rights.json').exists():entries+=json.loads((priv/'rights.json').read_text(encoding='utf-8-sig'))
    c.execute('update media set ok=0')
    public=defaultdict(list)
    for a in entries:
        i=a['id'];sha=a['sha'];source=a['source'];kind=a['kind']
        if not a.get('approved') or i not in data or not a.get('credit') or not domain(source) or kind not in ('exterior','interior','logo'):continue
        if not re.fullmatch(r'https://creativecommons.org/(?:licenses/by(?:-sa)?/[34]\.0|publicdomain/zero/1\.0)/',a['license']):
            if not (a.get('grant') and a.get('expires') and domain(a['license']) and (priv/'grants'/Path(a['grant']).name).is_file()):continue
        if kind=='logo' and not a.get('brandApproval'):continue
        path=priv/'media'/Path(a['file']).name
        end=a.get('expires','9999-12-31')
        if not path.is_file() or path.stat().st_size>8000000 or end<=now()[:10]:
            issue(c,i,'imagery','unavailable or expired',70,sha);continue
        raw=path.read_bytes()
        if digest(raw)!=sha or not (raw.startswith(b'\xff\xd8\xff') and raw.endswith(b'\xff\xd9')):
            issue(c,i,'imagery','checksum or format mismatch',90,sha);continue
        c.execute('insert or replace into media values(?,?,?,?,?,?,?,?,?,1)',(sha,i,path.name,a['license'],source,a['credit'],end,kind,now()))
        fact(c,i,'imagery',sha,'rights manifest',source,1,'licensed',verified=now())
        public[i].append({k:a[k] for k in ['sha','credit','source','kind','license']})
    return public
def prepare(c,data):
    media=check_media(c,data);payload={}
    candidates=defaultdict(dict)
    for f in c.execute("select * from facts where kind in ('accepted','correction','undo') order by case when kind='accepted' then 0 else 1 end,seq"):
        candidates[f['id']][f['field']]=f
    for i,d in data.items():
        item={}
        if media[i]:item['photos']=media[i]
        for field,f in candidates[i].items():
            if field in ('name','phone','website','industry') and f['kind'] in ('correction','undo'):
                item.setdefault('overrides',{})[field]=d[field]
            if field=='actions':
                allowed=RULES[template(d['industry'])][1].split(',')
                links=[dict(label=ACTIONS[k],url=url) for k,url in d[field].items() if k in ACTIONS and k in allowed and url.startswith('https://') and domain(url)==domain(d.get('website'))]
                if links:item['links']=links
            if field=='hours' and d[field]:
                values=d[field] if isinstance(d[field],list) else [d[field]]
                lines=[]
                for v in values:
                    if isinstance(v,str):lines.append(v)
                    elif isinstance(v,dict) and v.get('opens') and v.get('closes'):
                        days=v.get('dayOfWeek',[])
                        days=[days] if isinstance(days,str) else days
                        lines.append(', '.join(x.split('/')[-1] for x in days)+' '+str(v['opens'])+' – '+str(v['closes']))
                if lines:item['hours']=lines
            if field=='identity' and d[field]=='corroborated' and f['kind']=='accepted':
                item['checked']=f['verified'][:10]
                if domain(f['ref'])==domain(d.get('website')):item['reference']=f['ref'].split('#')[0]
        if item:payload[i]=item
    base=_audit.get_private_dir()
    tmp=base/'public.next'
    tmp.write_text(pack(payload),encoding='utf8')
    tmp.replace(base/'public.json')
    print('Approved presentation records',len(payload))
