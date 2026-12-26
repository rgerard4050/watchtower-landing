"""Bounded public HTTPS refresh. Never authenticate, bypass restrictions or infer closure from transport."""
from engine import *
from html.parser import HTMLParser
import http.client, ipaddress, socket, ssl, urllib.robotparser
from urllib.parse import urlunsplit
from time import sleep
AGENT='SentinelDirectory/1.0 (+https://directory.ocalaassetsecurity.com/business-index/sources)'
TYPES={'parentOrganization':'parent','branchOf':'parent','brand':'franchise','openingHours':'hours','openingHoursSpecification':'hours',
       'servesCuisine':'cuisine','amenityFeature':'amenities','areaServed':'service_area','medicalSpecialty':'specialties','affiliation':'affiliations',
       'hasCredential':'credentials','department':'establishment','makesOffer':'products','availableService':'services','memberOf':'affiliations',
       'containedInPlace':'store','subOrganization':'locations','event':'events','hasOfferCatalog':'services','hasOccupation':'specialties'}
LINKS={'menu':'menu','order':'order online|online ordering','reservations':'reservation','booking':'book now|book a room','appointments':'appointment|schedule visit','inventory':'inventory','estimate':'estimate|request a quote','shopping':'shop now','products':'products','consultations':'consultation','services':'our services','admissions':'admissions','events':'events','locations':'locations','programs':'programs'}
class Page(HTMLParser):
    def __init__(self):
        super().__init__();self.ld=[];self.anchor=None;self.block=None;self.links=[];self.images=[];self.visible=[];self.hide=0
    def handle_starttag(self,t,attrs):
        a=dict(attrs)
        if t=='script' and 'ld+json' in str(a.get('type')):self.block=''
        if t in ('style','script','noscript'):self.hide+=1
        if t=='a':self.anchor=[a.get('href') or '','']
        if t=='meta' and a.get('property')=='og:image' and a.get('content'):self.images.append(a['content'])
    def handle_data(self,s):
        if self.block is not None:self.block+=s
        if not self.hide:
            self.visible.append(s)
            if self.anchor:self.anchor[1]+=s
    def handle_endtag(self,t):
        if t=='script' and self.block is not None:
            try:self.ld.append(json.loads(self.block))
            except (ValueError,RecursionError):pass
            self.block=None
        if t in ('style','script','noscript'):self.hide=max(0,self.hide-1)
        if t=='a' and self.anchor:self.links.append(self.anchor);self.anchor=None
def nodes(obj):
    if isinstance(obj,list):
        for x in obj:yield from nodes(x)
    if isinstance(obj,dict):
        yield obj
        for k in ['@graph','mainEntity','location','department','subOrganization','publisher']:
            if isinstance(obj.get(k),(dict,list)):yield from nodes(obj[k])
def clean(u,base):
    if not isinstance(u,str) or len(u)>1024:return ''
    try:
        u=urljoin(base,u)
        if domain(u) and not any(x in u for x in ['\\','\n','\r','\t']):return u
    except ValueError:pass
    return ''
def parse(body,url,d):
    page=Page();page.feed(body)
    candidates=[]
    for n in nodes(page.ld):
        a=n.get('address');a=a if isinstance(a,dict) else {}
        street_line=a.get('streetAddress')
        if not street_line or not isinstance(n.get('name'),str):continue
        e={'name':n['name'],'phone':n.get('telephone'),'city':a.get('addressLocality'),'state':a.get('addressRegion'),'street':street_line,
           'address':', '.join(str(x) for x in (street_line,a.get('addressLocality'),a.get('addressRegion'),a.get('postalCode')) if x)}
        if not isinstance(e['phone'],str):e['phone']=None
        for k,v in TYPES.items():
            if n.get(k):e[v]=n[k] if k not in ('brand','parentOrganization','branchOf') else relation(n[k])
        if n.get('geo') and isinstance(n['geo'],dict):e['coordinates']=[n['geo'].get('latitude'),n['geo'].get('longitude')]
        if n.get('logo') or n.get('image'):page.images.extend([n.get('logo'),n.get('image')])
        if n.get('dissolutionDate'):e['historical']=n['dissolutionDate']
        candidates.append(e)
    def merit(x):return 4*(street(x.get('street'))==street(d['street']))+2*(phone(x.get('phone'))==phone(d['phone'])!='')+int(namekey(x.get('name'))==namekey(d['name']))
    e=max(candidates,key=merit,default={});e['multiple']=len({(x['name'],x['address']) for x in candidates})>1
    visible=' '.join(page.visible)
    if re.search(r'\b(permanently closed|closed permanently|we have relocated)\b',visible,re.I):e['closed']=True
    links={};social=set();allowed=RULES[template(d['industry'])][1].split(',')
    for href,label in page.links:
        if href.startswith('tel:') and phone(href)==phone(d.get('phone')) and not e.get('phone') and not e.get('name'):
            e['phone']=href[4:]
        u=clean(href,url)
        if not u:continue
        if domain(u) in SOCIAL:social.add(u)
        if domain(u)!=domain(url) or not u.startswith('https://'):continue
        for k in allowed:
            if k in LINKS and re.search(LINKS[k],label.strip(),re.I):links.setdefault(k,u)
    if social:e['social']=sorted(social)[:8]
    if links:e['actions']=links
    media=[clean(x,url) for x in page.images if isinstance(x,str)]
    if any(media):e['media']=sorted(set(filter(None,media)))[:10]
    return e
