const { randomUUID } = require('node:crypto');
const { test, expect } = require('@playwright/test');

async function mockSupabase(page, { signedIn = true, userValid = signedIn, driverVerified = false } = {}) {
  await page.addInitScript(({ hasSession, hasValidUser, hasDriverPrivilege }) => {
    window.__cameraRequests = 0;
    window.__cameraFrames = true;
    window.__cameraTorchAvailable = false;
    window.__torchRequests = [];
    let imageCount = 0;
    window.__scanRequests = [];
    window.__historyCalls = [];
    window.__session = hasSession
      ? { access_token: 'resident-token', user: { id: 'resident-user' } }
      : null;
    window.supabase = {
      createClient() {
        const query = {
          select() { return query; },
          eq() { return query; },
          maybeSingle: async () => ({ data: hasDriverPrivilege ? { verification_status: 'verified' } : null, error: null }),
        };
        return {
          auth: {
            getSession: async () => ({ data: { session: window.__session }, error: null }),
            getUser: async () => ({
              data: { user: hasValidUser ? window.__session?.user || null : null },
              error: hasValidUser ? null : new Error('Session expired'),
            }),
            onAuthStateChange(callback) {
              window.__emitAuthState = callback;
              return { data: { subscription: { unsubscribe() {} } } };
            },
          },
          from: () => query,
          async rpc(name, args) {
            window.__historyCalls.push([name, args]);
            if (name === 'resident_collection_history') {
              return { data: [{ collectionId: 'history-bucket', status: 'STAGED_LOCKED', itemCount: 1,
                estimatedResidentDollars: 40, createdAt: '2026-11-25T12:00:00Z' }] };
            }
            if (name === 'resident_collection_release_projection' && args?.p_collection_id === 'history-bucket') {
              return { data: {
                finalStagingPhotoPath: 'resident-user/bucket/staging/final.jpg',
                items: [{ summary: 'Copper wire', evidenceObjectPath: 'resident-user/bucket/item/evidence.jpg' }],
              } };
            }
            throw new Error('Unexpected history RPC');
          },
          storage: {
            from(bucket) {
              return {
                async createSignedUrl(path, expiresIn) {
                  window.__historyCalls.push([bucket, path, expiresIn]);
                  return { data: { signedUrl: '/fixture-evidence.jpg' } };
                },
              };
            },
          },
        };
      }
    };
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => {
          window.__cameraRequests += 1;
          const feed = new MediaStream();
          const track = Object.assign(new EventTarget(), {
            readyState: 'live', enabled: true, muted: false, stop() {},
            getCapabilities: () => ({ torch: window.__cameraTorchAvailable }),
            applyConstraints: async (constraints) => window.__torchRequests.push(constraints.advanced[0].torch),
          });
          feed.getVideoTracks = feed.getTracks = () => [track];
          return feed;
        }
      }
    });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (resolve) => resolve({ coords: { latitude: 29.1, longitude: -82.1, accuracy: 8 } }),
      },
    });
    Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { configurable: true, get: () => 640 });
    Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { configurable: true, get: () => 480 });
    Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { configurable: true, get: () => 4 });
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', { configurable: true, get: () => false });
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
      configurable: true,
      get() { return this.testFeed ?? null; },
      set(feed) { this.testFeed = feed; },
    });
    HTMLMediaElement.prototype.play = async function play() {};
    HTMLVideoElement.prototype.requestVideoFrameCallback = (callback) => setTimeout(() => {
      if (window.__cameraFrames) callback();
    }, 0);
    HTMLVideoElement.prototype.cancelVideoFrameCallback = (id) => clearTimeout(id);
    HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} });
    HTMLCanvasElement.prototype.toDataURL = () => `data:image/jpeg;base64,${btoa(`jpeg-image-${++imageCount}`)}`;
  }, { hasSession: signedIn, hasValidUser: userValid, hasDriverPrivilege: driverVerified });

  await page.route('**/npm/@supabase/supabase-js@2*', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: 'window.supabase=window.supabase||{}' }));
  await page.route('**/api/resident?resource=config', (route) =>
    route.fulfill({ json: { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'anon-key' } }));
  await page.route('**/api/resident?resource=collection', (route) =>
    route.fulfill({ json: { collectionId: 'collection-1', status: 'open', version: 0, itemCount: 0, estimatedResidentDollars: 0, items: [] } }));
  await page.route('**/api/scan?resource=capture', (route) => {
    const { captureId } = route.request().postDataJSON();
    return route.fulfill({ json: { captureId: captureId || randomUUID(), token: randomUUID() } });
  });
}

async function enableCamera(page) {
  if (await page.locator('#scan-menu').isVisible()) await page.locator('#menu-close-btn').click();
  const start = page.locator('#start-camera-btn');
  if (await start.isVisible()) {
    await expect(start).toBeEnabled();
    await start.click();
  }
}

async function capturePhoto(page) {
  if (await page.locator('#scan-menu').isVisible()) await page.locator('#menu-close-btn').click();
  await page.locator('#capture-btn').click();
}

test.beforeEach(async ({ page }) => {
  await mockSupabase(page);
});

