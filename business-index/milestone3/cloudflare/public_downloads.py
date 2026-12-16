"""Build free, read-only profile downloads while hosted submissions are unavailable."""
from base64 import b64encode
import hashlib
import json
import re
from prepare_snapshot import ACCEPTED

class PublicDownloads:
    def __init__(self,path):
        data=path.read_bytes()
        if hashlib.sha256(data).hexdigest()!=ACCEPTED:
            raise ValueError('Snapshot differs from accepted release')
        self.rows={r['slug']:r for r in json.loads(data)['rows']}

    def render(self,name,html):
        if name=='index.html':
            return (html.replace('Business name, registration number, city or ZIP code','Business name, city or ZIP code')
                    .replace('Name, registration number, city or ZIP','Name, city or ZIP')
                    .replace('State records describe legal filings. Place listings describe business locations.',
                             'These listings describe business locations.'))
        if name=='sources.html':
            return html.replace('The business can submit corrections for review.',
                                'Online claims and corrections are temporarily unavailable.')
        if name=='developers.html':
            html=html.replace('The read-only API and MCP tools return public records with their canonical profiles and source evidence.',
                'Download a free JSON record from each profile. API and MCP access is in protected testing. The examples below describe the planned public interface.')
            return html.replace('<a href="/api/v1/coverage">Coverage and freshness</a>','<a href="/business-index/sources">Sources and freshness</a>')
        if not name.startswith('profiles/') or not name.endswith('.html'):
            return html
        row=self.rows[name[9:-5]]
        prefix='<a href="/api/v1/businesses/'+row['id']+'">'
        markers=[prefix+label+'</a>' for label in ('Machine-readable record','View record data')]
        if sum(html.count(m) for m in markers)!=1 or html.count('action="/business-index/intake"')!=2:
            raise ValueError('Unexpected profile template')
        marker=next(m for m in markers if m in html)
        encoded=b64encode(json.dumps(row,ensure_ascii=False,indent=2).encode()).decode()
        download=('<a download="'+row['slug']+'.json" href="data:application/json;base64,'+
                  encoded+'">Download free business record (JSON)</a>')
        html=html.replace(marker,download)
        html,n=re.subn(r'<details><summary>Claim this listing</summary>.*?</details><details><summary>Suggest a correction</summary>.*?</details>',
                        '<p class="notice">Online claims and corrections are temporarily unavailable. Check the source and contact the business before relying on this listing.</p>',html,flags=re.S)
        if n!=1 or '/business-index/intake' in html:
            raise ValueError('Review form still active')
        return html
