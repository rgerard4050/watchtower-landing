const crypto = require('node:crypto');
const { getBrowserSupabaseConfig, getSupabaseConfig } = require('./supabase-config');

function cors(req, res, methods = 'GET,POST,DELETE,OPTIONS') {
  const origin = req.headers?.origin;
  const allowed = ['https://app.ocalaassetsecurity.com', 'https://ocalaassetsecurity.com'];
  if (process.env.VERCEL_URL) allowed.push('https://' + process.env.VERCEL_URL);
  if (origin && allowed.includes(origin)) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key');
  res.setHeader('Access-Control-Allow-Methods', methods);
  if (req.method === 'OPTIONS') { res.status(204).end(); return true; }
  return false;
}

function fail(res, status, code, message, details) {
  return res.status(status).json({ error: { code, message, ...(details ? { details } : {}) } });
}

function bearer(req) {
  const value = req.headers.authorization || '';
  return /^Bearer\s+(.+)$/i.exec(value)?.[1] || null;
}

async function auth(req) {
  const { SUPABASE_URL, SUPABASE_ANON_KEY: ANON_KEY } = getBrowserSupabaseConfig();
  const token = bearer(req);
  if (!token) throw Object.assign(new Error('Authentication required.'), { status: 401, code: 'unauthorized' });
  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` } });
  const user = await response.json().catch(() => ({}));
  if (!response.ok) {
    const invalidApiKey = user?.code === 'UNAUTHORIZED_INVALID_API_KEY'
      || /invalid api key/i.test(String(user?.message || ''));
    throw Object.assign(
      new Error(invalidApiKey ? 'Resident authentication service is unavailable.' : 'Authentication required.'),
      { status: invalidApiKey ? 500 : 401, code: invalidApiKey ? 'server_configuration' : 'unauthorized' },
    );
  }
  return { token, user };
}

async function rpc(token, name, body = {}) {
  const { SUPABASE_URL, SUPABASE_ANON_KEY: ANON_KEY } = getBrowserSupabaseConfig();
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST', headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const status = data.code === '40001' || data.code === '55000' ? 409 : data.code === '42501' ? 403 : data.code === '22023' ? 422 : 500;
    const code = data.code === '55000' ? 'invalid_state_transition' : status === 409 ? 'version_conflict' : status === 403 ? 'forbidden' : status === 422 ? 'validation_error' : 'server_failure';
    throw Object.assign(new Error(data.message || 'Resident operation failed.'), { status, code, databaseCode: data.code });
  }
  return data;
}

async function serviceRpc(name, body = {}, { signal } = {}) {
  const {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  } = getSupabaseConfig();
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      ...(!SERVICE_KEY.startsWith('sb_secret_') ? { Authorization: `Bearer ${SERVICE_KEY}` } : {}),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const status = data.code === '40001' || data.code === '55000' ? 409 : data.code === '42501' ? 403 : data.code === '22023' || data.code === '23505' ? 422 : 500;
    const code = data.code === '55000' ? 'invalid_state_transition' : status === 409 ? 'version_conflict' : status === 403 ? 'forbidden' : status === 422 ? 'validation_error' : 'server_failure';
    throw Object.assign(new Error(data.message || 'Resident operation failed.'), {
      status, code, databaseCode: data.code, httpStatus: response.status,
    });
  }
  return data;
}

function signAnalysis(payload) {
  const secret = process.env.ANALYSIS_SIGNING_SECRET;
  if (!secret) throw new Error('Missing ANALYSIS_SIGNING_SECRET.');
  const iv = crypto.randomBytes(12);
  const key = crypto.createHash('sha256').update(secret).digest();
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()]);
  return `v1.${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${ciphertext.toString('base64url')}`;
}

function verifyAnalysis(token) {
  const secret = process.env.ANALYSIS_SIGNING_SECRET;
  const [version, encodedIv, encodedTag, encodedCiphertext] = String(token || '').split('.');
  if (!secret || version !== 'v1' || !encodedIv || !encodedTag || !encodedCiphertext) {
    throw Object.assign(new Error('Invalid analysis reference.'), { status: 422, code: 'validation_error' });
  }
  let payload;
  try {
    const key = crypto.createHash('sha256').update(secret).digest();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(encodedIv, 'base64url'));
    decipher.setAuthTag(Buffer.from(encodedTag, 'base64url'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(encodedCiphertext, 'base64url')),
      decipher.final(),
    ]);
    payload = JSON.parse(plaintext.toString());
  } catch {
    throw Object.assign(new Error('Invalid analysis reference.'), { status: 422, code: 'validation_error' });
  }
  if (!payload || typeof payload !== 'object') throw Object.assign(new Error('Invalid analysis reference.'), { status: 422, code: 'validation_error' });
  if (!Number.isFinite(payload.expiresAt) || payload.expiresAt < Date.now()) throw Object.assign(new Error('Analysis reference expired.'), { status: 422, code: 'validation_error' });
  return payload;
}

function evidenceBytes(imageBase64, maxBytes = 3 * 1024 * 1024) {
  if (typeof imageBase64 !== 'string' || imageBase64.length > Math.ceil(maxBytes / 3) * 4) {
    throw Object.assign(new Error('Evidence image is invalid or too large.'), { status: 422, code: 'validation_error' });
  }
  if (typeof imageBase64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64)) {
    throw Object.assign(new Error('Evidence image is invalid or too large.'), { status: 422, code: 'validation_error' });
  }
  const bytes = Buffer.from(imageBase64, 'base64');
  if (!bytes.length || bytes.length > maxBytes
    || bytes.toString('base64').replace(/=+$/, '') !== imageBase64.replace(/=+$/, '')) {
    throw Object.assign(new Error('Evidence image is invalid or too large.'), { status: 422, code: 'validation_error' });
  }
  return bytes;
}

function evidenceHash(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

async function uploadEvidence(path, imageBase64) {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY } = getSupabaseConfig();
  const bytes = evidenceBytes(imageBase64);
  const headers = {
    apikey: SERVICE_KEY,
    ...(!SERVICE_KEY.startsWith('sb_secret_') ? { Authorization: `Bearer ${SERVICE_KEY}` } : {}),
  };
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/collection-evidence/${path}`, {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'image/jpeg',
      'x-upsert': 'false',
    },
    body: bytes,
  });
  if (!response.ok) {
    const message = await response.text().catch(() => '');
    if (response.status !== 409 && !/duplicate|already exists/i.test(message)) {
      throw Object.assign(new Error('Evidence upload failed.'), { httpStatus: response.status });
    }
    const existing = await fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/collection-evidence/${path}`, { headers });
    if (!existing.ok) throw Object.assign(new Error('Existing evidence could not be verified.'), { httpStatus: existing.status });
    if (evidenceHash(Buffer.from(await existing.arrayBuffer())) !== evidenceHash(bytes)) {
      throw Object.assign(new Error('Existing evidence does not match this photo. Retake the photo.'), {
        status: 409, code: 'analysis_evidence_mismatch',
      });
    }
  }
}

async function signedPreview(path, { signal, bucket = 'collection-evidence' } = {}) {
  if (!path) return null;
  const {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  } = getSupabaseConfig();
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/sign/${bucket}/${path}`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      ...(!SERVICE_KEY.startsWith('sb_secret_') ? { Authorization: `Bearer ${SERVICE_KEY}` } : {}),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ expiresIn: 300 }),
    signal,
  });
  const data = await response.json().catch(() => ({}));
  if (signal && !response.ok) {
    throw Object.assign(new Error('Photographic evidence is unavailable.'), { httpStatus: response.status });
  }
  return response.ok && data.signedURL ? `${SUPABASE_URL}/storage/v1${data.signedURL}` : null;
}

