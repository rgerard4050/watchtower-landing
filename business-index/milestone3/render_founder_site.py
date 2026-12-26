"""Build a private, read-only founder view from an explicitly supplied staging export."""
from html import escape
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
PROJECT = "mxfpeayghriqoctjzqlz"
DASH = f"https://supabase.com/dashboard/project/{PROJECT}"
BRANCH = "https://github.com/rgerard4050/watchtower-landing/tree/work/business-index-milestone-3"

STYLE = """*{box-sizing:border-box}body{margin:0;color:#20352e;background:#edf3ef;font:16px/1.6 system-ui,sans-serif}
main{max-width:950px;margin:2rem auto;padding:0 1rem}h1{line-height:1.1;font-size:clamp(2rem,5vw,3.4rem);margin:.5em 0}
nav{display:flex;gap:1rem;flex-wrap:wrap;border-bottom:1px solid #b9cfc0;padding-bottom:1rem}
a{color:#07573e}section{background:#fff;border:1px solid #cbdad0;border-radius:9px;padding:1rem 1.2rem;margin:1rem 0}
input,select{padding:.65rem;border:1px solid #789187;border-radius:5px;font:inherit;min-width:12rem;background:white}
label{display:inline-grid;margin-right:1rem;gap:.2rem;font-weight:600}li{margin:.22rem 0;overflow-wrap:anywhere}small{font-size:.9rem}
.results{display:grid;grid-template-columns:repeat(auto-fit,minmax(8rem,1fr));gap:.6rem;margin:1rem 0}
.results div{padding:.65rem .8rem;background:#edf3ef;border-radius:5px}.results dt{font-size:.92rem}
.results dd{font-weight:750;font-size:1.6rem;margin:0}.results-summary{margin-top:0}
details{border-top:1px solid #cbdad0;padding:.65rem 0}summary{cursor:pointer;font-weight:650}
.review-list{padding-left:1.3rem}.review-list p{margin:.05rem 0 .65rem}"""

def page(title, body, *, root="", has_report=True):
    report_link = f'<a href="{root}report.html">Sample report</a>' if has_report else ""
    return f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">
<title>{escape(title)} · Watchtower Staging</title><style>{STYLE}</style></head><body><main>
<nav aria-label="Founder review"><a href="{root}index.html">Business search</a><a href="{root}operator.html">Operator dashboard</a>{report_link}</nav>
<p>Watchtower · Founder-only staging snapshot</p><h1>{escape(title)}</h1>{body}</main></body></html>'''

def link(url, text):
    if not url:
        return ""
    parsed = urlsplit(url)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("Invalid external evidence URL")
    return f'<a href="{escape(url)}">{escape(text)}</a>'

def batch02_section(summary):
    if summary is None:
        return ""
    labels = {
        "verification_deltas": "Verification deltas",
        "registration_observations": "Registration observations",
        "license_observations": "License observations",
        "track_signals": "Commercial research signals",
        "pending_reviews": "Pending reviews",
    }
    if any(type(summary.get(key)) is not int or summary[key] < 0 for key in (*labels, "observations")):
        raise ValueError("Invalid Batch 02 snapshot counts")
    if sum(summary[key] for key in labels if key != "pending_reviews") != summary["observations"]:
        raise ValueError("Batch 02 observation counts do not reconcile")
    results = summary.get("review_results")
    if results is not None:
        stages = {
            "confirmed": "Corroborated",
            "rejected": "Ruled out",
            "deferred": "Needs more evidence",
            None: "Not yet reviewed",
        }
        review_groups = {decision: [] for decision in stages}
        for row in results:
            decision = row["decision"]
            subject = escape(row["subject"] or "Batch 02 evidence")
            if decision is None:
                review_groups[None].append(f"<li>{subject}</li>")
                continue
            rationale, *sources = row["rationale"].splitlines()
            evidence = " · ".join(link(source, urlsplit(source).hostname) for source in sources if source.startswith("https://"))
            review_groups[decision].append(f"<li><strong>{subject}</strong><p>{escape(rationale)}{('<br>'+evidence) if evidence else ''}</p></li>")
        if len(review_groups[None]) + len(review_groups["deferred"]) != summary["pending_reviews"]:
            raise ValueError("Batch 02 pending review counts do not reconcile")
        reviewed = len(results) - len(review_groups[None])
        counts = "".join(f"<div><dt>{label}</dt><dd>{len(review_groups[decision])}</dd></div>"
                         for decision, label in stages.items())
        groups = "".join(f'<details><summary>{label} ({len(group)})</summary>'
                         f'<ul class="review-list">{"".join(group)}</ul></details>'
                         for decision, label in stages.items() if (group := review_groups[decision]))
        return f'''<section id="batch-02"><h2>Batch 02 review results</h2>