test('requires a Resident session and contains no demo or XP workflow', async ({ page }) => {
  await page.goto('/scanner.html');
  await expect(page.locator('#status')).toContainText('Ready');
  await expect(page.locator('body')).not.toContainText(/demo|xp|gamification|active missions/i);
  await expect(page.locator('body')).not.toContainText(/â|Â|�/);
  await expect(page.getByRole('button', { name: 'Upload photo' })).toHaveCount(0);
  await expect(page.locator('input[type=file]')).toHaveCount(0);
  await expect(page.locator('#analyze-btn')).toBeHidden();
  await expect(page.locator('#scan-menu')).toBeHidden();
  await expect(page.locator('#menu-toggle-btn')).toBeVisible();
  await expect(page.locator('#flashlight-btn')).toBeVisible();
  await expect(page.locator('#capture-btn')).toBeDisabled();
});

test('previously granted camera resumes once without tapping enable', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.permissions.query = async () => ({ state: 'granted' });
  });
  await page.goto('/scanner.html');
  await expect(page.locator('#capture-btn')).toBeEnabled();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  expect(await page.evaluate(() => window.__cameraRequests)).toBe(1);
  await page.reload();
  await expect(page.locator('#capture-btn')).toBeEnabled();
  expect(await page.evaluate(() => window.__cameraRequests)).toBe(1);
});

