const { auth, cors, evidenceBytes, evidenceHash, fail, projectPreviews, rpc, serviceRpc, uploadEvidence, verifyAnalysis } = require('../server/resident');
const { getBrowserSupabaseConfig } = require('../server/supabase-config');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MINIMUM_RESIDENT_OFFER_USD = 40;
const COLLECTION_STATUSES = new Set(['open', 'staged', 'DRAFT', 'READY_TO_STAGE', 'STAGED_LOCKED']);

function requireCollectionProjection(projection) {
  if (!projection || typeof projection !== 'object' || Array.isArray(projection)
    || !UUID_PATTERN.test(String(projection.collectionId || ''))
    || !COLLECTION_STATUSES.has(projection.status)
    || !Number.isInteger(projection.version) || projection.version < 0
    || !Number.isInteger(projection.itemCount) || projection.itemCount < 0
    || (projection.estimatedResidentDollars !== null
      && (!Number.isFinite(projection.estimatedResidentDollars) || projection.estimatedResidentDollars < 0))
    || !Array.isArray(projection.items)) {
    throw Object.assign(new Error('Resident collection response is invalid.'), {
      status: 502,
      code: 'invalid_collection_contract',
    });
  }
  return {
    ...projection,
    meetsMinimumOffer: projection.estimatedResidentDollars !== null
      && projection.estimatedResidentDollars >= MINIMUM_RESIDENT_OFFER_USD,
  };
}

async function collectionResponse(projection) {
  return requireCollectionProjection(await projectPreviews(projection));
}

async function openOrRecoverCollection(token) {
  const open = () => rpc(token, 'resident_collection_open_release', { p_start_new: false });
  try {
    return await collectionResponse(await open());
  } catch (error) {
    if (error.databaseCode !== '23505') throw error;
    return collectionResponse(await open());
  }
}

function config(req, res) {
  if (cors(req, res, 'GET,OPTIONS')) return;
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, OPTIONS');
    return fail(res, 405, 'method_not_allowed', 'Method not allowed.');
  }
  try {
    const browserConfig = getBrowserSupabaseConfig();
    if (String(req.query?.format || '').toLowerCase() === 'script') {
      const serialized = JSON.stringify(browserConfig).replace(/</g, '\\u003c');
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.status(200).send(`window.WatchtowerRuntimeConfig=Object.freeze(${serialized});`);
    }
    return res.status(200).json(browserConfig);
  } catch (error) {
    return fail(res, 500, error.code || 'server_configuration', 'Resident scanner configuration is unavailable.');
  }
}

