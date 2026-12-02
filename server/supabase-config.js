'use strict';

const STAGING_PROJECT_REF = 'mxfpeayghriqoctjzqlz';

function value(env, ...names) {
  for (const name of names) {
    const candidate = String(env[name] || '').trim();
    if (candidate) return candidate;
  }
  return '';
}

function configurationError(missing) {
  const error = new Error(`Missing required Supabase environment variables: ${missing.join(', ')}`);
  error.code = 'server_configuration';
  return error;
}

function projectSelectionError(message) {
  const error = new Error(message);
  error.code = 'server_configuration';
  return error;
}

function assertProjectSelection(supabaseUrl, env) {
  const target = value(env, 'VERCEL_ENV');
  const hosted = Boolean(target || value(env, 'VERCEL') === '1');
  if (hosted && !['development', 'preview', 'production'].includes(target)) {
    throw projectSelectionError('A recognized Vercel environment is required for Supabase.');
  }
  const expected = value(env, 'SUPABASE_EXPECTED_PROJECT_REF').toLowerCase();
  if (hosted && !expected) {
    throw configurationError([`SUPABASE_EXPECTED_PROJECT_REF for Vercel ${target}`]);
  }

  let url;
  try {
    url = new URL(supabaseUrl);
  } catch {
    throw projectSelectionError('SUPABASE_URL must be a valid Supabase project origin.');
  }

  const projectRef = /^([a-z0-9]+)\.supabase\.co$/.exec(url.hostname)?.[1];
  const local = !hosted && !expected && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    && ['http:', 'https:'].includes(url.protocol);
  if ((!local && (url.protocol !== 'https:' || !projectRef || url.port))
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw projectSelectionError('SUPABASE_URL must be a bare Supabase project origin.');
  }
  if (expected && projectRef !== expected) {
    throw projectSelectionError('Supabase project selection does not match SUPABASE_EXPECTED_PROJECT_REF.');
  }
  if (target === 'preview' && projectRef !== STAGING_PROJECT_REF) {
    throw projectSelectionError('Vercel Preview requires the Watchtower staging Supabase project.');
  }
  if (target === 'production' && projectRef === STAGING_PROJECT_REF) {
    throw projectSelectionError('Vercel Production requires a non-staging Supabase project.');
  }
  return { origin: url.origin, projectRef, hosted };
}

function assertKeyType(key, role, { projectRef, hosted }) {
  const expectedPrefix = role === 'anon' ? 'sb_publishable_' : 'sb_secret_';
  if (key.startsWith(expectedPrefix) && key.length > expectedPrefix.length) return;
  if (key.startsWith('sb_')) throw projectSelectionError('Supabase API key type does not match its configuration slot.');

  const parts = key.split('.');
  if (parts.length === 3) {
    let claims;
    try {
      // Only a configuration check. Supabase verifies signatures at the API boundary.
      claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch {
      throw projectSelectionError('Supabase legacy API key metadata is invalid.');
    }
    if (claims?.role !== role || (projectRef && claims?.ref !== projectRef)) {
      throw projectSelectionError('Supabase legacy API key role or project does not match.');
    }
    return;
  }
  if (hosted) throw projectSelectionError('A recognized Supabase API key type is required.');
}

function getBrowserSupabaseConfig(env = process.env) {
  require('./pilot-isolation').assertPilotProject(env);
  const SUPABASE_URL = value(env, 'SUPABASE_URL');
  const SUPABASE_ANON_KEY = value(env, 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY');
  const missing = [];
  if (!SUPABASE_URL) missing.push('SUPABASE_URL');
  if (!SUPABASE_ANON_KEY) missing.push('SUPABASE_ANON_KEY or SUPABASE_PUBLISHABLE_KEY');
  if (missing.length) throw configurationError(missing);
  const project = assertProjectSelection(SUPABASE_URL, env);
  assertKeyType(SUPABASE_ANON_KEY, 'anon', project);
  return Object.freeze({ SUPABASE_URL: project.origin, SUPABASE_ANON_KEY });
}

function getSupabaseConfig(env = process.env) {
  const browser = getBrowserSupabaseConfig(env);
  const SUPABASE_SERVICE_ROLE_KEY = value(env, 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY');
  if (!SUPABASE_SERVICE_ROLE_KEY) {
    throw configurationError(['SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY']);
  }
  assertKeyType(SUPABASE_SERVICE_ROLE_KEY, 'service_role', assertProjectSelection(browser.SUPABASE_URL, env));
  return Object.freeze({ ...browser, SUPABASE_SERVICE_ROLE_KEY });
}

function privilegedHeaders(key) {
  if (!key) throw configurationError(['Supabase server key']);
  return key.startsWith('sb_secret_') ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
}

module.exports = { getSupabaseConfig, getBrowserSupabaseConfig, privilegedHeaders };
