"""Render the isolated public catalog from the approved-field Places projection."""
from collections import Counter, defaultdict
from datetime import datetime
from html import escape
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

from render_public_site import BASE_PATH, STYLE, document, project_profile, valid_origin

ATTRIBUTION = "https://docs.overturemaps.org/attribution/"
COUNTY_SOURCE = "https://www.census.gov/geographies/mapping-files/2025/geo/carto-boundary-file.html"
LICENSES = {"Apache-2.0", "CC0-1.0", "CDLA-Permissive-2.0"}
PER_PAGE = 96
TRAINING = ("GPTBot", "ClaudeBot", "Google-Extended", "CCBot")
TRAINING_PATHS = (BASE_PATH, "/api/v1/businesses", "/api/v1/locations", "/api/v1/industries",
                  "/api/v1/commercial-activity", "/api/v1/coverage", "/api/bi")
NOTICE_FILES = (
    ('cdla-permissive-2.0.txt', 'Community Data License Agreement'),
    ('apache-2.0.txt', 'Apache License'),
    ('cc0-1.0.txt', 'CC0 1.0 Universal'),
    ('foursquare-notice.txt', 'Foursquare Labs, Inc.'),
)


def slug(value):
    return re.sub(r"[^a-z0-9]+", "-", value.casefold()).strip("-")


def state_path(row):
    return f"/locations/{row['state_code'].lower()}"


def county_path(row):
    return f"{state_path(row)}/{row['county_geoid']}"


def city_path(row):
    return f"{county_path(row)}/{slug(row['city'])}"


def industry_path(row):
    return f"/industries/{slug(row['industry'])}"


def profile_path(row):
    return "/profiles/" + row["slug"]


def hyperlink(route, label):
    return f'<a href="{BASE_PATH}{escape(route)}">{escape(label)}</a>'


def public_record(raw, origin):
    profile = project_profile(raw)
    release = raw["source_release"]
    place = raw["place_id"]
    county = raw["county_geoid"]
    observed = datetime.fromisoformat(raw["last_observed_at"])
    website = raw.get("website")
    if website:
        url = urlsplit(website)
        if url.scheme not in {"https", "http"} or not url.hostname or url.username or url.password:
            raise ValueError("Invalid visitor website URL")
    phone = raw.get("phone")
    if (profile["publication_state"] != "candidate" or profile["verification_state"] != "publisher_listed"
            or not re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", place)
            or profile["slug"] != "place-" + place or not re.fullmatch(r"[A-Z]{2}", raw["state_code"])
            or not re.fullmatch(r"\d{5}", county) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}\.\d+", release)
            or raw["place_source_url"] != f"https://stac.overturemaps.org/{release}/places/place/collection.json"
            or not raw["licenses"] or set(raw["licenses"]) - LICENSES or not observed.tzinfo
            or not profile["industry"] or not slug(profile["industry"]) or not slug(profile["city"])
            or (phone and not re.fullmatch(r"\+1\d{10}", phone)) or not (website or phone)):
        raise ValueError("The launch cohort contains an ineligible record")
    return {
        "id": place, "slug": profile["slug"], "name": profile["name"], "industry": profile["industry"],
        "city": profile["city"], "region": profile["region"], "county": raw["county"], "county_geoid": county,
        "state_code": raw["state_code"], "address": raw["address"], "postal_code": raw["postal_code"],
        "website": website, "phone": phone, "latitude": raw["latitude"], "longitude": raw["longitude"],
        "verification_status": "publisher_listed", "last_observed_at": observed.isoformat(), "verified_at": None,
        "canonical_url": origin + BASE_PATH + profile_path(profile),
        "sources": [
            {"publisher": "Overture Maps Foundation", "url": raw["place_source_url"], "release": release,
             "license_ids": raw["licenses"], "fields": ["name", "industry", "address", "city", "state_code", "postal_code",
                                                         "website", "phone", "latitude", "longitude"]},
            {"publisher": "U.S. Census Bureau", "url": COUNTY_SOURCE, "release": "2025",
             "fields": ["county", "county_geoid"]},
        ],
    }


def links(routes):
    return '<ul class="directory-links">' + ''.join(
        f'<li><a href="{BASE_PATH}{escape(route)}">{escape(label)}'
        f'<span>{count:,}</span></a></li>' for route, label, count in routes) + '</ul>'


