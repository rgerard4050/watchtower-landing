'use strict';

const crypto = require('node:crypto');
const { evidenceBytes, evidenceHash, readBoundPhoto, serviceRpc, signAnalysis, uploadEvidence, verifyAnalysis } = require('./resident');
const { compareEvidencePhotos, evaluateComparison } = require('./evidence-comparison');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KIND = 'resident_staging_camera_v1';

function enabled() {
  return process.env.WATCHTOWER_STAGING_VERIFICATION_ENABLED === 'true'
    && process.env.VERCEL_ENV !== 'production'
    && process.env.SUPABASE_EXPECTED_PROJECT_REF === 'mxfpeayghriqoctjzqlz';
}

function invalid(message) {
  return Object.assign(new Error(message), { status: 422, code: 'staging_evidence_required' });
}

function beginPhoto(residentId, collectionId, version) {
  const captureId = crypto.randomUUID();
  const token = signAnalysis({ kind: KIND, residentId, collectionId, version, captureId, expiresAt: Date.now() + 30 * 60_000 });
  return { captureId, token };
}

function checkedPhotos(photos, residentId, collectionId, version, finalId) {
  if (!Array.isArray(photos) || !photos.length || photos.length > 4
    || photos.some((entry) => typeof entry?.imageBase64 !== 'string')
    || photos.reduce((bytes, entry) => bytes + entry.imageBase64.length, 0) > 3_900_000) {
    throw invalid('Submit one to four fresh staging photos. If needed, restart with closer photos.');
  }
  const seen = new Set();
  const hashes = new Set();
  const checked = photos.map(({ id, proof, imageBase64 }) => {
    const signed = verifyAnalysis(proof);
    const bytes = evidenceBytes(imageBase64);
    const hash = evidenceHash(bytes);
    if (signed.kind !== KIND || signed.residentId !== residentId || signed.collectionId !== collectionId
      || signed.version !== version || signed.captureId !== id || !UUID.test(id) || seen.has(id) || hashes.has(hash)
      || bytes.length < 32 || !bytes.subarray(0, 3).equals(Buffer.from([255,216,255]))
      || !bytes.subarray(-2).equals(Buffer.from([255,217]))) throw invalid('Retake a fresh, distinct staging photo for this collection.');
    seen.add(id);
    hashes.add(hash);
    return { id, hash, imageBase64 };
  });
  if (!seen.has(finalId)) throw invalid('Include the final staging photo in this verification attempt.');
  return checked;
}

async function runStagingVerification(residentId, body) {
  const photos = checkedPhotos(body.stageEvidence, residentId, body.collectionId, body.expectedVersion, body.finalStagingCaptureId);
  const params = { p_resident: residentId, p_collection: body.collectionId, p_version: body.expectedVersion, p_id: body.idempotencyKey };
  const state = await serviceRpc('resident_staging_verification_context', params);
  const evidence = photos.map(({ id, hash }) => ({ id, hash }));
  if (state.report) {
    if (state.evidence.length !== evidence.length
      || evidence.some((entry, index) => entry.id !== state.evidence[index].id || entry.hash !== state.evidence[index].hash)) {
      throw invalid('Start a new attempt after changing staging photos.');
    }
    return state.report;
  }
  const prefix = `${residentId}/${body.collectionId}/`;
  const references = [];
  const manifest = state.assets.map(({ assetId, originalPath, originalHash, additionalPath, additionalHash }) => {
    const images = [[originalPath,originalHash], [additionalPath,additionalHash]].filter(([path]) => path?.startsWith(prefix));
    const originalPhotoIds = images.map(([path, hash], index) => {
      const id = `${assetId}-${index+1}`;
      references.push({ id, phase: 'original', path, hash });
      return id;
    });
    return { assetId, expectedQuantity: 1, originalPhotoIds };
  });
  const staged = photos.map(({ id, imageBase64 }) => ({ id, phase: 'staging', imageBase64 }));
  let report;
  if (manifest.length > 20 || references.length + staged.length > 30) {
    report = evaluateComparison(manifest, [...references, ...staged], null, 'staging');
  } else {
    const originals = await Promise.all(references.map(async ({ id, phase, path, hash }) => ({
      id, phase, imageBase64: await readBoundPhoto(path, hash),
    })));
    report = await compareEvidencePhotos(manifest, [...originals, ...staged], 'staging');
  }
  await Promise.all(photos.map(({ id, imageBase64 }) => uploadEvidence(`${prefix}staging/${id}.jpg`, imageBase64)));
  return serviceRpc('resident_record_staging_verification', { ...params, p_evidence: evidence, p_report: report });
}

function residentStatus(report) {
  return {
    visuallyMatched: report.visuallyMatched,
    needsMoreEvidence: report.needsMoreEvidence,
    matchedCount: report.items.filter((item) => item.outcome === 'matched').length,
    itemCount: report.items.length,
  };
}

module.exports = { enabled, beginPhoto, checkedPhotos, residentStatus, runStagingVerification };
