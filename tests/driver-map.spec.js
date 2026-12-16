const { test, expect } = require('@playwright/test');

test('verified Driver sees persisted bounties and distinguishes verified pickups from custody transfer', async ({ page }) => {
  await page.addInitScript(() => {
    window.__supabaseCreateClientCalls = 0;
    const query = (table) => {
      const chain = {
        select() { return chain; }, eq() { return chain; }, in() { return chain; }, order() { return chain; }, limit() { return chain; },
        maybeSingle: async () => table === 'drivers'
          ? { data: { verification_status: 'verified' }, error: null }
          : { data: null, error: null },
        then(resolve) {
          if (table === 'driver_active_loads') {
            const count = location.search === '?fixture=active' ? 1 : null;
            return Promise.resolve({count, status: count === null ? 404 : 200}).then(resolve);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve);
        },
      };
      return chain;
    };
    window.supabase = { createClient: () => {
      window.__supabaseCreateClientCalls += 1;
      return ({
      auth: { getSession: async () => ({ data: { session: { access_token: 'driver-token', user: { id: 'driver-1' } } } }) },
      from: query,
      rpc: async () => ({ error: null }),
      });
    } };
    window.L = {
      divIcon: (options) => options,
      map: (id) => ({ setView() { return this; }, invalidateSize() {}, removeLayer(marker) { marker.element?.remove(); } }),
      tileLayer: () => ({ addTo() {} }),
      marker: () => {
        const element = document.createElement('button');
        element.type = 'button';
        element.setAttribute('aria-label', 'Available bounty marker');
        return {
          element,
          addTo() { document.getElementById('map').append(element); return this; },
          on(event, handler) { if (event === 'click') element.addEventListener('click', handler); return this; },
        };
      },
    };
  });

  await page.route('**/cdn.jsdelivr.net/**', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  await page.route('**/unpkg.com/**', (route) => route.fulfill({ status: 200, contentType: route.request().url().endsWith('.css') ? 'text/css' : 'application/javascript', body: '' }));
  await page.route('**/api/resident?resource=config', (route) => route.fulfill({ json: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'anon-key' } }));
  await page.route('**/api/driver?resource=map', (route) => route.fulfill({ json: {
    bounties: [{
      jobId: 9, scanId: 'scan-9', material: 'Copper, Aluminum', estimatedDriverOfferUsd: 18.5,
      latitude: 29.1872, longitude: -82.1401, residentEvidencePreviewUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
    }],
    verifiedPickups: { count: 2 },
  } }));

  await page.goto('/job.html');
  expect(await page.evaluate(() => window.__supabaseCreateClientCalls)).toBe(1);
  await expect(page.locator('#verifiedPickups')).toBeVisible();
  await expect(page.locator('#verifiedPickups')).toContainText('VERIFIED PICKUPS');
  await expect(page.getByRole('navigation', { name: 'Watchtower context' }).getByRole('link', { name: 'DRIVER PRIVILEGE' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('navigation', { name: 'Watchtower context' }).getByRole('link', { name: 'RESIDENT' })).toHaveAttribute('href', '/scanner.html');
  await expect(page.locator('#jobView')).toContainText('DRIVER VERIFICATION SCANNER');
  await expect(page.locator('#jobView')).toContainText('cannot add to your Resident bucket or create a personal bounty');
  await expect(page.locator('#jobView')).not.toContainText('Analyze Resident materials');
  await expect(page.locator('#verifiedPickupsText')).toContainText('2 verified pickups');
  await expect(page.locator('#verifiedPickupsText')).toContainText('Active Load count unavailable');
  await expect(page.locator('#activeLoad')).toHaveCount(0);
  await expect(page.getByLabel('Available bounty marker')).toBeVisible();
  await page.getByLabel('Available bounty marker').click();
  await expect(page.locator('#targetSheet')).toContainText('Copper, Aluminum');
  await expect(page.locator('#targetSheet')).toContainText('$18.50');
  await expect(page.locator('#targetSheet')).toContainText('EST. DRIVER OFFER');
  await expect(page.locator('#targetSheet')).not.toContainText('Resident offer');
  await expect(page.locator('.resident-photo')).toHaveCount(0);
  await expect(page.getByText(/Approximate area/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'CLAIM BOUNTY' })).toBeVisible();
  await expect(page.locator('body')).toHaveCSS('overflow-x', 'hidden');

  await page.goto('/job.html?fixture=active');
  await expect(page.locator('#verifiedPickupsText')).toHaveText('2 verified pickups | 1 Active Load');
});

for (const retry of [false,true,'transient']) {
 test('Pickup camera lifecycle '+(retry==='transient'?'with transient retry':retry?'with retake':'happy path'), async ({page})=>{
  const submissions=[];
  await page.addInitScript(()=>{
   window.cameraStats={opens:0,stops:0,frames:0};
   const job={id:22,scan_id:'scan-22',driver_id:'driver-1',status:'ARRIVED'};
   window.fixtureJob=job;
   window.supabase={createClient:()=>({
    auth:{getSession:async()=>({data:{session:{access_token:'driver-token',user:{id:'driver-1'}}}})},
    from:table=>{const q={select:()=>q,eq:()=>q,in:()=>q,order:()=>q,limit:()=>q,
     maybeSingle:async()=>({data:{verification_status:'verified'}}),
     then:resolve=>Promise.resolve({data:table==='jobs'?[job]:[],error:null}).then(resolve)};return q;},
    rpc:async()=>({error:null})
   })};
   window.L={divIcon:o=>o,map:()=>({setView(){return this},invalidateSize(){},removeLayer(){}}),tileLayer:()=>({addTo(){}})};
   Object.defineProperty(navigator.geolocation,'getCurrentPosition',{value:cb=>cb({coords:{latitude:29,longitude:-82,accuracy:8}})});
   Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
    window.cameraStats.opens++;
    const canvas=document.createElement('canvas');canvas.width=128;canvas.height=128;
    const ctx=canvas.getContext('2d');ctx.fillStyle='red';ctx.fillRect(0,0,128,128);
    const stream=canvas.captureStream(15);
    let tick=0;const timer=setInterval(()=>{ctx.fillStyle=(++tick%2?'red':'blue');ctx.fillRect(0,0,128,128);},65);
    for(const track of stream.getTracks()){const stop=track.stop.bind(track);track.stop=()=>{window.cameraStats.stops++;clearInterval(timer);stop();};}
    return stream;
   }});
   Object.defineProperty(HTMLVideoElement.prototype,'videoWidth',{get:()=>128});
   Object.defineProperty(HTMLVideoElement.prototype,'videoHeight',{get:()=>128});
  });
  await page.route('**/cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',body:''}));
  await page.route('**/unpkg.com/**',r=>r.fulfill({contentType:r.request().url().endsWith('.css')?'text/css':'application/javascript',body:''}));
  await page.route('**/api/resident?resource=config',r=>r.fulfill({json:{SUPABASE_URL:'https://example.supabase.co',SUPABASE_ANON_KEY:'anon-key'}}));
  await page.route('**/api/driver?resource=map',r=>r.fulfill({json:{bounties:[],verifiedPickups:{count:1}}}));
  await page.route('**/api/driver?resource=evidence&*',r=>r.fulfill({json:{ready:true,itemCount:1,collectionId:'fixture',stagingPhoto:null,items:[]}}));
  await page.route('**/api/driver?resource=verify',async r=>{
   const body=r.request().postDataJSON(); submissions.push(body);
   if(retry==='transient'&&submissions.length===1)return r.fulfill({status:503,json:{error:{message:'Temporary outage'}}});
   if(retry&&submissions.length===1)return r.fulfill({status:422,json:{error:{message:'Duplicate visual evidence'}}});
   await page.evaluate(()=>{window.fixtureJob.status='PICKUP_VERIFIED';});
   return r.fulfill({json:{job:{job_status:'PICKUP_VERIFIED'},verifiedPickups:{count:1}}});
  });
  await page.goto('/job.html?job=22');
  await expect(page.getByRole('button',{name:'CAPTURE WIDE VIEW'})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>window.cameraStats.opens)).toBe(1);
  await expect(page.getByRole('button',{name:'CAPTURE WIDE VIEW'})).toBeEnabled({timeout:10000});
  await page.evaluate(()=>{const original=window.WatchtowerScannerCamera.createSession;void original; const canvasDraw=HTMLCanvasElement.prototype.toDataURL;HTMLCanvasElement.prototype.toDataURL=function(...args){const c=document.createElement('canvas');c.width=c.height=128;const ctx=c.getContext('2d');const n=++window.cameraStats.frames;ctx.fillStyle='white';ctx.fillRect(0,0,128,128);ctx.fillStyle='black';ctx.fillRect(n*10,0,20,128);return canvasDraw.call(c,'image/jpeg',0.82);};});
  await page.getByRole('button',{name:'CAPTURE WIDE VIEW'}).click();
  await expect(page.getByRole('button',{name:'CAPTURE DETAIL VIEW'})).toBeVisible();
  expect(await page.evaluate(()=>window.cameraStats.stops)).toBe(0);
  await page.getByRole('button',{name:'CAPTURE DETAIL VIEW'}).click();
  if(retry==='transient'){
   await expect(page.getByRole('button',{name:'RETRY SAME PICKUP EVIDENCE'})).toBeVisible();
   expect(await page.evaluate(()=>({opens:window.cameraStats.opens,stops:window.cameraStats.stops,status:window.fixtureJob.status}))).toEqual({opens:1,stops:0,status:'ARRIVED'});
   await page.getByRole('button',{name:'RETRY SAME PICKUP EVIDENCE'}).click();
  } else if(retry){
   await expect(page.getByRole('button',{name:'RETAKE WIDE VIEW'})).toBeVisible();
   expect(await page.evaluate(()=>({opens:window.cameraStats.opens,stops:window.cameraStats.stops,status:window.fixtureJob.status}))).toEqual({opens:1,stops:0,status:'ARRIVED'});
   await page.getByRole('button',{name:'RETAKE WIDE VIEW'}).click();
   await page.getByRole('button',{name:'CAPTURE DETAIL VIEW'}).click();
  }
  await expect(page.locator('#mapView')).toBeVisible();
  expect(await page.evaluate(()=>({opens:window.cameraStats.opens,stops:window.cameraStats.stops,status:window.fixtureJob.status}))).toEqual({opens:1,stops:1,status:'PICKUP_VERIFIED'});
  expect(submissions.length).toBe(retry?2:1);
  if(retry==='transient'){expect(submissions[0]).toEqual(submissions[1]);} else if(retry){expect(new Set(submissions.flatMap(b=>b.pickupEvidence.map(f=>f.captureId))).size).toBe(4);expect(new Set(submissions.flatMap(b=>b.pickupEvidence.map(f=>f.sha256))).size).toBe(4);}
  for(const body of submissions){
   expect(body.jobId).toBe(22);
   expect(body.pickupEvidence.map(f=>f.captureAngle)).toEqual(['wide','detail']);
   expect(new Set(body.pickupEvidence.map(f=>f.captureId)).size).toBe(2);
   expect(new Set(body.pickupEvidence.map(f=>f.sha256)).size).toBe(2);
   for(const f of body.pickupEvidence){expect(f.sha256).toMatch(/^[a-f0-9]{64}$/);expect(f.gpsAccuracyM).toBe(8);expect(f.objectPath).toBe('driver-1/22/'+f.captureId+'/image.jpg');}
  }
 });
}
