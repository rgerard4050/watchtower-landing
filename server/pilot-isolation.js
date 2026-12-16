'use strict';
const STAGING_REF = 'mxfpeayghriqoctjzqlz';
// This isolated pilot artifact is nonpayable regardless of environment overrides.
function denyPilotRoute(req, res) {
  const error = process.env.VERCEL_ENV === 'production'
    ? 'Nonpayable pilot: route disabled.' : 'Nonpayable staging pilot: route disabled.';
  res.setHeader?.('Cache-Control', 'no-store');
  if (typeof res.status === 'function' && typeof res.json === 'function') return res.status(403).json({error});
  res.statusCode = 403;
  res.setHeader('Content-Type', 'application/json');
  return res.end(JSON.stringify({error}));
}
const PRODUCTION_REF = 'eypovuxuddiqgncjdpkq';

function assertPilotProject(env) {
  const production = env.VERCEL_ENV === 'production';
  const ref = production ? PRODUCTION_REF : STAGING_REF;
  if ((env.VERCEL_ENV !== undefined && !['production','preview','development'].includes(env.VERCEL_ENV))
    || (env.VERCEL === '1' && !env.VERCEL_ENV)
    || (production && env.WATCHTOWER_RELEASE_MODE !== 'rc1-nonpayable')
    || env.SUPABASE_EXPECTED_PROJECT_REF !== ref
    || env.SUPABASE_URL !== 'https://' + ref + '.supabase.co') {
    throw Object.assign(new Error('Pilot requires the exact staging Supabase project unless explicitly configured for nonpayable production with a recognized Vercel environment.'), {code:'server_configuration'});
  }
}

function assertPilotPreviewBuild(env) {
  if (!['preview','production'].includes(env.VERCEL_ENV)) throw new Error('Unknown build target.');
  assertPilotProject(env);
  if (env.VERCEL_ENV === 'production') {
    require('./supabase-config').getSupabaseConfig(env);
    if (!env.ANALYSIS_SIGNING_SECRET?.trim() || !env.ANTHROPIC_API_KEY?.trim()
      || [env.SCANNER_VISION_PROVIDER, env.WATCHTOWER_EVIDENCE_VISION_PROVIDER]
        .some(provider => provider && provider.trim().toLowerCase() !== 'anthropic')) {
      throw new Error('RC1 requires scanner signing and the production Anthropic provider.');
    }
  }
  if (Object.values(env).some(value => /^(sk|rk)_live_/i.test(String(value).trim()))) {
    throw new Error('Live Stripe keys are forbidden in this nonpayable build.');
  }
}

function billingTestAllowed(env) {
  return env.WATCHTOWER_BUSINESS_BILLING === 'test'
    && !env.VERCEL && !env.VERCEL_ENV && env.SUPABASE_EXPECTED_PROJECT_REF === STAGING_REF
    && /^sk_test_/.test(env.STRIPE_SECRET_KEY || '');
}

module.exports = { STAGING_REF, PRODUCTION_REF, denyPilotRoute, assertPilotProject, assertPilotPreviewBuild, billingTestAllowed };
