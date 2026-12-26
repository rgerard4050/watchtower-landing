"""Package the accepted Business Index export in the existing Cloudflare workspace."""
import argparse
import hashlib
import json
from pathlib import Path
import re
from shutil import copy2

ROOT = Path(__file__).resolve().parents[3]
FILES = {'index.html', 'locations.html', 'industries.html', 'developers.html',
         'sources.html', 'sitemap.xml', 'openapi.json', 'llms.txt'}
GROUPS = {'assets': {'.css', '.js', '.json'}, 'profiles': {'.html'}, 'locations': {'.html'},
          'industries': {'.html'}, 'sitemaps': {'.xml'}, 'licenses': {'.txt'}}


def catalog_files(candidate):
    source = candidate / 'business-index'
    if not all((source / file).is_file() for file in FILES):
        raise ValueError('The accepted public artifact is incomplete')
    entries = []
    for file in sorted(path for path in source.rglob('*') if path.is_file()):
        relative = file.relative_to(source)
        parts = relative.parts
        if (file.is_symlink() or any(not re.fullmatch(r'[a-z0-9][a-z0-9._-]*', part) for part in parts)
                or (parts[0] not in FILES if len(parts) == 1 else file.suffix not in GROUPS.get(parts[0], set()))):
            raise ValueError(f'File outside the public artifact contract: {relative}')
        entries.append((file, relative))
    return entries


def search_home(html):
    """Opt in only on a host with the same-origin search Worker."""
    marker = '<form id="directory-search"'
    if html.count(marker) != 1 or 'data-search-api=' in html:
        raise ValueError('Unexpected directory search template')
    return html.replace(marker, marker + ' data-search-api="/api/search"')


def prepare_pages(acquisition, snapshot, target, *, search_api=False):
    """Render directly into a Pages upload using only the pinned public field set."""
    from public_downloads import PublicDownloads
    from render_catalog import public_record, render_catalog

    origin = 'https://directory.ocalaassetsecurity.com'
    reader = PublicDownloads(snapshot)
    raw = json.loads((acquisition / 'launch-cohort-v1.json').read_bytes())['profiles']
    records = [public_record(row, origin) for row in raw]
    if len(records) != len(reader.rows) or {r['slug']: r for r in records} != reader.rows:
        raise ValueError('Public fields differ from the approved download snapshot')
    if target.exists():
        raise ValueError('Pages upload destination already exists')
    payload = {'profiles': [{k: v for k, v in row.items() if k != 'aliases'} for row in raw]}
    result = render_catalog(payload, target, origin, acquisition / 'license-evidence')
    if search_api:
        home = target / 'business-index/index.html'
        home.write_text(search_home(home.read_text(encoding='utf8')), encoding='utf8')
    return {**result, **_finish_pages(reader, target)}


def _finish_pages(reader, target):
    from seo_preflight import audit

    files = catalog_files(target)
    if {p.stem for _, p in files if p.parts[0] == 'profiles'} != reader.rows.keys():
        raise ValueError('Pages profiles differ from the approved snapshot')
    if {p.name for p in target.iterdir()} != {'business-index', 'robots.txt'}:
        raise ValueError('Unexpected file in Pages upload')
    if len(files) + 4 > 20000:
        raise ValueError('Cloudflare Pages free file allowance exceeded')
    for path, relative in files:
        if path.suffix == '.html':
            html = reader.render(relative.as_posix(), path.read_text(encoding='utf8'))
            if 'action="/business-index/intake"' in html or 'href="/api/' in html:
                raise ValueError(f'Unserved public interface in {relative}')
            path.write_text(html, encoding='utf8', newline='\n')
    results = audit(target)
    if not results['pass'] or results['indexable_pages'] != results['sitemap_urls']:
        raise ValueError(f'Invalid Pages sitemap or metadata: {results["issues"][:3]}')
    (target / '_headers').write_text(
        '/*\n  X-Content-Type-Options: nosniff\n'
        'https://watchtower-business-index.pages.dev/*\n  X-Robots-Tag: noindex, nofollow\n'
        'https://:deployment.watchtower-business-index.pages.dev/*\n  X-Robots-Tag: noindex, nofollow\n',
        encoding='utf8')
    (target / '_redirects').write_text('/ /business-index/ 302\n', encoding='utf8')
    (target / '404.html').write_text(
        '<!doctype html><meta name="robots" content="noindex"><title>Page unavailable</title>'
        '<a href="/business-index/">Search the Business Index</a>', encoding='utf8')
    return {'seo': results, 'files': len(files) + 4}


