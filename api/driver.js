const crypto = require('node:crypto');
const { verifyMultiAnglePickup } = require('../server/pickup-verification');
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
  const scanIds = jobs.map((job) => job.scan_id).filter(Boolean);
  const pilotRows = scanIds.length ? await request(`/rest/v1/pilot_authorizations?scan_id=in.(${scanIds.map(encodeURIComponent).join(',')})&select=scan_id,designated_driver_user_id,status,payment_mode,expires_at`) : [];
  if (!Array.isArray(pilotRows)) throw new Error('Pilot authorization lookup failed.');
  const pilotByScan = new Map(pilotRows.map((row) => [row.scan_id, row]));
  const bounties = await Promise.all(scans
    .filter((scan) => {
      const pilot = pilotByScan.get(scan.id);
      return !pilot || (pilot.payment_mode === 'nonpayable' && pilot.status === 'active' && Date.parse(pilot.expires_at) > Date.now() && pilot.designated_driver_user_id === user.id);
    })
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

async function readEvidence(bucket, path) {
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
  });
  if (!response.ok) throw Object.assign(new Error('Evidence object unavailable.'), { status: 422 });
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw Object.assign(new Error('Invalid evidence size.'), { status: 422 });
  return bytes;
}

async function verify(req, res, user) {
  const body = req.body || {};
  const jobId = Number(body.jobId);
  const frames = body.pickupEvidence;
  const invalid = message => fail(res, 422, 'validation_error', message);
  const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
  if (!Number.isSafeInteger(jobId) || jobId <= 0 || !Array.isArray(frames) || frames.length < 2 || frames.length > 4) return invalid('Two to four captures required.');
  const ids = new Set(), angles = new Set(), hashes = new Set();
  for (const f of frames) {
    if (!f || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(f.captureId || '') ||
      !['wide','detail','side','rear'].includes(f.captureAngle) || ids.has(f.captureId) || angles.has(f.captureAngle) ||
      f.objectPath !== `${user.id}/${jobId}/${f.captureId}/image.jpg` ||
      !/^[0-9a-f]{64}$/.test(f.sha256 || '') || hashes.has(f.sha256) ||
      !Number.isFinite(f.latitude) || Math.abs(f.latitude)>90 || !Number.isFinite(f.longitude) || Math.abs(f.longitude)>180 ||
      !Number.isFinite(f.gpsAccuracyM) || f.gpsAccuracyM<=0 || f.gpsAccuracyM>100) return invalid('Invalid or duplicate capture, path, hash, angle or GPS.');
    ids.add(f.captureId); angles.add(f.captureAngle); hashes.add(f.sha256);
  }
  if (!angles.has('wide') || !angles.has('detail')) return invalid('Wide and detail captures required.');
  const owned = await request(`/rest/v1/jobs?id=eq.${jobId}&driver_id=eq.${encodeURIComponent(user.id)}&status=eq.ARRIVED&select=id,scan_id`);
  if (!owned.length) return fail(res,409,'job_not_arrived','The assigned job must be ARRIVED.');
  const scanId = encodeURIComponent(owned[0].scan_id);
  const pilots = await request(`/rest/v1/pilot_authorizations?scan_id=eq.${scanId}&select=status,payment_mode,expires_at,designated_driver_user_id`);
  if (!Array.isArray(pilots)) throw new Error('Pilot lookup failed.');
  if (pilots.some(p=>p.status!=='active'||p.payment_mode!=='nonpayable'||Date.parse(p.expires_at)<=Date.now()||p.designated_driver_user_id!==user.id)) return fail(res,403,'forbidden','Active designated pilot authorization required.');
  const collections = await request(`/rest/v1/scan_collections?staged_scan_id=eq.${scanId}&select=id,final_staging_photo_path,status`);
  if (!Array.isArray(collections) || collections.length!==1 || collections[0].status!=='STAGED_LOCKED' || !collections[0].final_staging_photo_path) return invalid('Locked staging evidence required.');
  const collection = collections[0];
  const items = await request(`/rest/v1/scan_collection_items?collection_id=eq.${encodeURIComponent(collection.id)}&select=evidence_object_path`);
  if (!Array.isArray(items)) throw new Error('Resident evidence lookup failed.');
  const paths = [...new Set([collection.final_staging_photo_path,...items.map(i=>i.evidence_object_path).filter(Boolean)])];
  const refs = [];
  for (const path of paths) refs.push(await readEvidence('collection-evidence',path));
  const referenceHashes = new Set(refs.map(hash));
  const captures = [];
  for (const f of frames) {
    if (referenceHashes.has(f.sha256)) return invalid('Reused resident evidence.');
    if (f.imageBase64) {
      if (hash(Buffer.from(f.imageBase64,'base64'))!==f.sha256) return invalid('Capture hash mismatch.');
      await uploadEvidence(f.objectPath,f.imageBase64);
    }
    const bytes = await readEvidence('driver-pickup-evidence',f.objectPath);
    if (hash(bytes)!==f.sha256 || referenceHashes.has(hash(bytes))) return invalid('Stored evidence hash mismatch or reuse.');
    captures.push({...f,bytes});
  }
  const ai = await verifyMultiAnglePickup({captures,referenceBytes:refs});
  const job = await request('/rest/v1/rpc/job_verify_pickup_multi',{method:'POST',body:JSON.stringify({
    p_job_id:jobId,p_driver_user_id:user.id,p_ai_verification:ai,
    p_captures:captures.map(f=>({capture_id:f.captureId,object_path:f.objectPath,sha256_hex:f.sha256,capture_angle:f.captureAngle,latitude:f.latitude,longitude:f.longitude,gps_accuracy_m:f.gpsAccuracyM,captured_at:new Date().toISOString()})),
  })});
  return res.status(200).json({job,activeLoad:await activeLoad(user.id)});
}

module.exports = async function handler(req, res) {
  if (!SERVICE_KEY) return fail(res, 500, 'server_configuration', 'Driver service is not configured.');
  try {
    const user = await authenticate(req);
    if (req.method === 'GET' && String(req.query?.resource || '') === 'map') return res.status(200).json(await mapPayload(user));
    if (req.method === 'POST' && String(req.query?.resource || '') === 'verify') return await verify(req, res, user);
    res.setHeader('Allow', 'GET, POST');
    return fail(res, 405, 'method_not_allowed', 'Unsupported Driver operation.');
  } catch (error) {
    return fail(res, error.status || 500, error.status === 401 ? 'unauthorized' : error.status === 403 ? 'forbidden' : 'server_failure', error.status ? error.message : 'Driver operation failed.');
  }
};