<p class="results-summary"><strong>{reviewed} of {len(results)} records reviewed.</strong> Records that need stronger evidence stay with research. There are no owner approvals in this queue.</p>
<dl class="results">{counts}</dl>{groups}</section>'''
    items = "".join(f"<li>{label} {summary[key]}</li>" for key, label in labels.items())
    return f'''<section id="batch-02"><h2>Batch 02 evidence</h2>
<p>{summary["observations"]} staging observations from the research export. Claims await review.</p>
<ul>{items}</ul></section>'''


def intelligence_section(intelligence, destination, has_report):
    if intelligence is None:
        return ""
    metrics = intelligence["metrics"]
    groups = []
    for name, records in (("Business discovery", intelligence["businesses"]),
                          ("Commercial signals", intelligence["signals"])):
        rows = []
        for row in records:
            label = row.get("legal_name") or row["title"]
            source_id = row["source_id"]
            receipt = row["review"]
            outcome = row.get("outcome") or (receipt["outcome"] if receipt else "awaiting_independent_review")
            state = escape(outcome.replace("_", " ").capitalize())
            facts = [row["location"]]
            if "legal_name" in row:
                facts += ["Reported registration " + row["registration_id"], "Reported formation " + row["formation_date"]]
                matches = row["registration_matches"] + row["possible_name_city_matches"]
                if row["repeated_workbook_registration"]:
                    facts.append("Registration repeated in workbook")
            else:
                facts += ["Reported stage " + row["stage"], "Reported event date " + row["event_date"]]
                matches = row["possible_prior_evidence"]
            if receipt:
                if "legal_name" in row:
                    facts += ["Registry filing " + receipt["filed_on"], "Registry status " + receipt["status"],
                              "Registry principal city " + (receipt["principal_city"] or "Unavailable for Florida match")]
                else:
                    facts.append(receipt["note"])
                    if receipt.get("corrected_event_date"):
                        facts.append("Independently corroborated event date " + receipt["corrected_event_date"])
            source = link(receipt["source_url"], "Open independent source") if receipt else ""
            prior = '<p>Prior evidence candidates ' + escape(", ".join(matches)) + "</p>" if matches else ""
            checks = '<p>Intake checks ' + escape(", ".join(row["issues"]).replace("_", " ")) + "</p>" if row["issues"] else ""
            search = escape(" ".join([source_id, label, outcome.replace("_", " "), *facts]).lower(), quote=True)
            rows.append(f'<details data-intelligence="{search}"><summary>{escape(source_id)} · {escape(label)}</summary>'
                        f'<p><strong>{state}</strong></p><ul>{"".join(f"<li>{escape(fact)}</li>" for fact in facts)}</ul>'
                        f'{checks}{prior}<p>{source}</p></details>')
        groups.append(f'<section><h2>{name}</h2>{"".join(rows)}</section>')
    script = r'''<script>const query = document.querySelector('#intake-query');
