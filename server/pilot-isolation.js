'use strict';
const STAGING_REF = 'mxfpeayghriqoctjzqlz';
// This isolated pilot artifact is nonpayable regardless of environment overrides.
function denyPilotRoute(req,res) { const body={error:'Nonpayable staging pilot: route disabled.'}; if(typeof res.status==='function'&&typeof res.json==='function')return res.status(403).json(body); res.statusCode=403;res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');return res.end(JSON.stringify(body)); }
function assertPilotProject(env) {
  if (env.VERCEL_ENV === 'production' || env.SUPABASE_EXPECTED_PROJECT_REF !== STAGING_REF || env.SUPABASE_URL !== 'https://'+STAGING_REF+'.supabase.co') {
    throw Object.assign(new Error('Pilot requires the exact staging Supabase project and must not run in production.'),{code:'server_configuration'});
  }
}
module.exports={STAGING_REF,denyPilotRoute,assertPilotProject};
