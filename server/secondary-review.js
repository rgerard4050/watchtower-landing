'use strict';

const { schema, prompt, parseIdentification } = require('./asset-identification');
const { readBoundPhoto, serviceRpc, uploadEvidence } = require('./resident');
const { lookupReferenceRates } = require('./buyer-catalog-service');
const { referenceOptions } = require('./resident-valuation');

const DEFAULT_MODEL = 'claude-haiku-4-5-20251001';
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

async function loadPhoto(work, hash) {
  const data = await readBoundPhoto(photoPath(work.resident_id, work.collection_id, hash), hash);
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

async function analyzeReview(work) {
  const first = work.primary_receipt;
  const photos = await Promise.all([first.imageSha256, first.additionalImageSha256, work.followup_sha256]
    .filter(Boolean).map((hash) => loadPhoto(work, hash)));
  const model = process.env.ANTHROPIC_VISION_MODEL?.trim() || DEFAULT_MODEL;
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    signal: AbortSignal.timeout(25_000),
    body: JSON.stringify({
      model, max_tokens: 1400,
      system: `${prompt} Independently check all photographs, including whether they depict the same asset. Compare alternative classifications privately. Ask for an additional view only when needed to resolve a material uncertainty.`,
      output_config: { format: { type: 'json_schema', schema } },
      messages: [{ role: 'user', content: [...photos, { type: 'text', text: 'Review the original asset evidence and any requested follow-up.' }] }],
    }),
  });
  const data = await response.json();
  if (!response.ok || data.error || ['max_tokens', 'refusal'].includes(data.stop_reason)) throw new Error('Secondary analysis did not complete.');
  const identification = parseIdentification(JSON.parse(data.content?.find((block) => block.type === 'text')?.text));
  if (!identification) throw new Error('Secondary analysis was incomplete.');
  let decision = decideReview(first.identification, identification, work);
  if (decision.outcome === 'complete' && decision.residentOutcome === 'valuation_pending') {
    const options = referenceOptions(identification, Date.now(), await lookupReferenceRates());
    if (options.estimateAvailable) decision = { ...decision, residentOutcome: 'weight_needed' };
  }
  return {
    ...decision, identification, model,
    usage: { inputTokens: data.usage?.input_tokens ?? null, outputTokens: data.usage?.output_tokens ?? null },
  };
}

async function runOneReview() {
  if (!enabled() || !process.env.ANTHROPIC_API_KEY) throw new Error('Secondary analysis worker is disabled or unconfigured.');
  const work = await serviceRpc('resident_claim_secondary_review');
  if (!work) return false;
  const scope = { p_capture: work.capture_id, p_lease: work.lease_id };
  let result;
  try {
    result = await analyzeReview(work);
  } catch {
    await serviceRpc('resident_finish_secondary_review', { ...scope, p_result: { outcome: 'exception' }, p_retry: true });
    return true;
  }
  await serviceRpc('resident_finish_secondary_review', { ...scope, p_result: result, p_retry: false });
  return true;
}

module.exports = { decideReview, enabled, enqueueReview, photoPath, reviewReasons, runOneReview };
