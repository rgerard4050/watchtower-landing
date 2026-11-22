const { auth, cors, fail, projectPreviews, rpc, serviceRpc, uploadEvidence, verifyAnalysis } = require('../server/resident');
const { getBrowserSupabaseConfig } = require('../server/supabase-config');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
    if (req.method === 'GET') return res.status(200).json(await projectPreviews(await rpc(token, 'resident_collection_open_or_recover')));
    const body = req.body || {};
    if (req.method === 'DELETE') {
      const result = await rpc(token, 'resident_collection_remove_item', { p_collection_id: body.collectionId, p_item_id: body.itemId, p_expected_version: body.expectedVersion });
      return res.status(200).json(await projectPreviews(result));
    }
    if (body.action === 'new') {
      if (body.confirmNew !== true) return fail(res, 422, 'validation_error', 'Explicit confirmation is required to start a new collection.');
      return res.status(200).json(await projectPreviews(await rpc(token, 'resident_collection_start_new')));
    }
    if (body.action === 'stage') {
      if (!UUID_PATTERN.test(String(body.collectionId || ''))
        || !UUID_PATTERN.test(String(body.idempotencyKey || ''))
        || !Number.isInteger(body.expectedVersion) || body.expectedVersion < 0
        || body.confirmStage !== true) {
        return fail(res, 422, 'validation_error', 'Collection version and explicit stage confirmation are required.');
      }
      const result = await rpc(token, 'resident_collection_stage', {
        p_collection_id: body.collectionId,
        p_expected_version: body.expectedVersion,
        p_idempotency_key: body.idempotencyKey,
      });
      return res.status(200).json(await projectPreviews(result));
    }
    if (body.action !== 'add_item' || body.acceptOffer !== true
      || !body.clientItemId || !body.analysisToken || !body.imageBase64) {
      return fail(res, 422, 'validation_error', 'Explicit offer acceptance is required to add an item.');
    }
    const analysis = verifyAnalysis(body.analysisToken);
    if (!Number.isFinite(analysis.estimatedValueHigh) || analysis.estimatedValueHigh <= 0
      || !Array.isArray(analysis.itemsSeen) || !analysis.itemsSeen.some((item) => typeof item === 'string' && item.trim())) {
      return fail(res, 422, 'ineligible_material', 'No eligible recyclable material was identified. Retake the photo; nothing was added.');
    }
    const itemId = body.clientItemId;
    if (analysis.captureId !== itemId) return fail(res, 422, 'validation_error', 'Analysis does not match this capture.');
    const evidenceId = analysis.analysisId;
    let result = await serviceRpc('resident_collection_add_item', {
      p_resident_user_id: user.id, p_collection_id: body.collectionId, p_item_id: itemId,
      p_client_item_id: body.clientItemId, p_evidence_id: evidenceId, p_expected_version: body.expectedVersion,
      p_analysis_id: analysis.analysisId, p_analysis_model: analysis.model, p_summary: analysis.summary,
      p_materials: analysis.itemsSeen, p_estimated_low: analysis.estimatedValueLow,
      p_estimated_high: analysis.estimatedValueHigh, p_confidence: analysis.confidence || null,
    });
    const item = result.items.find((candidate) => candidate.clientItemId === body.clientItemId);
    if (!item) return fail(res, 500, 'server_failure', 'Collection item was not returned.');
    await uploadEvidence(`${user.id}/${result.collectionId}/${item.id}/${item.evidenceId}.jpg`, body.imageBase64);
    result = await serviceRpc('resident_collection_attach_evidence', {
      p_resident_user_id: user.id, p_collection_id: result.collectionId,
      p_item_id: item.id, p_evidence_id: item.evidenceId,
    });
    return res.status(200).json(await projectPreviews(result));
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
      const pickupPhotoPath = `${user.id}/${body.collectionId}/pickup/${body.pickupCaptureId}.jpg`;
      await uploadEvidence(pickupPhotoPath, body.imageBase64);
      return res.status(200).json(await rpc(token, 'resident_collection_request_pickup', {
        p_collection_id: body.collectionId,
        p_pickup_lat: latitude,
        p_pickup_lng: longitude,
        p_location_accuracy_m: locationAccuracyM,
        p_idempotency_key: body.idempotencyKey,
        p_pickup_capture_id: body.pickupCaptureId,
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