test('camera permission starts only after the user action', async ({ page }) => {
  await page.goto('/scanner.html');
  expect(await page.evaluate(() => window.__cameraRequests)).toBe(0);
  await expect(page.locator('#scan-menu')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Enable camera' })).toBeVisible();
  await enableCamera(page);
  expect(await page.evaluate(() => window.__cameraRequests)).toBe(1);
  await expect(page.locator('#start-camera-btn')).toBeHidden();
  await expect(page.locator('#capture-btn')).toBeEnabled();
});

test('menu controls expose collection navigation and toggle a supported camera flashlight', async ({ page }) => {
  await page.goto('/scanner.html');
  await page.locator('#menu-toggle-btn').click();
  await expect(page.locator('#scan-menu')).toBeVisible();
  await expect(page.getByRole('link', { name: 'HOME' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#scan-menu')).toBeHidden();

  await enableCamera(page);
  await page.evaluate(() => { window.__cameraTorchAvailable = true; });
  await page.locator('#flashlight-btn').click();
  await expect(page.locator('#flashlight-btn')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#flashlight-btn').click();
  await expect(page.locator('#flashlight-btn')).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => window.__torchRequests)).toEqual([true, false]);
});

test('metadata without a camera frame never enables capture and can be restarted', async ({ page }) => {
  await page.goto('/scanner.html');
  await page.evaluate(() => { window.__cameraFrames = false; });
  await enableCamera(page);
  await page.locator('#webcam').dispatchEvent('loadedmetadata');
  await expect(page.locator('#capture-btn')).toBeDisabled();
  await expect(page.locator('#status')).toContainText('No usable live camera frame', { timeout: 8000 });
  await page.evaluate(() => { window.__cameraFrames = true; });
  await page.getByRole('button', { name: 'Restart camera' }).click();
  await expect(page.locator('#capture-btn')).toBeEnabled();
});

test('discarding a capture prevents a delayed analysis from replacing the next asset', async ({ page }) => {
  let release;
  let firstDone;
  const delay = new Promise((resolve) => { release = resolve; });
  const finished = new Promise((resolve) => { firstDone = resolve; });
  const captures = [];
  await page.route('**/api/scan', async (route) => {
    const scan = route.request().postDataJSON();
    const index = captures.push(scan);
    if (index === 1) await delay;
    try {
      await route.fulfill({ json: { captureId: scan.captureId, summary: `Asset ${index}`, items_seen: [],
        resident_offer: null, can_add: false, can_add_unvalued: false, analysis_token: null } });
    } finally {
      if (index === 1) firstDone();
    }
  });
  await page.goto('/scanner.html');
  await enableCamera(page);
  await capturePhoto(page);
  await expect.poll(() => captures.length).toBe(1);
  await expect(page.locator('#capture-btn')).toBeDisabled();
  await page.locator('#retake-btn').click();
  await expect(page.locator('#preview')).not.toHaveAttribute('src', /.+/);
  await capturePhoto(page);
  await expect(page.locator('#summary')).toHaveText('Asset 2');
  release();
  await finished;
  await expect(page.locator('#summary')).toHaveText('Asset 2');
  expect(captures[0].captureId).not.toBe(captures[1].captureId);
  expect(captures[0].imageBase64).not.toBe(captures[1].imageBase64);
});

test('additional camera view keeps asset identity, and saving clears both images from the next capture', async ({ page }) => {
  const scans = [];
  let saved;
  await page.route('**/api/scan', (route) => {
    const scan = route.request().postDataJSON();
    scans.push(scan);
    return route.fulfill({ json: { captureId: scan.captureId, summary: 'Circuit board', items_seen: [],
      resident_offer: null, can_add_unvalued: true, analysis_token: `receipt-${scans.length}` } });
  });
  await page.route('**/api/resident?resource=collection', async (route) => {
    if (route.request().method() === 'POST') saved = route.request().postDataJSON();
    return route.fulfill({ json: { collectionId: 'collection-1', status: 'READY_TO_STAGE', itemCount: Number(Boolean(saved)),
      version: Number(Boolean(saved)), estimatedResidentDollars: null, items: [], acceptsUnvaluedAssets: true } });
  });
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/scanner.html');
  await enableCamera(page);
  await capturePhoto(page);
  await page.locator('#result-details > summary').click();
  await page.locator('#add-photo-btn').click();
  await expect(page.locator('#preview')).not.toHaveAttribute('src', /.+/);
  await capturePhoto(page);
  await page.locator('#save-item-btn').click();
  await expect(page.locator('#status')).toContainText('Asset saved');
  await expect(page.locator('#preview')).not.toHaveAttribute('src', /.+/);
  await expect(page.locator('#summary')).toBeEmpty();
  await capturePhoto(page);
  await expect.poll(() => scans.length).toBe(3);
  expect(scans[1].captureId).toBe(scans[0].captureId);
  expect(scans[1].imageBase64).toBe(scans[0].imageBase64);
  expect(scans[1].additionalImageBase64).not.toBe(scans[1].imageBase64);
  expect(saved.clientItemId).toBe(scans[1].captureId);
  expect(saved.imageBase64).toBe(scans[1].imageBase64);
  expect(saved.additionalImageBase64).toBe(scans[1].additionalImageBase64);
  expect(saved.analysisToken).toBe('receipt-2');
  expect(scans[2].captureId).not.toBe(saved.clientItemId);
  expect(scans[2].additionalImageBase64).toBeNull();
  expect(scans[2].additionalCaptureProof).toBeNull();
});

test('indicative valuation shows only the Resident estimate and saves without advancing staging', async ({ page }) => {
  const scans = [];
  let saved;
  await page.route('**/api/scan', (route) => {
    const input = route.request().postDataJSON();
    scans.push(input);
    if (input.action === 'estimate') return route.fulfill({ json: {
      captureId: input.captureId, analysis_token: 'indicative-receipt',
      valuation: { kind: 'indicative_market', expiresAt: '2026-12-04T05:00:00Z', residentLowUsd: 3.12, residentHighUsd: 6.24 },
    } });
    return route.fulfill({ json: { captureId: input.captureId, summary: 'Circuit board', items_seen: [],
      resident_offer: null, can_add_unvalued: true, analysis_token: 'analysis-receipt',
      valuationOptions: { estimateAvailable: true, materialLabel: 'Circuit boards' },
    } });
  });
  await page.route('**/api/resident?resource=collection', (route) => {
    if (route.request().method() === 'POST') saved = route.request().postDataJSON();
    return route.fulfill({ json: { collectionId: 'collection-1', status: 'open', version: Number(Boolean(saved)),
      itemCount: Number(Boolean(saved)), estimatedResidentDollars: null,
      meetsMinimumOffer: false, items: [], acceptsUnvaluedAssets: true } });
  });
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/scanner.html');
  await enableCamera(page);
  await capturePhoto(page);
  await page.locator('#result-details > summary').click();
  await page.locator('#valuation-weight-low').fill('2');
  await page.locator('#valuation-weight-high').fill('4');
  await page.locator('#valuation-contamination').fill('20');
  await page.locator('#calculate-valuation').click();
  await expect(page.locator('#valuation-result')).toContainText('Indicative Resident estimate $3.12–$6.24');
  await expect(page.locator('#valuation-result')).not.toContainText(/\/lb|gross value|recovery costs/i);
  await expect(page.locator('#valuation-result')).toContainText('Excluded from the $40 threshold');
  await expect(page.locator('#estimate')).toHaveText(/^\$\d+\.\d{2}$/);
  await expect(page.locator('main')).not.toContainText(/trademark|acceptance criteria|buyer grade/i);
  await page.locator('#save-item-btn').click();
  await expect(page.locator('#stage-btn')).toBeDisabled();
  await expect(page.locator('#collection-counts')).toContainText('1 total · 1 awaiting valuation · 0 approved');
  await expect(page.locator('#collection-staging')).toContainText('Waiting for approved valuation');
  expect(scans[1].analysisToken).toBe('analysis-receipt');
  expect(saved.analysisToken).toBe('indicative-receipt');
  expect(saved.confirmAsset).toBe(true);
  expect(saved.acceptOffer).toBeUndefined();
});

test('a rephotographed item prompts for distinct asset confirmation', async ({ page }) => {
  let saves = 0;
  await page.route('**/api/scan', (route) => {
    const input = route.request().postDataJSON();
    return route.fulfill({ json: { captureId: input.captureId, summary: 'Aluminum motor housing', items_seen: [], resident_offer: null,
      analysis_token: 'bound-analysis', can_add_unvalued: true, identification: { objectName: 'Aluminum motor housing', modelNumber: 'Q101' } } });
  });
  await page.route('**/api/resident?resource=collection', (route) => {
    if (route.request().method() === 'POST') saves += 1;
    return route.fulfill({ json: { collectionId: 'collection-1', status: 'open', version: 1 + saves,
      itemCount: 1 + saves, estimatedResidentDollars: null, acceptsUnvaluedAssets: true,
      items: [{ id: 'existing', summary: 'Motor case', identification: { modelNumber: 'Q101' } }] } });
  });
  await page.goto('/scanner.html');
  await enableCamera(page);
  await capturePhoto(page);
  page.once('dialog', async (dialog) => { expect(dialog.message()).toContain('separate physical item'); await dialog.dismiss(); });
  await page.locator('#save-item-btn').click();
  expect(saves).toBe(0);
  page.on('dialog', (dialog) => dialog.accept());
  await page.locator('#save-item-btn').click();
  await expect.poll(() => saves).toBe(1);
});

test('a held capture can request internal review and be discarded without correction', async ({ page }) => {
  let request;
  await page.route('**/api/scan', (route) => {
    const input = route.request().postDataJSON();
    return route.fulfill({ json: { captureId: input.captureId, summary: 'Battery', items_seen: [], resident_offer: null,
      analysis_token: null, handling_token: 'held-evidence', can_add_unvalued: false,
      acquisition: { message: 'Keep this item out of the collection.' } } });
  });
  await page.route('**/api/resident?resource=collection', (route) => route.fulfill({ json: {
    collectionId: 'collection-1', status: 'open', version: 0, itemCount: 0, items: [], estimatedResidentDollars: 0,
  } }));
  await page.route('**/api/resident?resource=requests', (route) => {
    request = route.request().postDataJSON();
    return route.fulfill({ json: { request: { id: 'fixture-id', status: 'submitted' } } });
  });
  await page.goto('/scanner.html');
  await enableCamera(page);
  await capturePhoto(page);
  await expect(page.locator('#save-item-btn')).toBeHidden();
  await page.getByRole('button', { name: 'Request a handling review' }).click();
  await expect(page.locator('#handling-review-status')).toContainText('Submitted');
  expect(request).toMatchObject({ kind: 'handling_review', handlingToken: 'held-evidence' });
  expect(request.imageBase64).toBeTruthy();
  await page.locator('#retake-btn').click();
  await expect(page.locator('#result')).toBeHidden();
  await expect(page.locator('#capture-btn')).toBeEnabled();
});

test('a rejected tool can be corrected, saved without valuation, and reloaded', async ({ page }) => {
  const projection = { collectionId: 'collection-1', status: 'open', version: 0, itemCount: 0,
    estimatedResidentDollars: 0, items: [], acceptsUnvaluedAssets: true };
  let firstCapture;
  let submission;
  await page.route('**/api/scan', (route) => {
    const scan = route.request().postDataJSON();
    if (!firstCapture) {
      firstCapture = scan;
      return route.fulfill({ status: 422, json: { error: { code: 'non_material_image', message: 'Photograph the asset itself.' } } });
    }
    expect(scan.captureId).toBe(firstCapture.captureId);
    expect(scan.residentDescription).toBe('Flathead screwdriver');
    return route.fulfill({ json: {
      captureId: scan.captureId,
      summary: 'Screwdriver', items_seen: [], resident_offer: null, can_add_unvalued: true, analysis_token: 'signed-receipt',
    } });
  });
  await page.route('**/api/resident?resource=collection', (route) => {
    if (route.request().method() === 'POST') {
      submission = route.request().postDataJSON();
      Object.assign(projection, { version: 1, itemCount: 1, estimatedResidentDollars: null,
        items: [{ summary: 'Screwdriver', valuationStatus: 'unavailable' }] });
    }
    return route.fulfill({ json: projection });
  });
  await page.goto('/scanner.html');
  await enableCamera(page);
  await capturePhoto(page);
  await expect(page.locator('#add-photo-btn')).toBeVisible();
  await expect(page.locator('#save-item-btn')).toBeHidden();
  page.once('dialog', (dialog) => dialog.accept('Flathead screwdriver'));
  await page.locator('#correct-id-btn').click();
  await expect(page.locator('#save-item-btn')).toHaveText('Save to collection');
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#save-item-btn').click();
  await expect(page.locator('#status')).toContainText('Asset saved');
  expect(submission.confirmAsset).toBe(true);
  expect(submission.acceptOffer).toBeUndefined();
  await page.reload();
  await expect(page.locator('#collection-items')).toContainText('Screwdriver · valuation pending');
  await expect(page.locator('#collection-offer')).toContainText('Unavailable');
  await expect(page.locator('#stage-btn')).toBeDisabled();
});

test('Resident history loads private evidence and clears it when the session ends', async ({ page }) => {
  await page.route('**/fixture-evidence.jpg', (route) => route.fulfill({ status: 204 }));
  await page.goto('/scanner.html');
  await expect(page.locator('#status')).toContainText('Ready');
  await page.locator('#menu-toggle-btn').click();
  await page.getByRole('button', { name: 'MY COLLECTIONS' }).click();
  const panel = page.locator('#collection-history');
  await expect(panel).toContainText('$40.00 | 1 items');
  await panel.getByRole('button', { name: 'View bucket details' }).click();
  await expect(panel.getByRole('img', { name: 'Final bucket photo' })).toHaveAttribute('src', '/fixture-evidence.jpg');
  await expect(panel.getByRole('img', { name: 'Collection asset photo' })).toHaveAttribute('src', '/fixture-evidence.jpg');
  expect(await page.evaluate(() => window.__historyCalls)).toEqual([
    ['resident_collection_history', undefined],
    ['resident_collection_release_projection', { p_collection_id: 'history-bucket' }],
    ['collection-evidence', 'resident-user/bucket/staging/final.jpg', 300],
    ['collection-evidence', 'resident-user/bucket/item/evidence.jpg', 300],
  ]);
  await page.evaluate(() => window.__emitAuthState('SIGNED_OUT', null));
  await expect(panel).toBeHidden();
  await expect(panel.locator('article')).toHaveCount(0);
});

test('Resident context exposes Driver privilege only to a verified Driver', async ({ page }) => {
  await page.goto('/scanner.html');
  await page.locator('#menu-toggle-btn').click();
  await expect(page.getByRole('link', { name: 'DRIVER PRIVILEGE' })).toBeHidden();

  await page.unrouteAll();
  await mockSupabase(page, { driverVerified: true });
  await page.goto('/scanner.html');
  await page.locator('#menu-toggle-btn').click();
  await expect(page.getByRole('link', { name: 'DRIVER PRIVILEGE' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'SCANNER', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('link', { name: 'RESIDENT DASHBOARD' })).toHaveAttribute('href', '/resident.html');
});

test('Resident home leads to private collections without starting the camera', async ({ page }) => {
  await page.goto('/resident.html');
  await expect(page.getByRole('heading', { name: /Welcome/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Open Resident scanner/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Go Driver/ })).toBeHidden();
  await page.getByRole('link', { name: /My collections/ }).click();
  await expect(page).toHaveURL(/scanner\.html#collections$/);
  await expect(page.getByRole('heading', { name: 'LOCKED COLLECTION' })).toBeVisible();
  expect(await page.evaluate(() => window.__cameraRequests)).toBe(0);
});

test('a camera capture queues automatic review while the Resident can keep scanning', async ({ page }) => {
  const activity = [];
  await page.route('**/api/resident?resource=activity*', (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({ id: activity[0].id, kind: 'secondary', revision: 'exception-revision' });
      activity[0].unread = false;
      return route.fulfill({ json: { seen: true } });
    }
    return route.fulfill({ json: { enabled: true, activity } });
  });
  await page.route('**/api/scan', (route) => {
    const { captureId } = route.request().postDataJSON();
    activity.push({ id: captureId, capture_id: captureId, collection_id: 'collection-1', kind: 'secondary',
      status: 'queued', changed: '2026-11-27T12:00:00Z', unread: true });
    return route.fulfill({ json: { captureId, reviewId: captureId, summary: 'Unclear label', items_seen: [],
      resident_offer: null, analysis_token: null, handling_token: 'held', can_add_unvalued: false } });
  });
  await page.goto('/scanner.html');
  await enableCamera(page);
  await capturePhoto(page);
  await expect(page.locator('#handling-review-status')).toContainText('Review queued');
  await expect(page.getByRole('button', { name: 'Request a handling review' })).toBeHidden();
  await page.locator('#retake-btn').click();
  await expect(page.locator('#capture-btn')).toBeEnabled();
  await expect(page.locator('#collection-activity-unread')).toHaveText('1 unread update');
  await page.goto('/resident.html');
  await expect(page.getByText('1 unread update')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Asset review · Review queued · New')).toBeVisible();
  await expect(page.getByText('Your photos are saved for review.')).toBeVisible();
  Object.assign(activity[0], { status: 'exception', revision: 'exception-revision', failure: { category: 'provider_billing' },
    provider: { requestId: 'req_private_fixture' } });
  await page.reload();
  await expect(page.getByText('Asset review · Manual review needed · New')).toBeVisible();
  await expect(page.getByText('Keep this item out of your pickup area while Watchtower reviews it.')).toBeVisible();
  await expect(page.getByText(/provider_billing|req_private_fixture/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Mark read' }).click();
  await expect(page.locator('#resident-activity-unread')).toBeEmpty();
  await expect(page.getByText('Asset review · Manual review needed', { exact: true })).toBeVisible();
});

test('the scanner refreshes approved valuation and staging eligibility without creating or locking a collection', async ({ page }) => {
  const collectionId = randomUUID();
  const historical = { id: 'historic', summary: 'Historical item', valuationStatus: 'historical_estimate' };
  let projection = { collectionId, status: 'open', version: 1, itemCount: 2, estimatedResidentDollars: null,
    meetsMinimumOffer: false, indicativeResidentEstimate: { lowUsd: 42, highUsd: 45, assetCount: 1 },
    stagingVerificationEnabled: true, stagingEligibility: 'awaiting_valuation',
    items: [historical, { id: 'saved', summary: 'Saved circuit board', valuationStatus: 'unavailable' }] };
  const reads = [];
  await page.route('**/api/resident?resource=collection*', (route) => {
    expect(route.request().method()).toBe('GET');
    reads.push(new URL(route.request().url()).searchParams.get('collectionId'));
    return route.fulfill({ json: projection });
  });
  await page.goto('/scanner.html');
  await expect(page.locator('#collection-counts')).toHaveText('2 total · 1 awaiting valuation · 0 approved · 1 historical');
  await expect(page.locator('#stage-btn')).toBeDisabled();
  projection = { ...projection, version: 2, estimatedResidentDollars: 42, meetsMinimumOffer: true,
    indicativeResidentEstimate: null, items: [historical, { id: 'saved', summary: 'Saved circuit board', valuationStatus: 'approved' }] };
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('#collection-counts')).toHaveText('2 total · 0 awaiting valuation · 1 approved · 1 historical');
  await expect(page.locator('#collection-offer')).toContainText('$42.00');
  await expect(page.locator('#stage-btn')).toBeDisabled();
  await expect(page.locator('#status')).not.toContainText('You can stage');
  projection = { ...projection, version: 3, stagingEligibility: 'eligible',
    items: projection.items.map((item) => ({ ...item, valuationStatus: 'approved' })) };
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('#status')).toContainText('You can stage');
  await expect(page.locator('#stage-btn')).toBeEnabled();
  await expect(page.locator('#collection-status')).toContainText('OPEN');
  expect(reads).toEqual([null, collectionId, collectionId]);
});

test('an unsupported identification gives specific evidence guidance without offering inventory or payment', async ({ page }) => {
  await page.route('**/api/scan', (route) => {
    const { captureId } = route.request().postDataJSON();
    return route.fulfill({ json: { captureId, summary: 'Household item', items_seen: [], resident_offer: null,
      can_add: false, can_add_unvalued: false, analysis_token: null,
      identification: { evidenceRequired: ['model_number', 'connection_ports'] },
      acquisition: { status: 'outside_scope', inventoryAllowed: false, message: 'This item is outside the supported Resident acquisition categories.' },
    } });
  });
  await page.goto('/scanner.html');
  await enableCamera(page);
  await capturePhoto(page);
  await expect(page.locator('#estimate')).toHaveText('$1.00');
  await expect(page.locator('#asset-evidence')).toContainText('Take a close-up of the model number on the item.');
  await expect(page.locator('#asset-evidence')).toContainText('Photograph the side with the connection ports.');
  await expect(page.locator('#acquisition-status')).toContainText('outside the supported Resident acquisition');
  await expect(page.locator('#save-item-btn')).toBeHidden();
});

test('the dashboard requests a camera view bound to the original review', async ({ page }) => {
  const captureId = randomUUID();
  const collectionId = randomUUID();
  const activity = [{ id: captureId, capture_id: captureId, collection_id: collectionId, kind: 'secondary',
    status: 'needs_photo', instruction: 'manufacturer_label', changed: '2026-11-27T12:00:00Z', unread: false }];
  await page.route('**/api/resident?resource=activity*', (route) => route.fulfill({ json: { enabled: true, activity } }));
  await page.route('**/api/scan?resource=capture', (route) => {
    const input = route.request().postDataJSON();
    expect(input).toMatchObject({ collectionId, captureId, action: 'begin_review_capture' });
    return route.fulfill({ json: { captureId, token: 'proof-for-reviewed-asset' } });
  });
  let attached;
  await page.route('**/api/scan', (route) => {
    attached = route.request().postDataJSON();
    activity[0].status = 'queued';
    return route.fulfill({ json: { captureId, status: 'queued' } });
  });
  await page.goto('/resident.html');
  await expect(page.getByText('Photograph the manufacturer label so its text is readable.')).toBeVisible();
  await page.getByRole('link', { name: 'Take requested photo' }).click();
  await expect(page.locator('#status')).toContainText('Photograph the manufacturer label');
  await enableCamera(page);
  await capturePhoto(page);
  await expect(page.locator('#status')).toContainText('Photo received');
  expect(attached).toMatchObject({ action: 'attach_review_capture', collectionId, captureId, captureProof: 'proof-for-reviewed-asset' });
  expect(attached.imageBase64).toBeTruthy();
  await expect(page.locator('#capture-btn')).toBeEnabled();
});

test('inconclusive staging retains the first angle and can resubmit two photographs', async ({ page }) => {
  const submitted = [];
  const collection = { collectionId: randomUUID(), status: 'open', version: 2, itemCount: 1, items: [],
    estimatedResidentDollars: 45, meetsMinimumOffer: true, stagingVerificationEnabled: true, stagingEligibility: 'awaiting_valuation' };
  await page.route('**/api/scan?resource=capture', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ action: 'begin_stage_capture', expectedVersion: 2 });
    return route.fulfill({ json: { captureId: randomUUID(), token: randomUUID() } });
  });
  await page.route('**/api/resident?resource=collection', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: collection });
    submitted.push(route.request().postDataJSON());
    const matched = submitted.length === 2;
    return route.fulfill({ json: { ...collection, status: matched ? 'STAGED_LOCKED' : 'open',
      stageVerification: { visuallyMatched: matched, needsMoreEvidence: !matched, itemCount: 1, matchedCount: Number(matched) } } });
  });
  await page.goto('/scanner.html');
  await page.locator('#menu-toggle-btn').click();
  await expect(page.locator('#stage-btn')).toBeDisabled();
  await expect(page.locator('#collection-staging')).toContainText('Waiting for approved valuation');
  collection.stagingEligibility = 'eligible';
  await page.reload();
  await enableCamera(page);
  await page.locator('#menu-toggle-btn').click();
  await page.locator('#stage-btn').click();
  await capturePhoto(page);
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#menu-toggle-btn').click();
  await page.locator('#stage-btn').click();
  await expect(page.locator('#status')).toContainText('0 of 1 items matched');
  await page.locator('#add-staging-photo-btn').click();
  await capturePhoto(page);
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#menu-toggle-btn').click();
  await page.locator('#stage-btn').click();
  await expect(page.locator('#status')).toContainText('Staging evidence matched');
  expect(submitted[1].idempotencyKey).not.toBe(submitted[0].idempotencyKey);
  expect(submitted[1].stageEvidence[0]).toEqual(submitted[0].stageEvidence[0]);
  expect(submitted[1].stageEvidence).toHaveLength(2);
  expect(submitted[1].stageEvidence[1].id).not.toBe(submitted[1].stageEvidence[0].id);
});

