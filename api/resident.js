const { auth, cors, evidenceBytes, evidenceHash, fail, projectPreviews, rpc, serviceRpc, uploadEvidence, verifyAnalysis } = require('../server/resident');
const { getBrowserSupabaseConfig } = require('../server/supabase-config');
const { lookupApprovedValuation, residentValuationView } = require('../server/resident-valuation');
const { residentAsset, residentLabel } = require('../server/resident-presentation');
const secondary = require('../server/secondary-review');
const staging = require('../server/staging-verification');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MINIMUM_RESIDENT_OFFER_USD = 40;
const COLLECTION_STATUSES = new Set(['open', 'staged', 'DRAFT', 'READY_TO_STAGE', 'STAGED_LOCKED']);
const LOCKED_STATUSES = new Set(['staged', 'STAGED_LOCKED']);
const ITEM_LIFECYCLE_STATUSES = new Set(['SCANNED', 'VALUED', 'STAGING_ELIGIBLE', 'PICKUP_VERIFIED']);

function requireCollectionProjection(projection) {
  if (!projection || typeof projection !== 'object' || Array.isArray(projection)
    || !UUID_PATTERN.test(String(projection.collectionId || ''))
    || !COLLECTION_STATUSES.has(projection.status)
    || !Number.isInteger(projection.version) || projection.version < 0
    || !Number.isInteger(projection.itemCount) || projection.itemCount < 0
    || (projection.estimatedResidentDollars !== null
      && (!Number.isFinite(projection.estimatedResidentDollars) || projection.estimatedResidentDollars < 0))
    || !Array.isArray(projection.items)
    || projection.items.some((item) => !item || typeof item !== 'object' || Array.isArray(item)
      || (item.lifecycleStatus != null && !ITEM_LIFECYCLE_STATUSES.has(item.lifecycleStatus)))) {
    throw Object.assign(new Error('Resident collection response is invalid.'), {
      status: 502,
      code: 'invalid_collection_contract',
    });
  }
  const now = Date.now();
  const locked = LOCKED_STATUSES.has(projection.status);
  const isCurrentApproval = (item) => item.valuationStatus === 'approved'
    && (locked || !item.identification?.approvedValuationExpiresAt || Date.parse(item.identification.approvedValuationExpiresAt) > now);
  const approvedAssetCount = projection.items.filter(isCurrentApproval).length;
  const historicalEstimateCount = projection.items.filter((item) => item.valuationStatus === 'historical_estimate').length;
  const awaitingValuationCount = Math.max(0, projection.itemCount - approvedAssetCount - historicalEstimateCount);
  const unapprovedAmount = projection.items.some((item) => item.valuationStatus !== 'approved' && item.estimatedResidentDollars > 0);
  const meetsAmount = projection.estimatedResidentDollars !== null && projection.estimatedResidentDollars >= MINIMUM_RESIDENT_OFFER_USD;
  // Current release RPCs supply a threshold decision from their approved-only aggregate.
  // Older projections lack that flag and can mix historical and approved values.
  const trustedAggregate = typeof projection.meetsMinimumOffer === 'boolean'
    ? projection.meetsMinimumOffer === meetsAmount : !unapprovedAmount;
  const estimatedResidentDollars = locked || !projection.itemCount || (approvedAssetCount && trustedAggregate)
    ? projection.estimatedResidentDollars : null;
  const meetsMinimumOffer = estimatedResidentDollars !== null && estimatedResidentDollars >= MINIMUM_RESIDENT_OFFER_USD;
  const hasLifecycle = projection.items.some((item) => item.lifecycleStatus != null);
  const needsCurrentValuation = staging.enabled() && (approvedAssetCount !== projection.itemCount
    || (hasLifecycle && meetsMinimumOffer && projection.items.some((item) => item.lifecycleStatus !== 'STAGING_ELIGIBLE')));
  const currentReferences = projection.items.filter((item) => !isCurrentApproval(item)).map((item) => item.identification?.indicativeValuation)
    .filter((quote) => quote?.kind === 'indicative_market' && Date.parse(quote.expiresAt) > now
      && Number.isFinite(quote.residentLowUsd) && Number.isFinite(quote.residentHighUsd)
      && quote.residentLowUsd >= 0 && quote.residentHighUsd >= quote.residentLowUsd);
  const indicativeResidentEstimate = currentReferences.length ? {
    lowUsd: currentReferences.reduce((total, quote) => total + Math.round(quote.residentLowUsd * 100), 0) / 100,
    highUsd: currentReferences.reduce((total, quote) => total + Math.round(quote.residentHighUsd * 100), 0) / 100,
    assetCount: currentReferences.length,
  } : null;
  const { estimatedHighRecoverableUsd, advisoryEstimateHighUsd, estimatePolicy, stagedSnapshot, routing, items, ...safe } = projection;
  return {
    ...safe,
    ...(routing ? { routing: { status: routing.status, action: routing.action } } : {}),
    items: items.map(({ advisoryEstimateLowUsd, advisoryEstimateHighUsd, estimatedValueLow, estimatedValueHigh, identification, ...item }) => {
      if (item.valuationStatus === 'approved' && !isCurrentApproval({ ...item, identification })) {
        item.valuationStatus = 'unavailable';
        item.estimatedResidentDollars = null;
      }
      item.summary = residentLabel(item.summary, 'Recorded material');
      if (Array.isArray(item.materials)) item.materials = item.materials.map((label) => residentLabel(label)).filter(Boolean);
      if (!identification) return item;
      const { indicativeValuation } = identification;
      return { ...item, identification: { ...residentAsset(identification),
        ...(indicativeValuation ? { indicativeValuation: residentValuationView(indicativeValuation) } : {}) } };
    }),
    // READY_TO_STAGE is an evidence checkpoint in the database.
    status: locked ? projection.status : 'open',
    estimatedResidentDollars, meetsMinimumOffer,
    approvedAssetCount, awaitingValuationCount, historicalEstimateCount, indicativeResidentEstimate,
    stagingEligibility: locked ? 'locked' : !projection.itemCount ? 'empty'
      : needsCurrentValuation ? 'awaiting_valuation'
        : meetsMinimumOffer ? 'eligible' : awaitingValuationCount ? 'awaiting_valuation' : 'below_minimum',
  };
}

