"""Validate one geographic batch and emit an inactive local release, never publish."""
import argparse, collections, hashlib, io, json, re
from pathlib import Path
from prepare_catalog_db import prepare
from render_catalog import public_record, NOTICE_FILES

def validate(root, manifest, state, sequence, out):
    def require(ok, message):
        if not ok:
            raise ValueError(message)
    meta=json.loads(manifest.read_bytes())
    require(meta['approved'] is False, 'Expected a review-only manifest')
    batch, = [b for b in meta['batches'] if (b['state'],b['sequence'])==(state,sequence)]
    ids=set(batch['ids'])
    require(0<len(ids)==len(batch['ids'])<=250 and not ids.intersection(i['id'] for i in meta['held']), 'Invalid membership')
    live=json.loads((root/'launch-cohort-v1.json').read_bytes())['profiles']
    require(len(live)==3265 and ids.isdisjoint(r['place_id'] for r in live),'Published overlap')
    places={}
    for filename,digest in meta['inputs'].items():
        require(Path(filename).name==filename and filename.endswith('.json'),'Invalid source name')
        path, = list(root.rglob(filename))
        data=path.read_bytes()
        require(hashlib.sha256(data).hexdigest()==digest,'Source drift')
        for row in json.loads(data)['profiles']:
            require(row['place_id'] not in places,'Duplicate source ID')
            places[row['place_id']]=row
    require(all(places[r['place_id']]==r for r in live),'Published profile drift')
    def key(row):
        return tuple(re.sub(r'\W','',row[k].casefold()) for k in ('display_name','address','city','state_code'))
    counts=collections.Counter(map(key,places.values()))
    extra=[places[k] for k in batch['ids']]
    require(all(r['state_code']==state and r['county_geoid'] in batch['counties'] and counts[key(r)]==1 for r in extra),'Geography or duplicate review needed')
    for name,marker in NOTICE_FILES:
        require(marker.encode() in (root/'license-evidence'/name).read_bytes(),'Missing notice')
    origin='https://directory.ocalaassetsecurity.com'
    candidate=live+extra
    stream=io.StringIO()
    result=prepare({'profiles':candidate},stream,origin)
    require(result['active'] is False and result['profiles']==len(candidate),'Unsafe release state')
    result.update(state=state,sequence=sequence,counties=batch['counties'],unchanged=len(live),added=len(extra),
        industries=len(set(r['industry'] for r in extra)),missing={k:sum(not r.get(k) for r in extra) for k in ('website','phone','postal_code')},
        licenses=sorted(set(x for r in extra for x in r['licenses'])),inputs=meta['inputs'],approved=False)
    out.mkdir(exist_ok=False)
    (out/'inactive.sql').write_text(stream.getvalue(),encoding='utf8')
    (out/'review.json').write_text(json.dumps([public_record(r,origin) for r in extra],indent=2),encoding='utf8')
    (out/'summary.json').write_text(json.dumps(result,indent=2))
    print(json.dumps(result))

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ['root','manifest','out']:
        parser.add_argument(name,type=Path)
    parser.add_argument('state')
    parser.add_argument('sequence',type=int)
    validate(**vars(parser.parse_args()))
