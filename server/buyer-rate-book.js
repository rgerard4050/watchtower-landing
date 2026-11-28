'use strict';

const { getMaterial } = require('./material-catalog');

function validateBuyerRateTerms(rate, now = Date.now()) {
  if (!rate || typeof rate !== 'object') {
    return { valid: false, reason: 'MISSING_RATE' };
  }
  const required = [
    'rateId',
    'buyerId',
    'materialId',
    'tradeGrade',
    'evidenceReference'
  ];

  if (required.some(key =>
    typeof rate[key] !== 'string' || !rate[key].trim()
  )) {
    return { valid: false, reason: 'INCOMPLETE_RATE' };
  }

  if (!getMaterial(rate.materialId)) {
    return { valid: false, reason: 'UNKNOWN_MATERIAL' };
  }

  if (rate.currency !== 'USD' || rate.unit !== 'lb') {
    return { valid: false, reason: 'UNSUPPORTED_RATE_UNIT' };
  }

  if (!Number.isFinite(rate.pricePerLb) || rate.pricePerLb <= 0) {
    return { valid: false, reason: 'INVALID_PRICE' };
  }

  if (!Number.isFinite(rate.minWeightLb) ||
      !Number.isFinite(rate.maxWeightLb) ||
      rate.minWeightLb < 0 ||
      rate.maxWeightLb <= 0 ||
      rate.maxWeightLb < rate.minWeightLb) {
    return { valid: false, reason: 'INVALID_WEIGHT_LIMITS' };
  }

  const effective = Date.parse(rate.effectiveAt);
  const expires = Date.parse(rate.expiresAt);

  if (!Number.isFinite(now) ||
      !Number.isFinite(effective) ||
      !Number.isFinite(expires) ||
      expires <= effective) {
    return { valid: false, reason: 'INVALID_VALIDITY_WINDOW' };
  }

  if (now < effective) {
    return { valid: false, reason: 'RATE_NOT_EFFECTIVE' };
  }

  if (now >= expires) {
    return { valid: false, reason: 'RATE_EXPIRED' };
  }

  return { valid: true, reason: 'VALIDATED_RATE' };
}

function validateBuyerRate(rate, now = Date.now()) {
  if (!rate || typeof rate !== 'object') return { valid: false, reason: 'MISSING_RATE' };
  if (rate.sourceType === 'published_reference') return { valid: false, reason: 'REFERENCE_RATE_ONLY' };
  if (rate.sourceType === 'import_candidate') return { valid: false, reason: 'IMPORT_REVIEW_REQUIRED' };
  if (typeof rate.verifiedBy !== 'string' || !rate.verifiedBy.trim()) {
    return { valid: false, reason: 'INCOMPLETE_RATE' };
  }
  if (rate.verified !== true || rate.active !== true) {
    return { valid: false, reason: 'UNVERIFIED_OR_INACTIVE_RATE' };
  }
  return validateBuyerRateTerms(rate, now);
}

module.exports = { validateBuyerRate, validateBuyerRateTerms };
