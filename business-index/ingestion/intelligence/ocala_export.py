"""Run python -B ocala_export.py NEW_DIRECTORY. No database or publication writes."""
import argparse
import csv
import json
import re
import sqlite3
import unicodedata
from collections import Counter, defaultdict
from contextlib import closing
from pathlib import Path
from urllib.parse import urlsplit

from audit import PRIVATE, ROOT, digest, effective, key, namekey, now, street


ADDRESS = re.compile(
    r"\d+[a-z]? (?:[\w]+ )*(?:st|ave|blvd|rd|dr|hwy|ln|ct|way|ter|terrace|"
    r"cir|circle|pkwy|parkway|pl|place|trl|trail|loop|route|us|sr|cr)"
    r"(?: \d+[a-z]?)?(?: (?:ste|unit|apt|bldg) [\w]+)?$"
)
EXCLUDE = re.compile(
    r"\b(?:atm|a t m|automated teller machine|police|sheriff|military|fire station|"
    r"fire rescue|government|courthouse|city hall|post office|public library|"
    r"public works|school|elementary|preschool|university|nonprofit|non profit|"
    r"charity|charities|church|synagogue|mosque|ministry|ministries|religious|food bank|islamic center|"
    r"municipal|place of worship|department of motor vehicles|housing authority|"
    r"florida department of|us department of|air force|marine corps|us navy|"
    r"army recruiting|salvation army|united way|ymca|homeless shelter|"
    r"democratic party|republican party|international airport|"
    r"public transit|public health clinic|political party|veterans affairs)\b"
)


def identity(row):
    # Keep suite and branch distinctions, ignore ZIP+4, punctuation and legal suffixes.
    line = (row["address"] or "").split(",")[0].replace("#", " ste ")
    line = re.sub(r"\bunit\b", "ste", street(line))
    name = unicodedata.normalize("NFKC", row["name"] or "")
    return namekey(name.replace("&", " and ")).replace(" ", ""), line


def reason(row):
    name, line = identity(row)
    label = street((row["name"] or "").split(",")[0])
    industry = key(row["industry"])
    if ADDRESS.fullmatch(label) or (label[0:1].isdigit() and label == line):
        return "name_enrichment"
    if not name or not line or not industry:
        return "incomplete"
    if (EXCLUDE.search(key(row["name"])) or EXCLUDE.search(industry)
            or key(row["name"]) == "911 cell phone bank"
            or key(row["name"]).endswith(" foundation")
            or industry.endswith((" organization", " museum", " college"))
            or industry.startswith(("government ", "community ", "civic "))
            or industry in {"museum", "park", "state park", "public plaza", "library",
                            "public utility", "social or community service", "college",
                            "cemetery", "prison", "jail", "place of worship"}
            or re.match(r"^(city of ocala|marion county (?:board|tax|public|clerk|animal services|"
                        r"hospital district|parks|property appraiser|water test lab))\b",
                        key(row["name"]))):
        return "noncommercial"


def select(rows, decisions=None):
    groups = defaultdict(list)
    rejected = []
    for row in rows:
        if row["city"] != "Ocala":
            continue
        why = reason(row)
        if why:
            rejected.append((row, why))
        else:
            groups[identity(row)].append(row)
    decisions = decisions or {}
    clean = []
    for group in groups.values():
        # A matching name/address is insufficient to collapse conflicting contacts.
        # Keep explicit contradictions separate; quarantine ambiguous unkeyed rows.
        def phone(row):
            return re.sub(r"\D", "", str(row.get("phone") or ""))
        def domain(row):
            url = urlsplit(row.get("website") or "")
            return (url.hostname or "").lower().removeprefix("www.")
        clusters = []
        ambiguous = []
        for row in sorted(group, key=lambda r: (not bool(phone(r) or domain(r)), r["id"])):
            def compatible_with(other):
                decision = decisions.get(tuple(sorted((row['id'], other['id']))))
                if decision == 'separate':
                    return False
                if decision == 'merge':
                    return True
                return (not (phone(row) and phone(other) and phone(row) != phone(other))
                        and not (domain(row) and domain(other) and domain(row) != domain(other)))
            compatible = [cluster for cluster in clusters if all(
                compatible_with(other) for other in cluster)]
            if len(compatible) == 1:
                compatible[0].append(row)
            elif not compatible:
                clusters.append([row])
            else:
                ambiguous.append(row)
        rejected.extend((r, "ambiguous_duplicate_contact") for r in ambiguous)
        for cluster in clusters:
            ordered = sorted(cluster, key=lambda r: (
                not r.get("identity_verified_at"), not r.get("website"),
                not r.get("phone"), r["id"]))
            winner = ordered[0].copy()
            winner["provenance"] = json.dumps([
                {k: r[k] for k in ("id", "source", "created", "sha", "evidence")}
                for r in ordered], sort_keys=True, separators=(",", ":"))
            clean.append(winner)
            rejected.extend((r, "duplicate:" + winner["id"]) for r in ordered[1:])
    return sorted(clean, key=lambda r: (*identity(r), r["id"])), rejected


