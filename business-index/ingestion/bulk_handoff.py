"""Preserve a bulk handoff and compare its two seed encodings without running the script."""
from argparse import ArgumentParser
from collections import Counter
import csv
import hashlib
import json
from pathlib import Path

from gemini_intelligence import safe_link
from ingest import archive_original, iso_date

FILES = {
    "manifest": "watchtower_bulk_acquisition_manifest.json",
    "csv": "watchtower_canonical_seed_100.csv",
    "jsonl": "watchtower_canonical_seed_100.jsonl",
    "powershell": "acquire_watchtower_bulk.ps1",
}
SEED_FIELDS = {
    "source_business_identifier", "legal_name", "dba", "business_location_name", "industry_and_category",
    "naics_code", "public_commercial_address", "city", "county", "state", "zip_code", "latitude", "longitude",
    "official_website", "public_business_telephone", "registration_status", "formation_date", "operating_status",
    "source_identifier", "source_url", "source_observation_date", "licensing_and_reuse_conditions", "verification_status",
}


def valid_date(value):
    try:
        return bool(iso_date(value))
    except ValueError:
        return False


def normalized(rows):
    result = []
    for row in rows:
        if row.keys() != SEED_FIELDS or any(not isinstance(value, str) for value in row.values()):
            raise ValueError("Seed row has an unexpected field or non-text value")
        result.append(row)
    if not result:
        raise ValueError("Empty seed")
    return result


def intake(downloads, destination):
    missing = [name for name in FILES.values() if not (downloads / name).is_file()]
    if missing:
        raise FileNotFoundError(", ".join(missing))
    destination.mkdir(parents=True, exist_ok=True)
    originals = {}
    hashes = {}
    for key, name in FILES.items():
        original, digest, size = archive_original(downloads / name, destination / "originals")
        originals[key] = original
        hashes[name] = {"sha256": digest, "bytes": size}
    with originals["csv"].open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        if len(reader.fieldnames or []) != len(SEED_FIELDS):
            raise ValueError("Seed column count does not match")
        data = normalized(reader)
    other = normalized(json.loads(line) for line in originals["jsonl"].read_text(encoding="utf-8-sig").splitlines() if line.strip())
    if Counter(json.dumps(row, sort_keys=True) for row in data) != Counter(json.dumps(row, sort_keys=True) for row in other):
        raise ValueError("The two seed encodings disagree. Originals preserved for review.")
    manifest = json.loads(originals["manifest"].read_text(encoding="utf-8-sig"))
    ids = [row["id"] for row in manifest["datasets"]]
    if not all(isinstance(item, str) and item.strip() for item in ids) or len(ids) != len(set(ids)):
        raise ValueError("Manifest has an empty or repeated definition ID")
    formats = Counter()
    identities = Counter((row["source_identifier"], row["source_business_identifier"]) for row in data)
    with (destination / "seed-staging.jsonl").open("x", encoding="utf-8") as stream:
        for position, row in enumerate(data, 2):
            flags = []
            identity = row["source_identifier"], row["source_business_identifier"]
            if any(value.strip().upper() in {"", "UNKNOWN"} for value in identity):
                flags.append("source_identifier_missing")
            elif identities[identity] > 1:
                flags.append("source_identifier_repeated")
            if not safe_link(row["source_url"]):
                flags.append("source_url_requires_review")
            if not valid_date(row["source_observation_date"]):
                flags.append("observation_date_requires_review")
            if row["formation_date"] not in {"", "UNKNOWN"} and not valid_date(row["formation_date"]):
                flags.append("formation_date_requires_review")
            formats.update(flags)
            stream.write(json.dumps({"locator": f"csv:{position}", "record": row, "intake_checks": flags, "evidence_state": "reported"},
                                    ensure_ascii=False) + "\n")
    formatted = hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest()
    result = {"handoff_id": "bulk-handoff-" + formatted[:16], "originals": hashes, "manifest_definitions": ids,
              "equivalent_seed_encodings": True, "seed_count": len(data), "seed_sources": dict(Counter(row["source_identifier"] for row in data)),
              "seed_format_checks": dict(formats), "eligible_for_publication_from_seed": 0}
    with (destination / "intake.json").open("x", encoding="utf-8") as out:
        json.dump(result, out, indent=2)
    return result


if __name__ == "__main__":
    cli = ArgumentParser(description=__doc__)
    cli.add_argument("downloads", type=Path)
    cli.add_argument("destination", type=Path)
    args = cli.parse_args()
    print(json.dumps(intake(args.downloads, args.destination), indent=2))
