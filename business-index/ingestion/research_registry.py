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


def reviewed_national_sources(directory):
    from national_registry import SOURCES, sha256

    records = []
    for provider, spec in SOURCES.items():
        workspace = directory / provider
        files = sorted(workspace.glob('page-*.receipt.json'))
        receipts = [json.loads(path.read_bytes()) for path in files]
        for receipt in receipts:
            if (receipt.get('provider') != provider or not re.fullmatch(r'[a-f0-9]{64}', receipt.get('sha256', ''))
                    or receipt.get('endpoint') != spec.data_url(receipt['limit'], receipt['offset'])
                    or sha256(workspace / 'evidence' / receipt['sha256']) != receipt['sha256']):
                raise ValueError(f'Invalid publisher receipt for {provider}')
        snapshot = workspace / 'snapshot.json'
        metrics = workspace / 'metrics.json'
        records.append({
            'dataset': 'federal-state', 'source_id': provider, 'name': spec.label, 'publisher': spec.authority,
            'endpoint_url': spec.data_url(1, 0), 'permission_url': spec.permission,
            'endpoint_verification': 'bounded_download_verified' if receipts else 'pending',
            'publisher_license': json.loads(snapshot.read_bytes())['publisher_license'] if snapshot.exists() else None,
            'redistribution': 'review_required', 'activation': 'disabled', 'reviewed_pages': len(receipts),
            'normalization': json.loads(metrics.read_bytes()) if metrics.exists() else None,
        })
    return {'definitions': records}


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("directory", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--national-receipts", action="store_true", help="Review bounded national source receipts")
    args = cli.parse_args()
    proposal = reviewed_national_sources(args.directory) if args.national_receipts else validate_package(args.directory)
    with args.output.open("x", encoding="utf-8") as stream:
        json.dump(proposal, stream, indent=2, ensure_ascii=False)
        stream.write("\n")
