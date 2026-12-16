'use strict';

const Stripe = require('stripe');
const { getSupabaseConfig } = require('./supabase-config');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TIERS = new Set(['Signal', 'Enforcer', 'Sentinel']);
const INTERVALS = new Set(['monthly', 'annual']);
const ADDONS = new Set(['boost', 'featured']);
const PRICE_ENV_VARS = {
  Signal: { monthly: 'STRIPE_PRICE_SIGNAL_MONTHLY', annual: 'STRIPE_PRICE_SIGNAL_ANNUAL' },
  Enforcer: { monthly: 'STRIPE_PRICE_ENFORCER_MONTHLY', annual: 'STRIPE_PRICE_ENFORCER_ANNUAL' },
  Sentinel: { monthly: 'STRIPE_PRICE_SENTINEL_MONTHLY', annual: 'STRIPE_PRICE_SENTINEL_ANNUAL' },
};
const ADDON_ENV_VARS = {
  boost: 'STRIPE_PRICE_AD_BOOST',
  featured: 'STRIPE_PRICE_AD_FEATURED',
};

function bearer(req) {
  return /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ''))?.[1] || null;
}

function serviceHeaders(key, prefer = 'return=representation') {
  return {
    apikey: key,
    ...(!key.startsWith('sb_secret_') ? { Authorization: `Bearer ${key}` } : {}),
    'Content-Type': 'application/json',
    Prefer: prefer,
  };
}

function checkoutOrigin() {
  const configured = String(process.env.WATCHTOWER_SITE_URL || '').trim();
  const vercel = String(process.env.VERCEL_URL || '').trim();
  const candidate = configured || (vercel ? `https://${vercel}` : '');
  if (!candidate) throw new Error('Missing WATCHTOWER_SITE_URL or VERCEL_URL.');
  const origin = new URL(candidate);
  if (origin.protocol !== 'https:' && origin.hostname !== 'localhost') {
    throw new Error('Checkout return URL must use HTTPS.');
  }
  return origin.origin;
}

async function getAuthedUser(token, config) {
  if (!token) return null;
  const response = await fetch(`${config.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: config.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` },
  });
  return response.ok ? response.json() : null;
}

async function serviceRequest(config, path, options = {}) {
  return fetch(`${config.SUPABASE_URL}/rest/v1/${path}`, {
    ...options,
    headers: {
      ...serviceHeaders(config.SUPABASE_SERVICE_ROLE_KEY, options.prefer),
      ...(options.headers || {}),
    },
  });
}

module.exports = async function createBusinessCheckout(req, res) {
  const { billingTestAllowed, denyPilotRoute } = require('./pilot-isolation');
  if (!billingTestAllowed(process.env)) return denyPilotRoute(req, res);
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  if (!process.env.STRIPE_SECRET_KEY) return res.status(500).json({ error: 'Stripe checkout is not configured.' });

  let config;
  let body;
  try {
    config = getSupabaseConfig();
    body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  } catch (error) {
    return res.status(error instanceof SyntaxError ? 400 : 500).json({ error: error instanceof SyntaxError ? 'Invalid JSON.' : 'Business checkout configuration is unavailable.' });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) return res.status(400).json({ error: 'Invalid request body.' });
  const { tier, interval } = body;
  const idempotencyKey = String(req.headers['idempotency-key'] || body.idempotencyKey || '');
  if (!TIERS.has(tier) || !INTERVALS.has(interval) || !UUID_PATTERN.test(idempotencyKey)) {
    return res.status(422).json({ error: 'A valid tier, interval, and idempotency key are required.' });
  }
  if (body.addons !== undefined && !Array.isArray(body.addons)) return res.status(422).json({ error: 'Invalid add-ons.' });
  const selectedAddons = [...new Set(body.addons || [])].sort();
  if (selectedAddons.some((addon) => !ADDONS.has(addon))) {
    return res.status(422).json({ error: 'An unsupported add-on was requested.' });
  }

  const priceNames = [PRICE_ENV_VARS[tier][interval], ...selectedAddons.map((addon) => ADDON_ENV_VARS[addon])];
  const missing = priceNames.filter((name) => !process.env[name]);
  if (missing.length) return res.status(503).json({ error: 'The selected checkout is not configured.' });

  let origin;
  try {
    origin = checkoutOrigin();
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }

  let user;
  let reservation;
  try {
    user = await getAuthedUser(bearer(req), config);
    if (!user?.id) return res.status(401).json({ error: 'Not signed in.' });
    const reserved = await serviceRequest(config, 'rpc/reserve_business_checkout', {
      method: 'POST',
      body: JSON.stringify({
        p_auth_id: user.id,
        p_request: { tier, interval, addons: selectedAddons, prices: priceNames.map(name => process.env[name]).sort() },
      }),
    });
    if (!reserved.ok) return res.status(503).json({ error: 'Business checkout storage is unavailable.' });
    reservation = await reserved.json();
  } catch {
    return res.status(503).json({ error: 'Business checkout storage is unavailable.' });
  }
  if (reservation?.status === 'missing') return res.status(409).json({ error: 'Complete the business profile before checkout.' });
  if (reservation?.status === 'blocked') return res.status(409).json({ error: 'Existing billing must be reconciled before starting another subscription.' });
  if (reservation?.status === 'conflict') return res.status(409).json({ error: 'A different checkout is already reserved.' });
  if (reservation?.status === 'reconcile') return res.status(409).json({ error: 'The previous checkout must be reconciled before retrying.' });
  if (reservation?.status !== 'reserved' || !UUID_PATTERN.test(String(reservation.business_id)) ||
      !UUID_PATTERN.test(String(reservation.attempt_id)) || !Number.isSafeInteger(reservation.expires_at)) {
    return res.status(503).json({ error: 'Invalid business checkout reservation.' });
  }

  const metadata = {
    business_id: reservation.business_id,
    billing_scope: 'watchtower_business_v1',
    checkout_attempt_id: reservation.attempt_id,
    auth_user_id: user.id,
    tier,
    interval,
    addons: selectedAddons.join(','),
  };
  try {
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: reservation.customer_id || undefined,
      customer_email: reservation.customer_id ? undefined : user.email,
      client_reference_id: reservation.business_id,
      expires_at: reservation.expires_at,
      line_items: priceNames.map((name) => ({ price: process.env[name], quantity: 1 })),
      success_url: `${origin}/business.html?checkout=returned&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/business.html?checkout=cancelled`,
      metadata,
      subscription_data: { metadata },
    }, { idempotencyKey: `business-checkout-${reservation.business_id}-${reservation.attempt_id}` });
    if (!session?.url) throw new Error('Stripe returned no Checkout URL.');
    return res.status(200).json({ url: session.url });
  } catch (error) {
    console.error('Business checkout creation failed.');
    return res.status(502).json({ error: 'Could not start checkout.' });
  }
};
