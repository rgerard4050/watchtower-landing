"""Write the public documentation and OpenAPI contract beside the directory."""
import json

ENDPOINTS = {
    "/api/v1/businesses/search": ("Search business records", "page", ("q", "state", "county", "city", "industry", "lat", "lon", "km")),
    "/api/v1/businesses/{id}": ("Get a business by its Overture UUID", "business", ()),
    "/api/v1/businesses/{id}/history": ("Get observations previously approved for publication", "page", ()),
    "/api/v1/industries": ("Browse available industry counts", "page", ("state", "county", "city")),
    "/api/v1/locations": ("Browse covered state, county and city counts", "page", ("state", "county", "industry")),
    "/api/v1/commercial-activity": ("Get approved commercial activity where available", "page", ("state", "county", "city", "industry")),
    "/api/v1/coverage": ("Get coverage and release metadata", "coverage", ()),
}


def spec(origin):
    paths = {}
    strings = {"type": "string", "maxLength": 100}
    for route, (summary, response, filters) in ENDPOINTS.items():
        params = [{"name": key, "in": "query", "schema": {"type": "number"} if key in {"lat", "lon", "km"} else strings}
                  for key in filters]
        if "{id}" in route:
            params.append({"name": "id", "in": "path", "required": True, "schema": {"type": "string", "format": "uuid"}})
        if response == "page":
            params.extend({"name": key, "in": "query", "schema": {"type": "integer", "minimum": 1, "maximum": cap}}
                          for key, cap in (("page", 1000), ("limit", 100)))
        paths[route] = {"get": {"operationId": route.removeprefix('/api/v1/').replace('/', '_').replace('{id}', 'record').replace('-', '_'),
                               "summary": summary, "parameters": params, "responses": {
            "200": {"description": "Public response", "content": {"application/json": {"schema": {"$ref": f"#/components/schemas/{response}"}}}},
            **{code: {"description": description} for code, description in (
                ("400", "Invalid request"), ("404", "Record not in current public release"),
                ("429", "Request limit reached"), ("503", "Public release unavailable"))},
        }}}
    return {"openapi": "3.1.0", "info": {"title": "Watchtower Business Index", "version": "1.0.0"},
            "servers": [{"url": origin}], "paths": paths, "components": {"schemas": {
        "business": {"type": "object", "required": ["id", "name", "canonical_url", "verification_status", "sources", "last_observed_at"],
                     "properties": {"id": {"type": "string", "format": "uuid"},
                                    **{k: {"type": "string"} for k in ("name", "industry", "city", "state_code", "county", "county_geoid", "address", "postal_code", "verification_status")},
                                    "website": {"type": ["null", "string"], "format": "uri"}, "phone": {"type": ["null", "string"]},
                                    "last_observed_at": {"type": "string", "format": "date-time"}, "verified_at": {"type": ["null", "string"], "format": "date-time"},
                                    "canonical_url": {"type": "string", "format": "uri"}, "sources": {"type": "array", "items": {"$ref": "#/components/schemas/source"}}}},
        "source": {"type": "object", "required": ["publisher", "url", "release", "fields"],
                   "properties": {"url": {"type": "string", "format": "uri"}, "publisher": {"type": "string"}, "release": {"type": "string"},
                                  "fields": {"type": "array", "items": {"type": "string"}}, "license_ids": {"type": "array", "items": {"type": "string"}}}},
        "page": {"type": "object", "required": ["items", "page", "limit", "total"],
                 "properties": {"items": {"type": "array", "items": {"type": "object"}},
                                **{k: {"type": "integer"} for k in ("page", "limit", "total")}}},
        "coverage": {"type": "object", "properties": {"profiles": {"type": "integer"}, "states": {"type": "integer"},
                                                          "published_at": {"type": "string", "format": "date-time"},
                                                          "commercial_activity_profiles": {"type": "integer"}}},
    }}}


def write_interfaces(site, origin, page):
    (site / "openapi.json").write_text(json.dumps(spec(origin), indent=2), encoding="utf8")
    (site / "llms.txt").write_text(f'''# Watchtower Business Index

> Free U.S. business listings with public sources and retrieval dates.

- [Directory]({origin}/business-index)
- [Sources and verification]({origin}/business-index/sources)
- [Sitemap index]({origin}/business-index/sitemap.xml)
- [API and agent documentation]({origin}/business-index/developers)
- [OpenAPI]({origin}/business-index/openapi.json)
''', encoding="utf8")
    page('/developers', 'Business Index API and MCP | Watchtower', '''<h1>Business Index for developers</h1>
<p>The read-only API and MCP tools return public records with their canonical profiles and source evidence.</p>
<ul><li><a href="/business-index/openapi.json">OpenAPI specification</a></li>
<li><a href="/api/v1/coverage">Coverage and freshness</a></li><li><a href="/business-index/llms.txt">Text discovery guide</a></li></ul>
<h2>Use the API</h2><p>Start at <code>GET /api/v1/businesses/search?q=bakery&amp;state=FL</code>.
Add <code>page</code> and <code>limit</code> to browse up to 100 results at a time. Use the source UUID for profile and history requests.</p>
<h2>Connect an MCP client</h2><p>Use Streamable HTTP at <code>/business-index/mcp</code>. Public reads use the same catalog as the API.</p>
<h2>Record fields</h2><dl><dt>id</dt><dd>Publisher's Overture Place UUID.</dd><dt>canonical_url</dt><dd>Stable business profile on Watchtower.</dd>
<dt>last_observed_at</dt><dd>When Watchtower retrieved the source release. This timestamp records retrieval.</dd>
<dt>verified_at</dt><dd>Independent verification timestamp when available.</dd><dt>sources</dt><dd>Publisher, release, URL, licenses where applicable and fields supplied.</dd>
<dt>publisher_listed</dt><dd>The published information passed directory quality checks. Independent verification can still be pending.</dd></dl>
<p><a href="/business-index/licenses/foursquare-notice.txt">Foursquare published notice</a> · <a href="/business-index/licenses/apache-2.0.txt">Apache License</a> · <a href="/business-index/licenses/cdla-permissive-2.0.txt">CDLA Permissive 2.0</a></p>
<p><a href="/business-index/sources">Source attribution and freshness policy</a></p>''',
         'Public directory API reference, data fields, evidence, canonical URLs and MCP connection instructions.')
