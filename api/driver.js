const { checkVisualDistinctness } = require('../server/pickup-verification');
const { getSupabaseConfig } = require('../server/supabase-config');
const { auth, signedPreview } = require('../server/resident');
const { collectionForScan, loadCollectionEvidence, presentCollectionEvidence, pickupPhoto, comparePickupBatch } = require('../server/custody-evidence');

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

async function verifiedPickups(driverId) {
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

async function activeLoads(driverId) {
  const loads = await request(`/rest/v1/driver_active_loads?driver_user_id=eq.${encodeURIComponent(driverId)}`
    + '&status=in.(ACTIVE,INTAKE_RECEIVED)&select=id,job_id,scan_id,collection_id,status,started_at,'
    + 'intake_id,received_at,destination&order=started_at.desc&limit=20');
  if (!Array.isArray(loads)) throw new Error('Active Load service returned an invalid response.');
  if (!loads.length) return { count: 0, loads: [] };
  const ids = loads.map((load) => load.id).filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (ids.length !== loads.length) throw new Error('Active Load service returned an invalid relation ID.');
  const items = await request(`/rest/v1/driver_active_load_items?active_load_id=in.(${ids.map(encodeURIComponent).join(',')})`
    + '&select=id,active_load_id,collection_item_id,material_snapshot,verification_report&order=created_at.asc');
  if (!Array.isArray(items)) throw new Error('Active Load item service returned an invalid response.');
  const byLoad = new Map(loads.map((load) => [load.id, []]));
  for (const item of items) {
    if (byLoad.has(item.active_load_id)) byLoad.get(item.active_load_id).push(item);
  }
  const result = loads.filter((load) => byLoad.has(load.id)).map((load) => ({
    ...load,
    items: byLoad.get(load.id),
  }));
  return { count: result.filter((load) => load.status === 'ACTIVE').length, loads: result };
}

async function mapPayload(user) {
  const [jobs, pickups, loads] = await Promise.all([
    request('/rest/v1/jobs?status=eq.PENDING&source_type=eq.bounty&select=id,scan_id,status&order=created_at.asc'),
    verifiedPickups(user.id),
    activeLoads(user.id),
  ]);
  const allowed = [];
  for (const job of jobs) if (await activePilot(job.scan_id, user.id)) allowed.push(job);
  const scans = await loadScansByIds(allowed.map((job) => job.scan_id));
  const offers = await loadDriverOffersByScanIds(allowed.map((job) => job.scan_id));
  const jobByScan = new Map(allowed.map((job) => [job.scan_id, job]));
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
  return { bounties, verifiedPickups: pickups, activeLoads: loads };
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

async function activePilot(scanId, userId) {
  const rows = await recoveryRows('pilot_authorizations?scan_id=eq.' + encodeURIComponent(scanId) + '&select=status,payment_mode,expires_at,designated_driver_user_id');
  return Array.isArray(rows) && rows.length === 1 && rows[0].status === 'active' && rows[0].payment_mode === 'nonpayable' && Date.parse(rows[0].expires_at) > Date.now() && rows[0].designated_driver_user_id === userId;
}

async function verify(req, res, user) {
  const jobId = Number(req.body?.jobId);
  const frames = req.body?.pickupEvidence;
  const invalid = message => fail(res, 422, 'validation_error', message);
  if (!validJob(jobId) || !Array.isArray(frames) || frames.length < 2 || frames.length > 4) return invalid('Two to four captures required.');
  const ids = new Set(), hashes = new Set(), angles = new Set(), captures = [];
  for (const f of frames) {
    if (!f || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(f.captureId || '') || !['wide','detail','side','rear'].includes(f.captureAngle) || ids.has(f.captureId) || hashes.has(f.sha256) || angles.has(f.captureAngle) || f.objectPath !== user.id + '/' + jobId + '/' + f.captureId + '/image.jpg' || !Number.isFinite(f.latitude) || Math.abs(f.latitude)>90 || !Number.isFinite(f.longitude) || Math.abs(f.longitude)>180 || !Number.isFinite(f.gpsAccuracyM) || f.gpsAccuracyM<=0 || f.gpsAccuracyM>100) return invalid('Invalid capture identity, angle, path or GPS.');
    const photo = pickupPhoto(f.imageBase64);
    if (photo.hash !== f.sha256) return invalid('Capture hash mismatch.');
    ids.add(f.captureId); hashes.add(f.sha256); angles.add(f.captureAngle); captures.push({...f,...photo});
  }
  if (!angles.has('wide') || !angles.has('detail')) return invalid('Wide and detail views required.');
  const job = await ownedJob(user,jobId);
  if (!job || !['ARRIVED','PICKUP_VERIFIED'].includes(job.status)) return fail(res,409,'job_not_arrived','Assigned ARRIVED job required.');
  if (!await activePilot(job.scan_id,user.id)) return fail(res,403,'forbidden','Active designated pilot authorization required.');
  if (job.status === 'PICKUP_VERIFIED') {
    const rows = await recoveryRows('job_pickup_evidence?job_id=eq.'+jobId+'&driver_user_id=eq.'+encodeURIComponent(user.id)+'&verification_status=eq.VERIFIED&select=id,sha256_hex,capture_angle,object_path');
    if (!Array.isArray(rows) || rows.length !== captures.length || !captures.every(f=>rows.some(r=>r.id===f.captureId&&r.sha256_hex===f.hash&&r.capture_angle===f.captureAngle&&r.object_path===f.objectPath))) return fail(res,409,'job_already_verified','Pickup already verified with different evidence.');
    return res.status(200).json({job:{...job,job_status:job.status},verifiedPickups:await verifiedPickups(user.id)});
  }
  const collection=await collectionForScan(recoveryRows,job.scan_id);
  if(!collection) return fail(res,409,'collection_evidence_unavailable','Verified collection required.');
  const context=await loadCollectionEvidence(recoveryRows,collection);
  const {report,stagingHash,referenceBytes}=await comparePickupBatch(context,captures);
  if(!report.visuallyMatched) return invalid('Each staged asset must be matched.');
  const pairs=checkVisualDistinctness({captures,referenceBytes});
  for(const f of captures) await uploadEvidence(f.objectPath,f.bytes);
  // The database creates an Active Load only when this atomic transition binds every item to Driver evidence.
  const result=await request('/rest/v1/rpc/job_verify_pickup_multi',{method:'POST',body:JSON.stringify({p_job_id:jobId,p_driver_user_id:user.id,p_ai_verification:{verified:true,visually_distinct:true,pairs,report,collectionId:collection.id,stagingHash},p_captures:captures.map(f=>({capture_id:f.captureId,object_path:f.objectPath,sha256_hex:f.hash,capture_angle:f.captureAngle,latitude:f.latitude,longitude:f.longitude,gps_accuracy_m:f.gpsAccuracyM,captured_at:new Date().toISOString()}))})});
  return res.status(200).json({job:result,verifiedPickups:await verifiedPickups(user.id)});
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