async function collectionResponse(projection, { signPhotos = true } = {}) {
  const validated = requireCollectionProjection(projection);
  const collection = signPhotos ? await projectPreviews(validated) : validated;
  return staging.enabled() ? { ...collection, stagingVerificationEnabled: true } : collection;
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
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'POST', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, DELETE, OPTIONS');
    return fail(res, 405, 'method_not_allowed', 'Method not allowed.');
  }
  try {
    const { token, user } = await auth(req);
    if (req.method === 'GET') {
      const collectionId = req.query?.collectionId;
      if (collectionId == null) return res.status(200).json(await openOrRecoverCollection(token));
      if (typeof collectionId !== 'string' || !UUID_PATTERN.test(collectionId)) return fail(res, 422, 'validation_error', 'Select a collection.');
      const projection = await rpc(token, 'resident_collection_release_projection', { p_collection_id: collectionId });
      return res.status(200).json(await collectionResponse(projection, { signPhotos: false }));
    }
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
      const automatic = staging.enabled();
      if (!UUID_PATTERN.test(String(body.collectionId || ''))
        || !UUID_PATTERN.test(String(body.idempotencyKey || ''))
        || !UUID_PATTERN.test(String(body.finalStagingCaptureId || ''))
        || (automatic ? !Array.isArray(body.stageEvidence) : !body.imageBase64)
        || !Number.isInteger(body.expectedVersion) || body.expectedVersion < 0
        || body.confirmStage !== true) {
        return fail(res, 422, 'validation_error', 'Collection version, fresh staging photo and explicit confirmation are required.');
      }
      const current = requireCollectionProjection(await rpc(token, 'resident_collection_release_projection', {
        p_collection_id: body.collectionId,
      }));
      let verification;
      if (!LOCKED_STATUSES.has(current.status)) {
        if (!current.meetsMinimumOffer) return fail(res, 422, 'validation_error', 'Estimated Resident offer must reach $40.00.');
        if (current.version !== body.expectedVersion) return fail(res, 409, 'version_conflict', 'Collection version conflict.');
        if (automatic) {
          if (current.stagingEligibility !== 'eligible') {
            return fail(res, 409, 'valuation_required', 'Current confirmed valuation is required for every item.');
          }
          verification = staging.residentStatus(await staging.runStagingVerification(user.id, body));
          if (!verification.visuallyMatched) {
            return res.status(200).json({
              ...await collectionResponse(await rpc(token, 'resident_collection_release_projection', { p_collection_id: body.collectionId })),
              stageVerification: verification,
            });
          }
        } else {
          const path = `${user.id}/${body.collectionId}/staging/${body.finalStagingCaptureId}.jpg`;
          await uploadEvidence(path, body.imageBase64);
        }
      }
      const result = await rpc(token, automatic ? 'resident_lock_verified_staging' : 'resident_collection_lock_release', {
        p_collection_id: body.collectionId,
        p_expected_version: body.expectedVersion,
        p_idempotency_key: body.idempotencyKey,
        p_capture_id: body.finalStagingCaptureId,
      });
      const projected = await collectionResponse(result);
      return res.status(200).json(verification ? { ...projected, stageVerification: verification } : projected);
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
    if (analysis.kind !== 'resident_asset_analysis_v1' || analysis.captureProtocol !== 'resident_camera_v1'
      || analysis.collectionId !== body.collectionId || analysis.identification?.evidenceOrigin !== 'camera_scene'
      || analysis.identification?.acquisition?.inventoryAllowed !== true) {
      return fail(res, 422, 'capture_proof_required', 'A verified camera analysis for this collection is required. Retake the photo.');
    }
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
    if (!unvalued) {
      const offer = await lookupApprovedValuation(analysis);
      if (!offer || offer.approvalId !== analysis.approvedAcquisition?.approvalId
        || offer.grossLowUsd !== analysis.estimatedValueLow || offer.grossHighUsd !== analysis.estimatedValueHigh) {
        return fail(res, 409, 'approved_offer_unavailable', 'The approved offer is unavailable or has changed. Review the capture again.');
      }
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

async function reviewActivity(req, res) {
  if (cors(req, res, 'GET,POST,OPTIONS')) return;
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET','POST'].includes(req.method)) return fail(res, 405, 'method_not_allowed', 'Method not allowed.');
  try {
    const { user } = await auth(req);
    if (!user?.id || user.is_anonymous) return fail(res, 401, 'unauthorized', 'Resident sign-in is required.');
    if (!secondary.enabled()) return res.status(200).json({ enabled: false, activity: [] });
    if (req.method === 'GET') {
      const id = req.query?.collectionId;
      if (id != null && !UUID_PATTERN.test(id)) return fail(res, 422, 'validation_error', 'Select a collection.');
      const activity = await serviceRpc('resident_review_activity', { p_resident: user.id, p_collection: id ?? null });
      return res.status(200).json({ enabled: true, activity });
    }
    const { id, kind, revision } = req.body || {};
    if (!UUID_PATTERN.test(id || '') || !['secondary','collection_support','handling_review'].includes(kind)
      || typeof revision !== 'string' || revision.length > 100) {
      return fail(res, 422, 'validation_error', 'Choose an activity update.');
    }
    const seen = await serviceRpc('resident_ack_review_activity', {
      p_resident: user.id, p_id: id, p_kind: kind, p_revision: revision,
    });
    return res.status(200).json({ seen });
  } catch (error) {
    const status = error.status === 401 ? 401 : 503;
    return fail(res, status, status === 401 ? 'unauthorized' : 'activity_unavailable',
      status === 401 ? 'Resident sign-in is required.' : 'Review updates are temporarily unavailable.');
  }
}

async function residentRequests(req, res) {
  if (cors(req, res, 'GET,POST,OPTIONS')) return;
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET','POST'].includes(req.method)) return fail(res, 405, 'method_not_allowed', 'Method not allowed.');
  try {
    const { token, user } = await auth(req);
    const body = req.body || {};
    const collectionId = req.method === 'GET' ? req.query?.collectionId : body.collectionId;
    if (!UUID_PATTERN.test(collectionId || '')) return fail(res, 422, 'validation_error', 'Select a collection.');
    const scope = { p_resident_id: user.id, p_collection_id: collectionId };
    const requests = await serviceRpc('resident_operator_request_status', scope);
    if (req.method === 'GET') return res.status(200).json({ requests });
    const handling = body.kind === 'handling_review';
    if (!UUID_PATTERN.test(body.requestId || '') || (!handling && body.kind !== 'collection_support')
      || (!handling && !['missing','damaged','withdrawn','unsafe','other'].includes(body.reason))
      || (body.itemId != null && !UUID_PATTERN.test(body.itemId))) {
      return fail(res, 422, 'validation_error', 'Choose a valid request reason.');
    }
    let review = null;
    if (handling) {
      const receipt = verifyAnalysis(body.handlingToken);
      if (receipt.kind !== 'resident_handling_review_v1' || receipt.captureProtocol !== 'resident_camera_v1'
        || receipt.residentUserId !== user.id || receipt.collectionId !== collectionId || receipt.identification?.safetyHold !== true
        || receipt.identification?.acquisition?.inventoryAllowed !== false || receipt.mediaType !== 'image/jpeg'
        || evidenceHash(evidenceBytes(body.imageBase64)) !== receipt.imageSha256
        || (body.additionalImageBase64 ? evidenceHash(evidenceBytes(body.additionalImageBase64)) : null) !== (receipt.additionalImageSha256 ?? null)) {
        return fail(res, 422, 'analysis_evidence_mismatch', 'These photos do not match the handling review.');
      }
      await rpc(token, 'resident_collection_release_projection', { p_collection_id: collectionId });
      const prefix = `${user.id}/${collectionId}/review/`;
      await uploadEvidence(`${prefix}${receipt.imageSha256}.jpg`, body.imageBase64);
      if (receipt.additionalImageSha256) await uploadEvidence(`${prefix}${receipt.additionalImageSha256}.jpg`, body.additionalImageBase64);
      review = { captureId: receipt.captureId, analysisId: receipt.analysisId, imageSha256: receipt.imageSha256,
        additionalImageSha256: receipt.additionalImageSha256 ?? null, summary: receipt.summary };
    }
    const recorded = await serviceRpc('resident_submit_operator_request', {
      ...scope, p_request_id: body.requestId, p_kind: body.kind, p_reason: handling ? 'handling_hold' : body.reason,
      p_item_id: body.itemId || null, p_review: review,
    });
    return res.status(200).json({ request: recorded });
  } catch (error) {
    if (error.databaseCode === 'PGRST202') return fail(res, 503, 'requests_unavailable', 'Internal requests are not available on this Preview yet.');
    return fail(res, error.status || 500, error.code || 'server_failure', error.status ? error.message : 'Could not submit this request.');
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
  if (resource === 'commodity-index') return require('../server/commodity-index-service').handleCommodityIndex(req, res);
  if (resource === 'tickets') return require('../server/ticket-service').handleTickets(req, res);
  if (resource === 'config') return config(req, res);
  if (resource === 'collection') return collection(req, res);
  if (resource === 'requests') return residentRequests(req, res);
  if (resource === 'activity') return reviewActivity(req, res);
  if (resource === 'pickup') return pickup(req, res);
  if (resource === 'progression') return progression(req, res);
  return fail(res, 404, 'not_found', 'Resident resource not found.');
};