def records(db):
    data = effective(db)
    for source in db.execute("SELECT id,sha,source,created,data FROM originals ORDER BY id"):
        row = data[source["id"]]
        if json.loads(source["data"])["city"] != "Ocala" or row["city"] != "Ocala":
            continue
        row.update({k: source[k] for k in ("sha", "source", "created")})
        row["evidence"] = []
        yield row


def write_csv(path, fields, rows):
    def safe(value):
        text = str(value or "")
        return "'" + text if text.lstrip().startswith(("=", "+", "-", "@")) else text

    with path.open("x", encoding="utf-8-sig", newline="") as out:
        writer = csv.writer(out)
        writer.writerow(fields)
        for row in rows:
            writer.writerow(safe(row.get(f)) for f in fields)


def export(out):
    uri = (PRIVATE / "evidence.sqlite").as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.row_factory = sqlite3.Row
        rows = {r["id"]: r for r in records(db)}
        blocked = {r['id'] for r in db.execute("""SELECT DISTINCT id FROM issues WHERE resolved IS NULL
          AND reason IN ('closure signal requires review',
                         'historical or closure signal, confirm independently',
                         'rights not established')""")}
        for fact in db.execute("""SELECT id,field,source,ref,verified,kind FROM facts
                WHERE kind IN ('accepted','correction','undo') ORDER BY seq"""):
            if fact["id"] in rows:
                row = rows[fact["id"]]
                # Public exports must not contain internal refs or operator notes.
                row["evidence"].append({k: fact[k] for k in ("field", "source", "verified", "kind")})
                if fact["field"] == "identity":
                    row["identity_verified_at"] = fact["verified"]
    # Read decisions from the same read-only snapshot; the records connection is closed above.
    from review import decisions as active_decisions
    with closing(sqlite3.connect(uri, uri=True)) as decisions_db:
        decisions_db.row_factory = sqlite3.Row
        operator = {tuple(sorted((a,b))): d['action'] for (a,b),d in active_decisions(decisions_db).items()}
    clean, rejected = select((r for r in rows.values() if r['id'] not in blocked), operator)
    rejected.extend((rows[i], 'unresolved_closure_or_rights') for i in sorted(blocked & rows.keys()))
    rights_path = ROOT / 'rights.json'
    rights = json.loads(rights_path.read_text(encoding='utf-8-sig')) if rights_path.exists() else []
    rights_ids = {r['id'] for r in rights if r.get('approved')}
    still_clean = []
    for row in clean:
        if row.get('imagery') and row['id'] not in rights_ids:
            rejected.append((row, 'imagery_without_rights'))
        else:
            still_clean.append(row)
    clean = still_clean
    root = Path((PRIVATE / "source.txt").read_text(encoding="utf-8-sig").strip()) / "business-index"
    index = {i: (name, industry) for name, i, city, county, industry in
             json.loads((root / "assets/search-fl.json").read_text(encoding="utf-8-sig"))
             if city == "Ocala" and county == "Marion County"}
    if set(index) != set(rows):
        raise ValueError("Ocala source IDs differ from the evidence snapshot")
    sample = []
    seen = set()
    for row in sorted(clean, key=lambda r: (not r.get("identity_verified_at"), r["id"])):
        url = urlsplit(row["website"] or "")
        if not row["phone"] or url.scheme not in ("http", "https") or not url.hostname:
            continue
        if index[row["id"]] != (row["name"], row["industry"]):
            continue
        if row["industry"] in seen:
            continue
        profile = root / "profiles" / (row["id"] + ".html")
        if digest(profile.read_bytes()) != row["sha"]:
            raise ValueError(f"Profile changed: {profile.name}")
        row["source_checked_at"] = now()
        sample.append(row)
        seen.add(row["industry"])
        if len(sample) == 15:
            break
    if len(sample) != 15:
        raise ValueError("Insufficient distinct source-checked leads")
    counts = Counter(why.split(":")[0] for _, why in rejected)
    counts.update(total=len(rows), commercial=len(clean), preview=len(sample),
                  preview_identity_verified=sum(bool(r.get("identity_verified_at")) for r in sample))
    out.mkdir(parents=True, exist_ok=False)
    fields = "name industry address city website phone id source source_checked_at identity_verified_at provenance".split()
    write_csv(out / "ocala.csv", fields, clean)
    write_csv(out / "preview.csv", fields, sample)
    write_csv(out / "ingestion-review.csv", "id name address industry source reason".split(),
              (dict(r, reason=why) for r, why in rejected))
    summary = json.dumps(counts, indent=2, sort_keys=True)
    (out / "counts.json").write_text(summary, encoding="utf-8")
    print(summary)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    export(parser.parse_args().output)
