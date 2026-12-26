"""Offline industry mapping proposal. No runtime imports or evidence access."""
import csv
import hashlib
import io
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "private" / "review-proposals"

# Primary and optional secondary describe the service and its context respectively.
# Pipe-delimited entries are complete, case-sensitive source labels.
EXCEPTIONS = [
    ("automotive", None, "Repair work, not a general shop", "Auto Body Shop|Tire Shop|Diy Auto Shop|Recreation Vehicle Repair"),
    ("automotive", "retail", "Vehicle-specific inventory or dealership", "Auto Parts Store|Car Stereo Store|Recreational Vehicle Dealer|Motorsport Vehicle Dealer|Golf Cart Dealer"),
    ("professional", "automotive", "Insurance is the service; vehicles are the insured subject", "Auto Insurance"),
    ("personal", None, "Personal wellness without a clinical claim", "Massage Therapy|Health Spa"),
    ("retail", None, "Convenience retail does not imply fuel sales", "Convenience Store"),
    ("restaurant", None, "Prepared food or drink service", "Coffee Shop|Ice Cream Shop|Food Truck Stand|Health Food Restaurant|Bagel Shop"),
    ("restaurant", "recreation", "Bar service with sports programming", "Sports Bar"),
    ("healthcare", "personal", "Medical focus plus spa services; credentials require verification", "Medical Spa"),
    ("professional", None, "Marketing work rather than a market", "Marketing Agency|Internet Marketing Service|B2B Advertising And Marketing Service|B2B Marketing Consultant"),
    ("retail", None, "Products rather than the activity suggested by their names", "Nursery And Gardening Store|Sporting Goods Store|Medical Supply Store|Beauty Supply Store|Health Food Store|Electrical Supply Store|Golf Equipment Store|Paint Store|Specialty Foods Store|Baby Gear And Nursery Store|Horse Equipment Shop|Sportswear Store|Educational Supply Store|Grilling Equipment Store|Lawn Mower Store|Motorsports Store|Seafood Market"),
    ("recreation", "personal", "Exercise facility with fitness services", "Sport Or Fitness Facility"),
    ("professional", None, "Regulated professional subject, not clinical or construction work", "Health Insurance Office|Landscape Architect|Medical Law"),
    ("education", None, "Instruction is the service regardless of subject", "Nursing School|Medical School|Religious School|Sports School"),
    ("logistics", "healthcare", "Patient transport rather than a sports activity", "Medical Transportation"),
    ("healthcare", None, "Clinical specialty overrides incidental words", "Plastic And Reconstructive Surgery|Sports Medicine"),
    ("fuel", "automotive", "Gas station serving trucks", "Truck Gas Station"),
    ("technology", None, "Automation is not automobile repair", "Home Automation"),
    ("residential", None, "Housing category without inferred medical services", "Retirement Home|Mobile Home Park"),
    ("logistics", None, "Transport and parking do not imply sport or recreation", "Travel And Transportation|B2B Transportation And Storage Service|Parking Lot|Motor Freight Trucking|Vehicle Shipping"),
    ("recreation", None, "Paintball is a sport, not painting work", "Paintball"),
    ("community", None, "Public licensing office rather than vehicle sales", "Department Of Motor Vehicles"),
    ("lodging", None, "Overnight RV accommodation", "Rv Park"),
]

PHRASES = {
    "finance": ("Banking, lending or payment services", "Money Transfer Service|Bank Or Credit Union|Bank|Credit Union|Atm|Mortgage Broker|Mortgage Lender|Check Cashing Payday Loans"),
    "storage": ("Storage space rental", "Self Storage Facility|Storage Facility"),
    "community": ("Civic, public or social support", "Social Or Community Service|Civic Organization|Police Station|Fire Station|Post Office|Disability Services And Support Organization"),
    "healthcare": ("Care facility or named clinical specialty", "Outpatient Care Facility|Family Practice|Dermatology|Obstetrics And Gynecology|Podiatry|Neurology|Internal Medicine|Naturopathic Medicine|Pain Management|Assisted Living Facility|Oncology|Orthopedics|Diagnostic Imaging|Abuse And Addiction Treatment Center|Blood And Plasma Donation Center|Endodontics|Psychology|Pulmonology|Urology"),
    "technology": ("Computing, software or web services", "It Service And Computer Repair|Software Development|Web Designer|Information Technology Company"),
    "industrial": ("Manufacturing or fabrication", "Manufacturer|Industrial Equipment Manufacturer|Metal Fabricator"),
    "logistics": ("Movement or distribution of goods", "Courier And Delivery Service|Freight And Cargo Service|Shipping Center|Distribution Service|Mover"),
    "professional": ("Named business or specialist service", "Professional Service|Property Management|Bail Bonds Service|Appraisal Service|Party And Event Planning|Land Surveying|Private Investigation|Travel Agent"),
    "personal": ("Personal care or wellness service", "Skin Care And Makeup|Permanent Makeup|Waxing|Wellness Service|Yoga Studio"),
    "animal": ("Animal care or veterinary services", "Veterinarian|Pet Groomer|Animal Or Pet Service"),
    "recreation": ("Attraction, activity or event venue", "Historic Site|Martial Arts Club|Dance Studio|Art Gallery|Equestrian Facility|Event Venue|Festival Venue"),
    "restaurant": ("Prepared meals and catering", "Diner|Caterer|Steakhouse"),
    "automotive": ("Vehicle sales, recovery or mechanical service", "Trailer Dealer|Towing Service|Transmission Repair"),
    "residential": ("Residential property", "Apartment"),
    "education": ("Child development and care", "Child Care And Day Care"),
    "contractor": ("Property maintenance, installation or construction", "Pest Control Service|Home Developer|Home Inspector|Home Cleaning|Key And Locksmith|Countertop Installation|Janitorial Service|Pool Cleaning|Garage Door Service|Carpet Cleaning|Excavation Service|Fence And Gate Sales Service|Pool And Hot Tub Service|Pressure Washing|Tree Service"),
}