def request(url,etag=None,limit=1500000):
    p=urlsplit(url)
    if not domain(url) or p.scheme!='https' or p.port not in (None,443) or p.username or p.password or '\\' in url:raise ValueError('HTTPS only')
    host=p.hostname.encode('idna').decode()
    ips=socket.getaddrinfo(host,443,type=socket.SOCK_STREAM)
    if not ips or any(not ipaddress.ip_address(x[4][0]).is_global for x in ips):raise ValueError('Non-public address')
    con=http.client.HTTPSConnection(host,timeout=9,context=ssl.create_default_context())
    con._create_connection=lambda address,*a,**kw:socket.create_connection((ips[0][4][0],443),timeout=9)
    try:
        headers={'User-Agent':AGENT,'Accept':'text/html,text/plain','Accept-Encoding':'identity'}
        if etag:headers['If-None-Match']=etag
        con.request('GET',urlunsplit(('','',p.path or '/',p.query,'')),headers=headers)
        resp=con.getresponse()
        raw=resp.read(limit+1)
        if len(raw)>limit or resp.getheader('Content-Encoding','identity')!='identity':raise ValueError('unsupported response')
        return resp.status,dict((k.lower(),v) for k,v in resp.getheaders()),raw
    finally:con.close()
def fetch(url,etag=None):
    u=urlsplit(url);url=urlunsplit(('https',u.netloc,u.path or '/',u.query,''))
    if not domain(url):raise ValueError('invalid domain')
    checked={}
    for _ in range(4):
        p=urlsplit(url)
        if p.netloc not in checked:
            code,_,body=request('https://'+p.netloc+'/robots.txt',limit=256000)
            if code not in (200,404,410):return code,{},None,'robots unavailable'
            rules=urllib.robotparser.RobotFileParser()
            rules.parse(body.decode(errors='replace').splitlines() if code==200 else [])
            checked[p.netloc]=rules
        robot=checked[p.netloc]
        if not robot.can_fetch(AGENT,url) or robot.request_rate(AGENT) or (robot.crawl_delay(AGENT) or 0)>5:return 0,{},None,'robots restriction'
        sleep(max(1,robot.crawl_delay(AGENT) or 0))
        status,headers,raw=request(url,etag)
        if status in (301,302,303,307,308):
            target=clean(headers.get('location'),url)
            if not target.startswith('https://') or domain(target)!=domain(url):return status,headers,None,'redirect review'
            url=target;continue
        if status!=200 or 'text/html' not in headers.get('content-type',''):return status,headers,None,'not refreshed'
        return status,headers,raw.decode('utf-8',errors='replace'),url
    return 0,{},None,'redirect limit'
def refresh(c,job):
    i=job['id'];d=get(c,i);code=0;h={};body=None;ref=job['url'];sig=job['signature'];detail={}
    if d['website']!=job['url']:return {'id':i,'result':'changed domain held'}
    try:
        code,h,body,ref=fetch(job['url'],job['etag'])
        result='cached' if code==304 else ref if body is None else 'parsed'
        if body:
            evidence=parse(body,ref,d)
            new=digest(evidence)
            if sig and sig!=new:issue(c,i,'website','structured evidence changed',65,ref)
            sig=new
            rank,high=compare(c,d,evidence,'listed public website',ref+'#'+new)
            detail={'signals':sorted(k for k,v in evidence.items() if v),'corroborated':high,'match_score':rank}
    except Exception as error:
        result=type(error).__name__;body=None
    ok=bool(body) or code==304
    # attempts stores the consecutive-failure streak; a successful refresh clears it.
    # Never-run jobs are identified by checked IS NULL, not by attempts.
    tries=0 if ok else job['attempts']+1
    due=(datetime.now(timezone.utc)+timedelta(days=30 if ok else min(14,2**tries))).isoformat()
    if tries>=3:issue(c,i,'website','refresh paused after retries',45,result)
    c.execute('update jobs set due=?,attempts=?,last_http=?,etag=?,signature=?,checked=? where id=?',(due,min(tries,3),code,h.get('etag') if body else job['etag'],sig,now(),i))
    entry=dict(id=i,template=d['template'],host=domain(job['url']),http=code,result=result,
               attempts=min(tries,3),streak_cleared=ok,**detail)
    event(c,'website',i,pack(entry));return entry

