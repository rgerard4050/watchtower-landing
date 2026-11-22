(() => {
  const $ = (id) => document.getElementById(id);
  const video = $('webcam');
  const preview = $('preview');
  const startCamera = $('start-camera-btn');
  const capture = $('capture-btn');
  const fileInput = $('file-input');
  const analyze = $('analyze-btn');
  const saveItem = $('save-item-btn');
  const requestPickup = $('request-pickup-btn');
  const startNewCollection = $('new-collection-btn');
  const retake = $('retake-btn');
  const status = $('status');
  const result = $('result');
  const collectionPanel = $('collection-panel');
  const collectionToggle = $('collection-toggle');
  const residentNavLink = $('resident-nav-link');

  function setResidentNavigation(signedIn) {
    residentNavLink.href = signedIn ? '/resident.html' : '/#resident-login';
    residentNavLink.textContent = signedIn ? 'RESIDENT' : 'RESIDENT SIGN IN';
  }
  let showSavedBucket = false;

  function updateBucketVisibility() {
    collectionToggle.hidden = !collection;
    collectionToggle.textContent = showSavedBucket ? 'Hide saved bucket' : 'View saved bucket';
    collectionToggle.setAttribute('aria-expanded', String(showSavedBucket && !!collection));
    collectionPanel.hidden = !collection || !showSavedBucket;
  }

  collectionToggle.addEventListener('click', () => {
    showSavedBucket = !showSavedBucket;
    updateBucketVisibility();
  });
  let accessToken;
  let stream;
  let imageBase64;
  let captureId;
  let analysisToken;
  let analyzedOffer;
  let collection;
  let stageIdempotencyKey;
  let pickupIdempotencyKey;
  let busy = false;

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
    if (!response.ok) throw new Error(data.error?.message || 'Resident request failed.');
    return data;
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
    analyze.hidden = !accessToken || !collection || collection.status === 'staged';
    analyze.disabled = !accessToken;
    saveItem.hidden = true;
    requestPickup.hidden = collection?.status !== 'staged'
      || collection.pickupRequested === true || collection.meetsMinimumOffer !== true;
    requestPickup.disabled = false;
    retake.hidden = false;
    result.hidden = true;
    updateBucketVisibility();
    setStatus(!accessToken
      ? 'Photo captured on your device. Sign in to your Resident account before analysis or saving.'
      : collection?.status === 'staged'
      ? 'Pickup photo ready. Request pickup to publish this locked collection to Drivers.'
      : 'Photo ready. Analyze it to add materials to your Resident collection.');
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
    updateBucketVisibility();
    const locked = collection.status === 'staged';
    const meetsMinimum = collection.meetsMinimumOffer === true;
    $('collection-status').textContent = locked && !meetsMinimum
      ? 'LOCKED · this older bucket is below the current minimum; it cannot be edited or published'
      : locked
      ? 'LOCKED · private until you request pickup'
      : 'OPEN · photos and scans accumulate here; only you can see and edit this bucket';
    $('collection-offer').textContent = `Current bucket offer: $${Number(collection.estimatedResidentDollars || 0).toFixed(2)} · $25 minimum to lock${locked ? ' · final value follows inspection and weighing' : ''}`;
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
      ? 'Add materials until the $25 Resident minimum is met'
      : 'Lock this bucket';
    startNewCollection.hidden = !locked || meetsMinimum || collection.pickupRequested === true;
    requestPickup.hidden = !locked || !meetsMinimum || collection.pickupRequested === true || !imageBase64;
  }

  async function analyzePhoto() {
    if (busy || !accessToken || !imageBase64 || !captureId || collection?.status === 'staged') return;
    busy = true;
    analyze.disabled = true;
    startCamera.disabled = true;
    capture.disabled = true;
    fileInput.disabled = true;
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
      const eligible = body.resident_offer > 0 && body.items_seen.some((item) => typeof item === 'string' && item.trim());
      saveItem.hidden = !eligible;
      saveItem.disabled = !eligible;
      if (!eligible) {
        analysisToken = null;
        analyzedOffer = null;
        $('estimate').textContent = 'No eligible material offer';
        $('estimate-notice').textContent = 'No payable recyclable material was identified in this photo. Nothing has been added to your bucket.';
        setStatus('No eligible recyclable materials identified. Choose another photo or retake.', true);
      } else {
        setStatus(`Offer: ${body.resident_offer.toFixed(2)}. Accept it to add this new material to your bucket.`);
      }
    } catch (error) {
      setStatus(error.message || 'Analysis failed. Try again.', true);
      analyze.disabled = false;
    } finally {
      busy = false;
      startCamera.disabled = false;
      capture.disabled = !video.videoWidth || !video.videoHeight;
      fileInput.disabled = false;
      retake.disabled = false;
    }
  }

  async function saveAnalyzedItem() {
    if (busy || !collection || collection.status !== 'open' || !analysisToken || !imageBase64) return;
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
      if (collection.status === 'staged') {
        const pickup = await api(`resident-pickup?collectionId=${encodeURIComponent(collection.collectionId)}`, null, 'GET');
        collection.pickupRequested = pickup.pickupRequested === true;
      }
      showSavedBucket = true;
      renderCollection();
      analyze.hidden = true;
      saveItem.hidden = true;
      result.hidden = true;
      setStatus(`Accepted and added. Your bucket offer is $${Number(collection.estimatedResidentDollars || 0).toFixed(2)}. Keep scanning new additions until the $25 minimum is reached.`);
    } catch (error) {
      setStatus(error.message || 'The analyzed item could not be saved.', true);
      saveItem.disabled = false;
    } finally {
      busy = false;
    }
  }

  async function lockCollection() {
    if (busy || !collection || collection.status !== 'open') return;
    if (!window.confirm('Lock this bucket? The record becomes fixed. You must still request pickup before a Driver can see it.')) return;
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
        confirmStage: true,
      });
      renderCollection();
      imageBase64 = null;
      captureId = null;
      analysisToken = null;
      preview.removeAttribute('src');
      preview.style.display = 'none';
      video.style.display = 'block';
      fileInput.value = '';
      analyze.hidden = true;
      saveItem.hidden = true;
      requestPickup.hidden = true;
      retake.hidden = true;
      capture.disabled = !accessToken || !video.videoWidth || !video.videoHeight;
      setStatus('Bucket locked and still private. Capture the staged material to request pickup; a new bucket opens when it goes live.');
    } catch (error) {
      setStatus(error.message || 'The collection could not be locked.', true);
      button.disabled = false;
    } finally {
      busy = false;
    }
  }

  async function beginNewCollection() {
    if (busy || collection?.status !== 'staged' || collection.meetsMinimumOffer === true) return;
    if (!window.confirm('Start a new bucket? The earlier locked bucket will remain unchanged and unpublished.')) return;
    busy = true;
    startNewCollection.disabled = true;
    try {
      collection = await api('resident?resource=collection', { action: 'new', confirmNew: true });
      stageIdempotencyKey = null;
      renderCollection();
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
    if (busy || !collection || collection.status !== 'staged' || !imageBase64 || !captureId) return;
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
      imageBase64 = null;
      captureId = null;
      analysisToken = null;
      preview.removeAttribute('src');
      preview.style.display = 'none';
      video.style.display = 'block';
      fileInput.value = '';
      requestPickup.hidden = true;
      analyze.hidden = true;
      saveItem.hidden = true;
      retake.hidden = true;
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
      setStatus('Camera access is not available. Choose a photo instead.', true);
      return;
    }
    startCamera.disabled = true;
    setStatus('Requesting camera permission...');
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      video.srcObject = stream;
      preview.removeAttribute('src');
      preview.style.display = 'none';
      video.style.display = 'block';
      imageBase64 = null;
      captureId = null;
      analysisToken = null;
      fileInput.value = '';
      analyze.hidden = true;
      saveItem.hidden = true;
      requestPickup.hidden = true;
      retake.hidden = true;
      result.hidden = true;
      updateBucketVisibility();
      await video.play();
      capture.disabled = video.videoWidth <= 0 || video.videoHeight <= 0;
      setStatus(capture.disabled ? 'Waiting for camera preview...' : 'Camera ready.');
    } catch (error) {
      startCamera.disabled = false;
      setStatus(`Camera unavailable: ${error.message || 'permission was not granted.'} Choose a photo instead.`, true);
    }
  });

  video.addEventListener('loadedmetadata', () => {
    capture.disabled = video.videoWidth <= 0 || video.videoHeight <= 0;
    if (!capture.disabled) setStatus('Camera ready.');
  });

  capture.addEventListener('click', () => {
    if (!video.videoWidth || !video.videoHeight || busy) {
      setStatus('Wait until the camera preview is ready before capturing.', true);
      return;
    }
    try {
      setImage(window.WatchtowerScannerCamera.toJpeg(video));
    } catch (error) {
      setStatus(error.message, true);
    }
  });

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatus('Choose an image file.', true);
      return;
    }
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
      setImage(window.WatchtowerScannerCamera.toJpeg(bitmap));
    } catch (error) {
      setStatus(error.message || 'This image could not be opened.', true);
    } finally {
      bitmap?.close();
    }
  });

  analyze.addEventListener('click', analyzePhoto);
  saveItem.addEventListener('click', saveAnalyzedItem);
  $('stage-btn').addEventListener('click', lockCollection);
  startNewCollection.addEventListener('click', beginNewCollection);
  requestPickup.addEventListener('click', publishPickup);

  retake.addEventListener('click', () => {
    imageBase64 = null;
    captureId = null;
    analysisToken = null;
    fileInput.value = '';
    preview.removeAttribute('src');
    preview.style.display = 'none';
    video.style.display = 'block';
    analyze.hidden = true;
    analyze.disabled = false;
    saveItem.hidden = true;
    requestPickup.hidden = true;
    requestPickup.disabled = false;
    retake.hidden = true;
    capture.disabled = !video.videoWidth || !video.videoHeight;
    result.hidden = true;
    updateBucketVisibility();
    setStatus(video.srcObject ? 'Camera ready.' : 'Choose a photo or enable the camera.');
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
        setStatus('You can take a photo now. Sign in to your Resident account to analyze materials and save a bucket.');
        return;
      }
      accessToken = session.access_token;
      setResidentNavigation(true);
      $('resident-auth-action').hidden = true;
      const { data: driver, error: driverError } = await client.from('drivers')
        .select('verification_status').eq('user_id', session.user.id).maybeSingle();
      if (driverError) throw driverError;
      $('driver-mode-link').hidden = driver?.verification_status !== 'verified';
      collection = await api('resident?resource=collection', null, 'GET');
      renderCollection();
      startCamera.disabled = false;
      capture.disabled = true;
      fileInput.disabled = false;
      setStatus('Ready. Scan materials into your private Resident collection.');
      client.auth.onAuthStateChange((_event, updatedSession) => {
        accessToken = updatedSession?.access_token || null;
        setResidentNavigation(!!accessToken);
        $('resident-auth-action').hidden = !!accessToken;
        startCamera.disabled = false;
        capture.disabled = !video.videoWidth || !video.videoHeight;
        fileInput.disabled = false;
        if (!accessToken) {
          analyze.hidden = true;
          saveItem.hidden = true;
          requestPickup.hidden = true;
          collection = null;
          showSavedBucket = false;
          updateBucketVisibility();
          setStatus('Your session ended. You can still take a photo, but must sign in before analysis or saving.', true);
        }
      });
    } catch (error) {
      setStatus(`You can still take a photo. Resident login/analysis is unavailable: ${error.message || 'configuration unavailable.'}`, true);
      console.error('Resident scanner initialization failed.', error);
    }
  })();
})();