def cards(rows):
    return '<ul class="profiles">' + ''.join(
        f'<li><article class="card"><p class="eyebrow">{escape(row["industry"])}</p>'
        f'<h2>{hyperlink(profile_path(row), row["name"])}</h2><p class="meta">'
        f'{escape(row["city"])}, {escape(row["state_code"])}</p></article></li>' for row in rows) + '</ul>'


def profile_detail(row):
    crumbs = [("", "Directory"), (state_path(row), row["region"]), (county_path(row), row["county"]),
              (city_path(row), row["city"])]
    trail = ' / '.join(hyperlink(route, label) for route, label in crumbs)
    summary = f'{row["name"]} is listed by Overture Maps in {row["city"]}, {row["region"]}, under {row["industry"]}.'
    postal = ' '.join(x for x in [row["state_code"], row["postal_code"]] if x)
    address = f'{row["address"]}, {row["city"]}, {postal}'
    website = (f'<a class="cta" data-business-website href="{escape(row["website"], quote=True)}" '
               f'rel="noopener noreferrer">Visit business website</a>' if row["website"] else '')
    phone = f'<a class="cta" href="tel:{row["phone"]}">Call {row["phone"]}</a>' if row["phone"] else ''
    source = row["sources"][0]
    body = f'''<nav class="breadcrumb" aria-label="Breadcrumb">{trail}</nav>
<article class="profile"><p class="eyebrow">{escape(row['industry'])} · Publisher-listed</p><h1>{escape(row['name'])}</h1>
<p class="lede">{escape(summary)}</p><dl class="facts"><div><dt>Published address</dt><dd>{escape(address)}</dd></div>
<div><dt>County</dt><dd>{hyperlink(county_path(row), row['county'])}</dd></div>
<div><dt>Category</dt><dd>{hyperlink(industry_path(row), row['industry'])}</dd></div></dl>
<div class="profile-actions">{website}{phone}</div><h2>Source and verification</h2>
<p>Overture Maps supplied the name, category, address and available contact details. The listed county comes from the 2025 Census boundaries.</p>
<p>Source release <time>{escape(source['release'].split('.')[0])}</time>. Retrieved <time datetime="{escape(row['last_observed_at'])}">{escape(row['last_observed_at'][:10])}</time>. Independent verification is pending.</p>
<p><a href="{escape(source['url'])}">Overture source record collection</a> · <a href="{COUNTY_SOURCE}">County boundaries</a> ·
<a href="/api/v1/businesses/{row['id']}">Machine-readable record</a></p>'''
    for request, label in (("claim", "Claim this listing"), ("correct", "Suggest a correction")):
        evidence = '<label>What should change? <textarea name="details" required maxlength="1000" rows="3"></textarea></label>' if request == 'correct' else ''
        body += f'''<details><summary>{label}</summary><form method="post" action="{BASE_PATH}/intake">
<input type="hidden" name="slug" value="{row['slug']}"><input type="hidden" name="request" value="{request}">
<label>Business email <input name="email" type="email" required maxlength="254" autocomplete="email"></label>{evidence}
<button class="cta" type="submit">Send for review</button></form></details>'''
    body += '</article>'
    data = {"@context": "https://schema.org", "@type": "Place", "@id": row["canonical_url"], "name": row["name"],
            "url": row["canonical_url"], "address": {"@type": "PostalAddress", "streetAddress": row["address"],
                                                      "addressLocality": row["city"], "addressRegion": row["state_code"],
                                                      "postalCode": row["postal_code"], "addressCountry": "US"}}
    if row["website"]:
        data["sameAs"] = [row["website"]]
    if row["phone"]:
        data["telephone"] = row["phone"]
    root = row["canonical_url"].split(BASE_PATH + "/", 1)[0] + BASE_PATH
    path = crumbs + [(profile_path(row), row["name"])]
    breadcrumb = {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": i, "name": label, "item": root + route}
        for i, (route, label) in enumerate(path, 1)]}
    return body, [data, breadcrumb], summary