test('captures, authenticates, and shows only the Resident offer from API analysis', async ({ page }) => {
  let requestBody;
  let authorization;
  let savedItem;
  await page.route('**/api/resident?resource=collection', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    savedItem = route.request().postDataJSON();
    await route.fulfill({ json: {
      collectionId: 'collection-1', status: 'open', version: 1, itemCount: 1,
      estimatedResidentDollars: 12,
      items: [{ id: 'item-1', summary: 'Copper and cans' }],
    } });
  });
  await page.route('**/api/scan', async (route) => {
    requestBody = route.request().postDataJSON();
    authorization = route.request().headers().authorization;
    await route.fulfill({
      json: {
        captureId: requestBody.captureId,
        summary: '<img src=x onerror=alert(1)> copper wire and cans',
        items_seen: ['Copper', 'Aluminum'],
        resident_offer: 12,
        coaching_tip: 'Separate the wire.',
        safety_warning: 'Wear gloves.',
        estimate_notice: 'Estimated amount; final value is confirmed after inspection and weighing.',
        analysis_token: 'opaque-token'
      }
    });
  });

  await page.goto('/scanner.html');
  await enableCamera(page);
  await capturePhoto(page);

  await expect(page.locator('#result')).toBeVisible();
  await expect(page.locator('#summary')).toHaveText('<img src=x onerror=alert(1)> copper wire and cans');
  await expect(page.locator('#estimate')).toHaveText('$12.00');
  await expect(page.locator('#collection-panel')).toBeHidden();
  await expect(page.locator('#items')).toContainText('Copper');
  await expect(page.locator('#tip')).toHaveText('Separate the wire.');
  await expect(page.locator('#safety-text')).toHaveText('Wear gloves.');
  await expect(page.locator('#status')).toContainText('Accept it to add this asset');
  await expect(page.locator('#save-item-btn')).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('#save-item-btn').click();
  await expect(page.locator('#collection-offer')).toContainText('$12.00');
  await expect(page.locator('#collection-items')).toContainText('Copper and cans');
  await expect(page.locator('#collection-items')).not.toContainText('$12.00');
  await expect(page.locator('#result')).toBeHidden();
  await expect(page.locator('#capture-btn')).toBeEnabled();
  expect(authorization).toBe('Bearer resident-token');
  expect(requestBody.mediaType).toBe('image/jpeg');
  expect(requestBody.imageBase64).toBeTruthy();
  expect(requestBody.captureId).toMatch(/^[0-9a-f-]{36}$/i);
  expect(savedItem.action).toBe('add_item');
  expect(savedItem.acceptOffer).toBe(true);
  expect(savedItem.analysisToken).toBe('opaque-token');
  expect(savedItem.imageBase64).toBeTruthy();
  expect(await page.locator('#summary img').count()).toBe(0);
});

