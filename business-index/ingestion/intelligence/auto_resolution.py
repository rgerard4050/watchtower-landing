"""Conservative, operator-requested proposals. No writes or scheduling here."""
from collections import Counter
import math
import re
from urllib.parse import urlsplit

from audit import digest, template
from engine import get
import review

MERGE_MIN = .95
SEPARATE_MIN = .98
RULES = {'merge':'merge v2', 'separate':'keep separate v1'}


def merge_name(value):
    if not isinstance(value,str):
        return ''
    tokens = re.findall(r'[^\W_]+', value.casefold().replace("'",'').replace('\u2019','').replace('.',''))
    if tokens[:1]==['the']:
        tokens.pop(0)
    if tokens[-1:]==['the']:
        tokens.pop()
    if tokens and tokens[-1] in ('llc','inc','corp'):
        tokens.pop()
    if tokens[-1:]==['the']:
        tokens.pop()
    return ' '.join(tokens)


def nearby(x,y):
    # WGS84 local tangent plane for a building-scale comparison.
    if x is None or y is None:
        return False
    lat = math.radians((x[0]+y[0])/2)
    w = 1 - .00669437999014 * math.sin(lat)**2
    north = math.radians(x[0]-y[0]) * 6335439.327 / w**1.5
    east = math.radians(x[1]-y[1]) * 6378137 * math.cos(lat) / math.sqrt(w)
    return math.hypot(north,east) <= 40


def words(value):
    return ' '.join(re.findall(r'\w+', str(value or '').casefold()))


def name(value):
    return re.sub(r' (?:llc|l l c|inc)$', '', words(value))


def domain(value):
    if not value:
        return ''
    url = urlsplit(value)
    host = (url.hostname or '').lower().removeprefix('www.')
    if url.scheme not in ('https','http') or not re.fullmatch(r'[\w.-]+\.[a-z]{2,}',host):
        raise ValueError('Unclear website')
    return host


def location(record):
    address = record.get('address') or ''
    # Ignore ZIP+4 only when comparing the same five-digit delivery area.
    address = re.sub(r'(\b\d{5})-\d{4}$',r'\1',address.strip())
    units = re.findall(r'(?:\b(?:suite|ste|unit|apt|bldg|floor|flr|building)\.?\s*|#\s*)([\w-]+)',address,re.I)
    suite = str(record.get('suite') or '').strip().upper()
    if len(units)>1 or (units and units[0].upper()!=suite):
        raise ValueError('Ambiguous unit')
    base = re.sub(r'(?:\b(?:suite|ste|unit|apt)\.?\s*|#\s*)[\w-]+(?=\s*,)', '', address, flags=re.I)
    return words(address),words(base),suite


def meters(point, other):
    if point is None or other is None:
        return None
    for lat,lon in (point,other):
        if not (28 < lat < 30 and -83 < lon < -81):
            raise ValueError('Invalid point')
    return math.hypot((point[0]-other[0])*111000,(point[1]-other[1])*97000)


def classify(score, x, y):
    if not MERGE_MIN <= score <= 1:
        return
    names = [name(r.get('name')) for r in (x,y)]
    phones = [review.normalized('phone',r.get('phone')) for r in (x,y)]
    sites = [domain(r.get('website')) for r in (x,y)]
    if not all(names) or not all(phones):
        return
    a,b = location(x),location(y)
    distance = meters(x.get('coordinates'),y.get('coordinates'))
    same_name = names[0]==names[1]
    same_phone = phones[0]==phones[1]
    same_site = bool(sites[0]) and sites[0]==sites[1]
    same_base = bool(a[1]) and a[1]==b[1] and bool(re.match(r'^\d+\s+\w+',a[1]))
    shared = any(x.get(k) and x[k]==y.get(k) for k in ('parent','franchise','social'))
    if score >= SEPARATE_MIN and same_base and a[2].isdigit() and b[2].isdigit() and int(a[2])!=int(b[2]):
        if not (same_name or same_phone or same_site or shared) and (distance is None or distance<=50):
            return 'separate','distinct units at the same address'
        return
    if score >= SEPARATE_MIN and not (same_name or same_phone or same_site or shared) and all(sites):
        brands = [name(r.get('franchise')) for r in (x,y)]
        if (all(brands) and all(isinstance(r.get('franchise'),str) for r in (x,y))
                and not set(brands[0].split()) & set(brands[1].split())
                and all(brand in n for brand,n in zip(brands,names))):
            return 'separate','distinct named franchises, phones and domains'
        if distance is not None and distance>16100 and a[1] and b[1] and a[1]!=b[1]:
            return 'separate','over ten miles apart without shared identifiers'
    canonical = merge_name(x.get('name'))
    if not canonical or canonical != merge_name(y.get('name')):
        return
    # Different industry classifications require manual identity review.
    if x.get('industry') and y.get('industry') and template(x['industry']) != template(y['industry']):
        return
    if x.get('industry') and y.get('industry') and x['industry'] != y['industry']:
        return
    if not same_phone or (all(sites) and not same_site):
        return
    if a[2] and b[2] and a[2]!=b[2]:
        return
    if same_base and a[0]==b[0] and a[2]==b[2]:
        return 'merge','matching name, phone and address'
    if nearby(x.get('coordinates'),y.get('coordinates')):
        return 'merge','matching name and phone, coordinates within 40 m'


def plan(c):
    queue = review.queue(c)
    pending = queue['review_pairs']
    blocked = {i for pair in review.decisions(c) for i in pair}
    for row in c.execute("SELECT id,detail FROM issues WHERE resolved IS NULL AND reason NOT IN ('missing','rights not established')"):
        blocked.update((row['id'],row['detail']))
    links = {}
    if c.execute("SELECT 1 FROM sqlite_master WHERE name='identity_links'").fetchone():
        for a,b in c.execute('SELECT a,b FROM identity_links WHERE active=1'):
            links.setdefault(a,set()).add(b)
            links.setdefault(b,set()).add(a)
    # An undone decision returns to manual review. Never silently propose it again.
    reviewed = set()
    if queue['version']:
        reviewed = {frozenset(row) for row in c.execute('SELECT a,b FROM match_reviews')}
    candidates = [p for p in pending if p['score']>=MERGE_MIN]
    strict_counts = Counter(i for p in candidates if p['score']>=SEPARATE_MIN for i in (p['a'],p['b']))
    counts = Counter(i for p in candidates for i in (p['a'],p['b']))
    actions = []
    for p in candidates:
        a,b = p['a'],p['b']
        if any(i in blocked or strict_counts[i]>1 for i in (a,b)):
            continue
        if links.get(a,set())-{b} or links.get(b,set())-{a}:
            continue
        x,y = get(c,a),get(c,b)
        try:
            decision = classify(p['score'],x,y)
        except (TypeError,ValueError,AttributeError):
            continue
        if decision:
            action,reason = decision
            if action=='merge' and (frozenset((a,b)) in reviewed or counts[a]>1 or counts[b]>1):
                continue
            if action=='separate' and b in links.get(a,set()):
                continue
            actions.append(dict(action=action,a=a,b=b,confirmed=True,
                                snapshot=review.snapshot(c,a,b),note='Automatic: '+RULES[action]+' - '+reason))
    merges = sum(r['action']=='merge' for r in actions)
    summary = dict(merge=merges,separate=len(actions)-merges,manual=len(pending)-len(actions),
                   version=queue['version'],preview=digest([pending,actions,queue['version']]))
    return summary,actions

