// Watchtower marketplace control plane.
// Compatibility rewrites in vercel.json route the former buyers, listings,
// offers, and transactions endpoints here with a server-selected resource.

const { getSupabaseConfig } = require('../server/supabase-config');
const { signedPreview } = require('../server/resident');
const RESOURCES = new Set(['buyers', 'listings', 'offers', 'transactions', 'recovery']);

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
    const { response, data } = await serviceRequest(`material_listings?id=eq.${listing_id}`, {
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
    if (body.listing_id) filters.push(`listing_id=eq.${body.listing_id}`);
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
    const { response, data } = await serviceRequest(`offers?id=eq.${body.offer_id}&status=eq.PENDING`, {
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

async function handleRecovery(body, user) {
  if (body.action === 'authorize') return { operator: { id: user.id, email: user.email || null } };
  if (body.action === 'jobs') return { jobs: await readRecoveryRows('jobs?select=id,status,created_at&order=created_at.desc&limit=50') };
  const fields = 'id,resident_id,resident_user_id,created_at,staged_scan_id,item_count,final_staging_photo_path';
  if (body.action === 'list') {
    const collections = await readRecoveryRows(`scan_collections?status=eq.STAGED_LOCKED&select=id,created_at,item_count&order=created_at.desc&limit=50`);
    return { collections };
  }
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  if (!['detail', 'record_review'].includes(body.action) || !uuid.test(body.collectionId || '')) {
    throw new HttpError(400, 'INVALID_RECOVERY_REQUEST', 'Choose a locked collection to review.');
  }
  const id = body.collectionId;
  if (body.action === 'record_review') {
    if (!uuid.test(body.requestId || '') || typeof body.decision !== 'string'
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
    readRecoveryRows(`scan_collection_items?collection_id=eq.${id}&status=eq.accepted&select=summary,normalized_materials,evidence_object_path,estimated_value_low,estimated_value_high,client_item_id,analysis_id&order=created_at.asc&limit=100`),
    collection.staged_scan_id ? readRecoveryRows(`scan_offer_estimates_private?scan_id=eq.${collection.staged_scan_id}&select=estimated_total_high_usd,resident_offer_usd,driver_offer_usd,watchtower_share_usd`) : [],
    readRecoveryRows(`material_events?collection_id=eq.${id}&select=event_type,routing_action,routing_reason,created_at&order=created_at.desc&limit=30`),
    serviceRequest(`operator_collection_reviews?collection_id=eq.${id}&select=operator_user_id,decision,reason,final_photo_reviewed,created_at&order=created_at.desc&limit=50`, { method: 'GET' }),
  ]);
  const prefix = `${collection.resident_user_id}/${collection.id}/`;
  const photo = (path) => typeof path === 'string' && path.startsWith(prefix) && /^[a-z0-9/._-]+$/i.test(path) && !path.includes('..') ? signedPreview(path) : null;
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
      summary: item.summary, materials: item.normalized_materials,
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
    reviews: audit.response.ok && Array.isArray(audit.data) ? audit.data : null,
  };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
  }

  const resource = parseResource(req);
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
    const user = await requireOperator(bearer || (resource !== 'recovery' ? body.access_token : null));
    if (resource === 'recovery') {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json(await handleRecovery(body, user));
    }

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