test('camera-only capture is converted to JPEG before analysis', async ({ page }) => {
  let requestBody;
  await page.route('**/api/scan', async (route) => {
    requestBody = route.request().postDataJSON();
    await route.fulfill({
      json: {
        captureId: requestBody.captureId,
        summary: 'Cardboard identified.',
        items_seen: ['Cardboard'],
        resident_offer: 0.09,
        coaching_tip: '',
        safety_warning: '',
        estimate_notice: 'Estimated Resident offer only.',
        analysis_token: 'opaque-token'
      }
    });
  });
  await page.goto('/scanner.html');
  await enableCamera(page);
  await capturePhoto(page);
  await expect(page.locator('#summary')).toHaveText('Cardboard identified.');
  expect(requestBody.mediaType).toBe('image/jpeg');
});

test('repeated captures survive refresh and a lost lock response before starting a new bucket', async ({ page }) => {
  let items = [];
  let collection = {
    collectionId: 'bucket-1', status: 'DRAFT', version: 0, itemCount: 0,
    estimatedResidentDollars: 0, meetsMinimumOffer: false, items,
  };
  let firstLock;
  const calls = [];
  await page.route('**/api/resident?resource=collection', async (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: collection });
    }
    const body = route.request().postDataJSON();
    calls.push(body.action);
    if (body.action === 'add_item') {
      items = [...items, { id: `item-${items.length + 1}`, summary: 'Material photo', estimatedResidentDollars: 20 }];
      collection = {
        ...collection, status: 'READY_TO_STAGE', version: collection.version + 1, itemCount: items.length,
        estimatedResidentDollars: items.length * 20, meetsMinimumOffer: items.length >= 2, items,
      };
      return route.fulfill({ json: collection });
    }
    if (body.action === 'stage') {
      if (!firstLock) {
        firstLock = body;
        expect(body.finalStagingCaptureId).toBeTruthy();
        expect(body.imageBase64).toBeTruthy();
        collection = { ...collection, status: 'STAGED_LOCKED', version: collection.version + 1, fundingReady: false, routing: { action: 'OPERATOR_REVIEW' } };
        return route.abort('failed');
      }
      expect(body).toEqual(firstLock);
      return route.fulfill({ json: collection });
    }
    if (body.action === 'new') {
      return route.fulfill({ json: { collectionId: 'bucket-2', status: 'DRAFT', version: 0, itemCount: 0,
        estimatedResidentDollars: 0, meetsMinimumOffer: false, items: [] } });
    }
    throw new Error(`Unexpected collection action: ${body.action}`);
  });
  await page.route('**/api/scan', (route) => route.fulfill({ json: {
    captureId: route.request().postDataJSON().captureId,
    summary: 'Recyclable materials', items_seen: ['Copper'],
    resident_offer: 20,
    coaching_tip: '', safety_warning: '', analysis_token: 'encrypted-analysis',
  } }));
  page.on('dialog', (dialog) => dialog.accept());

  await page.goto('/scanner.html');
  await enableCamera(page);
  for (let index = 0; index < 2; index += 1) {
    await capturePhoto(page);
    await page.locator('#save-item-btn').click();
    await expect(page.locator('#scan-menu')).toBeVisible();
    await expect(page.locator('#menu-backdrop')).toBeVisible();
    await expect(page.locator('#collection-offer')).toContainText(index === 0 ? '$20.00' : '$40.00');
  }
  await expect(page.locator('#collection-offer')).toContainText('$40.00');
  await expect(page.locator('#stage-btn')).toBeEnabled();
  await page.reload();
  await expect(page.locator('#collection-offer')).toContainText('$40.00');
  await page.locator('#menu-toggle-btn').click();
  await expect(page.locator('#collection-items')).toContainText('Material photo');
  await page.locator('#stage-btn').click();
  await enableCamera(page);
  await capturePhoto(page);
  await expect(page.locator('#analyze-btn')).toBeHidden();
  await page.locator('#menu-toggle-btn').click();
  await page.locator('#stage-btn').click();
  await expect(page.locator('#status')).toContainText('fetch');
  await page.locator('#stage-btn').click();
  await expect(page.locator('#collection-status')).toContainText('LOCKED');
  await expect(page.locator('#request-pickup-btn')).toBeHidden();
  await page.locator('#new-collection-btn').click();
  await expect(page.locator('#collection-title')).toContainText('YOUR PRIVATE COLLECTION');
  await expect(page.locator('#collection-offer')).toContainText('$0.00');
  await expect(page.locator('#status')).toContainText('New private bucket started');
  expect(calls).toEqual(['add_item', 'add_item', 'stage', 'stage', 'new']);
});

