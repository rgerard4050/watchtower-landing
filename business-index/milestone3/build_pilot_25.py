import hashlib, json, sys
from pathlib import Path

src = Path(sys.argv[1])
out = Path(sys.argv[2])

data = json.loads(src.read_text(encoding="utf-8"))
if isinstance(data, dict):
    rows = data.get("rows") or data.get("profiles") or []
elif isinstance(data, list):
    rows = data
else:
    rows = []

eligible = []
for r in rows:
    if not isinstance(r, dict) or r.get("county_geoid") != "12083":
        continue
    pid = r.get("place_id") or r.get("id")
    if pid and r.get("slug") == f"place-{pid}" and (r.get("website") or r.get("phone")):
        eligible.append((str(pid), r))

eligible.sort(key=lambda pair: pair[0])
cohort = [r for _, r in eligible[:25]]

if len(cohort) != 25:
    print(json.dumps({
        "error": f"Expected 25 eligible 12083 profiles, found {len(cohort)}",
        "total_rows": len(rows),
        "marion_12083_eligible": len(eligible),
    }))
    raise SystemExit(1)

payload = json.dumps(
    {"county_geoid": "12083", "total_eligible": len(eligible), "profiles": cohort},
    sort_keys=True,
    separators=(",", ":"),
).encode("utf-8")
digest = hashlib.sha256(payload).hexdigest()
out.write_bytes(payload)
print(json.dumps({
    "profiles": len(cohort),
    "total_eligible_12083": len(eligible),
    "sha256": digest,
    "output": str(out),
}))
