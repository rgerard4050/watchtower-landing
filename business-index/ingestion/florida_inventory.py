"""Read publisher receipts in the acquisition directory. Never import into a live store."""
import csv
import hashlib
import json
import re
import sqlite3
from collections import Counter, defaultdict
from pathlib import Path

import duckdb
from acquire_overture import RELEASE, STAC, OCALA
from ingest import name_key
from overture_places import PLACE_ID, valid_website
from place_release_profiles import project, LICENSES

ZIP = Path("cb_2025_us_county_500k.zip")
OUT = Path("florida-20261215")
MANIFEST = Path(__file__).with_name("fl_67_counties_manifest.csv")


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def counties():
    with MANIFEST.open(encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    result = {r["geoid"]: r for r in rows}
    if (len(rows) != 67 or len(result) != 67 or result["12083"]["county"] != "Marion"
            or {int(r["dbpr_code"]) for r in rows} != set(range(11, 78))):
        raise ValueError("Florida county manifest mismatch")
    return result


def bounds(r):
    return tuple(float(r[k]) for k in ("west", "south", "east", "north"))


def geo():
    db = duckdb.connect(config={"memory_limit": "512MB", "threads": "3"})
    db.execute("LOAD spatial")
    shape = "/vsizip/" + ZIP.resolve().as_posix() + "/cb_2025_us_county_500k.shp"
    db.execute("create temp table fl as select geoid, name, geom from st_read(?) where stusps='FL'", [shape])
    expected = {(k, r["county"], *bounds(r)) for k, r in counties().items()}
    actual = db.execute("""select geoid,name,st_xmin(geom),st_ymin(geom),st_xmax(geom),st_ymax(geom)
                            from fl where st_isvalid(geom)""").fetchall()
    if len(actual) != 67 or set(actual) != expected:
        raise ValueError("Census boundaries do not match manifest")
    return db


def receipt(p):
    m = json.loads(p.read_bytes())
    f = p.with_name(m.get("parquet_file", "ocala-places.parquet"))
    if (m["release"] != RELEASE or m["collection"] != STAC or m.get("state_code","FL") != "FL"
            or f.stat().st_size != m["parquet_bytes"] or digest(f) != m["parquet_sha256"]):
        raise ValueError(f"Invalid receipt {p}")
    return m, f


def places(db, p):
    m, f = receipt(p)
    rows = db.execute("""
        with pts as (select id,names.primary as label,addresses[1] as a,websites,
          operating_status, taxonomy.primary as cat, basic_category,st_x(geometry) x,st_y(geometry) y,
          sources,st_setcrs(st_transform(geometry,'OGC:CRS84','EPSG:4269',always_xy:=true),'EPSG:4269') pt
          from read_parquet(?))
        select id,label,a.locality,a.postcode,a.freeform,websites,operating_status,cat,basic_category,x,y,
          list_transform(sources,lambda s: s.dataset),list_transform(sources,lambda s: s.license),
          (select list(geoid order by geoid) from fl where st_covers(geom,pt))
        from pts order by id""", [str(f)]).fetchall()
    if len(rows) != m["parquet_records"]:
        raise ValueError("Receipt count mismatch")
    return rows


def summarize(rows):
    return dict(ids=len(rows), points=len({(r[9],r[10]) for r in rows}),
                valid_websites=sum(any(valid_website(w) for w in r[5] or []) for r in rows),
                invalid_names=sum(not name_key(r[1] or "") or len(r[1].strip()) > 160 or
                                  any(ord(c)<32 for c in r[1]) for r in rows),
                missing_primary_taxonomy=sum(not r[7] for r in rows),
                missing_category=sum(not (r[7] or r[8]) for r in rows),
                status=dict(Counter(r[6] or "unknown" for r in rows)),
                missing_attribution=sum(not r[11] or not all(r[11]) for r in rows),
                license_review=sum(not r[12] or not set(r[12]) <= LICENSES for r in rows),
                licenses=dict(Counter(l or "unknown" for r in rows for l in set(r[12] or []))),
                unmapped=sum(not r[13] for r in rows), boundary=sum(len(r[13] or [])>1 for r in rows))


def candidates(rows):
    groups = defaultdict(set)
    for r in rows:
        key = name_key(r[1] or "")
        if key and re.match(r"^\d{5}\b", r[3] or ""):
            groups[key,r[3][:5]].add("overture:place:"+r[0])
    return sorted(sorted(g) for g in groups.values() if len(g)>1)


def store_counts(path):
    if any(Path(str(path)+s).exists() for s in ("-wal","-journal",".wal")):
        raise ValueError("Need quiescent snapshot")
    native = path.suffix == ".duckdb"
    db = duckdb.connect(str(path),read_only=True) if native else sqlite3.connect(
        path.resolve().as_uri()+"?mode=ro&immutable=1",uri=True)
    try:
        if not native:
            db.execute("pragma query_only=on")
        query = ("select table_schema,table_name from information_schema.tables where table_type='BASE TABLE'"
                 if native else "select 'main',name from sqlite_master where type='table' and name not like 'sqlite_%'")
        result = {}
        for schema, table in db.execute(query).fetchall():
            q = ".".join('"'+s.replace('"','""')+'"' for s in (schema,table))
            result[q] = db.execute("select count(*) from "+q).fetchall()[0][0]
        return result
    finally:
        db.close()


def baseline():
    OUT.mkdir(exist_ok=True)
    paths = sorted(p for glob in ("*/acquisition.json","*/*/acquisition.json")
                   for p in Path().glob(glob) if OUT not in p.parents and
                   json.loads(p.read_bytes()).get("state_code","FL")=="FL")
    inventory, seen, artifacts = {}, set(), {}
    within = across = unresolved = 0
    with geo() as db:
        for p in paths:
            rows = places(db,p)
            ids = set()
            for r in rows:
                k = r[0]
                if not PLACE_ID.fullmatch(k or ""):
                    unresolved += 1
                    continue
                if k in inventory and inventory[k] != r:
                    raise ValueError(f"Conflicting record for {k}")
                inventory[k] = r
                within += k in ids
                ids.add(k)
            across += len(ids & seen)
            seen.update(ids)
            m,_ = receipt(p)
            artifacts[str(p)] = dict(rows=len(rows),distinct=len(ids),sha256=m["parquet_sha256"],
                                     bbox=m["bbox"],excluded=m.get("excluded_existing_bbox"),
                                     observed=m["collected_at"],stage="raw")
            if tuple(m["bbox"])==OCALA:
                rectangle = ids
            if m.get("county_geoid")=="12083" and m.get("excluded_existing_bbox")==list(OCALA):
                remainder = ids
    rows = list(inventory.values())
    marion = {r[0] for r in rows if r[13]==["12083"]}
    locality = {r[0] for r in rows if (r[2] or "").strip().casefold()=="ocala"}
    mapped = Counter(r[13][0] for r in rows if len(r[13] or [])==1)
    groups = candidates(rows)
    profiles = project(paths, ZIP)
    eligible = {r["place_id"] for r in profiles["profiles"]}
    result = dict(release=RELEASE,collection=STAC,boundary_sha256=digest(ZIP),artifacts=artifacts,
                  raw=sum(a["rows"] for a in artifacts.values()),within=within,across=across,
                  unresolved=unresolved,all_ids=summarize(rows),county_ids=dict(mapped),
                  missing=[r["county"] for k,r in counties().items() if not mapped[k]],
                  rectangle=len(rectangle),remainder=len(remainder),intersection=len(rectangle & remainder),
                  combined=len(rectangle | remainder),outside_marion=len((rectangle|remainder)-marion),
                  ocala_locality=len(locality),ocala_in_marion=len(locality & marion),
                  marion=summarize([inventory[k] for k in marion]),marion_candidates=len(eligible & marion),
                  name_zip_groups=len(groups),candidate_ids=sum(map(len,groups)),
                  projection=profiles["metrics"],local_stores={str(p):store_counts(p)
                    for ext in ("*.db","*.sqlite","*.sqlite3","*.duckdb") for p in Path().rglob(ext)})
    (OUT/"name-zip-review.json").write_text(json.dumps(groups))
    (OUT/"marion-before.json").write_text(json.dumps(sorted(marion)))
    (OUT/"inventory.json").write_text(json.dumps(result,indent=2))
    print(json.dumps({k:v for k,v in result.items() if k not in ("artifacts","projection")}))
    print("candidate profiles",len(eligible))


if __name__ == "__main__":
    baseline()
