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

function recoveryAmounts({ pricePerLb, weightLowLb, weightHighLb, nonPayablePercent, operatingCostCents }) {
  if (!Number.isFinite(pricePerLb) || pricePerLb <= 0 || !Number.isFinite(weightLowLb)
    || !Number.isFinite(weightHighLb) || weightLowLb <= 0 || weightHighLb < weightLowLb
    || !Number.isFinite(nonPayablePercent) || nonPayablePercent < 0 || nonPayablePercent >= 100
    || (operatingCostCents !== null && (!Number.isSafeInteger(operatingCostCents) || operatingCostCents < 0))) return null;
  const payable = 1 - nonPayablePercent / 100;
  function value(weight) {
    const gross = Math.floor(weight * payable * pricePerLb * 100 + 1e-8);
    if (!Number.isSafeInteger(gross) || gross > Math.floor(Number.MAX_SAFE_INTEGER / 100)) return null;
    // Match Postgres round(numeric, 2) on the 30% and 10% shares.
    const resident = Math.floor((gross * 30 + 50) / 100);
    const driver = Math.floor((gross * 10 + 50) / 100);
    const company = gross - resident - driver;
    return { gross, resident, driver, company, contribution: operatingCostCents === null ? null : company - operatingCostCents };
  }
  const low = value(weightLowLb);
  const high = value(weightHighLb);
  return low && high ? { low, high } : null;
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

  const nonPayablePercent = input.nonPayablePercent ?? 0;
  if (!Number.isFinite(nonPayablePercent) || nonPayablePercent < 0 || nonPayablePercent >= 100) {
    return reject('INVALID_CONTAMINATION');
  }
  const payableFactor = 1 - nonPayablePercent / 100;
  if (low * payableFactor < rate.minWeightLb || high * payableFactor > rate.maxWeightLb) {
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

  const totalCosts = costs.reduce((sum, cost) => sum + cost, 0);
  const amounts = recoveryAmounts({ pricePerLb: rate.pricePerLb, weightLowLb: low, weightHighLb: high,
    nonPayablePercent, operatingCostCents: totalCosts });
  if (!amounts || amounts.low.gross <= 0) {
    return reject('INVALID_FINANCIAL_TOTAL');
  }

  const { gross, resident, driver, company, contribution } = amounts.low;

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

module.exports = { calculateRecovery, recoveryAmounts };
