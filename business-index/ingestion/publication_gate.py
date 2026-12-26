"""Prepare incremental, review-only Place ID batches. Never change a published artifact."""
import collections as c
import hashlib
import json
import pathlib
import re
import sys
import time
import duckdb
from overture_places import valid_website
from place_release_profiles import LICENSES, phone_number

root, output = map(pathlib.Path, sys.argv[1:])
output.mkdir(exist_ok=True)
def read(path):
    return json.loads(path.read_bytes())["profiles"]
def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()
def normalize(value):
    return re.sub("[^a-z0-9]", "", str(value or "").lower())
def location(row):
    return tuple(normalize(row.get(k)) for k in ("address","city","state_code","postal_code"))
def identity(row):
    return (normalize(row["display_name"]), *location(row))
def website(row):
    return valid_website(row.get("website")) and len(row["website"])<=500
def rank(row):
    return hashlib.sha256(("watchtower-v1:"+row["place_id"]).encode()).hexdigest()

published=read(root/"launch-cohort-v1.json")
files=[root/"public-catalog-v2.json", root/"national-expansion-a2f22b2bb427"/"expanded-places.json"]
rows=[r for file in files for r in read(file)]
by_id={r["place_id"]:r for r in rows}
live={r["place_id"] for r in published}
assert len(live)==3265 and live<=by_id.keys() and len(rows)==len(by_id)
changed=sum(by_id[r["place_id"]]!=r for r in published)
if changed or len(published) != len(live): raise ValueError("Published cohort changed")
held=[]
states=c.Counter(r["state_code"] for r in rows)
groups=c.Counter(identity(r) for r in rows)
units=c.Counter(location(r) for r in rows)
stats=c.Counter()
batches=c.defaultdict(list)
license_counts=c.Counter()
raw=sorted(root.glob("**/*places.parquet"))
start=time.perf_counter()
with duckdb.connect(config={"threads":2,"memory_limit":"512MB"}) as db:
    db.read_parquet([str(x) for x in raw],hive_partitioning=False,union_by_name=True).create_view("raw_places")
    all_raw=db.execute("""select id,names.primary,addresses[1].freeform,coalesce(taxonomy.primary,basic_category),
      websites,operating_status,confidence,list_distinct(list_transform(sources,lambda s:s.license)),phones from raw_places""").fetchall()
    original={x[0]:x[1:] for x in all_raw}
    assert len(original)==len(all_raw)
    del all_raw
def inspect(r):
    key=r["place_id"]
    name,address,category,sites,status,confidence,licenses,phones=original.get(key,(None,)*8)
    allowed=bool(licenses and set(licenses)==set(r.get("licenses") or []) and set(licenses)<=LICENSES)
    urls=[u for u in sites or [] if valid_website(u) and len(u)<=500]
    return dict(identity=bool(name and address and name.strip()==r["display_name"] and address.strip()==r["address"]),
      category=bool(category and category.replace("_"," ").title()==r["industry"]),
      website=(website(r) and r["website"] in urls) if r.get("website") else not urls,
      provenance=bool(r.get("last_observed_at") and r.get("source_release") and r.get("place_source_url","").startswith("https://stac.overturemaps.org/"+r["source_release"]+"/")),
      license=allowed, publisher=status=="open" and (confidence or 0)>=0.75,
      contact=bool(website(r) or (r.get("phone") and r["phone"] in [phone_number(x) for x in phones or []])),
      location=bool(r.get("county_geoid") and r.get("city") and r.get("address")),
      unique=groups[identity(r)]==1)

for r in rows:
    checks=inspect(r)
    stats.update(k for k,v in checks.items() if v)
    stats["website_valid_syntax"]+=int(bool(website(r)))
    stats["website_missing"]+=int(not r.get("website"))
    stats["missing_postal"]+=int(not r.get("postal_code"))
    stats["missing_phone"]+=int(not r.get("phone"))
    license_counts.update(r.get("licenses") or [])
    if r["place_id"] in live:continue
    if not all(checks.values()):
        stats["held"]+=1
        held.append(dict(id=r["place_id"], reasons=[k for k,v in checks.items() if not v]))
        continue
    batches[r["state_code"]].append(r)

# Equal state quotas within one record, round-robin sectors, reproducible hash order.
sample=[]
for i,state in enumerate(sorted(states)):
    pools=c.defaultdict(list)
    for row in sorted((r for r in rows if r["state_code"]==state),key=rank):
        pools[row["sector"]].append(row)
    target=100//len(states)+int(i<100%len(states))
    while target:
        for sector in sorted(pools):
            if pools[sector] and target:
                sample.append(pools[sector].pop(0))
                target-=1
assert len({r["place_id"] for r in sample})==100
t=time.perf_counter()
results=[dict(id=r["place_id"],state=r["state_code"],industry=r["industry"],site_present=bool(r["website"]),**inspect(r)) for r in sample]
elapsed=time.perf_counter()-t
outcomes=c.Counter(k for r in results for k,v in r.items() if v is True)
chunks=[]
for state,items in sorted(batches.items()):
    items.sort(key=lambda r:(r["county_geoid"],r["city"],rank(r)))
    for offset in range(0,len(items),250):
        batch=items[offset:offset+250]
        chunks.append(dict(state=state,sequence=offset//250+1,counties=sorted(set(r["county_geoid"] for r in batch)),ids=[r["place_id"] for r in batch]))
ids=[x for chunk in chunks for x in chunk["ids"]]
assert not live.intersection(ids) and len(set(ids))==len(ids) and len(live)+len(ids)+stats["held"]==len(rows)
summary=dict(states=states,raw=len(original),unique=len(by_id),published=len(live),live_projection_differences=changed,
  distinct_locations=len(units),duplicate_groups=sum(n>1 for n in groups.values()),duplicate_rows=sum(n for n in groups.values() if n>1),
  categories=len(set(r['industry'] for r in rows)),licenses=license_counts,checks=stats,
  eligible_by_state={s:len(v) for s,v in batches.items()},eligible=len(ids),batches=len(chunks),sample=outcomes,
  sample_cities=len(set(x["city"] for x in sample)),sample_industries=len(set(x["industry"] for x in sample)),
  sample_complete=sum(all(inspect(r).values()) for r in sample),sample_processing_seconds=elapsed,pipeline_seconds=time.perf_counter()-start)
for name,data in [('catalog-summary',summary),('evaluation-100',results),('expansion-batches',dict(approved=False,held=held,inputs={file.name:digest(file) for file in files},batches=chunks))]:
    (output/(name+'.json')).write_text(json.dumps(data,indent=2))
print(json.dumps(summary))
