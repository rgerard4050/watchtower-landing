(() => {
  const $ = (id) => document.getElementById(id);
  const video = $('webcam');
  const preview = $('preview');
  const startCamera = $('start-camera-btn');
  const capture = $('capture-btn');
  const analyze = $('analyze-btn');
  const saveItem = $('save-item-btn');
  const requestPickup = $('request-pickup-btn');
  const startNewCollection = $('new-collection-btn');
  const retake = $('retake-btn');
  const status = $('status');
  const result = $('result');
  const collectionPanel = $('collection-panel');
  let accessToken;
  let stream;
  let imageBase64;
  let captureId;
  let analysisToken;
  let analyzedOffer;
  let collection;
  let stageIdempotencyKey;
  let takingStagingPhoto = false;
  let pickupIdempotencyKey;
  let busy = false;

  function hasEditableCollection() {
    return Boolean(collection?.collectionId) && ['open', 'DRAFT', 'READY_TO_STAGE'].includes(collection.status);
  }

  function isLocked() {
    return ['staged', 'STAGED_LOCKED'].includes(collection?.status);
  }

  function canRequestPickup() {
    return isLocked() && collection.meetsMinimumOffer === true && collection.fundingReady === true
      && collection.routing?.action === 'REQUEST_PICKUP' && collection.pickupRequested !== true;
  }

  function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle('error', isError);
  }

  async function api(resource, body, method = 'POST') {
    const response = await fetch(`/api/${resource}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error?.message || 'Resident request failed.');
      error.status = response.status;
      error.code = data.error?.code;
      if (response.status === 401) disableScanner('Your session expired. Sign in again before scanning.');
      throw error;
    }
    return data;
  }

  function clearPendingCapture() {
    imageBase64 = null;
    captureId = null;
    analysisToken = null;
    analyzedOffer = null;
    preview.removeAttribute('src');
    preview.style.display = 'none';
    video.style.display = 'block';
    analyze.hidden = true;
    analyze.disabled = false;
    saveItem.hidden = true;
    saveItem.disabled = false;
    requestPickup.hidden = true;
    requestPickup.disabled = false;
    retake.hidden = true;
    result.hidden = true;
    collectionPanel.hidden = !collection;
  }

  function disableScanner(message) {
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    accessToken = null;
    collection = null;
    clearPendingCapture();
    startCamera.disabled = true;
    capture.disabled = true;
    setStatus(message, true);
  }

  function setImage(base64) {
    imageBase64 = base64;
    captureId = crypto.randomUUID();
    analysisToken = null;
    analyzedOffer = null;
    stageIdempotencyKey = null;
    pickupIdempotencyKey = crypto.randomUUID();
    preview.src = `data:image/jpeg;base64,${base64}`;
    preview.style.display = 'block';
    video.style.display = 'none';
    capture.disabled = true;
    analyze.hidden = isLocked() || takingStagingPhoto;
    analyze.disabled = false;
    saveItem.hidden = true;
    requestPickup.hidden = !canRequestPickup();
    requestPickup.disabled = false;
    retake.hidden = false;
    result.hidden = true;
    collectionPanel.hidden = false;
    if (takingStagingPhoto) {
      setStatus('Final staging photo ready. Confirm the lock to send the bucket for review.');
    } else if (isLocked()) {
      setStatus(canRequestPickup() ? 'Pickup photo ready.' : 'This locked bucket is awaiting Operator review and funding.');
    } else {
      setStatus('Photo ready. Analyze it to add materials to your Resident collection.');
    }
  }

  function renderAnalysis(data) {
    $('summary').textContent = data.summary;
    $('estimate').textContent = `$${data.resident_offer.toFixed(2)}`;
    $('estimate-notice').textContent = data.estimate_notice || 'Estimated amount; final value is confirmed after inspection and weighing.';
    const items = $('items');
    items.replaceChildren();
    for (const label of data.items_seen) {
      const item = document.createElement('span');
      item.textContent = label;
      items.append(item);
    }
    $('tip').textContent = data.coaching_tip;
    $('tip-card').hidden = !data.coaching_tip;
    $('safety-text').textContent = data.safety_warning;
    $('safety').hidden = !data.safety_warning;
    collectionPanel.hidden = true;
    result.hidden = false;
  }

  function renderCollection() {
    if (!collection) return;
    collectionPanel.hidden = false;
    const locked = isLocked();
    const meetsMinimum = collection.meetsMinimumOffer === true;
    $('collection-status').textContent = locked && !meetsMinimum
      ? 'LOCKED · historical bucket preserved'
      : locked
      ? 'LOCKED · awaiting Operator review and verified funding'
      : 'OPEN · photos and scans accumulate here; only you can see and edit this bucket';
    $('collection-offer').textContent = `Current bucket offer: $${Number(collection.estimatedResidentDollars || 0).toFixed(2)} · $40 minimum to lock${locked ? ' · final value follows inspection and weighing' : ''}`;
    const items = $('collection-items');
    items.replaceChildren();
    for (const entry of collection.items || []) {
      const row = document.createElement('p');
      row.textContent = entry.summary;
      items.append(row);
    }
    const stage = $('stage-btn');
    stage.hidden = locked || collection.itemCount === 0;
    stage.disabled = collection.meetsMinimumOffer !== true;
    stage.textContent = stage.disabled
      ? 'Add materials until the $40 Resident minimum is met'
      : takingStagingPhoto && imageBase64 ? 'Confirm lock' : 'Lock this bucket';
    startNewCollection.hidden = !locked;
    startNewCollection.disabled = false;
    requestPickup.hidden = !canRequestPickup() || !imageBase64;
  }

  async function analyzePhoto() {
    if (busy || !accessToken || !imageBase64 || !captureId || isLocked() || takingStagingPhoto) return;
    if (!hasEditableCollection()) {
      setStatus('Your Resident collection is unavailable. Refresh after signing in again.', true);
      return;
    }
    busy = true;
    analyze.disabled = true;
    startCamera.disabled = true;
    capture.disabled = true;
    retake.disabled = true;
    setStatus('Analyzing photo...');
    try {
      const body = await api('scan', { captureId, imageBase64, mediaType: 'image/jpeg' });
      if (typeof body.summary !== 'string'
        || !Array.isArray(body.items_seen)
        || !Number.isFinite(body.resident_offer)
        || body.resident_offer < 0
        || typeof body.analysis_token !== 'string') {
        throw new Error('The scanner returned an incomplete result. Try again.');
      }
      analysisToken = body.analysis_token;
      analyzedOffer = body.resident_offer;
      renderAnalysis(body);
      saveItem.hidden = false;
      saveItem.disabled = false;
      setStatus(`Offer: $${body.resident_offer.toFixed(2)}. Accept it to add this new material to your bucket.`);
    } catch (error) {
      setStatus(error.message || 'Analysis failed. Try again.', true);
      analyze.disabled = false;
    } finally {
      busy = false;
      startCamera.disabled = !accessToken;
      capture.disabled = !accessToken || !video.videoWidth || !video.videoHeight;
      retake.disabled = false;
    }
  }

  async function saveAnalyzedItem() {
    if (busy || !analysisToken || !imageBase64) return;
    if (!hasEditableCollection()) {
      setStatus('Your Resident collection is unavailable. Refresh after signing in again.', true);
      return;
    }
    if (!window.confirm(`Accept the $${analyzedOffer.toFixed(2)} offer for this scan? Confirm that you have added this new material to your physical bucket. It will then be recorded in your digital bucket.`)) return;
    busy = true;
    saveItem.disabled = true;
    try {
      collection = await api('resident?resource=collection', {
        action: 'add_item',
        collectionId: collection.collectionId,
        expectedVersion: collection.version,
        clientItemId: captureId,
        acceptOffer: true,
        analysisToken,
        imageBase64,
      });
      renderCollection();
      clearPendingCapture();
      capture.disabled = !accessToken || !video.videoWidth || !video.videoHeight;
      setStatus(`Accepted and added. Your bucket offer is $${Number(collection.estimatedResidentDollars || 0).toFixed(2)}. Keep scanning new additions until the $40 minimum is reached.`);
    } catch (error) {
      setStatus(error.message || 'The analyzed item could not be saved.', true);
      saveItem.disabled = false;
    } finally {
      busy = false;
    }
  }

  async function lockCollection() {
    if (busy || !hasEditableCollection() || collection.meetsMinimumOffer !== true) return;
    if (!takingStagingPhoto || !imageBase64) {
      takingStagingPhoto = true;
      clearPendingCapture();
      capture.disabled = !accessToken || !stream || !video.videoWidth || !video.videoHeight;
      setStatus('Enable the camera if needed, then capture a fresh photo of the entire staged bucket.');
      return;
    }
    if (!window.confirm('Lock this bucket for Operator review? The record becomes fixed and stays private.')) return;
    busy = true;
    const button = $('stage-btn');
    button.disabled = true;
    stageIdempotencyKey ||= crypto.randomUUID();
    try {
      collection = await api('resident?resource=collection', {
        action: 'stage',
        collectionId: collection.collectionId,
        expectedVersion: collection.version,
        idempotencyKey: stageIdempotencyKey,
        finalStagingCaptureId: captureId,
        imageBase64,
        confirmStage: true,
      });
      takingStagingPhoto = false;
      clearPendingCapture();
      renderCollection();
      capture.disabled = !accessToken || !video.videoWidth || !video.videoHeight;
      setStatus('Bucket locked and private. Operator review and verified funding are required before publication.');
    } catch (error) {
      setStatus(error.message || 'The collection could not be locked.', true);
      button.disabled = false;
    } finally {
      busy = false;
    }
  }

  async function beginNewCollection() {
    if (busy || !isLocked()) return;
    if (!window.confirm('Start a new bucket? The earlier locked bucket will remain unchanged and unpublished.')) return;
    busy = true;
    startNewCollection.disabled = true;
    try {
      collection = await api('resident?resource=collection', { action: 'new', confirmNew: true });
      stageIdempotencyKey = null;
      takingStagingPhoto = false;
      clearPendingCapture();
      renderCollection();
      capture.disabled = !accessToken || !stream || !video.videoWidth || !video.videoHeight;
      setStatus('New private bucket started. The previous locked bucket was not changed or published.');
    } catch (error) {
      setStatus(error.message || 'A new collection could not be started.', true);
      startNewCollection.disabled = false;
    } finally {
      busy = false;
    }
  }

  function getFreshPosition() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('Location is unavailable in this browser.'));
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      });
    });
  }

  async function publishPickup() {
    if (busy || !canRequestPickup() || !imageBase64 || !captureId) return;
    if (!window.confirm('Request pickup now? This publishes the locked collection and its location to verified Drivers.')) return;
    busy = true;
    requestPickup.disabled = true;
    let pickupPublished = false;
    try {
      setStatus('Getting your fresh pickup location...');
      const position = await getFreshPosition();
      const data = await api('resident-pickup', {
        collectionId: collection.collectionId,
        pickupCaptureId: captureId,
        idempotencyKey: pickupIdempotencyKey || crypto.randomUUID(),
        imageBase64,
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        locationAccuracyM: position.coords.accuracy,
        confirmPickup: true,
      });
      pickupPublished = true;
      setStatus(`Bucket is live for verified Drivers (${data.pickupStatus || 'open'}). Opening your next bucket...`);
      collection = await api('resident?resource=collection', null, 'GET');
      renderCollection();
      clearPendingCapture();
      setStatus('Your bounty is live for verified Drivers. A fresh private bucket is ready for your next scans.');
    } catch (error) {
      setStatus(pickupPublished
        ? `Bounty is live, but the next bucket could not be loaded: ${error.message || 'refresh the page to continue.'}`
        : error.message || 'Pickup request failed. The bucket remains locked and private.', true);
      requestPickup.disabled = false;
    } finally {
      busy = false;
    }
  }

  startCamera.addEventListener('click', async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('Camera access is not available in this browser.', true);
      return;
    }
    startCamera.disabled = true;
    setStatus('Requesting camera permission...');
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      video.srcObject = stream;
      await video.play();
      capture.disabled = video.videoWidth <= 0 || video.videoHeight <= 0;
      setStatus(capture.disabled ? 'Waiting for camera preview...' : 'Camera ready.');
    } catch (error) {
      startCamera.disabled = false;
      setStatus(`Camera unavailable: ${error.message || 'permission was not granted.'}`, true);
    }
  });

  video.addEventListener('loadedmetadata', () => {
    capture.disabled = !accessToken || video.videoWidth <= 0 || video.videoHeight <= 0;
    if (!capture.disabled) setStatus('Camera ready.');
  });

  capture.addEventListener('click', () => {
    if (!accessToken || !collection || !stream || !video.videoWidth || !video.videoHeight || busy) {
      setStatus('Wait until the camera preview is ready before capturing.', true);
      return;
    }
    try {
      setImage(window.WatchtowerScannerCamera.toJpeg(video));
      renderCollection();
    } catch (error) {
      setStatus(error.message, true);
    }
  });

  analyze.addEventListener('click', analyzePhoto);
  saveItem.addEventListener('click', saveAnalyzedItem);
  $('stage-btn').addEventListener('click', lockCollection);
  startNewCollection.addEventListener('click', beginNewCollection);
  requestPickup.addEventListener('click', publishPickup);

  retake.addEventListener('click', () => {
    clearPendingCapture();
    capture.disabled = !accessToken || !video.videoWidth || !video.videoHeight;
    setStatus(video.srcObject ? 'Camera ready.' : 'Enable the camera to capture material.');
  });

  window.addEventListener('pagehide', () => {
    stream?.getTracks().forEach((track) => track.stop());
  });

  (async () => {
    try {
      const client = await window.WatchtowerSupabase.getClient();
      const { data: { session }, error } = await client.auth.getSession();
      if (error) throw error;
      if (!session) {
        disableScanner('Sign in to your Resident account before scanning.');
        return;
      }
      const { data: { user }, error: userError } = await client.auth.getUser();
      if (userError || !user) {
        disableScanner('Your session expired. Sign in again before scanning.');
        return;
      }
      accessToken = session.access_token;
      collection = await api('resident?resource=collection', null, 'GET');
      if (!collection?.collectionId || !Number.isInteger(collection.version) || !Array.isArray(collection.items)) {
        throw new Error('Resident collection response is invalid.');
      }
      renderCollection();
      startCamera.disabled = false;
      capture.disabled = true;
      setStatus('Ready. Scan materials into your private Resident collection.');
      const { data: driver, error: driverError } = await client.from('drivers')
        .select('verification_status').eq('user_id', user.id).maybeSingle();
      if (!driverError) $('driver-mode-link').hidden = driver?.verification_status !== 'verified';
      client.auth.onAuthStateChange((_event, updatedSession) => {
        accessToken = updatedSession?.access_token || null;
        startCamera.disabled = !accessToken;
        capture.disabled = !accessToken || !video.videoWidth || !video.videoHeight;
        if (!accessToken) disableScanner('Your session ended. Sign in again to scan.');
      });
    } catch (error) {
      disableScanner(`Resident scanner could not initialize: ${error.message || 'configuration unavailable.'}`);
      console.error('Resident scanner initialization failed.', error);
    }
  })();
})();
