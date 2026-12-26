"""Render private traffic reports from real aggregate exports and gateway logs."""
from argparse import ArgumentParser
from collections import Counter
from html import escape
import json
from pathlib import Path
import re

from render_founder_site import page


def source(path):
    return json.loads(path.read_text(encoding='utf-8-sig')) if path else None


def counts(data, label):
    if data is None:
        return '<p>Awaiting measured data from ' + label + '.</p>'
    if not isinstance(data, dict) or any(type(amount) is not int or amount < 0 for amount in data.values()):
        raise ValueError('Report inputs must contain aggregated nonnegative integer counts')
    rows = ''.join(f'<li>{escape(key)} · {amount:,}</li>' for key, amount in sorted(data.items(), key=lambda item: -item[1])[:25])
    return '<ul>' + rows + '</ul>' if rows else '<p>This export contains zero recorded activity.</p>'


def gateway_counts(path):
    totals, profiles, dimensions = Counter(), Counter(), Counter()
    for line in path.read_text(encoding='utf-8-sig').splitlines():
        row = json.loads(line)
        if row.get('source') != 'business-index' or row.get('channel') not in {'api', 'mcp'}:
            continue
        if not re.fullmatch(r'[a-z_]+', row.get('operation', '')):
            continue
        totals[row['channel'].upper() + ' ' + row['operation']] += 1
        if re.fullmatch(r'place-[a-f0-9-]{36}', row.get('profile', '')):
            profiles[row['profile']] += 1
            if re.fullmatch(r'[A-Z]{2}', row.get('state', '')):
                dimensions['State ' + row['state']] += 1
            if re.fullmatch(r"[\w &'-]{1,80}", row.get('industry', '')):
                dimensions['Industry ' + row['industry']] += 1
    return totals, profiles, dimensions


def render(destination, browser=None, crawler=None, search=None, gateway=None):
    totals, profiles, dimensions = gateway_counts(gateway) if gateway else (None, None, None)
    body = f'''<section><h2>Consented browser measurements</h2>{counts(source(browser), 'the directory analytics property')}</section>
<section><h2>Crawler traffic</h2>{counts(source(crawler), 'verified ingress log aggregates')}</section>
<section><h2>Search Console</h2>{counts(source(search), 'the Search Console property')}</section>
<section><h2>Public API and MCP</h2>{counts(totals, 'public gateway logs')}
<h3>Requested profiles</h3>{counts(profiles, 'public gateway logs')}
<h3>Geography and industry</h3>{counts(dimensions, 'public gateway logs')}</section>'''
    destination.write_text(page('Business Index traffic', body, has_report=False), encoding='utf8')


if __name__ == '__main__':
    cli = ArgumentParser(description=__doc__)
    cli.add_argument('destination', type=Path)
    for provider in ('browser', 'crawler', 'search', 'gateway'):
        cli.add_argument('--' + provider, type=Path)
    args = cli.parse_args()
    render(**vars(args))
