'use strict';

const { schema, prompt, parseIdentification } = require('./asset-identification');
const { readBoundPhoto, serviceRpc, uploadEvidence } = require('./resident');
const { lookupReferenceRates } = require('./buyer-catalog-service');
const { currentGrades, lookupApprovedValuation, matchingMaterials } = require('./resident-valuation');
const { DEFAULT_MODEL, ReviewFailure, dependencyFailure, networkFailure, providerFailure, recordProviderResponse } = require('./secondary-review-diagnostics');

const MAX_ATTEMPTS = 3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHOTO_INSTRUCTIONS = {
  manufacturer_label: 'manufacturer_label', model_number: 'manufacturer_label', barcode: 'manufacturer_label',
  opposite_side: 'opposite_side', material_markings: 'material_markings',
};

function enabled() {
  return process.env.WATCHTOWER_SECONDARY_REVIEW_ENABLED === 'true'
    && process.env.VERCEL_ENV !== 'production'
    && process.env.SUPABASE_EXPECTED_PROJECT_REF === 'mxfpeayghriqoctjzqlz';
}

function reviewReasons(identification) {
  const reasons = [];
  if (identification.safetyHold) reasons.push('handling_hold');
  if (identification.acquisitionCategory === 'uncertain' || identification.confidence < 0.75) reasons.push('uncertain_identity');
  if (identification.acquisitionCategory === 'raw_metal' && !identification.pricingMaterialId) reasons.push('classification_conflict');
  if (identification.acquisition?.inventoryAllowed) reasons.push('valuation_pending');
  return reasons;
}

function photoPath(resident, collection, hash) {
  return `${resident}/${collection}/review/${hash}.jpg`;
}

async function enqueueReview(receipt, image, additionalImage) {
  const reasons = reviewReasons(receipt.identification);
  if (!reasons.length) return null;
  const { residentUserId, collectionId, imageSha256, additionalImageSha256 } = receipt;
  // Authorize before signing or writing any private Storage objects.
  const scope = { p_resident: residentUserId, p_collection: collectionId, p_receipt: receipt, p_reasons: reasons };
  await uploadEvidence(photoPath(residentUserId, collectionId, imageSha256), image);
  if (additionalImageSha256) await uploadEvidence(photoPath(residentUserId, collectionId, additionalImageSha256), additionalImage);
  return serviceRpc('resident_queue_secondary_review', scope);
}

async function loadPhoto(work, hash, path = photoPath(work.resident_id, work.collection_id, hash)) {
  const data = await readBoundPhoto(path, hash);
  return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } };
}

function decideReview(primary, secondary, review) {
  if (secondary.evidenceOrigin !== 'camera_scene' || primary.safetyHold || secondary.safetyHold) return { outcome: 'exception' };
  const conflict = primary.pricingMaterialId && secondary.pricingMaterialId && primary.pricingMaterialId !== secondary.pricingMaterialId;
  const match = secondary.recoverableObject && secondary.confidence >= 0.82 && secondary.acquisitionCategory !== 'uncertain';
  if (!match || conflict || secondary.evidenceRequired.length) {
    if (review.followup_sha256) return { outcome: 'exception' };
    return { outcome: 'needs_photo',
      instruction: secondary.evidenceRequired.map((code) => PHOTO_INSTRUCTIONS[code]).find(Boolean) || 'whole_item' };
  }
  return { outcome: 'complete', residentOutcome: secondary.acquisition.inventoryAllowed ? 'valuation_pending' : 'keep_private' };
}

function validateEvidenceScope(work) {
  const receipt = work.primary_receipt;
  if (![work.resident_id, work.collection_id, work.capture_id, receipt?.analysisId].every((id) => UUID.test(id))
    || receipt.residentUserId !== work.resident_id || receipt.collectionId !== work.collection_id || receipt.captureId !== work.capture_id
    || receipt.captureProtocol !== 'resident_camera_v1' || receipt.mediaType !== 'image/jpeg') {
    throw new Error('Review evidence does not belong to the claimed capture.');
  }
  if (receipt.additionalEvidenceObjectPath && (!receipt.additionalImageSha256
    || receipt.additionalEvidenceObjectPath !== `${work.resident_id}/${work.collection_id}/${work.capture_id}/${receipt.analysisId}-additional.jpg`)) {
    throw new Error('Supplemental evidence is outside the canonical capture.');
  }
}

