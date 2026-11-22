const crypto = require('node:crypto');
const { verifyPickupImage } = require('../server/pickup-verification');
const { getSupabaseConfig } = require('../server/supabase-config');

const {
  SUPABASE_URL,
  SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
} = getSupabaseConfig();

function fail(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

function bearer(req) {
  return /^Bearer\s+(.+)$/i.exec(req.headers?.authorization || '')?.[1] || null;
}

async function request(path, options = {}, key = SERVICE_KEY) {
  const response = await fetch(`${SUPABASE_URL}${path}`, {
    ...options,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || data.error || 'Supabase request failed.');
    error.status = data.code === '42501' ? 403 : data.code === '22023' ? 422 : data.code === '55000' ? 409 : response.status;
    throw error;
  }
  return data;
}

async function authenticate(req) {
  const token = bearer(req);
  if (!token || !ANON_KEY) throw Object.assign(new Error('Authentication required.'), { status: 401 });
  const user = await request('/auth/v1/user', { method: 'GET' }, token);
  const drivers = await request(`/rest/v1/drivers?user_id=eq.${encodeURIComponent(user.id)}&verification_status=eq.verified&select=user_id`);
  if (!Array.isArray(drivers) || !drivers.length) throw Object.assign(new Error('Verified Driver privilege required.'), { status: 403 });
  return user;
}

async function signedResidentPreview(path) {
  if (!path) return null;
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/collection-evidence/${path}`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresIn: 300 }),
  });
  const data = await response.json().catch(() => ({}));
  return response.ok && data.signedURL ? `${SUPABASE_URL}/storage/v1${data.signedURL}` : null;
}

async function loadScansByIds(ids) {
  if (!ids.length) return [];
  return request(`/rest/v1/scans?id=in.(${ids.map(encodeURIComponent).join(',')})&select=id,summary,items_seen,pickup_lat,pickup_lng,pickup_photo_url,bounty_status`);
}

async function loadDriverOffersByScanIds(ids) {
  if (!ids.length) return new Map();
  const rows = await request(`/rest/v1/scan_offer_estimates_private?scan_id=in.(${ids.map(encodeURIComponent).join(',')})&select=scan_id,driver_offer_usd`);
  return new Map(rows.map((row) => [row.scan_id, Number(row.driver_offer_usd)]));
}

async function activeLoad(driverId) {
  const jobs = await request(`/rest/v1/jobs?driver_id=eq.${encodeURIComponent(driverId)}&status=eq.PICKUP_VERIFIED&select=id,scan_id,status,pickup_verified_at&order=pickup_verified_at.desc`);
  const scans = await loadScansByIds(jobs.map((job) => job.scan_id));
  const offers = await loadDriverOffersByScanIds(jobs.map((job) => job.scan_id));
  const byId = new Map(scans.map((scan) => [scan.id, scan]));
  const pickups = jobs.map((job) => ({
    ...job,
    scan: byId.get(job.scan_id) || null,
    estimatedDriverOfferUsd: offers.get(job.scan_id) || 0,
  }));
  const estimatedDriverOfferUsd = pickups.reduce((sum, item) => sum + item.estimatedDriverOfferUsd, 0);
  return { count: pickups.length, estimatedDriverOfferUsd, pickups };
}

async function mapPayload(user) {
  const [jobs, load] = await Promise.all([
    request('/rest/v1/jobs?status=eq.PENDING&source_type=eq.bounty&select=id,scan_id,status&order=created_at.asc'),
    activeLoad(user.id),
  ]);
  const scans = await loadScansByIds(jobs.map((job) => job.scan_id));
  const offers = await loadDriverOffersByScanIds(jobs.map((job) => job.scan_id));
  const jobByScan = new Map(jobs.map((job) => [job.scan_id, job]));
  const bounties = await Promise.all(scans
    .filter((scan) => scan.bounty_status === 'open' && scan.pickup_lat != null && scan.pickup_lng != null && offers.has(scan.id))
    .map(async (scan) => ({
      jobId: jobByScan.get(scan.id).id,
      scanId: scan.id,
      material: Array.isArray(scan.items_seen) ? scan.items_seen.join(', ') : (scan.summary || 'Recyclable material'),
      estimatedDriverOfferUsd: offers.get(scan.id),
      latitude: Number(scan.pickup_lat),
      longitude: Number(scan.pickup_lng),
      residentEvidencePreviewUrl: await signedResidentPreview(scan.pickup_photo_url),
    })));
  return { bounties, activeLoad: load };
}

async function uploadEvidence(path, imageBase64) {
  const bytes = Buffer.from(imageBase64, 'base64');
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw Object.assign(new Error('Driver evidence is invalid or too large.'), { status: 422 });
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/driver-pickup-evidence/${path}`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'image/jpeg',
      'x-upsert': 'false',
    },
    body: bytes,
  });
  if (!response.ok) {
    const message = await response.text().catch(() => '');
    if (response.status !== 409 && !/duplicate|already exists/i.test(message)) throw Object.assign(new Error('Driver evidence upload failed.'), { status: 502 });
  }
}

