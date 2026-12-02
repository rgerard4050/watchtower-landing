const test=require('node:test');
const assert=require('node:assert/strict');
const {getSupabaseConfig}=require('../server/supabase-config');
const ref='mxfpeayghriqoctjzqlz';
const valid={VERCEL_ENV:'preview',SUPABASE_EXPECTED_PROJECT_REF:ref,SUPABASE_URL:'https://'+ref+'.supabase.co',SUPABASE_PUBLISHABLE_KEY:'fixture-public',SUPABASE_SECRET_KEY:'fixture-secret'};
test('exact staging configuration accepted',()=>assert.equal(getSupabaseConfig(valid).SUPABASE_URL,valid.SUPABASE_URL));
for(const patch of [{SUPABASE_EXPECTED_PROJECT_REF:''},{SUPABASE_EXPECTED_PROJECT_REF:'other'},{SUPABASE_URL:'https://eypovuxuddiqgncjdpkq.supabase.co'},{SUPABASE_URL:'http://'+ref+'.supabase.co'},{SUPABASE_URL:valid.SUPABASE_URL+'.evil.example'},{VERCEL_ENV:'production'}]){
 test('reject configuration '+JSON.stringify(patch),()=>assert.throws(()=>getSupabaseConfig({...valid,...patch}),{code:'server_configuration'}));
}
for(const route of ['create-business-checkout','create-checkout','create-checkout/route','driver-connect-onboarding','driver-connect-return','pay-driver','stripe-webhook','buyers','listings','offers','transactions']){
 test('pilot blocks '+route,async()=>{
  const original=global.fetch;let calls=0;global.fetch=async()=>{calls++;throw new Error('network forbidden');};
  try{
   const handler=require('../api/'+route);
   let status;
   const req=new Proxy({}, {get(){throw new Error('request inspected before guard');}});
   const res={status(n){status=n;return this;},json(body){assert.match(body.error,/Nonpayable/);return this;}};
   await handler(req,res);assert.equal(status,403);assert.equal(calls,0);
  }finally{global.fetch=original;}
 });
}
