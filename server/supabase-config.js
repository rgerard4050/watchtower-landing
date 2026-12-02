'use strict';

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

function assertPreviewProjectSelection(SUPABASE_URL, env) {
  if (value(env, 'VERCEL_ENV') !== 'preview') return;

  const expectedProjectRef = value(env, 'SUPABASE_EXPECTED_PROJECT_REF');
  if (!expectedProjectRef) {
    throw configurationError(['SUPABASE_EXPECTED_PROJECT_REF for Vercel Preview']);
  }

  let hostname = '';
  try {
    hostname = new URL(SUPABASE_URL).hostname.toLowerCase();
  } catch (_) {
    throw projectSelectionError('SUPABASE_URL must be a valid HTTPS Supabase project URL.');
  }

  const suffix = '.supabase.co';
  const actualProjectRef = hostname.endsWith(suffix) ? hostname.slice(0, -suffix.length) : '';
  if (!actualProjectRef || actualProjectRef !== expectedProjectRef.toLowerCase()) {
    throw projectSelectionError('Vercel Preview Supabase project selection does not match SUPABASE_EXPECTED_PROJECT_REF.');
  }
}

function getBrowserSupabaseConfig(env = process.env) {
  require('./pilot-isolation').assertPilotProject(env);
  const SUPABASE_URL = value(env, 'SUPABASE_URL');
  const SUPABASE_ANON_KEY = value(env, 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY');
  const missing = [];
  if (!SUPABASE_URL) missing.push('SUPABASE_URL');
  if (!SUPABASE_ANON_KEY) missing.push('SUPABASE_ANON_KEY or SUPABASE_PUBLISHABLE_KEY');
  if (missing.length) throw configurationError(missing);
  assertPreviewProjectSelection(SUPABASE_URL, env);
  return Object.freeze({ SUPABASE_URL, SUPABASE_ANON_KEY });
}

function getSupabaseConfig(env = process.env) {
  const browser = getBrowserSupabaseConfig(env);
  const SUPABASE_SERVICE_ROLE_KEY = value(env, 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY');
  if (!SUPABASE_SERVICE_ROLE_KEY) {
    throw configurationError(['SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY']);
  }
  return Object.freeze({ ...browser, SUPABASE_SERVICE_ROLE_KEY });
}

function privilegedHeaders(key) {
  if (!key) throw configurationError(['Supabase server key']);
  return key.startsWith('sb_secret_') ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
}

module.exports = { getSupabaseConfig, getBrowserSupabaseConfig, privilegedHeaders };