def write_sitemaps(site, origin, routes):
    root = origin + BASE_PATH
    namespace = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'
    (site / "sitemaps").mkdir()
    parts = []
    for index, offset in enumerate(range(0, len(routes), 10000), 1):
        filename = f"directory-{index}.xml"
        xml = ''.join(f"<url><loc>{escape(root + path)}</loc></url>" for path in routes[offset:offset + 10000])
        (site / "sitemaps" / filename).write_text(f"<urlset {namespace}>{xml}</urlset>", encoding="utf8")
        parts.append(f"<sitemap><loc>{root}/sitemaps/{filename}</loc></sitemap>")
    (site / "sitemap.xml").write_text(f"<sitemapindex {namespace}>{''.join(parts)}</sitemapindex>", encoding="utf8")


def render_catalog(payload, destination, origin, license_dir):
    origin = valid_origin(origin)
    notices = {name: (license_dir / name).read_bytes() for name, _ in NOTICE_FILES}
    if any(marker.encode() not in notices[name] or len(notices[name]) > 20000 for name, marker in NOTICE_FILES):
        raise ValueError('Publisher license or notice is missing or invalid')
    rows = sorted((public_record(row, origin) for row in payload["profiles"]), key=lambda row: (row["name"].casefold(), row["slug"]))
    if not rows or len({row["id"] for row in rows}) != len(rows):
        raise ValueError("A nonempty catalog with unique source IDs is required")
    if destination.exists() and any(destination.iterdir()):
        raise ValueError("Render into an empty directory")
    site = destination / BASE_PATH.strip("/")
    routes = []

    def page(route, title, body, description, structured=None):
        canonical = origin + BASE_PATH + route
        file = site / (route.lstrip("/") + ".html" if route else "index.html")
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(document(title, description, canonical, body, structured or {
            "@context": "https://schema.org", "@type": "CollectionPage", "name": title, "url": canonical,
        }, "index,follow", catalog=True), encoding="utf8")
        routes.append(route)

    groups, labels = defaultdict(list), {}
    labels_in_city = Counter((row['name'].casefold(), city_path(row)) for row in rows)
    for row in rows:
        for route, label in ((state_path(row), row["region"]), (county_path(row), row["county"]),
                             (city_path(row), row["city"]), (industry_path(row), row["industry"])):
            groups[route].append(row)
            labels[route] = label
        body, structured, description = profile_detail(row)
        qualifier = f' · {row["address"]}' if labels_in_city[row['name'].casefold(), city_path(row)] > 1 else ''
        title = f'{row["name"]} in {row["city"]}, {row["state_code"]}{qualifier} | Watchtower'
        if qualifier:
            description += f' Published address: {row["address"]}.'
        page(profile_path(row), title, body, description, structured)

    def children(prefix):
        return sorted(((route, labels[route], len(items)) for route, items in groups.items()
                       if route.rpartition("/")[0] == prefix), key=lambda item: item[1].casefold())

    states = children('/locations')
    industries = children('/industries')
    for route, items in sorted(groups.items()):
        label = labels[route]
        parent = route.rpartition('/')[0]
        context = labels.get(parent)
        heading = f'{label}, {context}' if context else label
        breadcrumbs = f'<nav class="breadcrumb" aria-label="Breadcrumb">{hyperlink("", "Directory")} / {hyperlink(parent, labels.get(parent, "Locations" if parent == "/locations" else "Industries"))}</nav>'
        listings = children(route)
        for index, offset in enumerate(range(0, len(items), PER_PAGE), 1):
            path = route if index == 1 else f'{route}/page/{index}'
            description = f'Browse {len(items):,} publisher-listed businesses for {heading}. See business details, contact information and sources.'
            suffix = f' · Page {index}' if index > 1 else ''
            pagination = []
            if index > 1:
                pagination.append(hyperlink(route if index == 2 else f'{route}/page/{index - 1}', 'Previous page'))
            if offset + PER_PAGE < len(items):
                pagination.append(hyperlink(f'{route}/page/{index + 1}', 'Next page'))
            nav = f'<nav class="page-nav" aria-label="Result pages">{" ".join(pagination)}</nav>' if pagination else ''
            body = f'{breadcrumbs}<h1>{escape(heading + suffix)}</h1><p>{len(items):,} business listings</p>'
            if listings and index == 1:
                body += links(listings)
            page(path, f'{heading}{suffix} | Business Index', body + cards(items[offset:offset + PER_PAGE]) + nav, description)

    for route, title, options in (("/locations", "Browse by location", states), ("/industries", "Browse by industry", industries)):
        page(route, title + " | Business Index", f'<h1>{title}</h1>{links(options)}',
             f'{title} in the Watchtower directory. Browse published listings with their sources.')
    state_options = ''.join(f'<option value="{url.rsplit("/", 1)[-1]}">{escape(label)}</option>' for url, label, _ in states)
    popular = sorted((item for r in groups if r.count('/') == 3 and r.startswith('/locations/') for item in children(r)),
                     key=lambda item: -item[2])[:6]
    search = f'''<section class="hero"><p class="eyebrow">U.S. business directory</p><h1>Find a business.</h1>
<p class="lede">Search {len(rows):,} listings by business name, location or industry. Each profile shows where its information came from.</p>
<form id="directory-search" class="search-form" action="{BASE_PATH}"><label>Business, industry or location <input type="search" name="q" maxlength="100" placeholder="e.g. bakery in Tampa"></label>
<label>State <select name="state"><option value="">All covered states</option>{state_options}</select></label>
<button class="cta" type="submit">Search</button></form></section><section id="search-results" hidden aria-label="Search results">
<h2>Search results</h2><p id="search-status" role="status"></p><ul id="matched-businesses" class="profiles"></ul><button class="cta" id="more-matches" type="button" hidden>More results</button></section>'''
    page("", "Find U.S. businesses | Watchtower Business Index", search + '<h2>Explore states</h2>' + links(states)
         + '<h2>Browse cities</h2>' + links(popular) + '<h2>Browse industries</h2>' + links(sorted(industries, key=lambda item: -item[2])[:12])
         + f'<p>{hyperlink("/industries", "All industries")}</p>',
         f'Free search of {len(rows):,} U.S. business listings with profiles, maps source references and public contact details.')
    page('/sources', 'Data sources and verification | Watchtower', f'''<h1>Sources and verification</h1>
<p>Business listings and contact details come from <a href="{ATTRIBUTION}">Overture Maps and its contributors</a>.
See the source, license family and collection date in each machine-readable profile.</p><p>County assignments use
<a href="{COUNTY_SOURCE}">2025 Census cartographic boundaries</a>. The directory checks record quality and duplicate locations.
Publisher-listed profiles carry the publisher's identity, location and contact information. The business can submit corrections for review.</p>
<p>Profiles identify the release and retrieval date. Contact and operating details can change between releases.</p>
<p>Overture transformed Foursquare places. Watchtower selected visitor-facing attributes and joined Census counties.</p>
<p>License texts and notices: {', '.join(hyperlink('/licenses/' + name, label) for name, label in NOTICE_FILES)}.</p>
<p>{hyperlink('/developers', 'API and MCP documentation')}</p>''',
         'How Watchtower attributes business records, verifies profile facts and handles corrections.')
    assets = site / 'assets'
    assets.mkdir()
    (site / 'licenses').mkdir()
    for name, license_text in notices.items():
        (site / 'licenses' / name).write_bytes(license_text)
    here = Path(__file__).parent
    (assets / 'directory.css').write_text(STYLE + (here / 'catalog.css').read_text(encoding='utf8'), encoding='utf8')
    (assets / 'directory.js').write_text((here / 'catalog.js').read_text(encoding='utf8'), encoding='utf8')
    for route, _, _ in states:
        data = [[r['name'], r['slug'], r['city'], r['county'], r['industry']] for r in groups[route]]
        (assets / f'search-{route.rsplit("/", 1)[-1]}.json').write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    from publish_interfaces import write_interfaces

    write_interfaces(site, origin, page)
    write_sitemaps(site, origin, routes)
    robot_lines = ['User-agent: *', 'Allow: /']
    for agent in TRAINING:
        robot_lines += ['', f'User-agent: {agent}', *(f'Disallow: {route}' for route in TRAINING_PATHS)]
    (destination / 'robots.txt').write_text('\n'.join(robot_lines + ['', f'Sitemap: {origin}{BASE_PATH}/sitemap.xml', '']), encoding='utf8')
    return {'profiles': len(rows), 'indexable_pages': len(routes), 'states': len(states), 'candidate': str(site)}
