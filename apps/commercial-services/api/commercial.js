const {createHash, randomBytes} = require('node:crypto');
const STAGING = 'https://mxfpeayghriqoctjzqlz.supabase.co';
const OPERATOR_ID = 'ec2c7e60-c705-4306-889a-fcefc1cc382b';
const CALLBACK = '/api/operator-email-callback';
const PROOF = '__Host-oas-operator-proof';
const VERIFIER = '__Host-oas-email-verifier';
const COOKIE_FLAGS = '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=';
const VERIFY_PAGE = '/?view=operator&verify=operator';
const PRICES = Object.freeze({
  'OAS-SVC-049-AUD': 4900,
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
const VERIFIER_PATTERN = /^[\w-]{43}$/;
const CODE_PATTERN = /^[\w-]{20,128}$/;
const OTP_PATTERN = /^\d{6,8}$/;
const COOKIE_TTL = '1800';
const COOKIE = 'oas_commercial_session';

function parseVerifiers(raw) {
  const seen = new Set();
  const list = [];
  for (const part of String(raw || '').split('.')) {
    if (VERIFIER_PATTERN.test(part) && !seen.has(part)) {
      seen.add(part);
      list.push(part);
    }
  }
  return list;
}

function mergeVerifiers(raw, nextVerifier) {
  const list = parseVerifiers(raw).filter(item => item !== nextVerifier);
  list.push(nextVerifier);
  return list.slice(-3).join('.');
}

function extractPkceCode(body) {
  if (typeof body.code === 'string' && CODE_PATTERN.test(body.code.trim())) {
    return body.code.trim();
  }
  if (typeof body.callbackUrl === 'string' && body.callbackUrl.trim()) {
    try {
      const parsed = new URL(body.callbackUrl.trim(), 'https://commercial.invalid');
      const code = parsed.searchParams.get('code')?.trim() || '';
      if (CODE_PATTERN.test(code)) return code;
    } catch {
      return null;
    }
  }
  return null;
}

async function exchangePkceWithVerifiers(authCall, code, verifiers) {
  let lastStatus = 400;
  for (const verifier of [...verifiers].reverse()) {
    const result = await authCall('/auth/v1/token?grant_type=pkce', {
      method: 'POST',
      body: JSON.stringify({auth_code: code, code_verifier: verifier})
    });
    if (result.ok) {
      const data = await result.json();
      return {ok: true, access_token: data.access_token};
    }
    lastStatus = result.status;
  }
  return {ok: false, status: lastStatus};
}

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
      const parsedRequest = new URL(req.url, 'https://commercial.invalid');
      const section = parsedRequest.pathname === CALLBACK ? 'email-callback' : parsedRequest.searchParams.get('resource');
      const authHeader = req.headers.authorization;
      const cookieValue = name => (req.headers.cookie || '').split(';').map(x=>x.trim())
        .find(x=>x.startsWith(name + '='))?.slice(name.length+1);
      const cookieToken = cookieValue(COOKIE);
      const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : cookieToken || cookieValue(PROOF);
      const staffOnly = section === 'orders';
      if (staffOnly && !token) return send(401, {error:'Sign in to view commercial orders.'});
      if (method === 'POST' && !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))
        return send(415, {error:'JSON is required.'});
      const body = req.body;
      if (method === 'POST' && (!body || typeof body !== 'object' || Array.isArray(body) || JSON.stringify(body).length > 8192))
        return send(400, {error:'Invalid request body.'});
      if (section === 'session' && method === 'POST' && body.action === 'logout') {
        res.setHeader('Set-Cookie', [
          COOKIE + '=; Path=/api/commercial; HttpOnly; Secure; SameSite=Strict; Max-Age=0',
          PROOF + '=' + COOKIE_FLAGS + '0',
          VERIFIER + '=' + COOKIE_FLAGS + '0'
        ]);
        return send(200, {signedIn:false});
      }
      const key = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
      if (env.VERCEL_ENV === 'production' || env.SUPABASE_URL !== STAGING || !key)
        return send(503,{error:'Commercial staging storage is unavailable.'});
      const authKey = env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || key;
      const call = (path, opts = {}) => {
        const {apiKey = key, accessToken, headers, ...init} = opts;
        const bearer = accessToken || (apiKey.startsWith('eyJ') ? apiKey : undefined);
        return request(STAGING + path, {
          ...init, headers: {apikey:apiKey, ...(bearer && {Authorization:'Bearer ' + bearer}),
            'Content-Type':'application/json', ...headers}, signal:AbortSignal.timeout(7500)
        });
      };
      const authCall = (path, opts = {}) => call(path, {...opts,apiKey:authKey});
      async function authenticatedUserId(access) {
        const auth = await authCall('/auth/v1/user', {accessToken:access});
        if (!auth.ok) throw new HttpError(401, 'Session expired or invalid.');
        const {id} = await auth.json();
        if (!UUID.test(id)) throw new HttpError(401, 'Session expired or invalid.');
        return id;
      }
      async function verifyExistingOperator(access) {
        const id = await authenticatedUserId(access);
        if (id !== OPERATOR_ID) throw new HttpError(403, 'This is not the designated staging account.');
        const lookup = await call('/rest/v1/operators?select=id&id=eq.' + id);
        if (!lookup.ok) throw new HttpError(503, 'Operator verification is unavailable.');
        const matches = await lookup.json();
        if (matches.length !== 1 || matches[0].id !== id)
          throw new HttpError(403, 'This account is not an existing staging operator.');
        return {verified:true,role:'Watchtower Operator'};
      }
      if (section === 'email-identity' && method === 'GET') {
        const proof = cookieValue(PROOF);
        if (!proof) return send(401,{error:'No verified email session.'});
        return send(200,await verifyExistingOperator(proof));
      }
      if (section === 'email-start' && method === 'POST') {
        if (env.VERCEL_ENV !== 'preview' ||
            !/^watchtower-landing-[a-z0-9-]+-gerard-2859s-projects\.vercel\.app$/.test(env.VERCEL_URL || '') ||
            req.headers.origin !== 'https://' + env.VERCEL_URL)
          throw new HttpError(403,'Use the protected Commercial Services preview.');
        const submitted = bounded(body.email,254).toLowerCase();
        const owner = await call('/auth/v1/admin/users/' + OPERATOR_ID);
        if (!owner.ok) {
          console.warn('Commercial staging operator lookup rejected', {status:owner.status});
          throw new HttpError(503,'Staging operator email verification is unavailable.');
        }
        const existing = await owner.json();
        if (existing.id !== OPERATOR_ID || !existing.email_confirmed_at || existing.email?.toLowerCase() !== submitted)
          throw new HttpError(403,'Enter the existing verified staging operator email.');
        const verifier = randomBytes(32).toString('base64url');
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        const redirect = 'https://' + env.VERCEL_URL + CALLBACK;
        const otp = await authCall('/auth/v1/otp?redirect_to=' + encodeURIComponent(redirect), {
          method:'POST',body:JSON.stringify({email:existing.email,create_user:false,code_challenge:challenge,code_challenge_method:'s256'})
        });
        if (!otp.ok) {
          console.warn('Commercial staging email request rejected', {status:otp.status});
          throw new HttpError(otp.status === 429 ? 429 : 503,
            otp.status === 429 ? 'Email requests are rate-limited. Check your inbox for the latest sign-in email.' : 'Supabase could not send the staging sign-in email.');
        }
        const rollingVerifiers = mergeVerifiers(cookieValue(VERIFIER), verifier);
        res.setHeader('Set-Cookie', VERIFIER+'='+rollingVerifiers+COOKIE_FLAGS+COOKIE_TTL);
        return send(202,{requested:true});
      }
      if (section === 'email-verify' && method === 'POST') {
        const hasToken = typeof body.token === 'string' && body.token.trim().length > 0;
        if (hasToken) {
          const tokenCode = body.token.trim();
          if (!OTP_PATTERN.test(tokenCode))
            throw new HttpError(400, 'Enter the 6-digit verification code from your email.');
          const submitted = bounded(body.email, 254).toLowerCase();
          const owner = await call('/auth/v1/admin/users/' + OPERATOR_ID);
          if (!owner.ok) {
            console.warn('Commercial staging operator lookup rejected', {status:owner.status});
            throw new HttpError(503, 'Staging operator email verification is unavailable.');
          }
          const existing = await owner.json();
          if (existing.id !== OPERATOR_ID || !existing.email_confirmed_at || existing.email?.toLowerCase() !== submitted)
            throw new HttpError(403, 'Enter the existing verified staging operator email.');
          const verifyRes = await authCall('/auth/v1/verify', {
            method: 'POST',
            body: JSON.stringify({email: existing.email, token: tokenCode, type: 'email'})
          });
          if (!verifyRes.ok) {
            console.warn('Commercial staging OTP verification rejected', {status: verifyRes.status});
            throw new HttpError(
              verifyRes.status === 429 ? 429 : 401,
              verifyRes.status === 429
                ? 'Too many verification attempts. Wait a moment before retrying.'
                : 'Verification code is invalid or expired.'
            );
          }
          const {access_token: access} = await verifyRes.json();
          if (!/^[\w.-]+$/.test(access || '')) throw new HttpError(401, 'Verification failed.');
          const verified = await verifyExistingOperator(access);
          res.setHeader('Set-Cookie', PROOF + '=' + access + COOKIE_FLAGS + COOKIE_TTL);
          return send(200, verified);
        }
        const code = extractPkceCode(body);
        if (!code)
          throw new HttpError(400, 'Enter the 6-digit verification code or paste the full sign-in link.');
        const verifiers = parseVerifiers(cookieValue(VERIFIER));
        if (!verifiers.length)
          throw new HttpError(400, 'No pending sign-in request was found in this browser. Request a new code or use password verification.');
        const exchanged = await exchangePkceWithVerifiers(authCall, code, verifiers);
        if (!exchanged.ok) {
          console.warn('Commercial staging same-tab code exchange rejected', {status: exchanged.status});
          throw new HttpError(401, 'This sign-in link is invalid or expired.');
        }
        const access = exchanged.access_token;
        if (!/^[\w.-]+$/.test(access || '')) throw new HttpError(401, 'Verification failed.');
        const verified = await verifyExistingOperator(access);
        res.setHeader('Set-Cookie', [VERIFIER + '=' + COOKIE_FLAGS + '0', PROOF + '=' + access + COOKIE_FLAGS + COOKIE_TTL]);
        return send(200, verified);
      }
      if (section === 'email-callback' && method === 'GET') {
        const redirect = success => {
          res.setHeader('Location', VERIFY_PAGE + (success ? '' : '&email=retry'));
          return res.status(303).end();
        };
        const verifiers = parseVerifiers(cookieValue(VERIFIER));
        const code = parsedRequest.searchParams.get('code');
        const hasVerifier = verifiers.length > 0;
        const hasCode = CODE_PATTERN.test(code || '');
        // A rejected callback may belong to an earlier link. Keep the verifier for the pending attempt.
        if (!hasVerifier || !hasCode) {
          console.warn('Commercial staging callback missing sign-in state', {hasVerifier,hasCode});
          return redirect(false);
        }
        const exchanged = await exchangePkceWithVerifiers(authCall, code, verifiers);
        if (!exchanged.ok) {
          console.warn('Commercial staging code exchange rejected', {status:exchanged.status});
          return redirect(false);
        }
        const access = exchanged.access_token;
        if (!/^[\w.-]+$/.test(access || '')) return redirect(false);
        await verifyExistingOperator(access);
        res.setHeader('Set-Cookie',[VERIFIER+'='+COOKIE_FLAGS+'0',PROOF+'='+access+COOKIE_FLAGS+COOKIE_TTL]);
        return redirect(true);
      }
      async function staff(access) {
        const id = await authenticatedUserId(access);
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
        const login = await authCall('/auth/v1/token?grant_type=password', {method:'POST',body:JSON.stringify({email,password})});
        if (!login.ok) throw new HttpError(401, 'Sign-in failed.');
        const session = await login.json();
        if (!/^[\w.-]+$/.test(session.access_token || '')) throw new HttpError(401, 'Sign-in failed.');
        if (body.action === 'verify_existing_operator') {
          const verified = await verifyExistingOperator(session.access_token);
          const proofTtl = String(Math.min(Number(COOKIE_TTL), Number(session.expires_in) || Number(COOKIE_TTL)));
          res.setHeader('Set-Cookie', PROOF + '=' + session.access_token + COOKIE_FLAGS + proofTtl);
          return send(200, verified);
        }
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

// Local operator triage only. No order, contact details or state transition.
module.exports.reviewWebsiteEvidence = function (findings, sourceRows, checks = []) {
  const sku = 'OAS-SVC-049-AUD';
  if (PRICES[sku] !== 4900) throw new Error('Audit price requires review');
  const seen = new Set();
  const queue = [];
  for (const item of findings) {
    if (!item.identity || !item.category || item.duplicate ||
        !/^[a-f0-9-]{36}$/.test(item.id) || item.site === 'publisher_match') continue;
    queue.push({ref:item.id,reason:'verify_domain'});
  }
  for (const row of sourceRows) {
    if (!row.active || !row.registration || !row.missing ||
        !/^BIZ-[0-9]{3,5}$/.test(row.ref) || seen.has(row.registration)) continue;
    seen.add(row.registration);
    queue.push({ref:row.ref,reason:'verify_domain'});
  }
  for (const item of queue) {
    const evidence = checks.find(x => x.ref === item.ref);
    if (!evidence || !/^([a-z0-9-]+\.)+[a-z]{2,24}$/.test(evidence.host) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(evidence.checked)) continue;
    item.host = evidence.host;
    item.checked = evidence.checked;
    item.disposition = evidence.status === 200 && evidence.cityMatch === true
      ? 'website_found' : 'access_unconfirmed';
  }
  return {sku,queue,qualified:false};
};
