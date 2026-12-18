"use strict";

const { createHmac, randomBytes } = require("node:crypto");
const { directoryMcp } = require("./bi-mcp.cjs");

const ORIGIN = "https://www.ocalaassetsecurity.com";
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const operations = new Set(["search", "business", "history", "locations", "industries", "commercial_activity", "coverage"]);
let rateKey;
const buckets = new Map();

function rateLimited(address) {
  rateKey ??= randomBytes(32);
  const now = Date.now();
  if (buckets.size > 2048) {
    for (const [key, value] of buckets) if (value.end <= now) buckets.delete(key);
    if (buckets.size > 2048) return true;
  }
  const key = createHmac("sha256", rateKey).update(address).digest("base64url");
  const current = buckets.get(key);
  if (!current || current.end <= now) {
    buckets.set(key, { end: now + 60000, requests: 1 });
    return false;
  }
  current.requests++;
  return current.requests > 90;
}

function parameters(operation, input) {
  const p = {};
  for (const name of ["q", "city", "industry"]) {
    if (input[name] === undefined) continue;
    if (typeof input[name] !== "string" || input[name].length > 100 || /[\x00-\x1f\x7f]/.test(input[name])) return null;
    if (input[name].trim()) p[name] = input[name].trim();
  }
  if (input.state !== undefined) {
    if (typeof input.state !== "string" || !/^[a-z]{2}$/i.test(input.state)) return null;
    p.state = input.state.toUpperCase();
  }
  if (input.county !== undefined) {
    if (typeof input.county !== "string" || !/^\d{5}$/.test(input.county)) return null;
    p.county = input.county;
  }
  for (const [name, cap] of [["page", 1000], ["limit", 100]]) {
    if (input[name] === undefined) continue;
    if (!/^\d{1,4}$/.test(String(input[name])) || Number(input[name]) < 1 || Number(input[name]) > cap) return null;
    p[name] = Number(input[name]);
  }
  if (["lat", "lon", "km"].some(name => input[name] !== undefined)) {
    if (operation !== "search") return null;
    for (const [name, min, max] of [["lat", -90, 90], ["lon", -180, 180], ["km", 0.1, 50]]) {
      const value = input[name];
      if ((typeof value !== "number" && !/^-?\d{1,3}(?:\.\d{1,18})?$/.test(String(value)))
          || !Number.isFinite(Number(value)) || Number(value) < min || Number(value) > max) return null;
      p[name] = Number(value);
    }
  }
  if (operation === "business" || operation === "history") {
    const id = typeof input.id === "string" ? input.id.toLowerCase().replace(/^place-/, "") : "";
    if (!UUID.test(id)) return null;
    p.id = id;
  }
  return p;
}

async function supabaseRpc(name, payload, {
  url = process.env.WT_BI_SUPABASE_URL || "", key = process.env.WT_BI_SERVER_KEY,
} = {}) {
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url) || !key) throw new Error("Public backend unavailable");
  const response = await fetch(`${url.replace(/\/$/, "")}/rest/v1/rpc/${name}`, {
    method: "POST", headers: { apikey: key, "Content-Type": "application/json", "User-Agent": "watchtower-worker/1.0" },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(6500), redirect: "error",
  });
  if (!response.ok) throw new Error("Public backend unavailable");
  return response.json();
}

function matchRoute(url) {
  const path = url.pathname;
  if (path === "/business-index/mcp") return ["mcp"];
  if (path === "/business-index/intake") return ["feedback"];
  if (path === "/api/bi" || path === "/api/bi.js") {
    return [url.searchParams.get("resource"), url.searchParams.get("id")];
  }
  const routes = { "/api/v1/businesses/search": "search", "/api/v1/industries": "industries",
    "/api/v1/locations": "locations", "/api/v1/commercial-activity": "commercial_activity", "/api/v1/coverage": "coverage" };
  if (Object.hasOwn(routes, path)) return [routes[path]];
  const profile = /^\/api\/v1\/businesses\/([a-z0-9-]{1,80})(\/history)?$/i.exec(path);
  return profile ? [profile[2] ? "history" : "business", profile[1]] : [];
}

function send(res, status, data, allowCache = false) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff",
    "Cache-Control": allowCache ? "public, max-age=60, s-maxage=300, stale-while-revalidate=60" : "no-store" });
  res.end(data === undefined ? undefined : JSON.stringify(data));
}