async function collection(req, res) {
  if (cors(req, res)) return;
  if (!['GET', 'POST', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
    return fail(res, 405, 'method_not_allowed', 'Method not allowed.');
  }
  try {
    const { token, user } = await auth(req);
    if (req.method === 'GET') return res.status(200).json(await openOrRecoverCollection(token));
    const body = req.body || {};
    if (req.method === 'DELETE') {
      const result = await rpc(token, 'resident_collection_remove_item', { p_collection_id: body.collectionId, p_item_id: body.itemId, p_expected_version: body.expectedVersion });
      return res.status(200).json(await collectionResponse(await rpc(token, 'resident_collection_release_projection', { p_collection_id: result.collectionId })));
    }
    if (body.action === 'new') {
      if (body.confirmNew !== true) return fail(res, 422, 'validation_error', 'Explicit confirmation is required to start a new collection.');
      return res.status(200).json(await collectionResponse(await rpc(token, 'resident_collection_open_release', { p_start_new: true })));
    }
    if (body.action === 'stage') {
      if (!UUID_PATTERN.test(String(body.collectionId || ''))
        || !UUID_PATTERN.test(String(body.idempotencyKey || ''))
        || !UUID_PATTERN.test(String(body.finalStagingCaptureId || ''))
        || !body.imageBase64
        || !Number.isInteger(body.expectedVersion) || body.expectedVersion < 0
        || body.confirmStage !== true) {
        return fail(res, 422, 'validation_error', 'Collection version, fresh staging photo and explicit confirmation are required.');
      }
      const path = `${user.id}/${body.collectionId}/staging/${body.finalStagingCaptureId}.jpg`;
      await uploadEvidence(path, body.imageBase64);
      const result = await rpc(token, 'resident_collection_lock_release', {
        p_collection_id: body.collectionId,
        p_expected_version: body.expectedVersion,
        p_idempotency_key: body.idempotencyKey,
        p_capture_id: body.finalStagingCaptureId,
      });
      return res.status(200).json(await collectionResponse(result));
    }
    if (body.action !== 'add_item'
      || !UUID_PATTERN.test(String(body.collectionId || ''))
      || !UUID_PATTERN.test(String(body.clientItemId || ''))
      || !Number.isInteger(body.expectedVersion) || body.expectedVersion < 0
      || typeof body.analysisToken !== 'string' || typeof body.imageBase64 !== 'string' || !body.imageBase64
      || (body.additionalImageBase64 != null && (typeof body.additionalImageBase64 !== 'string' || !body.additionalImageBase64))) {
      return fail(res, 422, 'validation_error', 'A valid collection, capture and evidence are required.');
    }
    if (body.imageBase64.length + (body.additionalImageBase64?.length || 0) > 4_000_000) {
      return fail(res, 413, 'image_too_large', 'These photos are too large.');
    }
    const analysis = verifyAnalysis(body.analysisToken);
    const itemId = body.clientItemId;
    if (analysis.captureId !== itemId) return fail(res, 422, 'validation_error', 'Analysis does not match this capture.');
    if (analysis.residentUserId !== user.id || analysis.mediaType !== 'image/jpeg'
      || analysis.imageSha256 !== evidenceHash(evidenceBytes(body.imageBase64))) {
      return fail(res, 422, 'analysis_evidence_mismatch', 'Analysis does not match this Resident and photo.');
    }
    const additionalHash = body.additionalImageBase64 ? evidenceHash(evidenceBytes(body.additionalImageBase64)) : null;
    if (additionalHash !== (analysis.additionalImageSha256 ?? null) || additionalHash === analysis.imageSha256) {
      return fail(res, 422, 'analysis_evidence_mismatch', 'The additional photo must match the analyzed evidence and be a different view.');
    }
    const unvalued = analysis.valuationStatus === 'unavailable' && analysis.identification?.recoverableObject === true;
    if (unvalued ? body.confirmAsset !== true : body.acceptOffer !== true) {
      return fail(res, 422, 'validation_error', 'Confirm the inventory save or accept the verified offer to add this item.');
    }
    if (!unvalued && (analysis.valuationStatus !== 'approved' || analysis.containsRecyclableMaterial !== true
      || !Array.isArray(analysis.itemsSeen) || analysis.itemsSeen.length === 0
      || !Number.isFinite(analysis.estimatedValueHigh) || analysis.estimatedValueHigh <= 0)) {
      return fail(res, 409, 'valuation_unavailable', 'This capture has neither a recoverable asset identification nor an approved valuation.');
    }
    if (!UUID_PATTERN.test(String(analysis.analysisId || ''))) {
      return fail(res, 422, 'validation_error', 'Invalid analysis reference.');
    }
    const evidencePath = `${user.id}/${body.collectionId}/${itemId}/${analysis.analysisId}`;
    let alreadySaved = false;
    if (unvalued) {
      const prepare = (hash) => serviceRpc('resident_collection_prepare_asset', {
        p_resident_user_id: user.id,
        p_collection_id: body.collectionId,
        p_capture_id: itemId,
        p_expected_version: body.expectedVersion,
        p_analysis_id: analysis.analysisId,
        p_image_hash: hash,
      });
      try {
        alreadySaved = (await prepare(analysis.imageSha256))?.alreadySaved === true;
        if (additionalHash && !alreadySaved) await prepare(additionalHash);
      } catch (error) {
        if (error.databaseCode !== 'PGRST202') throw error;
        return fail(res, 503, 'asset_recording_unavailable', 'Inventory recording is unavailable in this environment.');
      }
    }
    if (!alreadySaved) {
      await uploadEvidence(`${evidencePath}.jpg`, body.imageBase64);
      if (additionalHash) await uploadEvidence(`${evidencePath}-additional.jpg`, body.additionalImageBase64);
    }
    const result = await serviceRpc('resident_collection_commit_item_release', {
      p_resident_user_id: user.id,
      p_collection_id: body.collectionId,
      p_capture_id: itemId,
      p_expected_version: body.expectedVersion,
      p_analysis: analysis,
    });
    return res.status(200).json(await collectionResponse(result));
  } catch (error) {
    return fail(res, error.status || 500, error.code || 'server_failure', error.status ? error.message : 'Resident operation failed.');
  }
}

async function pickup(req, res) {
  if (cors(req, res, 'GET,POST,OPTIONS')) return;
  if (!['GET', 'POST'].includes(req.method)) return fail(res, 405, 'method_not_allowed', 'Method not allowed.');
  try {
    const { token, user } = await auth(req);
    const body = req.body || {};
    if (req.method === 'POST') {
      if (!UUID_PATTERN.test(String(body.collectionId || ''))
        || !UUID_PATTERN.test(String(body.pickupCaptureId || ''))
        || !UUID_PATTERN.test(String(body.idempotencyKey || ''))
        || !body.imageBase64 || body.confirmPickup !== true) {
        return fail(res, 422, 'validation_error', 'A staged collection, fresh pickup photo, and explicit confirmation are required.');
      }
      const latitude = Number(body.latitude);
      const longitude = Number(body.longitude);
      const locationAccuracyM = Number(body.locationAccuracyM);
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
        || !Number.isFinite(longitude) || longitude < -180 || longitude > 180
        || !Number.isFinite(locationAccuracyM) || locationAccuracyM <= 0 || locationAccuracyM > 100) {
        return fail(res, 422, 'validation_error', 'A fresh pickup location with accuracy of 100 meters or better is required.');
      }
      const state = await rpc(token, 'resident_collection_pickup_status', { p_collection_id: body.collectionId });
      if (!state?.pickupRequested && state?.routingAction !== 'REQUEST_PICKUP') {
        return fail(res, 409, 'operator_review_required', 'Operator review is required before requesting pickup.');
      }
      const pickupPhotoPath = `${user.id}/${body.collectionId}/${body.idempotencyKey}.jpg`;
      await uploadEvidence(pickupPhotoPath, body.imageBase64);
      return res.status(200).json(await rpc(token, 'resident_collection_request_pickup_v1', {
        p_collection_id: body.collectionId,
        p_pickup_lat: latitude,
        p_pickup_lng: longitude,
        p_location_accuracy_m: locationAccuracyM,
        p_idempotency_key: body.idempotencyKey,
        p_pickup_photo_path: pickupPhotoPath,
      }));
    }
    return res.status(200).json(await rpc(token, 'resident_collection_pickup_status', {
      p_collection_id: body.collectionId || req.query?.collectionId,
    }));
  } catch (error) {
    return fail(res, error.status || 500, error.code || 'server_failure', error.status ? error.message : 'Pickup operation failed.');
  }
}

