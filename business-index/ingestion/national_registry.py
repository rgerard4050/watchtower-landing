"""Acquire bounded government registration evidence. No establishment profiles are created."""
import argparse
from collections import Counter
import csv
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import ssl
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener

from ingest import archive_original, fact, iso_date, name_key, quarantine

SEC_URL = 'https://www.sec.gov/files/company_tickers.json'
USER_AGENT = 'WatchtowerBusinessIndex research@ocalaassetsecurity.com'
FORMAT_VERSION = 1
MAX_BYTES = 6_000_000


@dataclass(frozen=True)
class Source:
    label: str
    authority: str
    jurisdiction: str
    homepage: str
    permission: str
    columns: tuple[str, ...]
    default_status: str = ''

    @property
    def metadata(self):
        parts = urlsplit(self.homepage)
        return f'https://{parts.netloc}/api/views/{parts.path.rsplit("/", 1)[-1]}.json'

    def data_url(self, limit, offset):
        if self.homepage == SEC_URL:
            return SEC_URL
        parts = urlsplit(self.homepage)
        dataset = parts.path.rsplit('/', 1)[-1]
        query = urlencode({'$select': ','.join(self.columns), '$order': ':id', '$limit': limit, '$offset': offset})
        return f'https://{parts.netloc}/resource/{dataset}.csv?{query}'


SOURCES = {
    'ny-dos-active-corporations': Source(
        'Active Corporations', 'New York Department of State', 'US-NY', 'https://data.ny.gov/d/n9v6-gdp6',
        'https://data.ny.gov/d/77gx-ii52', ('dos_id', 'current_entity_name', 'initial_dos_filing_date', 'entity_type'),
        'listed_in_active_corporations'),
    'tx-active-franchise-taxpayers': Source(
        'Active Franchise Taxpayers', 'Texas Comptroller of Public Accounts', 'US-TX', 'https://data.texas.gov/d/9cir-efmm',
        'https://data.texas.gov/d/9cir-efmm', ('taxpayer_number', 'taxpayer_name', 'sos_charter_date',
                                                'taxpayer_organizational_type', 'right_to_transact_business_code')),
    'co-sos-business-entities': Source(
        'Business Entities in Colorado', 'Colorado Department of State', 'US-CO', 'https://data.colorado.gov/d/4ykn-tg5h',
        'https://data.colorado.gov/d/4ykn-tg5h', ('entityid', 'entityname', 'entityformdate', 'entitytype', 'entitystatus')),
    'or-sos-active-businesses': Source(
        'Active Businesses - ALL', 'Oregon Secretary of State', 'US-OR', 'https://data.oregon.gov/d/tckn-sxa6',
        'https://sos.oregon.gov/business/Pages/business-registration-data.aspx',
        ('registry_number', 'business_name', 'registry_date', 'entity_type', 'associated_name_type'), 'listed_in_active_businesses'),
    'ct-sos-business-master': Source(
        'Connecticut Business Registry - Business Master', 'Connecticut Secretary of the State', 'US-CT',
        'https://data.ct.gov/d/n7gp-d28j', 'https://data.ct.gov/d/n7gp-d28j',
        ('accountnumber', 'name', 'date_registration', 'business_type', 'status', 'naics_code')),
    'us-sec-company-tickers': Source(
        'SEC company ticker associations', 'U.S. Securities and Exchange Commission', 'US', SEC_URL,
        'https://www.sec.gov/about/webmaster-frequently-asked-questions', ('cik_str', 'title', 'ticker')),
    'fmcsa-company-census': Source(
        'FMCSA Company Census File', 'Federal Motor Carrier Safety Administration', 'US',
        'https://data.transportation.gov/d/az4n-8mr2',
        'https://data.transportation.gov/Trucking-and-Motorcoaches/Company-Census-File/az4n-8mr2',
        ('DOT_NUMBER', 'LEGAL_NAME', 'DBA_NAME', 'CARRIER_OPERATION', 'STATE')),
}

# Reference-package identities are aliases, never replacements for the existing canonical IDs.
SOURCE_ALIASES = {
    'OVERTURE': ('overture-places',),
    'SUNBIZ': ('sunbiz-corporate-daily', 'sunbiz-corporate-quarterly'),
    'DBPR': ('fl-dbpr-construction', 'fl-dbpr-electrical'),
    'FMCSA': ('fmcsa-company-census',),
    'SEC': ('us-sec-company-tickers',),
    'NY': ('ny-dos-active-corporations',),
    'CO': ('co-sos-business-entities',),
    'TX': ('tx-active-franchise-taxpayers',),
    'OR': ('or-sos-active-businesses',),
    'CT': ('ct-sos-business-master',),
}


class PublisherRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urlsplit(newurl).scheme != 'https' or urlsplit(newurl).netloc != urlsplit(req.full_url).netloc:
            raise ValueError('Unexpected publisher redirect')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(opener, url, limit=MAX_BYTES, *, method='GET'):
    request = Request(url, headers={'User-Agent': USER_AGENT, 'Accept-Encoding': 'identity'}, method=method)
    for attempt in range(3):
        try:
            with opener.open(request, timeout=18) as response:
                content = response.read(limit + 1)
                if len(content) > limit:
                    raise ValueError('Publisher response exceeds byte cap')
                return content, response.headers.get_content_type(), response.headers.get('Last-Modified')
        except HTTPError as error:
            if error.code not in {429, 500, 502, 503, 504} or attempt == 2:
                raise
            retry_after = error.headers.get('Retry-After', '')
            if retry_after.isdigit() and int(retry_after) > 10:
                raise
            time.sleep(max(2 ** attempt, int(retry_after) if retry_after.isdigit() else 0))
        except (URLError, TimeoutError) as error:
            if attempt == 2 or isinstance(getattr(error, 'reason', None), ssl.SSLCertVerificationError):
                raise
            time.sleep(2 ** attempt)


def snapshot(opener, source):
    if source.homepage == SEC_URL:
        return None, 'US-government-origin'
    raw, _, _ = fetch(opener, source.metadata, 1_600_000)
    details = json.loads(raw)
    if not set(source.columns).issubset({col['fieldName'] for col in details['columns']}):
        raise ValueError('Publisher metadata no longer matches the expected schema')
    updated = details.get('rowsUpdatedAt')
    if type(updated) is not int:
        raise ValueError('Publisher did not identify a snapshot update time')
    return updated, details.get('licenseId')


def sha256(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def write_json(path, value):
    pending = path.with_suffix(path.suffix + '.part')
    pending.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    pending.replace(path)


def download(opener, provider, destination, page_size, pages, start_page=0):
    source = SOURCES[provider]
    if not 0 <= start_page < start_page + pages <= 8 or (start_page and source.homepage == SEC_URL):
        raise ValueError('Invalid registry page range')
    version, license_id = snapshot(opener, source)
    destination.mkdir(parents=True, exist_ok=True)
    checkpoint_path = destination / 'snapshot.json'
    checkpoint = {'provider': provider, 'source_rows_updated_at': version, 'publisher_license': license_id,
                  'page_size': page_size, 'pages': pages, 'format_version': FORMAT_VERSION}
    if start_page:
        checkpoint['start_page'] = start_page
    if checkpoint_path.exists() and json.loads(checkpoint_path.read_bytes()) != checkpoint:
        raise ValueError('Source snapshot or bounds changed. Keep this evidence and start a new acquisition directory.')
    write_json(checkpoint_path, checkpoint)
    results = []
    for page in range(start_page, 1 if source.homepage == SEC_URL else start_page + pages):
        url = source.data_url(page_size, page * page_size)
        saved = destination / f'page-{page:04}.receipt.json'
        if saved.exists():
            receipt = json.loads(saved.read_bytes())
            archived = destination / 'evidence' / receipt['sha256']
            if (receipt['endpoint'] != url or not re.fullmatch(r'[a-f0-9]{64}', receipt['sha256'])
                    or sha256(archived) != receipt['sha256'] or archived.stat().st_size != receipt['bytes']):
                raise ValueError('Checkpoint evidence failed verification')
        else:
            raw, media, modified = fetch(opener, url)
            if media != ('application/json' if source.homepage == SEC_URL else 'text/csv') or not raw:
                raise ValueError('Unexpected publisher response type')
            staging = destination / f'page-{page:04}.download'
            staging.write_bytes(raw)
            archived, digest, size = archive_original(staging, destination / 'evidence')
            receipt = {'provider': provider, 'endpoint': url, 'media_type': media, 'page': page,
                       'limit': page_size, 'offset': page * page_size, 'sha256': digest, 'bytes': size,
                       'collected_at': datetime.now(timezone.utc).isoformat(), 'last_modified': modified}
            write_json(saved, receipt)
            staging.unlink()
        results.append((archived, receipt))
    if snapshot(opener, source)[0] != version:
        raise ValueError('Publisher refreshed while pages were being collected. This batch cannot be combined.')
    return results


def clean(value, max_length):
    if not isinstance(value, str) or len(value) > max_length or any(ord(c) < 32 for c in value):
        raise ValueError('invalid text field')
    return value.strip()


def normalized_row(source, row):
    if source.homepage == SEC_URL:
        cik = row['cik_str']
        if type(cik) is int:
            cik = str(cik)
        if not isinstance(cik, str) or not re.fullmatch(r'\d{1,10}', cik) or int(cik) == 0:
            raise ValueError('invalid CIK')
        ticker = clean(row['ticker'], 20)
        if not re.fullmatch(r'[A-Z0-9][A-Z0-9.\-]{0,19}', ticker):
            raise ValueError('invalid ticker')
        name = clean(row['title'], 260)
        result = {'identifier': cik.zfill(10), 'reported_identifier': cik, 'name': name, 'ticker': ticker,
                  'record_kind': 'sec_ticker_association'}
    elif source.authority == 'Federal Motor Carrier Safety Administration':
        dot_number = clean(row['DOT_NUMBER'], 40)
        if not re.fullmatch(r'[0-9]{1,12}', dot_number):
            raise ValueError('invalid DOT number')
        name = clean(row['LEGAL_NAME'], 260)
        if not name_key(name):
            raise ValueError('missing business name')
        result = {
            'identifier': dot_number,
            'name': name,
            'dba_name': clean(row['DBA_NAME'], 260) or None,
            'carrier_operation': clean(row['CARRIER_OPERATION'], 100) or None,
            'state': clean(row['STATE'], 2) or None,
            'record_kind': 'motor_carrier_registration',
        }
    else:
        key, label, date_column, kind, *extra = source.columns
        code = clean(row[key], 40)
        if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9.-]{0,39}', code):
            raise ValueError('invalid registration identifier')
        reg_date = clean(row[date_column], 32)
        if reg_date:
            # Socrata date columns can arrive as timestamps. Keep this separate from an operating date.
            if not re.fullmatch(r'\d{4}-\d{2}-\d{2}(?:T\d\d:\d\d:\d\d(?:\.\d+)?)?', reg_date):
                raise ValueError('invalid registration date')
            reg_date = iso_date(reg_date[:10])
        result = {'identifier': code, 'name': clean(row[label], 260), 'registered_on': reg_date or None,
                  'entity_type': clean(row[kind], 100) or None, 'record_kind': 'legal_registration'}
        if source.default_status:
            result['source_scope'] = source.default_status
        for column in extra:
            result[column] = clean(row[column], 100) or None
    if not name_key(result['name']):
        raise ValueError('missing business name')
    return result


