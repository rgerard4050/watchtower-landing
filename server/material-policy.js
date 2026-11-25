'use strict';

const { classifyMaterial } = require('./material-catalog');

const DECISIONS = Object.freeze({
  ACCEPTABLE: 'ACCEPTABLE',
  PREPARATION_REQUIRED: 'PREPARATION_REQUIRED',
  REVIEW_REQUIRED: 'REVIEW_REQUIRED',
  NOT_PURCHASING: 'NOT_PURCHASING',
  SAFETY_HOLD: 'SAFETY_HOLD'
});

function result(decision, reason, material = null) {
  return {
    decision,
    reason,
    materialId: material?.id || null,
    offerAuthorized: false
  };
}

function evaluateMaterial(input = {}) {
  if (!input || typeof input !== 'object') {
    return result(DECISIONS.REVIEW_REQUIRED, 'INVALID_INPUT');
  }

  const material = classifyMaterial(input.material);

  if (input.hazardDetected === true ||
      material?.safety === 'restricted') {
    return result(DECISIONS.SAFETY_HOLD, 'RESTRICTED_HANDLING', material);
  }

  if (!material) {
    return result(DECISIONS.REVIEW_REQUIRED, 'UNKNOWN_MATERIAL');
  }

  if (material.safety === 'specialist') {
    return result(DECISIONS.REVIEW_REQUIRED, 'SPECIALIST_REQUIRED', material);
  }

  if (input.hazardDetected !== false ||
      input.safetyConfirmed !== true) {
    return result(DECISIONS.REVIEW_REQUIRED, 'SAFETY_UNCONFIRMED', material);
  }

  if (!Number.isFinite(input.confidence) ||
      input.confidence < 0.85 ||
      input.confidence > 1) {
    return result(DECISIONS.REVIEW_REQUIRED, 'LOW_OR_INVALID_CONFIDENCE', material);
  }

  if (input.purchasingEnabled === false) {
    return result(DECISIONS.NOT_PURCHASING, 'PURCHASING_DISABLED', material);
  }

  if (input.preparationRequired === true) {
    return result(DECISIONS.PREPARATION_REQUIRED, 'PREPARATION_NEEDED', material);
  }

  if (input.preparationRequired !== false) {
    return result(DECISIONS.REVIEW_REQUIRED, 'PREPARATION_UNCONFIRMED', material);
  }

  if (input.purchasingEnabled !== true ||
      input.buyerRateVerified !== true) {
    return result(DECISIONS.REVIEW_REQUIRED, 'COMMERCIAL_PATH_UNVERIFIED', material);
  }

  return result(DECISIONS.ACCEPTABLE, 'ELIGIBLE_FOR_PRICING', material);
}

module.exports = { DECISIONS, evaluateMaterial };
