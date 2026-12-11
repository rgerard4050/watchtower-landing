"""Validate a local research package before any source is scheduled or enabled."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

SCHEMA = json.loads(Path(__file__).with_name("research-registry.schema.json").read_text(encoding="utf-8"))
DATASETS = SCHEMA["x-watchtower-csv"]["files"]
REQUIRED = set(SCHEMA["required"])
SLUG = re.compile(SCHEMA["properties"]["source_id"]["pattern"])


def validate_url(value):
    parts = urlsplit(value)
    if (not value or any(c.isspace() for c in value) or parts.scheme != "https"
            or not parts.hostname or "." not in parts.hostname or parts.username
            or parts.password or parts.fragment):
        raise ValueError("expected a credential-free HTTPS URL")
    # Validation is offline. Extra URL parameters are never used to dispatch requests.
    return value


def read_csv(path, dataset):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        rows = csv.DictReader(stream, strict=True)
        fields = rows.fieldnames or []
        if len(fields) != len(set(fields)) or not REQUIRED.issubset(fields):
            raise ValueError(f"{path.name}: duplicate or missing headings")
        for row in rows:
            line = rows.line_num
            try:
                if None in row or None in row.values() or any("\0" in v for v in row.values()):
                    raise ValueError("column count mismatch or invalid character")
                item = {key: value.strip() for key, value in row.items()}
                if not item["name"] or not item["publisher"] or len(item["source_id"]) > 120:
                    raise ValueError("missing publisher or name, or overlong source ID")
                if not SLUG.fullmatch(item["source_id"]):
                    raise ValueError("invalid stable source ID")
                for key in ("endpoint_url", "permission_url"):
                    validate_url(item[key])
                if item.get("status", "researched") not in {"", "researched", "review_required"}:
                    raise ValueError("research input cannot grant approval")
                yield {
                    "dataset": dataset, "source_id": item["source_id"], "name": item["name"],
                    "publisher": item["publisher"], "endpoint_url": item["endpoint_url"],
                    "permission_url": item["permission_url"], "row": line,
                    "endpoint_verification": "pending", "redistribution": "review_required",
                    "activation": "disabled",
                    "research_fields": {key: value for key, value in item.items()
                                        if key not in REQUIRED and key != "status"},
                }
            except (ValueError, TypeError) as exc:
                raise ValueError(f"{path.name}:{line}: {exc}") from exc


def validate_package(directory):
    seen = set()
    records = []
    inventory = {}
    for dataset, expected in DATASETS.items():
        path = directory / f"{dataset}.csv"
        rows = list(read_csv(path, dataset))
        if len(rows) != expected:
            raise ValueError(f"{path.name}: expected {expected} definitions, found {len(rows)}")
        for row in rows:
            key = (dataset, row["source_id"])
            if key in seen:
                raise ValueError(f"{path.name}:{row['row']}: duplicate source ID")
            seen.add(key)
        records.extend(rows)
        inventory[dataset] = {
            "rows": len(rows), "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        }
    return {"files": inventory, "definitions": records}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("directory", type=Path)
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    proposal = validate_package(args.directory)
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(proposal, stream, indent=2, ensure_ascii=False)
        stream.write("\n")
