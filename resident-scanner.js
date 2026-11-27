(() => {
  const $ = (id) => document.getElementById(id);
  const video = $('webcam');
  const preview = $('preview');
  const startCamera = $('start-camera-btn');
  const capture = $('capture-btn');
  const upload = $('upload-btn');
  const uploadPhoto = $('upload-photo');
  const addPhoto = $('add-photo-btn');
  const correctId = $('correct-id-btn');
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
  let additionalImageBase64;
  let residentDescription;
  let supplementNext = false;
  let captureId;
  let analysisToken;
  let analyzedOffer;
  let saveWithoutValuation = false;
  let collection;
  let stageIdempotencyKey;
  let takingStagingPhoto = false;
  let pickupIdempotencyKey;
  let busy = false;
  let sessionVersion = 0;

  const historyButton = $('collection-history-btn');
  const historyPanel = $('collection-history');
  const signInLink = $('scanner-sign-in').querySelector('a');
  if (window.location.hash === '#collections') signInLink.href = '/?return=collections#resident-sign-in';

  async function historyPhoto(client, path, label) {
    const { data } = await client.storage.from('collection-evidence').createSignedUrl(path, 300);
    if (!data?.signedUrl) {
      const unavailable = document.createElement('p');
      unavailable.textContent = `${label} is currently unavailable.`;
      return unavailable;
    }
    const image = document.createElement('img');
    image.src = data.signedUrl;
    image.alt = label;
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    image.className = 'history-photo';
    return image;
  }

  if (historyButton && historyPanel) {
    historyButton.addEventListener('click', async () => {
      if (!accessToken || busy) {
        setStatus('Sign in and finish your current scan first.', true);
        return;
      }

      if (!historyPanel.hidden) {
        historyPanel.hidden = true;
        historyButton.setAttribute('aria-expanded', 'false');
        historyPanel.replaceChildren();
        return;
      }

      historyPanel.hidden = false;
      historyButton.setAttribute('aria-expanded', 'true');
      historyButton.disabled = true;
      historyPanel.textContent = 'Loading your collections...';
      const version = sessionVersion;

      try {
        const client = await window.WatchtowerSupabase.getClient();
        const { data, error } = await client.rpc('resident_collection_history');
        if (version !== sessionVersion) return;
        if (error) throw error;

        if (!accessToken || !Array.isArray(data)) {
          throw new Error('Collection history unavailable.');
        }

        historyPanel.replaceChildren();

        if (!data.length) {
          historyPanel.textContent = 'No collections yet.';
        }

        for (const bucket of data) {
          const card = document.createElement('article');
          card.className = 'card';

          const title = document.createElement('h2');
          title.textContent = ['DRAFT', 'READY_TO_STAGE', 'open'].includes(bucket.status)
            ? 'ACTIVE COLLECTION'
            : 'LOCKED COLLECTION';

          const info = document.createElement('p');
          const offer = bucket.estimatedResidentDollars == null
            ? 'Estimate unavailable'
            : `$${Number(bucket.estimatedResidentDollars).toFixed(2)}`;

          info.textContent = `${offer} | ${bucket.itemCount} items`;

          const state = document.createElement('p');
          state.textContent = bucket.status === 'STAGED_LOCKED'
            ? 'Locked - awaiting review and funding'
            : bucket.status;

          const date = document.createElement('p');
          date.className = 'notice';
          date.textContent = new Date(bucket.createdAt).toLocaleString();
          const reference = document.createElement('p');
          reference.className = 'notice';
          reference.textContent = `Collection ${bucket.collectionId}`;

          const details = document.createElement('div');
          details.hidden = true;

          const view = document.createElement('button');
          view.type = 'button';
          view.textContent = 'View bucket details';

          view.addEventListener('click', async () => {
            if (!accessToken || version !== sessionVersion) return;

            if (!details.hidden) {
              details.hidden = true;
              details.replaceChildren();
              view.textContent = 'View bucket details';
              return;
            }

            view.disabled = true;
            details.hidden = false;
            details.textContent = 'Loading inventory...';

            try {
              const { data: record, error: detailError } = await client.rpc(
                'resident_collection_release_projection',
                { p_collection_id: bucket.collectionId }
              );
              if (version !== sessionVersion) return;

              if (detailError) throw detailError;
              if (!accessToken || !record) throw new Error('Collection unavailable.');

              details.replaceChildren();

              if (record.finalStagingPhotoPath) {
                const photo = await historyPhoto(client, record.finalStagingPhotoPath, 'Final bucket photo');
                if (version !== sessionVersion) return;
                details.append(photo);
              }

              for (const item of record.items || []) {
                const row = document.createElement('article');
                row.className = 'card';

                const description = document.createElement('p');
                description.textContent = item.summary || 'Recorded material';
                row.append(description);

                if (item.valuationStatus) {
                  const estimate = document.createElement('p');
                  estimate.textContent = item.estimatedResidentDollars == null
                    ? 'Resident estimate unavailable'
                    : `Estimated Resident amount: $${Number(item.estimatedResidentDollars).toFixed(2)}`;
                  row.append(estimate);
                }
                for (const [index, path] of [item.evidenceObjectPath, item.additionalEvidenceObjectPath].entries()) {
                  if (!path) continue;
                  const photo = await historyPhoto(client, path, index === 0 ? 'Collection asset photo' : 'Additional asset view');
                  if (version !== sessionVersion) return;
                  row.append(photo);
                }

                details.append(row);
              }

              if (!(record.items || []).length) {
                const empty = document.createElement('p');
                empty.textContent = 'No materials recorded yet.';
                details.append(empty);
              }

              view.textContent = 'Close bucket details';
            } catch (error) {
              if (version === sessionVersion) details.textContent = 'Could not load inventory.';
            } finally {
              view.disabled = false;
            }
          });

          card.append(title, info, state, date, reference, view, details);
          historyPanel.append(card);
        }
      } catch (error) {
        if (version === sessionVersion) historyPanel.textContent = 'Could not load collections.';
      } finally {
        if (version === sessionVersion) historyButton.disabled = false;
      }
    });
  }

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
    const version = sessionVersion;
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
    if (version !== sessionVersion) throw new Error('Your Resident session changed.');
    if (!response.ok) {
      const error = new Error(data.error?.message || 'Resident request failed.');
      error.status = response.status;
      error.code = data.error?.code;
      if (response.status === 401) disableScanner('Your session expired. Sign in again before scanning.', true);
      throw error;
    }
    return data;
  }

  function clearPendingCapture() {
    imageBase64 = null;
    additionalImageBase64 = null;
    residentDescription = null;
    supplementNext = false;
    captureId = null;
    analysisToken = null;
    analyzedOffer = null;
    saveWithoutValuation = false;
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
    addPhoto.hidden = true;
    correctId.hidden = true;
    result.hidden = true;
    collectionPanel.hidden = !collection;
  }

  function disableScanner(message, signIn = false) {
    sessionVersion += 1;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    video.srcObject = null;
    accessToken = null;
    collection = null;
    clearPendingCapture();
    if (historyPanel) {
      historyPanel.hidden = true;
      historyPanel.replaceChildren();
      historyButton.setAttribute('aria-expanded', 'false');
      historyButton.disabled = true;
    }
    $('driver-mode-link').hidden = true;
    $('scanner-sign-in').hidden = !signIn;
    startCamera.disabled = true;
    capture.disabled = true;
    upload.disabled = true;
    setStatus(message, true);
  }

  function setImage(base64) {
    if (supplementNext && imageBase64) additionalImageBase64 = base64;
    else {
      imageBase64 = base64;
      additionalImageBase64 = null;
      residentDescription = null;
      captureId = crypto.randomUUID();
    }
    supplementNext = false;
    analysisToken = null;
    analyzedOffer = null;
    saveWithoutValuation = false;
    stageIdempotencyKey = null;
    pickupIdempotencyKey = crypto.randomUUID();
    preview.src = `data:image/jpeg;base64,${base64}`;
    preview.style.display = 'block';
    video.style.display = 'none';
    capture.disabled = true;
    analyze.hidden = true;
    analyze.disabled = false;
    saveItem.hidden = true;
    requestPickup.hidden = !canRequestPickup();
    requestPickup.disabled = false;
    retake.hidden = false;
    addPhoto.hidden = true;
    correctId.hidden = true;
    result.hidden = true;
    collectionPanel.hidden = false;
    if (takingStagingPhoto) {
      renderCollection();
      setStatus('Final staging photo ready. Confirm staging to send the collection for private review.');
    } else if (isLocked()) {
      setStatus(canRequestPickup() ? 'Pickup photo ready.' : 'This locked bucket is awaiting Operator review and funding.');
    } else {
      void analyzePhoto();
    }
  }

  function renderAnalysis(data) {
    $('summary').textContent = data.summary;
    $('estimate').textContent = data.resident_offer == null ? 'Unavailable' : `$${data.resident_offer.toFixed(2)}`;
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
    const asset = data.identification;
    const label = (value) => value.replaceAll('_', ' ');
    const observed = asset ? [asset.manufacturer, asset.modelNumber, asset.visibleCondition, asset.completeness].filter(Boolean) : [];
    $('asset-details').textContent = asset ? [
      observed.length && `Observed: ${observed.join(' · ')}`,
      data.items_seen.length && 'Material composition inferred from photos.',
      `AI identification confidence: ${Math.round(asset.confidence * 100)}%`,
    ].filter(Boolean).join(' ') : '';
    $('asset-pathway').textContent = asset ? [
      `Suggested recovery: ${label(asset.recoveryPathway)}.`, asset.recoveryReason,
      asset.recoveryAlternatives?.length && `Alternatives: ${asset.recoveryAlternatives.map(label).join(', ')}.`,
    ].filter(Boolean).join(' ') : '';
    $('asset-evidence').textContent = asset?.evidenceRequired.length ? `Useful next evidence: ${asset.evidenceRequired.map(label).join(', ')}.` : '';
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
      : 'OPEN · private collection inventory';
    const amount = collection.estimatedResidentDollars == null ? 'Unavailable' : `$${Number(collection.estimatedResidentDollars).toFixed(2)}`;
    $('collection-offer').textContent = `Estimated Resident offer: ${amount} · $40 minimum to stage`;
    const items = $('collection-items');
    items.replaceChildren();
    for (const entry of collection.items || []) {
      const row = document.createElement('p');
      row.textContent = entry.valuationStatus === 'unavailable' ? `${entry.summary} · valuation unavailable` : entry.summary;
      items.append(row);
    }
    const stage = $('stage-btn');
    stage.hidden = locked || collection.itemCount === 0;
    stage.disabled = collection.meetsMinimumOffer !== true;
    stage.textContent = stage.disabled
      ? 'Add materials until the $40 Resident minimum is met'
      : takingStagingPhoto && imageBase64 ? 'Confirm staging' : 'Stage my collection';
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
    analysisToken = null;
    saveItem.hidden = true;
    correctId.hidden = true;
    addPhoto.hidden = true;
    startCamera.disabled = true;
    capture.disabled = true;
    upload.disabled = true;
    retake.disabled = true;
    setStatus('Analyzing photo...');
    try {
      const body = await api('scan', { captureId, imageBase64, additionalImageBase64, residentDescription, mediaType: 'image/jpeg' });
      if (typeof body.summary !== 'string'
        || !Array.isArray(body.items_seen)
        || (body.resident_offer !== null && (!Number.isFinite(body.resident_offer) || body.resident_offer < 0))
        || typeof body.analysis_token !== 'string') {
        throw new Error('The scanner returned an incomplete result. Try again.');
      }
      analysisToken = body.analysis_token;
      analyzedOffer = body.resident_offer;
      saveWithoutValuation = collection.acceptsUnvaluedAssets === true && body.can_add_unvalued === true;
      renderAnalysis(body);
      saveItem.hidden = !saveWithoutValuation && (body.can_add === false || !Number.isFinite(body.resident_offer));
      saveItem.disabled = false;
      saveItem.textContent = saveWithoutValuation ? 'Save to collection' : 'Accept offer and add item';
      addPhoto.hidden = additionalImageBase64 != null;
      correctId.hidden = false;
      if (saveWithoutValuation) setStatus('Identification complete. You can save this asset while valuation is unavailable.');
      else if (saveItem.hidden) setStatus('Identification complete. Inventory recording is currently unavailable.');
      else setStatus(`Offer: $${body.resident_offer.toFixed(2)}. Accept it to add this asset to your collection.`);
    } catch (error) {
      setStatus(error.message || 'Analysis failed. Try again.', true);
      if (accessToken && ['non_material_image', 'duplicate_photo'].includes(error.code)) {
        correctId.hidden = false;
        // A new view replaces a rejected or duplicate supplemental photo.
        addPhoto.hidden = false;
      }
      analyze.hidden = !accessToken;
      analyze.disabled = false;
    } finally {
      busy = false;
      startCamera.disabled = !accessToken;
      upload.disabled = !accessToken;
      capture.disabled = !accessToken || !stream || !video.videoWidth || !video.videoHeight;
      retake.disabled = false;
    }
  }

  async function saveAnalyzedItem() {
    if (busy || !analysisToken || !imageBase64 || (!saveWithoutValuation && !Number.isFinite(analyzedOffer))) return;
    if (!hasEditableCollection()) {
      setStatus('Your Resident collection is unavailable. Refresh after signing in again.', true);
      return;
    }
    const unvalued = saveWithoutValuation;
    const confirmation = unvalued ? 'Save this asset and its evidence to your private collection? Its valuation is unavailable.'
      : `Accept the $${analyzedOffer.toFixed(2)} estimated offer and add this asset to your collection?`;
    if (!window.confirm(confirmation)) return;
    busy = true;
    saveItem.disabled = true;
    try {
      collection = await api('resident?resource=collection', {
        action: 'add_item',
        collectionId: collection.collectionId,
        expectedVersion: collection.version,
        clientItemId: captureId,
        ...(unvalued ? { confirmAsset: true } : { acceptOffer: true }),
        analysisToken,
        imageBase64,
        additionalImageBase64,
      });
      renderCollection();
      clearPendingCapture();
      capture.disabled = !accessToken || !video.videoWidth || !video.videoHeight;
      setStatus(unvalued ? 'Asset saved. Its valuation is unavailable. You can scan your next asset.'
        : `Asset added. The estimated collection offer is $${Number(collection.estimatedResidentDollars).toFixed(2)}.`);
    } catch (error) {
      setStatus(error.message || 'The analyzed item could not be saved.', true);
      if (error.code === 'version_conflict' && accessToken) {
        try {
          collection = await api('resident?resource=collection', null, 'GET');
          renderCollection();
          setStatus('Your collection changed. Review the current collection before retrying the save.', true);
        } catch {
          setStatus('Your collection changed. Refresh to reload it before scanning again.', true);
        }
      }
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
    if (!accessToken || !collection) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('Camera access is not available in this browser.', true);
      return;
    }
    startCamera.disabled = true;
    setStatus('Requesting camera permission...');
    const version = sessionVersion;
    try {
      const grantedStream = await navigator.mediaDevices.getUserMedia({ video: {
        facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 },
      }, audio: false });
      if (version !== sessionVersion) {
        grantedStream.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = grantedStream;
      video.srcObject = stream;
      await video.play();
      if (version !== sessionVersion) return;
      capture.disabled = video.videoWidth <= 0 || video.videoHeight <= 0;
      setStatus(capture.disabled ? 'Waiting for camera preview...' : 'Camera ready.');
    } catch (error) {
      if (version !== sessionVersion) return;
      stream?.getTracks().forEach((track) => track.stop());
      stream = undefined;
      video.srcObject = null;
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
    } catch (error) {
      setStatus(error.message, true);
    }
  });

  upload.addEventListener('click', () => uploadPhoto.click());
  uploadPhoto.addEventListener('change', async () => {
    const file = uploadPhoto.files[0];
    uploadPhoto.value = '';
    if (!file || busy || !accessToken || !collection) return;
    const version = sessionVersion;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 25 * 1024 * 1024) {
      setStatus('Choose a JPEG, PNG, or WebP image under 25 MB.', true);
      return;
    }
    try {
      const image = await createImageBitmap(file);
      try {
        if (version === sessionVersion) setImage(window.WatchtowerScannerCamera.toJpeg(image));
      } finally {
        image.close();
      }
    } catch {
      if (version === sessionVersion) setStatus('The selected file could not be opened as a photo.', true);
    }
  });

  addPhoto.addEventListener('click', () => {
    supplementNext = true;
    result.hidden = true;
    saveItem.hidden = true;
    analysisToken = null;
    video.style.display = 'block';
    preview.style.display = 'none';
    setStatus('Capture or upload an additional view of this same asset.');
  });
  correctId.addEventListener('click', () => {
    const hint = window.prompt('What is this asset? Add a short description or visible model number.');
    if (!hint?.trim()) return;
    residentDescription = hint.trim().slice(0, 200);
    analysisToken = null;
    result.hidden = true;
    saveItem.hidden = true;
    void analyzePhoto();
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
        disableScanner('Sign in to your Resident account before scanning.', true);
        return;
      }
      const version = sessionVersion;
      const residentId = session.user.id;
      accessToken = session.access_token;
      client.auth.onAuthStateChange((_event, updatedSession) => {
        if (version !== sessionVersion) return;
        if (!updatedSession?.access_token) {
          disableScanner('Your session ended. Sign in again to scan.', true);
        } else if (updatedSession.user?.id !== residentId) {
          disableScanner('Your Resident account changed. Refresh before scanning.', true);
        } else {
          accessToken = updatedSession.access_token;
        }
      });
      const { data: { user }, error: userError } = await client.auth.getUser(accessToken);
      if (version !== sessionVersion) return;
      if (userError || user?.id !== residentId) {
        disableScanner('Your session expired. Sign in again before scanning.', true);
        return;
      }
      collection = await api('resident?resource=collection', null, 'GET');
      if (!collection?.collectionId || !Number.isInteger(collection.version) || !Array.isArray(collection.items)) {
        throw new Error('Resident collection response is invalid.');
      }
      renderCollection();
      startCamera.disabled = false;
      upload.disabled = false;
      capture.disabled = true;
      historyButton.disabled = false;
      setStatus('Ready. Scan materials into your private Resident collection.');
      if (window.location.hash === '#collections') historyButton.click();
      const { data: driver, error: driverError } = await client.from('drivers')
        .select('verification_status').eq('user_id', user.id).maybeSingle();
      if (version === sessionVersion && !driverError) $('driver-mode-link').hidden = driver?.verification_status !== 'verified';
    } catch (error) {
      if (sessionVersion === 0) disableScanner(`Resident scanner could not initialize: ${error.message || 'configuration unavailable.'}`);
      console.error('Resident scanner initialization failed.', error);
    }
  })();
})();
