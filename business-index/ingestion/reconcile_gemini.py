"""Reconcile staged Gemini evidence with saved Business Index and publisher records."""
from argparse import ArgumentParser
from collections import Counter, defaultdict
import json
from pathlib import Path
import re

from gemini_intelligence import safe_link
from ingest import direct_sunbiz_record, iso_date, name_key, read_batch02, sql_literal


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def read_jsonl(path):
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]


def city_key(city):
    key = name_key(city)
    return "mount dora" if key == "mt dora" else key


def name_without_locality(name, city):
    # Some workbook names append a claimed location to the legal name.
    suffix = re.search(r"\s*\(([^()]*)\)\s*$", name)
    if suffix and city_key(suffix[1]) == city_key(city):
        return name[:suffix.start()]
    return name


def comparison_name(name, city):
    key = name_key(name_without_locality(name, city))
    return re.sub(r"\s+(?:llc|l l c|inc|incorporated|corp|corporation|ltd)$", "", key)


def catalog(inventory, batch01, batch02, places):
    registrations, names = defaultdict(set), defaultdict(set)

    def add(key, ids, city, *labels):
        for value in ids:
            if value and value.upper() != "UNKNOWN":
                registrations[value.upper()].add(key)
        for label in filter(None, labels):
            if locality := city_key(city):
                names[comparison_name(label, city), locality].add(key)

    for row in inventory:
        add("staging:" + row["slug"], row["registration_ids"], row["city"], row["display_name"])
    for row in batch01["businesses"]:
        add("batch01:" + row["business_id"], [row.get("registration_number")], row.get("city"),
            row.get("legal_name"), row.get("trading_name"))
    for row in batch02["sunbiz_corporate_records"]:
        city = (row.get("commercial_location") or "").split(",", 1)[0]
        add("batch02:" + row["original_business_id"], [row.get("sunbiz_doc_id")], city, row.get("legal_name"))
    for row in places["profiles"]:
        add("overture:" + row["slug"], [], row["city"], row["display_name"])
    return registrations, names


def event_catalog(batch01, batch02):
    by_url, by_title = defaultdict(set), defaultdict(set)
    for rows, prefix, id_field, title_field in (
        (batch01["commercial_opportunities"], "batch01", "opportunity_id", "opportunity"),
        (batch01["audit_opportunities"], "batch01", "audit_id", "opportunity"),
        (batch02["expanded_track_signals"], "batch02", "signal_id", "title"),
    ):
        for row in rows:
            key = prefix + ":" + row[id_field]
            if row.get("source_url"):
                by_url[row["source_url"].rstrip("/")].add(key)
            if title := name_key(row.get(title_field)):
                by_title[title].add(key)
    return by_url, by_title


def review_index(receipts, rows):
    result = {row["source_id"]: row for row in receipts}
    if len(result) != len(receipts) or not result.keys() <= {row["source_id"] for row in rows}:
        raise ValueError("Review source ID missing or duplicated")
    if any(not safe_link(row["source_url"]) for row in receipts):
        raise ValueError("Review receipt requires a publisher HTTPS reference")
    return result


