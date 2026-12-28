// Watchtower marketplace control plane.
// Compatibility rewrites in vercel.json route the former buyers, listings,
// offers, and transactions endpoints here with a server-selected resource.

const { getSupabaseConfig } = require('../server/supabase-config');
const { signedPreview } = require('../server/resident');
const { evidencePath, collectionForScan, loadCollectionEvidence, presentCollectionEvidence } = require('../server/custody-evidence');
const { prepareBuyerRateImport, prepareCommodityEvidenceImport } = require('../server/buyer-rate-import');
const { approvedValuation, matchingMaterials, correctedIdentification } = require('../server/resident-valuation');
const { reviewedQuote } = require('../server/operator-quote');
const { catalogFresh, sourceApproval, sources } = require('../server/buyer-public-catalog');
const { refreshSource } = require('../server/buyer-catalog-service');
const { enabled: secondaryEnabled } = require('../server/secondary-review');
const { enabled: stagingEnabled } = require('../server/staging-verification');
const { residentAsset, residentLabel } = require('../server/resident-presentation');
const RESOURCES = new Set(['buyers', 'listings', 'offers', 'transactions', 'recovery', 'valuation']);
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function marketplaceId(value) {
  if (!['number','string'].includes(typeof value) || !/^[1-9][0-9]*$/.test(String(value)) || !Number.isSafeInteger(Number(value))) {
    throw new HttpError(422, 'INVALID_ID', 'A positive integer identifier is required.');
  }
  return String(value);
}

class HttpError extends Error {
  constructor(status, code, message, detail) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

function sendError(res, status, code, message, detail) {
  const payload = { error: message, code };
  if (detail !== undefined) payload.detail = detail;
  return res.status(status).json(payload);
}

function parseResource(req) {
  const value = req.query && req.query.resource;
  return typeof value === 'string' && RESOURCES.has(value) ? value : null;
}

function parseBody(req) {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    return req.body;
  }
  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch (_) {
      // Return the normalized invalid-body error below.
    }
  }
  throw new HttpError(400, 'INVALID_JSON', 'Request body must be a JSON object.');
}

async function readResponse(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (_) {
    return null;
  }
}

async function getAuthedUser(accessToken) {
  if (!accessToken) return null;
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = getSupabaseConfig();
  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!response.ok) return null;
  return readResponse(response);
}

async function serviceRequest(path, options = {}) {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: key } = getSupabaseConfig();
  const { prefer, headers, ...fetchOptions } = options;
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...fetchOptions,
    headers: {
      apikey: key,
      ...(!key.startsWith('sb_secret_') ? { Authorization: `Bearer ${key}` } : {}),
      'Content-Type': 'application/json',
      Prefer: prefer || 'return=representation',
      ...(headers || {}),
    },
  });
  return { response, data: await readResponse(response) };
}

async function serviceRpc(fn, args) {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: key } = getSupabaseConfig();
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      apikey: key,
      ...(!key.startsWith('sb_secret_') ? { Authorization: `Bearer ${key}` } : {}),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });
  return { response, data: await readResponse(response) };
}

function databaseError(data, fallback) {
  return data && typeof data.message === 'string' ? data.message : fallback;
}

async function requireOperator(accessToken) {
  const user = await getAuthedUser(accessToken);
  if (!user || !user.id) {
    throw new HttpError(401, 'NOT_SIGNED_IN', 'Not signed in.');
  }

  const { response, data } = await serviceRequest(
    `operators?id=eq.${encodeURIComponent(user.id)}&select=id`,
    { method: 'GET' }
  );
  if (!response.ok) {
    throw new HttpError(500, 'OPERATOR_LOOKUP_FAILED', 'Could not verify operator access.');
  }
  if (!Array.isArray(data) || data.length === 0) {
    throw new HttpError(403, 'OPERATOR_REQUIRED', 'Only operators can manage marketplace records.');
  }
  return user;
}

async function handleBuyers(body) {
  if (body.action === 'create') {
    const { company_name, contact_name, email, phone, location, buyer_type } = body;
    if (!company_name) {
      throw new HttpError(400, 'MISSING_FIELD', 'company_name is required.');
    }
    const { response, data } = await serviceRequest('buyers', {
      method: 'POST',
      body: JSON.stringify({
        company_name,
        contact_name: contact_name || null,
        email: email || null,
        phone: phone || null,
        location: location || null,
        buyer_type: buyer_type || null,
      }),
    });
    if (!response.ok) {
      throw new HttpError(400, 'BUYER_CREATE_FAILED', databaseError(data, 'Could not create buyer.'), data);
    }
    return { buyer: Array.isArray(data) ? data[0] : data };
  }

  if (body.action === 'list') {
    const { response, data } = await serviceRequest('buyers?select=*&order=company_name.asc', { method: 'GET' });
    if (!response.ok) {
      throw new HttpError(400, 'BUYER_LIST_FAILED', databaseError(data, 'Could not fetch buyers.'), data);
    }
    return { buyers: data };
  }

  throw new HttpError(400, 'UNKNOWN_ACTION', "Unknown action. Use 'create' or 'list'.");
}

