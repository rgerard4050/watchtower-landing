'use strict';

const { getMaterial } = require('./material-catalog');
const { calculateRecovery, recoveryAmounts } = require('./recovery-economics');
const { serviceRpc } = require('./resident');

function correctedIdentification(asset,correction){if(!correction?.request_id||!asset?.acquisition?.inventoryAllowed||asset.safetyHold!==false||asset.evidenceOrigin!=="camera_scene"||!["ordinary_component","no_visible_hold"].includes(asset.handlingStatus))return asset;const material=getMaterial(correction.material_id);if(!material||material.family!=="electronics"||material.safety==="restricted"||!["circuit_board","processor","computer_memory","connector_scrap","electronics_device","hard_drive","electronics_parts"].includes(material.id))return asset;if(/\b(?:crt|televisions?|monitors?|keyboards?|ammunition|propane|refrigerants?|asbestos|mercury|radioactive|explosives?|batteries|battery)\b/i.test((asset.objectName||"")+" "+(correction.corrected_object_name||"")))return asset;return {...asset,acquisitionCategory:material.id==="circuit_board"?"circuit_board":"electronics",pricingMaterialId:material.id,assemblyState:["electronics_device","hard_drive"].includes(material.id)?asset.assemblyState:"component"};}

function matchingMaterials(asset) {
  if (!asset?.acquisition?.inventoryAllowed || asset.safetyHold) return [];
  if (/\b(?:crt|televisions?|monitors?|keyboards?|ammunition|propane|refrigerants?|asbestos|mercury|radioactive|explosives?)\b/i.test(asset.objectName || '')) return [];
  const subject = getMaterial(asset.pricingMaterialId);
  if (asset.acquisitionCategory === 'circuit_board') {
    return subject?.family === 'electronics' ? [subject.id] : ['circuit_board'];
  }
  if (asset.acquisitionCategory === 'raw_metal') {
    if (Object.hasOwn(asset, 'pricingMaterialId') && !subject) return [];
    if (subject?.family === 'metal') return [subject.id];
    return (asset.materialCatalogIds || []).filter((id) => getMaterial(id)?.family === 'metal');
  }
  // Recover specific legacy object classifications without valuing constituent metals
  // as the whole assembly. All existing quote and safety gates still apply.
  if (asset.acquisitionCategory === 'electronics' && asset.assemblyState === 'component'
    && asset.evidenceOrigin === 'camera_scene' && asset.handlingStatus === 'ordinary_component') {
    const name = (asset.objectName || '').trim();
    if (/^(?:printed )?circuit board assembly$/i.test(name) && !subject) return ['circuit_board'];
    if (/^(?:dvd(?:±r\/rw)?(?: writer)?|cd) drive$/i.test(name) && !subject) return ['electronics_parts'];
    if (/^heat pipe thermal management component assembly$/i.test(name)
      && subject?.id === 'copper_scrap') return ['electronics_parts'];
  }
  if (asset.acquisitionCategory === 'electronics' && subject?.family === 'electronics'
    && (asset.assemblyState !== 'complete_product' || ['electronics_device', 'hard_drive'].includes(subject.id))) return [subject.id];
  if (asset.acquisitionCategory === 'industrial_component' && ['electric_motor', 'radiator'].includes(subject?.id)) return [subject.id];
  return [];
}

function isCurrent(rate, now) {
  return now >= Date.parse(rate.publishedOn + 'T00:00:00Z') && now < Date.parse(rate.expiresAt);
}

function currentGrades(asset, rates, now) {
  const materials = matchingMaterials(asset);
  const grades = new Map();
  for (const rate of rates) {
    if (rate.sourceType !== 'published_reference' || !materials.includes(rate.materialId) || !isCurrent(rate, now)) continue;
    const key = `${rate.materialId}:${rate.grade.toLowerCase()}`;
    const previous = grades.get(key);
    if (!previous || rate.pricePerLb < previous.pricePerLb || (rate.pricePerLb === previous.pricePerLb && rate.id < previous.id)) {
      grades.set(key, rate);
    }
  }
  return [...grades.values()].sort((a, b) => a.grade.localeCompare(b.grade));
}

function referenceOptions(asset, now = Date.now(), rates = []) {
  const materials = matchingMaterials(asset);
  return {
    materialLabel: materials.map((id) => getMaterial(id)?.name).filter(Boolean).join(' / ') || null,
    estimateAvailable: currentGrades(asset, rates, now).length === 1,
  };
}