def source_records(source, path):
    if source.homepage == SEC_URL:
        payload = json.loads(path.read_bytes())
        if not isinstance(payload, dict) or any(not re.fullmatch(r'\d+', key) for key in payload):
            raise ValueError('Unexpected EDGAR ticker envelope')
        for key, raw in payload.items():
            yield f'json:{key}', raw
        return
    with path.open(encoding='utf-8-sig', newline='') as stream:
        reader = csv.reader(stream, strict=True)
        if tuple(next(reader, [])) != source.columns:
            raise ValueError('Unexpected CSV column order')
        while True:
            start = reader.line_num + 1
            try:
                values = next(reader)
            except StopIteration:
                break
            except csv.Error:
                yield f'csv:{start}', None
                continue
            yield f'csv:{start}', dict(zip(source.columns, values)) if len(values) == len(source.columns) else None


def observations(path, receipt):
    provider = receipt['provider']
    source = SOURCES[provider]
    observed = datetime.fromisoformat(receipt['collected_at']).date().isoformat()
    for locator, raw in source_records(source, path):
        try:
            row = normalized_row(source, raw)
            yield fact(locator, row['record_kind'], observed, row,
                       entity=f'{provider}:{row["identifier"]}', entity_kind='registration',
                       evidence=source.homepage, effective=row.get('registered_on'),
                       review='registry_identity_only', verification='publisher_extract')
        except (ValueError, KeyError, TypeError) as error:
            reason = str(error) if isinstance(error, ValueError) else 'malformed source record'
            yield quarantine(locator, reason)


def verify_receipt(provider, receipt, endpoint, checksum, collected, observed):
    if not isinstance(receipt, dict) or receipt.get('provider') != provider:
        raise ValueError('National registry intake requires its original receipt')
    limit, offset, page = (receipt.get(key) for key in ('limit', 'offset', 'page'))
    if (any(type(value) is not int for value in (limit, offset, page)) or not 1 <= limit <= 5000
            or not 0 <= page < 8 or offset != limit * page):
        raise ValueError('Invalid registry acquisition bounds')
    recorded = datetime.fromisoformat(receipt['collected_at'])
    if (SOURCES[provider].data_url(limit, offset) != endpoint or receipt.get('endpoint') != endpoint
            or receipt.get('sha256') != checksum or recorded != collected or observed != recorded.date().isoformat()):
        raise ValueError('Registry file, timestamp or endpoint does not match its receipt')


