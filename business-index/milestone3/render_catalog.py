"""Render the isolated public catalog from the approved-field Places projection."""
from collections import Counter, defaultdict
from datetime import datetime
from html import escape
import json
from pathlib import Path
import re
from urllib.parse import urlencode, urlsplit

from render_public_site import BASE_PATH, STYLE, apply_local_evidence, document, project_profile, valid_origin

ATTRIBUTION = "https://docs.overturemaps.org/attribution/"
COUNTY_SOURCE = "https://www.census.gov/geographies/mapping-files/2025/geo/carto-boundary-file.html"
MAPS_SEARCH = "https://www.google.com/maps/search/"
DBPR_FOOD = "https://www2.myfloridalicense.com/hotels-restaurants/public-records/#licenses"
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
    return f'<a href="{BASE_PATH}{escape(route or "/")}">{escape(label)}</a>'


def maps_link(query, label):
    url = f'{MAPS_SEARCH}?{urlencode({"api": 1, "query": query})}'
    return f'<a class="map-link" href="{escape(url, quote=True)}" rel="noopener noreferrer">{escape(label)}</a>'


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
    record = {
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
    if facility := raw.get("dbpr_facility"):
        if not raw["address"] or not re.fullmatch(r"SEA\d{7}", facility["license_id"]):
            raise ValueError("Invalid fixed public food service license")
        checked = datetime.fromisoformat(facility["observed_at"])
        if not checked.tzinfo:
            raise ValueError("Facility evidence requires an observation timestamp")
        record["sources"].append({"publisher": "Florida DBPR", "url": DBPR_FOOD,
                                  "license_id": facility["license_id"], "observed_at": checked.isoformat(),
                                  "fields": ["address"]})
    return record


def links(routes):
    return '<ul class="directory-links">' + ''.join(
        f'<li><a href="{BASE_PATH}{escape(route)}">{escape(label)}'
        f'<span>{count:,}</span></a></li>' for route, label, count in routes) + '</ul>'


def cards(rows):
    return '<ul class="profiles">' + ''.join(
        f'<li><article class="card"><p class="eyebrow">{escape(row["industry"])}</p>'
        f'<h2>{hyperlink(profile_path(row), row["name"])}</h2><p class="meta">'
        f'{escape(row["city"])}, {escape(row["state_code"])} {escape(row["postal_code"])}</p>'
        + (f'<p class="meta">{escape(row["address"])}</p>' if row["address"] else '')
        + '</article></li>' for row in rows) + '</ul>'


def profile_detail(row, *, include_forms=False):
    crumbs = [("", "Directory"), (state_path(row), row["region"]), (county_path(row), row["county"]),
              (city_path(row), row["city"])]
    trail = ' / '.join(hyperlink(route, label) for route, label in crumbs)
    summary = f'{row["name"]} is listed by Overture Maps in {row["city"]}, {row["region"]}, under {row["industry"]}.'
    postal = ' '.join(x for x in [row["state_code"], row["postal_code"]] if x)
    address = ', '.join(filter(None, (row["address"], row["city"], postal)))
    facility = next((source for source in row["sources"] if source["publisher"] == "Florida DBPR"), None)
    address_label = 'DBPR-confirmed facility address' if facility else 'Published address' if row["address"] else 'Listed locality'
    address_evidence = (f'<p>Florida DBPR corroborates the fixed public facility address under '
                        f'license {escape(facility["license_id"])}. '
                        f'<a href="{DBPR_FOOD}">Florida DBPR food service licensing records</a>.</p>' if facility else '')
    website = (f'<a class="cta" data-business-website href="{escape(row["website"], quote=True)}" '
               f'rel="noopener noreferrer">Visit business website</a>' if row["website"] else '')
    phone = f'<a class="cta" href="tel:{row["phone"]}">Call {row["phone"]}</a>' if row["phone"] else ''
    location = maps_link(f'{row["name"]}, {address}', 'Open in Google Maps')
    source = row["sources"][0]
    body = f'''<nav class="breadcrumb" aria-label="Breadcrumb">{trail}</nav>
<article class="profile"><p class="eyebrow">{escape(row['industry'])} · {escape(row["city"])}, {escape(row["state_code"])}</p><h1>{escape(row['name'])}</h1>
<dl class="facts"><div><dt>{address_label}</dt><dd>{escape(address)}</dd></div>
<div><dt>County</dt><dd>{hyperlink(county_path(row), row['county'])}</dd></div>
<div><dt>Category</dt><dd>{hyperlink(industry_path(row), row['industry'])}</dd></div></dl>
<div class="profile-actions">{website}{phone}{location}</div><h2>Source and verification</h2>
{address_evidence}<p>Overture Maps supplied the name, category, locality and available contact details. The listed county comes from the 2025 Census boundaries.</p>
<p>Source release <time>{escape(source['release'].split('.')[0])}</time>. Retrieved <time datetime="{escape(row['last_observed_at'])}">{escape(row['last_observed_at'][:10])}</time>. Independent verification of other details is pending.</p>
<p><a href="{escape(source['url'])}">Overture source record collection</a> · <a href="{COUNTY_SOURCE}">County boundaries</a> ·
<a href="/api/v1/businesses/{row['id']}">View record data</a></p>'''
    if include_forms:
        for request, label in (("claim", "Claim this listing"), ("correct", "Suggest a correction")):
            evidence = '<label>What should change? <textarea name="details" required maxlength="1000" rows="3"></textarea></label>' if request == 'correct' else ''
            body += f'''<details><summary>{label}</summary><form method="post" action="{BASE_PATH}/intake">
    <input type="hidden" name="slug" value="{row['slug']}"><input type="hidden" name="request" value="{request}">
    <label>Business email <input name="email" type="email" required maxlength="254" autocomplete="email"></label>{evidence}
    <button class="cta" type="submit">Send for review</button></form></details>'''
    body += '</article>'
    data = {"@context": "https://schema.org", "@type": "Place", "@id": row["canonical_url"], "name": row["name"],
            "url": row["canonical_url"], "address": {"@type": "PostalAddress",
                                                      "addressLocality": row["city"], "addressRegion": row["state_code"],
                                                      "postalCode": row["postal_code"], "addressCountry": "US"}}
    if row["address"]:
        data["address"]["streetAddress"] = row["address"]
    if row["website"]:
        data["sameAs"] = [row["website"]]
    if row["phone"]:
        data["telephone"] = row["phone"]
    root = row["canonical_url"].split(BASE_PATH + "/", 1)[0] + BASE_PATH
    path = crumbs + [(profile_path(row), row["name"])]
    breadcrumb = {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": i, "name": label, "item": root + (route or "/")}
        for i, (route, label) in enumerate(path, 1)]}
    return body, [data, breadcrumb], summary


