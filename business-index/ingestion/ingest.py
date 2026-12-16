"""Prepare explicit, offline PostgreSQL ingestion scripts from preserved source bytes."""
import argparse
import csv
from collections import Counter, defaultdict
from datetime import date, datetime
import hashlib
import io
import json
from pathlib import Path
import re
import shutil
import os
import tempfile
from urllib.parse import parse_qs, urlsplit

BATCH = "gemini-batch-01"
BATCH02 = "gemini-batch-02"
SUNBIZ = "fl-dos-sunbiz"
DBPR = "fl-dbpr"
VERSION = "1"
REGISTRATION = re.compile(r"(?:[A-Z0-9]{6}|[A-Z0-9]{12})")
LICENSE = re.compile(r"[A-Z]{1,8}[0-9]{3,16}")
RECORD_ID = re.compile(r"[A-Za-z0-9_.:-]{1,120}")
WATCHTOWER_ID = re.compile(r"WT-(?:00[1-9]|0[1-9]\d|1[0-3]\d|140)")
BATCH02_COLUMNS = (
    "original_business_id", "legal_business_name", "trading_name", "field_being_verified",
    "previous_observed_value", "newly_observed_value", "original_evidence_url", "observation_date",
    "verification_status", "remaining_uncertainty", "commercial_opportunity",
    "business_contact_channel", "source_restrictions",
)
BATCH_SECTIONS = {
    "evidence": "research_evidence",
    "historical_changes": "reported_history",
    "website_observations": "reported_website_health",
    "website_audits": "reported_website_audit",
    "commercial_opportunities": "commercial_opportunity",
    "audit_opportunities": "audit_opportunity",
    "unresolved": "reported_review_issue",
    "property": "property_research",
    "sources": "reported_source_candidate",
}
DBPR_HEADER = (
    "Board Number", "Occupation Code", "Licensee Name", "Doing Business as Name", "Class Code",
    "Address Line 1", "Address Line 2", "Address Line 3", "City", "State", "Zip",
    "County Code", "License Number", "Primary Status", "Secondary Status",
    "Original Licensure Date", "Effective Date", "Expiration Date", "Blank",
    "Renewal Period", "Alternate Lic#",
)
PROVIDERS = {
    BATCH: ("US-FL", "Gemini research export", None),
    BATCH02: ("US-FL", "Gemini research export", None),
    SUNBIZ: ("US-FL", "Florida Division of Corporations",
             "https://dos.fl.gov/sunbiz/other-services/data-downloads/data-usage-guide/"),
    DBPR: ("US-FL", "Florida DBPR",
           "https://www2.myfloridalicense.com/public-records-read-medisclaimer/"),
}


def identifier(value, pattern):
    value = value.strip().upper() if isinstance(value, str) else ""
    return value if pattern.fullmatch(value) else None


def url(value):
    if not isinstance(value, str) or len(value) > 2048 or any(ord(c) <= 32 for c in value):
        return None
    try:
        parts = urlsplit(value)
        if parts.scheme in {"http", "https"} and parts.hostname and not parts.username and not parts.password:
            return value
    except ValueError:
        pass
    return None


def host(value):
    return urlsplit(value).hostname.lower().removeprefix("www.") if url(value) else ""


def name_key(value):
    return " ".join(re.findall(r"\w+", value.casefold())) if isinstance(value, str) else ""


def iso_date(value):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ValueError("expected ISO date")
    return date.fromisoformat(value).isoformat()


def fact(locator, kind, observed, value, *, entity=None, entity_kind=None,
         evidence=None, effective=None, review=None, verification="reported", staging_id=None):
    encoded = json.dumps(value, ensure_ascii=False, allow_nan=False)
    if re.search(r"(?<!\\)(?:\\\\)*\\u0000", encoded):
        raise ValueError("embedded NUL")
    encoded.encode("utf-8", errors="strict")
    row = dict(locator=locator, kind=kind, date=iso_date(observed), fact=value,
               verification=verification)
    if entity:
        row.update(entity=entity, entity_kind=entity_kind)
    if url(evidence):
        row["url"] = evidence
    if effective:
        row["effective"] = iso_date(effective)
    if review:
        row["review"] = review
    if staging_id is not None:
        row["staging_id"] = staging_id
    return row


