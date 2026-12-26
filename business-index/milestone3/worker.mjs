const origin = "https://mxfpeayghriqoctjzqlz.supabase.co";
const domains = new Set([
  "www.idrhvac.com", "www.palsocalaautorepair.com", "ocalaheatingandair.com",
  "www.cfeocala.com", "www.ocalalandscape.com", "www.stevensroofinginc.com",
]);
const encoder = new TextEncoder();
const cap = 65536;
const agent = "WatchtowerBusinessIndex";
const asHex = (bytes) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,"0")).join("");
const digest = async (s) => asHex(await crypto.subtle.digest("SHA-256", encoder.encode(s)));

function robotsPolicy(body, origin) {
  const groups = [];
  const sitemaps = [];
  let group = null;
  let hasRules = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.split("#")[0].trim();
    if (!line) continue;
    const match = line.match(/^([^:]+):\s*(.*)$/);
    if (!match) return { understood:false, allows:()=>false, sitemap:null };
    const name = match[1].trim().toLowerCase();
    const value = match[2].trim();
    if (name === "sitemap") { sitemaps.push(value); continue; }
    if (name === "user-agent") {
      if (!group || hasRules) {
        group = { agents:[], rules:[] };
        groups.push(group);
        hasRules = false;
      }
      group.agents.push(value.toLowerCase());
      continue;
    }
    if (!["allow","disallow","crawl-delay","host","clean-param"].includes(name) || !group)
      return { understood:false, allows:()=>false, sitemap:null };
    hasRules = true;
    if (["allow","disallow"].includes(name)) group.rules.push({ allow:name === "allow", value });
  }
  const product = agent.toLowerCase();
  const specific = groups.filter(item => item.agents.some(value => value !== "*" && product.startsWith(value)));
  const selected = specific.length ? specific : groups.filter(item => item.agents.includes("*"));
  const rules = selected.flatMap(item => item.rules);
  const allows = (path) => {
    const matches = rules.filter(rule => {
      if (!rule.value) return false;
      const end = rule.value.endsWith("$");
      const source = rule.value.replace(/\$$/, "").split("*")
        .map(value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*");
      return new RegExp("^" + source + (end ? "$" : "")).test(path);
    }).sort((a,b) => b.value.length - a.value.length || Number(b.allow) - Number(a.allow));
    return matches.length === 0 || matches[0].allow;
  };
  const sitemap = sitemaps.map(value => {
    try {
      const candidate = new URL(value, origin);
      return candidate.protocol === "https:" && candidate.origin === origin.origin
        && !candidate.username && !candidate.password ? candidate.href : null;
    } catch { return null; }
  }).find(Boolean) ?? null;
  return { understood:true, allows, sitemap };
}

