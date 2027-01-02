"""Single county acquisition and offline replay. Statewide output is an estimate only."""
import hashlib
from math import ceil
import json
from pathlib import Path

from acquire_overture import acquire, ASSET_PREFIX, RELEASE
from florida_inventory import (OUT, ZIP, MANIFEST, bounds, candidates, counties, digest, geo,
                               places, project, receipt, summarize, PLACE_ID)


def tiles(r):
    w,s,e,n = bounds(r)
    nx,ny = ceil(e-w),ceil(n-s)
    xs = [w+(e-w)*i/nx for i in range(nx)] + [e]
    ys = [s+(n-s)*j/ny for j in range(ny)] + [n]
    return [(a,b,c,d) for a,c in zip(xs,xs[1:]) for b,d in zip(ys,ys[1:])]


def scan_filters(obj):
    if isinstance(obj,dict):
        if obj.get("Function")=="READ_PARQUET":
            yield obj.get("Filters","")
        for child in obj.values():
            yield from scan_filters(child)
    if isinstance(obj,list):
        for child in obj:
            yield from scan_filters(child)


def validate(m, code, box):
    if (m.get("county_geoid")!=code or m.get("excluded_existing_bbox") is not None
            or tuple(m["bbox"])!=box or m["release"]!="2026-11-18.0"
            or not 0<m["parquet_records"]<=35000 or not 1<=len(m["assets"])<=2
            or not all(a["url"].startswith(ASSET_PREFIX) for a in m["assets"])):
        raise ValueError("Wrong release, source, county or slice")


def save_once(path, obj):
    data = json.dumps(obj,indent=2,sort_keys=True).encode()
    if path.exists():
        if path.read_bytes()!=data:
            raise ValueError(f"Checkpoint mismatch: {path}")
        return
    tmp = path.with_suffix(".pending")
    with tmp.open("xb") as f:
        f.write(data)
    tmp.rename(path)


def run(code="12083", *, online=False):
    if online or code != '12083':
        raise ValueError('Only offline Marion history is available')
    catalog = counties()
    boxes = tiles(catalog[code])
    checkpoint = OUT/(code+"-checkpoint.json")
    base = OUT/"inventory.json"
    baseline = json.loads(base.read_bytes())
    if RELEASE!="2026-11-18.0" or digest(ZIP)!=baseline["boundary_sha256"]:
        raise ValueError("Release or county file changed")
    receipts, records, paths = [], {}, []
    repeats = 0
    with geo() as db:
        for i,box in enumerate(boxes):
            folder = OUT/(code if len(boxes)==1 else f"{code}-{i:02}")
            p = folder/"acquisition.json"
            if not p.exists():
                if checkpoint.exists() or folder.exists() or not online:
                    raise ValueError(f"Missing or incomplete acquisition {folder}")
                acquire(folder.resolve(),box,county_zip=ZIP,county_geoid=code)
            m,_ = receipt(p)
            validate(m,code,box)
            profile = folder/"duckdb-copy-profile.json"
            filters = list(scan_filters(json.loads(profile.read_bytes())))
            if not any(all(k in f for k in ("bbox","xmin","ymin")) for f in filters):
                raise ValueError("No Parquet scan predicate")
            data = places(db,p)
            if len({r[0] for r in data})!=len(data):
                raise ValueError("Repeated ID within slice")
            for row in data:
                key = row[0]
                if not PLACE_ID.fullmatch(key or "") or row[13]!=[code]:
                    raise ValueError("Invalid ID or ambiguous county boundary")
                if key in records:
                    if records[key]!=row:
                        raise ValueError("Conflicting tile IDs")
                    repeats += 1
                records[key]=row
            paths.append(p)
            receipts.append(dict(path=str(p),manifest=digest(p),profile=digest(profile),
                                 parquet=m["parquet_sha256"],rows=len(data),seconds=m["seconds"],
                                 bytes=m["parquet_bytes"],read=m["duckdb_total_bytes_read"],
                                 metadata=m["metadata_downloaded_bytes"]))
        old = {}
        for path, meta in baseline["artifacts"].items():
            p = Path(path)
            if receipt(p)[0]["parquet_sha256"]!=meta["sha256"]:
                raise ValueError("Baseline source changed")
            w,s,e,n = meta["bbox"]
            west,south,east,north = bounds(catalog[code])
            if e<west or w>east or n<south or s>north:
                continue
            old.update({r[0]:r for r in places(db,p) if r[13]==[code]})
    if code=="12083" and sorted(old)!=json.loads((OUT/"marion-before.json").read_bytes()):
        raise ValueError("Prior Marion coverage mismatch")
    same = records.keys() & old.keys()
    rows = list(records.values())
    groups = candidates(rows)
    quality = summarize(rows)
    projection = project(paths,ZIP)
    from place_release_profiles import LICENSES
    allowed = {r[0] for r in rows if r[11] and all(r[11]) and r[12] and set(r[12]) <= LICENSES}
    eligible = {r["place_id"] for r in projection["profiles"]} & allowed
    delta = dict(prior=len(old),overlap=len(same),added=sorted(records.keys()-old.keys()),
                 missing=sorted(old.keys()-records.keys()),changed_fields=sorted(k for k in same if records[k]!=old[k]),
                 union=len(old.keys()|records.keys()))
    info = dict(geoid=code,release=RELEASE,inputs=receipts,baseline=digest(base),
                census=digest(ZIP),manifest=digest(MANIFEST),quality=quality,reconciliation=delta,
                tile_repeats=repeats,name_zip_groups=len(groups),candidate_ids=sum(map(len,groups)),
                publication_candidates=len(eligible),projection=projection["metrics"],
                id_hash=hashlib.sha256("\n".join(sorted(records)).encode()).hexdigest())
    save_once(OUT/(code+"-review.json"),groups)
    save_once(checkpoint,info)
    return info


def scenario(info):
    plan = {k:tiles(r) for k,r in counties().items() if k!=info["geoid"]}
    units = sum(map(len,plan.values()))
    sample = info["inputs"][0]
    return dict(remaining=plan,tiles=units,assumption="One Marion-sized read per tile. Not an upper bound.",
                parquet_bytes=units*sample["bytes"],scan_and_metadata_bytes=units*(sample["read"]+sample["metadata"]),
                serial_seconds=round(units*sample["seconds"],2),max_temp_bytes_per_worker=128*1024**2)


if __name__=="__main__":
    result = run()
    estimate = scenario(result)
    save_once(OUT/"scale.json",estimate)
    print(result["reconciliation"],result["publication_candidates"],result["name_zip_groups"],result["candidate_ids"])
    print({k:v for k,v in estimate.items() if k!="remaining"})
