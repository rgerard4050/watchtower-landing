"""Project local Places Parquet to the existing evidence ledger and directory renderer."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
import re
from time import perf_counter
from urllib.parse import urlsplit

import duckdb

from ingest import fact, name_key, quarantine

PLACE_ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
COMMERCIAL = {
    "services_and_business", "shopping", "food_and_drink", "health_care",
    "lifestyle_services", "travel_and_transportation", "sports_and_recreation",
    "lodging", "arts_and_entertainment",
}
LOCALITIES = {"ocala", "silver springs", "belleview", "anthony", "summerfield",
              "reddick", "citra", "dunnellon"}
ATTRIBUTION = "https://docs.overturemaps.org/attribution/"


def valid_website(value):
    if not isinstance(value, str) or any(char.isspace() for char in value):
        return False
    try:
        parsed = urlsplit(value)
        return (parsed.scheme in {"http", "https"} and bool(parsed.hostname)
                and "." in parsed.hostname and not (parsed.username or parsed.password))
    except ValueError:
        return False


def load_rows(source):
    with duckdb.connect() as con:
        return con.execute(
            """SELECT id, names.primary, addresses[1].locality, addresses[1].region,
                      addresses[1].country, taxonomy.hierarchy[1],
                      coalesce(taxonomy.primary, basic_category), operating_status,
                      websites, bbox.xmin, bbox.ymin,
                      list_distinct(list_transform(sources, lambda s: s.license))
               FROM read_parquet(?) ORDER BY id""",
            [str(source)],
        ).fetchall()


def assess(rows, *, state_code="FL", localities=LOCALITIES):
    key_counts = Counter(row[0] for row in rows if row[0])
    excluded = Counter()
    eligible = []
    places = Counter()
    for row in rows:
        key, name, city, region, country, sector, category, status, _, lon, lat, _ = row
        reason = None
        if not PLACE_ID.fullmatch(key or "") or key_counts[key] > 1:
            reason = "invalid_or_repeated_source_id"
        elif (country != "US" or region not in {state_code, "US-" + state_code}
              or not (city or "").strip()
              or (localities is not None and city.strip().casefold() not in localities)):
            reason = "outside_reported_locality"
        elif sector not in COMMERCIAL or not category or len(category) > 80:
            reason = "outside_selected_industries"
        elif status == "permanently_closed":
            reason = "reported_permanently_closed"
        elif not name_key(name) or len(name.strip()) > 160 or any(ord(char) < 32 for char in name):
            reason = "invalid_display_name"
        if reason:
            excluded[reason] += 1
            continue
        eligible.append(row)
        if lon is not None and lat is not None:
            places[(name_key(name), city.strip().casefold(), round(lon, 4), round(lat, 4))] += 1
    return eligible, excluded, sum(count - 1 for count in places.values() if count > 1)


def coverage(manifest):
    configured = manifest.get("localities")
    state_code = manifest.get("state_code", "FL")
    region = manifest.get("region", "Florida")
    county = manifest.get("county_geoid")
    localities = {city.strip().casefold() for city in configured} if configured else LOCALITIES
    if county and re.fullmatch(r"[0-9]{5}", county):
        localities = None
    if not re.fullmatch(r"[A-Z]{2}", state_code) or not region.strip() or (
        state_code != "FL" and not configured and localities is not None
    ):
        raise ValueError("Invalid US Places coverage")
    return {"state_code": state_code, "localities": localities}, region


def observations(source, observed_on, evidence_url, manifest=None):
    options, region = coverage(manifest or {})
    rows = load_rows(source)
    admitted, _, _ = assess(rows, **options)
    for index, row in enumerate(rows, 1):
        key = row[0]
        if not PLACE_ID.fullmatch(key or ""):
            yield quarantine(f"row:{index}", "invalid Overture place ID")
    for key, name, city, _, _, sector, category, status, websites, _, _, licenses in admitted:
        value = {
            "name": name.strip(), "city": city.strip().title(), "region": region,
            "industry": category, "sector": sector,
            "website_reported": any(valid_website(value) for value in websites or []),
            "licenses": sorted(licenses or []),
        }
        if status:
            value["operating_status"] = status
        yield fact("place:" + key, "establishment", observed_on, value,
                   entity="overture-places:establishment:" + key, entity_kind="establishment",
                   evidence=evidence_url, review="verify_overture_place")


def build_export(source, source_url, manifest=None):
    started = perf_counter()
    rows = load_rows(source)
    options, region = coverage(manifest or {})
    eligible, excluded, candidate_duplicates = assess(rows, **options)
    profiles = []
    industries = Counter()
    for key, name, city, _, _, sector, category, status, websites, _, _, _ in eligible:
        industry = category.replace("_", " ").title()
        industries[industry] += 1
        profiles.append({
            "slug": "place-" + key, "display_name": name.strip(), "city": city.strip().title(),
            "region": region, "industry": industry, "verification_state": "reported",
            "publication_state": "draft", "place_source_url": source_url,
            "place_id": key, "website_reported": any(valid_website(value) for value in websites or []),
        })
    metrics = {
        "raw_rows": len(rows), "distinct_place_ids": len({row[0] for row in rows if row[0]}),
        "raw_usable_website_rows": sum(any(valid_website(v) for v in row[8] or []) for row in rows),
        "repeated_source_id_rows": sum(n - 1 for n in Counter(row[0] for row in rows if row[0]).values()),
        "eligible_locations": len(profiles), "exclusions": dict(excluded),
        "near_duplicate_excess_rows": candidate_duplicates,
        "eligible_with_website": sum(p["website_reported"] for p in profiles),
        "industry_counts": dict(industries.most_common()),
        "parquet_bytes": source.stat().st_size,
        "processing_seconds": round(perf_counter() - started, 3),
    }
    return {"profiles": profiles, "attribution_url": ATTRIBUTION}, metrics


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("parquet", type=Path)
    cli.add_argument("manifest", type=Path)
    cli.add_argument("directory_export", type=Path)
    cli.add_argument("metrics", type=Path)
    args = cli.parse_args()
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    with args.parquet.open("rb") as original:
        if hashlib.file_digest(original, "sha256").hexdigest() != manifest["parquet_sha256"]:
            raise ValueError("The Parquet file does not match its acquisition manifest")
    payload, metrics = build_export(args.parquet, manifest["collection"], manifest)
    for path, data in ((args.directory_export, payload), (args.metrics, metrics)):
        with path.open("x", encoding="utf-8") as stream:
            json.dump(data, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
