import { test } from "node:test";
import assert from "node:assert/strict";
import { authorized, inspect, handler } from "./worker.mjs";
const website = "https://ocalaheatingandair.com/";
const noWait = async () => {};
const response = (body,status,headers={})=>new Response(body,{status,headers});

test("rejects unauthenticated or wrong-project invocation before requests", async()=>{
  const token = "a".repeat(43);
  const env={SUPABASE_URL:"https://mxfpeayghriqoctjzqlz.supabase.co",SUPABASE_SERVICE_ROLE_KEY:"test",WT_BI_ENABLED:"true", WT_BI_SCHEDULER_TOKEN:token};
  assert.equal(await authorized("Bearer "+token,token),true);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("Bearer " + token));
  const verifier = Buffer.from(bytes).toString("hex");
  assert.equal(await authorized("Bearer "+token,undefined,verifier),true);
  assert.equal(await authorized("Bearer "+"b".repeat(43),undefined,verifier),false);
  assert.equal(await authorized("Bearer "+verifier,undefined,verifier),false);
  assert.equal((await handler(new Request(website,{method:"POST"}),env)).status,401);
  const probe = await handler(new Request(website+"?probe=auth",{
    method:"POST",headers:{Authorization:"Bearer "+token},
  }),env,()=>{throw new Error("Authentication probe must not contact staging RPCs");});
  assert.deepEqual(await probe.json(),{state:"authenticated",project:"mxfpeayghriqoctjzqlz"});
  assert.equal((await handler(new Request(website,{method:"POST"}),{...env,SUPABASE_URL:website})).status,503);
});

test("parses bounded samples without mistaking scope blocks for failures",async()=>{
  const pages = new Map([
    ["/robots.txt", ["User-agent: *\nDisallow:",200,{"content-type":"text/plain"}]],
    ["/", ['<title>Business</title><meta name="description" content="Test"><a href="/contact">Contact</a>',200,{"content-type":"text/html"}]],
    ["/sitemap.xml", ["<urlset>",200,{}]],
    ["/contact", ["missing",404,{}]],
  ]);
  const run=await inspect(website,async url=>response(...pages.get(url.pathname)),noWait);
  assert.equal(run.complete,true);
  assert.equal(run.evidence.title,"Business");
  assert.equal(run.evidence.sample.status,404);
  assert.equal(run.requests,4);
  const blocked=await inspect(website,async()=>response("User-agent: *\nDisallow: /",200),noWait);
  assert.equal(blocked.complete,false);
  assert.equal(blocked.requests,1);
});

test("honors the applicable robots group and declared same-origin sitemap",async()=>{
  const pages = new Map([
    ["/robots.txt", [`User-agent: OfflineCopy\nDisallow: /\n\nUser-agent: *\nDisallow: /admin/\nSitemap: ${website}sitemap_index.xml`,200,{"content-type":"text/plain"}]],
    ["/", ['<title>Business</title>',200,{"content-type":"text/html"}]],
    ["/sitemap_index.xml", ["<sitemapindex>",200,{"content-type":"application/xml"}]],
  ]);
  const run=await inspect(website,async url=>response(...pages.get(url.pathname)),noWait);
  assert.equal(run.complete,true);
  assert.equal(run.requests,3);
  assert.equal(run.evidence.sitemap.url,website+"sitemap_index.xml");
  assert.equal(run.evidence.sitemap.xmlSignature,true);
});

test("an agent-specific root prohibition overrides a wildcard allowance",async()=>{
  const robots = "User-agent: *\nAllow: /\n\nUser-agent: WatchtowerBusinessIndex\nDisallow: /";
  const run=await inspect(website,async()=>response(robots,200,{"content-type":"text/plain"}),noWait);
  assert.equal(run.complete,false);
  assert.equal(run.requests,1);
});

test("does not request a disallowed sitemap or mark the check complete",async()=>{
  for (const declaration of ["", "Sitemap: /private/map.xml"]) {
    const body = "User-agent: *\nDisallow: /sitemap.xml\nDisallow: /private/\n" + declaration;
    const seen = [];
    const run = await inspect(website,async url=>{
      seen.push(url.pathname);
      return url.pathname === "/robots.txt" ? response(body,200)
        : response("<title>Example</title>",200,{"content-type":"text/html"});
    },noWait);
    assert.deepEqual(seen,["/robots.txt","/"]);
    assert.equal(run.complete,false);
    assert.equal(run.evidence.sitemap,null);
  }
});

test("gateway errors remain incomplete observations",async()=>{
  const run=await inspect(website,async()=>response("error",403,{"x-mitmproxy-blocked-reason":"policy"}),noWait);
  assert.equal(run.complete,false);
  assert.equal(run.evidence.robots.transport,"unavailable");
  assert.equal(run.requests,1);
});
