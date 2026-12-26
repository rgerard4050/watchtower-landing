"""Check only packaged public artifacts. No remote requests."""
import hashlib
import json
import re
import sys
from pathlib import Path

package = Path(sys.argv[1])
site = package / 'assets/business-index'
manifest = json.loads((package / 'artifact-manifest.json').read_text())
urls, titles, descriptions = set(), set(), set()
profiles = 0
for name, digest in manifest['sha256'].items():
    data = (site / name).read_bytes()
    assert hashlib.sha256(data).hexdigest() == digest, name
    if not name.endswith('.html'):
        continue
    html = data.decode()
    for pattern, seen in [(r'<title>(.*?)</title>', titles),
                          (r'<meta name="description" content="([^"]+)"', descriptions),
                          (r'<link rel="canonical" href="([^"]+)"', urls)]:
        value, = re.findall(pattern, html)
        assert value and value not in seen, (name, value)
        seen.add(value)
    assert value.startswith('https://directory.ocalaassetsecurity.com/business-index/'), value
    assert 'content="index,follow"' in html, name
    if name.startswith('profiles/'):
        profiles += 1
        assert all(key in html for key in ('"Place"', 'BreadcrumbList', 'Overture')), name
        if manifest.get('downloads_only'):
            assert 'data:application/json;base64,' in html and '/business-index/intake' not in html, name
        else:
            assert all(key in html for key in ('/business-index/intake','claim','correct')), name
links = re.findall('<loc>(.*?)</loc>', (site / 'sitemaps/directory-1.xml').read_text())
assert set(links) == urls and len(links) == len(urls) == 3959
assert profiles == 3265
print(len(urls), 'unique sitemap URLs, titles and descriptions;', profiles, 'profiles')
