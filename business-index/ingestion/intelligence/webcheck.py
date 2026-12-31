"""Offline page parsing only. Network discovery is retired."""
from engine import *
from html.parser import HTMLParser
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
def request(*args, **kwargs):
    raise ValueError('Marion DBPR and Sunbiz only. Use a prefiltered input with marion_import.py.')


fetch = refresh = request