async function verify(req, res, user) {
  const body = req.body || {};
  const jobId = Number(body.jobId);
  const evidenceId = String(body.idempotencyKey || '');
  const latitude = Number(body.latitude);
  const longitude = Number(body.longitude);
  const gpsAccuracyM = Number(body.gpsAccuracyM);
  if (!Number.isInteger(jobId) || !crypto.randomUUID || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(evidenceId)
      || !body.imageBase64 || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
      || !Number.isFinite(longitude) || longitude < -180 || longitude > 180
      || !Number.isFinite(gpsAccuracyM) || gpsAccuracyM <= 0 || gpsAccuracyM > 100) {
    return fail(res, 422, 'validation_error', 'Complete Driver evidence, GPS, and idempotency are required.');
  }

  const owned = await request(`/rest/v1/jobs?id=eq.${jobId}&driver_id=eq.${encodeURIComponent(user.id)}&status=eq.ARRIVED&select=id,scan_id`);
  if (!owned.length) return fail(res, 409, 'job_not_arrived', 'The claimed job must be ARRIVED before verification.');

  const aiVerification = await verifyPickupImage(body.imageBase64, 'image/jpeg');
  if (!aiVerification.looks_like_staged_material) {
    return fail(res, 422, 'evidence_not_verified', aiVerification.note || 'Pickup evidence could not be verified.');
  }

  const objectPath = `${user.id}/${jobId}/${evidenceId}.jpg`;
  await uploadEvidence(objectPath, body.imageBase64);
  const capturedAt = new Date().toISOString();
  const job = await request('/rest/v1/rpc/job_verify_pickup', {
    method: 'POST',
    body: JSON.stringify({
      p_evidence_id: evidenceId,
      p_job_id: jobId,
      p_driver_user_id: user.id,
      p_object_path: objectPath,
      p_captured_at: capturedAt,
      p_latitude: latitude,
      p_longitude: longitude,
      p_gps_accuracy_m: gpsAccuracyM,
      p_ai_verification: aiVerification,
    }),
  });
  return res.status(200).json({ job, evidence: { id: evidenceId, capturedAt, verificationStatus: 'VERIFIED' }, activeLoad: await activeLoad(user.id) });
}

module.exports = async function handler(req, res) {
  if (!SERVICE_KEY) return fail(res, 500, 'server_configuration', 'Driver service is not configured.');
  try {
    const user = await authenticate(req);
    if (req.method === 'GET' && String(req.query?.resource || '') === 'map') return res.status(200).json(await mapPayload(user));
    if (req.method === 'POST' && String(req.query?.resource || '') === 'verify') return verify(req, res, user);
    res.setHeader('Allow', 'GET, POST');
    return fail(res, 405, 'method_not_allowed', 'Unsupported Driver operation.');
  } catch (error) {
    return fail(res, error.status || 500, error.status === 401 ? 'unauthorized' : error.status === 403 ? 'forbidden' : 'server_failure', error.status ? error.message : 'Driver operation failed.');
  }
};
