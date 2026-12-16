'use strict';

const Stripe = require('stripe');
const { getSupabaseConfig } = require('./supabase-config');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PURCHASED_TIERS = new Set(['Signal', 'Enforcer', 'Sentinel']);



async function buffer(readable) {
  const chunks = [];
  let size = 0;
  for await (const chunk of readable) {
    size += Buffer.byteLength(chunk);
    if (size > 1024 * 1024) throw new Error('Webhook too large.');
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks);
}

function serviceHeaders(key, prefer = 'return=representation') {
  return {
    apikey: key,
    ...(!key.startsWith('sb_secret_') ? { Authorization: `Bearer ${key}` } : {}),
    'Content-Type': 'application/json',
    Prefer: prefer,
  };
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

async function applyEvent(config, event, businessId, customerId, subscriptionId, patch) {
  const response = await serviceRequest(config, 'rpc/apply_business_billing_event', {
    method: 'POST',
    body: JSON.stringify({
      p_event_id: event.id, p_event_type: event.type, p_created: event.created,
      p_business_id: businessId, p_customer_id: customerId,
      p_subscription_id: subscriptionId, p_patch: patch
    }),
  });
  if (!response.ok) throw new Error('Atomic billing update failed.');
  const result = await response.json();
  if (!['applied', 'duplicate', 'stale', 'ignored'].includes(result)) {
    throw new Error('Unexpected billing update result.');
  }
  return result;
}

function businessIdFrom(session) {
  const id = session?.metadata?.business_id;
  return UUID_PATTERN.test(String(id || '')) ? id : null;
}

function verifiedTier(metadata) {
  return PURCHASED_TIERS.has(metadata?.tier) ? metadata.tier : null;
}

async function currentSubscription(stripe, id, customer) {
  const subscription = await stripe.subscriptions.retrieve(id, { expand: ['latest_invoice'] });
  if (subscription?.id !== id || subscription.customer !== customer) throw new Error('Subscription identity mismatch.');
  return subscription;
}
function subscriptionPrices(subscription) {
  const items = subscription.items?.data;
  if (!Array.isArray(items) || !items.length || subscription.items.has_more ||
      items.some(item => item.quantity !== 1 || typeof item.price?.id !== 'string')) {
    throw new Error('Subscription price evidence is incomplete.');
  }
  return items.map(item => item.price.id).sort();
}
function latestInvoiceId(subscription) {
  return typeof subscription.latest_invoice === 'string' ? subscription.latest_invoice : subscription.latest_invoice?.id;
}
async function linkedSubscription(config, customer, subscription) {
  const response = await serviceRequest(config, `businesses?stripe_customer_id=eq.${encodeURIComponent(customer)}&stripe_subscription_id=eq.${encodeURIComponent(subscription)}&select=id`);
  if (!response.ok) throw new Error('Business billing lookup failed.');
  const rows = await response.json();
  if (!Array.isArray(rows) || rows.length > 1) throw new Error('Ambiguous subscription link.');
  return rows.length === 1;
}
async function handleEvent(config, event, stripe) {
  const object = event.data.object;
  const metadata = object.metadata || {};
  const businessId = businessIdFrom(object);
  const customer = typeof object.customer === 'string' ? object.customer : null;
  const subscription = typeof object.subscription === 'string' ? object.subscription
    : object.parent?.subscription_details?.subscription || null;
  const tier = verifiedTier(metadata);
  const addons = String(metadata.addons || '').split(',').filter(Boolean);
  const attempt = metadata.checkout_attempt_id || null;
  if (attempt && !UUID_PATTERN.test(attempt)) throw new Error('Invalid checkout attempt metadata.');
  switch (event.type) {
    case 'checkout.session.expired':
      if (object.mode !== 'subscription' || !businessId || !attempt || metadata.billing_scope !== 'watchtower_business_v1') return 'ignored';
      return applyEvent(config,event,businessId,null,null,{kind:'expired',attempt_id:attempt,session_id:object.id});
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
    case 'checkout.session.async_payment_failed': {
      // Legacy sessions are deliberately not auto-entitled by this recovery handler.
      if (object.mode !== 'subscription' || !businessId || !tier || !attempt ||
          metadata.billing_scope !== 'watchtower_business_v1') return 'ignored';
      if (!customer || !subscription || !object.id || !['monthly','annual'].includes(metadata.interval) ||
          addons.some(a => !['boost','featured'].includes(a))) throw new Error('Invalid business checkout metadata.');
      const failed = event.type === 'checkout.session.async_payment_failed';
      if (event.type === 'checkout.session.async_payment_succeeded' && object.payment_status !== 'paid') {
        throw new Error('Async payment success is not confirmed paid.');
      }
      const paid = !failed && object.payment_status === 'paid';
      const current = await currentSubscription(stripe,subscription,customer);
      if (current.metadata?.business_id !== businessId || current.metadata?.checkout_attempt_id !== attempt ||
          current.metadata?.tier !== tier || current.metadata?.interval !== metadata.interval ||
          current.metadata?.addons !== metadata.addons || current.metadata?.billing_scope !== 'watchtower_business_v1') {
        throw new Error('Purchased subscription metadata mismatch.');
      }
      const prices = subscriptionPrices(current);
      const canceled = current.status === 'canceled';
      if (paid && !canceled && (current.status !== 'active' || current.latest_invoice?.status !== 'paid')) {
        throw new Error('Current subscription is not verified paid and active.');
      }
      return applyEvent(config,event,businessId,customer,subscription,{
        kind:'checkout',session_id:object.id,attempt_id:attempt,purchased_tier:tier,
        purchased_interval:metadata.interval,purchased_addons:addons,purchased_prices:prices,
        status:canceled?'canceled':failed?'payment_failed':paid?'active':'payment_pending',paid:paid&&!canceled
      });
    }
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      if (!customer || !object.id) return 'ignored';
      const status = event.type === 'customer.subscription.deleted' ? 'canceled' : object.status;
      // A subscription state alone is not proof of payment.
      if (['active','trialing'].includes(status)) return 'ignored';
      if (!['canceled','past_due','unpaid','paused','incomplete','incomplete_expired'].includes(status)) return 'ignored';
      if (!await linkedSubscription(config,customer,object.id)) return 'ignored';
      if (event.type !== 'customer.subscription.deleted') {
        const current = await currentSubscription(stripe,object.id,customer);
        if (current.status !== status) return 'ignored';
      }
      return applyEvent(config,event,null,customer,object.id,{kind:'status',status,paid:false});
    }
    case 'invoice.payment_failed':
    case 'invoice.payment_succeeded': {
      if (!customer || !subscription || !object.id || !await linkedSubscription(config,customer,subscription)) return 'ignored';
      const current = await currentSubscription(stripe,subscription,customer);
      if (latestInvoiceId(current) !== object.id || current.status === 'canceled') return 'ignored';
      const paid = event.type === 'invoice.payment_succeeded';
      // invoice.paid alone includes manual/out-of-band payments; do not use it to grant access.
      if (paid && (object.status !== 'paid' || !Number.isSafeInteger(object.amount_paid) || object.amount_paid <= 0)) return 'ignored';
      if (paid && (current.status !== 'active' || current.latest_invoice?.status !== 'paid')) throw new Error('Current paid invoice is not confirmed active.');
      if (!paid && current.latest_invoice?.status === 'paid') return 'ignored';
      return applyEvent(config,event,null,customer,subscription,{kind:'invoice',status:paid?'active':'past_due',paid,...(paid?{purchased_prices:subscriptionPrices(current)}:{})});
    }
    default: return 'ignored';
  }
}