async function handleListings(body, user) {
  if (body.action === 'create') {
    const { manifest_id, material_type, grade, available_weight, asking_price } = body;
    if (!manifest_id || !material_type || !available_weight) {
      throw new HttpError(400, 'MISSING_FIELD', 'manifest_id, material_type, and available_weight are required.');
    }
    const { response, data } = await serviceRequest('material_listings', {
      method: 'POST',
      body: JSON.stringify({
        manifest_id,
        seller_id: user.id,
        material_type,
        grade: grade || null,
        available_weight,
        asking_price: asking_price || null,
      }),
    });
    if (!response.ok) {
      throw new HttpError(400, 'LISTING_CREATE_FAILED', databaseError(data, 'Could not create listing.'), data);
    }
    return { listing: Array.isArray(data) ? data[0] : data };
  }

  if (body.action === 'list') {
    const query = body.status
      ? `material_listings?status=eq.${encodeURIComponent(body.status)}&select=*&order=created_at.desc`
      : 'material_listings?select=*&order=created_at.desc';
    const { response, data } = await serviceRequest(query, { method: 'GET' });
    if (!response.ok) {
      throw new HttpError(400, 'LISTING_LIST_FAILED', databaseError(data, 'Could not fetch listings.'), data);
    }
    return { listings: data };
  }

  if (body.action === 'update_status') {
    const { listing_id, status } = body;
    if (!listing_id || !status) {
      throw new HttpError(400, 'MISSING_FIELD', 'listing_id and status are required.');
    }
    const { response, data } = await serviceRequest(`material_listings?id=eq.${marketplaceId(listing_id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    if (!response.ok) {
      throw new HttpError(400, 'LISTING_STATUS_FAILED', databaseError(data, 'Could not update listing status.'), data);
    }
    return { listing: Array.isArray(data) ? data[0] : data };
  }

  throw new HttpError(400, 'UNKNOWN_ACTION', "Unknown action. Use 'create', 'list', or 'update_status'.");
}

async function handleOffers(body, user) {
  if (body.action === 'list') {
    const filters = [];
    if (body.listing_id) filters.push(`listing_id=eq.${marketplaceId(body.listing_id)}`);
    if (body.status) filters.push(`status=eq.${encodeURIComponent(body.status)}`);
    const query = `offers?${filters.length ? `${filters.join('&')}&` : ''}select=*&order=created_at.desc`;
    const { response, data } = await serviceRequest(query, { method: 'GET' });
    if (!response.ok) {
      throw new HttpError(400, 'OFFER_LIST_FAILED', databaseError(data, 'Could not fetch offers.'), data);
    }
    return { offers: data };
  }

  if (body.action === 'submit') {
    const { listing_id, buyer_id, offered_price, offered_weight } = body;
    if (!listing_id || !buyer_id || !offered_price || !offered_weight) {
      throw new HttpError(400, 'MISSING_FIELD', 'listing_id, buyer_id, offered_price, and offered_weight are required.');
    }
    const { response, data } = await serviceRequest('offers', {
      method: 'POST',
      body: JSON.stringify({ listing_id, buyer_id, offered_price, offered_weight }),
    });
    if (!response.ok) {
      throw new HttpError(400, 'OFFER_SUBMIT_FAILED', databaseError(data, 'Could not submit offer.'), data);
    }
    return { offer: Array.isArray(data) ? data[0] : data };
  }

  if (body.action === 'accept') {
    if (!body.offer_id) throw new HttpError(400, 'MISSING_FIELD', 'offer_id is required.');
    const { response, data } = await serviceRpc('accept_offer', {
      p_operator_id: user.id,
      p_offer_id: body.offer_id,
    });
    if (!response.ok) {
      throw new HttpError(400, 'OFFER_ACCEPT_FAILED', databaseError(data, 'Could not accept offer.'), data);
    }
    return { transaction: data };
  }

  if (body.action === 'reject') {
    if (!body.offer_id) throw new HttpError(400, 'MISSING_FIELD', 'offer_id is required.');
    const { response, data } = await serviceRequest(`offers?id=eq.${marketplaceId(body.offer_id)}&status=eq.PENDING`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'REJECTED' }),
    });
    if (!response.ok) {
      throw new HttpError(400, 'OFFER_REJECT_FAILED', databaseError(data, 'Could not reject offer.'), data);
    }
    if (Array.isArray(data) && data.length === 0) {
      throw new HttpError(409, 'OFFER_NOT_PENDING', 'Offer is not pending (already accepted, rejected, or withdrawn).');
    }
    return { offer: Array.isArray(data) ? data[0] : data };
  }

  throw new HttpError(400, 'UNKNOWN_ACTION', "Unknown action. Use 'list', 'submit', 'accept', or 'reject'.");
}

async function handleTransactions(body, user) {
  if (body.action === 'list') {
    const query = body.status
      ? `marketplace_transactions?status=eq.${encodeURIComponent(body.status)}&select=*&order=created_at.desc`
      : 'marketplace_transactions?select=*&order=created_at.desc';
    const { response, data } = await serviceRequest(query, { method: 'GET' });
    if (!response.ok) {
      throw new HttpError(400, 'TRANSACTION_LIST_FAILED', databaseError(data, 'Could not fetch transactions.'), data);
    }
    return { transactions: data };
  }

  if (body.action === 'complete') {
    if (!body.transaction_id) throw new HttpError(400, 'MISSING_FIELD', 'transaction_id is required.');
    const { response, data } = await serviceRpc('complete_transaction', {
      p_operator_id: user.id,
      p_transaction_id: body.transaction_id,
    });
    if (!response.ok) {
      throw new HttpError(400, 'TRANSACTION_COMPLETE_FAILED', databaseError(data, 'Could not complete transaction.'), data);
    }
    return { transaction: data };
  }

  throw new HttpError(400, 'UNKNOWN_ACTION', "Unknown action. Use 'list' or 'complete'.");
}

async function readRecoveryRows(path) {
  const { response, data } = await serviceRequest(path, { method: 'GET' });
  if (!response.ok || !Array.isArray(data)) {
    console.error('Operator recovery query failed', path.split('?')[0], response.status, data?.code);
    throw new HttpError(503, 'RECOVERY_UNAVAILABLE', 'This recovery data is unavailable.');
  }
  return data;
}

function evidencePreview(path, prefix) {
  return evidencePath(path, prefix) ? signedPreview(path) : null;
}

async function operatorJobEvidence(jobId) {
  if (!Number.isSafeInteger(jobId) || jobId <= 0) throw new HttpError(422, 'INVALID_JOB', 'Choose a recovery job.');
  const [job] = await readRecoveryRows(`jobs?id=eq.${jobId}&select=id,scan_id,driver_id,status,intake_id,passport_id&limit=1`);
  if (!job) throw new HttpError(404, 'JOB_NOT_FOUND', 'Recovery job not found.');
  const collection = await collectionForScan(readRecoveryRows, job.scan_id);
  const [context, pickupRows, intakeRows] = await Promise.all([
    collection ? loadCollectionEvidence(readRecoveryRows, collection) : null,
    uuid.test(job.driver_id || '') && uuid.test(job.scan_id || '')
      ? readRecoveryRows(`job_pickup_evidence?job_id=eq.${jobId}&scan_id=eq.${job.scan_id}&driver_user_id=eq.${job.driver_id}`
        + '&verification_status=eq.VERIFIED&select=id,object_path,captured_at,capture_angle,sha256_hex,ai_verification'
        + '&order=captured_at.asc&limit=4') : [],
    uuid.test(job.intake_id || '')
      ? readRecoveryRows(`intakes?id=eq.${job.intake_id}&select=id,intake_number,weight_lb&limit=1`) : [],
  ]);
  const validPickupPath = pickup => {
    if (typeof pickup.id !== 'string' || !uuid.test(pickup.id)) return false;
    const stem = [job.driver_id, jobId, pickup.id].join('/');
    // The original single-photo RPC stored <evidence-id>.jpg without an angle.
    return pickup.object_path === stem + '/image.jpg'
      || (pickup.capture_angle === null && pickup.object_path === stem + '.jpg');
  };
  if (!pickupRows.every(validPickupPath)) {
    throw new HttpError(503, 'PICKUP_EVIDENCE_INTEGRITY', 'Verified pickup evidence could not be safely opened.');
  }
  const pickupEvidence = await Promise.all(pickupRows.map(async (pickup) => ({
    id: pickup.id,
    captureAngle: pickup.capture_angle || null,
    capturedAt: pickup.captured_at,
    sha256: pickup.sha256_hex || null,
    photo: await signedPreview(pickup.object_path, { bucket: 'driver-pickup-evidence' }),
  })));
  const verification = pickupRows[0]?.ai_verification;
  const pickupComparison = verification && typeof verification === 'object'
    ? {
      verified: verification.verified === true,
      visuallyDistinct: verification.visually_distinct === true,
      pairs: Array.isArray(verification.pairs) ? verification.pairs : [],
      report: verification.report && typeof verification.report === 'object' ? verification.report : null,
    } : null;
  return {
    jobId: job.id, scanId: job.scan_id, status: job.status,
    collection: context ? await presentCollectionEvidence(context) : null,
    pickup: pickupEvidence[0] ?? null,
    pickupEvidence,
    pickupComparison,
    intake: intakeRows[0] ?? null, passportId: job.passport_id ?? null,
  };
}

async function handleRecovery(body, user) {
  if (body.action === 'authorize') return { operator: { id: user.id, email: user.email || null } };
  if (body.action === 'resident_requests') {
    const residentOutcomesRequired = secondaryEnabled();
    const params = { p_operator_id: user.id };
    const [rows, exceptions] = await Promise.all([
      valuationRpc('operator_list_resident_requests', params),
      residentOutcomesRequired ? valuationRpc('operator_secondary_exceptions', params) : [],
    ]);
    const requests = await Promise.all(rows.map(async (row) => {
      const prefix = `${row.resident_user_id}/${row.collection_id}/`;
      const [photo, additionalPhoto] = await Promise.all([evidencePreview(row.display_path, prefix), evidencePreview(row.supplemental_path, prefix)]);
      return { id: row.id, collectionId: row.collection_id, itemId: row.item_id, kind: row.kind,
        reason: row.reason, status: row.status, summary: row.summary, createdAt: row.created_at, photo, additionalPhoto };
    }));
    const secondary = await Promise.all(exceptions.filter((entry) => !entry.operator_request_id).map(async (entry) => {
      const prefix = `${entry.resident_id}/${entry.collection_id}/review/`;
      const photos = await Promise.all([entry.primary_hash, entry.secondary_hash, entry.followup_sha256]
        .filter((hash) => /^[a-f0-9]{64}$/.test(hash)).map((hash) => evidencePreview(`${prefix}${hash}.jpg`, prefix)));
      return { id: entry.capture_id, collectionId: entry.collection_id, kind: 'secondary_exception',
        reason: entry.reason_codes.join(', '), status: 'in_review', summary: entry.summary, createdAt: entry.updated_at,
        photo: photos[0], additionalPhoto: photos[1], followupPhoto: photos[2],
        confidence: entry.result?.identification?.confidence ?? null,
        handlingHold: entry.reason_codes.includes('handling_hold') };
    }));
    return { residentOutcomesRequired, requests: [...requests, ...secondary] };
  }
  if (body.action === 'close_secondary_exception') {
    if (!secondaryEnabled() || typeof body.requestId !== 'string' || !uuid.test(body.requestId)
      || !['keep_private','do_not_move','contact_support'].includes(body.outcome)
      || typeof body.reason !== 'string' || !body.reason.trim() || body.reason.length > 1000) {
      throw new HttpError(422, 'RESIDENT_OUTCOME_REQUIRED', 'Choose the Resident next step and provide a reason.');
    }
    const closed = await valuationRpc('operator_close_secondary_exception', {
      p_operator: user.id, p_capture: body.requestId, p_outcome: body.outcome, p_reason: body.reason.trim(),
    });
    if (!closed) throw new HttpError(409, 'REVIEW_CHANGED', 'Refresh the queue and review this exception again.');
    return { closed };
  }
  if (body.action === 'update_resident_request') {
    if (typeof body.requestId !== 'string' || !uuid.test(body.requestId) || !['in_review','resolved'].includes(body.status)) {
      throw new HttpError(422, 'INVALID_REQUEST_STATUS', 'Choose a valid request status.');
    }
    if (body.status === 'resolved' && secondaryEnabled()) {
      if (!['keep_private','replace_photo','do_not_move','contact_support'].includes(body.outcome)) {
        throw new HttpError(422, 'RESIDENT_OUTCOME_REQUIRED', 'Choose the next step the Resident will see.');
      }
      return { request: await valuationRpc('operator_resolve_resident_request', {
        p_operator: user.id, p_request: body.requestId, p_outcome: body.outcome,
      }) };
    }
    return { request: await valuationRpc('operator_review_resident_request', {
      p_operator_id: user.id, p_request_id: body.requestId, p_status: body.status,
    }) };
  }
  if (body.action === 'jobs') return { jobs: await readRecoveryRows('jobs?select=id,source_type,scan_id,driver_id,status,created_at,pickup_verified_at&order=created_at.desc&limit=50') };
  if (body.action === 'bounties') return { jobs: await readRecoveryRows('jobs?source_type=eq.bounty&select=id,scan_id,driver_id,status,created_at,pickup_verified_at&order=created_at.desc&limit=50') };
  if (body.action === 'job_evidence') return operatorJobEvidence(body.jobId);
  const fields = 'id,resident_id,resident_user_id,created_at,staged_scan_id,item_count,final_staging_photo_path';
  if (body.action === 'list') {
    const collections = await readRecoveryRows(`scan_collections?status=eq.STAGED_LOCKED&select=id,created_at,item_count&order=created_at.desc&limit=50`);
    return { collections };
  }
  if (!['detail', 'record_review'].includes(body.action) || typeof body.collectionId !== 'string' || !uuid.test(body.collectionId)) {
    throw new HttpError(400, 'INVALID_RECOVERY_REQUEST', 'Choose a locked collection to review.');
  }
  const id = body.collectionId;
  if (body.action === 'record_review') {
    if (typeof body.requestId !== 'string' || !uuid.test(body.requestId) || typeof body.decision !== 'string'
      || typeof body.reason !== 'string' || body.reason.trim().length < 1 || body.reason.length > 1000
      || typeof body.finalPhotoReviewed !== 'boolean') {
      throw new HttpError(422, 'INVALID_RECOVERY_REQUEST', 'Choose a review decision and enter a reason.');
    }
    const { response, data } = await serviceRpc('operator_record_collection_review', {
      p_operator_id: user.id,
      p_collection_id: id,
      p_request_id: body.requestId,
      p_decision: body.decision,
      p_reason: body.reason.trim(),
      p_final_photo_reviewed: body.finalPhotoReviewed,
    });
    if (!response.ok) {
      if (data?.code === '42501') throw new HttpError(403, 'OPERATOR_REQUIRED', 'Review commands are unavailable for this account.');
      if (['22023', '55000', '23505'].includes(data?.code)) {
        throw new HttpError(409, 'REVIEW_CONFLICT', databaseError(data, 'This review could not be recorded.'));
      }
      throw new HttpError(503, 'REVIEW_UNAVAILABLE', 'Review recording is unavailable.');
    }
    return { review: data };
  }
  const [collection] = await readRecoveryRows(`scan_collections?id=eq.${id}&status=eq.STAGED_LOCKED&select=${fields}&limit=1`);
  if (!collection) throw new HttpError(404, 'COLLECTION_NOT_FOUND', 'Locked collection not found.');
  const [inventory, offers, events, audit] = await Promise.all([
    readRecoveryRows(`scan_collection_items?collection_id=eq.${id}&status=eq.accepted&select=id,summary,normalized_materials,evidence_object_path,estimated_value_low,estimated_value_high,client_item_id,analysis_id&order=created_at.asc&limit=100`),
    collection.staged_scan_id ? readRecoveryRows(`scan_offer_estimates_private?scan_id=eq.${collection.staged_scan_id}&select=estimated_total_high_usd,resident_offer_usd,driver_offer_usd,watchtower_share_usd`) : [],
    readRecoveryRows(`material_events?collection_id=eq.${id}&select=event_type,routing_action,routing_reason,created_at&order=created_at.desc&limit=30`),
    serviceRequest(`operator_collection_reviews?collection_id=eq.${id}&select=operator_user_id,decision,reason,final_photo_reviewed,created_at&order=created_at.desc&limit=50`, { method: 'GET' }),
  ]);
  const photo = (path) => evidencePreview(path, `${collection.resident_user_id}/${collection.id}/`);
  const stagingReport = stagingEnabled()
    ? await valuationRpc('operator_read_staging_verification', { p_operator: user.id, p_collection: id }) : null;
  const captures = inventory.map((item) => item.client_item_id).filter((captureId) => uuid.test(captureId));
  const recorded = captures.length ? await serviceRequest(
    `scan_capture_analyses?resident_user_id=eq.${collection.resident_user_id}&capture_id=in.(${captures.join(',')})&select=capture_id,analysis`,
    { method: 'GET' },
  ) : null;
  const provenance = new Map(recorded?.response.ok && Array.isArray(recorded.data)
    ? recorded.data.map((row) => [row.capture_id, row.analysis]) : []);
  const items = await Promise.all(inventory.map(async (item) => {
    const analysis = provenance.get(item.client_item_id);
    const evidence = analysis?.analysisId === item.analysis_id ? analysis : null;
    const [primary, additional] = await Promise.all([
      photo(item.evidence_object_path), photo(evidence?.additionalEvidenceObjectPath),
    ]);
    return {
      id: item.id, summary: item.summary, materials: item.normalized_materials,
      photo: primary, additionalPhoto: additional,
      estimatedGrossLow: offers[0] ? item.estimated_value_low ?? null : null,
      estimatedGrossHigh: offers[0] ? item.estimated_value_high ?? null : null,
      valuationEvidence: evidence?.valuationStatus === 'approved' ? 'Approved evidence receipt' : null,
    };
  }));
  return {
    collectionId: collection.id, residentId: collection.resident_id, createdAt: collection.created_at,
    itemCount: collection.item_count, estimate: offers[0] || null, items, events,
    finalPhoto: await photo(collection.final_staging_photo_path), fundingStatus: 'Not verified',
    ...(stagingReport ? { verification: {
      ...stagingReport.report,
      photos: await Promise.all(stagingReport.evidence.map(async (entry) => ({
        id: entry.id, url: await photo(`${collection.resident_user_id}/${collection.id}/staging/${entry.id}.jpg`),
      }))),
    } } : {}),
    reviews: audit.response.ok && Array.isArray(audit.data) ? audit.data : null,
  };
}

async function valuationRpc(name, args) {
  const { response, data } = await serviceRpc(name, args);
  if (response.ok) return data;
  if (data?.code === '42501') throw new HttpError(403, 'OPERATOR_REQUIRED', 'Valuation commands require Operator access.');
  if (['22023', '55000', '23505', '40001'].includes(data?.code)) {
    throw new HttpError(409, 'VALUATION_CONFLICT', databaseError(data, 'The valuation could not be recorded.'));
  }
  console.error('Operator valuation RPC failed', name, response.status, data?.code);
  throw new HttpError(503, 'VALUATION_UNAVAILABLE', 'Valuation recording is unavailable.');
}

async function handleValuation(body, user) {
  const commodity = require('../server/commodity-index-service');
  if (commodity.reviewActions.has(body.action)) {
    if (!commodity.stagingFlag('WATCHTOWER_COMMODITY_REVIEW_ENABLED')) throw new HttpError(403,'COMMODITY_REVIEW_DISABLED','Commodity review is disabled.');
    let request;
    try { request=commodity.reviewRequest(body,user.id); }
    catch (error) { if(error.status===422) throw new HttpError(422,error.code,error.message); throw error; }
    return {review:await valuationRpc(request.rpc,request.args)};
  }

  if (["check_classification","record_classification"].includes(body.action)) { if(typeof body.itemId!=="string" || !uuid.test(body.itemId)) throw new HttpError(422,"INVALID_ASSET","Choose a saved asset."); const params={p_operator_id:user.id,p_item_id:body.itemId}; if(body.action==="check_classification") return {eligible:await valuationRpc("operator_check_classification_eligibility",params)}; const limits={objectName:200,reason:1000,evidenceReference:1000}; if(typeof body.requestId!=="string" || !uuid.test(body.requestId) || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion<0 || !["circuit_board","processor","computer_memory","connector_scrap","electronics_device","hard_drive","electronics_parts"].includes(body.materialId) || Object.entries(limits).some(([key,max])=>typeof body[key]!=="string" || !body[key].trim() || body[key].trim().length>max)) throw new HttpError(422,"INVALID_CLASSIFICATION","Provide verified classification, reason and evidence."); return {correction:await valuationRpc("operator_record_classification_correction",{...params,p_request_id:body.requestId,p_expected_version:body.expectedVersion,p_object_name:body.objectName.trim(),p_material_id:body.materialId,p_reason:body.reason.trim(),p_evidence_reference:body.evidenceReference.trim()})}; }
  if (['read_recovery_plans','record_recovery_plan'].includes(body.action)) {
    if (typeof body.itemId !== 'string' || !uuid.test(body.itemId)) {
      throw new HttpError(422, 'INVALID_RECOVERY_PLAN', 'Choose a saved asset.');
    }
    const params = { p_operator_id: user.id, p_item_id: body.itemId };
    if (body.action === 'read_recovery_plans') {
      return { plans: await valuationRpc('operator_read_asset_recovery_plans', params) };
    }
    const limits = { buyerProspect:500, evidenceNeeded:2000, commercialNotes:2000, nextAction:1000 };
    if (typeof body.requestId !== 'string' || !uuid.test(body.requestId)
      || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0
      || !['whole_asset_resale','parts_recovery','material_recycling','specialist_review','hold'].includes(body.pathway)
      || Object.entries(limits).some(([key,max]) => typeof body[key] !== 'string' || body[key].length > max)
      || !body.nextAction.trim()) {
      throw new HttpError(422, 'INVALID_RECOVERY_PLAN', 'Choose a recovery pathway and next action.');
    }
    return { plan: await valuationRpc('operator_record_asset_recovery_plan', {
      ...params, p_request_id: body.requestId, p_expected_version: body.expectedVersion,
      p_pathway: body.pathway, p_buyer_prospect: body.buyerProspect.trim(),
      p_evidence_needed: body.evidenceNeeded.trim(), p_commercial_notes: body.commercialNotes.trim(),
      p_next_action: body.nextAction.trim(),
    }) };
  }
  if (body.action === 'catalog_sources') {
    const states = await readRecoveryRows('buyer_public_catalog_state?select=source_id,status,observed_at,content_hash,approval_reference,buyer_public_catalog_snapshots(effective_on)');
    return { sources: Object.entries(sources).map(([id, source]) => {
      const state = states.find((record) => record.source_id === id);
      const approval = sourceApproval(id);
      const enabled = Boolean(source.format && approval);
      const available = state?.status === 'available';
      const effectiveOn = state?.buyer_public_catalog_snapshots?.effective_on ?? null;
      const status = !source.format && approval ? 'adapter_pending' : !enabled ? 'permission_pending'
        : !state || state.approval_reference !== approval ? 'awaiting_refresh'
        : available && !catalogFresh(effectiveOn, state.observed_at) ? 'stale' : state.status;
      return { id, facility: source.facility, url: source.url, status, effectiveOn,
        observedAt: state?.observed_at, revision: state?.content_hash, enabled };
    }) };
  }
  if (['catalog_history', 'catalog_snapshot', 'refresh_catalog'].includes(body.action)) {
    if (typeof body.sourceId !== 'string' || !Object.hasOwn(sources, body.sourceId)) {
      throw new HttpError(422, 'INVALID_SOURCE', 'Select a registered buyer source.');
    }
    if (body.action === 'refresh_catalog') return { result: await refreshSource(body.sourceId, valuationRpc) };
    if (body.action === 'catalog_history') return { changes: await readRecoveryRows(
      `buyer_public_catalog_changes?source_id=eq.${body.sourceId}&select=observed_at,status,old_hash,new_hash,added,changed,removed&order=observed_at.desc&limit=45`) };
    if (typeof body.revision !== 'string' || !/^[a-f0-9]{64}$/.test(body.revision)) {
      throw new HttpError(422, 'INVALID_REVISION', 'Choose an observed catalog revision.');
    }
    const [snapshot] = await readRecoveryRows(`buyer_public_catalog_snapshots?source_id=eq.${body.sourceId}&content_hash=eq.${body.revision}&select=effective_on,first_observed_at,facility,source_url,rows&limit=1`);
    if (!snapshot) throw new HttpError(404, 'CATALOG_NOT_FOUND', 'Catalog revision is unavailable.');
    return { snapshot };
  }
  if (body.action === 'list') {
    const filter = 'status=eq.accepted&evidence_status=eq.attached&estimated_value_high=is.null&scan_collections.status=in.(DRAFT,READY_TO_STAGE)';
    const items = await readRecoveryRows(`scan_collection_items?${filter}&select=id,summary,scan_collections!inner(status)&order=created_at.desc,id&limit=50`);
    return { items };
  }
  if (['ticket_confirm_settlement','ticket_clear_near_duplicate'].includes(body.action)) {
    if (!commodity.stagingFlag('WATCHTOWER_COMMODITY_REVIEW_ENABLED')) throw new HttpError(403,'COMMODITY_REVIEW_DISABLED','Commodity review is disabled.');
    if (process.env.WATCHTOWER_SCALE_TICKETS_ENABLED!=='true'||process.env.VERCEL_ENV==='production'
      ||process.env.SUPABASE_EXPECTED_PROJECT_REF!==require('../server/pilot-isolation').STAGING_REF) throw new HttpError(403,'TICKET_REVIEW_DISABLED','Ticket review is disabled.');
    if(typeof body.ticket_id!=='string'||!uuid.test(body.ticket_id)||typeof body.evidence_reference!=='string'||!body.evidence_reference.trim()||body.evidence_reference.trim().length>500||body.independent_confirmation!==true)
      throw new HttpError(422,'TICKET_REVIEW_EVIDENCE_REQUIRED','Provide independent settlement evidence and confirm the review.');
    return {review:await valuationRpc(body.action,{p_ticket:body.ticket_id,p_operator:user.id,p_evidence_reference:body.evidence_reference.trim()})};
  }
  if (['preview_commodity_evidence_import','record_commodity_evidence_import'].includes(body.action)) {
    if (process.env.WATCHTOWER_COMMODITY_EVIDENCE_ENABLED !== 'true' || process.env.VERCEL_ENV === 'production'
      || process.env.SUPABASE_EXPECTED_PROJECT_REF !== require('../server/pilot-isolation').STAGING_REF) {
      throw new HttpError(403,'COMMODITY_EVIDENCE_DISABLED','Commodity evidence import is disabled.');
    }
    const batch = await prepareCommodityEvidenceImport(body.batch,{rpc:valuationRpc});
    if (!batch.fingerprint) throw new HttpError(422,'INVALID_COMMODITY_EVIDENCE',batch.error || 'Review rejected evidence rows.',batch.errors);
    if (body.action === 'preview_commodity_evidence_import') return {batch};
    if (body.fingerprint !== batch.fingerprint) throw new HttpError(409,'IMPORT_PREVIEW_REQUIRED','Review the current evidence batch before recording.');
    return {recorded:await valuationRpc('operator_record_commodity_evidence_import',{
      p_operator_id:user.id,p_fingerprint:batch.fingerprint,p_source_kind:batch.sourceKind,
      p_source_reference:batch.sourceReference,p_authorization_reference:batch.authorizationReference,p_candidates:batch.candidates,
    })};
  }
  if (body.action === 'preview_quote_import' || body.action === 'record_quote_import') {
    const batch = prepareBuyerRateImport(body.batch);
    if (!batch.fingerprint) {
      throw new HttpError(422, 'INVALID_BUYER_RATE_IMPORT', batch.error || 'Review the rejected rows before recording this batch.', batch.errors);
    }
    if (body.action === 'preview_quote_import') return { batch };
    if (body.fingerprint !== batch.fingerprint) {
      throw new HttpError(409, 'IMPORT_PREVIEW_REQUIRED', 'Review the current batch before recording it.');
    }
    const recorded = await valuationRpc('operator_record_buyer_rate_import', {
      p_operator_id: user.id, p_fingerprint: batch.fingerprint, p_source_kind: batch.sourceKind,
      p_source_reference: batch.sourceReference, p_authorization_reference: batch.authorizationReference,
      p_candidates: batch.candidates,
    });
    return { recorded };
  }

  const manual = ['preview_manual_revaluation','record_manual_revaluation'].includes(body.action);
  const apply = ['apply_revaluation','record_manual_revaluation'].includes(body.action);
  if ((!apply && !manual && body.action !== 'preview_revaluation') || typeof body.itemId !== 'string' || !uuid.test(body.itemId)) {
    throw new HttpError(400, 'INVALID_VALUATION_REQUEST', 'Choose saved inventory to value.');
  }
  if ((manual || apply) && (typeof body.requestId !== 'string' || !uuid.test(body.requestId))) {
    throw new HttpError(422, 'INVALID_VALUATION_REQUEST', 'A valuation request identifier is required.');
  }
  if (apply && ((!manual && (typeof body.approvalId !== 'string' || !uuid.test(body.approvalId)))
    || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0
    || typeof body.reason !== 'string' || !body.reason.trim() || body.reason.length > 1000)) {
    throw new HttpError(422, 'INVALID_VALUATION_REQUEST', 'Review an approved valuation and provide a reason.');
  }
  const context = await valuationRpc('operator_saved_asset_valuation_context', { p_operator_id: user.id, p_item_id: body.itemId });
  if (!context) throw new HttpError(404, 'SAVED_ASSET_NOT_FOUND', 'Saved inventory was not found.');
  const correction = await valuationRpc('operator_read_asset_classification', {
    p_operator_id: user.id, p_item_id: body.itemId,
  });
  const eligible = correction?.request_id && context.available
    ? await valuationRpc('operator_check_classification_eligibility', {
      p_operator_id: user.id, p_item_id: body.itemId,
    }) : false;
  const resolvedIdentification = correctedIdentification(context.identification, eligible === true ? correction : null);
  const effectiveIdentification = correction?.request_id && resolvedIdentification === context.identification
    ? null : resolvedIdentification;
  const allowedMaterials = matchingMaterials(effectiveIdentification);
  const classificationStatus = !context.available ? 'asset_unavailable'
    : correction?.request_id && eligible !== true ? 'correction_needs_reverification'
      : allowedMaterials.length ? 'matched' : 'no_compatible_category';
  if (manual) {
    const review = reviewedQuote(body.quote || {}, user.id, body.requestId);
    const retry = apply && context.recorded?.request_id === body.requestId.toLowerCase();
    const estimate = review && context.available ? approvedValuation(effectiveIdentification, review) : null;
    if (!review || (!retry && (!estimate || (apply && context.version !== body.expectedVersion)))) {
      throw new HttpError(422, 'INVALID_QUOTE_EVIDENCE', 'Review the material, measurements, current quotation and recovery costs before recording.');
    }
    if (!apply) return { offer: estimate, expectedVersion: context.version };
    const recorded = await valuationRpc('operator_record_saved_asset_quote', {
      p_operator_id: user.id, p_item_id: body.itemId, p_request_id: body.requestId,
      p_expected_version: body.expectedVersion, p_reason: body.reason.trim(),
      p_gross: retry ? context.recorded.estimated_gross_usd : estimate.grossHighUsd,
      p_rate: review.buyer_rate, p_measurement: review.measurement, p_costs: review.recovery_costs,
    });
    return { recorded };
  }
  const offer = context.available ? approvedValuation(effectiveIdentification, context.approval) : null;
  if (!apply) {
    const [photo, additionalPhoto] = await Promise.all([
      evidencePreview(context.evidencePath, context.evidencePrefix),
      evidencePreview(context.additionalEvidencePath, context.evidencePrefix),
    ]);
    const identification = context.identification;
    const assessment = {
      summary: residentLabel(context.summary, 'Recorded asset'),
      identification: residentAsset(identification),
      recommendation: residentLabel(identification?.recoveryReason, 'Verify the item and recovery route during physical inspection.'),
      pricing: offer ? { basis: 'Verified supplier quotation and scale measurement',
        grade: residentLabel(offer.grade), weightLb: offer.weightHighLb,
        expiresAt: offer.expiresAt, estimatedResidentUsd: offer.residentHighUsd } : null,
    };
    return { summary: context.summary, expectedVersion: context.version, offer, photo, additionalPhoto, assessment,
      available: context.available, allowedMaterials, classificationStatus,
      correctionEligible: correction?.request_id ? eligible === true : null, correction };
  }

  const retry = context.recorded?.request_id === body.requestId.toLowerCase();
  if (!retry && (!offer || offer.approvalId !== body.approvalId.toLowerCase() || context.version !== body.expectedVersion)) {
    throw new HttpError(409, 'VALUATION_CONFLICT', 'The saved asset needs a current approved quote and a fresh preview.');
  }
  // A replay returns the original audit receipt even after expiration or collection lock.
  const gross = retry ? context.recorded.estimated_gross_usd : offer.grossHighUsd;
  const recorded = await valuationRpc('operator_apply_saved_asset_valuation', {
    p_operator_id: user.id, p_item_id: body.itemId, p_approval_id: body.approvalId,
    p_expected_version: body.expectedVersion, p_request_id: body.requestId,
    p_expected_gross_usd: gross, p_reason: body.reason.trim(),
  });
  return { recorded };
}

module.exports = async function handler(req, res) {
  const resource = parseResource(req);
  if (['buyers','listings','offers','transactions'].includes(resource)) return require('../server/pilot-isolation').denyPilotRoute(req,res);
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
  }

  if (!resource) {
    return sendError(res, 400, 'INVALID_RESOURCE', 'A valid marketplace resource is required.');
  }
  try {
    getSupabaseConfig();
  } catch (_) {
    return sendError(res, 500, 'SERVER_MISCONFIGURED', 'Marketplace server configuration is unavailable.');
  }

  try {
    const body = parseBody(req);
    const bearer = typeof req.headers?.authorization === 'string' && req.headers.authorization.match(/^Bearer\s+(\S+)$/i)?.[1];
    const privateResource = resource === 'recovery' || resource === 'valuation';
    if (privateResource) res.setHeader('Cache-Control', 'no-store');
    const user = await requireOperator(bearer || (privateResource || req.headers?.authorization !== undefined ? null : body.access_token));
    if (resource === 'recovery') return res.status(200).json(await handleRecovery(body, user));
    if (resource === 'valuation') return res.status(200).json(await handleValuation(body, user));

    let payload;
    if (resource === 'buyers') payload = await handleBuyers(body);
    if (resource === 'listings') payload = await handleListings(body, user);
    if (resource === 'offers') payload = await handleOffers(body, user);
    if (resource === 'transactions') payload = await handleTransactions(body, user);

    return res.status(200).json(payload);
  } catch (error) {
    if (error instanceof HttpError) {
      return sendError(res, error.status, error.code, error.message, error.detail);
    }
    console.error('MARKETPLACE: unhandled failure', error && error.stack ? error.stack : error);
    return sendError(res, 500, 'MARKETPLACE_FAILED', 'Marketplace operation failed.');
  }
};