const records = [...document.querySelectorAll('[data-intelligence]')];
function search() {
    const terms = query.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    let visible = 0;
    for (const item of records) {
        item.hidden = !terms.every(term => item.dataset.intelligence.includes(term));
        if (!item.hidden) visible++;
    }
    document.querySelector('#intake-count').textContent = `${visible} records`;
}
query.addEventListener('input', search); search();</script>'''
    body = f'''<section><p>Local workbook acquisition <code style="overflow-wrap:anywhere">{escape(intelligence['acquisition_id'])}</code></p>
<p>{metrics['discovery']} discovery rows and {metrics['signals']} signals. {metrics['eligible_local_profiles']} Florida registry profiles qualified for the local directory preview.</p>
<label>Search intake evidence <input type="search" id="intake-query"></label><p id="intake-count" role="status"></p></section>
{''.join(groups)}{script}'''
    (destination / "intelligence.html").write_text(page("Gemini intelligence intake", body, has_report=has_report), encoding="utf-8")
    return ('<section><h2>Acquisition intelligence</h2><p><a href="intelligence.html">Review Gemini intake</a></p>'
            f'<p>{metrics["discovery"]} business discoveries and {metrics["signals"]} commercial signals.</p></section>')


def registry_section(snapshot, gaps):
    if snapshot["project"] != PROJECT:
        raise ValueError("Refusing non-staging registry snapshot")
    totals = snapshot["totals"]
    facts = snapshot["registrations"]
    counts = "".join(f'<div><dt>{k.title()}</dt><dd>{int(totals[k]):,}</dd></div>'
                     for k in ("entities", "observations", "evidence", "quarantine"))
    offsets = " · ".join(f'{escape(k[:2].upper())} {int(v):,}' for k, v in sorted(totals["cursors"].items()))
    filings = []
    groups = {}
    for row in sorted(facts, key=lambda x: x["filed"], reverse=True):
        if not re.fullmatch(r"[a-f0-9]{64}", row["sha"]):
            raise ValueError("Invalid receipt digest")
        key = (row["provider"], row["filed"], " ".join(row["name"].split()[:3]))
        groups.setdefault(key, set()).add(row["id"])
        filings.append(f'<li>{escape(row["filed"])} · <strong>{escape(row["name"])}</strong> · '
                       f'{link(row["source"], row["provider"][:2].upper()+" "+row["id"])}'
                       f'<small> · {escape(row["locator"])} · SHA-256 {row["sha"][:12]}</small></li>')
    clusters = "".join(f'<p><strong>{escape(prefix)}</strong> · {len(ids)} registrations on {escape(day)} '
                       f'in {escape(provider[:2].upper())}. Check common ownership and permits before treating these as a project.</p>'
                       for (provider, day, prefix), ids in groups.items() if len(ids) >= 3 and len(prefix.split()) == 3)
    review = []
    for status in sorted({r["status"] for r in gaps}):
        subset = [r for r in gaps if r["status"] == status]
        items = "".join(f'<li>{escape(r["name"])} · {escape(r["address"])}<br>'
                        f'{escape(r["note"])} {link(r["url"], "Evidence")}</li>' for r in subset)
        review.append(f'<details><summary>{escape(status)} ({len(subset)})</summary><ul>{items}</ul></details>')
    project = ""
    for r in gaps:
        if r["status"] == "Redevelopment" and r["name"] == "Robles Park Village":
            project += f"""<h3>Robles Park South · Tampa</h3>
<p>The September 3 council agenda lists a Phase 1 agreement for public infrastructure. Check the executed agreement and current procurement notices before pursuing work. No open bid verified.</p>
<p>{link(r['url'], 'Housing Authority history')} · {link('https://www.tampamonitor.com/tampa-city-council/agendas/9-3-26-regular-meeting/', 'Agenda item DEO26-26532')}</p>"""
        if r["url"] == "https://bos.com/tampa/":
            project += f"""<h3>BOS Tampa · Furniture recovery</h3>
<p>The Florida Business Interiors showroom address and phone match BOS Tampa. BOS describes decommissioning, resale and recycling through AOI. Check local coverage and overflow needs before treating BOS as a recovery partner. No request for services observed.</p>
<p>{link(r['url'], 'Showroom evidence')} · {link('https://bos.com/360/services/decommissioning/', 'Recovery services')}</p>"""
    return f"""<!-- registry:start --><section id="registry"><h2>National acquisition</h2>
<p>Staging snapshot · {escape(snapshot['at'])}</p><dl class="results">{counts}</dl>
<p>Next source offsets · {offsets}</p><h2>Commercial signals</h2>{project}{clusters}
<details open><summary>Recent registrations ({len(filings)})</summary>
<p>Up to 500 records filed in the previous ten days or today. Registration alone does not establish an operating location or purchase intent.</p>
<ul>{''.join(filings)}</ul></details>
<h3>Tampa website review ({len(gaps)})</h3>
<p>Private source matches only. Existing monitoring targets are unchanged.</p>{''.join(review)}</section><!-- registry:end -->"""


def refresh_registry(destination, snapshot, gaps):
    operator = destination / "operator.html"
    html = operator.read_text(encoding="utf-8")
    heading = "<h1>Operator dashboard</h1>"
    if html.count(heading) != 1 or "Founder-only staging snapshot" not in html:
        raise ValueError("Expected private operator dashboard")
    html = re.sub(r"<!-- registry:start -->.*?<!-- registry:end -->", "", html, flags=re.S)
    result = html.replace(heading, heading + registry_section(snapshot, gaps))
    pending = operator.with_suffix(".html.pending")
    with pending.open("x", encoding="utf-8", newline="") as stream:
        stream.write(result)
    pending.replace(operator)


def render(export, destination, *, intelligence=None):
    if export["project"] != PROJECT:
        raise ValueError("Refusing non-staging export")
    profiles = export.get("profiles")
    if profiles is None:
        profiles = json.loads((ROOT / "website-profiles.json").read_text(encoding="utf-8"))
    report_source = ROOT / "milestone2/Website_Health_Report.html"
    has_report = report_source.is_file()
    by_slug = {p["slug"]: p for p in profiles}
    if len(by_slug) != 29 or any(p["publication_state"] != "draft" for p in profiles):
        raise ValueError("Unexpected staging snapshot")
    for run in export["runs"]:
        if run["slug"] not in by_slug or not by_slug[run["slug"]].get("association"):
            raise ValueError("Unexpected monitored target")
    at = escape(export["at"])
    rows = []
    for profile in profiles:
        slug = profile["slug"]
        if not re.fullmatch(r"[a-z0-9-]+", slug):
            raise ValueError("Invalid profile slug")
        name = escape(profile["display_name"])
        city = escape(profile["city"])
        searchable = escape(" ".join([profile["display_name"], profile.get("registration_id") or "", profile["city"]]).lower())
        rows.append(f'<li data-search="{searchable}" data-city="{city}"><a href="profiles/{slug}.html">{name}</a> · {city}</li>')
        matched = profile.get("association")
        runs = [r for r in export["runs"] if r["slug"] == slug]
        history = "".join(f'<li>{escape(run["started_at"])} · {escape(run["state"])} · {run["request_count"]} requests</li>' for run in runs)
        evidence = [link(profile.get("registry_url"), "Florida registry source")]
        if matched:
            evidence.append(link(matched["website_evidence"], "Reviewed official website evidence"))
        evidence = " · ".join(value for value in evidence if value) or "Registration source awaits review."
        ident = escape(profile.get("registration_id") or "awaiting review")
        html = page(profile["display_name"], f'''<section><h2>Registration evidence</h2>
