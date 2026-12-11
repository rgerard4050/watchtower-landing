"""Acquire a bounded Places slice from the publisher's range-readable Parquet."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
from time import perf_counter
from urllib.request import urlopen

import duckdb

RELEASE = "2026-11-18.0"
STAC = f"https://stac.overturemaps.org/{RELEASE}/places/place/collection.json"
ATTRIBUTION = "https://docs.overturemaps.org/attribution/"
ASSET_PREFIX = (
    f"https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/"
    f"release/{RELEASE}/theme=places/type=place/"
)
# Geographic sampling frame [-west, south, -east, north], not city limits.
OCALA = (-82.23, 29.10, -82.05, 29.25)


def overlaps(first, second):
    return (first[0] <= second[2] and first[2] >= second[0]
            and first[1] <= second[3] and first[3] >= second[1])


def metadata(url):
    if url != STAC and not re.fullmatch(
        re.escape(STAC.removesuffix("collection.json")) + r"\d{5}/\d{5}\.json", url
    ):
        raise ValueError("Unexpected STAC item path")
    with urlopen(url, timeout=15) as response:
        content = response.read(1_000_001)
    if len(content) > 1_000_000:
        raise ValueError("STAC metadata exceeds size cap")
    return json.loads(content), len(content)


def select_assets(bbox):
    collection, metadata_bytes = metadata(STAC)
    links = [link["href"] for link in collection["links"] if link["rel"] == "item"]
    if not 1 <= len(links) <= 50:
        raise ValueError("Unexpected number of STAC items")
    assets = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        for item, size in pool.map(metadata, links):
            metadata_bytes += size
            if not overlaps(item["bbox"], bbox):
                continue
            asset = item["assets"]["aws"]
            url = asset["href"]
            if not re.fullmatch(re.escape(ASSET_PREFIX) + r"part-[a-z0-9-]+\.zstd\.parquet", url):
                raise ValueError("Unexpected Places asset")
            assets.append({"item": item["id"], "url": url, "publisher_bytes": asset["file:size"]})
    if not 1 <= len(assets) <= 2:
        raise ValueError("The bounded acquisition must overlap one or two publisher objects")
    return assets, metadata_bytes


def acquire(destination, bbox=OCALA, *, state_code="FL", region="Florida", localities=None):
    west, south, east, north = bbox
    if not (-180 <= west < east <= 180 and -90 <= south < north <= 90
            and east - west <= 0.5 and north - south <= 0.5):
        raise ValueError("Acquire one bounding box of at most half a degree on each axis")
    if not re.fullmatch(r"[A-Z]{2}", state_code) or not region.strip():
        raise ValueError("An explicit US state code and region name are required")
    if bbox != OCALA and not localities:
        raise ValueError("Specify publisher localities for a custom area")
    started = perf_counter()
    collected = datetime.now(timezone.utc).isoformat()
    assets, metadata_bytes = select_assets(bbox)
    destination.mkdir(parents=True, exist_ok=False)
    raw = destination / ("ocala-places.parquet" if bbox == OCALA else "places.parquet")
    profile = destination / "duckdb-copy-profile.json"
    con = duckdb.connect(config={"threads": "4", "memory_limit": "512MB",
                                 "max_temp_directory_size": "128MB", "http_timeout": "25"})
    con.execute("LOAD httpfs")
    con.execute("LOAD spatial")
    con.execute("SET enable_logging=true")
    con.execute("SET enabled_log_types='HTTP'")
    con.execute("PRAGMA enable_profiling='json'")
    con.execute("SET profiling_output = ?", [str(profile)])
    con.execute(
        """CREATE TEMP TABLE local_places AS
        SELECT * FROM read_parquet(?, filename=true)
        WHERE bbox.xmin BETWEEN ? AND ? AND bbox.ymin BETWEEN ? AND ?
          AND ST_X(geometry) BETWEEN ? AND ? AND ST_Y(geometry) BETWEEN ? AND ?""",
        [[asset["url"] for asset in assets], west, east, south, north, west, east, south, north],
    )
    read_profile = json.loads(profile.read_text(encoding="utf-8")) if profile.exists() else {}
    con.execute("PRAGMA disable_profiling")
    logged = con.execute("SELECT message FROM duckdb_logs WHERE type='HTTP'").fetchall()
    (destination / "duckdb-http.json").write_text(json.dumps(logged, indent=2), encoding="utf-8")
    con.table("local_places").write_parquet(str(raw), compression="zstd")
    count = con.execute("SELECT count(*) FROM read_parquet(?)", [str(raw)]).fetchone()[0]
    if count == 0:
        raise ValueError("Publisher slice returned zero places")
    manifest = {
        "release": RELEASE, "collection": STAC, "attribution": ATTRIBUTION,
        "collected_at": collected, "bbox": bbox, "assets": assets,
        "state_code": state_code, "region": region, "localities": localities, "parquet_file": raw.name,
        "metadata_downloaded_bytes": metadata_bytes,
        "duckdb_total_bytes_read": read_profile.get("io", read_profile).get("total_bytes_read"),
        "parquet_bytes": raw.stat().st_size, "parquet_records": count,
        "parquet_sha256": hashlib.file_digest(raw.open("rb"), "sha256").hexdigest(),
        "seconds": round(perf_counter() - started, 3),
    }
    (destination / "acquisition.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--bbox", type=float, nargs=4, metavar=("WEST", "SOUTH", "EAST", "NORTH"))
    parser.add_argument("--state-code", default="FL")
    parser.add_argument("--region", default="Florida")
    parser.add_argument("--locality", action="append")
    args = parser.parse_args()
    print(json.dumps(acquire(args.destination.resolve(), tuple(args.bbox) if args.bbox else OCALA,
                             state_code=args.state_code, region=args.region, localities=args.locality), indent=2))
