"""Render a sanitized Business Index release candidate from an approved export.

Staging mode can render draft profiles for protected preview review. Public mode
fails closed unless every supplied profile is explicitly public and indexable.
Only the allowlisted profile projection is written to the output directory.
"""
from argparse import ArgumentParser
from html import escape
import json
from pathlib import Path
import re
from urllib.parse import parse_qs, urlencode, urlsplit

DEFAULT_ORIGIN = "https://www.ocalaassetsecurity.com"
BASE_PATH = "/business-index"
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
PUBLIC_STATES = {"public", "published"}

STYLE = """*{box-sizing:border-box}:root{color-scheme:dark;--ink:#eaf1ed;--muted:#a9bbb8;--paper:#060b10;--card:#101c21;--line:#304248;--accent:#65d3b5;--accent-dark:#65d3b5}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.6 system-ui,-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif}a{color:var(--accent-dark);text-underline-offset:.18em}header,main,footer{width:min(70rem,100%);margin:auto;padding:1rem clamp(1rem,4vw,2rem)}header{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap;border-bottom:1px solid var(--line)}nav{display:flex;gap:1rem;flex-wrap:wrap}.brand{display:inline-flex;align-items:center;gap:.5rem;font-weight:800;text-decoration:none;color:#e6bf76}.brand img{width:34px;height:34px;border-radius:50%}.eyebrow{color:var(--accent-dark);font-size:.8rem;font-weight:800;letter-spacing:.11em;text-transform:uppercase}.hero{padding-block:clamp(2rem,7vw,5rem)}h1{max-width:18ch;margin:.2rem 0;font-size:clamp(2.2rem,7vw,4.8rem);line-height:1.02}h2{line-height:1.2}.lede{max-width:46rem;color:var(--muted);font-size:clamp(1.05rem,2vw,1.25rem)}.notice{border-left:.3rem solid #b06b00;background:#241e15;padding:.8rem 1rem}.controls{display:grid;grid-template-columns:minmax(0,2fr) minmax(10rem,1fr);gap:1rem;margin:1.5rem 0}label{display:grid;gap:.35rem;font-weight:700}input,select{width:100%;min-height:2.8rem;border:1px solid #788b81;border-radius:.45rem;background:var(--card);color:var(--ink);font:inherit;padding:.55rem .7rem}.profiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:1rem;padding:0;list-style:none}.card{height:100%;border:1px solid var(--line);border-radius:.75rem;background:var(--card);padding:1rem}.card h2{margin:.1rem 0;font-size:1.15rem}.meta{color:var(--muted)}.profile{max-width:48rem}.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:.8rem}.facts div{border:1px solid var(--line);border-radius:.6rem;background:var(--card);padding:.8rem}.facts dt{color:var(--muted);font-size:.85rem}.facts dd{margin:.2rem 0 0;font-weight:700;overflow-wrap:anywhere}.cta{display:inline-block;border-radius:.45rem;background:#e6bf76;color:var(--paper);padding:.65rem .9rem;text-decoration:none;font-weight:750}footer{margin-top:3rem;border-top:1px solid var(--line);color:var(--muted)}@media(max-width:38rem){.controls{grid-template-columns:1fr}header,main,footer{padding-inline:1rem}.hero{padding-block:2rem}}"""


def valid_origin(value):
    parsed = urlsplit(value)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("Canonical origin must be HTTPS")
    if parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
        raise ValueError("Canonical origin must not include a path")
    return value.rstrip("/")


def external_url(value):
    if not value:
        return None
    parsed = urlsplit(value)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("Profile source URL must be HTTPS")
    return value


def text(value, name, maximum):
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > maximum:
        raise ValueError(f"Invalid {name}")
    return value.strip()


def project_profile(row):
    """Return the only fields permitted to cross the founder/public boundary."""
    if not isinstance(row, dict):
        raise ValueError("Invalid profile")
    slug = row.get("public_slug") or row.get("slug")
    name = row.get("public_name") or row.get("display_name")
    if not isinstance(slug, str) or not SLUG.fullmatch(slug):
        raise ValueError("Invalid profile slug")
    state = row.get("publication_state") or row.get("state") or ""
    return {
        "slug": slug,
        "name": text(name, "profile name", 160),
        "city": text(row.get("city") or "Ocala", "city", 80),
        "region": text(row.get("region") or "Florida", "region", 80),
        "industry": text(row["industry"], "industry", 80) if row.get("industry") else None,
        "registration_id": text(row["registration_id"], "registration ID", 80)
        if row.get("registration_id") else None,
        "registry_url": external_url(row.get("registry_url")),
        "verification_state": str(row.get("verification_state") or ""),
        "publication_state": state,
        "robots": str(row.get("robots") or ""),
    }


