'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const test = require('node:test');

const earnHandler = require('../api/earn');
const webhookHandler = require('../api/webhook');
const { localDemoHandler } = require('../server/local-demo');
const {
  AttributionLedger,
  FUNDS_MOVED,
  MORROW_SHARE_BPS,
  MORROW_WALLET_ADDRESS,
  WALLET_TOKENS,
  applyStripeRefund,
  earnSnapshot,
  recordFreeDiagnostic,
  recordPaidCorrection,
  recordRefund,
  recordVerifiedReferral,
  resetLedger,
  shareCents,
  walletCard,
} = require('../server/earn-rule');

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

function assertNoFundMovement(event) {
  assert.equal(event.funds_moved, false);
  assert.equal(event.settlement, 'attribution_only');
  assert.equal(event.beneficiary_wallet, MORROW_WALLET_ADDRESS);
}

test.beforeEach(() => {
  resetLedger();
});

test('free diagnostic logs a no-charge event and does not move funds', () => {
  const ledger = new AttributionLedger();
  const event = recordFreeDiagnostic({ requestId: 'req-1', source: 'sample' }, ledger);
  assert.equal(event.type, 'free_diagnostic');
  assert.equal(event.charged, false);
  assert.equal(event.attributed_cents, 0);
  assert.equal(event.gross_cents, 0);
  assertNoFundMovement(event);
});

test('paid correction attributes 20% of net payment without moving funds', () => {
  const ledger = new AttributionLedger();
  const event = recordPaidCorrection({
    paymentId: 'cs_test_paid_123',
    grossCents: 4900,
    feeCents: 172,
    requestId: 'req-2',
  }, ledger);
  assert.equal(MORROW_SHARE_BPS, 2000);
  assert.equal(event.net_cents, 4728);
  assert.equal(event.attributed_cents, 945);
  assert.equal(shareCents(4728), 945);
  assert.equal(event.charged, true);
  assertNoFundMovement(event);
  assert.equal(recordPaidCorrection({
    paymentId: 'cs_test_paid_123',
    grossCents: 4900,
    feeCents: 172,
  }, ledger).id, event.id);
  assert.equal(ledger.events.length, 1);
});

test('verified referral records placeholders and does not move funds', () => {
  const ledger = new AttributionLedger();
  const event = recordVerifiedReferral({
    referralId: 'ref-77',
    paymentId: 'cs_test_paid_123',
    referrerPlaceholder: 'pending_referrer',
    referredPlaceholder: 'pending_referred',
  }, ledger);
  assert.equal(event.type, 'verified_referral');
  assert.equal(event.placeholder, true);
  assert.equal(event.attributed_cents, 0);
  assert.equal(event.referrer, 'pending_referrer');
  assert.equal(event.referred, 'pending_referred');
  assertNoFundMovement(event);
});

test('refunds reverse matching attribution, including remainder on full refund', () => {
  const ledger = new AttributionLedger();
  recordPaidCorrection({ paymentId: 'cs_test_paid_123', grossCents: 4900, feeCents: 0 }, ledger);
  assert.equal(ledger.attributedTotalCents(), 980);

  const partial = recordRefund({
    paymentId: 'cs_test_paid_123',
    refundId: 're_partial',
    refundedCents: 2450,
  }, ledger);
  assert.equal(partial.reversed_cents, 490);
  assert.equal(partial.attributed_cents, -490);
  assertNoFundMovement(partial);
  assert.equal(ledger.attributedTotalCents(), 490);

  const full = recordRefund({
    paymentId: 'cs_test_paid_123',
    refundId: 're_full',
    refundedCents: 4900,
  }, ledger);
  assert.equal(full.reversed_cents, 490);
  assert.equal(ledger.attributedTotalCents(), 0);
  assert.equal(recordRefund({
    paymentId: 'cs_test_paid_123',
    refundId: 're_full',
    refundedCents: 4900,
  }, ledger).id, full.id);
});

test('Stripe refund events reverse attribution by checkout session or payment intent', () => {
  const ledger = new AttributionLedger();
  recordPaidCorrection({
    paymentId: 'cs_test_paid_123',
    paymentIntent: 'pi_test_1',
    grossCents: 4900,
    feeCents: 0,
  }, ledger);
  const recorded = applyStripeRefund({
    type: 'charge.refunded',
    data: {
      object: {
        id: 'ch_1',
        amount_refunded: 4900,
        payment_intent: 'pi_test_1',
        metadata: { checkout_session_id: 'cs_test_paid_123' },
        refunds: { data: [{ id: 're_1' }] },
      },
    },
  }, ledger);
  assert.equal(recorded.reversed_cents, 980);
  assert.equal(ledger.attributedTotalCents(), 0);
  assert.equal(applyStripeRefund({ type: 'customer.updated', data: { object: {} } }, ledger), null);
});

