#!/usr/bin/env python3
"""Read-only inventory for the Sentinel Business Index evidence DB.
Opens evidence.sqlite with mode=ro&immutable=1; never writes or mutates."""
import hashlib
import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

DB = Path(r"D:\sentinel-bi-refresh\business-index\ingestion\intelligence\private\evidence.sqlite")
ENVE_ID = "place-d49907bc-a62e-4f87-8858-406f692039f0"
TABLES = ["originals", "facts", "issues", "pairs", "jobs", "events",
          "match_reviews", "identity_links", "imports", "media"]


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    st = DB.stat()
    print("DB:", DB)
    print("SHA256:", sha256(DB))
    print("UTC_MTIME:", datetime.fromtimestamp(st.st_mtime, timezone.utc).isoformat())
    print("SIZE_BYTES:", st.st_size)

    uri = "file:" + str(DB) + "?mode=ro&immutable=1"
    c = sqlite3.connect(uri, uri=True)
    c.row_factory = sqlite3.Row
    print("INTEGRITY_CHECK:", c.execute("PRAGMA integrity_check").fetchone()[0])
    print("QUERY_ONLY:", c.execute("PRAGMA query_only").fetchone()[0])

    for t in TABLES:
        try:
            n = c.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
        except sqlite3.Error as exc:
            n = f"ERROR: {exc}"
        print(f"COUNT {t}:", n)

    row = c.execute("SELECT id, data FROM originals WHERE id = ?", (ENVE_ID,)).fetchone()
    print("ENVE_ID:", ENVE_ID)
    if row:
        d = json.loads(row["data"])
        print("ENVE_NAME:", d.get("name"))
        print("ENVE_ADDRESS:", d.get("address"))
        print("ENVE_WEBSITE:", d.get("website"))
        print("ENVE_INDUSTRY:", d.get("industry"))
        print("ENVE_PHONE:", d.get("phone"))
        print("ENVE_TEMPLATE:", d.get("template"))
    else:
        print("ENVE_NOT_FOUND")
    c.close()


if __name__ == "__main__":
    main()