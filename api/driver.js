const { getSupabaseConfig } = require('../server/supabase-config');
const { auth, signedPreview } = require('../server/resident');
const { collectionForScan, loadCollectionEvidence, presentCollectionEvidence, pickupPhoto, comparePickup } = require('../server/custody-evidence');

function fail(res, status, code, message) {
  return res.status(status).json({ error: { code, message } });
}

function serviceHeaders(key) {
  return { apikey: key, ...(!key.startsWith('sb_secret_') ? { Authorization: `Bearer ${key}` } : {}) };
}

async function request(path, options = {}) {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: key } = getSupabaseConfig();
  const response = await fetch(`${SUPABASE_URL}${path}`, {
    ...options,
    headers: {
      ...serviceHeaders(key),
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
  const { user } = await auth(req);
  if (!user?.id || user.is_anonymous) throw Object.assign(new Error('Authentication required.'), { status: 401 });
  const drivers = await request(`/rest/v1/drivers?user_id=eq.${encodeURIComponent(user.id)}&verification_status=eq.verified&select=user_id`);
  if (!Array.isArray(drivers) || !drivers.length) throw Object.assign(new Error('Verified Driver privilege required.'), { status: 403 });
  return user;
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
      residentEvidencePreviewUrl: await signedPreview(scan.pickup_photo_url),
    })));
  return { bounties, activeLoad: load };
}

async function uploadEvidence(path, bytes) {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: key } = getSupabaseConfig();
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/driver-pickup-evidence/${path}`, {
    method: 'POST',
    headers: {
      ...serviceHeaders(key),
      'Content-Type': 'image/jpeg',
      'x-upsert': 'false',
    },
    body: bytes,
  });
  if (!response.ok) {
    const message = await response.text().catch(() => '');
    if (response.status !== 409 && !/duplicate|already exists/i.test(message)) throw Object.assign(new Error('Driver evidence upload failed.'), { status: 502 });
    const existing = await fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/driver-pickup-evidence/${path}`, {
      headers: serviceHeaders(key), redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (!existing.ok || !Buffer.from(await existing.arrayBuffer()).equals(bytes)) {
      throw Object.assign(new Error('This pickup photo was already submitted with different evidence.'), { status: 409 });
    }
  }
}

const recoveryRows = (path) => request('/rest/v1/' + path);
const validJob = (id) => Number.isSafeInteger(id) && id > 0;

async function ownedJob(user, jobId) {
  const [job] = await recoveryRows(`jobs?id=eq.${jobId}&driver_id=eq.${encodeURIComponent(user.id)}`
    + '&select=id,scan_id,status&limit=1');
  return job;
}

async function jobEvidence(req, res, user) {
  const jobId = Number(req.query?.jobId);
  if (!validJob(jobId)) return fail(res, 422, 'validation_error', 'Choose a claimed job.');
  const job = await ownedJob(user, jobId);
  if (!job || !['CLAIMED', 'EN_ROUTE', 'ARRIVED', 'PICKUP_VERIFIED'].includes(job.status)) {
    return fail(res, 404, 'job_unavailable', 'Assigned job not found.');
  }
  const collection = await collectionForScan(recoveryRows, job.scan_id);
  if (!collection) return fail(res, 409, 'collection_evidence_unavailable', 'This job has no verified collection reference.');
  const context = await loadCollectionEvidence(recoveryRows, collection);
  return res.status(200).json({ jobId: job.id, scanId: job.scan_id, ...await presentCollectionEvidence(context) });
}

async function verify(req, res, user) {
  const body = req.body || {};
  const jobId = Number(body.jobId);
  const evidenceId = String(body.idempotencyKey || '');
  const { latitude, longitude, gpsAccuracyM } = body;
  if (!validJob(jobId) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(evidenceId)
      || !body.imageBase64 || !Number.isFinite(latitude) || latitude < -90 || latitude > 90
      || !Number.isFinite(longitude) || longitude < -180 || longitude > 180
      || !Number.isFinite(gpsAccuracyM) || gpsAccuracyM <= 0 || gpsAccuracyM > 100) {
    return fail(res, 422, 'validation_error', 'Complete Driver evidence, GPS, and idempotency are required.');
  }

  const jobContext = await ownedJob(user, jobId);
  if (!jobContext || !['ARRIVED', 'PICKUP_VERIFIED'].includes(jobContext.status)) {
    return fail(res, 409, 'job_not_arrived', 'The claimed job must be ARRIVED before verification.');
  }
  const pickup = pickupPhoto(body.imageBase64);
  if (jobContext.status === 'PICKUP_VERIFIED') {
    const [receipt] = await recoveryRows(`job_pickup_evidence?id=eq.${evidenceId}&job_id=eq.${jobId}`
      + `&driver_user_id=eq.${encodeURIComponent(user.id)}&verification_status=eq.VERIFIED&select=id,captured_at,ai_verification`);
    if (!receipt || receipt.ai_verification?.pickupImageSha256 !== pickup.hash) {
      return fail(res, 409, 'job_already_verified', 'This pickup is already verified. Check Active Load.');
    }
    return res.status(200).json({ job: jobContext, evidence: {
      id: receipt.id, capturedAt: receipt.captured_at, verificationStatus: 'VERIFIED',
    }, activeLoad: await activeLoad(user.id) });
  }
  const collection = await collectionForScan(recoveryRows, jobContext.scan_id);
  if (!collection) return fail(res, 409, 'collection_evidence_unavailable', 'This job has no verified collection reference.');
  const context = await loadCollectionEvidence(recoveryRows, collection);
  const { report, stagingHash } = await comparePickup(context, pickup, evidenceId);
  if (!report.visuallyMatched) {
    return fail(res, 422, 'evidence_not_verified', 'The pickup photo could not be matched to each staged asset. Capture a clearer view or contact Watchtower.');
  }

  const objectPath = `${user.id}/${jobId}/${evidenceId}.jpg`;
  await uploadEvidence(objectPath, pickup.bytes);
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
      p_ai_verification: {
        looks_like_staged_material: true, collectionId: collection.id, pickupImageSha256: pickup.hash, stagingHash, report,
      },
    }),
  });
  return res.status(200).json({ job, evidence: { id: evidenceId, capturedAt, verificationStatus: 'VERIFIED' }, activeLoad: await activeLoad(user.id) });
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const user = await authenticate(req);
    if (req.method === 'GET' && String(req.query?.resource || '') === 'map') return res.status(200).json(await mapPayload(user));
    if (req.method === 'GET' && String(req.query?.resource || '') === 'evidence') return await jobEvidence(req, res, user);
    if (req.method === 'POST' && String(req.query?.resource || '') === 'verify') return await verify(req, res, user);
    res.setHeader('Allow', 'GET, POST');
    return fail(res, 405, 'method_not_allowed', 'Unsupported Driver operation.');
  } catch (error) {
    return fail(res, error.status || 500, error.status === 401 ? 'unauthorized' : error.status === 403 ? 'forbidden' : 'server_failure', error.status ? error.message : 'Driver operation failed.');
  }
};