test('local demo handler logs a free diagnostic earn event', async () => {
  const res = createRes();
  await localDemoHandler({ method: 'POST', body: JSON.stringify({ use_sample_pair: true }) }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.local_only, true);
  assert.equal(res.body.earn.type, 'free_diagnostic');
  assert.equal(res.body.earn.charged, false);
  assert.equal(res.body.earn.attributed_cents, 0);
  assert.equal(res.body.earn.funds_moved, false);
});

test('earn API is read-only and wallet card is ETH / USDC / WTWR only', async () => {
  recordPaidCorrection({ paymentId: 'cs_test_paid_123', grossCents: 4900, feeCents: 172 });
  const res = createRes();
  await earnHandler({ method: 'GET' }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.funds_moved, false);
  assert.equal(res.body.attributed_cents, 945);
  assert.deepEqual(res.body.wallet.tokens.map((token) => token.symbol), ['ETH', 'USDC', 'WTWR']);
  assert.equal(res.body.wallet.read_only, true);
  assert.equal(res.body.wallet.spending_enabled, false);
  assert.equal(res.body.wallet.transfer_enabled, false);
  assert.equal(res.body.wallet.swap_enabled, false);
  assert.equal(res.body.wallet.approval_enabled, false);
  const serialized = JSON.stringify(res.body);
  assert.equal(serialized.includes('G@'), false);
  assert.equal(serialized.includes('G2'), false);

  const denied = createRes();
  await earnHandler({ method: 'POST' }, denied);
  assert.equal(denied.statusCode, 405);
});

test('wallet card helpers reject G@ / G2 and keep Guard Mode read-only', () => {
  const card = walletCard();
  assert.equal(card.address, '0xe0ce5435667eb48ac643fbca061061f00a4df95c');
  assert.equal(card.wallet_mode, 'server');
  assert.equal(card.trading_mode, 'guard');
  assert.deepEqual(WALLET_TOKENS, ['ETH', 'USDC', 'WTWR']);
  assert.equal(FUNDS_MOVED, false);
  assert.equal(JSON.stringify(card).includes('G@'), false);
  assert.equal(JSON.stringify(card).includes('G2'), false);
  assert.equal(card.transfer_enabled, false);
});

test('public page keeps a read-only ETH / USDC / WTWR wallet card', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  assert.match(html, /0xe0ce5435667eb48ac643fbca061061f00a4df95c/);
  assert.match(html, />ETH</);
  assert.match(html, />USDC</);
  assert.match(html, />WTWR</);
  assert.match(html, /Guard Mode/);
  assert.equal(html.includes('G@'), false);
  assert.doesNotMatch(html, />\s*G2\s*</);
  assert.doesNotMatch(html, /<(button|a)[^>]*>[^<]*(SWAP|TRANSFER|APPROVE)/i);
});

test('refund webhook verifies Stripe signatures and does not move funds', async () => {
  const original = process.env.STRIPE_WEBHOOK_SECRET;
  try {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    const missing = createRes();
    await webhookHandler({ method: 'POST', body: '{}', headers: {} }, missing);
    assert.equal(missing.statusCode, 503);
    assert.equal(missing.body.code, 'WEBHOOK_NOT_CONFIGURED');

    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    recordPaidCorrection({ paymentId: 'cs_test_paid_123', grossCents: 4900, feeCents: 0 });
    const payload = JSON.stringify({
      type: 'refund.created',
      data: {
        object: {
          object: 'refund',
          id: 're_signed',
          amount: 4900,
          metadata: { checkout_session_id: 'cs_test_paid_123' },
        },
      },
    });
    const timestamp = '1700000000';
    const signature = crypto
      .createHmac('sha256', 'whsec_test')
      .update(`${timestamp}.${payload}`, 'utf8')
      .digest('hex');
    const res = createRes();
    await webhookHandler({
      method: 'POST',
      body: payload,
      headers: { 'stripe-signature': `t=${timestamp},v1=${signature}` },
    }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.funds_moved, false);
    assert.equal(res.body.earn.reversed_cents, 980);
  } finally {
    if (original === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = original;
  }
});
