"""Extract the original Gemini workbook into private evidence inputs."""
import argparse
from collections import Counter
from datetime import date, datetime
import hashlib
import json
from pathlib import Path
import re
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET
from zipfile import ZipFile

from ingest import REGISTRATION, direct_sunbiz_record, fact, name_key, url

PROVIDER = "gemini-intelligence-workbook"
NAMESPACE = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
BUSINESS = "Business Discovery"
SIGNALS = "Commercial Signals"
HEADERS = {
    BUSINESS: (
        "Record ID", "Legal Business Name", "Business Category", "DBA", "Location",
        "Public Commercial Address", "Official Website", "Registration Identifier",
        "Public Business Telephone", "Formation Date", "Operating Status", "Source URLs",
        "Verification Date", "Confidence & Missing Info",
    ),
    SIGNALS: (
        "Signal ID", "Event Title", "Signal Type", "Stage Status", "Location", "Event Date",
        "Entities Involved", "Key Details & Value", "Source URLs", "Verification Date", "Confidence Notes",
    ),
}
MISSING = {"", "-", "n/a", "not verified", "unknown", "not available", "not applicable"}
STAGES = {"Proposed", "Submitted", "Approved", "Under Construction", "Completed", "Closed/Cancelled"}


def value_text(node):
    return "".join(part.text or "" for part in node.findall(".//x:t", NAMESPACE))


def extract(path):
    """Read stored values only. Formula cells on input sheets require review."""
    with ZipFile(path) as z:
        if sum(item.file_size for item in z.infolist()) > 10_000_000 or len(z.infolist()) > 100:
            raise ValueError("Workbook exceeds the intake size limits")
        if z.testzip():
            raise ValueError("Workbook checksum failure")
        workbook = ET.fromstring(z.read("xl/workbook.xml"))
        relations = {
            node.get("Id"): node.get("Target") for node in
            ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
            if node.get("TargetMode") != "External"
        }
        strings = [value_text(node) for node in ET.fromstring(z.read("xl/sharedStrings.xml"))]
        sheets = {}
        for tab in workbook.findall(".//x:sheet", NAMESPACE):
            name = tab.get("name")
            if name not in HEADERS:
                continue
            path = relations.get(tab.get(REL + "id"), "").removeprefix("/xl/")
            if not re.fullmatch(r"worksheets/sheet\d+\.xml", path):
                raise ValueError("Unexpected worksheet relationship")
            sheet = ET.fromstring(z.read("xl/" + path))
            values = {}
            for row in sheet.findall(".//x:row", NAMESPACE):
                number = int(row.get("r"))
                if number < 4:
                    continue
                cells = {}
                for cell in row.findall("x:c", NAMESPACE):
                    ref = re.fullmatch(r"([A-Z])" + str(number), cell.get("r", ""))
                    if not ref or ord(ref[1]) - ord("A") >= len(HEADERS[name]):
                        continue
                    if cell.find("x:f", NAMESPACE) is not None:
                        raise ValueError(f"{name}!{cell.get('r')}: formula in intake data")
                    raw = cell.findtext("x:v", "", NAMESPACE)
                    if cell.get("t") == "s":
                        raw = strings[int(raw)]
                    elif cell.get("t") == "inlineStr":
                        raw = value_text(cell)
                    cells[ref[1]] = raw.strip()
                ordered = tuple(cells.get(chr(ord("A") + i), "") for i in range(len(HEADERS[name])))
                if number == 4:
                    if ordered != HEADERS[name]:
                        raise ValueError(f"Unexpected column mapping for {name}")
                elif any(ordered):
                    values[number] = dict(zip(HEADERS[name], ordered))
            sheets[name] = values
        if set(sheets) != set(HEADERS):
            raise ValueError("Workbook is missing a required data sheet")
        return sheets


def date_field(value, as_of, field, issues):
    if value.casefold() in MISSING:
        return "UNKNOWN"
    for fmt in ("%Y-%m-%d", "%m/%d/%Y"):
        try:
            day = datetime.strptime(value, fmt).date()
        except ValueError:
            continue
        if day > as_of:
            issues.append(field + "_after_intake")
        return day.isoformat()
    issues.append(field + "_invalid_or_imprecise")
    return "UNKNOWN"


def registration(value):
    if value.casefold() in MISSING:
        return "UNKNOWN", "unknown"
    if REGISTRATION.fullmatch(value.upper()):
        return value.upper(), "sunbiz"
    for authority, pattern in (
        ("ncua", r"NCUA (?:Charter )?#\s*\d+(?:\s*/\s*RSSD \d+)?"),
        ("fdic", r"FDIC Cert #\s*\d+"),
    ):
        if re.fullmatch(pattern, value, re.I):
            return value, authority
    return value, "unrecognized"


def safe_link(value):
    if not url(value):
        return False
    parts = urlsplit(value)
    return (parts.scheme == "https" and "." in parts.hostname and not parts.fragment
            and not parts.hostname.replace(".", "").isdecimal())


