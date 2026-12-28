'use strict';

const { parseQuoteTimestamp } = require('./buyer-rate-book');

function reviewedQuote(input, operatorId, requestId) {
  // Do not erase explicit historical/import provenance while constructing a live quote.
  if (!input || Object.hasOwn(input,'source_type') || (input.sourceType !== undefined && input.sourceType !== 'confirmed_buyer_quote')) return null;
  const text = (value) => typeof value === 'string' && value.trim().length <= 300 ? value.trim() : '';
  const rate = {
    rateId: requestId, buyerId: text(input.buyerName), buyerName: text(input.buyerName), facility: text(input.facility),
    materialId: text(input.materialId), tradeGrade: text(input.tradeGrade), evidenceReference: text(input.quoteEvidence),
    effectiveAt: text(input.effectiveAt), expiresAt: text(input.expiresAt), sourceType: 'confirmed_buyer_quote',
    pricePerLb: input.pricePerLb, minWeightLb: input.minWeightLb, maxWeightLb: input.maxWeightLb,
    currency: 'USD', unit: 'lb', verifiedBy: operatorId, active: true, verified: true,
  };
  const measurement = {
    tradeGrade: rate.tradeGrade, weightLb: input.weightLb, weightBasis: input.weightBasis, nonPayablePercent: input.nonPayablePercent,
    evidenceReference: text(input.scaleEvidence), verifiedBy: operatorId,
    safetyConfirmed: input.safetyConfirmed === true, hazardDetected: input.safetyConfirmed !== true,
    preparationRequired: input.safetyConfirmed !== true, specialistConfirmed: input.specialistConfirmed === true,
  };
  const costs = {
    evidenceReference: text(input.costEvidence),
    processingCostCents: input.processingCostCents, transportCostCents: input.transportCostCents,
    additionalCostCents: input.additionalCostCents, minimumContributionCents: input.minimumContributionCents,
  };
  if (!rate.facility || input.confirmedQuote !== true || !Number.isFinite(parseQuoteTimestamp(rate.effectiveAt))
    || !Number.isFinite(parseQuoteTimestamp(rate.expiresAt))) return null;
  return { id: requestId, approved_by: operatorId, expires_at: rate.expiresAt, buyer_rate: rate, measurement, recovery_costs: costs };
}

module.exports = { reviewedQuote };