function commercialEvidence(identification, rates, quote, now = Date.now()) {
  const grades = currentGrades(identification, rates, now);
  const observed = new Date(now).toISOString();
  return {
    state: quote ? 'approved_quote_on_file' : 'insufficient_evidence',
    observedAt: observed,
    identityConfidence: identification.confidence,
    valuationConfidence: quote ? 'verified' : 'insufficient',
    askingPrices: { state: 'source_unavailable', records: [] },
    completedSales: { state: 'source_unavailable', records: [] },
    buyerQuotes: quote ? [{
      approvalId: quote.approvalId, source: quote.sourceName, materialId: quote.materialId,
      currentThrough: quote.expiresAt, confidence: quote.confidence,
    }] : [],
    recyclingReferences: grades.map(({ id, sourceId, observedAt, publishedOn, expiresAt, grade, materialId }) => ({
      id, sourceId, observedAt, publishedOn, expiresAt, grade, materialId,
    })),
    needsWeight: !quote && grades.length === 1,
    // Compass disposition requires verified yard custody. Keep the Scanner's
    // observed recovery pathway available for that later handoff.
    disposition: { readiness: 'NEEDS_REVIEW', observedPathway: identification.recoveryPathway },
  };
}

async function identifyReview(photos, model, observation) {
  let response;
  try {
    response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      redirect: 'error',
      signal: AbortSignal.timeout(25_000),
      body: JSON.stringify({
        model, max_tokens: 1400,
        system: `${prompt} Independently check all photographs, including whether they depict the same asset. Compare alternative classifications privately. Ask for an additional view only when needed to resolve a material uncertainty.`,
        output_config: { format: { type: 'json_schema', schema } },
        messages: [{ role: 'user', content: [...photos, { type: 'text', text: 'Review the original asset evidence and any requested follow-up.' }] }],
      }),
    });
  } catch (error) {
    throw dependencyFailure(error, 'provider_request', 'invalid_payload');
  }
  let data;
  try {
    data = await response.json();
  } catch (error) {
    recordProviderResponse(observation, response, null, model);
    if (!response.ok) throw providerFailure(response);
    if (networkFailure(error)) throw new ReviewFailure('network', 'provider_response', true, response.status);
    throw new ReviewFailure('response_parsing', 'provider_response', false, response.status);
  }
  recordProviderResponse(observation, response, data, model);
  if (!response.ok) throw providerFailure(response, data);
  try {
    if (data?.error || ['max_tokens', 'refusal'].includes(data?.stop_reason)) throw new Error();
    const identification = parseIdentification(JSON.parse(data.content.find((block) => block.type === 'text')?.text));
    if (identification) return identification;
  } catch {
    // A completed provider call with unusable output still has usage and a request ID.
  }
  throw new ReviewFailure('response_parsing', 'provider_response', false, response.status);
}

