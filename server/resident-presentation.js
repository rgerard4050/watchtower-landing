'use strict';

const privateTerms = /https?:|\b(?:trademark|boardsort|rockaway|cmc recycling|buyer|purchasing|gross|margin|trade grade|processing costs?|yard acceptance)\b/i;

function residentLabel(value, fallback = null) {
  return typeof value === 'string' && value.trim() && !privateTerms.test(value) ? value.trim().slice(0, 200) : fallback;
}

function residentAsset(asset) {
  if (!asset) return null;
  return {
    objectName: residentLabel(asset.objectName), manufacturer: residentLabel(asset.manufacturer),
    modelNumber: residentLabel(asset.modelNumber), acquisitionCategory: residentLabel(asset.acquisitionCategory),
    visibleCondition: residentLabel(asset.visibleCondition), completeness: residentLabel(asset.completeness),
    confidence: Number.isFinite(asset.confidence) ? asset.confidence : null,
    safetyHold: asset.safetyHold === true,
    evidenceRequired: (Array.isArray(asset.evidenceRequired) ? asset.evidenceRequired : []).map((value) => residentLabel(value)).filter(Boolean),
    approvedValuationExpiresAt: asset.approvedValuationExpiresAt,
  };
}

module.exports = { residentAsset, residentLabel };
