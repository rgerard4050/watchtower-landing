"""Build the Ocala release increment from saved catalog and publisher evidence."""
from argparse import ArgumentParser
from collections import Counter, defaultdict
import csv
from datetime import date, datetime
import hashlib
import json
from pathlib import Path
import re

from ingest import direct_sunbiz_record, fact, name_key, quarantine
from reconcile_gemini import comparison_name, read_json

MARION = "12083"
FOOD_EXTRACT = "https://www2.myfloridalicense.com/sto/file_download/extracts/hrfood5.csv"
FOOD_FIELDS = (
    "Board Code", "License Type Code", "Rank Code", "Business Name", "Location Street Address",
    "Location Address Line 2", "Location Address Line 3", "Location City", "Location State Code",
    "Location County Code", "License Number", "Primary Status Code", "Secondary Status Code",
)
DIRECTIONS = {"north": "n", "south": "s", "east": "e", "west": "w", "northeast": "ne",
              "northwest": "nw", "southeast": "se", "southwest": "sw"}
STREET_TYPES = {"street": "st", "avenue": "ave", "boulevard": "blvd", "road": "rd",
                "drive": "dr", "lane": "ln", "court": "ct", "circle": "cir", "highway": "hwy",
                "parkway": "pkwy", "place": "pl", "suite": "ste"}


def street_key(address):
    raw = re.sub(r"\b([ns])\.\s*([ew])\.", r"\1\2 ", address.casefold())
    return " ".join(STREET_TYPES.get(word, DIRECTIONS.get(word, word)) for word in name_key(raw).split())


def location_key(name, city, address):
    return name_key(city), comparison_name(name, city), street_key(address)


