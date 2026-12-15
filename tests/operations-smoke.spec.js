const { test, expect } = require('@playwright/test');
const { readFileSync } = require('node:fs');

const operationsSurfaces = [
  { path: '/intake.html', heading: /Intake/i },
  { path: '/operations/control.html', heading: /Control Queue/i },
  { path: '/operations/dispatch.html', heading: /Dispatch/i },
  { path: '/operations/manifest.html', heading: /Manifest Intake/i },
  { path: '/operations/passport.html', heading: /Passport/i },
  { path: '/operations/marketplace.html', heading: /Marketplace/i },
];

async function installOperatorSandbox(page) {
  await page.route('**/cdn.tailwindcss.com/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.route('**/*supabase-js@2*', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `
        window.supabase = {
          createClient() {
            window.operatorClientCount = (window.operatorClientCount || 0) + 1;
            const empty = { data: [], error: null, count: 0 };
            const query = new Proxy({}, {
              get(_target, property) {
                if (property === 'then') {
                  return (resolve, reject) => Promise.resolve(empty).then(resolve, reject);
                }
                if (property === 'maybeSingle' || property === 'single') {
                  return async () => ({ data: { id: 'operator-test' }, error: null });
                }
                return () => query;
              }
            });
            return {
              auth: {
                getSession: async () => ({
                  data: { session: { access_token: 'operator-token', user: { id: 'operator-test' } } },
                  error: null
                }),
                signOut: async () => ({ error: null }),
                onAuthStateChange(callback) {
                  window.emitOperatorSession = callback;
                  return { data: { subscription: { unsubscribe() {} } } };
                }
              },
              from: () => query
            };
          }
        };
      `,
    }));
  await page.route('**/api/resident?resource=config&format=script', (route) =>
    route.fulfill({
      contentType: 'text/javascript',
      body: `window.WatchtowerRuntimeConfig=Object.freeze({SUPABASE_URL:'https://stagingref.supabase.co',SUPABASE_ANON_KEY:'anon'});`,
    }));
  await page.route('**/api/resident?resource=config', (route) =>
    route.fulfill({ json: { SUPABASE_URL: 'https://stagingref.supabase.co', SUPABASE_ANON_KEY: 'anon' } }));
  await page.route('**/api/marketplace**', (route) => {
    const { action } = route.request().postDataJSON() || {};
    if (action === 'authorize') return route.fulfill({ json: { operator: { id: 'operator-test', email: 'verified@example.test' } } });
    if (action === 'list') return route.fulfill({ json: { collections: [{ id: 'fixture', item_count: 16, created_at: '2026-11-25T12:00:00Z' }] } });
    if (action === 'detail') return route.fulfill({ json: {
      collectionId: 'fixture', residentId: 'resident-fixture', itemCount: 16,
      estimate: { resident_offer_usd: 41.25 }, fundingStatus: 'Not verified', items: [], events: [],
    } });
    return route.fulfill({ json: { buyers: [], listings: [], offers: [], transactions: [] } });
  });
}

test('operator lifecycle surfaces load with isolated runtime configuration', async ({ page }) => {
  await installOperatorSandbox(page);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  for (const surface of operationsSurfaces) {
    await page.goto(surface.path);
    await expect(page.getByRole('heading', { name: surface.heading }).first()).toBeVisible();
    await expect(page.locator('html')).toHaveCSS('visibility', 'visible');
    expect(await page.evaluate(() => window.WatchtowerRuntimeConfig.SUPABASE_URL))
      .toBe('https://stagingref.supabase.co');
  }

  expect(pageErrors).toEqual([]);
});

