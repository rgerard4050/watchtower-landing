'use strict';

const { classifyMaterial } = require('./material-catalog');

const DECISIONS = Object.freeze({
  ACCEPTABLE: 'ACCEPTABLE',
  PREPARATION_REQUIRED: 'PREPARATION_REQUIRED',
  REVIEW_REQUIRED: 'REVIEW_REQUIRED',
  NOT_PURCHASING: 'NOT_PURCHASING',
  SAFETY_HOLD: 'SAFETY_HOLD'
});

const HANDLING_OBSERVATIONS = ['none_visible', 'ordinary_component_risk', 'damaged_or_leaking', 'visible_residue', 'suspected_prohibited', 'conditional_unit'];
const prohibitedSubject = /\b(?:asbestos|ammunition|explosives?|radioactive|infectious|polychlorinated biphenyls?|mercury(?: switches?)?|hazardous chemicals?|flammable (?:liquid|material)|corrosive (?:liquid|material)|free[- ]flowing (?:liquid|fluid))\b/i;
const conditionalSubject = /\b(?:transformers?|industrial drums?|petroleum tanks?|gas cylinders?|propane tanks?|pressure cylinders?|refrigerants?|refrigerators?|air conditioners?|lead wheel weights)\b/i;
const excludedSubject = /\b(?:crt|televisions?|monitors?|keyboards?)\b/i;

function assessResidentHandling({ objectName, objectMaterial, primaryMaterial, isElectronics, observation, legacyHazard }) {
  const subject = objectName || '';
  if (prohibitedSubject.test(subject) || (observation === 'suspected_prohibited' && !isElectronics)) {
    return { status: 'prohibited', message: 'This item requires an approved specialist route. Contact Watchtower for review.' };
  }
  if (excludedSubject.test(subject)) {
    return { status: 'buyer_excluded', message: 'This item is outside the initial buyer scope. Contact Watchtower for a separate review.' };
  }
  if (['damaged_or_leaking', 'visible_residue'].includes(observation) || (observation == null && legacyHazard)) {
    return { status: observation === 'visible_residue' ? 'suspected_contamination' : 'observed_damage',
      message: 'Visible damage or residue requires specialist review before moving or collecting this item.' };
  }
  if (conditionalSubject.test(subject) || objectMaterial?.safety === 'restricted'
    || (!isElectronics && primaryMaterial?.safety === 'restricted') || observation === 'conditional_unit') {
    return { status: 'conditional', message: 'This item requires documented specialist handling and buyer acceptance. Contact Watchtower for review.' };
  }
  if (isElectronics || observation === 'ordinary_component_risk') {
    return { status: 'ordinary_component', message: 'Routine electronics handling applies. Unverified solder or capacitor chemistry does not determine the grade.' };
  }
  return { status: 'no_visible_hold', message: '' };
}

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

  if (material.safety === 'specialist' && input.specialistConfirmed !== true) {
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

module.exports = { DECISIONS, evaluateMaterial, assessResidentHandling, HANDLING_OBSERVATIONS };
