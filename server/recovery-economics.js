'use strict';

const { evaluateMaterial } = require('./material-policy');
const { validateBuyerRate } = require('./buyer-rate-book');

function reject(reason) {
  return {
    eligible: false,
    offerAuthorized: false,
    reason
  };
}

function calculateRecovery(input = {}, now = Date.now()) {
  if (!input || typeof input !== 'object') {
    return reject('INVALID_INPUT');
  }

  const rate = input.buyerRate;
  const validation = validateBuyerRate(rate, now);

  if (!validation.valid) {
    return reject(validation.reason);
  }

  const policy = evaluateMaterial({
    ...input.materialAssessment,
    buyerRateVerified: true
  });

  if (policy.decision !== 'ACCEPTABLE') {
    return reject(policy.reason);
  }

  if (policy.materialId !== rate.materialId) {
    return reject('MATERIAL_RATE_MISMATCH');
  }

  if (input.tradeGrade !== rate.tradeGrade) {
    return reject('TRADE_GRADE_MISMATCH');
  }

  const low = input.weightLowLb;
  const high = input.weightHighLb;

  if (!Number.isFinite(low) ||
      !Number.isFinite(high) ||
      low <= 0 ||
      high < low) {
    return reject('INVALID_WEIGHT');
  }

  if (low < rate.minWeightLb ||
      high > rate.maxWeightLb) {
    return reject('BUYER_WEIGHT_LIMIT');
  }

  const costs = [
    input.processingCostCents,
    input.transportCostCents,
    input.additionalCostCents
  ];

  if (costs.some(cost =>
    !Number.isSafeInteger(cost) || cost < 0
  )) {
    return reject('INVALID_OPERATING_COSTS');
  }

  const minimum = input.minimumContributionCents;

  if (!Number.isSafeInteger(minimum) || minimum <= 0) {
    return reject('INVALID_PROFITABILITY_POLICY');
  }

  const gross = Math.floor(low * rate.pricePerLb * 100);
  const totalCosts = costs.reduce((sum, cost) => sum + cost, 0);

  if (!Number.isSafeInteger(gross) ||
      gross <= 0 ||
      gross > Math.floor(Number.MAX_SAFE_INTEGER / 100) ||
      !Number.isSafeInteger(totalCosts)) {
    return reject('INVALID_FINANCIAL_TOTAL');
  }

  const resident = Math.floor(gross * 30 / 100);
  const driver = Math.floor(gross * 10 / 100);
  const company = gross - resident - driver;
  const contribution = company - totalCosts;

  if (resident <= 0) {
    return reject('INSUFFICIENT_RESIDENT_VALUE');
  }

  if (contribution < minimum) {
    return reject('INSUFFICIENT_CONTRIBUTION');
  }

  return {
    eligible: true,
    offerAuthorized: false,
    reason: 'ECONOMICALLY_ELIGIBLE',
    materialId: policy.materialId,
    rateId: rate.rateId,
    estimatedGrossCents: gross,
    estimatedResidentCents: resident,
    estimatedDriverCents: driver,
    estimatedCompanyCents: company,
    operatingCostCents: totalCosts,
    estimatedContributionCents: contribution,
    rateExpiresAt: rate.expiresAt
  };
}

module.exports = { calculateRecovery };