<p>{city}, Florida · draft · {ident}</p><p>{evidence}</p></section>
<section><h2>Scheduled website history</h2><p>Snapshot {at}.</p>
<ul>{history}</ul>{"" if runs else "<p>No recorded scheduled observation in this snapshot.</p>"}</section>''',
                    root="../", has_report=has_report)
        (destination/"profiles"/f"{slug}.html").write_text(html, encoding="utf-8")
    cities = "".join(f'<option>{escape(city)}</option>' for city in sorted({p["city"] for p in profiles}))
    script = r"""<script>const q=document.querySelector('#query'),c=document.querySelector('#city'),r=[...document.querySelectorAll('[data-search]')];function filter(){let n=0;const t=q.value.toLowerCase().trim().split(/\s+/);for(const x of r){x.hidden=(c.value!==''&&x.dataset.city!==c.value)||!t.every(y=>x.dataset.search.includes(y));if(!x.hidden)n++}document.querySelector('#count').textContent=n+' profiles'}q.addEventListener('input',filter);c.addEventListener('change',filter);</script>"""
    (destination/"index.html").write_text(page("Marion County Business Index", f'''<section><p>Search {len(profiles)} draft staging profiles. Registration and monitoring evidence appear separately.</p>
<label>Business name or registration <input id="query" type="search"></label><label>City <select id="city"><option value="">All cities</option>{cities}</select></label>
<p id="count" role="status">{len(profiles)} profiles</p><ul>{"".join(rows)}</ul></section>{script}''',
        has_report=has_report), encoding="utf-8")
    executions = "".join(f'<li>{escape(x["start_time"])} · Cron {escape(x["status"])}</li>' for x in export["cron"])
    observations = "".join(f'<li><a href="profiles/{r["slug"]}.html">{escape(by_slug[r["slug"]]["display_name"])}</a> · {escape(r["state"])} · <time>{escape(r["started_at"])}</time></li>' for r in export["runs"])
    cron_label = escape(export["schedule"])
    intake = intelligence_section(intelligence, destination, has_report)
    traffic = '<section><h2>Public directory traffic</h2><p><a href="traffic.html">Traffic report</a></p></section>' if (destination / "traffic.html").is_file() else ''
    (destination/"operator.html").write_text(page("Operator dashboard", f'''{intake}{traffic}{batch02_section(export.get("batch02"))}