test('Operator Terminal loads a locked review with one auth client and an honest funding state', async ({ page }) => {
  await installOperatorSandbox(page);
  await page.goto('/terminal.html');
  await expect(page.getByText('verified@example.test')).toBeVisible();
  await page.getByRole('button', { name: 'Review 16 materials' }).click();
  await expect(page.getByText('Estimated Resident offer $41.25')).toBeVisible();
  await expect(page.getByText('Funding Not verified')).toBeVisible();
  await page.evaluate(() => window.emitOperatorSession('SIGNED_IN', { user: { id: 'different-user' } }));
  await expect(page.getByText('Estimated Resident offer $41.25')).toHaveCount(0);
  await expect(page.getByText('Sign in again to access Operator data.')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Cashier' }).click();
  await expect(page.getByText(/Money movement is disabled/)).toBeVisible();
  expect(await page.evaluate(() => window.operatorClientCount)).toBe(1);
});

test('Operator Evidence Scanner uses the assigned job lineage and stops its camera on navigation', async ({ page }) => {
  await installOperatorSandbox(page);
  await page.addInitScript(() => {
    window.inspectionStops = 0;
    Object.defineProperty(navigator, 'mediaDevices', { value: {
      getUserMedia: async () => {
        const stream = new MediaStream();
        const track = { readyState: 'live', enabled: true, muted: false, stop() { window.inspectionStops += 1; } };
        stream.getTracks = stream.getVideoTracks = () => [track];
        return stream;
      },
    } });
    Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { get: () => 640 });
    Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { get: () => 480 });
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', { get: () => false });
    Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { get: () => 4 });
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
      get() { return this.fixtureStream ?? null; },
      set(value) { this.fixtureStream = value; },
    });
    HTMLMediaElement.prototype.play = async () => {};
    HTMLVideoElement.prototype.requestVideoFrameCallback = (done) => setTimeout(done, 0);
    HTMLVideoElement.prototype.cancelVideoFrameCallback = (id) => clearTimeout(id);
  });
  const photo = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  const actions = [];
  await page.route('**/api/marketplace?resource=recovery', async (route) => {
    const body = route.request().postDataJSON();
    if (body.action === 'authorize') return route.fallback();
    actions.push(body);
    if (body.action === 'jobs') return route.fulfill({ json: { jobs: [{ id: 11, status: 'PICKUP_VERIFIED', created_at: '2026-11-28T00:00:00Z' }] } });
    if (body.action === 'job_evidence') return route.fulfill({ json: {
      jobId: 11, scanId: 'canonical-scan', status: 'PICKUP_VERIFIED',
      collection: { collectionId: 'same-collection', stagingPhoto: photo, items: [{ assetId: 'same-asset', summary: 'Recorded copper pipe', photos: [photo] }] },
      pickup: { id: 'driver-evidence', photo }, intake: null,
    } });
    return route.fallback();
  });
  await page.goto('/terminal.html?view=scanner');
  await page.getByRole('button', { name: 'Open job evidence' }).click();
  await expect(page.getByText('Collection same-collection')).toBeVisible();
  await expect(page.getByText('Asset same-asset')).toBeVisible();
  await expect(page.getByAltText('Independent Driver pickup evidence')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ask Compass' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Enable inspection camera' }).click();
  await expect(page.getByRole('button', { name: 'Capture inspection preview' })).toBeEnabled();
  await page.getByRole('button', { name: 'Cashier' }).click();
  await expect(page.getByText(/Money movement is disabled/)).toBeVisible();
  expect(await page.evaluate(() => window.inspectionStops)).toBe(1);
  expect(actions).toEqual([{ action: 'jobs' }, { action: 'job_evidence', jobId: 11 }]);
});

test('Operator can ask Compass about a job with a verified asset record', async ({ page }) => {
  await installOperatorSandbox(page);
  await page.route('**/api/marketplace?resource=recovery', async (route) => {
    const body = route.request().postDataJSON();
    if (body.action === 'jobs') return route.fulfill({ json: { jobs: [{ id: 17, status: 'PASSPORT' }] } });
    if (body.action === 'job_evidence') return route.fulfill({ json: {
      jobId: 17, status: 'PASSPORT', passportId: 41, intake: { intake_number: 'INT-41', weight_lb: 10 },
    } });
    return route.fallback();
  });
  const questions = [];
  await page.route('**/api/compass', async (route) => {
    questions.push({ body: route.request().postDataJSON(), auth: route.request().headers().authorization });
    return route.fulfill({ json: {
      summary: 'The verified asset is ready for marketplace review.', reason: 'Yard custody is recorded.',
      missing_information: [], next_steps: ['Review the verified asset record and buyer requirements before listing.'],
    } });
  });
  await page.goto('/terminal.html?view=scanner');
  await page.getByRole('button', { name: 'Open job evidence' }).click();
  await page.getByLabel('Question for Compass').fill('What should we do with this asset?');
  await page.getByRole('button', { name: 'Ask Compass' }).click();
  await expect(page.getByText('The verified asset is ready for marketplace review.')).toBeVisible();
  await expect(page.getByText('Review the verified asset record and buyer requirements before listing.')).toBeVisible();
  expect(questions).toEqual([{ body: { job_id: 17, question: 'What should we do with this asset?' }, auth: expect.stringMatching(/^Bearer \S+$/) }]);
});