def apply_local_evidence(profile, item):
    if profile["publication_state"] != "draft":
        raise ValueError("Local directory requires draft records")
    if item.get("place_id"):
        place_id = item["place_id"]
        source = external_url(item.get("place_source_url"))
        if (not re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", str(place_id))
                or profile["slug"] != "place-" + str(place_id)
                or not source or urlsplit(source).netloc != "stac.overturemaps.org"):
            raise ValueError("Invalid local Overture record")
        profile.update(place_id=place_id, place_source_url=source,
                       website_reported=item.get("website_reported") is True)
        return
    registration = profile["registration_id"] or ""
    source = urlsplit(profile["registry_url"] or "")
    document_ids = parse_qs(source.query).get("aggregateId", [])
    exact_id = rf"[a-z]+-{re.escape(registration.lower())}-[0-9a-f]{{8}}-(?:[0-9a-f]{{4}}-){{3}}[0-9a-f]{{12}}"
    if (profile["verification_state"] != "verified" or profile["region"] != "Florida"
            or not re.fullmatch(r"[A-Z0-9]{5,12}", registration)
            or profile["slug"] != "fl-registry-" + registration.lower()
            or source.netloc != "search.sunbiz.org"
            or source.path.casefold() != "/inquiry/corporationsearch/searchresultdetail"
            or len(document_ids) != 1 or not re.fullmatch(exact_id, document_ids[0].lower())):
        raise ValueError("Local registry profile requires a verified exact Sunbiz record")


