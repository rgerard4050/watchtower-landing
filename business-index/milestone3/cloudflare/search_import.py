"""Build D1 input and a measurable local SQLite mirror from the pinned public projection."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import unicodedata

from public_downloads import PublicDownloads

ORIGIN = "https://directory.ocalaassetsecurity.com/business-index/profiles/"
SCHEMA = [
    """CREATE TABLE places (
        id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, slug TEXT NOT NULL,
        city TEXT NOT NULL, county TEXT NOT NULL, state TEXT NOT NULL,
        industry TEXT NOT NULL, address TEXT, postal TEXT, latitude REAL, longitude REAL,
        has_website INTEGER NOT NULL, normalized TEXT NOT NULL, city_key TEXT NOT NULL,
        county_key TEXT NOT NULL, region TEXT NOT NULL
    )""",
    # rowid is fixed by source ID sort, and breaks ties on identical normalized names.
    "CREATE INDEX by_name ON places(normalized)",
    "CREATE INDEX by_state ON places(state,normalized)",
    "CREATE INDEX by_city ON places(city_key,normalized)",
    "CREATE INDEX by_county ON places(county_key,normalized)",
    "CREATE INDEX by_site ON places(has_website,normalized)",
    "CREATE INDEX by_state_site ON places(state,has_website,normalized)",
    """CREATE VIRTUAL TABLE terms USING fts5(
        normalized,city_key,county_key,state,region,industry,address,postal,
        content='places',content_rowid='rowid',prefix='2 3'
    )""",
]


def normalize(value):
    value = unicodedata.normalize("NFKD", value.lower())
    value = "".join(c for c in value if not unicodedata.category(c).startswith("M"))
    return re.sub(r"[\W_]+", " ", value).strip()


def projection(snapshot):
    rows = PublicDownloads(snapshot).rows
    if len(rows) != 3265:
        raise ValueError("Unexpected release size")
    for row in sorted(rows.values(), key=lambda r: r["id"]):
        slug = "place-" + row["id"]
        if row["slug"] != slug or row["canonical_url"] != ORIGIN + slug:
            raise ValueError("Noncanonical record")
        yield (row["id"], row["name"], slug, row["city"], row["county"], row["state_code"],
               row["industry"], row["address"], row["postal_code"], row["latitude"], row["longitude"],
               int(bool(row["website"])), normalize(row["name"]), normalize(row["city"]),
               normalize(row["county"]).removesuffix(" county"), row["region"])


def build(snapshot, destination):
    rows = list(projection(snapshot))
    destination.mkdir(exist_ok=False)
    *sql, fts = [" ".join(stmt.split()) + ";" for stmt in SCHEMA]
    db = sqlite3.connect(destination / "search.sqlite")
    try:
        quote = "SELECT " + ",".join(["quote(?)"] * len(rows[0]))
        for i in range(0, len(rows), 40):
            batch = rows[i:i+40]
            values = []
            for row in batch:
                quoted = db.execute(quote, row).fetchone()
                values.append("(" + ",".join(quoted) + ")")
            sql.append("INSERT INTO places VALUES " + ",".join(values) + ";")
        index_start = len(sql)
        sql.append(fts)
        sql.append("INSERT INTO terms(terms) VALUES('rebuild');")
        sql.append("INSERT INTO terms(terms,rank) VALUES('integrity-check',1);")
        if any(len(line.encode()) > 95000 or "\n" in line or "\r" in line for line in sql):
            raise ValueError("Unbounded D1 import statement")
        raw = ("\n".join(sql) + "\n").encode()
        def size():
            return db.execute("PRAGMA page_count").fetchone()[0] * db.execute("PRAGMA page_size").fetchone()[0]

        db.executescript("\n".join(sql[:index_start]))
        before = size()
        db.executescript("\n".join(sql[index_start:]))
        if db.execute("PRAGMA integrity_check").fetchone() != ("ok",):
            raise ValueError("SQLite integrity failure")
        print(json.dumps(dict(records=len(rows), sha256=hashlib.sha256(raw).hexdigest(),
                              bytes=size(), fts_bytes=size()-before, statements=len(sql))))
        (destination / "search.sql").write_bytes(raw)
    finally:
        db.close()


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("snapshot", type=Path)
    cli.add_argument("destination", type=Path)
    args = cli.parse_args()
    build(args.snapshot, args.destination)