test('Agent API Preview displays availability from the catalog without probing a paid tool', async ({ page }) => {
  const requests = [];
  await page.route('**/api/v1/**', async (route) => {
    requests.push([route.request().method(), new URL(route.request().url()).pathname]);
    return route.fulfill({ json: { status: 'nonpayable_preview', execution_allowed: false } });
  });
  await page.goto('/agent-api.html');
  await expect(page.getByText('PREVIEW · EXECUTION DISABLED')).toBeVisible({ timeout: 4000 });
  expect(requests).toEqual([['GET', '/api/v1/catalog']]);
});

test('Operator Valuation previews the approved amount and retries with the same request ID', async ({ page }) => {
  await installOperatorSandbox(page);
  const apply = [];
  await page.route('**/api/marketplace?resource=valuation', async (route) => {
    const body = route.request().postDataJSON();
    if (body.action === 'list') return route.fulfill({ json: { items: [{ id: 'asset-1', summary: 'Copper pipe fixture' }] } });
    if (body.action === 'preview_revaluation') return route.fulfill({ json: {
      summary: 'Copper pipe fixture', expectedVersion: 2,
      photo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/jXcAAAAASUVORK5CYII=',
      assessment: { summary: 'Copper pipe fixture', identification: { visibleCondition: 'Exterior wear is visible.' },
        recommendation: 'Verify material grade before recycling.', pricing: { basis: 'Verified supplier quotation and scale measurement',
          grade: 'Copper pipe', weightLb: 100, expiresAt: '2026-11-28T00:00:00Z', estimatedResidentUsd: 45 } },
      offer: { approvalId: 'approved-1', pricePerLb: 2, nonPayablePercent: 25, grade: 'Copper pipe', weightHighLb: 100,
        sourceName: 'Test Buyer', recoveryCostUsd: 10, residentHighUsd: 45, expiresAt: '2026-11-28T00:00:00Z' },
    } });
    if (body.action === 'read_recovery_plans') return route.fulfill({json:{plans:[]}});
    apply.push(body);
    if (apply.length === 1) return route.fulfill({ status: 503, json: { error: 'Temporary network failure.' } });
    return route.fulfill({ json: { recorded: {} } });
  });
  await page.goto('/terminal.html');
  await page.getByRole('button', { name: 'Valuation', exact: true }).click();
  await page.getByRole('button', { name: 'Copper pipe fixture' }).click();
  await expect(page.getByText(/Estimated Resident offer \$45.00/)).toBeVisible();
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download asset assessment' }).click();
  const exported = await file;
  const html = readFileSync(await exported.path(), 'utf8');
  expect(exported.suggestedFilename()).toBe('watchtower-asset-assessment.html');
  expect(html).toContain('src="data:image/png;base64,');
  expect(html).toContain('Exterior wear is visible.');
  expect(html).toContain('Verified supplier quotation and scale measurement');
  expect(html).toContain('Verify material grade before recycling.');
  expect(html).not.toMatch(/Test Buyer|pricePerLb|Recovery cost|<script/);
  await page.getByLabel('Review reason').fill('Verified catalog grade and scale ticket.');
  const save = page.getByRole('button', { name: 'Apply reviewed valuation' });
  await save.click();
  await expect(page.getByText('Temporary network failure.')).toBeVisible();
  await save.click();
  await expect(page.getByText('Valuation recorded. Collection staging remains a separate step.')).toBeVisible();
  expect(apply).toHaveLength(2);
  expect(apply[0]).toEqual(apply[1]);
  expect(apply[1]).toMatchObject({ approvalId: 'approved-1', itemId: 'asset-1', expectedVersion: 2 });
});