async function analyzeReview(work, observation) {
  const first = work.primary_receipt;
  let primary, additional, followup;
  try {
    validateEvidenceScope(work);
    [primary, additional, followup] = await Promise.all([
      loadPhoto(work, first.imageSha256),
      first.additionalImageSha256 ? loadPhoto(work, first.additionalImageSha256, first.additionalEvidenceObjectPath ?? undefined) : null,
      work.followup_sha256 ? loadPhoto(work, work.followup_sha256) : null,
    ]);
  } catch (error) {
    throw dependencyFailure(error, 'evidence_read', 'image_processing');
  }
  const photos = [primary, additional, followup].filter(Boolean);
  const model = process.env.ANTHROPIC_VISION_MODEL?.trim() || DEFAULT_MODEL;
  const identification = await identifyReview(photos, model, observation);
  let decision = decideReview(first.identification, identification, work);
  let commercial;
  if (decision.outcome === 'complete' && decision.residentOutcome === 'valuation_pending') {
    try {
      const [rates, quote] = await Promise.all([
        lookupReferenceRates(),
        matchingMaterials(identification).length
          ? lookupApprovedValuation({ ...first, identification }) : null,
      ]);
      commercial = commercialEvidence(identification, rates, quote);
    } catch (error) {
      throw dependencyFailure(error, 'valuation_lookup', 'database_persistence');
    }
    if (commercial.needsWeight) decision = { ...decision, residentOutcome: 'weight_needed' };
  }
  if (first.additionalEvidenceObjectPath && (first.identification.safetyHold || identification.safetyHold
    || work.reason_codes.includes('handling_hold'))) {
    // The existing handling request RPC reads the hash-addressed review location.
    try {
      await uploadEvidence(photoPath(work.resident_id, work.collection_id, first.additionalImageSha256), additional.source.data);
    } catch (error) {
      throw dependencyFailure(error, 'evidence_write', 'image_processing');
    }
  }
  return {
    ...decision, identification, model, commercial,
    evidenceRevision: work.evidence_revision ?? null, analysisId: first.analysisId,
  };
}

async function runOneReview({ captureId } = {}) {
  if (!enabled()) throw new ReviewFailure('worker_configuration', 'configuration');
  if (!process.env.ANTHROPIC_API_KEY) throw new ReviewFailure('provider_authentication', 'configuration');
  if (captureId && !UUID.test(captureId)) throw new ReviewFailure('worker_configuration', 'configuration');
  const claim = captureId ? 'resident_claim_secondary_review_target' : 'resident_claim_secondary_review';
  let work;
  try {
    work = await serviceRpc(claim, captureId ? { p_capture: captureId } : {}, { signal: AbortSignal.timeout(8_000) });
    if (work !== null && (!UUID.test(work?.lease_id) || !UUID.test(work?.capture_id)
      || (captureId && work.capture_id !== captureId) || !Number.isInteger(work.attempts) || work.attempts < 1)) {
      throw new Error();
    }
  } catch (error) {
    return {
      claimed: null, applied: null, providerDecision: 'not_run',
      failure: dependencyFailure(error, 'claim', 'database_persistence').diagnostic,
    };
  }
  if (!work) return null;
  const scope = { p_capture: work.capture_id, p_lease: work.lease_id };
  const observation = {};
  let result;
  let retryRequested = false;
  try {
    result = await analyzeReview(work, observation);
  } catch (error) {
    const failure = (error instanceof ReviewFailure ? error : new ReviewFailure('worker_failure', 'analysis')).diagnostic;
    result = { outcome: 'exception', failure };
    retryRequested = failure.retryable && work.attempts < MAX_ATTEMPTS;
  }
  const report = {
    claimed: true, captureId: work.capture_id, attempt: work.attempts,
    providerDecision: retryRequested ? 'retry_requested' : result.outcome,
    ...(result.commercial ? { commercialState: result.commercial.state } : {}),
    ...(result.failure ? { failure: result.failure } : {}),
    ...observation,
  };
  try {
    const applied = await serviceRpc('resident_finish_secondary_review', {
      ...scope, p_result: { ...result, ...observation }, p_retry: retryRequested,
    }, { signal: AbortSignal.timeout(8_000) });
    if (typeof applied !== 'boolean') throw new Error();
    return {
      ...report, applied,
      ...(applied ? {} : { persistenceFailure: new ReviewFailure('lease_rejected', 'finish').diagnostic }),
    };
  } catch (error) {
    return {
      ...report, applied: null,
      persistenceFailure: dependencyFailure(error, 'finish', 'database_persistence').diagnostic,
    };
  }
}

module.exports = { commercialEvidence, decideReview, enabled, enqueueReview, photoPath, reviewReasons, runOneReview, validateEvidenceScope };
