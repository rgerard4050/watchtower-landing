"""Project a quality-controlled public directory cohort from receipts and publisher data."""
from argparse import ArgumentParser
from collections import Counter
import hashlib
import json
from pathlib import Path
import re

import duckdb

from ingest import name_key
from overture_places import ATTRIBUTION, assess, coverage, load_rows, valid_website

LICENSES = {"Apache-2.0", "CC0-1.0", "CDLA-Permissive-2.0"}
COUNTY_SOURCE = "https://www.census.gov/geographies/mapping-files/2025/geo/carto-boundary-file.html"


def phone_number(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9(). +\-]{10,25}", value):
        return None
    digits = re.sub(r"[^0-9]", "", value)
    if len(digits) == 11 and digits.startswith("1"):
        digits = digits[1:]
    if not re.fullmatch(r"[2-9]\d{2}[2-9]\d{6}", digits):
        return None
    return "+1" + digits


def details(raw, counties, state):
    with duckdb.connect(config={"memory_limit": "512MB", "threads": "4"}) as db:
        db.execute("LOAD spatial")
        query = """WITH counties AS (SELECT GEOID, NAMELSAD, geom FROM ST_Read(?) WHERE STUSPS = ?),
          places AS (SELECT id, confidence, addresses[1] address, phones, geometry FROM read_parquet(?))
        SELECT id, confidence, address.freeform, address.postcode, phones, GEOID, NAMELSAD
        FROM places LEFT JOIN counties
        ON ST_Covers(geom, ST_SetCRS(geometry, 'EPSG:4269'))
        ORDER BY id, GEOID"""
        return db.execute(query, [str(counties), state, str(raw)]).fetchall()


def project(manifests, county_zip):
    counties = "/vsizip/" + county_zip.resolve().as_posix() + "/cb_2025_us_county_500k.shp"
    listings, receipts, counts = [], [], Counter()
    for manifest_path in manifests:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        path = manifest_path.parent / manifest.get("parquet_file", "ocala-places.parquet")
        with path.open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != manifest["parquet_sha256"]:
                raise ValueError(f"Places receipt hash mismatch at {manifest_path}")
        options, region = coverage(manifest)
        rows = load_rows(path)
        if len(rows) != manifest["parquet_records"]:
            raise ValueError(f"Places receipt record count mismatch at {manifest_path}")
        eligible, excluded, _ = assess(rows, **options)
        counts.update(excluded)
        place_details = {}
        ambiguous = set()
        for key, confidence, address, postcode, phones, geoid, county in details(path, counties, options["state_code"]):
            if key in place_details:
                ambiguous.add(key)
            place_details[key] = confidence, address, postcode, phones, geoid, county
        for key, name, city, _, _, sector, category, status, urls, lon, lat, licenses in eligible:
            confidence, address, postcode, phones, geoid, county = place_details[key]
            website = next((u for u in urls or [] if valid_website(u) and len(u) <= 500), None)
            phone = next((value for v in phones or [] if (value := phone_number(v))), None)
            if status != "open" or confidence is None or confidence < 0.75:
                counts["publisher_status_or_confidence"] += 1
                continue
            if not licenses or set(licenses) - LICENSES:
                counts["missing_or_unsupported_license"] += 1
                continue
            if (key in ambiguous or not geoid or not county
                    or manifest.get("county_geoid", geoid) != geoid):
                counts["county_unresolved"] += 1
                continue
            if (not address or not re.match(r"\d", address.strip()) or len(address) > 160
                    or any(ord(c) < 32 for c in address) or not (website or phone)):
                counts["insufficient_visitor_details"] += 1
                continue
            listings.append({
                "slug": "place-" + key, "place_id": key, "display_name": name.strip(), "city": city.strip().title(),
                "region": region, "state_code": options["state_code"], "county": county, "county_geoid": geoid,
                "address": address.strip(), "postal_code": postcode if re.fullmatch(r"\d{5}(?:-\d{4})?", postcode or "") else "",
                "website": website, "phone": phone, "industry": category.replace("_", " ").title(),
                "sector": sector.replace("_", " ").title(), "confidence": confidence, "licenses": sorted(licenses),
                "place_source_url": manifest["collection"], "source_release": manifest["release"],
                "last_observed_at": manifest["collected_at"], "latitude": lat, "longitude": lon,
                "verification_state": "publisher_listed", "publication_state": "candidate",
            })
        receipts.append({"source": manifest["collection"], "sha256": manifest["parquet_sha256"],
                         "state": options["state_code"], "raw": len(rows), "bytes": path.stat().st_size})

    output, seen_ids, seen_locations = [], set(), set()
    for row in sorted(listings, key=lambda p: (-p["confidence"], not (p["website"] and p["phone"]), p["slug"])):
        location = (row["state_code"], name_key(row["city"]), name_key(row["address"]), name_key(row["display_name"]))
        if row["place_id"] in seen_ids or location in seen_locations:
            counts["duplicate_candidate"] += 1
            continue
        seen_ids.add(row["place_id"])
        seen_locations.add(location)
        del row["confidence"]
        output.append(row)
    metrics = {"inputs": receipts, "excluded": dict(counts), "profiles": len(output),
               "by_state": dict(Counter(row["state_code"] for row in output)),
               "with_website": sum(bool(row["website"]) for row in output), "with_phone": sum(bool(row["phone"]) for row in output),
               "county_source": COUNTY_SOURCE}
    return {"profiles": output, "attribution_url": ATTRIBUTION, "metrics": metrics}


if __name__ == "__main__":
    cli = ArgumentParser(description=__doc__)
    cli.add_argument("county_zip", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("manifests", nargs="+", type=Path)
    cli.add_argument("--per-city", type=int, help="Cap the release cohort per state, county and city")
    args = cli.parse_args()
    result = project(args.manifests, args.county_zip)
    if args.per_city is not None:
        if args.per_city < 1:
            cli.error("--per-city must be positive")
        selected, counts = [], Counter()
        for row in result["profiles"]:
            locality = row["state_code"], row["county_geoid"], row["city"]
            if counts[locality] < args.per_city:
                counts[locality] += 1
                selected.append(row)
        result["profiles"] = selected
        result["metrics"]["release_subset"] = len(selected)
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(result, stream, ensure_ascii=False, separators=(",", ":"))
    print(json.dumps(result["metrics"], indent=2))
