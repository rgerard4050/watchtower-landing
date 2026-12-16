"""Reconcile Dec 2026 Watchtower registration, license and lead evidence separately."""
import csv
import json
from collections import Counter, defaultdict
from pathlib import Path

import ingest
from florida_inventory import OUT, counties, digest, geo, places
from florida_county import save_once

ARCHIVE = "5c135fcef3667e02bca355f0e21a316d1ae5e5e8748cab102dab5c9244a66474"
PREFIX = "us-fl:dbpr:"


def one(pattern):
    path, = Path().glob(pattern)
    return path


def audit():
    downloads = Path.home()/"Downloads"
    codes = {r["dbpr_code"]:k for k,r in counties().items()}
    artifacts = {}
    def describe(p, stage, ids, **other):
        vals = [v for v in ids if v]
        artifacts[str(p)] = dict(stage=stage,sha256=digest(p),rows=len(ids),distinct=len(set(vals)),
                                 unresolved=len(ids)-len(vals),within=len(vals)-len(set(vals)),**other)
        return set(vals)

    p = one("run-*/DBPR/CONSTRUCTIONLICENSE_1.csv")
    with p.with_name("append.sql").open(encoding="utf8") as stream:
        if digest(p) not in stream.read(1400):
            raise ValueError("Construction hash mismatch")
    ids, mapped = [], Counter()
    url = "https://www2.myfloridalicense.com/sto/file_download/extracts/"+p.name
    for r in ingest.dbpr_rows(p,"2026-12-10",url,construction=True):
        if "error" in r:
            ids.append(None)
        elif r["kind"]=="license_record":
            ids.append(r["entity"])
            mapped[codes.get(r["fact"]["county_code"],"unmapped")] += 1
    construction = describe(p,"publisher license",ids,county_codes=mapped,url=url)
    p = one("ocala*/private-sources/dbpr-food-district-5.csv")
    receipt = json.loads(p.with_suffix(".csv.receipt.json").read_bytes())
    if digest(p)!=receipt["sha256"]:
        raise ValueError("Food license hash mismatch")
    ids, mapped = [], Counter()
    with p.open(encoding="cp1252",newline="") as f:
        for r in csv.DictReader(f):
            value = ingest.identifier(r["License Number"],ingest.LICENSE)
            ids.append(PREFIX+value if value else None)
            mapped[codes.get(r["Location County Code"].strip(),"unmapped")] += 1
    food = describe(p,"publisher license",ids,county_codes=mapped,url=receipt["source_url"])
    p = downloads/"Batch01_ingestion_review.json"
    first = json.loads(p.read_bytes())
    batch1 = describe(p,"reported registration",
                      [ingest.identifier(r.get("registration_number"),ingest.REGISTRATION)
                       for r in first["businesses"]],license_rows=len(first["licenses"]))
    p = Path.home()/"Documents/Codex/2026-12-04/referenced-chatgpt-conversation-this-is-an-4/work/private-ingestion-archive"/ARCHIVE
    if digest(p)!=ARCHIVE:
        raise ValueError("Batch 02 hash mismatch")
    claims, second = ingest.read_batch02(p,"2026-12-04")
    batch2 = describe(p,"reported registration",
                      [ingest.batch02_registration(r) for r in second["sunbiz_corporate_records"]],
                      claim_rows=len(claims),license_rows=len(second["dbpr_professional_licenses"]))
    reported = [ingest.identifier(r.get("license_number"),ingest.LICENSE)
                for r in first["licenses"]+second["dbpr_professional_licenses"]]
    licenses = {PREFIX+n for n in reported if n}
    p = one("gemini*/business_discovery.jsonl")
    rows = [json.loads(s) for s in p.read_bytes().splitlines() if s.strip()]
    gemini = describe(p,"reported registration",
                      [ingest.identifier(r.get("registration_id"),ingest.REGISTRATION)
                       if r.get("registration_authority")=="sunbiz" else None for r in rows])
    p = one("gemini*/independent-review.json")
    reviewed = describe(p,"independent review",
                        [ingest.identifier(r["registration_id"],ingest.REGISTRATION)
                         for r in json.loads(p.read_bytes())["businesses"]])
    p = downloads/"watchtower_canonical_seed_100.csv"
    with p.open(encoding="utf-8-sig",newline="") as f:
        seed = describe(p,"lead",[r["source_business_identifier"] for r in csv.DictReader(f)])
    p = one("bulk*/seed-staging.jsonl")
    staged = describe(p,"derived lead",[json.loads(s)["record"]["source_business_identifier"]
                                        for s in p.read_bytes().splitlines() if s.strip()])
    p = downloads/"ocala_discovered_businesses.csv"
    with p.open(encoding="utf-8-sig",newline="") as f:
        leads = list(csv.DictReader(f))
    describe(p,"lead",[r["business_id"] for r in leads])
    lookup = defaultdict(set)
    with geo() as db:
        for r in places(db,OUT/"12083/acquisition.json"):
            if (r[3] or "")[:5].isdigit() and len(r[3])>=5:
                lookup[ingest.name_key(r[1]),r[3][:5]].add("overture:place:"+r[0])
    matches = {i:sorted(lookup[key]) for i,r in enumerate(leads,2)
               if (key:=(ingest.name_key(r["business_name"]),r["zip_code"][:5])) in lookup}
    save_once(OUT/"lead-candidates.json",matches)
    result = dict(artifacts=artifacts,dbpr_distinct=len(construction|food),dbpr_overlap=len(construction & food),
                  reported_license_ids=len(licenses),matched_publisher_licenses=len(licenses & (construction|food)),
                  registration_ids_including_unverified=len(batch1|batch2|gemini|reviewed),
                  registration_repeats_across=sum(map(len,(batch1,batch2,gemini,reviewed)))-len(batch1|batch2|gemini|reviewed),
                  reviewed_sunbiz=len(reviewed),seed_repeats=len(staged & seed),lead_name_zip_candidates=len(matches),
                  rights="Keep local for review. No redistribution grant inferred for licenses, registrations or leads.")
    save_once(OUT/"layers.json",result)
    print({k:v for k,v in result.items() if k!="artifacts"})
    for p,a in artifacts.items():
        print(Path(p).name[:30],a["rows"],a["distinct"],a["unresolved"],a["within"],a.get("county_codes",{}).get("12083"))


if __name__=="__main__":
    audit()
