'use strict';

function getSupabaseConfig(env = process.env) {
  const required = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
  const missing = required.filter((name) => !String(env[name] || '').trim());
  if (missing.length) {
    const error = new Error(`Missing required Supabase environment variables: ${missing.join(', ')}`);
    error.code = 'server_configuration';
    throw error;
  }
  return Object.freeze({
    SUPABASE_URL: env.SUPABASE_URL.trim(),
    SUPABASE_ANON_KEY: env.SUPABASE_ANON_KEY.trim(),
    SUPABASE_SERVICE_ROLE_KEY: env.SUPABASE_SERVICE_ROLE_KEY.trim(),
  });
}

function getBrowserSupabaseConfig(env = process.env) {
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = getSupabaseConfig(env);
  return Object.freeze({ SUPABASE_URL, SUPABASE_ANON_KEY });
}

module.exports = { getSupabaseConfig, getBrowserSupabaseConfig };