test('Operator Purchasing shows private catalog history and unavailable source status', async ({ page }) => {
  await installOperatorSandbox(page);
  const revision = 'a'.repeat(64);
  await page.route('**/api/marketplace?resource=valuation', async (route) => {
    const body = route.request().postDataJSON();
    expect(route.request().headers().authorization).toBe('Bearer operator-token');
    if (body.action === 'catalog_sources') return route.fulfill({ json: { sources: [
      { id: 'cmc-orlando', facility: 'Apopka, FL', status: 'stale', observedAt: '2026-11-25T12:00:00Z', enabled: true },
      { id: 'boardsort', facility: 'Alliance, OH', status: 'permission_pending', enabled: false },
    ] } });
    if (body.action === 'catalog_history') return route.fulfill({ json: { changes: [
      { status: 'available', observed_at: '2026-11-25T12:00:00Z', added: 1, changed: 0, removed: 0, new_hash: revision },
    ] } });
    expect(body).toMatchObject({ action: 'catalog_snapshot', sourceId: 'cmc-orlando', revision });
    return route.fulfill({ json: { snapshot: { effective_on: '2026-11-25', rows: [
      { group: 'Copper', grade: 'Fixture Grade', rawPrice: '4.55/LB' },
    ] } } });
  });
  await page.goto('/terminal.html');
  await page.getByRole('button', { name: 'Purchasing', exact: true }).click();
  await expect(page.getByText('permission pending')).toBeVisible();
  await expect(page.getByText('stale', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Catalog history' }).click();
  await page.getByRole('button', { name: 'View observed catalog' }).click();
  await expect(page.getByText('Copper · Fixture Grade · 4.55/LB')).toBeVisible();
});

test('Operator Valuation shows assessment and a recovery route for blocked pricing', async ({ page }) => {
  await installOperatorSandbox(page);
  await page.route('**/api/marketplace?resource=valuation', async (route) => {
    const { action } = route.request().postDataJSON();
    if (action === 'list') return route.fulfill({ json: { items: [{ id: 'blocked-fixture', summary: 'Mixed assembly fixture' }] } });
    if (action === 'preview_revaluation') return route.fulfill({ json: {
      summary: 'Mixed assembly fixture', available: true, allowedMaterials: [], offer: null,
      assessment: { identification: { objectName: 'Mixed assembly', visibleCondition: 'Visible fixture wear.' },
        recommendation: 'Review intact assembly.' },
    } });
    throw new Error('Unexpected valuation action: ' + action);
  });
  await page.goto('/terminal.html');
  await page.getByRole('button', { name: 'Valuation', exact: true }).click();
  await page.getByRole('button', { name: 'Mixed assembly fixture' }).click();
  await expect(page.getByRole('heading', { name: 'Asset assessment' })).toBeVisible();
  await expect(page.getByText('Visible fixture wear.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Valuation blocked' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Preview valuation' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open buyer pricing' })).toBeVisible();
  await page.getByRole('button', { name: 'Open operator review queue' }).click();
  await expect(page.getByRole('heading', { name: 'Private collections awaiting review' })).toBeVisible();
});

test('Operator Valuation exposes manual quotation for compatible electronic parts', async ({ page }) => {
  await installOperatorSandbox(page);
  await page.route('**/api/marketplace?resource=valuation', async (route) => {
    const { action } = route.request().postDataJSON();
    if (action === 'list') return route.fulfill({ json: { items: [{ id: 'parts-fixture', summary: 'Electronic parts fixture' }] } });
    if (action === 'preview_revaluation') return route.fulfill({ json: {
      summary: 'Electronic parts fixture', available: true, allowedMaterials: ['electronics_parts'], offer: null,
      assessment: { identification: { objectName: 'Optical drive' }, recommendation: 'Verify buyer acceptance.' },
    } });
    throw new Error('Unexpected valuation action: ' + action);
  });
  await page.goto('/terminal.html');
  await page.getByRole('button', { name: 'Valuation', exact: true }).click();
  await page.getByRole('button', { name: 'Electronic parts fixture' }).click();
  await expect(page.getByRole('heading', { name: 'Record a verified quotation' })).toBeVisible();
  await expect(page.locator('select[name="materialId"]')).toHaveValue('electronics_parts');
  await expect(page.getByRole('button', { name: 'Preview valuation' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Valuation blocked' })).toHaveCount(0);
});
test('Purchasing imports inactive supplier candidates with preview invalidation', async ({ page }) => {
  await installOperatorSandbox(page);
  const actions = [];
  await page.route('**/api/marketplace?resource=valuation', async route => {
    const body = route.request().postDataJSON();
    expect(route.request().headers().authorization).toBe('Bearer operator-token');
    if (body.action === 'catalog_sources') return route.fulfill({json:{sources:[
      {id:'cmc-orlando',facility:'Apopka, FL',url:'https://www.cmcrecycling.com/locations/orlando',status:'permission_pending',enabled:false}
    ]}});
    actions.push(body);
    if(body.action === 'preview_quote_import') return route.fulfill({json:{batch:{
      fingerprint:'fixture-fingerprint', candidates:[{buyerName:'Fixture Buyer',tradeGrade:'Copper',pricePerLb:3.25,active:false,verified:false}]
    }}});
    if(body.action === 'record_quote_import') return route.fulfill({json:{recorded:{candidateCount:1}}});
    throw Error('Unexpected action '+body.action);
  });
  await page.goto('/terminal.html');
  await page.getByRole('button',{name:'Purchasing',exact:true}).click();
  await expect(page.getByRole('heading',{name:'CMC Recycling - Apopka, FL'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Open buyer website'})).toHaveAttribute('href','https://www.cmcrecycling.com/locations/orlando');
  await expect(page.getByRole('button',{name:'Refresh public catalog'})).toHaveCount(0);
  await page.getByText('Import documented supplier pricing',{exact:true}).click();
  await page.getByLabel('Intake channel').selectOption('spreadsheet');
  await page.getByLabel('Supplier document reference').fill('Fixture quotation');
  await page.getByLabel('Supplier authorization reference').fill('Fixture permission');
  await page.getByLabel('Paste CSV including header').fill('fixture CSV');
  await page.getByRole('button',{name:'Preview quotation import'}).click();
  await expect(page.getByText('Fixture Buyer | Copper | 3.25 USD/lb | Inactive')).toBeVisible();
  expect(actions).toHaveLength(1);
  await page.getByLabel('Supplier document reference').fill('Updated fixture quotation');
  await expect(page.getByRole('button',{name:'Record inactive quotations'})).toHaveCount(0);
  await page.getByRole('button',{name:'Preview quotation import'}).click();
  await page.getByRole('button',{name:'Record inactive quotations'}).click();
  await expect(page.getByText('Inactive quotation candidates recorded. Verified valuation is a separate step.')).toBeVisible();
  expect(actions.map(a=>a.action)).toEqual(['preview_quote_import','preview_quote_import','record_quote_import']);
  expect(actions[2].batch).toEqual(actions[1].batch);
  expect(actions[2].fingerprint).toBe('fixture-fingerprint');
});

test('private recovery plan saves, retries the same request and reloads without authorizing money', async ({page})=>{
  await installOperatorSandbox(page);
  const plans=[], attempts=[];
  await page.route('**/api/marketplace?resource=valuation',async route=>{
    const body=route.request().postDataJSON();
    if(body.action==='list')return route.fulfill({json:{items:[{id:'asset-plan',summary:'Recovery fixture'}]}});
    if(body.action==='preview_revaluation')return route.fulfill({json:{summary:'Recovery fixture',expectedVersion:3,available:true,allowedMaterials:['circuit_board'],assessment:{identification:{evidenceRequired:['manufacturer_label']}}}});
    if(body.action==='read_recovery_plans')return route.fulfill({json:{plans}});
    if(body.action==='check_classification')return route.fulfill({json:{eligible:false}});
    if(body.action==='record_recovery_plan'){
      attempts.push(body);
      if(attempts.length===1)return route.fulfill({status:503,json:{error:'Temporary storage error.'}});
      const plan={request_id:body.requestId,collection_version:3,pathway:body.pathway,buyer_prospect:body.buyerProspect,evidence_needed:body.evidenceNeeded,commercial_notes:body.commercialNotes,next_action:body.nextAction,created_at:'2026-11-29T00:00:00Z'};
      plans.unshift(plan);
      return route.fulfill({json:{plan}});
    }
    throw Error('Unexpected financial or recovery action '+body.action);
  });
  async function openAsset(){
    await page.getByRole('button',{name:'Valuation',exact:true}).click();
    await page.getByRole('button',{name:'Recovery fixture'}).click();
    await expect(page.getByText('Private history loaded.')).toBeVisible();
  }
  await page.goto('/terminal.html');
  await openAsset();
  await expect(page.getByLabel('Outstanding evidence')).toHaveValue('manufacturer label');
  await page.getByLabel('Recovery pathway').selectOption('parts_recovery');
  await page.getByLabel('Buyer prospects').fill('Fixture buyer');
  await page.getByLabel('Next action',{exact:true}).fill('Request grade and price');
  const save=page.getByRole('button',{name:'Save private recovery plan'});
  await save.click();
  await expect(page.getByText('Temporary storage error.')).toBeVisible();
  await save.click();
  await expect(page.getByText('Private recovery plan recorded. No offer, pickup or payment authorized.')).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  await page.reload();
  await openAsset();
  await expect(page.getByText('Next action: Request grade and price')).toBeVisible();
  expect(plans).toHaveLength(1);
});

test('operator classification is guarded, retries unchanged and preserves original evidence', async ({page})=>{
  await installOperatorSandbox(page);
  const attempts=[];
  let eligible=false, correction=null;
  await page.route('**/api/marketplace?resource=valuation',async route=>{
    const body=route.request().postDataJSON();
    if(body.action==='list')return route.fulfill({json:{items:[{id:'asset-classification',summary:'Classification fixture'}]}});
    if(body.action==='preview_revaluation')return route.fulfill({json:{summary:'Classification fixture',expectedVersion:3,available:true,allowedMaterials:['electronics_parts'],correction}});
    if(body.action==='read_recovery_plans')return route.fulfill({json:{plans:[]}});
    if(body.action==='check_classification')return route.fulfill({json:{eligible}});
    if(body.action==='record_classification'){
      expect(eligible).toBe(true);
      attempts.push(body);
      if(attempts.length===1)return route.fulfill({status:503,json:{error:'Temporary classification storage error.'}});
      correction={request_id:body.requestId,corrected_object_name:body.objectName,material_id:body.materialId,reason:body.reason,evidence_reference:body.evidenceReference};
      return route.fulfill({json:{correction}});
    }
    throw Error('Unexpected financial or recovery action '+body.action);
  });
  async function openAsset(){
    await page.getByRole('button',{name:'Valuation',exact:true}).click();
    await page.getByRole('button',{name:'Classification fixture'}).click();
  }
  await page.goto('/terminal.html');
  await openAsset();
  await expect(page.getByText('Classification correction unavailable.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Record classification correction'})).toHaveCount(0);
  eligible=true;
  await page.reload();
  await openAsset();
  await page.getByLabel('Corrected asset name').fill('Heat sink assembly');
  await page.getByRole('combobox',{name:'Commercial category',exact:true}).selectOption('electronics_parts');
  await page.getByLabel('Correction reason').fill('Verified physical assembly');
  await page.getByLabel('Supporting evidence').fill('Original evidence photo reference');
  const save=page.getByRole('button',{name:'Record classification correction'});
  await save.click();
  await expect(page.getByText('Temporary classification storage error.')).toBeVisible();
  await save.click();
  await expect(page.getByText('Correction recorded. Original evidence preserved. No valuation authorized.')).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(attempts[0].expectedVersion).toBe(3);
  expect(attempts[0].materialId).toBe('electronics_parts');
  await page.reload();
  await openAsset();
  await expect(page.getByText('Verified operator classification',{exact:true})).toBeVisible();
  await expect(page.getByText('Original AI identification retained.')).toBeVisible();
});
