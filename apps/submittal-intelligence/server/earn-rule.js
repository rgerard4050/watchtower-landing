'use strict';

const { AppError } = require('./errors');

const EARN_RULE_VERSION = 'v1';
const MORROW_SHARE_BPS = 2000;
const MORROW_WALLET_ADDRESS = '0xe0ce5435667eb48ac643fbca061061f00a4df95c';
const WALLET_MODE = 'server';
const TRADING_MODE = 'guard';
const WALLET_TOKENS = Object.freeze(['ETH', 'USDC', 'WTWR']);
const FUNDS_MOVED = false;

function integerCents(value, label) {
  const amount = Number(value);
  if (!Number.isInteger(amount) || amount < 0) {
    throw new AppError(400, 'INVALID_EARN_AMOUNT', `${label} must be a non-negative integer cent amount.`);
  }
  return amount;
}

function shareCents(netCents) {
  return Math.floor((integerCents(netCents, 'Net payment') * MORROW_SHARE_BPS) / 10000);
}

function nowIso() {
  return new Date().toISOString();
}

function baseEvent(type, extra) {
  return {
    type,
    version: EARN_RULE_VERSION,
    beneficiary_wallet: MORROW_WALLET_ADDRESS,
    funds_moved: FUNDS_MOVED,
    settlement: 'attribution_only',
    created_at: nowIso(),
    ...extra,
  };
}

class AttributionLedger {
  constructor() {
    this.events = [];
  }

  append(event) {
    const record = { id: `earn_${this.events.length + 1}`, ...event };
    this.events.push(record);
    return record;
  }

  find(predicate) {
    return this.events.find(predicate) || null;
  }

  snapshot() {
    return this.events.map((event) => ({ ...event }));
  }

  reset() {
    this.events.length = 0;
  }

  attributedTotalCents() {
    return this.events.reduce((sum, event) => sum + Number(event.attributed_cents || 0), 0);
  }
}

const defaultLedger = new AttributionLedger();

function getLedger() {
  return defaultLedger;
}

function resetLedger(ledger = defaultLedger) {
  ledger.reset();
  return ledger;
}

function recordFreeDiagnostic(input = {}, ledger = defaultLedger) {
  const event = baseEvent('free_diagnostic', {
    request_id: String(input.requestId || ''),
    source: String(input.source || 'diagnostic'),
    gross_cents: 0,
    fee_cents: 0,
    net_cents: 0,
    attributed_cents: 0,
    charged: false,
  });
  return ledger.append(event);
}

function recordPaidCorrection(input = {}, ledger = defaultLedger) {
  const paymentId = String(input.paymentId || '');
  if (!paymentId) throw new AppError(400, 'INVALID_PAYMENT_ID', 'A payment id is required.');
  const existing = ledger.find((event) => event.type === 'paid_correction' && event.payment_id === paymentId);
  if (existing) return existing;
  const grossCents = integerCents(input.grossCents, 'Gross payment');
  const feeCents = integerCents(input.feeCents || 0, 'Fee');
  if (feeCents > grossCents) {
    throw new AppError(400, 'INVALID_EARN_AMOUNT', 'Fee cannot exceed gross payment.');
  }
  const netCents = grossCents - feeCents;
  return ledger.append(baseEvent('paid_correction', {
    payment_id: paymentId,
    payment_intent: String(input.paymentIntent || ''),
    request_id: String(input.requestId || ''),
    gross_cents: grossCents,
    fee_cents: feeCents,
    net_cents: netCents,
    share_bps: MORROW_SHARE_BPS,
    attributed_cents: shareCents(netCents),
    charged: true,
  }));
}

function recordVerifiedReferral(input = {}, ledger = defaultLedger) {
  const referralId = String(input.referralId || '');
  if (!referralId) throw new AppError(400, 'INVALID_REFERRAL_ID', 'A referral id is required.');
  const existing = ledger.find((event) => event.type === 'verified_referral' && event.referral_id === referralId);
  if (existing) return existing;
  return ledger.append(baseEvent('verified_referral', {
    referral_id: referralId,
    payment_id: String(input.paymentId || ''),
    referrer: String(input.referrerPlaceholder || 'pending_referrer'),
    referred: String(input.referredPlaceholder || 'pending_referred'),
    attributed_cents: 0,
    share_bps: null,
    placeholder: true,
  }));
}