test('blocks analysis without a signed-in Resident session', async ({ page }) => {
  await page.unrouteAll();
  await mockSupabase(page, { signedIn: false });
  let scanCalled = false;
  await page.route('**/api/scan', (route) => {
    scanCalled = true;
    return route.fulfill({ json: {} });
  });
  await page.goto('/scanner.html');
  await expect(page.locator('#status')).toContainText('Sign in');
  await expect(page.locator('#scan-menu')).toBeVisible();
  await expect(page.locator('#scanner-sign-in a')).toBeVisible();
  await page.getByRole('link', { name: 'Sign in to scan' }).click({ trial: true, timeout: 3000 });
  await expect(page.locator('#start-camera-btn')).toBeDisabled();
  expect(scanCalled).toBe(false);
});

test('expired sessions and failed collection initialization keep capture fail-closed', async ({ page }) => {
  await page.unrouteAll();
  await mockSupabase(page, { signedIn: true, userValid: false });
  await page.goto('/scanner.html');
  await expect(page.locator('#status')).toContainText('session expired');
  await expect(page.locator('#scan-menu')).toBeVisible();
  await expect(page.locator('#scanner-sign-in a')).toBeVisible();
  await page.getByRole('link', { name: 'Sign in to scan' }).click({ trial: true, timeout: 3000 });
  await expect(page.locator('#start-camera-btn')).toBeDisabled();
  await expect(page.locator('#capture-btn')).toBeDisabled();

  await page.unrouteAll();
  await mockSupabase(page);
  await page.route('**/api/resident?resource=collection', (route) => route.fulfill({ json: null }));
  await page.goto('/scanner.html');
  await expect(page.locator('#status')).toContainText('collection response is invalid');
  await expect(page.locator('#start-camera-btn')).toBeDisabled();
  await expect(page.locator('#save-item-btn')).toBeHidden();
});

