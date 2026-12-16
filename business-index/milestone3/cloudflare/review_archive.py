"""Validate and archive the static registry candidate. No deployment or token access."""
import hashlib
import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET
import zipfile
from prepare import catalog_files

def archive(root, output):
    files = catalog_files(root)
    home = 'https://directory.ocalaassetsecurity.com/business-index'
    paths = set()
    search = set()
    routes = set()
    listed = []
    observations = 0
    with zipfile.ZipFile(output, 'x', zipfile.ZIP_DEFLATED, compresslevel=4) as z:
        for path, relative in files:
            name = relative.as_posix()
            raw = path.read_bytes()
            if name.startswith('assets/search-'):
                for row in json.loads(raw):
                    if row[1] in search:
                        raise ValueError('Duplicate search entry')
                    search.add(row[1])
            if name.startswith('sitemaps/'):
                listed.extend(x.text for x in ET.fromstring(raw).findall('.//{*}loc'))
            if name.endswith('.html'):
                route = home + ('/' if name=='index.html' else '/'+name[:-5])
                if f'rel="canonical" href="{route}"'.encode() not in raw:
                    raise ValueError('Canonical mismatch: '+name)
                routes.add(route)
                if name.startswith('profiles/'):
                    paths.add(relative.stem)
                    observations += b'Commercial observations' in raw
                    if not all(key in raw for key in [b'<h1>',b'application/ld+json',b'<time',b'index,follow']):
                        raise ValueError('Incomplete profile: '+name)
            z.writestr('business-index/'+name,raw)
        z.write(root/'robots.txt','robots.txt')
    if paths!=search or len(paths)!=16512 or set(listed)!=routes or len(listed)!=len(routes):
        raise ValueError((len(paths),len(search),len(listed),len(routes)))
    with zipfile.ZipFile(output) as z:
        if z.testzip(): raise ValueError('Invalid archive')
    print(json.dumps(dict(profiles=len(search),pages=len(routes),history=observations,
        files=len(files)+1,sha256=hashlib.sha256(output.read_bytes()).hexdigest())))

if __name__=='__main__':
    archive(Path(sys.argv[1]),Path(sys.argv[2]))
