"""Prepare only the files needed to add the catalog to the existing Vercel project."""
from argparse import ArgumentParser
from pathlib import Path
import json
from shutil import copytree

from publish_interfaces import ENDPOINTS
from render_catalog import TRAINING, TRAINING_PATHS
from render_public_site import DEFAULT_ORIGIN


def build(candidate, vercel, robots, destination):
    config = json.loads(vercel.read_text(encoding='utf-8-sig'))
    if not config.get('cleanUrls') or not (candidate / 'business-index' / 'sitemap.xml').is_file():
        raise ValueError('The overlay requires clean URLs and a rendered release candidate')
    api_names = ('search', 'business', 'history', 'industries', 'locations', 'commercial_activity', 'coverage')
    added = []
    for route, operation in zip(ENDPOINTS, api_names):
        dynamic = '{id}' in route
        added.append({'source': route.replace('{id}', ':id'),
                      'destination': f'/api/bi?resource={operation}' + ('&id=:id' if dynamic else '')})
    added += [
        {'source': '/business-index/intake', 'destination': '/api/bi?resource=feedback'},
        {'source': '/business-index/mcp', 'destination': '/api/bi?resource=mcp'},
        {'source': '/business-index', 'destination': '/public-business-index/index'},
        {'source': '/business-index/:path*', 'destination': '/public-business-index/:path*'},
    ]
    existing = config.get('rewrites', [])
    if {row['source'] for row in existing} & {row['source'] for row in added}:
        raise ValueError('Existing deployment config already owns a candidate route')
    config['rewrites'] = added + existing
    config.setdefault('redirects', []).extend([
        {'source': '/public-business-index', 'destination': '/business-index', 'permanent': True},
        {'source': '/public-business-index/:path*', 'destination': '/business-index/:path*', 'permanent': True},
    ])
    current = robots.read_text(encoding='utf-8-sig').strip()
    if any('user-agent: ' + agent.casefold() in current.casefold() for agent in TRAINING):
        raise ValueError('Merge existing rules for training crawlers before preparing the overlay')
    wildcard = []
    active = False
    for line in current.splitlines():
        rule, _, value = line.partition(':')
        if rule.strip().casefold() == 'user-agent':
            active = value.strip() == '*'
        if active and rule.strip().casefold() in {'allow', 'disallow'}:
            wildcard.append(line)
    additions = ['\n'.join([f'User-agent: {agent}', *wildcard, *(f'Disallow: {route}' for route in TRAINING_PATHS)])
                 for agent in TRAINING]
    additions.append('Sitemap: ' + DEFAULT_ORIGIN + '/business-index/sitemap.xml')
    destination.mkdir(parents=True, exist_ok=False)
    (destination / 'api').mkdir()
    (destination / 'lib').mkdir()
    (destination / 'api' / 'bi.js').write_text('module.exports = require("../lib/bi-api.cjs");\n', encoding='utf8')
    root = Path(__file__).resolve().parents[2]
    for name in ('bi-api.cjs', 'bi-mcp.cjs'):
        (destination / 'lib' / name).write_bytes((root / 'lib' / name).read_bytes())
    (destination / 'vercel.json').write_text(json.dumps(config, indent=2) + '\n', encoding='utf8')
    (destination / 'robots.txt').write_text(current + '\n\n' + '\n\n'.join(additions) + '\n', encoding='utf8')
    copytree(candidate / 'business-index', destination / 'public-business-index')
    artifacts = [file for file in destination.rglob('*') if file.is_file()]
    return {'files': len(artifacts), 'bytes': sum(file.stat().st_size for file in artifacts), 'added_rewrites': len(added)}


if __name__ == '__main__':
    cli = ArgumentParser(description=__doc__)
    for argument in ('candidate', 'vercel', 'robots', 'destination'):
        cli.add_argument(argument, type=Path)
    args = cli.parse_args()
    print(json.dumps(build(args.candidate, args.vercel, args.robots, args.destination)))