module.exports = async function stripeWebhook(req, res) {
  const { billingTestAllowed, denyPilotRoute } = require('./pilot-isolation');
  if (!billingTestAllowed(process.env)) return denyPilotRoute(req, res);
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  if (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_WEBHOOK_SECRET) {
    return res.status(500).json({ error: 'Stripe webhook is not configured.' });
  }

  let config;
  try {
    config = getSupabaseConfig();
  } catch {
    return res.status(500).json({ error: 'Webhook database configuration is unavailable.' });
  }

  let event;
  let stripe;
  try {
    stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    event = stripe.webhooks.constructEvent(
      await buffer(req),
      req.headers['stripe-signature'],
      process.env.STRIPE_WEBHOOK_SECRET,
    );
  } catch (error) {
    console.error('Stripe webhook signature verification failed.');
    return res.status(400).json({ error: 'Invalid webhook signature.' });
  }

  if (event.livemode !== false) return res.status(400).json({ error: 'Test events only.' });
  try {
    const result = await handleEvent(config,event,stripe);
    return res.status(200).json({ received: true, ...(result === 'duplicate' ? { duplicate:true } : {}), result });
  } catch (error) {
    console.error('Stripe webhook handling failed.');
    return res.status(500).json({ error: 'Webhook handling failed.' });
  }
};

module.exports.config = { api: { bodyParser: false } };