async function body(req, limit) {
  const length = Number(req.headers["content-length"] || 0);
  if (!Number.isSafeInteger(length) || length > limit) throw new RangeError("Body limit");
  if (req.body !== undefined) {
    const value = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
    if (Buffer.byteLength(value) > limit) throw new RangeError("Body limit");
    return value;
  }
  const chunks = [];
  let size = 0;
  for await (const value of req) {
    const buffer = Buffer.from(value);
    size += buffer.length;
    if (size > limit) throw new RangeError("Body limit");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function feedbackForm(req, rawBody) {
  if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) {
    if (Object.values(req.body).some(value => typeof value !== "string")) throw new SyntaxError("Invalid form fields");
    return new URLSearchParams(req.body);
  }
  return new URLSearchParams(rawBody);
}

function createHandler({ read, feedback, origin = ORIGIN, metrics = () => {}, limit = rateLimited }) {
  async function publicRead(operation, input) {
    const checked = parameters(operation, input);
    if (!checked) return { status: 400, data: { error: "Invalid parameters" } };
    const data = await read(operation, checked);
    if (data?.unavailable) return { status: 503, data: { error: "Public release unavailable" } };
    return data === null ? { status: 404, data: { error: "Public record not found" } } : { status: 200, data };
  }
  return async function handler(req, res) {
    if (req.url.length > 2048) return send(res, 414, { error: "Request URI too long" });
    const request = new URL(req.url, origin);
    const [operation, id] = matchRoute(request);
    if (!operations.has(operation) && !["mcp", "feedback"].includes(operation)) return send(res, 404, { error: "Not found" });
    if (limit(String(req.headers["x-vercel-forwarded-for"] || req.socket?.remoteAddress || "unknown").slice(0, 100))) {
      res.setHeader("Retry-After", "60");
      return send(res, 429, { error: "Request limit reached" });
    }
    try {
      if (operation === "mcp" || operation === "feedback") {
        if (req.headers.origin && req.headers.origin !== origin) return send(res, 403, { error: "Origin denied" });
        if (req.method !== "POST") {
          res.setHeader("Allow", "POST");
          return send(res, 405, { error: "Method not allowed" });
        }
        const declaredType = (req.headers["content-type"] || "").split(";")[0];
        if (operation === "mcp") {
          if (declaredType !== "application/json") return send(res, 415, { error: "Require application/json" });
          const input = JSON.parse(await body(req, 8192));
          const out = await directoryMcp(input, req.headers["mcp-protocol-version"], publicRead, metrics);
          return send(res, out.status, out.data);
        }
        if (!req.headers.origin || declaredType !== "application/x-www-form-urlencoded" || !feedback) return send(res, 403, { error: "Review submission unavailable" });
        const raw = feedbackForm(req, await body(req, 4096));
        const allowed = new Set(["slug", "request", "email", "details"]);
        if ([...raw.keys()].some(key => !allowed.delete(key))) return send(res, 400, { error: "Invalid form fields" });
        const id = raw.get("slug")?.replace(/^place-/, "") || "";
        const kind = raw.get("request");
        const email = (raw.get("email") || "").trim().toLowerCase();
        const detail = (raw.get("details") || "").trim();
        if (!UUID.test(id) || !["claim", "correct"].includes(kind) || email.length > 254
            || !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email) || /[\x00-\x1f\x7f]/.test(email)
            || (kind === "correct" ? detail.length < 3 || detail.length > 1000 : Boolean(detail))) {
          return send(res, 400, { error: "Invalid review submission" });
        }
        const outcome = await feedback({ profile_id: id, kind, email, detail });
        if (outcome !== "pending_review") {
          if (outcome === "busy") res.setHeader("Retry-After", "60");
          return send(res, outcome === "busy" ? 429 : 404, { error: "Review submission unavailable" });
        }
        res.writeHead(303, { Location: `/business-index/profiles/place-${id}?review=submitted`, "Cache-Control": "no-store" });
        return res.end();
      }
      if (req.method !== "GET") {
        res.setHeader("Allow", "GET");
        return send(res, 405, { error: "Method not allowed" });
      }
      const input = Object.fromEntries(request.searchParams);
      if (id) input.id = id;
      const out = await publicRead(operation, input);
      const record = out.data?.canonical_url ? out.data : null;
      const group = record ? { state: record.state_code, industry: record.industry, profile: record.slug } : {};
      metrics({ channel: "api", operation, status: out.status, ...group });
      return send(res, out.status, out.data, out.status === 200);
    } catch (error) {
      if (error instanceof RangeError || error instanceof SyntaxError) return send(res, 400, { error: "Invalid request body" });
      return send(res, 503, { error: "Public backend unavailable" });
    }
  };
}

module.exports = createHandler({
  read: (operation, parameters) => supabaseRpc("wt_bi_directory_read", { operation, parameters }),
  feedback: values => supabaseRpc("wt_bi_directory_feedback", values),
  metrics: values => console.info(JSON.stringify({ source: "business-index", ...values })),
});
module.exports.createHandler = createHandler;
module.exports.supabaseRpc = supabaseRpc;