def compile_rules(groups):
    rules = {}
    for primary, secondary, reason, phrases in groups:
        for label in phrases.split("|"):
            if not label or label in rules or primary == secondary:
                raise ValueError("invalid or duplicate rule: " + label)
            rules[label] = (primary, secondary, reason)
    return rules


OVERRIDES = compile_rules(EXCEPTIONS)
EXACT = compile_rules((key, None, reason, labels) for key, (reason, labels) in PHRASES.items())


def resolve(label, prior):
    if prior is None or prior["label"] != label:
        return dict(primary="universal", secondary=None, rule="fallback", confidence="low",
                    rationale="Outside the reviewed V1 label inventory", review=True)
    if label in OVERRIDES:
        rule, result = "exception", OVERRIDES[label]
    elif label in EXACT:
        rule, result = "exact", EXACT[label]
    elif prior and len(prior["matches"]) == 1:
        rule, result = "inherited", (prior["selected"], None, "One prior specific template match")
    else:
        rule = "ambiguous" if prior and len(prior["matches"]) > 1 else "fallback"
        result = ("universal", None, "No unique reviewed route; retain for manual review")
    primary, secondary, reason = result
    confidence = {"exact":"high", "exception":"high", "inherited":"medium"}.get(rule, "low")
    if secondary or label in ("Massage Therapy", "Health Spa", "Retirement Home", "Professional Service"):
        confidence = "medium"
    return dict(primary=primary, secondary=secondary, rationale=reason, rule=rule,
                confidence=confidence, review=confidence == "low")


def build(labels, mappings):
    prior = {r["label"]: r for r in mappings}
    if (len(prior) != len(mappings) or sorted(prior) != sorted(labels)
            or any(type(r["count"]) is not int or r["count"] <= 0 for r in mappings)):
        raise ValueError("inconsistent label inventory")
    rows = []
    for label in sorted(prior):
        r = prior[label]
        matches = r["matches"]
        if (r["ambiguous"] != (len(matches) > 1)
                or r["selected"] != (matches[0] if matches else "universal")):
            raise ValueError("inconsistent prior rule: " + label)
        before = "ambiguous" if r["ambiguous"] else "single" if matches else "fallback"
        route = resolve(label, r)
        after = route["rule"] if route["review"] else "single"
        rows.append(dict(label=label, count=r["count"], before=before, after=after,
                         previous=r["selected"], candidates=matches, **route))
    def totals(items):
        items = list(items)
        return {"labels":len(items), "businesses":sum(r["count"] for r in items)}
    stats = {phase:{key:totals(r for r in rows if r[phase] == key)
                    for key in ("single", "ambiguous", "fallback")} for phase in ("before","after")}
    stats.update(total=totals(rows),
                 primary_changed=totals(r for r in rows if r["primary"] != r["previous"]),
                 secondary=totals(r for r in rows if r["secondary"]),
                 explicit=totals(r for r in rows if r["rule"] in ("exception","exact")),
                 resolved=totals(r for r in rows if r["before"] != "single" and not r["review"]))
    return dict(version=2, status="proposal", summary=stats, mappings=rows)


def generate(source=ROOT/"taxonomy-v1", destination=ROOT/"taxonomy-v2"):
    labels = json.loads((source/"labels.json").read_bytes())
    v1 = json.loads((source/"validation.json").read_bytes())
    proposal = build(labels, v1["mappings"])
    fp = hashlib.sha256(json.dumps(sorted(labels), separators=(",", ":")).encode()).hexdigest()
    if fp != v1["sha256"] or proposal["summary"]["total"]["businesses"] != v1["records"]:
        raise ValueError("V1 checksum or record count mismatch")
    proposal["labels_sha256"] = fp
    destination.mkdir(parents=True, exist_ok=True)

    def emit(name, data):
        file = destination/name
        if file.exists():
            if file.read_bytes() != data:
                raise ValueError("preserve existing file: " + name)
        else:
            with file.open("xb") as f:
                f.write(data)

    emit("labels.json", (source/"labels.json").read_bytes())
    emit("validation.json", (json.dumps(proposal, indent=2, ensure_ascii=False)+"\n").encode())
    for group in ("ambiguous","fallback"):
        stream = io.StringIO()
        writer = csv.writer(stream)
        writer.writerow(["rank","label","businesses","cumulative","previous","primary","secondary","rule","confidence","rationale"])
        cumulative = 0
        ranked = sorted((r for r in proposal["mappings"] if r["before"] == group),
                        key=lambda r: (-r["count"], r["label"]))
        for rank, row in enumerate(ranked, 1):
            cumulative += row["count"]
            writer.writerow([rank,row["label"],row["count"],cumulative,row["previous"],row["primary"],
                             row["secondary"],row["rule"],row["confidence"],row["rationale"]])
        emit(group + "-ranked.csv", stream.getvalue().encode())
    return proposal


if __name__ == "__main__":
    print(json.dumps(generate()["summary"]))