// One measured 15-inch laptop teardown, Table 4.9. A comparison only.
// https://escholarship.org/content/qt9tj3t93z/qt9tj3t93z_noSplash_77ecc24c0219b7bc86827d71ad861c07.pdf#page=101
function discoveryValuation(asset, captureId, streakCount = 1, rates = [], now = Date.now()) {
  const laptop = asset?.acquisitionCategory === 'circuit_board'
    && asset.evidenceOrigin === 'camera_scene' && asset.confidence >= 0.75
    && ['component', 'assembly'].includes(asset.assemblyState)
    && /^(?:laptop|notebook) (?:motherboard|mainboard)$/i.test(asset.objectName?.trim() || '')
    && matchingMaterials(asset).includes('circuit_board');
  const reference = laptop && currentGrades(asset, rates, now)
    .find(rate => /^laptop motherboards?$/i.test(rate.grade.trim()));
  const weight = 161.3 / 453.59237;
  // Preview illustration only. Never supply this example to the buyer catalog or an offer.
  // https://boardsort.com/payout.php - laptop motherboards, 2026-12-16.
  const exampleOnly = laptop && !reference && process.env.VERCEL_ENV === 'preview'
    && now >= Date.parse('2026-12-16T00:00:00Z') && now < Date.parse('2026-12-23T00:00:00Z');
  const amounts = (reference || exampleOnly) && recoveryAmounts({ pricePerLb: reference?.pricePerLb ?? 6.50,
    weightLowLb: weight, weightHighLb: weight, nonPayablePercent: 0, operatingCostCents: null });
  const comparison = amounts?.low?.resident > 0 ? amounts.low.resident / 100 : null;
  const amount = exampleOnly ? null : comparison;
  const safeStreak = Number.isSafeInteger(streakCount) ? Math.max(1, streakCount) : 1;
  let hash = 0;
  for (const character of String(captureId || '')) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return {
    kind: 'indicative_discovery',
    residentLowUsd: amount,
    residentHighUsd: amount,
    countsTowardThreshold: false,
    estimateSource: amount !== null ? 'reference_board_v1' : 'pending',
    exampleUsd: exampleOnly ? comparison : null,
    streakMultiplier: Math.min(2, 1 + Math.floor((safeStreak - 1) / 3) * 0.25),
    godOffer: hash % 97 === 0,
  };
}

function indicativeValuation(asset, input, now = Date.now(), rates = []) {
  const ratesForAsset = currentGrades(asset, rates, now);
  if (ratesForAsset.length !== 1) return { error: 'Valuation is pending for this material.' };
  const [rate] = ratesForAsset;
  const { weightLowLb, weightHighLb, weightBasis, nonPayablePercent, recoveryCostUsd, weightEvidence } = input;
  if (!['resident_scale', 'resident_estimate'].includes(weightBasis)
    || !Number.isFinite(weightLowLb) || !Number.isFinite(weightHighLb) || weightLowLb <= 0
    || weightHighLb < weightLowLb || weightHighLb > 10000
    || (weightBasis === 'resident_scale' && weightLowLb !== weightHighLb)
    || (weightEvidence != null && (typeof weightEvidence !== 'string' || weightEvidence.length > 160))
    || !Number.isFinite(nonPayablePercent) || nonPayablePercent < 0 || nonPayablePercent >= 100
    || (recoveryCostUsd != null && (!Number.isFinite(recoveryCostUsd) || recoveryCostUsd < 0 || recoveryCostUsd > 100000))) {
    return { error: 'Enter valid weight and non-payable material assumptions. Enter a recovery cost only when you have an estimate.' };
  }
  const costCents = recoveryCostUsd == null ? null : Math.round(recoveryCostUsd * 100);
  const amounts = recoveryAmounts({ pricePerLb: rate.pricePerLb, weightLowLb, weightHighLb, nonPayablePercent, operatingCostCents: costCents });
  if (!amounts) return { error: 'The estimate could not be calculated for these assumptions.' };
  return {
    kind: 'indicative_market',
    expiresAt: rate.expiresAt,
    materialId: rate.materialId, grade: rate.grade, pricePerLb: rate.pricePerLb,
    weightLowLb, weightHighLb, weightBasis, weightEvidence: weightEvidence?.trim() || null,
    nonPayablePercent,
    confidence: weightBasis === 'resident_scale' ? 'limited' : 'low',
    residentLowUsd: amounts.low.resident / 100, residentHighUsd: amounts.high.resident / 100,
    grossLowUsd: amounts.low.gross / 100, grossHighUsd: amounts.high.gross / 100,
    recoveryCostUsd: costCents === null ? null : costCents / 100,
    companyContributionLowUsd: amounts.low.contribution === null ? null : amounts.low.contribution / 100,
    countsTowardThreshold: false,
  };
}

