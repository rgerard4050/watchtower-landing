"use strict";

const VERSION = "2025-11-25";
const versions = new Set([VERSION, "2025-06-18", "2025-03-26"]);
const text = { type: "string", maxLength: 100 };
const id = { type: "string", maxLength: 42 };
const paging = { page: { type: "integer", minimum: 1, maximum: 1000 }, limit: { type: "integer", minimum: 1, maximum: 100 } };
const geo = { q: text, state: text, county: text, city: text, industry: text, ...paging };
const coordinate = { type: "number" };

const definitions = {
  search_businesses: ["Search public publisher-listed businesses by name, location and industry.", "search", geo, []],
  get_business_profile: ["Read one public business by its source UUID.", "business", { id }, ["id"]],
  find_nearby_businesses: ["Find businesses within 0.1 to 50 km of a public map point.", "search",
    { ...geo, lat: coordinate, lon: coordinate, km: coordinate }, ["lat", "lon", "km"]],
  discover_suppliers: ["Find directory listings in an industry. Verify supplier capabilities from their sources.", "search", geo, ["industry"]],
  search_commercial_activity: ["Find activity approved for public use. Coverage can be empty.", "commercial_activity", geo, []],
  compare_businesses: ["Compare public attributed records for two to five known business UUIDs.", "compare",
    { ids: { type: "array", minItems: 2, maxItems: 5, uniqueItems: true, items: id } }, ["ids"]],
  verify_business_identity: ["Return the recorded identity evidence and current verification status without certifying the business.", "business", { id }, ["id"]],
  get_business_history: ["Return published observations for a current public business.", "history", { id, ...paging }, ["id"]],
  get_directory_coverage: ["Return live directory release coverage and freshness.", "coverage", {}, []],
};

const tools = Object.entries(definitions).map(([name, [description, , properties, required]]) => ({
  name, description, inputSchema: { type: "object", properties, required, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
}));

function reply(id, result) { return { status: 200, data: { jsonrpc: "2.0", id, result } }; }
function failure(id, code, message, status = 200) { return { status, data: { jsonrpc: "2.0", id, error: { code, message } } }; }

function validInput(value, properties, required) {
  if (!value || Array.isArray(value) || typeof value !== "object"
      || required.some(key => !(key in value))) return false;
  return Object.entries(value).every(([key, field]) => {
    if (!Object.hasOwn(properties, key)) return false;
    const rule = properties[key];
    if (rule.type === "string") return typeof field === "string" && field.length <= rule.maxLength && Boolean(field.trim());
    if (rule.type === "integer") return Number.isInteger(field) && field >= rule.minimum && field <= rule.maximum;
    if (rule.type === "number") return typeof field === "number" && Number.isFinite(field);
    return Array.isArray(field) && field.length >= rule.minItems && field.length <= rule.maxItems
      && new Set(field).size === field.length && field.every(value => typeof value === "string" && value.length <= rule.items.maxLength);
  });
}

async function directoryMcp(req, protocol, read, metrics) {
  if (!req || req.jsonrpc !== "2.0" || typeof req.method !== "string" || (req.id !== undefined &&
      typeof req.id !== "number" && typeof req.id !== "string")) return failure(null, -32600, "Invalid request", 400);
  if (protocol && !versions.has(protocol)) return failure(req.id ?? null, -32600, "Unsupported MCP-Protocol-Version", 400);
  if (req.id === undefined) return { status: 202 };
  if (req.method === "initialize") {
    const requested = req.params?.protocolVersion;
    return reply(req.id, { protocolVersion: versions.has(requested) ? requested : VERSION,
      serverInfo: { name: "watchtower-business-index", version: "1.0.0" }, capabilities: { tools: {} },
      instructions: "Cite each business's canonical_url and its source records. The observation timestamp records retrieval." });
  }
  if (req.method === "ping") return reply(req.id, {});
  if (req.method === "tools/list") return reply(req.id, { tools });
  if (req.method !== "tools/call") return failure(req.id, -32601, "Method not found");
  const name = req.params?.name;
  if (!Object.hasOwn(definitions, name)) return failure(req.id, -32602, "Unknown public tool");
  const args = req.params?.arguments ?? {};
  const [, operation, properties, required] = definitions[name];
  if (!validInput(args, properties, required)) return failure(req.id, -32602, "Invalid tool arguments");
  let out;
  if (operation === "compare") {
    const items = await Promise.all(args.ids.map(id => read("business", { id })));
    out = { status: 200, data: { items: items.map((item, n) => ({ requested_id: args.ids[n], status: item.status, record: item.data })) } };
  } else {
    out = await read(operation, args);
  }
  const record = out.data?.canonical_url ? out.data : null;
  const group = record ? { state: record.state_code, industry: record.industry, profile: record.slug } : {};
  metrics({ channel: "mcp", operation: name, status: out.status, ...group });
  return reply(req.id, { content: [{ type: "text", text: JSON.stringify(out.data) }],
    structuredContent: out.data, ...(out.status !== 200 ? { isError: true } : {}) });
}

module.exports = { directoryMcp };
