const test = require('node:test');
const assert = require('node:assert/strict');
const { privilegedHeaders, getSupabaseConfig } = require('../server/supabase-config');
const base = { VERCEL_ENV:'preview', SUPABASE_URL:'https://mxfpeayghriqoctjzqlz.supabase.co', SUPABASE_EXPECTED_PROJECT_REF:'mxfpeayghriqoctjzqlz', SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture' };
for (const [name,key,expected] of [['legacy','fixture.eyJyb2xlIjoic2VydmljZV9yb2xlIiwicmVmIjoibXhmcGVheWdocmlxb2N0anpxbHoifQ.signature',{apikey:'fixture.eyJyb2xlIjoic2VydmljZV9yb2xlIiwicmVmIjoibXhmcGVheWdocmlxb2N0anpxbHoifQ.signature',Authorization:'Bearer fixture.eyJyb2xlIjoic2VydmljZV9yb2xlIiwicmVmIjoibXhmcGVheWdocmlxb2N0anpxbHoifQ.signature'}],['modern','sb_secret_fixture',{apikey:'sb_secret_fixture'}]]) {
  test(name+' service authentication headers',()=>{
    const config=getSupabaseConfig({...base,SUPABASE_SECRET_KEY:key,SUPABASE_SERVICE_ROLE_KEY:'unused-fixture'});
    assert.deepEqual(privilegedHeaders(config.SUPABASE_SERVICE_ROLE_KEY),expected);
  });
  test(name+' driver uses separate public and privileged headers', async()=>{
    Object.assign(process.env,base,{SUPABASE_SECRET_KEY:key});
    delete require.cache[require.resolve('../api/driver')];
    const calls=[]; const previous=global.fetch;
    try {
      global.fetch=async(url,options)=>{calls.push({url:String(url),headers:options.headers});return new Response(JSON.stringify(calls.length===1?{id:'driver'}:[]),{status:200});};
      const res={statusCode:200,setHeader(){},end(){},status(n){this.statusCode=n;return this},json(body){this.body=body;return this}};
      await require('../api/driver')({method:'GET',query:{resource:'map'},headers:{authorization:'Bearer fixture-user-token'}},res);
      assert.equal(res.statusCode,403);
      assert.equal(calls.length,2);
      assert.equal(calls[0].headers.apikey,base.SUPABASE_PUBLISHABLE_KEY);
      assert.equal(calls[0].headers.Authorization,'Bearer fixture-user-token');
      assert.equal(calls[1].headers.apikey,key);
      assert.equal(calls[1].headers.Authorization,expected.Authorization);
    } finally {global.fetch=previous;}
  });
}