def json_script(value):
    return (json.dumps(value, ensure_ascii=False, separators=(",", ":"))
            .replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026"))


def document(title, description, canonical, body, structured, robots, *, catalog=False):
    social_title = escape(title, quote=True)
    social_description = escape(description, quote=True)
    assets = ('<link rel="stylesheet" href="/business-index/assets/directory.css">'
              '<script defer src="/business-index/assets/directory.js"></script>' if catalog else f"<style>{STYLE}</style>")
    navigation = ('<a href="/business-index/locations">Locations</a><a href="/business-index/industries">Industries</a>'
                  if catalog else f'<a href="{DEFAULT_ORIGIN}/business">Business services</a>')
    footer = ('<p><a href="/business-index/sources">Sources and verification</a> · '
              '<button class="link-button" type="button" id="analytics-choice">Analytics preferences</button></p>'
              if catalog else '<p>Registration references and website observations are evidence records.</p>')
    header = f'''<header><a class="brand" href="{BASE_PATH}"><img src="{BASE_PATH}/assets/sentinel-logo.png" width="34" height="34" alt="">OCALA BUSINESS INDEX</a><nav aria-label="Primary"><a href="{BASE_PATH}">Directory</a>{navigation}</nav></header>'''
    if catalog:
        header = f'''<header><a class="brand" href="{BASE_PATH}/" aria-label="Ocala Business Index home">
<img src="{BASE_PATH}/assets/sentinel-logo.png" width="36" height="36" alt="">
Ocala<span>Business Index</span></a>
<nav aria-label="Primary"><a href="{BASE_PATH}/">Search</a>{navigation}<a href="{BASE_PATH}/sources">Sources</a></nav></header>'''
    return f'''<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#060b10"><link rel="icon" type="image/png" href="{BASE_PATH}/assets/sentinel-logo.png"><meta name="robots" content="{robots}">
<title>{escape(title)}</title><meta name="description" content="{social_description}">
<link rel="canonical" href="{escape(canonical, quote=True)}"><meta property="og:type" content="website">
<meta property="og:title" content="{social_title}"><meta property="og:description" content="{social_description}">
<meta property="og:url" content="{escape(canonical, quote=True)}"><meta name="twitter:card" content="summary">
<script type="application/ld+json">{json_script(structured)}</script>{assets}</head><body>
{header}
<main>{body}</main><footer>{footer}</footer></body></html>'''


def render(payload, destination, *, mode="staging", origin=DEFAULT_ORIGIN, include_forms=False):
    origin = valid_origin(origin)
    supplied = payload.get("profiles") if isinstance(payload, dict) else payload
    if not isinstance(supplied, list) or not supplied:
        raise ValueError("A non-empty profile export is required")
    profiles = [project_profile(row) for row in supplied]
    if len({row["slug"] for row in profiles}) != len(profiles):
        raise ValueError("Duplicate profile slug")
    if mode not in {"staging", "public", "local"}:
        raise ValueError("Invalid render mode")
    if mode == "public" and any(
        row["verification_state"] != "verified"
        or row["publication_state"] not in PUBLIC_STATES
        or "noindex" in row["robots"].lower()
        for row in profiles
    ):
        raise ValueError("Refusing an indexable build with non-public profiles")
    excluded_unverified = sum(row["verification_state"] != "verified" for row in profiles)
    if mode == "staging":
        profiles = [row for row in profiles if row["verification_state"] == "verified"]
    local = mode == "local"
    if local:
        for profile, item in zip(profiles, supplied):
            apply_local_evidence(profile, item)
        excluded_unverified = 0
    if not profiles:
        raise ValueError("A verified profile export is required")

    robots = "index,follow" if mode == "public" else "noindex,nofollow"
    destination = Path(destination)
    if destination.exists() and any(destination.iterdir()):
        raise ValueError("Render into an empty directory to prevent stale profile pages")
    site = destination / "business-index"
    profile_dir = site / "profiles"
    profile_dir.mkdir(parents=True, exist_ok=True)
    assets_dir = site / "assets"
    assets_dir.mkdir(exist_ok=True)
    (assets_dir / "sentinel-logo.png").write_bytes((Path(__file__).parent / "sentinel-logo.png").read_bytes())
    directory_href = BASE_PATH + "/index.html" if local else BASE_PATH
    canonical_index = origin + BASE_PATH
    has_places = any("place_id" in row for row in profiles)
    has_registrations = any("place_id" not in row for row in profiles)
    sources = []
    if has_places:
        sources.append("Place listings come from Overture Maps.")
    if has_registrations:
        sources.append("Florida registry profiles show legal identity and the recorded principal city.")
    abbreviation = f'<p class="notice">Local preview. {" ".join(sources)}</p>'
    staging_notice = (abbreviation if local else
                      '<p class="notice"><strong>Protected staging release candidate.</strong> '
                      f'{len(profiles)} verified registration profiles are visible for release review; '
                      f'{excluded_unverified} reported-only records are excluded. '
                      'These records are not approved for public indexing.</p>'
                      if mode == "staging" else "")
    attribution = ('<p>Place discovery data: <a href="https://docs.overturemaps.org/attribution/">'
                   'Overture Maps Foundation and contributors</a>.</p>' if has_places else "")
    cards = []
    for profile in sorted(profiles, key=lambda item: item["name"].casefold()):
        name = escape(profile["name"])
        city = escape(profile["city"])
        industry = escape(profile["industry"] or "Business profile")
        search = escape(" ".join(filter(None, [profile["name"], profile["registration_id"],
                                                 profile["city"], profile["region"], profile["industry"]])).lower(), quote=True)
        profile_path = f"{BASE_PATH}/profiles/{profile['slug']}"
        profile_href = profile_path + ".html" if local else profile_path
        is_place = "place_id" in profile
        needs_website_review = ' data-website-review' if is_place and not profile["website_reported"] else ""
        cards.append(f'''<li data-profile data-search="{search}" data-city="{city}" data-industry="{industry}"{needs_website_review}><article class="card">
<p class="eyebrow">{industry}</p><h2><a href="{profile_href}">{name}</a></h2><p class="meta">{city}, {escape(profile['region'])}</p></article></li>''')
        canonical = f"{canonical_index}/profiles/{profile['slug']}"
        location_label = "Registered principal city" if local and not is_place else "Location"
        facts = [f"<div><dt>{location_label}</dt><dd>{city}, {escape(profile['region'])}</dd></div>"]
        if profile["registration_id"]:
            facts.append(f"<div><dt>Registration reference</dt><dd>{escape(profile['registration_id'])}</dd></div>")
        source = (f'<p><a class="cta" href="{escape(profile["registry_url"], quote=True)}" rel="noopener noreferrer">Open registration source</a></p>'
                  if profile["registry_url"] else "<p class=\"meta\">Registration source is still under review.</p>")
        organization = {
            "@context": "https://schema.org", "@type": "Organization", "name": profile["name"],
            "url": canonical,
        }
        if not local:
            organization["areaServed"] = {"@type": "City", "name": profile["city"]}
        if profile["registration_id"]:
            organization["identifier"] = {"@type": "PropertyValue", "propertyID": "Florida registration", "value": profile["registration_id"]}
        if profile["registry_url"]:
            organization["sameAs"] = [profile["registry_url"]]
        breadcrumb = {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "Business Index", "item": canonical_index},
            {"@type": "ListItem", "position": 2, "name": profile["name"], "item": canonical},
        ]}
        actions = ""
        if is_place:
            facts.append(f"<div><dt>Industry</dt><dd>{industry}</dd></div>")
            source = (f'<p><a href="{escape(profile["place_source_url"], quote=True)}">Open publisher dataset</a>'
                      f' · Place ID <code>{profile["place_id"]}</code></p>{attribution}')
            website = ("Website reported by Overture. Monitoring has not been approved for this place."
                       if profile["website_reported"] else "The publisher supplied no usable website link for this place.")
            owner_form = (f'''<h2>Business owner</h2><form method="post" action="{BASE_PATH}/claim"><input type="hidden" name="slug" value="{profile['slug']}">
<label>Business email <input name="email" type="email" required maxlength="254" autocomplete="email"></label>
<p>Submit an ownership review request in this local demonstration.</p><button type="submit">Request review</button></form>''' if include_forms else "")
            actions = f'<h2>Website intelligence</h2><p>{website}</p>{owner_form}'
            organization = {"@context":"https://schema.org", "@type":"Place", "name":profile["name"]}
        body = f'''<article class="profile"><p class="eyebrow">Business profile</p><h1>{name}</h1>
{staging_notice}<dl class="facts">{"".join(facts)}</dl><h2>Source record</h2>{source}
{actions}<p><a href="{directory_href}">Back to directory</a></p></article>'''
        (profile_dir / f"{profile['slug']}.html").write_text(document(
            f"{profile['name']} | Watchtower Business Index",
            (f"{profile['name']} in {profile['city']}, {profile['region']}. Publisher-reported business location."
             if is_place else f"Registration reference for {profile['name']} in {profile['city']}, {profile['region']}."),
            canonical, body, [organization, breadcrumb], robots), encoding="utf-8")

    cities = "".join(f'<option value="{escape(city, quote=True)}">{escape(city)}</option>'
                     for city in sorted({row["city"] for row in profiles}))
    script = r'''<script>(() => {
const q = document.querySelector("#query"), city = document.querySelector("#city");
const industry = document.querySelector("#industry"), rows = [...document.querySelectorAll("[data-profile]")];
const count = document.querySelector("#count"), params = new URLSearchParams(location.search);
const signal = document.querySelector("#website-review"), more = document.querySelector("#more");
let visibleLimit = more ? 48 : Infinity;
function filter() {
    const terms = q.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    let matches = 0;
    for (const row of rows) {
        const matching = (!city.value || row.dataset.city === city.value) &&
            (!industry?.value || row.dataset.industry === industry.value) &&
            (!signal?.checked || row.hasAttribute("data-website-review")) &&
            terms.every(term => row.dataset.search.includes(term));
        if (matching) matches++;
        row.hidden = !matching || matches > visibleLimit;
    }
    count.textContent = `${matches} profiles`;
    if (more) more.hidden = matches <= visibleLimit;
}
function reset() { if (more) visibleLimit = 48; filter(); }
q.value = params.get("q") || "";
if ([...city.options].some(option => option.value === params.get("city"))) city.value = params.get("city");
if (industry && [...industry.options].some(option => option.value === params.get("industry"))) industry.value = params.get("industry");
if (signal) signal.checked = params.get("signal") === "website-review";
q.addEventListener("input", reset);
city.addEventListener("change", reset);
industry?.addEventListener("change", reset);
signal?.addEventListener("change", reset);
more?.addEventListener("click", () => { visibleLimit += 48; filter(); });
filter();
})();</script>'''
    website = {"@context": "https://schema.org", "@type": "WebSite", "name": "Watchtower Business Index",
               "url": canonical_index,
               "potentialAction": {"@type": "SearchAction", "target": canonical_index + "?q={search_term_string}",
                                   "query-input": "required name=search_term_string"}}
    item_list = {"@context": "https://schema.org", "@type": "ItemList", "numberOfItems": len(profiles),
                 "itemListElement": [{"@type": "ListItem", "position": index + 1,
                                      "url": f"{canonical_index}/profiles/{row['slug']}", "name": row["name"]}
                                     for index, row in enumerate(sorted(profiles, key=lambda item: item["name"].casefold()))]}
    industries = sorted({item["industry"] for item in profiles if item["industry"]})
    industry_control = ""
    extra = ""
    more_button = ""
    if local:
        options = "".join(f'<option value="{escape(item)}">{escape(item)}</option>' for item in industries)
        if industries:
            industry_control = f'<label>Industry <select id="industry"><option value="">All industries</option>{options}</select></label>'
        city_links = " · ".join(f'<a href="?{urlencode({"city": value})}">{escape(value)}</a>'
                                for value in sorted({row["city"] for row in profiles}))
        extra = f'<p><strong>Browse cities</strong> {city_links}</p>{attribution}'
        if has_places:
            extra += ('<details><summary>Commercial research</summary><label><span><input type="checkbox" '
                 'id="website-review" style="width:auto;min-height:0"> Website follow-up candidates</span></label>'
                 '<p>These records have no usable website link in Overture. Check the business before treating this as an opportunity.</p></details>'
                 '<details id="offers"><summary>Free search and $9 website snapshot</summary>'
                 '<h2>Free business search</h2><p>Browse all available listings and their source records.</p>'
                 '<h2>Website snapshot · $9</h2><p>One website review for a selected business. Offer preview. Checkout is unavailable.</p></details>')
        more_button = '<button id="more" type="button" hidden>Show more profiles</button>'
    lede = ("Search available business profiles by name, location, industry or registration ID."
            if local else "Search business names, Florida registration references, industries and cities. "
            "Source records stay separate from Watchtower's monitoring observations.")
    heading = "Find a business record." if local else "Find a Marion County business record."
    directory_title = "Watchtower Business Index" if local else "Marion County Business Index | Watchtower"
    index_body = f'''<section class="hero"><p class="eyebrow">Watchtower Business Index</p>
<h1>{heading}</h1><p class="lede">{lede}</p>{staging_notice}</section>
<section aria-labelledby="directory-title"><h2 id="directory-title">Business directory</h2><div class="controls">
<label>Business or registration <input id="query" type="search" autocomplete="off"></label>
<label>City <select id="city"><option value="">All cities</option>{cities}</select></label>{industry_control}</div>{extra}
<p id="count" role="status" aria-live="polite">{len(profiles)} profiles</p><ul class="profiles">{"".join(cards)}</ul>{more_button}</section>{script}'''
    (site / "index.html").write_text(document(
        directory_title, lede,
        canonical_index, index_body, [website, item_list], robots), encoding="utf-8")

    landing = f'''<p class="eyebrow">Watchtower</p><h1>Business Index release candidate</h1>{staging_notice}
<p><a class="cta" href="{directory_href}">Open the Business Index</a></p>'''
    (destination / "index.html").write_text(document(
        "Watchtower Business Index release candidate", "Protected Business Index staging release candidate.",
        canonical_index, landing, website, "noindex,nofollow"), encoding="utf-8")
    urls = [canonical_index] + [f"{canonical_index}/profiles/{row['slug']}" for row in profiles]
    sitemap = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">" + "".join(
        f"<url><loc>{escape(url)}</loc></url>" for url in urls) + "</urlset>\n"
    (destination / "sitemap.xml").write_text(sitemap, encoding="utf-8")
    (destination / "robots.txt").write_text(
        ("User-agent: *\nDisallow: /\n" if mode != "public" else
         f"User-agent: *\nAllow: /\n\nSitemap: {origin}/sitemap.xml\n"), encoding="utf-8")
    config = {"version": 2, "cleanUrls": True, "trailingSlash": False}
    if mode != "public":
        config["headers"] = [{"source": "/(.*)", "headers": [{"key": "X-Robots-Tag", "value": "noindex, nofollow"}]}]
    (destination / "vercel.json").write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    return {"profiles": len(profiles), "excluded_unverified": excluded_unverified,
            "mode": mode, "path": str(site)}


def main():
    parser = ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--mode", choices=("staging", "public", "local", "launch"), default="staging")
    parser.add_argument("--origin", default=DEFAULT_ORIGIN)
    parser.add_argument("--license-dir", type=Path, help="Archived publisher licenses and notice for launch builds")
    args = parser.parse_args()
    payload = json.loads(args.source.read_text(encoding="utf-8"))
    if args.mode == "launch":
        from render_catalog import render_catalog

        if not args.license_dir:
            parser.error("--mode launch requires --license-dir")
        result = render_catalog(payload, args.destination, args.origin, args.license_dir)
    else:
        result = render(payload, args.destination, mode=args.mode, origin=args.origin)
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    main()