test('duplicate add clicks create one collection request', async ({ page }) => {
  let addRequests = 0;
  await page.route('**/api/scan', (route) => route.fulfill({ json: {
    captureId: route.request().postDataJSON().captureId,
    summary: 'Copper wire', items_seen: ['Copper'], resident_offer: 20,
    coaching_tip: '', safety_warning: '', analysis_token: 'opaque-token',
  } }));
  await page.route('**/api/resident?resource=collection', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    addRequests += 1;
    await new Promise((resolve) => setTimeout(resolve, 50));
    return route.fulfill({ json: {
      collectionId: 'collection-1', status: 'open', version: 1, itemCount: 1,
      estimatedResidentDollars: 20, meetsMinimumOffer: false,
      items: [{ id: 'item-1', summary: 'Copper wire' }],
    } });
  });
  await page.goto('/scanner.html');
  await enableCamera(page);
  await capturePhoto(page);
  await page.evaluate(() => { window.confirm = () => true; });
  await page.locator('#save-item-btn').evaluate((button) => { button.click(); button.click(); });
  await expect(page.locator('#status')).toContainText('Asset added');
  expect(addRequests).toBe(1);
});

test('shows a clearly marked discovery floor when the analysis service is unavailable', async ({ page }) => {
  await page.route('**/api/scan', (route) =>
    route.fulfill({ status: 502, json: { error: { code: 'analysis_failed', message: 'Provider unavailable.' } } }));
  await page.goto('/scanner.html');
  await enableCamera(page);
  await capturePhoto(page);
  await expect(page.locator('#status')).toHaveText('Provider unavailable.');
  await expect(page.locator('#estimate')).toHaveText('$1.00');
  await expect(page.locator('#estimate-notice')).toContainText('cannot count toward staging');
  await expect(page.locator('#result')).toBeVisible();
  await expect(page.locator('#save-item-btn')).toBeHidden();
  await expect(page.locator('#analyze-btn')).toBeEnabled();
});