def write_sitemaps(site, origin, routes):
    root = origin + BASE_PATH
    namespace = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'
    (site / "sitemaps").mkdir(exist_ok=True)
    parts = []
    for index, offset in enumerate(range(0, len(routes), 10000), 1):
        filename = f"directory-{index}.xml"
        xml = ''.join(f"<url><loc>{escape(root + (path or '/'))}</loc></url>" for path in routes[offset:offset + 10000])
        (site / "sitemaps" / filename).write_text(f"<urlset {namespace}>{xml}</urlset>", encoding="utf8")
        parts.append(f"<sitemap><loc>{root}/sitemaps/{filename}</loc></sitemap>")
    (site / "sitemap.xml").write_text(f"<sitemapindex {namespace}>{''.join(parts)}</sitemapindex>", encoding="utf8")


def registration_detail(r, origin):
    number, name, region = r["number"], r["name"], r["region"]
    if not re.fullmatch(r'us-(ny|co|ct|tx|or)-[a-z0-9-]+', r["slug"]) or not re.fullmatch(
            r'https://data\.(ny|colorado|ct|texas|oregon)\.gov/d/[a-z0-9-]+', r["source"]):
        raise ValueError("Unexpected state registration")
    summary = f'{name} · {region} registration {number}. Registry status: {r["status"]}.'
    fields = [('Jurisdiction', region), ('Registration ID', number), ('Registry status', r['status']),
              ('Type', r['entity_type']), ('Industry', r['industry']), ('Source checked', r['checked'])]
    facts = ''.join(f'<div><dt>{k}</dt><dd>{escape(v)}</dd></div>' for k,v in fields if v)
    events = [(r['filed'], 'Registration filed'),
              (r['checked'], 'Status recorded · '+r['status'])]
    history = ''.join(f'<li><time>{escape(day)}</time> {escape(event)}</li>' for day,event in events if day)
    body = f'''<nav class="breadcrumb">{hyperlink("", "Directory")} / {hyperlink(state_path(r), region)}</nav>
<article class="profile"><p class="eyebrow">State registration · {escape(region)}</p><h1>{escape(name)}</h1>
<div class="dossier"><section><h2>Registration details</h2><dl class="facts">{facts}</dl></section><section><h2>Record history</h2><ol class="history">{history}</ol></section></div>
<h2>Source and verification</h2><p><a href="{escape(r['source'])}">{escape(region)} official dataset</a> · Search for {escape(number)}.</p>
<p>Registry status applies to the filing. Operating location, trading activity and ownership have not been independently verified.</p>
<p>{hyperlink("", "Search another business")}</p></article>'''
    return body, {"@context":"https://schema.org","@type":"Organization","name":name,
                  "identifier":{"@type":"PropertyValue","propertyID":region+" registration","value":number},
                  "url":origin+BASE_PATH+profile_path(r)}, summary