def snapshot_diff(observations_path, old_sha, new_sha):
    """Private snapshot comparison: no closure or publication inference."""
    import sqlite3

    with sqlite3.connect(':memory:') as db:
        db.execute('CREATE TABLE observations (identifier TEXT PRIMARY KEY, row_hash TEXT)')
        for sha in (old_sha, new_sha):
            with observations_path.open(encoding='utf-8') as stream:
                for line in stream:
                    row = json.loads(line)
                    if row.get('source_sha256') != sha:
                        continue
                    record = dict(row)
                    record.pop('source_sha256', None)
                    record.pop('source_locator', None)
                    record.pop('collected_at', None)
                    row_hash = hashlib.sha256(json.dumps(record, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
                    db.execute('INSERT OR REPLACE INTO observations VALUES (?, ?)',
                               (record['identifier'], row_hash))
    raise NotImplementedError('Use per-snapshot JSONL partitions for private comparison')


def summarize(destination, provider, pages, catalog):
    import duckdb

    source = SOURCES[provider]
    scope = source.jurisdiction.removeprefix('US-')
    names = {name_key(row.get('display_name', row.get('name'))) for row in catalog
             if scope == 'US' or row.get('state_code') == scope}
    seen = set()
    candidates = set()
    counts = Counter()
    normal = destination / 'observations.jsonl'
    rejected = destination / 'rejected.jsonl'
    with normal.with_suffix('.jsonl.part').open('w', encoding='utf-8') as out, rejected.with_suffix('.jsonl.part').open('w', encoding='utf-8') as errors:
        for path, receipt in pages:
            for record in observations(path, receipt):
                counts['downloaded_records'] += 1
                if 'error' in record:
                    counts['rejected_records'] += 1
                    errors.write(json.dumps({'source_sha256': receipt['sha256'], **record}) + '\n')
                    continue
                claims = record['fact']
                counts['normalized_records'] += 1
                seen.add(claims['identifier'])
                if name_key(claims['name']) in names:
                    candidates.add(claims['identifier'])
                out.write(json.dumps({'source_sha256': receipt['sha256'], 'source_locator': record['locator'],
                                      'collected_at': receipt['collected_at'], **claims}, ensure_ascii=False) + '\n')
    for artifact in (normal, rejected):
        artifact.with_suffix('.jsonl.part').replace(artifact)
    parquet = destination / 'registry-observations.parquet'
    if counts['normalized_records']:
        pending = parquet.with_suffix('.parquet.part')
        with duckdb.connect(config={'memory_limit': '384MB', 'threads': '2'}) as con:
            # JSON inference preserves quoted identifiers. The assertion prevents a future schema regression.
            rel = con.read_json(str(normal), format='newline_delimited')
            if dict(zip(rel.columns, map(str, rel.types)))['identifier'] != 'VARCHAR':
                raise ValueError('Registry identifier lost its string type')
            rel.write_parquet(str(pending), compression='zstd')
        pending.replace(parquet)
    report = {'source': provider, 'downloaded_records': counts['downloaded_records'],
              'normalized_records': counts['normalized_records'], 'rejected_records': counts['rejected_records'],
              'duplicate_identity_rows': counts['normalized_records'] - len(seen), 'unique_identities': len(seen),
              'possible_existing_catalog_name_matches': len(candidates), 'automatic_registry_to_place_links': 0,
              'publication_eligible': 0, 'raw_bytes': sum(r['bytes'] for _, r in pages),
              'parquet_bytes': parquet.stat().st_size if parquet.exists() else 0}
    write_json(destination / 'metrics.json', report)
    return report


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('source', choices=sorted(SOURCES))
    cli.add_argument('destination', type=Path)
    cli.add_argument('--ca-bundle', type=Path)
    cli.add_argument('--catalog', type=Path, required=True)
    cli.add_argument('--page-size', type=int, choices=range(1, 5001), default=3000, metavar='1..5000')
    cli.add_argument('--pages', type=int, choices=range(1, 9), default=2)
    cli.add_argument('--start-page', type=int, default=0, help='Zero-based first page within the eight-page limit')
    args = cli.parse_args()
    context = ssl.create_default_context()
    if args.ca_bundle:
        context.load_verify_locations(args.ca_bundle)
    transport = build_opener(HTTPSHandler(context=context), PublisherRedirects())
    catalog = json.loads(args.catalog.read_bytes())['profiles']
    actual = download(transport, args.source, args.destination, args.page_size, args.pages, args.start_page)
    print(json.dumps(summarize(args.destination, args.source, actual, catalog)))
