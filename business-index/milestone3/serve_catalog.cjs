"use strict";

const assert = require("node:assert/strict");
const { createReadStream } = require("node:fs");
const { readFile, stat } = require("node:fs/promises");
const { createServer } = require("node:http");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createHandler } = require("../../lib/bi-api.cjs");

const content = { ".html": "text/html", ".xml": "application/xml", ".css": "text/css", ".js": "application/javascript",
  ".json": "application/json", ".txt": "text/plain" };

async function boot({ site, seed, port = 0, metrics = () => {} }) {
  const modulePath = process.env.PGLITE_MODULE;
  const { PGlite } = await import(modulePath ? pathToFileURL(modulePath).href : "@electric-sql/pglite");
  const db = new PGlite();
  await db.exec("create role anon; create role authenticated; create role service_role; create schema business_index;" +
    "grant usage on schema business_index to service_role;");
  await db.exec(await readFile(path.join(__dirname, "04-directory-release.proposed.sql"), "utf8"));
  await db.exec(await readFile(seed, "utf8"));
  const pending = await db.query("select public.wt_bi_directory_read('coverage') as output");
  assert.deepEqual(pending.rows[0].output, { unavailable: true });
  await db.exec("update business_index.directory_releases set active=true,published_at=now();");
  const release = (await db.query("select public.wt_bi_directory_read('coverage') as output")).rows[0].output;
  assert.ok(release.profiles > 0);
  await db.exec("set role service_role");
  const read = async (op, values) => (await db.query("select public.wt_bi_directory_read($1,$2::jsonb) as output",
    [op, JSON.stringify(values)])).rows[0].output;
  const feedback = async values => (await db.query("select public.wt_bi_directory_feedback($1,$2,$3,$4) as output",
    [values.profile_id, values.kind, values.email, values.detail])).rows[0].output;
  let api;
  const local = await serveFiles({site, port, api: (req, res) => api(req, res)});
  api = createHandler({ read, feedback, origin: local.origin, metrics });
  return { origin: local.origin, release, db, close: async () => { await local.close(); await db.close(); } };
}

async function serveFiles({site, port = 0, api, search, overlay = new Map()}) {
  const root = path.resolve(site);
  const server = createServer(async (req, res) => {
    const address = `127.0.0.1:${server.address().port}`;
    const finish = (status, text) => { res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" }); res.end(text); };
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.headers.host !== address) return finish(403, "Invalid host");
    try {
      const route = decodeURIComponent(new URL(req.url, `http://${address}`).pathname);
      if (search && route === "/api/search") return await search(req, res);
      if (api && (route.startsWith("/api/v1/") || route === "/business-index/mcp" || route === "/business-index/intake")) {
        return await api(req, res);
      }
      if (!['GET', 'HEAD'].includes(req.method)) return finish(405, "Method not allowed");
      if (route === "/") { res.writeHead(302, { Location: "/business-index" }); return res.end(); }
      if (!(route === "/robots.txt" || /^\/business-index(?:\/[a-z0-9._-]+)*\/?$/.test(route))) return finish(404, "Not found");
      if (route.split("/").some(part => part === ".." || part.startsWith("."))) return finish(404, "Not found");
      const clean = route.replace(/\/$/, "");
      const file = clean === "/business-index" ? "business-index/index.html" : clean.slice(1);
      const relative = path.extname(file) ? file : `${file}.html`;
      if (overlay.has(relative)) {
        const data = overlay.get(relative);
        res.writeHead(200, { "Content-Type": content[path.extname(relative)] + "; charset=utf-8", "Content-Length": data.length });
        return res.end(req.method === 'HEAD' ? undefined : data);
      }
      const candidate = path.join(root, relative);
      const info = await stat(candidate).catch(() => null);
      if (!info?.isFile() || !Object.hasOwn(content, path.extname(candidate))) return finish(404, "Not found");
      res.writeHead(200, { "Content-Type": `${content[path.extname(candidate)]}; charset=utf-8`, "Content-Length": info.size });
      if (req.method === 'HEAD') return res.end();
      createReadStream(candidate).pipe(res);
    } catch {
      if (!res.headersSent) finish(400, "Invalid request");
    }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, close: () => new Promise(resolve => server.close(resolve)) };
}

if (require.main === module) {
  const [site, seed, port = "8777"] = process.argv.slice(2);
  boot({ site, seed, port: Number(port) }).then(server => {
    console.log(`${server.origin}/business-index`);
    console.log(JSON.stringify(server.release));
    process.on("SIGINT", async () => { await server.close(); process.exit(0); });
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { boot, serveFiles };