async function progression(req, res) {
  if (cors(req, res, 'GET,POST,OPTIONS')) return;
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return fail(res, 405, 'method_not_allowed', 'Method not allowed.');
  }
  try {
    const { token } = await auth(req);
    if (req.method === 'GET') {
      return res.status(200).json(await rpc(token, 'resident_gamification_projection'));
    }
    const body = req.body || {};
    if (('activeContext' in body && body.activeContext !== 'resident')
      || 'recipientUserId' in body || 'residentUserId' in body || 'organizationId' in body) {
      return fail(res, 403, 'forbidden', 'Cross-context progression attribution is not allowed.');
    }
    if ('xp' in body || 'xpAmount' in body || 'amount' in body) {
      return fail(res, 422, 'validation_error', 'XP amounts are server-derived.');
    }
    if (body.action !== 'complete_learning' || typeof body.moduleId !== 'string'
      || !Number.isInteger(body.moduleVersion) || !body.idempotencyKey) {
      return fail(res, 422, 'validation_error', 'Invalid learning completion request.');
    }
    return res.status(200).json(await rpc(token, 'resident_complete_learning_module', {
      p_module_id: body.moduleId,
      p_module_version: body.moduleVersion,
      p_idempotency_key: body.idempotencyKey,
    }));
  } catch (error) {
    return fail(res, error.status || 500, error.code || 'server_failure', error.status ? error.message : 'Progression operation failed.');
  }
}

module.exports = async function handler(req, res) {
  const resource = String(req.query?.resource || '').toLowerCase();
  if (resource === 'config') return config(req, res);
  if (resource === 'collection') return collection(req, res);
  if (resource === 'pickup') return pickup(req, res);
  if (resource === 'progression') return progression(req, res);
  return fail(res, 404, 'not_found', 'Resident resource not found.');
};