export async function authorized(header, token, verifier) {
  if (!header?.startsWith("Bearer ") || header.length < 50 || header.length > 256) return false;
  if (!token || token.length < 43) {
    if (!/^[a-f0-9]{64}$/.test(verifier || "")) return false;
  }
  const a = await digest(header);
  const b = token && token.length >= 43 ? await digest("Bearer " + token) : verifier;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function inspect(website, request = fetch, pause = () => new Promise(r => setTimeout(r,1000))) {
  const url = new URL(website);
  if (!domains.has(url.hostname) || url.href !== url.origin + "/" || url.protocol !== "https:") throw new Error("Unapproved target");
  let requests = 0, bytes = 0;
  async function probe(path) {
    if (requests) await pause();
    requests++;
    const target = new URL(path, url);
    try {
      const response = await request(target, { redirect: "manual", headers: { "User-Agent": agent }, signal: AbortSignal.timeout(6000) });
      const reader = response.body?.getReader();
      const chunks = [];
      let used = 0, truncated = false;
      if (reader) {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          const remaining = cap - used;
          chunks.push(value.subarray(0,remaining));
          used += Math.min(remaining,value.length);
          if (value.length > remaining || used === cap) { truncated = true; await reader.cancel(); break; }
        }
      }
      bytes += used;
      const decoder = new TextDecoder();
      const body = chunks.map(c => decoder.decode(c,{stream:true})).join("") + decoder.decode();
      let redirect = null;
      if ([301,302,303,307,308].includes(response.status)) {
        const location = response.headers.get("location");
        if (location) {
          const dest = new URL(location, target);
          if (["http:","https:"].includes(dest.protocol) && !dest.username && !dest.password)
            redirect = dest.origin + dest.pathname;
        }
      }
      const record = { url: target.href, status:response.status, redirect, truncated,
        transport:response.headers.has("x-mitmproxy-blocked-reason")?"unavailable":"https",
        robotsHeader:response.headers.get("x-robots-tag")?.slice(0,400) ?? null };
      return { record, body, type: response.headers.get("content-type") || "" };
    } catch {
      return { record: { url: target.href, status: null, transport: "unavailable" }, body: "", type: "" };
    }
  }
  const robots = await probe("/robots.txt");
  const evidence = { robots: robots.record, home: null, sitemap: null, sample: null };
  const code = robots.record.status;
  const policy = robotsPolicy(code === 200 ? robots.body : "",url);
  const admits = robots.record.transport === "https" && ([404,410].includes(code) ||
    (code===200 && !robots.record.truncated && !robots.type.includes("html") &&
      policy.understood && policy.allows("/")));
  if (!admits) return { complete:false,evidence,requests,bytes };
  const home = await probe("/");
  evidence.home = home.record;
  if (home.record.transport!=="https" || home.record.status!==200 || !home.type.includes("html")) return {complete:false,evidence,requests,bytes};
  evidence.title = home.body.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1].trim().slice(0,300) ?? null;
  const meta = home.body.match(/<meta\b[^>]*>/gi) ?? [];
  const metaContent = (name) => {
    const tag = meta.find(entry => new RegExp("\\bname\\s*=\\s*[\"']" + name + "[\"']", "i").test(entry));
    return tag?.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1].slice(0,400) ?? null;
  };
  evidence.description = metaContent("description");
  evidence.robotsMeta = [metaContent("robots"),metaContent("googlebot")].filter(Boolean).join(", ");
  evidence.canonicalMarkup = (home.body.match(/<link\b[^>]*\brel=["']canonical["'][^>]*>/i)?.[0] ?? "").slice(0,400);
  evidence.jsonLdBlocks = (home.body.match(/<script\b[^>]*application\/ld\+json/gi) ?? []).length;
  const sitemapURL = new URL(policy.sitemap || "/sitemap.xml",url);
  if (!policy.allows(sitemapURL.pathname + sitemapURL.search))
    return {complete:false,evidence,requests,bytes};
  const sitemap = await probe(sitemapURL);
  evidence.sitemap = {...sitemap.record, xmlSignature:/<(?:urlset|sitemapindex)(?:\s|>)/i.test(sitemap.body)};
  const candidate = home.body.match(/<a\b[^>]*\bhref=["'](\/[a-z0-9][a-z0-9/-]{0,100})["']/i)?.[1];
  if (candidate && !["/sitemap.xml","/robots.txt"].includes(candidate) && policy.allows(candidate))
    evidence.sample = (await probe(candidate)).record;
  const complete = evidence.sitemap.transport === "https" && evidence.sitemap.status !== null
    && (!evidence.sample || (evidence.sample.transport === "https" && evidence.sample.status !== null));
  return {complete,evidence,requests,bytes};
}

export async function handler(req, env, request = fetch) {
  if (req.method !== "POST") return new Response(null, {status:405});
  if (env.SUPABASE_URL !== origin || !env.SUPABASE_SERVICE_ROLE_KEY || env.WT_BI_ENABLED !== "true")
    return new Response(null,{status:503});
  if (!await authorized(req.headers.get("Authorization"),env.WT_BI_SCHEDULER_TOKEN,env.WT_BI_SCHEDULER_VERIFIER))
    return new Response(null,{status:401});
  if (new URL(req.url).searchParams.get("probe") === "auth") {
    return Response.json({state:"authenticated",project:"mxfpeayghriqoctjzqlz"});
  }
  const rpc = async (name, body) => {
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    const r = await request(origin + "/rest/v1/rpc/" + name, {method:"POST", headers:{
      "Authorization":"Bearer "+key, apikey:key, "Content-Type":"application/json",
    }, body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
    if (!r.ok) throw new Error("Staging RPC unavailable");
    return r.json();
  };
  try {
    const [job] = await rpc("wt_bi_claim_website_check",{});
    if (!job) return Response.json({state:"idle"});
    let check;
    try { check = await inspect(job.website,request); }
    catch { check={complete:false,evidence:{error:"target_requires_review"},requests:0,bytes:0}; }
    const state = await rpc("wt_bi_finish_website_check", {
      p_lease:job.lease_id,p_complete:check.complete,p_fingerprint:await digest(JSON.stringify(check.evidence)),
      p_evidence:check.evidence,p_requests:check.requests,p_bytes:check.bytes,
    });
    if (["incomplete","stale_lease"].includes(state)) console.warn("business-index check:",state,job.lease_id);
    return Response.json({state});
  } catch {
    console.error("business-index staging RPC failure");
    return Response.json({state:"runner_error"},{status:502});
  }
}
