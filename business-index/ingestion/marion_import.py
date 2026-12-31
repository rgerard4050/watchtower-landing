"""Prepare private SQL from a prefiltered Marion JSON file. Never fetch a source URL."""
import argparse
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re

FEEDS = {
    'fl-dbpr-marion-food': 'https://www2.myfloridalicense.com/sto/file_download/extracts/hrfood5.csv',
    'fl-dbpr-marion-construction': 'https://www2.myfloridalicense.com/sto/file_download/extracts/CONSTRUCTIONLICENSE_1.csv',
}
SUNBIZ = 'fl-sunbiz-marion'
REGISTRY = re.compile(r'https://sftp\.floridados\.gov/Public/doc/cor/[0-9]{8}c\.txt')
FIELDS = {'provider_key', 'source_url', 'source_date', 'checked_at', 'rows'}


def unique_object(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError('Repeated JSON key')
    return obj


def prepare_marion(data):
    if not isinstance(data, dict) or set(data) != FIELDS:
        raise ValueError('A prefiltered Marion publisher envelope is required')
    source, url = data['provider_key'], data['source_url']
    registration = source == SUNBIZ
    if not isinstance(url, str) or not (REGISTRY.fullmatch(url) if registration else FEEDS.get(source) == url):
        raise ValueError('Unapproved source')
    day = date.fromisoformat(data['source_date'])
    checked = datetime.fromisoformat(data['checked_at'])
    if (checked.utcoffset() is None or checked > datetime.now(timezone.utc)
            or day > checked.astimezone(timezone.utc).date()):
        raise ValueError('Use the actual collection time with UTC offset')
    items = data['rows']
    if not isinstance(items, list) or not 1 <= len(items) <= 20000:
        raise ValueError('Missing or oversized batch')
    seen, locators, batch = set(), set(), []
    for i, row in enumerate(items, 1):
        if not isinstance(row, dict) or set(row) != {'entity','locator','fact'}:
            raise ValueError(f'Unexpected fields in row {i}')
        key, loc, fact = row['entity'], row['locator'], row['fact']
        if not isinstance(fact, dict) or not all(isinstance(v, str) and v.strip() == v for v in fact.values()):
            raise ValueError(f'Invalid fields at row {i}')
        if not re.fullmatch(r'[A-Za-z0-9:._-]{1,120}', loc) or key in seen or loc in locators:
            raise ValueError(f'Invalid locator or duplicate identity at row {i}')
        if registration:
            valid = (fact.get('county_geoid') == '12083' and fact.get('principal_state') == 'FL'
                     and key == 'us-fl:sunbiz:' + fact.get('registration_id', '')
                     and re.fullmatch(r'us-fl:sunbiz:[A-Z0-9]{5,20}', key))
        else:
            valid = (fact.get('county_code') == '52'
                     and re.fullmatch(r'us-fl:dbpr:[A-Z]{1,8}[0-9]{3,16}', key))
        if not valid:
            raise ValueError(f'Missing Marion county proof or wrong source identity at row {i}')
        seen.add(key)
        locators.add(loc)
        batch.append(dict(row, kind='business_registration' if registration else 'license_record',
                          entity_kind='registration' if registration else 'license',
                          verification='publisher_extract', date=day.isoformat(), url=url))
    body = json.dumps(batch, ensure_ascii=True, separators=(',', ':')).replace("'", "''")
    # Provider, URL, day and timestamp are finite allowlist values or typed ISO strings.
    return ("BEGIN;\nSET LOCAL standard_conforming_strings=on;\n"
            "SELECT business_index.marion_apply("
            f"'{source}','{url}','{day.isoformat()}','{checked.isoformat()}','{body}'::jsonb);\nCOMMIT;\n")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('input', type=Path)
    cli.add_argument('--sql', required=True, type=Path)
    args = cli.parse_args()
    if (args.input.suffix.lower() != '.json' or args.sql.suffix.lower() != '.sql'
            or any(str(p).startswith(('//', '\\\\')) for p in (args.input, args.sql))
            or args.input.stat().st_size > 32_000_000):
        cli.error('Use a local, county-filtered JSON input and a private SQL output')
    data = json.loads(args.input.read_text(encoding='utf-8-sig'), object_pairs_hook=unique_object)
    sql = prepare_marion(data)
    with args.sql.open('x', encoding='utf-8') as f:
        f.write(sql)
    print(f"Prepared {len(data['rows'])} source keys. Keep the SQL private.")


if __name__ == '__main__':
    main()
