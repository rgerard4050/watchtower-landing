"""Build a private, read-only founder view from an explicitly supplied staging export."""
from html import escape
import json
from pathlib import Path
import re
import sys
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
label{display:inline-grid;margin-right:1rem;gap:.2rem;font-weight:600}li{margin:.22rem 0;overflow-wrap:anywhere}small{font-size:.9rem}"""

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
    items = "".join(f"<li>{label} {summary[key]}</li>" for key, label in labels.items())
    return f'''<section id="batch-02"><h2>Batch 02 evidence</h2>
<p>{summary["observations"]} staging observations from the research export. Claims await review.</p>
<ul>{items}</ul></section>'''


def render(export, destination):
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
    (destination/"operator.html").write_text(page("Operator dashboard", f'''<section><h2>Pilot status</h2>
<p>Snapshot at {at} · {export["targets"]} approved website targets · {len(export["runs"])} retained worker observations.</p>
<p>Cron schedule {cron_label}. Pilot scope is staging only.</p><p>{link(DASH+"/integrations/cron/jobs","Cron configuration and execution history")} · {link(DASH+"/functions/business-index-website/logs","Edge Function logs")} · {link(BRANCH,"Worker source branch")}</p></section>
{batch02_section(export.get("batch02"))}
<section><h2>Cron dispatches</h2><ul>{executions}</ul>{"" if executions else "<p>No dispatches recorded yet.</p>"}</section>
<section><h2>Worker observations</h2><p>Incomplete means the check could not establish the result.</p><ul>{observations}</ul></section>''',
        has_report=has_report), encoding="utf-8")
    if has_report:
        (destination/"report.html").write_text(report_source.read_text(encoding="utf-8"), encoding="utf-8")

if __name__ == "__main__":
    target = Path(sys.argv[2])
    (target/"profiles").mkdir(parents=True, exist_ok=True)
    render(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")), target)
