"""Prepare a local review build from reconciled staging evidence. Never activates a release."""
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re
import sys

from render_catalog import render_catalog

STATES = {'ny':'New York','tx':'Texas','or':'Oregon','ct':'Connecticut','co':'Colorado'}
def read(file):
    return json.loads(file.read_bytes())

def registrations(root):
    previous, = root.glob('national-expansion-*/registries')
    batch = root / 'national-b03'
    checks = read(batch/'staging-manifest.json')
    assert len(checks)==5 and sum(c['n'] for c in checks)==12989
    output = []
    for check in checks:
        state = check['state']
        folder, = batch.glob(state+'-*')
        provider = folder.name
        old = {json.loads(line)['identifier'] for line in (previous/provider/'observations.jsonl').read_bytes().splitlines()}
        rows = [json.loads(line) for line in (folder/'observations.jsonl').read_bytes().splitlines()]
        receipt = read(folder/'page-0002.receipt.json')
        grouped = defaultdict(list)
        entries = []
        for r in rows:
            ident = r['identifier']
            if ident in old:
                continue
            if r['source_sha256'] != receipt['sha256'] or not re.fullmatch('[A-Za-z0-9.-]+',ident):
                raise ValueError('Invalid receipt or ID')
            entries.append(provider+':'+ident+'|'+r['name'])
            grouped[ident].append(r)
        if sha256('\n'.join(entries).encode()).hexdigest()!=check['digest'] or len(grouped)!=check['n']:
            raise ValueError('Staging identity digest mismatch: '+provider)
        for ident, facts in grouped.items():
            r = facts[0]
            status = r.get('entitystatus') or r.get('status') or {
              'tx':'Right to transact code '+str(r.get('right_to_transact_business_code') or 'unavailable'),
              'ny':'Listed in Active Corporations','or':'Listed in Active Businesses'
            }.get(state,'Status unavailable')
            date = r['registered_on']
            if date and not '1700-01-01' <= date <= receipt['collected_at'][:10]:
                date = None
            output.append(dict(number=ident, slug='us-'+state+'-'+ident.lower().replace('.', '-dot-'),
                name=r['name'], state_code=state.upper(),region=STATES[state], status=status,
                filed=date, checked=receipt['collected_at'][:10], entity_type=r.get('entity_type'),
                source=receipt['endpoint'].split('/resource/')[0]+'/d/'+receipt['endpoint'].split('/resource/')[1].split('.')[0],
                industry=('NAICS '+r['naics_code']) if r.get('naics_code') else '',
                aliases=sorted({x['name'] for x in facts}-{r['name']})))
    # Include later recent filings only where the staging export and receipt agree.
    recent = read(root/'national-b04/registry.json')
    if recent['project']!='mxfpeayghriqoctjzqlz':
        raise ValueError('Unexpected staging project')
    ny = root/'national-b04/ny-dos-active-corporations'
    evidence = {r['identifier']:r for r in map(json.loads,(ny/'observations.jsonl').read_bytes().splitlines())}
    known = {r['slug'] for r in output}
    for item in recent['registrations']:
        ident = item['id']
        slug = 'us-ny-'+ident
        if slug in known or item['provider']!=ny.name or ident not in evidence:
            continue
        record = evidence[ident]
        if (item['sha'],item['locator'],item['name'],item['filed']) != (
                record['source_sha256'],record['source_locator'],record['name'],record['registered_on']):
            raise ValueError('Inconsistent recent filing')
        output.append(dict(number=ident,slug=slug,name=item['name'],state_code='NY',region='New York',
            status='Listed in Active Corporations',filed=item['filed'],checked=record['collected_at'][:10],
            entity_type=record['entity_type'],source=item['source'],industry='',aliases=[]))
    return output

def prepare(root):
    data = read(root/'launch-cohort-v1.json')
    data['registry_records'] = registrations(root)
    seen = {r['place_id'] for r in data['profiles']}
    for row in read(root/'national-b03/FL-03-review.json')['profiles']:
        if row['place_id'] not in seen and row['name_matches'] and row['address_matches']:
            data['profiles'].append(row)
    data['review_history'] = {r['id']:r for r in read(root/'national-b04/website-review.json') if r['status'] in ('Site match','Operator listing','Redevelopment','Conflict')}
    return data

if __name__=='__main__':
    root = Path.cwd()
    print(render_catalog(prepare(root), Path(sys.argv[1]), 'https://directory.ocalaassetsecurity.com', root/'license-evidence',
                         refresh_review='--refresh-review' in sys.argv))
