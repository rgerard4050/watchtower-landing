"""Prepare isolated, inactive canonical-database rows from the exact public artifact input."""
from argparse import ArgumentParser
from hashlib import sha256
import json
from pathlib import Path

from render_catalog import public_record
from render_public_site import DEFAULT_ORIGIN, valid_origin


def quote(value):
    return "'" + value.replace("'", "''") + "'"


def prepare(payload, out, origin):
    rows = sorted((public_record(value, valid_origin(origin)) for value in payload["profiles"]), key=lambda row: row["id"])
    if not rows or len({row["id"] for row in rows}) != len(rows):
        raise ValueError("A release requires distinct public business records")
    serialized = [json.dumps(row, ensure_ascii=True, separators=(',', ':'), sort_keys=True) for row in rows]
    digest = sha256("\n".join(serialized).encode()).hexdigest()
    out.write("BEGIN; SET LOCAL standard_conforming_strings=on;\n")
    out.write(f"INSERT INTO business_index.directory_releases(release_id) VALUES ({quote(digest)}) ON CONFLICT DO NOTHING;\n")
    for offset in range(0, len(rows), 200):
        values = ",\n".join(f"({quote(digest)},{quote(row['id'])},{quote(doc)}::jsonb)"
                              for row, doc in zip(rows[offset:offset + 200], serialized[offset:offset + 200]))
        out.write("INSERT INTO business_index.directory_release_profiles VALUES\n" + values + "\nON CONFLICT DO NOTHING;\n")
    out.write("COMMIT;\n")
    return {"release_id": digest, "profiles": len(rows), "active": False}


if __name__ == "__main__":
    cli = ArgumentParser(description=__doc__)
    cli.add_argument("input", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--origin", default=DEFAULT_ORIGIN)
    args = cli.parse_args()
    with args.output.open("x", encoding="utf8") as file:
        print(json.dumps(prepare(json.loads(args.input.read_text(encoding="utf8")), file, args.origin)))
