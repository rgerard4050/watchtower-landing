"""Read the approved directory locally. Write private SQL to stdout. No network."""
from collections import Counter
import hashlib
import json
import re
import sys
from pathlib import Path

EXPECTED_SEARCH = '6958693656e49128f55797992bb1fe2d152012007b3d4164c85f03c11eb2a4af'

def prepare(search):
    raw = Path(search).read_bytes()
    if hashlib.sha256(raw).hexdigest() != EXPECTED_SEARCH:
        raise ValueError('Review the changed public release before linking records')
    public = {(row[1], row[0]) for row in json.loads(raw)}
    source = Path(__file__).resolve().parents[1] / 'milestone3/data/marion-service-area-dbpr.json'
    body = source.read_bytes().replace(b'\r\n', b'\n')
    digest = hashlib.sha256(body).hexdigest()
    addresses = Path(search).with_name('mapped-addresses.json').read_bytes()
    if hashlib.sha256(addresses).hexdigest() != '22a9a251c4622f2edfb798be95796b8c527db8f9b8bd88f25523aad32731ceda':
        raise ValueError('Unexpected public address manifest')
    published = {pid: address for address, pid in json.loads(addresses)}
    links = []
    for p in json.loads(body)['profiles']:
        if p['individual'] is not False:
            continue
        if (p['id'], p['name']) not in public or not p['serviceArea'].endswith('Marion County, FL'):
            raise ValueError('Public ID, name or county mismatch')
        for lic in p['licenses']:
            number = lic['number'].strip().upper()
            if not re.fullmatch(r'[A-Z]{1,8}[0-9]{3,16}', number):
                raise ValueError('Unrecognized DBPR identifier')
            key = hashlib.sha256(('us-fl:dbpr:' + number).encode()).hexdigest()
            links.append([key, p['id'], p['name'], p['serviceArea'], None, digest])
    if len({row[0] for row in links}) != len(links):
        raise ValueError('Ambiguous license key')
    overrides = (source.parents[1] / 'marion-hygiene-overrides.json').read_bytes().replace(b'\r\n', b'\n')
    audit_digest = hashlib.sha256(overrides).hexdigest()
    stamps = json.loads(overrides)['dbprVerified']
    frequency = Counter(l['license_number'] for p in stamps for l in p['licenses'])
    seen = {r[0] for r in links}
    for p in stamps:
        if (p['id'], p['name']) not in public:
            raise ValueError('Unrecognized directory profile')
        for lic in p['licenses']:
            number = lic['license_number']
            if frequency[number] != 1:
                continue
            key = hashlib.sha256(('us-fl:dbpr:' + number).encode()).hexdigest()
            if key in seen:
                raise ValueError('Conflicting storefront association')
            links.append([key, p['id'], p['name'], None, published.get(p['id']), audit_digest])
    data = json.dumps(links, separators=(',', ':')).replace("'", "''")
    return f"""WITH refs AS (
      SELECT elem->>0 AS k, elem->>1 AS id, elem->>2 AS label, elem->>3 AS area, elem->>4 AS addr, elem->>5 AS digest
      FROM jsonb_array_elements('{data}'::jsonb) AS t(elem)
    ), matches AS (
      INSERT INTO business_index.marion_directory_match(entity_key,public_id,display_name,service_area,published_address,source_sha256)
      SELECT c.entity_key,r.id,r.label,r.area,r.addr,r.digest FROM business_index.marion_current c
      JOIN refs r ON r.k=encode(sha256(convert_to(c.entity_key,'UTF8')),'hex')
      WHERE c.provider_key='fl-dbpr-marion-construction'
      ON CONFLICT DO NOTHING RETURNING public_id
    ) SELECT count(*) AS matched_licenses,count(DISTINCT public_id) AS distinct_profiles FROM matches;"""

if __name__ == '__main__':
    print(prepare(sys.argv[1]))