def quarantine(locator, reason):
    return dict(locator=locator, error=reason)


def reconcile(businesses, inventory):
    by_registration = defaultdict(list)
    by_name = defaultdict(set)
    by_domain = defaultdict(set)
    for profile in inventory:
        profile_id = int(profile["id"])
        registrations = {identifier(value, REGISTRATION)
                         for value in profile.get("registration_ids", [])}
        for reg in sorted(registrations - {None}):
            by_registration[reg].append(profile_id)
        name = name_key(profile["display_name"])
        domain = host(profile["website"])
        if name:
            by_name[name].add(profile_id)
        if domain:
            by_domain[domain].add(profile_id)
    duplicate_ids = Counter(b.get("business_id") for b in businesses if isinstance(b, dict)
                            and isinstance(b.get("business_id"), str))
    matches = {}
    for b in businesses:
        if not isinstance(b, dict):
            continue
        key = b.get("business_id")
        if not isinstance(key, str) or not re.fullmatch(r"B01-\d{3}", key) or duplicate_ids[key] != 1:
            continue
        reg = identifier(b.get("registration_number"), REGISTRATION) if (
            b.get("source_type") in {"official_sunbiz", "official_sunbiz_pdf", "official_sunbiz_list"}
            and host(b.get("source_url")) == "search.sunbiz.org" and b.get("state") == "FL"
        ) else None
        exact = by_registration.get(reg, [])
        names = by_name[name_key(b.get("legal_name"))] | by_name[name_key(b.get("trading_name"))]
        domains = by_domain[host(b.get("official_website"))]
        candidates = sorted(names | domains | set(exact))
        status = "review" if candidates else "unmatched"
        if len(exact) == 1 and not (set(candidates) - set(exact)):
            status = "staging_registration_observation"
        matches[key] = dict(registration=reg, candidate_ids=candidates, match=status,
                            staging_id=exact[0] if status == "staging_registration_observation" else None)
    return matches