<section><h2>Pilot status</h2>
<p>Snapshot at {at} · {export["targets"]} approved website targets · {len(export["runs"])} retained worker observations.</p>
<p>Cron schedule {cron_label}. Pilot scope is staging only.</p><p>{link(DASH+"/integrations/cron/jobs","Cron configuration and execution history")} · {link(DASH+"/functions/business-index-website/logs","Edge Function logs")} · {link(BRANCH,"Worker source branch")}</p></section>
<section><h2>Cron dispatches</h2><ul>{executions}</ul>{"" if executions else "<p>No dispatches recorded yet.</p>"}</section>
<section><h2>Worker observations</h2><p>Incomplete means the check could not establish the result.</p><ul>{observations}</ul></section>''',
        has_report=has_report), encoding="utf-8")
    if has_report:
        (destination/"report.html").write_text(report_source.read_text(encoding="utf-8"), encoding="utf-8")

if __name__ == "__main__":
    from argparse import ArgumentParser

    cli = ArgumentParser(description=__doc__)
    cli.add_argument("snapshot", type=Path, nargs="?")
    cli.add_argument("--registry", type=Path)
    cli.add_argument("--gaps", type=Path)
    cli.add_argument("destination", type=Path)
    cli.add_argument("--intelligence", type=Path)
    args = cli.parse_args()
    target = args.destination
    if not args.snapshot and not args.registry:
        cli.error("Provide a snapshot or --registry for an existing private dashboard")
    if args.gaps and not args.registry:
        cli.error("--gaps requires --registry")
    (target/"profiles").mkdir(parents=True, exist_ok=True)
    intelligence = json.loads(args.intelligence.read_text(encoding="utf-8")) if args.intelligence else None
    if args.snapshot:
        render(json.loads(args.snapshot.read_text(encoding="utf-8")), target, intelligence=intelligence)
    if args.registry:
        refresh_registry(target, json.loads(args.registry.read_bytes()),
                         json.loads(args.gaps.read_bytes()) if args.gaps else [])