def reconcile(businesses, signals, receipts, inventory, batch01, batch02, places):
    registrations, names = catalog(inventory, batch01, batch02, places)
    urls, titles = event_catalog(batch01, batch02)
    business_reviews = review_index(receipts["businesses"], businesses)
    signal_reviews = review_index(receipts["signals"], signals)
    occurrences = Counter(row["registration_id"] for row in businesses if row["registration_authority"] == "sunbiz")
    profiles, business_output, signal_output, review_output = [], [], [], []
    emitted = set()
    for row in businesses:
        source_id = row["source_id"]
        receipt = business_reviews.get(source_id)
        registration = row["registration_id"]
        exact_matches = sorted(registrations[registration]) if row["registration_authority"] == "sunbiz" else []
        name_matches = set()
        for label in [row["legal_name"], row["dba"]]:
            if key := comparison_name(label, row["city"]):
                name_matches.update(names[key, city_key(row["city"])])
        workbook_duplicate = occurrences[registration] > 1
        outcome = "awaiting_independent_review"
        slug = None
        if receipt:
            if (row["registration_authority"] != "sunbiz" or receipt["registration_id"] != registration
                    or not direct_sunbiz_record(receipt["source_url"], registration)
                    or not iso_date(receipt["filed_on"])):
                raise ValueError(f"Official registration receipt does not match {source_id}")
            same_name = name_key(name_without_locality(row["legal_name"], row["city"])) == name_key(receipt["legal_name"])
            same_city = bool(city_key(row["city"])) and city_key(row["city"]) == city_key(receipt["principal_city"])
            outcome = "registration_only"
            if same_name and same_city and receipt["status"] == "ACTIVE":
                if exact_matches or registration in emitted:
                    outcome = "existing_registration"
                elif name_matches:
                    outcome = "potential_existing_listing"
                else:
                    outcome = "local_preview_eligible"
                    slug = "fl-registry-" + registration.casefold()
                    emitted.add(registration)
                    profiles.append({
                        "slug": slug, "display_name": receipt["legal_name"], "city": row["city"],
                        "region": "Florida", "registration_id": registration, "registry_url": receipt["source_url"],
                        "verification_state": "verified", "publication_state": "draft", "robots": "noindex,nofollow",
                    })
            review_output.append((row["locator"], json.dumps({**receipt, "outcome": outcome}, ensure_ascii=True)))
        business_output.append({key: row[key] for key in (
            "source_id", "legal_name", "location", "registration_id", "formation_date", "issues"
        )} | {"review": receipt, "outcome": outcome, "profile_slug": slug, "registration_matches": exact_matches,
              "possible_name_city_matches": sorted(name_matches), "repeated_workbook_registration": workbook_duplicate})
    for row in signals:
        receipt = signal_reviews.get(row["source_id"])
        matches = set(titles[name_key(row["title"])])
        for source in row["source_urls"]:
            matches.update(urls[source.rstrip("/")])
        if receipt:
            if receipt["outcome"] not in {"partial", "date_corrected"} or (
                receipt["outcome"] == "date_corrected" and not iso_date(receipt.get("corrected_event_date"))
            ):
                raise ValueError("Invalid signal review receipt")
            review_output.append((row["locator"], json.dumps(receipt, ensure_ascii=True)))
        signal_output.append({key: row[key] for key in ("source_id", "title", "location", "event_date", "stage", "issues")}
                             | {"review": receipt, "possible_prior_evidence": sorted(matches)})
    metrics = {
        "discovery": len(businesses), "signals": len(signals), "eligible_local_profiles": len(profiles),
        "business_rows_independently_reviewed": len(business_reviews),
        "distinct_registrations_reviewed": len({row["registration_id"] for row in business_reviews.values()}),
        "signals_independently_reviewed": len(signal_reviews),
        "rows_with_exact_prior_registration": sum(bool(row["registration_matches"]) for row in business_output),
        "rows_with_possible_name_city_match": sum(bool(row["possible_name_city_matches"]) for row in business_output),
        "rows_with_repeated_workbook_registration": sum(row["repeated_workbook_registration"] for row in business_output),
        "signals_with_possible_prior_evidence": sum(bool(row["possible_prior_evidence"]) for row in signal_output),
        "business_outcomes": dict(Counter(row["outcome"] for row in business_output)),
    }
    return {"metrics": metrics, "businesses": business_output, "signals": signal_output}, profiles, review_output


def review_sql(acquisition, checked_on, decisions):
    if not re.fullmatch(r"[a-f0-9]{64}", acquisition) or not iso_date(checked_on) or not decisions:
        raise ValueError("Independent reviews need an acquisition ID, check date and receipts")
    values = ",\n".join(f"({sql_literal(locator)},{sql_literal(rationale)})" for locator, rationale in decisions)
    reviewer = "independent-source-review:" + checked_on
    return f"""BEGIN; SET LOCAL standard_conforming_strings = on;
SELECT pg_advisory_xact_lock(hashtext('business_index.ingestion'));
WITH receipt(locator,rationale) AS (VALUES {values})
INSERT INTO business_index.ingest_review_decisions(review_id,reviewer,decision,rationale)
SELECT queue.review_id,{sql_literal(reviewer)},'deferred',receipt.rationale
FROM receipt
JOIN business_index.ingest_evidence evidence ON evidence.record_locator=receipt.locator
JOIN business_index.ingest_review queue ON queue.observation_id=evidence.observation_id
WHERE evidence.acquisition_id='{acquisition}' AND queue.reason='independently_verify_workbook_claim'
  AND NOT EXISTS (SELECT 1 FROM business_index.ingest_review_decisions prior
    WHERE prior.review_id=queue.review_id AND prior.reviewer={sql_literal(reviewer)}
      AND prior.decision='deferred' AND prior.rationale=receipt.rationale);
COMMIT;
"""


if __name__ == "__main__":
    cli = ArgumentParser(description=__doc__)
    for field in ("intake", "inventory", "batch01", "batch02", "places"):
        cli.add_argument(field, type=Path)
    cli.add_argument("--acquisition-id", required=True)
    args = cli.parse_args()
    receipts = read_json(args.intake / "independent-review.json")
    _, batch02 = read_batch02(args.batch02, "2026-12-04")
    console, profiles, decisions = reconcile(
        read_jsonl(args.intake / "business_discovery.jsonl"), read_jsonl(args.intake / "commercial_signals.jsonl"),
        receipts, read_json(args.inventory), read_json(args.batch01), batch02, read_json(args.places),
    )
    console["acquisition_id"] = args.acquisition_id
    sql = review_sql(args.acquisition_id, receipts["checked_on"], decisions)
    for file, content in (("intelligence-console.json", console), ("registry-preview.json", {"profiles": profiles})):
        with (args.intake / file).open("x", encoding="utf-8") as out:
            json.dump(content, out, ensure_ascii=False, indent=2)
    with (args.intake / "append-independent-review.sql").open("x", encoding="utf-8") as out:
        out.write(sql)
    print(json.dumps(console["metrics"], indent=2))