def dbpr_marion(path):
    """Read only the facility columns. Mailing addresses and holder names stay raw."""
    with path.open(encoding="cp1252", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        if reader.fieldnames is None or not set(FOOD_FIELDS).issubset(reader.fieldnames):
            raise ValueError("Unexpected DBPR food license schema")
        for row in reader:
            locator = f"line:{reader.line_num}"
            if None in row or any(row[field] is None for field in FOOD_FIELDS):
                yield locator, None
                continue
            if row["Location State Code"].strip() != "FL" or row["Location County Code"].strip() != "52":
                continue
            yield locator, {key: row[key].strip() for key in FOOD_FIELDS}


def food_observations(path, observed, source):
    for locator, row in dbpr_marion(path):
        number = row["License Number"] if row else ""
        if not re.fullmatch(r"[A-Z]{2,5}\d{7}", number):
            yield quarantine(locator, "invalid DBPR food license record")
            continue
        yield fact(locator, "license_record", observed, {
            "class": row["Rank Code"], "county_code": "52",
            "primary_status": row["Primary Status Code"], "secondary_status": row["Secondary Status Code"],
        }, entity="us-fl:dbpr:" + number, entity_kind="license", evidence=source,
                   verification="publisher_extract", review="verify_license_and_holder_relationship")


def sunbiz_observations(path, observed, source):
    receipts = read_json(path)
    if len(receipts) != 1:
        raise ValueError("Expected one independently verified Sunbiz filing")
    receipt = receipts[0]
    number = receipt["registration_id"]
    if (source != receipt["source_url"] or not direct_sunbiz_record(source, number)
            or datetime.fromisoformat(receipt["last_observed_at"]).date().isoformat() != observed
            or receipt["status"] != "ACTIVE"):
        raise ValueError("Sunbiz observation does not match the official filing")
    yield fact("filing:" + number, "business_registration", observed, {
        "legal_name": receipt["legal_name"], "registration_id": number, "status": receipt["status"],
        "filed_on": date.fromisoformat(receipt["filed_on"]).isoformat(), "principal_city": receipt["principal_city"],
    }, entity="us-fl:sunbiz:" + number, entity_kind="legal_entity", evidence=source,
               verification="publisher_extract", review="verify_operating_location_separately")


def facility_index(path):
    counts = Counter()
    matches = defaultdict(set)
    for _, row in dbpr_marion(path):
        if row is None:
            counts["malformed"] += 1
            continue
        counts["marion_licenses"] += 1
        if (row["Board Code"], row["License Type Code"], row["Rank Code"],
                row["Primary Status Code"], row["Secondary Status Code"]) != ("200", "2010", "SEAT", "20", "20"):
            continue
        number = row["License Number"]
        address = " ".join(row[field] for field in FOOD_FIELDS[4:7] if row[field])
        if not re.fullmatch(r"SEA\d{7}", number) or not re.match(r"\d", address):
            continue
        counts["active_fixed_seating"] += 1
        key = location_key(row["Business Name"], row["Location City"], address)
        if all(key):
            matches[key].add(number)
    return matches, counts


def source_aliases(paths):
    import duckdb

    result = defaultdict(set)
    with duckdb.connect(config={"memory_limit": "256MB", "threads": "2"}) as db:
        for place_id, primary, common, rules in db.execute(
                "SELECT id,names.primary,names.common,names.rules FROM read_parquet(?)",
                [[str(path) for path in paths]]).fetchall():
            candidates = [(common or {}).get("en"), (common or {}).get("en-US")]
            candidates.extend(rule["value"] for rule in rules or ()
                              if rule["variant"] in {"alternate", "short", "official"}
                              and rule["language"] in (None, "en", "en-US")
                              and not (rule["perspectives"] or rule["between"] or rule["side"]))
            result[place_id].update(value for value in candidates if value and 2 <= len(value) <= 160
                                    and not any(ord(char) < 32 for char in value)
                                    and name_key(value) != name_key(primary))
    return result


def registration_rows(receipts, city_names, matches):
    output, seen, skipped = [], set(), 0
    for receipt in receipts:
        city, number, name = receipt["principal_city"].strip(), receipt["registration_id"], receipt["legal_name"]
        if name_key(city) not in city_names or receipt["status"] != "ACTIVE":
            continue
        if number in seen or not direct_sunbiz_record(receipt["source_url"], number):
            continue
        seen.add(number)
        if (comparison_name(name, city), name_key(city)) in matches:
            skipped += 1
            continue
        output.append({
            "slug": "fl-registry-" + number.lower(), "display_name": name, "city": city.title(), "region": "Florida",
            "registration_id": number, "registry_url": receipt["source_url"], "verification_state": "verified",
            "publication_state": "draft", "registry_status": "ACTIVE", "filed_on": receipt["filed_on"],
            "last_observed_at": receipt["last_observed_at"],
        })
    return output, len(seen), skipped


def reconcile(launch, uncapped, new, aliases, facilities, observed, receipts):
    baseline = {row["place_id"] for row in launch}
    rows, selected, by_location = [], set(), {}
    duplicates = []
    counts = Counter()
    marion_names = set()
    city_names = {"ocala"}
    pool = [(row, "live") for row in launch]
    pool += [(row, "archive") for row in uncapped if row["county_geoid"] == MARION]
    pool += [(row, "new") for row in new if row["county_geoid"] == MARION]
    for raw, collection in pool:
        row = dict(raw)
        key, city = row["place_id"], row["city"]
        if key in selected:
            counts["already_selected_id"] += 1
            continue
        if row["county_geoid"] == MARION:
            loc = location_key(row["display_name"], city, row["address"])
            other = by_location.get(loc)
            if all(loc) and other and key not in baseline:
                duplicates.append({"suppressed_id": key, "retained_id": other, "basis": "normalized name and full street address"})
                continue
            if all(loc):
                by_location.setdefault(loc, key)
            counts[collection] += 1
            marion_names.add((comparison_name(row["display_name"], city), name_key(city)))
            city_names.add(name_key(city))
            licenses = facilities.get(loc, ())
            if len(licenses) == 1:
                row["dbpr_facility"] = {"license_id": next(iter(licenses)), "observed_at": observed}
            else:
                row.update(address="", latitude=None, longitude=None)
                row.pop("dbpr_facility", None)
            if labels := aliases.get(key):
                row["aliases"] = sorted(labels)[:8]
        rows.append(row)
        selected.add(key)
    registrations, legal_verified, overlapping = registration_rows(receipts, city_names, marion_names)
    local = [row for row in rows if row["county_geoid"] == MARION]
    metrics = {
        "candidate_place_records": len(rows), "marion_places": len(local),
        "ocala_places": sum(name_key(row["city"]) == "ocala" for row in local),
        "marion_localities": dict(Counter(row["city"] for row in local)),
        "marion_industries": len({row["industry"] for row in local}),
        "marion_place_sources": dict(counts),
        "cross_catalog_duplicate_places": len(duplicates),
        "marion_verified_facility_addresses": sum("dbpr_facility" in row for row in local),
        "marion_places_with_aliases": sum(bool(row.get("aliases")) for row in local),
        "marion_missing_website": sum(not row["website"] for row in local),
        "marion_missing_phone": sum(not row["phone"] for row in local),
        "marion_missing_both": sum(not (row["website"] or row["phone"]) for row in local),
        "marion_verified_legal_entities_in_receipts": legal_verified,
        "marion_legal_name_collisions_with_places": overlapping,
        "marion_registration_profiles": len(registrations),
    }
    return {"profiles": rows, "registrations": registrations, "metrics": metrics}, duplicates


def build(base, run, official_receipts):
    saved = read_json(base / "public-catalog-v2.json")
    launch = read_json(base / "launch-cohort-v1.json")
    old_places = base / "run-20261211" / "Overture" / "ocala-places.parquet"
    fresh = run / "overture-marion-complete"
    new = read_json(fresh / "projected.json")
    parquet = fresh / "places.parquet"
    for path, receipt in ((old_places, read_json(old_places.with_name("acquisition.json"))),
                          (parquet, read_json(fresh / "acquisition.json"))):
        with path.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != receipt["parquet_sha256"]:
                raise ValueError(f"Places raw bytes changed: {path}")
    food = run / "private-sources" / "dbpr-food-district-5.csv"
    food_receipt = read_json(food.with_name(food.name + ".receipt.json"))
    with food.open("rb") as stream:
        if food_receipt["source_url"] != FOOD_EXTRACT or hashlib.file_digest(stream, "sha256").hexdigest() != food_receipt["sha256"]:
            raise ValueError("DBPR facility extract receipt mismatch")
    verified = read_json(base / "gemini-intelligence-d72304d9169c" / "independent-review.json")
    reviewed = [row | {"last_observed_at": date.fromisoformat(verified["checked_on"]).isoformat()}
                for row in verified["businesses"]]
    official = read_json(official_receipts)
    facilities, counts = facility_index(food)
    candidate, duplicates = reconcile(launch["profiles"], saved["profiles"], new["profiles"],
                                      source_aliases([old_places, parquet]), facilities,
                                      food_receipt["collected_at"], official + reviewed)
    candidate["metrics"]["dbpr_food_extract"] = dict(counts)
    candidate["metrics"]["new_overture_projection"] = new["metrics"]
    for filename, payload in (("candidate.json", candidate), ("duplicate-decisions.json", duplicates),
                              ("coverage.json", candidate["metrics"])):
        with (run / filename).open("x", encoding="utf8") as out:
            json.dump(payload, out, ensure_ascii=False, separators=(",", ":"))
    print(json.dumps(candidate["metrics"], indent=2))


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("base", type=Path)
    parser.add_argument("run", type=Path)
    parser.add_argument("official_receipts", type=Path)
    args = parser.parse_args()
    build(args.base, args.run, args.official_receipts)
