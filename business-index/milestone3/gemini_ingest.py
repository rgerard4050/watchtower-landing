"""Local admission gate for normalized evidence supplied by Gemini."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import re
import sqlite3
from urllib.parse import urlsplit

FIELDS = {
    "registration": {"legal_name", "registration_id", "status", "municipality"},
    "licensing": {"license_id", "license_type", "status", "jurisdiction"},
    "property": {"parcel_id", "municipality", "property_use", "classification"},
    "procurement": {"solicitation_id", "title", "agency", "status", "due_date"},
}
KEYS = {"dataset", "source_url", "source_record_id", "entity_key", "observed_at", "reuse", "fields"}


def normalize(row):
    if set(row) != KEYS or row["dataset"] not in FIELDS:
        raise ValueError("Unsupported observation")
    parts = urlsplit(row["source_url"])
    if (parts.scheme != "https" or not parts.hostname or parts.username or parts.password
            or parts.fragment or len(row["source_url"]) > 1500):
        raise ValueError("Invalid source link")
    if not re.fullmatch(r"[A-Za-z0-9_.:-]{1,120}", row["source_record_id"]):
        raise ValueError("Invalid source record ID")
    if not re.fullmatch(r"(?:FL:[A-Z]?[0-9]{5,12}|REVIEW:[A-Za-z0-9_.:-]{1,120})", row["entity_key"]):
        raise ValueError("Invalid entity key")
    seen = datetime.fromisoformat(row["observed_at"])
    if seen.utcoffset() is None:
        raise ValueError("Observation requires a timezone")
    if row["reuse"] not in {"review_required", "approved_internal"}:
        raise ValueError("Explicit internal-use review required")
    fields = row["fields"]
    if (not isinstance(fields, dict) or not fields or not set(fields) <= FIELDS[row["dataset"]]
            or any(not isinstance(v, str) or not v.strip() or len(v) > 240 for v in fields.values())):
        raise ValueError("Unexpected or invalid normalized fields")
    if row["dataset"] == "registration" and row["entity_key"].startswith("FL:") and fields.get("registration_id") != row["entity_key"][3:]:
        raise ValueError("Registration conflicts with entity key")
    return dict(row, observed_at=seen.astimezone(timezone.utc).isoformat())


def ingest(source, database):
    inserted = 0
    with sqlite3.connect(database) as db:
        db.execute("create table if not exists source_evidence (id text primary key, observation text not null)")
        for line in source:
            if not line.strip():
                continue
            row = normalize(json.loads(line))
            data = json.dumps(row, sort_keys=True, separators=(",", ":"))
            inserted += db.execute("insert into source_evidence values(?,?) on conflict do nothing",
                                   (hashlib.sha256(data.encode()).hexdigest(), data)).rowcount
    return inserted


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("source")
    cli.add_argument("database")
    args = cli.parse_args()
    with open(args.source, encoding="utf-8") as records:
        print(json.dumps({"inserted": ingest(records,args.database)}))