function findPaidCorrection(ledger, paymentId) {
  const id = String(paymentId || '');
  return ledger.find((event) => (
    event.type === 'paid_correction'
    && (event.payment_id === id || event.payment_intent === id)
  ));
}

function recordRefund(input = {}, ledger = defaultLedger) {
  const paymentId = String(input.paymentId || '');
  const refundId = String(input.refundId || '');
  if (!paymentId || !refundId) {
    throw new AppError(400, 'INVALID_REFUND', 'Payment id and refund id are required.');
  }
  const existing = ledger.find((event) => event.type === 'refund_reversal' && event.refund_id === refundId);
  if (existing) return existing;

  const refundedCents = integerCents(input.refundedCents, 'Refunded amount');
  const original = findPaidCorrection(ledger, paymentId);
  if (!original) {
    return ledger.append(baseEvent('refund_reversal', {
      payment_id: paymentId,
      refund_id: refundId,
      refunded_cents: refundedCents,
      attributed_cents: 0,
      reversed_cents: 0,
      note: 'no_matching_attribution',
    }));
  }

  const alreadyReversed = ledger.events
    .filter((event) => event.type === 'refund_reversal' && (
      event.payment_id === original.payment_id || event.payment_id === original.payment_intent
    ))
    .reduce((sum, event) => sum + Number(event.reversed_cents || 0), 0);
  const remaining = original.attributed_cents - alreadyReversed;
  const reverse = refundedCents >= original.gross_cents
    ? remaining
    : Math.min(remaining, Math.floor((original.attributed_cents * refundedCents) / original.gross_cents));

  return ledger.append(baseEvent('refund_reversal', {
    payment_id: original.payment_id,
    refund_id: refundId,
    refunded_cents: refundedCents,
    attributed_cents: -reverse,
    reversed_cents: reverse,
  }));
}

function applyStripeRefund(event, ledger = defaultLedger) {
  const type = String(event && event.type || '');
  if (!['charge.refunded', 'refund.created', 'charge.refund.updated'].includes(type)) {
    return null;
  }
  const object = event.data && event.data.object || {};
  const refundId = String(object.object === 'refund' ? object.id : (object.refunds && object.refunds.data && object.refunds.data[0] && object.refunds.data[0].id) || object.id || '');
  const paymentId = String(
    (object.metadata && (object.metadata.checkout_session_id || object.metadata.payment_id))
    || object.payment_intent
    || '',
  );
  const refundedCents = Number(
    object.object === 'refund' ? object.amount : object.amount_refunded,
  );
  if (!paymentId || !refundId || !Number.isInteger(refundedCents)) return null;
  return recordRefund({ paymentId, refundId, refundedCents }, ledger);
}

function walletCard() {
  return {
    address: MORROW_WALLET_ADDRESS,
    wallet_mode: WALLET_MODE,
    trading_mode: TRADING_MODE,
    read_only: true,
    spending_enabled: false,
    transfer_enabled: false,
    swap_enabled: false,
    approval_enabled: false,
    tokens: WALLET_TOKENS.map((symbol) => ({ symbol, display: '—' })),
  };
}

function earnSnapshot(ledger = defaultLedger) {
  return {
    version: EARN_RULE_VERSION,
    funds_moved: FUNDS_MOVED,
    attributed_cents: ledger.attributedTotalCents(),
    wallet: walletCard(),
    events: ledger.snapshot(),
  };
}

module.exports = {
  AttributionLedger,
  EARN_RULE_VERSION,
  FUNDS_MOVED,
  MORROW_SHARE_BPS,
  MORROW_WALLET_ADDRESS,
  WALLET_TOKENS,
  applyStripeRefund,
  earnSnapshot,
  getLedger,
  recordFreeDiagnostic,
  recordPaidCorrection,
  recordRefund,
  recordVerifiedReferral,
  resetLedger,
  shareCents,
  walletCard,
};
