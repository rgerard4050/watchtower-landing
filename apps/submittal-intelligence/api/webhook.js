'use strict';

const crypto = require('node:crypto');
const { randomUUID } = require('node:crypto');
const { AppError } = require('../server/errors');
const { applyStripeRefund, getLedger } = require('../server/earn-rule');

function parseStripeSignature(header) {
  const parts = String(header || '').split(',').map((part) => part.trim().split('='));
  const timestamp = parts.find((part) => part[0] === 't');
  const signature = parts.find((part) => part[0] === 'v1');
  if (!timestamp || !signature) {
    throw new AppError(400, 'INVALID_WEBHOOK_SIGNATURE', 'Stripe signature header is missing.');
  }
  return { timestamp: timestamp[1], signature: signature[1] };
}

function verifyStripeSignature(rawBody, header, secret) {
  const { timestamp, signature } = parseStripeSignature(header);
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');
  const expectedBuffer = Buffer.from(expected, 'hex');
  const actualBuffer = Buffer.from(signature, 'hex');
  if (expectedBuffer.length !== actualBuffer.length || !crypto.timingSafeEqual(expectedBuffer, actualBuffer)) {
    throw new AppError(400, 'INVALID_WEBHOOK_SIGNATURE', 'Stripe signature could not be verified.');
  }
}

function parseBody(value) {
  if (value && typeof value === 'object') return value;
  try {
    return JSON.parse(String(value || ''));
  } catch {
    throw new AppError(400, 'INVALID_JSON', 'The webhook body is not valid JSON.');
  }
}

module.exports = async function webhookHandler(req, res) {
  const requestId = randomUUID();
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED', request_id: requestId });
  }
  const secret = String(process.env.STRIPE_WEBHOOK_SECRET || '');
  if (!secret) {
    return res.status(503).json({
      error: 'Refund webhook is not configured.',
      code: 'WEBHOOK_NOT_CONFIGURED',
      request_id: requestId,
    });
  }
  try {
    const rawBody = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
    verifyStripeSignature(rawBody, req.headers && (req.headers['stripe-signature'] || req.headers['Stripe-Signature']), secret);
    const event = parseBody(req.body);
    const recorded = applyStripeRefund(event, getLedger());
    return res.status(200).json({
      received: true,
      funds_moved: false,
      request_id: requestId,
      earn: recorded,
    });
  } catch (error) {
    const known = error instanceof AppError;
    if (!known) console.error('[submittal-webhook] unexpected failure', { requestId, error: String(error) });
    return res.status(known ? error.status : 500).json({
      error: known ? error.message : 'The webhook could not be processed.',
      code: known ? error.code : 'INTERNAL_ERROR',
      request_id: requestId,
    });
  }
};
