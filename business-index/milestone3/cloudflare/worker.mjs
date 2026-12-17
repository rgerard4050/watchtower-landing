import snapshot from './runtime/snapshot.cjs';
const acceptedDigest = '781a7b9ed86b177a57e196c18e0683462938f32e5babd28e9af49017c66a1c15';
const cache = new WeakMap();
async function loadSnapshot(assets) {
  const response = await assets.fetch(new Request(canonicalOrigin + '/private-index/cohort.json'));
  if (!response.ok) throw Error('Missing snapshot');
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
  if (hex !== acceptedDigest) throw Error('Unreviewed snapshot');
  return snapshot(JSON.parse(new TextDecoder().decode(bytes)));
}
async function snapshotRead(assets) {
  if (!cache.has(assets)) cache.set(assets, loadSnapshot(assets));
  try { return await cache.get(assets); }
  catch (err) { cache.delete(assets); throw err; }
}
import businessIndex from './runtime/bi-api.cjs';

const canonicalOrigin = 'https://directory.ocalaassetsecurity.com';
const base = '/business-index';
const lookup = /^\/api\/v1\/(?:businesses(?:\/search|\/[a-z0-9-]{1,80}(?:\/history)?)|locations|industries|commercial-activity|coverage)$/;
const assetPath = /^\/business-index(?:\/[a-z0-9._-]+)*\/?$/;

function finish(response, isPublic) {
  const result = new Response(response.body, response);
  result.headers.set('X-Content-Type-Options', 'nosniff');
  if (!isPublic) {
    result.headers.set('X-Robots-Tag', 'noindex, nofollow');
    result.headers.set('Cache-Control', 'no-store');
  }
  return result;
}

// Only rewrite canonical fields, never publisher evidence or user-entered text.
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, field]) => [
    key, key === 'canonical_url' && typeof field === 'string'
      ? field.replace(/^https:\/\/www\.ocalaassetsecurity\.com\/business-index\//, canonicalOrigin + '/business-index/')
      : canonicalize(field),
  ]));
}

async function invoke(request, url, env, isPublic) {
  const backend = { url: env.WT_BI_SUPABASE_URL ?? '', key: env.WT_BI_SERVER_KEY ?? '' };
  const useSnapshot = env.WT_BI_READ_MODE === 'snapshot';
  if (!isPublic || (env.WT_BI_READ_MODE && !['snapshot','rpc'].includes(env.WT_BI_READ_MODE)) ||
      (useSnapshot ? url.pathname === base + '/intake' : !backend.url || !backend.key)) {
    return Response.json({ error: 'Public backend unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  let reader;
  if (useSnapshot) {
    try { reader = await snapshotRead(env.ASSETS); }
    catch { return Response.json({error:'Public snapshot unavailable'}, {status:503}); }
  }
  const handler = businessIndex.createHandler({
    origin: canonicalOrigin,
    read: reader ?? (async (operation, parameters) => canonicalize(await businessIndex.supabaseRpc('wt_bi_directory_read', { operation, parameters }, backend))),
    feedback: useSnapshot ? undefined : values => businessIndex.supabaseRpc('wt_bi_directory_feedback', values, backend),
    metrics: event => console.info(JSON.stringify({ source: 'business-index', ...event })),
  });
  const headers = Object.fromEntries(request.headers);
  delete headers['x-vercel-forwarded-for'];
  const socket = { remoteAddress: request.headers.get('CF-Connecting-IP') || 'unknown' };
  let response;
  const result = new Headers();
  let status = 200;
  const res = {
    setHeader(name, value) { result.set(name, value); },
    writeHead(code, fields) {
      status = code;
      for (const [name, value] of Object.entries(fields)) result.set(name, value);
    },
    end(body) { response = new Response(body ?? null, { status, headers: result }); },
  };
  const req = { url: url.pathname + url.search, method: request.method, headers, socket };
  // The existing handler's streaming body reader enforces the same byte limits on both hosts.
  req[Symbol.asyncIterator] = () => (request.body ?? new ReadableStream({ start(controller) { controller.close(); } }))[Symbol.asyncIterator]();
  await handler(req, res);
  if (useSnapshot && response) response.headers.set("X-Index-Source","published-snapshot");
  return response ?? new Response(null, { status: 500 });
}

function serveAsset(request, url, assets) {
  if (!assetPath.test(url.pathname) || url.pathname.split('/').some(part => part.startsWith('.'))) {
    return new Response(null, { status: 404 });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const path = url.pathname.replace(/\/$/, '').replace(/(?:\/index)?\.html$/, '');
  const clean = path === base + '/index' ? base : path;
  const canonical = clean === base ? base + '/' : clean;
  if (url.pathname !== canonical) {
    url.pathname = canonical;
    return Response.redirect(url, 308);
  }
  if (clean === base) url.pathname = base + '/index.html';
  else if (!clean.split('/').at(-1).includes('.')) url.pathname = clean + '.html';
  return assets.fetch(new Request(url, request));
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isPublic = url.origin === canonicalOrigin && env.WT_BI_PUBLIC_APPROVED === '1';
    if (url.pathname === '/robots.txt' && ['GET','HEAD'].includes(request.method)) {
      const approved = isPublic && env.WT_BI_INDEX_APPROVED === '1';
      if (approved) return env.ASSETS.fetch(request);
      return new Response(request.method === 'HEAD' ? null : 'User-agent: *\nDisallow: /\n',
        {headers:{'Cache-Control':'no-store','Content-Type':'text/plain'}});
    }
    // Phase 1 is strictly read-only, including when the legacy handler supports intake.
    if (request.method === 'POST' || url.pathname === base + '/intake') {
      return finish(Response.json({ error: 'Read-only pilot: writes disabled' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }), false);
    }
    const response = lookup.test(url.pathname) || [base + '/mcp', base + '/intake'].includes(url.pathname)
      ? await invoke(request, url, env, isPublic)
      : await serveAsset(request, url, env.ASSETS);
    const indexable = isPublic && env.WT_BI_INDEX_APPROVED === '1'
      && response.ok && assetPath.test(url.pathname) && ![base + '/mcp', base + '/intake'].includes(url.pathname);
    return finish(response, indexable);
  },
};