def batch_rows(data, matches):
    seen = set()
    for idx, b in enumerate(data["businesses"]):
        loc = f"/businesses/{idx}"
        try:
            key = b["business_id"]
            match = matches[key]
            reg = match["registration"]
            candidate = "gemini:batch01:" + key
            seen_on = iso_date(b["observed_at"])
            name = b.get("legal_name") or b.get("trading_name")
            if b.get("record_type") == "individual_license_review":
                seen.add(key)
                yield fact(loc, "restricted_license_candidate", seen_on, {"source_record": key},
                           entity=candidate, entity_kind="candidate", evidence=b.get("source_url"),
                           review="verify_individual_license_privately")
                continue
            if not isinstance(name, str) or not name.strip():
                raise ValueError("missing name")
            seen.add(key)
            yield fact(loc, "business_candidate", seen_on,
                       {**b, "staging_candidate_ids": match["candidate_ids"]}, entity=candidate,
                       entity_kind="candidate", evidence=b.get("source_url"),
                       review="reconcile_staging_candidates" if match["match"] == "review"
                       else "verify_reported_business")
            if reg:
                entity = "us-fl:sunbiz:" + reg
                yield fact(loc, "registration_identity", seen_on,
                           {"legal_name": name, "reported_candidate": candidate},
                           entity=entity, entity_kind="registration", evidence=b.get("source_url"),
                           review="verify_reported_registration", staging_id=match["staging_id"])
                if isinstance(b.get("registration_status"), str) and b["registration_status"].strip():
                    yield fact(loc, "registration_status", seen_on,
                               {"status": b["registration_status"].strip().upper()},
                               entity=entity, entity_kind="registration", evidence=b.get("source_url"))
            domain = host(b.get("official_website"))
            if domain:
                yield fact(loc, "reported_domain_relationship", seen_on, {"candidate": candidate},
                           entity="domain:" + domain, entity_kind="domain",
                           evidence=b["official_website"], review="verify_domain_relationship")
            if b.get("city") and b.get("state"):
                yield fact(loc, "reported_location", seen_on,
                           {"candidate": candidate, "city": b["city"], "state": b["state"]},
                           evidence=b.get("source_url"), review="verify_operating_location")
        except (KeyError, TypeError, ValueError):
            yield quarantine(loc, "invalid or duplicate business ID, name or date")

    for idx, r in enumerate(data["licenses"]):
        loc = f"/licenses/{idx}"
        try:
            number = identifier(r["license_number"], LICENSE)
            if not number or r["issuer"] != "Florida DBPR" or r.get("business_id") not in seen:
                raise ValueError("unsupported license issuer or number")
            yield fact(loc, "license_record", r["observed_at"], r, entity="us-fl:dbpr:" + number,
                       entity_kind="license", evidence=r.get("source_url"),
                       review="verify_license_and_holder_relationship")
        except (KeyError, TypeError, ValueError):
            yield quarantine(loc, "invalid license issuer, number or date")
    for section, kind in BATCH_SECTIONS.items():
        for idx, r in enumerate(data.get(section, [])):
            loc = f"/{section}/{idx}"
            try:
                key = r.get("business_id")
                if key and key not in seen:
                    raise ValueError("invalid reference")
                effective = r.get("event_date")
                if not isinstance(effective, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", effective):
                    effective = None
                review = ("research_discrepancy" if r.get("discrepancy_flag") == "true"
                          else "reported_issue" if section == "unresolved" else None)
                yield fact(loc, kind, r.get("observed_at") or data["metadata"]["reported_observed_at"],
                           r, entity="gemini:batch01:" + key if key else None,
                           entity_kind="candidate", evidence=r.get("source_url"),
                           effective=effective, review=review)
            except (AttributeError, KeyError, TypeError, ValueError):
                yield quarantine(loc, "invalid record, date or business reference")


def read_batch02(path, observed):
    lines = path.read_text(encoding="utf-8-sig").splitlines()
    try:
        start = lines.index(",".join(BATCH02_COLUMNS))
        package_b = next(i for i in range(start + 1, len(lines)) if lines[i].startswith("Package B"))
        json_start = lines.index("JSON", package_b) + 1
        end = next(i for i in range(json_start, len(lines)) if lines[i].startswith("5. Top"))
    except (StopIteration, ValueError) as error:
        raise ValueError("required Batch 02 export sections are missing") from error
    claims = list(csv.DictReader(io.StringIO("\n".join(lines[start:package_b])), strict=True))
    payload = json.loads("\n".join(lines[json_start:end]))
    if (not claims or any(set(row) != set(BATCH02_COLUMNS) or None in row.values() for row in claims)
            or payload.get("metadata", {}).get("batch") != "WATCHTOWER_BATCH_02"
            or payload["metadata"].get("observed_at") != observed
            or any(not isinstance(payload.get(section), list) for section in (
                "sunbiz_corporate_records", "dbpr_professional_licenses", "expanded_track_signals"))):
        raise ValueError("unexpected Batch 02 envelope, columns or observation date")
    return claims, payload


def admitted_batch02_claim(row, observed):
    return WATCHTOWER_ID.fullmatch(row["original_business_id"]) and row["observation_date"] == observed


def batch02_registration(row):
    if not isinstance(row, dict) or not WATCHTOWER_ID.fullmatch(str(row.get("original_business_id"))):
        return None
    if not name_key(row.get("legal_name")) or not isinstance(row.get("status"), str) or not row["status"].strip():
        return None
    return identifier(row.get("sunbiz_doc_id"), REGISTRATION)


def direct_sunbiz_record(link, registration):
    if not url(link):
        return False
    parts = urlsplit(link)
    if (parts.scheme != "https" or parts.netloc.lower() != "search.sunbiz.org"
            or parts.path.casefold() != "/inquiry/corporationsearch/searchresultdetail"):
        return False
    ids = parse_qs(parts.query, keep_blank_values=True).get("aggregateId", [])
    pattern = rf"[a-z]+-{re.escape(registration.casefold())}-[0-9a-f]{{8}}-(?:[0-9a-f]{{4}}-){{3}}[0-9a-f]{{12}}"
    return len(ids) == 1 and re.fullmatch(pattern, ids[0].casefold()) is not None


def batch02_crosswalk(claims, payload, previous, inventory, observed):
    if previous.get("metadata", {}).get("batch") != "Gemini Batch 01":
        raise ValueError("Batch 02 requires the original Batch 01 structured export")
    baseline = previous["businesses"]
    matches = reconcile(baseline, inventory)
    expected_keys = {f"B01-{i:03d}" for i in range(1, 141)}
    if set(matches) != expected_keys or len(baseline) != len(expected_keys):
        raise ValueError("Batch 01 candidate identifiers are incomplete or ambiguous")
    referenced = set()
    corporate_claims = defaultdict(list)
    for row in claims:
        if admitted_batch02_claim(row, observed):
            wt = row["original_business_id"]
            referenced.add(wt)
            if row["field_being_verified"].startswith("corp_"):
                corporate_claims[wt].append(row)
    structured_registrations = defaultdict(set)
    for row in payload["sunbiz_corporate_records"]:
        registration = batch02_registration(row)
        if registration:
            wt = row["original_business_id"]
            referenced.add(wt)
            structured_registrations[wt].add((registration, name_key(row["legal_name"])))
    referenced.update(r.get("original_business_id") for r in payload["dbpr_professional_licenses"]
                      if isinstance(r, dict) and identifier(r.get("original_business_id"), WATCHTOWER_ID)
                      and identifier(r.get("license_number"), LICENSE))
    result = {}
    for prior in baseline:
        key = prior["business_id"]
        wt = "WT-" + key[4:]
        baseline_match = matches[key]
        registration = baseline_match["registration"]
        name = name_key(prior["legal_name"])
        same_registration = (registration, name) in structured_registrations[wt] and any(
            name_key(row["legal_business_name"]) == name
            and direct_sunbiz_record(row["original_evidence_url"], registration)
            for row in corporate_claims[wt]
        )
        result[wt] = {"batch01_candidate_id": key,
                      "status": "exact_registration_anchor" if same_registration else (
                          "review_ordinal_candidate" if wt in referenced else "no_structured_delta"),
                      "staging_id": baseline_match["staging_id"] if same_registration else None}
    return result


def batch02_rows(claims, payload, crosswalk, observed):
    source_links = defaultdict(list)
    for index, row in enumerate(claims, 1):
        loc = f"batch02:package-a:row:{index}"
        wt = row["original_business_id"]
        if not admitted_batch02_claim(row, observed):
            yield quarantine(loc, "invalid Batch 02 source ID or date")
            continue
        source_links[wt].append(row["original_evidence_url"])
        match = crosswalk[wt]
        candidate = ("gemini:batch01:" + match["batch01_candidate_id"] if match["status"] == "exact_registration_anchor"
                     else "gemini:batch02:" + wt)
        yield fact(loc, "reported_verification_delta", observed,
                   {"watchtower_id": wt, "field": row["field_being_verified"],
                    "reported_status": row["verification_status"], "identity_basis": match["status"]},
                   entity=candidate, entity_kind="candidate", evidence=row["original_evidence_url"],
                   review="review_batch02_verification")

    for index, row in enumerate(payload["sunbiz_corporate_records"]):
        loc = f"batch02:package-b:sunbiz:{index}"
        reg = batch02_registration(row)
        if not reg:
            yield quarantine(loc, "invalid Batch 02 Sunbiz identifier or missing required fields")
            continue
        wt = row["original_business_id"]
        direct = next((link for link in source_links[wt] if host(link) == "search.sunbiz.org"
                       and reg.lower() in link.lower()), None)
        # Multiple legal entities can be reported for one WT ID. Each retains its own registration key.
        yield fact(loc, "registration_identity", observed,
                   {"watchtower_id": wt, "registration_id": reg, "legal_name": row["legal_name"],
                    "entity_type": row.get("entity_type"), "formation_date": row.get("formation_date")},
                   entity="us-fl:sunbiz:" + reg, entity_kind="registration", evidence=direct,
                   review="verify_reported_registration")
        yield fact(loc, "registration_status", observed,
                   {"watchtower_id": wt, "registration_id": reg, "status": row["status"]},
                   entity="us-fl:sunbiz:" + reg, entity_kind="registration", evidence=direct,
                   review="verify_reported_registration_status")

    for index, row in enumerate(payload["dbpr_professional_licenses"]):
        loc = f"batch02:package-b:dbpr:{index}"
        wt = row.get("original_business_id", "")
        number = identifier(row.get("license_number"), LICENSE)
        if not (WATCHTOWER_ID.fullmatch(wt) or wt == "NEW-CGC-01") or not number:
            yield quarantine(loc, "invalid Batch 02 license identifier")
            continue
        direct = next((link for link in source_links[wt] if host(link).endswith("myfloridalicense.com")
                       and number.lower() in link.lower()), None)
        yield fact(loc, "license_record", observed,
                   {"source_candidate": wt, "license_number": number, "license_type": row.get("license_type"),
                    "reported_status": row.get("status"), "issued": row.get("licensure_date"),
                    "expires": row.get("expiration_date")},
                   entity="us-fl:dbpr:" + number, entity_kind="license", evidence=direct,
                   review="verify_license_and_holder_relationship")

    for index, row in enumerate(payload["expanded_track_signals"]):
        loc = f"batch02:package-b:signal:{index}"
        key = identifier(row.get("signal_id"), RECORD_ID)
        evidence_url = url(row.get("source_url"))
        if not key or not evidence_url or not row.get("title"):
            yield quarantine(loc, "invalid Batch 02 signal identifier, title or source")
            continue
        yield fact(loc, "reported_track_signal", observed,
                   {"signal_id": key, "track": row.get("track"), "title": row["title"],
                    "reported_value": row.get("observed_value")},
                   evidence=evidence_url, review="verify_reported_track_signal")


def dbpr_rows(path, observed, evidence, *, construction=False, county_code=None):
    # ASCII strict at record level. Latin-1 transport lets a non-ASCII record be quarantined.
    with path.open(encoding="latin-1", newline="") as stream:
        reader = csv.reader(stream, strict=True)
        first = True
        while True:
            loc = f"line:{reader.line_num + 1}"
            try:
                row = next(reader)
            except StopIteration:
                break
            except csv.Error:
                yield quarantine(loc, "invalid CSV record")
                continue
            if first:
                first = False
                if [v.strip().casefold() for v in row] == [v.casefold() for v in DBPR_HEADER]:
                    continue
            if construction and len(row) == len(DBPR_HEADER) + 1 and row[-1] == "":
                row = row[:-1]
            if county_code and (len(row) < 12 or row[9].strip() != "FL" or row[11].strip() != county_code):
                continue
            if len(row) != len(DBPR_HEADER) or any(not value.isascii() or "\x00" in value for value in row):
                yield quarantine(loc, "unexpected DBPR column count or encoding")
                continue
            board, occupation, primary = (row[n].strip() for n in (0, 1, 13))
            number = identifier(row[12], LICENSE)
            valid_occupation = occupation.isdecimal()
            if construction and board == "06" and re.fullmatch(r"[A-Z]{1,8}", occupation):
                # This extract uses the occupation class in column 2 and a separate serial.
                serial = row[12].strip()
                alternate = row[20].strip()
                match = re.fullmatch(r"([A-Z]{1,8})([0-9]{3,16})", alternate)
                if not (match and match[1] == occupation and re.fullmatch(r"[0-9]{1,16}", serial)
                        and int(match[2]) == int(serial)):
                    yield quarantine(loc, "uncorroborated construction license identifier")
                    continue
                number, valid_occupation = alternate, True
            if not number or not board.isdecimal() or not valid_occupation or not primary:
                yield quarantine(loc, "invalid DBPR board, occupation, license or status")
                continue
            entity = "us-fl:dbpr:" + number
            kwargs = dict(entity=entity, entity_kind="license", evidence=evidence,
                          verification="publisher_extract")
            yield fact(loc, "license_record", observed,
                       {"board": board, "occupation": occupation, "class": row[4].strip(),
                        "county_code": row[11].strip(), "issued": row[15].strip(),
                        "effective": row[16].strip(), "expires": row[17].strip()},
                       review="verify_license_and_holder_relationship", **kwargs)
            yield fact(loc, "license_status", observed,
                       {"primary": primary.upper(), "secondary": row[14].strip().upper()}, **kwargs)


def sunbiz_rows(path, observed, evidence, layout):
    width = layout.get("width")
    fields = layout.get("fields", {})
    required = {"registration", "legal_name", "status"}
    if not isinstance(width, int) or not 1 <= width <= 100000 or set(fields) != required:
        raise ValueError("Sunbiz requires a reviewed width and registration, legal_name and status offsets")
    for start, size in fields.values():
        if not isinstance(start, int) or not isinstance(size, int) or start < 0 or size <= 0 or start + size > width:
            raise ValueError("invalid Sunbiz field offset")
    encoding = layout["encoding"]
    if encoding not in {"ascii", "cp1252", "latin-1", "utf-8"}:
        raise ValueError("unsupported Sunbiz encoding")
    with path.open("rb") as stream:
        while True:
            loc = f"byte:{stream.tell()}"
            line = stream.readline()
            if not line:
                break
            try:
                line = line.removesuffix(b"\n").removesuffix(b"\r")
                if len(line) != width:
                    raise ValueError("wrong width")
                values = {key: line[start:start+size].decode(encoding).strip()
                          for key, (start, size) in fields.items()}
                reg = identifier(values["registration"], REGISTRATION)
                if not reg or not values["legal_name"] or not values["status"]:
                    raise ValueError("invalid identity")
            except (ValueError, UnicodeError):
                yield quarantine(loc, "invalid Sunbiz identity, width or encoding")
                continue
            kwargs = dict(entity="us-fl:sunbiz:" + reg, entity_kind="registration",
                          evidence=evidence, verification="publisher_extract")
            yield fact(loc, "registration_identity", observed, {"legal_name": values["legal_name"]}, **kwargs)
            yield fact(loc, "registration_status", observed,
                       {"status": values["status"].upper()}, **kwargs)


def future_rows(path, evidence, provider):
    """JSONL contract for licensed feeds once a source-specific mapper is reviewed."""
    allowed = {
        "establishment": {"name", "city", "region", "business_key"},
        "parcel": {"parcel_id", "land_use", "municipality", "classification"},
        "permit": {"permit_id", "permit_type", "status", "parcel_id"},
        "procurement": {"solicitation_id", "title", "agency", "status", "due_date"},
        "insurance": {"business_key", "coverage_type", "status", "effective_on", "expires_on"},
    }
    with path.open("rb") as stream:
        for number, line in enumerate(stream, 1):
            loc = f"line:{number}"
            try:
                val = json.loads(line.decode("utf-8"))
                kind = val["kind"]
                key = val["record_id"]
                fields = val["fields"]
                if (not RECORD_ID.fullmatch(key) or not isinstance(fields, dict) or not fields
                    or not set(fields) <= allowed[kind]
                    or any(not isinstance(v, str) or "\x00" in v or len(v) > 500 for v in fields.values())):
                    raise ValueError("invalid normalized fields")
                yield fact(loc, kind, val["observed_on"], fields, entity=f"{provider}:{kind}:{key}",
                           entity_kind=kind, evidence=val.get("source_url") or evidence,
                           effective=val.get("effective_on"), review="verify_normalized_record")
            except (UnicodeError, ValueError, KeyError, TypeError):
                yield quarantine(loc, "invalid normalized JSONL record")


def archive_original(source, archive):
    archive.mkdir(mode=0o700, parents=True, exist_ok=True)
    digest = hashlib.sha256()
    size = 0
    pending = tempfile.NamedTemporaryFile(dir=archive, delete=False)
    staging = Path(pending.name)
    try:
        with pending as tmp:
            with source.open("rb") as raw:
                for block in iter(lambda: raw.read(1024 * 1024), b""):
                    digest.update(block)
                    size += len(block)
                    tmp.write(block)
        key = digest.hexdigest()
        original = archive / key
        staging.chmod(0o400)
        try:
            if os.name == "nt":
                # Windows rename refuses an existing destination and requires a closed source.
                staging.rename(original)
            else:
                original.hardlink_to(staging)
        except FileExistsError:
            with original.open("rb") as prior:
                if hashlib.file_digest(prior, "sha256").hexdigest() != key:
                    raise ValueError("existing archive digest mismatch")
        return original, key, size
    finally:
        if staging.exists():
            if os.name == "nt":
                staging.chmod(0o600)
            staging.unlink()


def sql_literal(value):
    if value is None:
        return "NULL"
    return "'" + str(value).replace("'", "''") + "'"


def prepare(args, output):
    workbook_intake = args.format == "gemini-intelligence-xlsx"
    national_intake = args.format == "registry-evidence"
    if not workbook_intake and (not url(args.url) or not args.url.startswith("https://")):
        raise ValueError("source URL must be HTTPS")
    observed = iso_date(args.source_date)
    collected = datetime.fromisoformat(args.collected_at)
    if collected.utcoffset() is None:
        raise ValueError("collection timestamp requires timezone")
    provider = {
        "batch01": BATCH, "batch02": BATCH02, "dbpr-construction": DBPR, "dbpr-electrical": DBPR, "dbpr-food": DBPR,
        "sunbiz-daily": SUNBIZ, "sunbiz-quarterly": SUNBIZ, "sunbiz-observation": SUNBIZ, "normalized": args.provider,
        "overture-places": "overture-places",
        "gemini-intelligence-xlsx": "gemini-intelligence-workbook", "registry-evidence": args.provider,
    }[args.format]
    if not provider or not RECORD_ID.fullmatch(provider):
        raise ValueError("provider namespace required")
    if args.format == "normalized" and (provider in PROVIDERS or not args.jurisdiction or not args.authority):
        raise ValueError("normalized feed requires its own namespace, jurisdiction and authority")
    jurisdiction, authority, terms = PROVIDERS.get(provider, (args.jurisdiction, args.authority, None))
    if args.format == "overture-places":
        jurisdiction, authority, terms = "US", "Overture Maps Foundation", "https://docs.overturemaps.org/attribution/"
    if workbook_intake:
        jurisdiction, authority = "US-FL", "User-supplied Gemini research workbook"
    if national_intake:
        from national_registry import SOURCES

        if provider not in SOURCES:
            raise ValueError("Unknown national registry source")
        source = SOURCES[provider]
        jurisdiction, authority, terms = source.jurisdiction, source.authority, source.permission
    original, checksum, size = archive_original(args.input, args.archive)
    source_url = "urn:sha256:" + checksum if workbook_intake else args.url
    layout = json.loads(args.layout.read_text()) if args.layout else None
    parser = args.format + ":" + ("2" if args.format in {"batch02", "dbpr-construction"} else VERSION)
    county_code = getattr(args, "county_code", None)
    if county_code:
        if not args.format.startswith("dbpr-") or not re.fullmatch(r"\d{2}", county_code):
            raise ValueError("County code requires a DBPR feed and a two-digit Florida county code")
        parser += ":fl-county-" + county_code
    if layout:
        parser += ":" + hashlib.sha256(json.dumps(layout, sort_keys=True).encode()).hexdigest()
    if args.format == "batch01":
        data = json.loads(original.read_bytes())
        if (not isinstance(data, dict) or data.get("metadata", {}).get("batch") != "Gemini Batch 01"
            or data["metadata"].get("publication_authorized") is not False
            or any(not isinstance(data.get(k), list) for k in ("businesses", "licenses", *BATCH_SECTIONS))):
            raise ValueError("unexpected Batch 01 envelope")
        inventory = json.loads(args.inventory.read_bytes()) if args.inventory else []
        matches = reconcile(data["businesses"], inventory)
        if args.reconciliation:
            with args.reconciliation.open("x", encoding="utf-8") as report:
                json.dump(matches, report, indent=2)
        rows = batch_rows(data, matches)
    elif args.format == "batch02":
        if not args.batch01_json or not args.inventory:
            raise ValueError("Batch 02 requires Batch 01 source bytes and a staging inventory")
        claims, payload = read_batch02(original, observed)
        crosswalk = batch02_crosswalk(claims, payload, json.loads(args.batch01_json.read_bytes()),
                                       json.loads(args.inventory.read_bytes()), observed)
        if args.reconciliation:
            with args.reconciliation.open("x", encoding="utf-8") as report:
                json.dump(crosswalk, report, indent=2)
        rows = batch02_rows(claims, payload, crosswalk, observed)
    elif args.format == "dbpr-food":
        from ocala_expansion import FOOD_EXTRACT, food_observations
        if args.url != FOOD_EXTRACT or county_code != "52":
            raise ValueError("Expected verified District 5 food license extract for Marion County")
        rows = food_observations(original, observed, args.url)
    elif args.format.startswith("dbpr-"):
        rows = dbpr_rows(original, observed, args.url, construction=args.format == "dbpr-construction",
                         county_code=county_code)
    elif args.format == "overture-places":
        from overture_places import observations
        if layout and (layout.get("parquet_sha256") != checksum or layout.get("collection") != args.url):
            raise ValueError("Places source does not match its acquisition manifest")
        rows = observations(original, observed, args.url, layout)
    elif workbook_intake:
        from gemini_intelligence import observations
        rows = observations(original, observed, checksum)
    elif national_intake:
        from national_registry import observations, verify_receipt

        verify_receipt(provider, layout, source_url, checksum, collected, observed)
        # Receipt metadata documents retrieval. It does not change how the verified raw bytes are parsed.
        parser = args.format + ":" + VERSION
        rows = observations(original, layout)
    elif args.format == "sunbiz-observation":
        from ocala_expansion import sunbiz_observations
        rows = sunbiz_observations(original, observed, args.url)
    elif args.format.startswith("sunbiz-"):
        if not layout:
            raise ValueError("Sunbiz corporate feed requires --layout")
        rows = sunbiz_rows(original, observed, args.url, layout)
    else:
        rows = future_rows(original, args.url, provider)
    acq = hashlib.sha256(json.dumps([provider, source_url, checksum, observed, parser]).encode()).hexdigest()
    counts = Counter()
    print("BEGIN; SET LOCAL standard_conforming_strings = on;", file=output)
    print("SELECT pg_advisory_xact_lock(hashtext('business_index.ingestion'));", file=output)
    values = (provider, jurisdiction, authority, "initial-review", terms)
    print("INSERT INTO business_index.ingest_providers(provider_key,jurisdiction,authority,policy_version,terms_url)"
          f" VALUES ({','.join(map(sql_literal, values))}) ON CONFLICT DO NOTHING;", file=output)
    values = (acq, provider, source_url, checksum, size, checksum, collected.isoformat(), observed, parser)
    print("INSERT INTO business_index.ingest_acquisitions(acquisition_id,provider_key,source_url,content_sha256,"
          "byte_count,archive_key,collected_at,source_date,parser_version,policy_version,rights_at_collection)"
          f" SELECT {','.join(map(sql_literal, values))}, policy_version, redistribution"
          f" FROM business_index.ingest_providers WHERE provider_key={sql_literal(provider)}"
          " ON CONFLICT DO NOTHING;", file=output)
    chunk = []
    for row in rows:
        counts[row.get("kind", "quarantine")] += 1
        chunk.append(row)
        if len(chunk) == 250:
            write_chunk(output, acq, chunk)
            chunk.clear()
    if chunk:
        write_chunk(output, acq, chunk)
    print("COMMIT;", file=output)
    return {"acquisition_id": acq, "sha256": checksum, "bytes": size,
            "prepared": dict(counts)}


def write_chunk(output, acquisition, chunk):
    data = sql_literal(json.dumps(chunk, ensure_ascii=True, separators=(",", ":")))
    print(f"SELECT business_index.ingest_append('{acquisition}',{data}::jsonb);", file=output)


def main():
    os.umask(0o077)
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("format", choices=["batch01", "batch02", "dbpr-construction", "dbpr-electrical", "dbpr-food",
                                        "sunbiz-daily", "sunbiz-quarterly", "sunbiz-observation", "normalized", "overture-places",
                                        "gemini-intelligence-xlsx", "registry-evidence"])
    cli.add_argument("input", type=Path)
    cli.add_argument("--archive", type=Path, required=True)
    cli.add_argument("--sql", type=Path, required=True, help="new private SQL output")
    cli.add_argument("--url", help="Publisher HTTPS URL for remote sources")
    cli.add_argument("--source-date", required=True)
    cli.add_argument("--collected-at", required=True)
    cli.add_argument("--inventory", type=Path)
    cli.add_argument("--batch01-json", type=Path)
    cli.add_argument("--reconciliation", type=Path)
    cli.add_argument("--layout", type=Path)
    cli.add_argument("--provider")
    cli.add_argument("--jurisdiction")
    cli.add_argument("--authority")
    cli.add_argument("--county-code")
    args = cli.parse_args()
    # Publish SQL only after complete parsing. The database is never contacted here.
    with tempfile.TemporaryFile(mode="w+", encoding="utf-8") as output:
        summary = prepare(args, output)
        output.seek(0)
        with args.sql.open("x", encoding="utf-8") as file:
            shutil.copyfileobj(output, file)
    print(json.dumps(summary, sort_keys=True))


if __name__ == "__main__":
    main()
