"""Build a route-free, disabled API package from the reviewed Preview projection."""
import hashlib
import json
import sys
from pathlib import Path
from shutil import copyfile

ACCEPTED = '781a7b9ed86b177a57e196c18e0683462938f32e5babd28e9af49017c66a1c15'

def package(source, target):
    here = Path(__file__).resolve().parent
    data = source.read_bytes()
    if hashlib.sha256(data).hexdigest() != ACCEPTED:
        raise ValueError('Unapproved snapshot')
    target.mkdir(exist_ok=False)
    (target/'runtime').mkdir()
    (target/'assets/private-index').mkdir(parents=True)
    (target/'assets/private-index/cohort.json').write_bytes(data)
    for name in ('bi-api.cjs','bi-mcp.cjs'):
        copyfile(here.parents[2]/'lib'/name, target/'runtime'/name)
    copyfile(here.parent/'protected-preview/snapshot.cjs',target/'runtime/snapshot.cjs')
    copyfile(here/'worker.mjs',target/'worker.mjs')
    config = dict(name='watchtower-index-read',main='./worker.mjs',compatibility_date='2026-08-04',
                  compatibility_flags=['nodejs_compat'],workers_dev=False,preview_urls=False,
                  assets=dict(directory='./assets',binding='ASSETS',html_handling='none',run_worker_first=True),
                  vars=dict(WT_BI_READ_MODE='snapshot', WT_BI_PUBLIC_APPROVED='0', WT_BI_INDEX_APPROVED='0'))
    (target/'wrangler.json').write_text(json.dumps(config,indent=2)+'\n')

if __name__ == '__main__':
    package(Path(sys.argv[1]),Path(sys.argv[2]))
