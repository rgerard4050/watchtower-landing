const STAGING = 'https://mxfpeayghriqoctjzqlz.supabase.co';
const PRICES = Object.freeze({
  'OAS-SVC-099-WBR': 9900,
  'OAS-SVC-149-VBI': 14900,
  'OAS-SVC-299-BAR': 29900
});
const ACTIONS = {
  quote: ['requested','quoted'],
  record_approval: ['quoted','approved'],
  record_invoice: ['approved','invoiced'],
  verify_payment: ['invoiced','paid'],
  start: ['paid','fulfilling'],
  verify_delivery: ['fulfilling','verified'],
  deliver: ['verified','delivered']
};
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const COOKIE = 'oas_commercial_session';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function bounded(value, max, min = 1) {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max)
    throw new HttpError(400, 'Check the required fields and length limits.');
  return value.trim();
}

function intake(body) {
  if (!UUID.test(body.id) || !Object.hasOwn(PRICES, body.sku) || body.confirm !== true)
    throw new HttpError(400, 'Choose a service and confirm the scope terms.');
  const contact = bounded(body.email, 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) throw new HttpError(400, 'Enter a valid email.');
  return {
    id: body.id, sku: body.sku,
    intake: {
      business: bounded(body.business, 160), name: bounded(body.name, 120), email: contact,
      scope: bounded(body.scope, 3000, 10), target: bounded(body.target || '', 500, 0),
      scope_terms_confirmed: true
    },
    history: [{ state: 'requested', at: new Date().toISOString(), actor: 'customer' }]
  };
}

function transition(order, body, user, at = new Date().toISOString()) {
  const path = Object.hasOwn(ACTIONS, body.action) && ACTIONS[body.action];
  if (!path || path[0] !== order.state || body.version !== order.version)
    throw new HttpError(409, 'The order changed or that transition is unavailable.');
  const detail = bounded(body.detail, 2000, 5);
  const next = {
    state: path[1], version: order.version + 1,
    history: [...order.history, { state: path[1], detail, actor: user, at }]
  };
  if (body.action === 'quote') next.quote = { scope: detail, amount_cents: PRICES[order.sku], currency: 'USD', issued_at: at };
  return next;
}

function handlerFor(env = process.env, request = fetch) {
  return async (req, res) => {
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    const send = (status, data) => res.status(status).json(data);

    try {
      const method = req.method;
      if (!['GET','POST'].includes(method)) return send(405, {error:'Method unavailable.'});
      const section = new URL(req.url, 'https://commercial.invalid').searchParams.get('resource');
      const authHeader = req.headers.authorization;
      const cookieToken = (req.headers.cookie || '').split(';').map(x=>x.trim())
        .find(x=>x.startsWith(COOKIE + '='))?.slice(COOKIE.length+1);
      const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : cookieToken;
      const staffOnly = section === 'orders';
      if (staffOnly && !token) return send(401, {error:'Sign in to view commercial orders.'});
      if (method === 'POST' && !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))
        return send(415, {error:'JSON is required.'});
      const body = req.body;
      if (method === 'POST' && (!body || typeof body !== 'object' || Array.isArray(body) || JSON.stringify(body).length > 8192))
        return send(400, {error:'Invalid request body.'});
      if (section === 'session' && method === 'POST' && body.action === 'logout') {
        res.setHeader('Set-Cookie', COOKIE + '=; Path=/api/commercial; HttpOnly; Secure; SameSite=Strict; Max-Age=0');
        return send(200, {signedIn:false});
      }
      const key = env.SUPABASE_SERVICE_ROLE_KEY;
      if (env.VERCEL_ENV === 'production' || env.SUPABASE_URL !== STAGING || !key)
        return send(503,{error:'Commercial staging storage is unavailable.'});
      const call = (path, opts = {}, bearer = key) => request(STAGING + path, {
        ...opts, headers: { apikey: key, Authorization: 'Bearer ' + bearer,
          'Content-Type': 'application/json', ...opts.headers }, signal: AbortSignal.timeout(7500)
      });
      async function staff(access) {
        const auth = await call('/auth/v1/user', {}, access);
        if (!auth.ok) throw new HttpError(401, 'Session expired or invalid.');
        const {id} = await auth.json();
        if (!UUID.test(id)) throw new HttpError(401, 'Session expired or invalid.');
        const roles = await call('/rest/v1/oas_service_staff?select=user_id&enabled=eq.true&user_id=eq.' + id);
        if (!roles.ok) throw new HttpError(503, 'Commercial access verification is unavailable.');
        if (!(await roles.json()).length) throw new HttpError(403, 'Commercial access is required.');
        return id;
      }
      if (section === 'session' && method === 'POST') {
        const email = bounded(body.email, 254);
        if (typeof body.password !== 'string' || !body.password.length || body.password.length > 512)
          throw new HttpError(400, 'Enter a password.');
        const password = body.password;
        const login = await call('/auth/v1/token?grant_type=password', {method:'POST',body:JSON.stringify({email,password})});
        if (!login.ok) throw new HttpError(401, 'Sign-in failed.');
        const session = await login.json();
        if (!/^[\w.-]+$/.test(session.access_token || '')) throw new HttpError(401, 'Sign-in failed.');
        await staff(session.access_token);
        res.setHeader('Set-Cookie', COOKIE + '=' + session.access_token +
          '; Path=/api/commercial; HttpOnly; Secure; SameSite=Strict; Max-Age=' + Math.min(3600, session.expires_in || 3600));
        return send(200, {signedIn:true});
      }
      const table = '/rest/v1/oas_service_orders';
      if (section === 'intake' && method === 'POST') {
        const row = intake(body);
        const response = await call(table + '?on_conflict=id', {method:'POST',
          headers:{Prefer:'resolution=ignore-duplicates,return=minimal'},body:JSON.stringify(row)});
        if (!response.ok) throw new HttpError(503, 'Intake could not be saved. Try again.');
        return send(202,{reference:row.id});
      }
      if (!staffOnly) return send(404,{error:'Route unavailable.'});
      const actor = await staff(token);
      if (method === 'GET') {
        const response = await call(table + '?select=*&order=created_at.desc,id.desc&limit=100');
        if (!response.ok) throw new HttpError(503, 'Orders are unavailable.');
        return send(200, {orders:await response.json()});
      }
      if (!UUID.test(body.id) || !Number.isInteger(body.version)) throw new HttpError(400, 'Invalid order reference.');
      const where = table + '?id=eq.' + body.id;
      const response = await call(where + '&select=id,sku,state,version,history');
      if (!response.ok) throw new HttpError(503, 'Order is unavailable.');
      const [order] = await response.json();
      if (!order) return send(404, {error:'Order is unavailable.'});
      const next = transition(order, body, actor);
      const saved = await call(where + '&version=eq.' + order.version, {method:'PATCH',
        headers:{Prefer:'return=representation'},body:JSON.stringify(next)});
      if (!saved.ok) throw new HttpError(503, 'Order could not be updated.');
      const [updated] = await saved.json();
      if (!updated) throw new HttpError(409, 'Order changed. Reload before retrying.');
      return send(200, {order:updated});
    } catch (error) {
      return send(error.status || 503, {error:error.status ? error.message : 'Commercial staging is temporarily unavailable.'});
    }
  };
}

module.exports = handlerFor();
module.exports.handlerFor = handlerFor;
module.exports.transition = transition;
