(() => {
  const $ = (id) => document.getElementById(id);
  const video = $('webcam');
  const preview = $('preview');
  const startCamera = $('start-camera-btn');
  const capture = $('capture-btn');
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
  const menu = $('scan-menu');
  const menuToggle = $('menu-toggle-btn');
  const menuClose = $('menu-close-btn');
  const menuBackdrop = $('menu-backdrop');
  const flashlight = $('flashlight-btn');
  const streakBadge = $('streak-badge');
  const godOfferBadge = $('god-offer-badge');
  const resultDetails = $('result-details');
  let accessToken;
  let stream;
  let scanStreak = 0;
  let lastStreakCaptureId;
  let flashlightEnabled = false;
  let cameraAttempt = 0;
  let openingCamera = false;
  let previewCheck;
  let frameReady = false;
  let pendingCapture;
  let activeAnalysis;
  let activeValuation;
  let imageBase64;
  let additionalImageBase64;
  let residentDescription;
  let supplementNext = false;
  let captureId;
  let captureProof;
  let additionalCaptureProof;
  let analysisToken;
  let analyzedOffer;
  let saveWithoutValuation = false;
  let handlingToken = null;
  let capturedAsset = null;
  let collection;
  let stageIdempotencyKey;
  let takingStagingPhoto = false;
  let stagingPhotos = [];
  const addStagingPhoto = $('add-staging-photo-btn');
  const cancelStaging = $('cancel-staging-btn');
  let pickupIdempotencyKey;
  let busy = false;
  let sessionVersion = 0;
  let reviewTarget;
  let collectionActivityRevision = 0;
  let refreshingCollection = false;
  const leaveReview = $('leave-review-btn');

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
          state.textContent = ['STAGED_LOCKED', 'staged'].includes(bucket.status)
            ? 'Locked · awaiting review' : (bucket.meetsMinimumOffer ?? bucket.estimatedResidentDollars >= 40)
              ? 'Open · $40 minimum met' : 'Open · valuation pending';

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
                description.textContent = publicDescription(item.summary);
                row.append(description);

                if (item.valuationStatus) {
                  const estimate = document.createElement('p');
                  estimate.textContent = item.estimatedResidentDollars == null
                    ? 'Valuation pending'
                    : `Your estimated offer: $${Number(item.estimatedResidentDollars).toFixed(2)}`;
                  row.append(estimate);
                }
                const historicalEstimate = item.identification?.indicativeValuation;
                if (historicalEstimate) {
                  const note = document.createElement('p');
                  if (Number.isFinite(historicalEstimate.residentLowUsd) && Number.isFinite(historicalEstimate.residentHighUsd)) {
                    note.textContent = `Indicative Resident estimate at capture: ${dollarRange(historicalEstimate.residentLowUsd, historicalEstimate.residentHighUsd)}`;
                    row.append(note);
                  }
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
              if (bucket.collectionId !== collection?.collectionId) addHistorySupport(details, bucket.collectionId, record.items || []);
              const updates = document.createElement('div');
              details.append(updates);
              void loadReviewActivity(bucket.collectionId, updates, true);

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

  function hasEditableCollection(bucket = collection) {
    return Boolean(bucket?.collectionId) && ['open', 'DRAFT', 'READY_TO_STAGE'].includes(bucket.status);
  }

  function isLocked() {
    return ['staged', 'STAGED_LOCKED'].includes(collection?.status);
  }

  function canStageCollection(bucket = collection) {
    return hasEditableCollection(bucket) && bucket.meetsMinimumOffer === true
      && (!bucket.stagingVerificationEnabled || bucket.stagingEligibility !== 'awaiting_valuation');
  }

  function canRequestPickup() {
    return isLocked() && collection.meetsMinimumOffer === true && collection.fundingReady === true
      && collection.routing?.action === 'REQUEST_PICKUP' && collection.pickupRequested !== true;
  }

  function setMenuOpen(open) {
    menu.hidden = !open;
    menuBackdrop.hidden = !open;
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Close scanner menu' : 'Open scanner menu');
    if (open) menuClose.focus();
    else menuToggle.focus();
  }

  function setStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle('error', isError);
    status.hidden = !isError && /^(?:Ready\.|Live preview ready\.|Capture the next asset\.)/.test(message);
  }

  async function toggleFlashlight() {
    if (!stream) {
      setStatus('Open the camera before using its flashlight.');
      return;
    }
    try {
      const enabled = !flashlightEnabled;
      if (!await window.WatchtowerScannerCamera.setTorch(stream, enabled)) {
        setStatus('This camera does not support a flashlight.');
        return;
      }
      flashlightEnabled = enabled;
      flashlight.setAttribute('aria-pressed', String(enabled));
      flashlight.setAttribute('aria-label', enabled ? 'Turn flashlight off' : 'Turn flashlight on');
    } catch (error) {
      setStatus(`Flashlight could not be changed: ${error.message || 'camera control unavailable.'}`, true);
    }
  }

  menuToggle.addEventListener('click', () => setMenuOpen(menu.hidden));
  menuClose.addEventListener('click', () => setMenuOpen(false));
  menuBackdrop.addEventListener('click', () => setMenuOpen(false));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) setMenuOpen(false);
  });
  flashlight.addEventListener('click', () => void toggleFlashlight());

  async function api(resource, body, method = 'POST', signal) {
    const version = sessionVersion;
    const response = await fetch(`/api/${resource}`, {
      method,
      signal,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json().catch(() => ({}));
    signal?.throwIfAborted();
    if (version !== sessionVersion) throw new Error('Your Resident session changed.');
    if (!response.ok) {
      const error = new Error(data.error?.message || 'Resident request failed.');
      error.status = response.status;
      error.code = data.error?.code;
      if (response.status === 422 && data.error?.code === 'capture_scene_required') {
        error.provisionalIdentification = data.provisional_identification || null;
      }
      if (response.status === 401) disableScanner('Your session expired. Sign in again before scanning.', true);
      throw error;
    }
    return data;
  }

  function clearAnalysis() {
    activeAnalysis?.abort();
    activeAnalysis = null;
    activeValuation?.abort();
    activeValuation = null;
    analysisToken = analyzedOffer = handlingToken = capturedAsset = null;
    saveWithoutValuation = false;
    $('valuation-card').hidden = true;
    $('acquisition-review-link').hidden = true;
    delete $('acquisition-review-link').dataset.requestId;
    $('valuation-form').reset();
    $('check-approved-offer').hidden = true;
    $('check-approved-offer').disabled = $('calculate-valuation').disabled = false;
    streakBadge.hidden = godOfferBadge.hidden = true;
    resultDetails.open = false;
    result.hidden = analyze.hidden = saveItem.hidden = addPhoto.hidden = correctId.hidden = true;
    for (const id of ['summary', 'estimate', 'estimate-notice', 'items', 'tip', 'safety-text', 'asset-details', 'asset-pathway', 'asset-evidence', 'acquisition-status',
      'valuation-result', 'approved-offer-details', 'handling-review-status']) {
      $(id).replaceChildren();
    }
  }

  function hasPlayableFrame() {
    return window.WatchtowerScannerCamera.hasLiveFrame(video, stream);
  }

  function syncCamera() {
    const cameraReady = Boolean(stream) && frameReady && hasPlayableFrame();
    capture.disabled = !accessToken || (!reviewTarget && !hasEditableCollection() && !canRequestPickup()) || !preview.hidden
      || !cameraReady || busy || Boolean(pendingCapture);
    startCamera.disabled = !accessToken || !collection || !preview.hidden || busy || openingCamera || frameReady || Boolean(pendingCapture);
    startCamera.hidden = cameraReady || !preview.hidden || !accessToken || !collection;
    startCamera.disabled = startCamera.disabled || Boolean(previewCheck);
    startCamera.textContent = openingCamera || previewCheck ? 'Opening camera...' : stream ? 'Restart camera' : 'Enable camera';
  }

  function cancelPreviewCheck() {
    previewCheck?.abort();
    previewCheck = null;
    frameReady = false;
  }

  function stopCamera() {
    cameraAttempt += 1;
    openingCamera = false;
    cancelPreviewCheck();
    const previous = stream;
    stream = null;
    flashlightEnabled = false;
    flashlight.setAttribute('aria-pressed', 'false');
    flashlight.setAttribute('aria-label', 'Turn flashlight on');
    window.WatchtowerScannerCamera.stopStream(video, previous);
  }

  async function showLiveCamera(message = 'Capture the next asset.') {
    preview.hidden = true;
    preview.removeAttribute('src');
    cancelPreviewCheck();
    syncCamera();
    if (!stream) {
      setStatus(`${message} Enable the camera to continue.`);
      void resumeGrantedCamera();
      return;
    }
    const check = new AbortController();
    previewCheck = check;
    setStatus('Waiting for a live camera frame...');
    try {
      await window.WatchtowerScannerCamera.waitForFrame(video, hasPlayableFrame, check.signal);
      if (previewCheck !== check) return;
      frameReady = hasPlayableFrame();
      if (!frameReady) throw new Error('No usable live camera frame.');
      setStatus(message);
    } catch (error) {
      if (previewCheck !== check) return;
      frameReady = false;
      setStatus(`${error.message} Restart the camera to try again.`, true);
    } finally {
      if (previewCheck === check) {
        previewCheck = null;
        syncCamera();
      }
    }
  }

  function clearPendingCapture() {
    pendingCapture?.abort();
    pendingCapture = null;
    clearAnalysis();
    cancelPreviewCheck();
    imageBase64 = null;
    additionalImageBase64 = null;
    residentDescription = null;
    supplementNext = false;
    captureId = null;
    captureProof = additionalCaptureProof = stageIdempotencyKey = pickupIdempotencyKey = null;
    preview.removeAttribute('src');
    preview.hidden = true;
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
    stopCamera();
    accessToken = null;
    collection = null;
    takingStagingPhoto = false;
    stagingPhotos = [];
    reviewTarget = null;
    leaveReview.hidden = true;
    setMenuOpen(signIn);
    $('collection-activity').replaceChildren();
    $('collection-activity').hidden = true;
    $('collection-activity-unread').textContent = '';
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
    startCamera.hidden = true;
    capture.disabled = true;
    setStatus(message, true);
  }

  function setImage(base64, proof) {
    if (supplementNext && imageBase64) {
      additionalImageBase64 = base64;
      additionalCaptureProof = proof.token;
    }
    else {
      imageBase64 = base64;
      additionalImageBase64 = null;
      residentDescription = null;
      additionalCaptureProof = null;
      captureId = proof?.captureId || crypto.randomUUID();
      captureProof = proof?.token || null;
    }
    supplementNext = false;
    clearAnalysis();
    stageIdempotencyKey = null;
    pickupIdempotencyKey = crypto.randomUUID();
    preview.src = `data:image/jpeg;base64,${base64}`;
    cancelPreviewCheck();
    preview.hidden = false;
    syncCamera();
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
    if (reviewTarget) {
      void attachReviewPhoto();
    } else if (takingStagingPhoto) {
      renderCollection();
      setStatus(collection?.stagingVerificationEnabled
        ? 'Photo ready. Add another angle if any item is obscured, or verify the staging photos.'
        : 'Final staging photo ready. Confirm staging to send the collection for private review.');
    } else if (isLocked()) {
      setStatus(canRequestPickup() ? 'Pickup photo ready.' : 'This locked bucket is awaiting Operator review and funding.');
    } else {
      void analyzePhoto();
    }
  }

  function renderAnalysis(data) {
    $('summary').textContent = publicDescription(data.summary);
    const instantAmount = data.instant_estimate?.amount_usd;
    const confirmed = Number.isFinite(data.resident_offer) && data.instant_estimate?.counts_toward_threshold !== false;
    $('estimate').textContent = confirmed ? dollarRange(data.resident_offer, data.resident_offer)
      : Number.isFinite(instantAmount) ? 'About ' + dollarRange(instantAmount, instantAmount) : 'Valuation pending';
    $('estimate-notice').textContent = confirmed
      ? 'Confirmed Resident offer. Pickup remains subject to eligibility and funding.'
      : data.estimate_notice || 'No confirmed offer yet.';
    const comparison = data.scan_comparison;
    if (!confirmed && comparison) {
      const priced = Number.isInteger(comparison.lowCents) && Number.isInteger(comparison.highCents);
      const weight = comparison.lowGrams + ' to ' + comparison.highGrams + ' g';
      $('estimate').textContent = 'Est. ' + weight + (priced ? ' / ' + dollarRange(comparison.lowCents / 100, comparison.highCents / 100) : '');
      $('estimate-notice').textContent = (priced
        ? 'Typical weight and possible resident value using ' + comparison.benchmark + ' (' + comparison.benchmarkDate + '). '
        : 'Typical weight for similar parts. No matching price available. ')
        + (handlingToken ? 'Specialist review required. ' : 'Weight and grade need verification. ')
        + 'No offer. Excluded from the $40 minimum.';
    }
    const uncertain = !confirmed && !data.safety_warning && data.scan_metadata?.status === 'matched'
      && data.scan_metadata.confidence < 0.75;
    if (uncertain) {
      $('summary').textContent = 'Identification uncertain';
      $('estimate').textContent = '';
      $('estimate-notice').textContent = 'Add a different angle or correct the identification. No offer created.';
    }
    const items = $('items');
    items.replaceChildren();
    for (const label of data.items_seen) {
      const item = document.createElement('span');
      item.textContent = label;
      items.append(item);
    }
    $('tip').textContent = uncertain ? 'Include both ends, connections and any markings.' : data.coaching_tip || 'Retake in even light with the item centered and in focus.';
    streakBadge.textContent = `${Number(data.gamification?.streak_multiplier || 1).toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}× scan streak · feedback only`;
    streakBadge.hidden = false;
    godOfferBadge.hidden = data.gamification?.god_offer !== true;
    $('safety-text').textContent = data.safety_warning;
    $('safety').hidden = !data.safety_warning;
    const asset = data.identification;
    const observed = asset ? [uncertain ? 'Possible match: ' + publicDescription(data.summary) : null, asset.manufacturer, asset.modelNumber, asset.visibleCondition, asset.completeness].filter(Boolean) : [];
    $('asset-details').textContent = asset ? [
      observed.length && `Observed: ${observed.join(' · ')}`,
      data.items_seen.length && 'Material composition inferred from photos.',
    ].filter(Boolean).join(' ') : '';
    const guidance = window.WatchtowerResidentActivity.instructions;
    $('asset-evidence').textContent = (asset?.evidenceRequired || [])
      .filter((code) => Object.hasOwn(guidance, code)).map((code) => guidance[code]).join(' ');
    $('acquisition-status').textContent = handlingToken
      ? (data.reviewId ? 'Handling review queued.' : 'Handling is unconfirmed. Add another view or request a review.') : data.acquisition?.message || '';
    $('acquisition-review-link').hidden = !handlingToken || Boolean(data.reviewId);
    if (data.reviewId) $('handling-review-status').textContent = 'Review queued. Follow updates from your Resident dashboard.';
    else if (data.reviewUnavailable) $('handling-review-status').textContent = 'Automatic review is temporarily unavailable.';
    $('check-approved-offer').hidden = data.can_add_unvalued !== true;
    renderValuationOptions(data.valuationOptions);
    if (data.valuation?.kind === 'approved_acquisition') valuationDetails($('approved-offer-details'), data.valuation);
    if (handlingToken || data.reviewId) resultDetails.open = true;
    collectionPanel.hidden = true;
    result.hidden = false;
  }

  function dollarRange(low, high) {
    const format = (value) => `$${value.toFixed(2)}`;
    return low === high ? format(low) : `${format(low)}–${format(high)}`;
  }

  function renderValuationOptions(options) {
    if (!options) return;
    $('valuation-card').hidden = false;
    $('valuation-material').textContent = options.materialLabel ? `Material category: ${options.materialLabel}` : '';
    $('valuation-form').hidden = options.estimateAvailable !== true;
    $('valuation-weight-high-label').hidden = false;
    $('valuation-weight-high').required = true;
    $('valuation-availability').textContent = options.estimateAvailable
      ? 'Enter a weight range or scale reading to see an estimate.' : 'Valuation pending';
  }

  function valuationDetails(target, valuation) {
    target.replaceChildren();
    const line = (value) => {
      const element = document.createElement('p');
      element.textContent = value;
      target.append(element);
    };
    const indicative = valuation.kind === 'indicative_market';
    line(`${indicative ? 'Indicative Resident estimate' : 'Approved Resident offer'} ${dollarRange(valuation.residentLowUsd, valuation.residentHighUsd)}`);
    line(`Valid until ${new Date(valuation.expiresAt).toLocaleString()}`);
    if (indicative) line('Reference only. Excluded from the $40 threshold.');
  }

  async function requestValuation(action, fields = {}) {
    if (!analysisToken || activeAnalysis || activeValuation || busy || preview.hidden) return;
    const op = new AbortController();
    activeValuation = op;
    const nextOffer = action === 'approved_offer';
    const target = $(nextOffer ? 'approved-offer-details' : 'valuation-result');
    $('check-approved-offer').disabled = $('calculate-valuation').disabled = saveItem.disabled = true;
    target.textContent = nextOffer ? 'Checking the approved offer...' : 'Calculating from the current reference rate...';
    try {
      const result = await api('scan', { action, collectionId: collection.collectionId, captureId, analysisToken, ...fields }, 'POST', op.signal);
      if (activeValuation !== op || result.captureId !== captureId) return;
      analysisToken = result.analysis_token;
      valuationDetails(target, result.valuation);
      if (!nextOffer && result.valuation.kind === 'indicative_market' && !Number.isFinite(analyzedOffer)) {
        $('estimate').textContent = dollarRange(result.valuation.residentLowUsd, result.valuation.residentHighUsd);
        $('estimate-notice').textContent = 'Preliminary estimate using your weight. Excluded from the $40 minimum until approved.';
      }
      if (nextOffer) {
        analyzedOffer = result.resident_offer;
        saveWithoutValuation = false;
        saveItem.hidden = false;
        saveItem.textContent = 'Accept approved offer and add item';
        $('estimate').textContent = dollarRange(analyzedOffer, analyzedOffer);
        $('estimate-notice').textContent = 'The approved amount can count toward the $40 threshold while the quote is valid.';
      }
    } catch (error) {
      if (activeValuation === op) target.textContent = error.message;
    } finally {
      if (activeValuation === op) {
        activeValuation = null;
        $('check-approved-offer').disabled = $('calculate-valuation').disabled = saveItem.disabled = false;
      }
    }
  }

  $('valuation-basis').addEventListener('change', () => {
    const estimate = $('valuation-basis').value === 'resident_estimate';
    $('valuation-weight-high-label').hidden = !estimate;
    $('valuation-weight-high').required = estimate;
  });
  $('valuation-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const weightBasis = $('valuation-basis').value;
    const weightLowLb = $('valuation-weight-low').valueAsNumber;
    void requestValuation('estimate', {
      weightBasis, weightLowLb, weightHighLb: weightBasis === 'resident_scale' ? weightLowLb : $('valuation-weight-high').valueAsNumber,
      weightEvidence: $('valuation-weight-evidence').value,
      nonPayablePercent: $('valuation-contamination').valueAsNumber,
    });
  });
  $('check-approved-offer').addEventListener('click', () => void requestValuation('approved_offer'));

  function renderCollection() {
    if (!collection) return;
    collectionPanel.hidden = false;
    const locked = isLocked();
    const meetsMinimum = collection.meetsMinimumOffer === true;
    const canStage = canStageCollection();
    $('collection-status').textContent = locked && !meetsMinimum
      ? 'LOCKED · historical bucket preserved'
      : locked
      ? 'LOCKED · awaiting Operator review and verified funding'
      : 'OPEN · private collection inventory';
    const amount = collection.estimatedResidentDollars == null ? 'Unavailable' : `$${Number(collection.estimatedResidentDollars).toFixed(2)}`;
    const approved = collection.approvedAssetCount ?? collection.items?.filter((item) => item.valuationStatus === 'approved').length ?? 0;
    const historical = collection.historicalEstimateCount ?? collection.items?.filter((item) => item.valuationStatus === 'historical_estimate').length ?? 0;
    const awaiting = collection.awaitingValuationCount ?? Math.max(0, collection.itemCount - approved - historical);
    $('collection-counts').textContent = `${collection.itemCount} total · ${awaiting} awaiting valuation · ${approved} approved`
      + (historical ? ` · ${historical} historical` : '');
    const market = collection.indicativeResidentEstimate;
    $('collection-indicative').textContent = market
      ? `Indicative Resident estimate: ${dollarRange(market.lowUsd, market.highUsd)} across ${market.assetCount} priced asset(s)`
      : 'Indicative Resident estimate: Unavailable';
    $('collection-offer').textContent = `${locked ? 'Locked Resident estimate' : 'Approved estimated Resident offer'}: ${amount}`;
    $('collection-staging').textContent = locked ? 'Staging eligibility: Collection locked.'
      : canStage ? 'Staging eligibility: Eligible for private review.'
      : awaiting > 0 || collection.stagingEligibility === 'awaiting_valuation'
        ? 'Staging eligibility: Waiting for approved valuation. Additional unvalued items will not count.'
        : approved > 0 ? 'Staging eligibility: Approved offer is below $40.'
          : 'Staging eligibility: Requires at least $40 in approved Resident value.';
    const items = $('collection-items');
    items.replaceChildren();
    const supportItem = $('collection-support-item');
    const selected = supportItem.value;
    supportItem.replaceChildren(new Option('Entire collection', ''));
    for (const entry of collection.items || []) {
      const row = document.createElement('p');
      const title = publicDescription(entry.summary);
      const state = entry.lifecycleStatus ? ` · ${entry.lifecycleStatus.replace(/_/g, ' ')}`
        : '';
      row.textContent = entry.valuationStatus === 'unavailable' ? `${title} · valuation pending${state}`
        : entry.valuationStatus === 'historical_estimate' ? `${title} · historical estimate` : title;
      if (entry.valuationStatus !== 'unavailable' && entry.valuationStatus !== 'historical_estimate') row.textContent += state;
      items.append(row);
      if (entry.id) supportItem.add(new Option(title, entry.id));
    }
    if (Array.from(supportItem.options).some((option) => option.value === selected)) supportItem.value = selected;
    const stage = $('stage-btn');
    stage.hidden = locked || collection.itemCount === 0;
    stage.disabled = !canStage;
    $('staging-preparation').hidden = stage.hidden || stage.disabled;
    stage.textContent = stage.disabled
      ? 'Staging unavailable'
      : takingStagingPhoto && imageBase64 ? (collection.stagingVerificationEnabled ? 'Verify staging photos' : 'Confirm staging') : 'Stage my collection';
    addStagingPhoto.hidden = !collection.stagingVerificationEnabled || !takingStagingPhoto || !imageBase64 || stagingPhotos.length >= 3;
    cancelStaging.hidden = !takingStagingPhoto;
    startNewCollection.hidden = !locked;
    startNewCollection.disabled = false;
    requestPickup.hidden = !canRequestPickup() || !imageBase64;
  }

  const requestStatus = { submitted: 'Submitted', in_review: 'In review', resolved: 'Resolved' };

  async function refreshActiveCollection() {
    const idle = () => accessToken && collection && !busy && !pendingCapture && !activeAnalysis && !activeValuation
      && !imageBase64 && !takingStagingPhoto && !reviewTarget && document.visibilityState !== 'hidden';
    if (refreshingCollection || !idle()) return;
    const before = collection;
    const session = sessionVersion;
    refreshingCollection = true;
    try {
      const next = await api(`resident?resource=collection&collectionId=${encodeURIComponent(before.collectionId)}`, null, 'GET');
      if (!idle() || session !== sessionVersion || collection !== before || next?.collectionId !== before.collectionId
        || !Number.isInteger(next.version) || next.version < before.version || !Array.isArray(next.items)) return;
      collection = next;
      renderCollection();
      if (!canStageCollection(before) && canStageCollection(next)) {
        setStatus('Your approved Resident offer meets the $40 minimum. You can stage the collection for private review.');
      }
    } catch { /* The next idle refresh can restore the collection view. */ }
    finally { refreshingCollection = false; }
  }

  async function loadReviewActivity(id, root, historical = false) {
    const version = sessionVersion;
    const request = historical ? null : ++collectionActivityRevision;
    const view = window.WatchtowerResidentActivity;
    const current = () => version === sessionVersion && root.isConnected
      && (historical || (request === collectionActivityRevision && collection?.collectionId === id));
    try {
      const data = await view.request(accessToken, `&collectionId=${encodeURIComponent(id)}`);
      if (!current()) return;
      const rows = data.enabled ? data.activity : [];
      root.hidden = !rows.length;
      if (!historical) $('collection-activity-unread').textContent = view.unreadNotice(rows);
      view.render(root, rows, accessToken, () => loadReviewActivity(id, root, historical));
    } catch { /* Keep the active camera available while the separate activity read is retried. */ }
  }

  function exitReviewMode() {
    reviewTarget = null;
    leaveReview.hidden = true;
    analyze.textContent = 'Retry analysis';
    const url = new URL(location.href);
    url.searchParams.delete('review');
    url.searchParams.delete('collection');
    history.replaceState(null, '', url);
  }

  async function attachReviewPhoto() {
    if (!reviewTarget || busy || !imageBase64 || !captureProof) return;
    const version = sessionVersion;
    const target = reviewTarget;
    busy = true;
    analyze.disabled = true;
    retake.disabled = true;
    leaveReview.disabled = true;
    try {
      await api('scan', { action: 'attach_review_capture', ...target, captureProof, imageBase64 });
      if (version !== sessionVersion) return;
      exitReviewMode();
      clearPendingCapture();
      void showLiveCamera('Photo received. You can scan another asset while Watchtower reviews it.');
      void loadReviewActivity(collection.collectionId, $('collection-activity'));
    } catch (error) {
      if (version !== sessionVersion) return;
      analyze.hidden = false;
      analyze.textContent = 'Retry sending photo';
      setStatus(error.message, true);
    } finally {
      busy = false;
      analyze.disabled = retake.disabled = leaveReview.disabled = false;
      syncCamera();
    }
  }
  function publicDescription(value) {
    return typeof value === 'string' && value && !/https?:|\b(?:trademark|boardsort|rockaway|cmc recycling|buyer|purchasing|gross|margin|trade grade|processing costs?|yard acceptance)\b/i.test(value)
      ? value : 'Recorded material';
  }

  async function submitInternalRequest(button, feedback, fields, historyId = null) {
    const current = historyId ?? collection?.collectionId;
    if (!accessToken || !current || button.disabled) return;
    const version = sessionVersion;
    const requestId = button.dataset.requestId || crypto.randomUUID();
    button.dataset.requestId = requestId;
    button.disabled = true;
    feedback.textContent = 'Sending request...';
    const sameView = () => sessionVersion === version && (historyId ? feedback.isConnected : collection?.collectionId === current)
      && (fields.kind !== 'handling_review' || handlingToken === fields.handlingToken);
    try {
      const { request } = await api('resident?resource=requests', { ...fields, collectionId: current, requestId });
      if (!sameView()) return;
      feedback.textContent = `${requestStatus[request.status] || 'Submitted'} · request ${request.id.slice(0, 8)}`;
      delete button.dataset.requestId;
      if (!historyId) void loadReviewActivity(current, $('collection-activity'));
    } catch (error) {
      if (sameView()) feedback.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  const supportForm = $('collection-support-form');
  function addHistorySupport(root, collectionId, items) {
    const form = supportForm.cloneNode(true);
    const [reason, subject] = form.querySelectorAll('select');
    const button = form.querySelector('button');
    form.removeAttribute('id');
    for (const node of form.querySelectorAll('[id]')) node.removeAttribute('id');
    reason.value = '';
    subject.replaceChildren(new Option('Entire collection', ''));
    for (const item of items) if (item.id) subject.add(new Option(publicDescription(item.summary), item.id));
    const feedback = document.createElement('p');
    feedback.setAttribute('role', 'status');
    form.addEventListener('change', () => { delete button.dataset.requestId; });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void submitInternalRequest(button, feedback, { kind: 'collection_support', reason: reason.value, itemId: subject.value || null }, collectionId);
    });
    root.append(form, feedback);
    void loadSupportStatus(collectionId, feedback, true);
  }
  supportForm.addEventListener('change', () => { delete supportForm.querySelector('button').dataset.requestId; });
  supportForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void submitInternalRequest(supportForm.querySelector('button'), $('collection-support-status'), {
      kind: 'collection_support', reason: $('collection-support-reason').value, itemId: $('collection-support-item').value || null,
    });
  });
  async function loadSupportStatus(id, feedback, historical = false) {
    const version = sessionVersion;
    const sameView = () => sessionVersion === version && (historical ? feedback.isConnected : collection?.collectionId === id);
    try {
      const { requests } = await api(`resident?resource=requests&collectionId=${encodeURIComponent(id)}`, null, 'GET');
      if (sameView()) feedback.textContent = requests.map((request) => `${request.kind === 'handling_review' ? 'Handling review' : 'Collection support'} · ${requestStatus[request.status]} · ${request.id.slice(0, 8)}`).join(' | ');
    } catch (error) {
      if (sameView()) feedback.textContent = error.message;
    }
  }
  supportForm.closest('details').addEventListener('toggle', (event) => {
    if (event.currentTarget.open && accessToken && collection?.collectionId) {
      void loadSupportStatus(collection.collectionId, $('collection-support-status'));
    }
  });
  $('acquisition-review-link').addEventListener('click', () => {
    if (!handlingToken || !imageBase64 || preview.hidden) return;
    void submitInternalRequest($('acquisition-review-link'), $('handling-review-status'), {
      kind: 'handling_review', handlingToken, imageBase64, additionalImageBase64,
    });
  });

  async function analyzePhoto() {
    if (busy || activeAnalysis || preview.hidden || !accessToken || !imageBase64 || !captureId || isLocked() || takingStagingPhoto) return;
    if (!hasEditableCollection()) {
      setStatus('Your Resident collection is unavailable. Refresh after signing in again.', true);
      return;
    }
    clearAnalysis();
    const operation = new AbortController();
    activeAnalysis = operation;
    const nextStreak = lastStreakCaptureId === captureId ? scanStreak : scanStreak + 1;
    $('summary').textContent = 'Identifying material...';
    $('estimate').textContent = 'Valuation pending';
    $('estimate-notice').textContent = 'AI identification is running. There is no approved offer or staging value yet.';
    $('tip').textContent = 'Center the item in even light and keep it in focus.';
    streakBadge.textContent = `${Math.min(2, 1 + Math.floor((nextStreak - 1) / 3) * 0.25)}× scan streak · feedback only`;
    streakBadge.hidden = false;
    result.hidden = false;
    collectionPanel.hidden = true;
    setStatus('Analyzing photo...');
    try {
      const body = await api('scan', {
        collectionId: collection.collectionId, captureId, captureProof, additionalCaptureProof,
        imageBase64, additionalImageBase64, residentDescription, mediaType: 'image/jpeg',
        scanStreak: nextStreak,
      }, 'POST', operation.signal);
      if (activeAnalysis !== operation) return;
      if (body.captureId !== captureId || typeof body.summary !== 'string'
        || !Array.isArray(body.items_seen)
        || (body.resident_offer !== null && (!Number.isFinite(body.resident_offer) || body.resident_offer < 0))
        || (body.analysis_token !== null && typeof body.analysis_token !== 'string')
        || (body.can_add_unvalued === true && typeof body.analysis_token !== 'string')) {
        throw new Error('The scanner returned an incomplete result. Try again.');
      }
      if (lastStreakCaptureId !== captureId) {
        scanStreak = nextStreak;
        lastStreakCaptureId = captureId;
      }
      analysisToken = body.analysis_token;
      handlingToken = typeof body.handling_token === 'string' ? body.handling_token : null;
      capturedAsset = body.identification || { objectName: body.summary };
      analyzedOffer = body.resident_offer;
      saveWithoutValuation = collection.acceptsUnvaluedAssets === true && body.can_add_unvalued === true;
      renderAnalysis(body);
      if (body.reviewId) void loadReviewActivity(collection.collectionId, $('collection-activity'));
      const hasConfirmedOffer = body.can_add === true
        || (Number.isFinite(body.resident_offer) && body.instant_estimate?.counts_toward_threshold !== false);
      saveItem.hidden = !saveWithoutValuation && (body.can_add === false || !Number.isFinite(body.resident_offer));
      saveItem.disabled = false;
      saveItem.textContent = hasConfirmedOffer ? 'Accept approved offer and add item' : 'Save to collection';
      addPhoto.hidden = additionalImageBase64 != null;
      correctId.hidden = false;
      if (saveWithoutValuation) setStatus('Item identified. Save it to your collection for review.');
      else if (saveItem.hidden && body.reviewId) setStatus('Review queued. You can continue scanning other items.');
      else if (saveItem.hidden) setStatus(body.acquisition?.message || 'Identification complete. Inventory recording is currently unavailable.');
      else if (hasConfirmedOffer) setStatus(`Confirmed offer: $${body.resident_offer.toFixed(2)}. Accept it to add this asset.`);
      else setStatus('Discovery estimate ready. Save privately or retake the photo.');
    } catch (error) {
      if (activeAnalysis !== operation) return;
      if (!error.status || error.status >= 500) {
        $('summary').textContent = 'Temporary analysis interruption';
        $('estimate').textContent = 'Valuation unavailable';
        $('estimate-notice').textContent = 'AI analysis did not complete. No identification or offer has been established.';
        $('tip').textContent = 'Retake in even light with the item centered and in focus.';
        streakBadge.textContent = '1× scan streak · feedback only';
        streakBadge.hidden = false;
        godOfferBadge.hidden = true;
        result.hidden = false;
        collectionPanel.hidden = true;
        retake.hidden = false;
        saveItem.hidden = true;
      } else if (error.status === 422) {
        const tentative = error.code === 'capture_scene_required' ? error.provisionalIdentification : null;
        const provisionalName = tentative?.objectName;
        $('summary').textContent = provisionalName
          ? `Possible identification: ${publicDescription(provisionalName)} (unverified)`
          : 'Photo needs another look';
        $('estimate').textContent = '—';
        $('estimate-notice').textContent = 'No estimate is available for this photo. Retake it or review the scan details.';
        $('tip').textContent = 'Photograph the physical item directly, centered and in even light.';
        result.hidden = false;
        resultDetails.open = true;
        collectionPanel.hidden = true;
        retake.hidden = false;
      }
      setStatus(error.message || 'Analysis failed. Try again.', true);
      if (accessToken && ['non_material_image', 'duplicate_photo', 'capture_scene_required'].includes(error.code)) {
        correctId.hidden = false;
        // A new view replaces a rejected or duplicate supplemental photo.
        addPhoto.hidden = false;
      }
      analyze.hidden = !accessToken;
      analyze.disabled = false;
    } finally {
      if (activeAnalysis === operation) activeAnalysis = null;
    }
  }

  async function saveAnalyzedItem() {
    if (busy || activeAnalysis || activeValuation || preview.hidden || !analysisToken || !imageBase64 || (!saveWithoutValuation && !Number.isFinite(analyzedOffer))) return;
    if (!hasEditableCollection()) {
      setStatus('Your Resident collection is unavailable. Refresh after signing in again.', true);
      return;
    }
    const unvalued = saveWithoutValuation;
    const normalize = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const similar = collection.items?.some((item) => {
      const previous = item.identification || {};
      if (capturedAsset?.acquisitionCategory && previous.acquisitionCategory
        && capturedAsset.acquisitionCategory !== previous.acquisitionCategory) return false;
      const model = normalize(capturedAsset?.modelNumber);
      const previousModel = normalize(previous.modelNumber);
      if (model && previousModel) return model === previousModel;
      const currentLabel = normalize(capturedAsset?.objectName);
      const previousLabel = normalize(previous.objectName || item.summary);
      if (currentLabel.length < 4) return false;
      if (currentLabel === previousLabel) return true;
      const currentWords = new Set(currentLabel.split(' '));
      const previousWords = new Set(previousLabel.split(' '));
      const overlap = [...currentWords].filter((word) => previousWords.has(word)).length;
      return overlap >= 2 && overlap / new Set([...currentWords, ...previousWords]).size >= 0.7;
    });
    if (similar && !window.confirm('A similar item is already in this collection. Is this a separate physical item?')) return;
    const confirmation = unvalued ? 'Save this asset and its photos as private inventory? Its valuation is unavailable and acquisition requires review.'
      : `Accept the $${analyzedOffer.toFixed(2)} estimated offer and add this asset to your collection?`;
    if (!window.confirm(confirmation)) return;
    busy = true;
    saveItem.disabled = true;
    retake.disabled = addPhoto.disabled = correctId.disabled = true;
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
      void showLiveCamera(unvalued ? 'Asset saved as private inventory. Approved valuation is pending.'
        : `Asset added. The estimated collection offer is $${Number(collection.estimatedResidentDollars).toFixed(2)}.`);
      setMenuOpen(true);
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
      retake.disabled = addPhoto.disabled = correctId.disabled = false;
      syncCamera();
    }
  }

  async function lockCollection() {
    if (busy || pendingCapture || activeAnalysis || !canStageCollection()) return;
    if (!takingStagingPhoto || !imageBase64) {
      takingStagingPhoto = true;
      clearPendingCapture();
      renderCollection();
      void showLiveCamera('Capture a fresh photo of the entire staged collection.');
      return;
    }
    const automatedVerification = collection.stagingVerificationEnabled === true;
    if (!window.confirm(automatedVerification
      ? 'Check these photos against your collection? A matched collection will lock and stay private until pickup is authorized.'
      : 'Lock this bucket for Operator review? The record becomes fixed and stays private.')) return;
    busy = true;
    const button = $('stage-btn');
    button.disabled = true;
    addStagingPhoto.disabled = cancelStaging.disabled = retake.disabled = true;
    stageIdempotencyKey ||= crypto.randomUUID();
    try {
      const stageEvidence = [...stagingPhotos, { id: captureId, proof: captureProof, imageBase64 }];
      const version = sessionVersion;
      const result = await api('resident?resource=collection', {
        action: 'stage',
        collectionId: collection.collectionId,
        expectedVersion: collection.version,
        idempotencyKey: stageIdempotencyKey,
        finalStagingCaptureId: captureId,
        confirmStage: true,
        ...(automatedVerification ? { stageEvidence } : { imageBase64 }),
      });
      if (version !== sessionVersion) return;
      collection = result;
      if (result.stageVerification?.visuallyMatched === false) {
        renderCollection();
        const { matchedCount, itemCount } = result.stageVerification;
        const options = stageEvidence.length < 4 ? 'Add a close-up or another angle of the obscured items.' : 'Return to scanning and restart staging with clearer individual views.';
        setStatus(`${matchedCount} of ${itemCount} items matched. ${options} Your collection is still open.`, true);
        return;
      }
      takingStagingPhoto = false;
      stagingPhotos = [];
      clearPendingCapture();
      renderCollection();
      void showLiveCamera(automatedVerification ? 'Staging evidence matched. Your collection is locked and private while pickup checks are pending.'
        : 'Bucket locked and private. Operator review and verified funding are required before publication.');
    } catch (error) {
      setStatus(error.message || 'The collection could not be locked.', true);
      button.disabled = false;
    } finally {
      busy = false;
      addStagingPhoto.disabled = cancelStaging.disabled = retake.disabled = false;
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
      void showLiveCamera('New private bucket started. Capture its first asset.');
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
      void showLiveCamera('Your bounty is live for verified Drivers. A fresh private bucket is ready.');
    } catch (error) {
      setStatus(pickupPublished
        ? `Bounty is live, but the next bucket could not be loaded: ${error.message || 'refresh the page to continue.'}`
        : error.message || 'Pickup request failed. The bucket remains locked and private.', true);
      requestPickup.disabled = false;
    } finally {
      busy = false;
    }
  }

  async function resumeGrantedCamera() {
    const attempt = cameraAttempt;
    const ready = () => attempt === cameraAttempt && document.visibilityState === 'visible'
      && accessToken && collection && menu.hidden && preview.hidden && !pendingCapture
      && !stream && !openingCamera && !busy && !previewCheck;
    if (!ready() || !navigator.permissions?.query) return;
    try {
      const permission = await navigator.permissions.query({ name: 'camera' });
      if (permission.state === 'granted' && ready()) await openCamera();
    } catch { /* Keep the explicit Enable camera control on unsupported browsers. */ }
  }

  startCamera.addEventListener('click', openCamera);
  async function openCamera() {
    if (!accessToken || !collection || !preview.hidden || busy || openingCamera) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('Camera access is not available in this browser.', true);
      return;
    }
    stopCamera();
    setMenuOpen(false);
    const attempt = cameraAttempt;
    openingCamera = true;
    syncCamera();
    setStatus('Requesting camera permission...');
    const version = sessionVersion;
    try {
      const grantedStream = await window.WatchtowerScannerCamera.openStream();
      if (version !== sessionVersion || attempt !== cameraAttempt) {
        window.WatchtowerScannerCamera.stopStream(video, grantedStream);
        return;
      }
      stream = grantedStream;
      video.srcObject = stream;
      const track = stream.getVideoTracks()[0];
      track?.addEventListener('ended', () => {
        if (stream !== grantedStream) return;
        stopCamera();
        syncCamera();
        if (preview.hidden) setStatus('The camera disconnected. Enable it to continue.', true);
      });
      track?.addEventListener('mute', loseCameraFrame);
      track?.addEventListener('unmute', resumeCameraFrame);
      openingCamera = false;
      await showLiveCamera(reviewTarget?.instruction || 'Live preview ready.');
    } catch (error) {
      if (version !== sessionVersion || attempt !== cameraAttempt) return;
      stopCamera();
      syncCamera();
      setStatus(`Camera unavailable: ${error.message || 'permission was not granted.'}`, true);
    }
  }

  function loseCameraFrame() {
    if (!stream) return;
    frameReady = false;
    syncCamera();
    if (preview.hidden) setStatus('Camera preview interrupted. Wait for it to resume or restart the camera.', true);
  }

  function resumeCameraFrame() {
    if (stream && preview.hidden && !openingCamera && !previewCheck && !frameReady) void showLiveCamera();
  }
  for (const event of ['pause', 'waiting', 'emptied']) video.addEventListener(event, loseCameraFrame);
  for (const event of ['playing', 'loadeddata']) video.addEventListener(event, resumeCameraFrame);

  capture.addEventListener('click', async () => {
    syncCamera();
    if (capture.disabled) return;
    const operation = new AbortController();
    pendingCapture = operation;
    syncCamera();
    try {
      let proof;
      if (reviewTarget) {
        setStatus('Preparing the requested photo...');
        proof = await api('scan?resource=capture', { action: 'begin_review_capture', ...reviewTarget }, 'POST', operation.signal);
        if (proof.captureId !== reviewTarget.captureId || typeof proof.token !== 'string') throw new Error('This review could not be opened.');
      } else if (takingStagingPhoto && collection?.stagingVerificationEnabled) {
        proof = await api('scan?resource=capture', {
          action: 'begin_stage_capture', collectionId: collection.collectionId, expectedVersion: collection.version,
        }, 'POST', operation.signal);
        if (!proof.captureId || typeof proof.token !== 'string') throw new Error('This staging photo could not be registered.');
      } else if (hasEditableCollection() && !takingStagingPhoto) {
        setStatus('Preparing capture...');
        proof = await api('scan?resource=capture', {
          action: 'begin_capture',
          collectionId: collection.collectionId,
          ...(supplementNext ? { captureId, captureProof } : {}),
        }, 'POST', operation.signal);
        if (!proof.captureId || typeof proof.token !== 'string' || (supplementNext && proof.captureId !== captureId)) {
          throw new Error('The camera capture could not be registered.');
        }
      }
      if (pendingCapture !== operation) return;
      if (!frameReady || !hasPlayableFrame()) throw new Error('Camera preview was interrupted. Wait for a live frame and try again.');
      try {
        await window.WatchtowerScannerCamera.waitForFrame(video, hasPlayableFrame, operation.signal);
      } catch (error) {
        if (pendingCapture === operation) frameReady = false;
        throw error;
      }
      if (pendingCapture !== operation || !hasPlayableFrame()) return;
      setImage(window.WatchtowerScannerCamera.toJpeg(video), proof);
    } catch (error) {
      if (pendingCapture === operation) setStatus(error.message, true);
    } finally {
      if (pendingCapture === operation) {
        pendingCapture = null;
        syncCamera();
      }
    }
  });

  addPhoto.addEventListener('click', () => {
    if (busy || !imageBase64 || preview.hidden) return;
    supplementNext = true;
    additionalImageBase64 = additionalCaptureProof = null;
    clearAnalysis();
    renderCollection();
    void showLiveCamera('Capture another view of the same asset.');
  });
  correctId.addEventListener('click', () => {
    if (busy || activeAnalysis || preview.hidden) return;
    const hint = window.prompt('What is this asset? Add a short description or visible model number.');
    if (!hint?.trim()) return;
    residentDescription = hint.trim().slice(0, 200);
    analysisToken = null;
    result.hidden = true;
    saveItem.hidden = true;
    void analyzePhoto();
  });

  analyze.addEventListener('click', () => void (reviewTarget ? attachReviewPhoto() : analyzePhoto()));
  saveItem.addEventListener('click', saveAnalyzedItem);
  $('stage-btn').addEventListener('click', lockCollection);
  addStagingPhoto.addEventListener('click', () => {
    if (busy || !takingStagingPhoto || !imageBase64 || !captureProof || stagingPhotos.length >= 3) return;
    stagingPhotos.push({ id: captureId, proof: captureProof, imageBase64 });
    clearPendingCapture();
    renderCollection();
    void showLiveCamera('Photograph an angle that shows a previously obscured item or a clearer material view.');
  });
  cancelStaging.addEventListener('click', () => {
    if (busy) return;
    takingStagingPhoto = false;
    stagingPhotos = [];
    clearPendingCapture();
    renderCollection();
    void showLiveCamera();
  });
  startNewCollection.addEventListener('click', beginNewCollection);
  requestPickup.addEventListener('click', publishPickup);

  retake.addEventListener('click', () => {
    if (busy) return;
    clearPendingCapture();
    renderCollection();
    void showLiveCamera(reviewTarget?.instruction || (takingStagingPhoto ? 'Retake the final staging photo.' : 'Capture a new photo.'));
  });
  leaveReview.addEventListener('click', () => {
    if (busy) return;
    exitReviewMode();
    clearPendingCapture();
    renderCollection();
    void showLiveCamera();
  });

  window.addEventListener('pagehide', () => {
    stopCamera();
    takingStagingPhoto = false;
    stagingPhotos = [];
    clearPendingCapture();
    syncCamera();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) void resumeGrantedCamera();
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
      syncCamera();
      historyButton.disabled = false;
      setStatus('Ready. Enable your camera to scan materials.');
      const query = new URLSearchParams(location.search);
      if (query.has('review') && query.has('collection')) {
        try {
          const view = window.WatchtowerResidentActivity;
          const collectionId = query.get('collection');
          const data = await view.request(accessToken, `&collectionId=${encodeURIComponent(collectionId)}`);
          if (version !== sessionVersion) return;
          const entry = data.activity.find((row) => row.kind === 'secondary' && row.status === 'needs_photo' && row.capture_id === query.get('review'));
          const instruction = entry && view.instructions[entry.instruction];
          if (!instruction) throw new Error('This review no longer needs a photo.');
          reviewTarget = { collectionId, captureId: entry.capture_id, instruction };
          leaveReview.hidden = false;
          setStatus(instruction);
          syncCamera();
        } catch (error) {
          if (version !== sessionVersion) return;
          exitReviewMode();
          setStatus(error.message, true);
        }
      }
      void loadReviewActivity(collection.collectionId, $('collection-activity'));
      const refreshUpdates = () => {
        if (document.visibilityState !== 'hidden' && accessToken && collection) {
          void loadReviewActivity(collection.collectionId, $('collection-activity'));
          void refreshActiveCollection();
        }
      };
      setInterval(refreshUpdates, 30_000);
      document.addEventListener('visibilitychange', refreshUpdates);
      document.addEventListener('visibilitychange', resumeGrantedCamera);
      if (window.location.hash === '#collections') {
        setMenuOpen(true);
        historyButton.click();
      } else void resumeGrantedCamera();
      const { data: driver, error: driverError } = await client.from('drivers')
        .select('verification_status').eq('user_id', user.id).maybeSingle();
      if (version === sessionVersion && !driverError) $('driver-mode-link').hidden = driver?.verification_status !== 'verified';
    } catch (error) {
      if (sessionVersion === 0) disableScanner(`Resident scanner could not initialize: ${error.message || 'configuration unavailable.'}`);
      console.error('Resident scanner initialization failed.', error);
    }
  })();
})();