def prepare(candidate, infrastructure, name, downloads=None, expected_profiles=3265):
    reader = None
    if downloads:
        from public_downloads import PublicDownloads
        reader = PublicDownloads(downloads)
    if not re.fullmatch(r'business-index-[a-z0-9-]{1,60}', name):
        raise ValueError('Use an isolated business-index-* directory name')
    baseline = json.loads((infrastructure / 'wrangler.json').read_bytes())
    if not (infrastructure / 'toolchain/node_modules/wrangler/bin/wrangler.js').is_file():
        raise ValueError('The existing Wrangler toolchain is required')
    entries = catalog_files(candidate)
    profiles = sum(relative.parts[0] == 'profiles' for _, relative in entries)
    if expected_profiles not in (25, 3265, 16512):
        raise ValueError('Only independently verified profile cohorts are supported')
    if profiles != expected_profiles:
        raise ValueError(f'Expected {expected_profiles} profiles, found {profiles}')

    # The independently checked host overlay contains only public HTML, sitemaps and robots.
    overlay = infrastructure / 'business-index-pages-5c52986' / 'indexing-candidate' / 'overlay'
    if expected_profiles == 3265 and not (overlay / 'robots.txt').is_file():
        raise ValueError('Verified directory overlay required')
    if expected_profiles in (25, 16512) and not (candidate / 'robots.txt').is_file():
        raise ValueError('Pilot or national cohort requires its own reviewed robots file')
    target = infrastructure / name
    target.mkdir(exist_ok=False)
    manifest = {'profiles': profiles, 'static_assets': len(entries), 'asset_bytes': 0, 'sha256': {}}
    if reader:
        manifest['downloads_only'] = True
    for file, relative in entries:
        destination = target / 'assets/business-index' / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        mapped = overlay / 'business-index' / relative
        if mapped.is_symlink():
            raise ValueError('No overlay symlinks')
        copy2(mapped if expected_profiles == 3265 and mapped.is_file() else file, destination)
        page = re.search(r'/page/(\d+)\.html$', relative.as_posix())
        if page:
            source = destination.read_text(encoding='utf8')
            source = re.sub(r'(<meta (?:name="description"|property="og:description") content=")',
                            lambda match: match[1] + 'Page ' + page[1] + '. ', source)
            destination.write_bytes(source.encode('utf8'))
        if reader and relative.suffix == '.html':
            html = reader.render(relative.as_posix(), destination.read_text(encoding='utf8'))
            destination.write_bytes(html.encode('utf8'))
        with destination.open('rb') as data:
            manifest['sha256'][relative.as_posix()] = hashlib.file_digest(data, 'sha256').hexdigest()
        manifest['asset_bytes'] += destination.stat().st_size
    copy2(overlay / 'robots.txt' if expected_profiles == 3265 else candidate / 'robots.txt', target / 'assets/robots.txt')
    copy2(Path(__file__).with_name('worker.mjs'), target / 'worker.mjs')
    runtime = target / 'runtime'
    runtime.mkdir()
    copy2(Path(__file__).parent.parent / 'protected-preview/snapshot.cjs', runtime / 'snapshot.cjs')
    for module in ('bi-api.cjs', 'bi-mcp.cjs'):
        copy2(ROOT / 'lib' / module, runtime / module)
    config = {
        'name': 'watchtower-business-index', 'main': './worker.mjs',
        'compatibility_date': baseline['compatibility_date'], 'compatibility_flags': baseline['compatibility_flags'],
        'workers_dev': False, 'preview_urls': False,
        'assets': {'directory': './assets', 'binding': baseline['assets']['binding'],
                   'html_handling': 'none', 'run_worker_first': True},
    }
    (target / 'wrangler.json').write_text(json.dumps(config, indent=2) + '\n', encoding='utf-8')
    (target / 'artifact-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    return {'directory': str(target), **{key: value for key, value in manifest.items() if key != 'sha256'}}


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('candidate', type=Path)
    cli.add_argument('infrastructure', type=Path)
    cli.add_argument('name')
    cli.add_argument('--downloads', type=Path, help='Pinned public cohort for offline profile downloads without intake')
    cli.add_argument('--expected-profiles', type=int, choices=(25, 3265, 16512), default=3265,
                     help='Explicit opt-in to the reviewed national cohort; default preserves first launch')
    args = cli.parse_args()
    print(json.dumps(prepare(args.candidate, args.infrastructure, args.name, args.downloads, args.expected_profiles)))