def render_catalog(payload, destination, origin, license_dir, *, refresh_review=False, include_forms=False):
    origin = valid_origin(origin)
    notices = {name: (license_dir / name).read_bytes() for name, _ in NOTICE_FILES}
    if any(marker.encode() not in notices[name] or len(notices[name]) > 20000 for name, marker in NOTICE_FILES):
        raise ValueError('Publisher license or notice is missing or invalid')
    rows = sorted((public_record(row, origin) for row in payload["profiles"]), key=lambda row: (row["name"].casefold(), row["slug"]))
    if not rows or len({row["id"] for row in rows}) != len(rows):
        raise ValueError("A nonempty catalog with unique source IDs is required")
    if destination.exists() and any(destination.iterdir()):
        if not (refresh_review and destination == Path("national-b04/site") and
                Path.cwd().name == "BUSINESS_INDEX_ACQUISITION" and
                (destination/"business-index/assets/search-ny.json").is_file()):
            raise ValueError("Render into an empty directory")
    site = destination / BASE_PATH.strip("/")
    routes = []

    def page(route, title, body, description, structured=None):
        canonical = origin + BASE_PATH + (route or "/")
        file = site / (route.lstrip("/") + ".html" if route else "index.html")
        file.parent.mkdir(parents=True, exist_ok=True)
        content = document(title, description, canonical, body, structured or {
            "@context": "https://schema.org", "@type": "CollectionPage", "name": title, "url": canonical,
        }, "index,follow", catalog=True)
        if not file.exists() or file.read_text(encoding="utf8") != content:
            file.write_text(content, encoding="utf8")
        routes.append(route)

    groups, labels = defaultdict(list), {}
    labels_in_city = Counter((row['name'].casefold(), city_path(row)) for row in rows)
    for row in rows:
        for route, label in ((state_path(row), row["region"]), (county_path(row), row["county"]),
                             (city_path(row), row["city"]), (industry_path(row), row["industry"])):
            groups[route].append(row)
            labels[route] = label
        body, structured, description = profile_detail(row, include_forms=include_forms)
        review = payload.get('review_history', {}).get(row['id'])
        if review and urlsplit(review['url']).scheme == 'https':
            note = {'Conflict':'Published contact or address details differ across sources.',
                    'Redevelopment':'The housing authority reports that demolition began in 2025. This is a historical listing.',
                    'Operator listing':'The operator lists this location on its website.',
                    'Site match':'The business website matches the listing name and contact or address information.'}[review['status']]
            observations = f'<section><h2>Commercial observations</h2><p><time>{escape(review["checked"])}</time> · {escape(note)} <a href="{escape(review["url"])}">Source</a></p>'
            if review["url"] == "https://bos.com/tampa/":
                observations += '<p>BOS identifies this showroom as part of its Tampa operation and describes furniture resale and recycling through AOI. <a href="https://bos.com/360/services/decommissioning/">Service evidence</a></p>'
            body = body.replace('<h2>Source and verification</h2>', observations + '</section><h2>Source and verification</h2>', 1)
        qualifier = f' · {row["address"]}' if labels_in_city[row['name'].casefold(), city_path(row)] > 1 else ''
        title = f'{row["name"]} in {row["city"]}, {row["state_code"]}{qualifier} | Watchtower'
        if qualifier:
            description += f' Published address: {row["address"]}.'
        page(profile_path(row), title, body, description, structured)

    def children(prefix):
        return sorted(((route, labels[route], len(items)) for route, items in groups.items()
                       if route.rpartition("/")[0] == prefix), key=lambda item: item[1].casefold())

    national = payload.get('registry_records', [])
    used = set(routes)
    for r in national:
        route = profile_path(r)
        if route in used:
            raise ValueError('Duplicate registration route')
        used.add(route)
        body, structured, description = registration_detail(r, origin)
        page(route, f'{r["name"]} · {r["state_code"]} {r["number"]} | Watchtower', body, description, structured)
        labels[state_path(r)] = r['region']
        groups[state_path(r)].append(dict(r, city=r['region'],postal_code='',address=r['status'],
            industry=r['industry'] or 'State registration', registration=True))
    states = children('/locations')
    industries = children('/industries')
    registrations = defaultdict(list)
    for raw in payload.get("registrations", ()):
        entity = project_profile(raw)
        apply_local_evidence(entity, raw)
        state_route = "/locations/fl"
        if state_route not in groups or raw["registry_status"] != "ACTIVE":
            raise ValueError("Registration requires an active state in the directory")
        route = profile_path(entity)
        if route in routes:
            raise ValueError("Duplicate public registration route")
        name, city, number = entity["name"], entity["city"], entity["registration_id"]
        filing = datetime.strptime(raw["filed_on"], "%Y-%m-%d").date().isoformat()
        checked = datetime.fromisoformat(raw["last_observed_at"]).date().isoformat()
        source = entity["registry_url"]
        alias = raw.get("aliases", [])
        summary = f"{name} is registered in Florida, with a filing locality of {city}."
        body = f"""<nav class="breadcrumb" aria-label="Breadcrumb">{hyperlink("", "Directory")}</nav>
<article class="profile"><p class="eyebrow">State registration</p><h1>{escape(name)}</h1>
<p class="lede">{escape(summary)} Operating location and public contact information are unverified.</p>
<dl class="facts"><div><dt>Registry status</dt><dd>Active</dd></div>
<div><dt>Florida filing number</dt><dd>{escape(number)}</dd></div>
<div><dt>Filed</dt><dd><time>{filing}</time></dd></div></dl>
<p>Source observed <time>{checked}</time>. <a href="{escape(source, quote=True)}">View the official Sunbiz record</a>.</p></article>"""
        page(route, f"{name} | Florida registration | Watchtower", body, summary, {
            "@context": "https://schema.org", "@type": "Organization", "name": name, "identifier": number,
            "url": origin + BASE_PATH + route,
        })
        registrations[state_route].append([name, entity["slug"], city, "", "State registration", None, None,
                                           "", alias, "registration", "", ""])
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
            if route.startswith('/locations/'):
                body += f'<p>{maps_link(heading, "Explore this area in Google Maps")}</p>'
            if listings and index == 1:
                body += links(listings)
            page(path, f'{heading}{suffix} | Business Index', body + cards(items[offset:offset + PER_PAGE]) + nav, description)

    for route, title, options in (("/locations", "Browse by location", states), ("/industries", "Browse by industry", industries)):
        page(route, title + " | Business Index", f'<h1>{title}</h1>{links(options)}',
             f'{title} in the Watchtower directory. Browse published listings with their sources.')
    state_options = ''.join(f'<option value="{url.rsplit("/", 1)[-1]}">{escape(label)}</option>' for url, label, _ in states)
    popular = sorted((item for r in groups if r.count('/') == 3 and r.startswith('/locations/') for item in children(r)),
                     key=lambda item: -item[2])[:6]
    total = len(rows) + len(national) + sum(map(len, registrations.values()))
    categories = sorted({r["industry"] for r in rows + national if r["industry"]}, key=str.casefold)
    choices = ''.join(f'<option value="{escape(value)}"></option>' for value in categories)
    recent = sorted((r for r in national if r['filed']), key=lambda r:r['filed'], reverse=True)[:7]
    recent_links = ''.join(f'<li><a href="{BASE_PATH}{profile_path(r)}"><span>{escape(r["name"])}</span>'
                           f'<small>{r["state_code"]}</small><time datetime="{r["filed"]}">{datetime.fromisoformat(r["filed"]).strftime("%b %d, %Y")}</time></a></li>'
                           for r in recent)
    activity = f'<section class="latest"><h2>Recent filings</h2><ul>{recent_links}</ul></section>' if recent else ''
    search = f'''<section class="hero">
<div class="headline"><h1>Business search</h1><p class="coverage"><b>{total:,}</b> records <span>·</span> <b>{len(states)}</b> states</p></div>
<form id="directory-search" class="search-form" action="{BASE_PATH}/">
<label class="query-field"><svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
<input type="search" name="q" aria-label="Business name, registration number, city or ZIP code" maxlength="100" placeholder="Name, registration number, city or ZIP" autocomplete="off"><kbd>/</kbd></label>
<label class="filter">Jurisdiction<select name="state"><option value="">All states</option>{state_options}</select></label>
<label class="filter">Industry<input type="search" list="industry-list" name="industry" maxlength="140" placeholder="Any"></label>
<datalist id="industry-list">{choices}</datalist>
<button class="cta" type="submit">Search <span aria-hidden="true">→</span></button></form>
<div class="examples">Try {hyperlink("/?q=Ocala+Pharmacy","Ocala Pharmacy")} {hyperlink("/?q=Tampa","Tampa")} {hyperlink("/?q=8153384","8153384") if national else ""}</div>
</section><section id="search-results" hidden aria-label="Search results">
<div class="result-title"><h2>Search results</h2><p id="search-status" role="status"></p><button class="link-button" id="reset-search">Clear search</button></div>
<details class="map-panel" id="result-map" hidden><summary>Explore results by location</summary>
<p id="map-caption"></p><div id="map-points" class="map-points" role="group" aria-label="Business location markers"></div>
<p id="map-selection" class="map-selection" aria-live="polite"></p></details>
<ul id="matched-businesses" class="profiles"></ul><button class="cta" id="more-matches" type="button" hidden>More results</button></section>'''
    browse = f'''<div class="browse"><section><div class="switches" role="group" aria-label="Browse by">
<button aria-pressed="true" data-panel="states">States</button><button aria-pressed="false" data-panel="cities">Cities</button><button aria-pressed="false" data-panel="sectors">Industries</button></div>
<div id="states">{links(states)}</div>
<div id="cities" hidden>{links(popular)}{hyperlink("/locations","All locations →")}</div>
<div id="sectors" hidden>{links(sorted(industries,key=lambda item:-item[2])[:12])}{hyperlink("/industries","All industries →")}</div>
</section>{activity}</div><p class="scope">Coverage is partial. State records describe legal filings. Place listings describe business locations.</p>'''
    page("", "Business search | Watchtower Business Index", search+browse,
         f'Search {total:,} U.S. business records by name, jurisdiction or industry with dated source references.')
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
    assets.mkdir(exist_ok=refresh_review)
    (site / 'licenses').mkdir(exist_ok=refresh_review)
    for name, license_text in notices.items():
        (site / 'licenses' / name).write_bytes(license_text)
    here = Path(__file__).parent
    aliases = {raw["slug"]: raw.get("aliases", []) for raw in payload["profiles"]}
    (assets / 'sentinel-logo.png').write_bytes((here / 'sentinel-logo.png').read_bytes())
    (assets / 'directory.css').write_text((here / 'catalog.css').read_text(encoding='utf8'), encoding='utf8')
    script = (here / 'catalog.js').read_text(encoding='utf8')
    if national:
        fuse = Path.home() / 'node_modules/fuse.js'
        if json.loads((fuse / 'package.json').read_bytes())['version'] != '7.1.0':
            raise ValueError("Expected the installed Fuse.js 7.1.0 browser build")
        script = (fuse / 'dist/fuse.basic.min.js').read_text(encoding='utf8') + ';\n' + script
        (site/'licenses/fuse.txt').write_bytes((fuse/'LICENSE').read_bytes())
    (assets / 'directory.js').write_text(script, encoding='utf8')
    for route, _, _ in states:
        data = [[r['name'], r['slug'], r['city'], r['county'], r['industry'], r['latitude'], r['longitude'],
                 r['address'], aliases[r['slug']], "place",
                 "dbpr" if len(r['sources']) > 2 else "", r["postal_code"]] for r in groups[route] if not r.get('registration')]
        data.extend([r['name'], r['slug'], '', '', r['industry'], None, None, '', [r['number'], *r['aliases']],
                     'registration', '', '', r['status'], r['number']] for r in groups[route] if r.get('registration'))
        data.extend(registrations[route])
        (assets / f'search-{route.rsplit("/", 1)[-1]}.json').write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    from publish_interfaces import write_interfaces

    write_interfaces(site, origin, page)
    write_sitemaps(site, origin, routes)
    robot_lines = ['User-agent: *', 'Allow: /']
    for agent in TRAINING:
        robot_lines += ['', f'User-agent: {agent}', *(f'Disallow: {route}' for route in TRAINING_PATHS)]
    (destination / 'robots.txt').write_text('\n'.join(robot_lines + ['', f'Sitemap: {origin}{BASE_PATH}/sitemap.xml', '']), encoding='utf8')
    return {'profiles': total, 'indexable_pages': len(routes),
            'states': len(states), 'candidate': str(site)}