// Preview-only predictions stay separate from all offer and threshold fields.
function scanComparison(asset, raw, rates = [], now = Date.now()) {
  if (process.env.VERCEL_ENV !== 'preview' || asset.evidenceOrigin !== 'camera_scene'
    || !asset.recoverableObject || !(asset.confidence >= 0.75)
    || !['electronics', 'circuit_board', 'industrial_component', 'raw_metal'].includes(asset.acquisitionCategory)
    || (asset.safetyHold && asset.handlingStatus !== 'conditional')) return null;
  const low = raw?.typical_low_g, high = raw?.typical_high_g;
  if (![low, high].every(Number.isSafeInteger) || low < 1 || high <= low || high > 500000 || high > low * 10) return null;
  const result = { version: 1, basis: 'typical_part', lowGrams: low, highGrams: high, countsTowardThreshold: false };
  const name = asset.objectName || '';
  const cooling = asset.acquisitionCategory === 'electronics'
    && /^(?:(?:computer|laptop|notebook|cpu) )?(?:cooling assembly|heat ?sink(?: assembly)?|heat pipe assembly)$/i.test(name);
  const board = asset.acquisitionCategory === 'circuit_board' && /^(?:laptop|notebook) (?:motherboard|mainboard)$/i.test(name);
  if ((!cooling && !board) || !['assembly','component'].includes(asset.assemblyState)
    || high > 3000) return result;
  const catalog = board && currentGrades(asset, rates, now).find(r => /^laptop motherboards?$/i.test(r.grade.trim()));
  // Dated public comparisons only. BoardBuy mixed heat sinks, never a pure copper price.
  // https://www.boardbuy.com/pricing/scrap and https://boardsort.com/payout.php
  if (!catalog && (now < Date.parse('2026-12-16') || now >= Date.parse('2026-12-23'))) return result;
  const pricePerLb = catalog?.pricePerLb ?? (cooling ? 0.61 : 6.5);
  const range = recoveryAmounts({ pricePerLb, weightLowLb: low / 453.59237,
    weightHighLb: high / 453.59237, nonPayablePercent: 0, operatingCostCents: null });
  if (!range || !range.high.resident) return result;
  return { ...result, lowCents: range.low.resident, highCents: range.high.resident,
    benchmark: catalog ? 'Catalog laptop board' : cooling ? 'BoardBuy mixed aluminum/copper heat sink' : 'BoardSort laptop board',
    benchmarkDate: catalog?.publishedOn || '2026-12-16' };
}

function residentValuationView(value) {
  if (!value || !['indicative_market', 'approved_acquisition'].includes(value.kind)) return null;
  return { kind: value.kind, residentLowUsd: value.residentLowUsd, residentHighUsd: value.residentHighUsd,
    expiresAt: value.expiresAt, countsTowardThreshold: value.kind === 'approved_acquisition' };
}

function approvedValuation(asset, record, now = Date.now()) {
  const { buyer_rate: rate, measurement, recovery_costs: costs } = record || {};
  if (!record?.id || !record.approved_by || record.revoked_at || !rate || rate.sourceType !== 'confirmed_buyer_quote'
    || !matchingMaterials(asset).includes(rate.materialId) || !measurement?.evidenceReference
    || !['verified_scale', 'verified_buyer_scale'].includes(measurement.weightBasis)
    || !measurement.verifiedBy || !Number.isFinite(measurement.nonPayablePercent)
    || !costs?.evidenceReference || !rate.buyerName
    || record.expires_at == null || Date.parse(record.expires_at) !== Date.parse(rate.expiresAt)) return null;
  const result = calculateRecovery({
    buyerRate: rate, tradeGrade: measurement.tradeGrade, weightLowLb: measurement.weightLb, weightHighLb: measurement.weightLb,
    nonPayablePercent: measurement.nonPayablePercent,
    materialAssessment: { material: rate.materialId, confidence: 1, safetyConfirmed: measurement.safetyConfirmed,
      hazardDetected: measurement.hazardDetected, preparationRequired: measurement.preparationRequired,
      specialistConfirmed: measurement.specialistConfirmed, purchasingEnabled: true },
    processingCostCents: costs.processingCostCents, transportCostCents: costs.transportCostCents,
    additionalCostCents: costs.additionalCostCents, minimumContributionCents: costs.minimumContributionCents,
  }, now);
  if (!result.eligible) return null;
  return {
    kind: 'approved_acquisition', approvalId: record.id, sourceName: rate.buyerName,
    materialId: rate.materialId,
    grade: rate.tradeGrade, materialName: getMaterial(rate.materialId).name,
    pricePerLb: rate.pricePerLb, expiresAt: rate.expiresAt, confidence: 'verified',
    weightLowLb: measurement.weightLb, weightHighLb: measurement.weightLb, weightBasis: measurement.weightBasis,
    nonPayablePercent: measurement.nonPayablePercent, recoveryCostUsd: result.operatingCostCents / 100,
    grossLowUsd: result.estimatedGrossCents / 100, grossHighUsd: result.estimatedGrossCents / 100,
    residentLowUsd: result.estimatedResidentCents / 100, residentHighUsd: result.estimatedResidentCents / 100,
    countsTowardThreshold: true,
  };
}

async function lookupApprovedValuation(analysis) {
  try {
    const input = await serviceRpc('resident_capture_approved_valuation', {
      p_resident_user_id: analysis.residentUserId,
      p_collection_id: analysis.collectionId,
      p_capture_id: analysis.captureId,
      p_image_hash: analysis.imageSha256,
      p_additional_hash: analysis.additionalImageSha256 ?? null,
    });
    return approvedValuation(analysis.identification, input);
  } catch (error) {
    if (error.databaseCode === 'PGRST202') return null;
    throw error;
  }
}

module.exports = {
  scanComparison, correctedIdentification, referenceOptions, indicativeValuation, discoveryValuation,
  approvedValuation, lookupApprovedValuation, residentValuationView, matchingMaterials, currentGrades,
};