async function projectPreviews(projection) {
  if (!projection?.items) return projection;
  projection.items = await Promise.all(projection.items.map(async ({ evidenceObjectPath, additionalEvidenceObjectPath, ...item }) => {
    const [previewUrl, additionalPreviewUrl] = await Promise.all([
      signedPreview(evidenceObjectPath),
      signedPreview(additionalEvidenceObjectPath),
    ]);
    return { ...item, previewUrl, ...(additionalEvidenceObjectPath ? { additionalPreviewUrl } : {}) };
  }));
  return projection;
}

async function readStoredPhoto(path, expectedHash) {
  if ((expectedHash !== undefined && !/^[a-f0-9]{64}$/.test(expectedHash))
    || !/^[a-z0-9/._-]+$/i.test(path) || path.includes('..')) {
    throw new Error('Invalid evidence reference.');
  }
  const url = await signedPreview(path, { signal: AbortSignal.timeout(8_000) });
  if (!url) throw new Error('Photographic evidence is unavailable.');
  const response = await fetch(url, { signal: AbortSignal.timeout(8_000), redirect: 'error' });
  if (!response.ok || Number(response.headers.get('content-length')) > 3 * 1024 * 1024) {
    throw Object.assign(new Error('Photographic evidence is unavailable.'), { httpStatus: response.status });
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const hash = evidenceHash(bytes);
  if (!bytes.length || bytes.length > 3 * 1024 * 1024 || (expectedHash !== undefined && hash !== expectedHash)) {
    throw new Error('Photographic evidence failed integrity verification.');
  }
  return { hash, imageBase64: bytes.toString('base64') };
}

async function readBoundPhoto(path, hash) {
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid evidence reference.');
  return (await readStoredPhoto(path, hash)).imageBase64;
}

module.exports = { auth, cors, evidenceBytes, evidenceHash, fail, projectPreviews, readBoundPhoto, readStoredPhoto, rpc, serviceRpc, signAnalysis, signedPreview, uploadEvidence, verifyAnalysis };