def sources(value):
    pieces = [part.strip() for part in re.split(r"\s*\|\s*|\r?\n", value) if part.strip()]
    return list(dict.fromkeys(p for p in pieces if safe_link(p))), [p for p in pieces if not safe_link(p)]


def stage(path, as_of):
    sheets = extract(path)
    ids = set()
    discovery, signals = [], []
    for sheet, values in sheets.items():
        is_business = sheet == BUSINESS
        for number, row in values.items():
            source_id = row["Record ID" if is_business else "Signal ID"]
            locator = f"{sheet}!{number}"
            pattern = r"BIZ-\d{3}" if is_business else r"SIG-\d{3}"
            if not re.fullmatch(pattern, source_id) or source_id in ids:
                raise ValueError(f"{locator}: invalid or duplicate workbook ID")
            ids.add(source_id)
            issues = []
            links, rejected = sources(row["Source URLs"])
            if not links:
                issues.append("source_urls_missing")
            if rejected:
                issues.append("source_urls_rejected")
            evidence = {
                "locator": locator, "source_id": source_id, "source_urls": links,
                "invalid_source_urls": rejected, "verification_state": "reported",
                "claimed_verification_date": date_field(row["Verification Date"], as_of, "verification_date", issues),
                "issues": issues, "original_fields": row,
            }
            if is_business:
                registration_id, authority = registration(row["Registration Identifier"])
                if authority == "unrecognized":
                    issues.append("registration_identifier_unrecognized")
                name = row["Legal Business Name"]
                city = row["Location"].split(",", 1)[0].strip()
                if not name_key(name) or not city:
                    issues.append("business_name_or_locality_missing")
                website = row["Official Website"]
                if website.casefold() not in MISSING and not safe_link(website):
                    issues.append("website_requires_review")
                evidence.update(
                    legal_name=name, industry=row["Business Category"], dba=row["DBA"], city=city,
                    location=row["Location"], website=website if safe_link(website) else None,
                    registration_id=registration_id, registration_authority=authority,
                    formation_date=date_field(row["Formation Date"], as_of, "formation_date", issues),
                    claimed_operating_status=row["Operating Status"],
                    direct_registry_url=next((u for u in links if authority == "sunbiz"
                                              and direct_sunbiz_record(u, registration_id)), None),
                )
                discovery.append(evidence)
            else:
                signal_stage = row["Stage Status"]
                if signal_stage not in STAGES:
                    issues.append("signal_stage_unrecognized")
                evidence.update(
                    title=row["Event Title"], signal_type=row["Signal Type"], stage=signal_stage,
                    location=row["Location"], entities=row["Entities Involved"],
                    details=row["Key Details & Value"], event_date=date_field(row["Event Date"], as_of, "event_date", issues),
                )
                signals.append(evidence)
    return discovery, signals


def observations(path, observed, checksum):
    discovery, signals = stage(path, date.fromisoformat(observed))
    for row in discovery + signals:
        is_business = "legal_name" in row
        fields = ("legal_name", "dba", "city", "location", "industry", "registration_id",
                  "registration_authority", "formation_date", "claimed_operating_status") if is_business else (
                      "title", "signal_type", "stage", "location", "entities", "details", "event_date")
        content = {key: row[key] for key in (*fields, "source_id", "source_urls", "claimed_verification_date", "issues")}
        if is_business:
            content["website"] = row["website"]
        evidence = row.get("direct_registry_url") or next(iter(row["source_urls"]), None)
        yield fact(
            row["locator"], "reported_business_discovery" if is_business else "commercial_opportunity",
            observed, content, entity=f"{PROVIDER}:{checksum}:{row['source_id']}" if is_business else None,
            entity_kind="candidate" if is_business else None, evidence=evidence,
            effective=row["event_date"] if not is_business and row["event_date"] != "UNKNOWN" else None,
            review="independently_verify_workbook_claim",
        )


def export(path, destination, as_of):
    discovery, signals = stage(path, as_of)
    for name, records in (("business_discovery", discovery), ("commercial_signals", signals)):
        with (destination / (name + ".jsonl")).open("x", encoding="utf-8") as stream:
            for row in records:
                stream.write(json.dumps(row, ensure_ascii=False) + "\n")
    rows = discovery + signals
    metrics = {
        "businesses": len(discovery), "signals": len(signals),
        "workbook_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "registration_unknown": sum(r["registration_id"] == "UNKNOWN" for r in discovery),
        "formation_unknown": sum(r["formation_date"] == "UNKNOWN" for r in discovery),
        "direct_sunbiz_candidates": sum(bool(r["direct_registry_url"]) for r in discovery),
        "distinct_syntax_valid_source_urls": len({u for r in rows for u in r["source_urls"]}),
        "shape_issues": dict(Counter(issue for row in rows for issue in row["issues"])),
    }
    with (destination / "staging-metrics.json").open("x", encoding="utf-8") as stream:
        json.dump(metrics, stream, indent=2)
    return metrics


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("workbook", type=Path)
    cli.add_argument("destination", type=Path)
    cli.add_argument("--as-of", required=True, type=date.fromisoformat)
    args = cli.parse_args()
    print(json.dumps(export(args.workbook, args.destination, args.as_of), indent=2))
