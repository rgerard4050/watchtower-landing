(async function () {
  const sb = await window.WatchtowerSupabase.getClient();
  const mapView = document.getElementById('mapView');
  const jobView = document.getElementById('jobView');
  const jobCard = document.getElementById('jobCard');
  const stateScreen = document.getElementById('stateScreen');
  const stateText = document.getElementById('stateText');
  const residentContextLink = document.getElementById('residentContextLink');
  const driverContextLink = document.getElementById('driverContextLink');
  const openList = document.getElementById('openList');
  const toast = document.getElementById('toast');
  let accessToken;
  let userId;
  let map;
  let markers = [];
  let camera;
  let jobRevision = 0;
  let pickupSubmission;
  let pickupFrames = [];

  const bountyIcon = L.divIcon({
    className: '',
    html: '<div style="width:18px;height:18px;border-radius:50%;background:#00ff88;border:3px solid #fff;box-shadow:0 0 10px rgba(0,255,136,.8)"></div>',
    iconSize: [18, 18],
  });

  function showToast(message, error = false) {
    toast.textContent = message;
    toast.className = `toast show${error ? ' err' : ''}`;
    setTimeout(() => { toast.className = 'toast'; }, 4500);
  }

  function showBlocked(html) {
    jobRevision += 1;
    stopCamera();
    pickupSubmission = null;
    pickupFrames = [];
    residentContextLink.setAttribute('aria-current', 'page');
    driverContextLink.removeAttribute('aria-current');
    mapView.style.display = 'none';
    jobView.style.display = 'none';
    stateText.innerHTML = html;
    stateScreen.style.display = 'block';
  }

  function escapeHtml(value) {
    const element = document.createElement('div');
    element.textContent = String(value ?? '');
    return element.innerHTML;
  }

  function money(value) {
    return `$${Number(value || 0).toFixed(2)}`;
  }

  async function driverApi(resource, options = {}, fields = {}) {
    const response = await fetch(`/api/driver?${new URLSearchParams({ resource, ...fields })}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error?.message || 'Driver service failed.'), { status: response.status });
    return data;
  }

  function getPosition(required) {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return required ? reject(new Error('Location is unavailable.')) : resolve(null);
      navigator.geolocation.getCurrentPosition(
        resolve,
        (error) => required ? reject(error) : resolve(null),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: required ? 0 : 60000 }
      );
    });
  }

  function distanceMiles(lat1, lng1, lat2, lng2) {
    const radians = (number) => number * Math.PI / 180;
    const dLat = radians(lat2 - lat1);
    const dLng = radians(lng2 - lng1);
    const value = Math.sin(dLat / 2) ** 2
      + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLng / 2) ** 2;
    return 3958.8 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
  }

  function initMap() {
    if (map) return;
    map = L.map('map', { zoomControl: false }).setView([29.1872, -82.1401], 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);
  }

  function renderVerifiedPickups(pickups) {
    const box = document.getElementById('verifiedPickups');
    if (!pickups?.count) {
      box.style.display = 'none';
      return;
    }
    document.getElementById('verifiedPickupsText').textContent = `${pickups.count} verified ${pickups.count === 1 ? 'pickup' : 'pickups'} · pickup evidence is distinct from Active Load custody`;
    box.style.display = 'block';
  }

  function renderActiveLoads(payload) {
    const box = document.getElementById('activeLoads');
    const text = document.getElementById('activeLoadsText');
    const loads = Array.isArray(payload?.loads) ? payload.loads : [];
    if (!loads.length) {
      box.style.display = 'none';
      text.textContent = '';
      return;
    }
    text.textContent = loads.map((load) => {
      const contents = (load.items || []).map((item) => {
        const materials = Array.isArray(item.material_snapshot?.materials)
          ? item.material_snapshot.materials.join(', ') : 'materials unavailable';
        return `${item.material_snapshot?.summary || 'Recorded material'} (${materials})`;
      }).join('; ');
      return `${load.status === 'ACTIVE' ? 'Driver custody' : 'Received at Intake'} · ${contents || 'no linked material items'}`;
    }).join(' | ');
    box.style.display = 'block';
  }

  function showTargetSheet(bounty) {
    const sheet = document.getElementById('targetSheet');
    sheet.innerHTML = `
      <div class="card-top"><div class="card-title">${escapeHtml(bounty.material)}</div><div class="card-value">${money(bounty.estimatedDriverOfferUsd)}<small> EST. DRIVER OFFER</small></div></div>
      ${bounty.residentEvidencePreviewUrl
        ? `<img class="resident-photo" src="${escapeHtml(bounty.residentEvidencePreviewUrl)}" alt="Resident pickup evidence">`
        : '<div class="card-sub">Resident evidence preview unavailable.</div>'}
      <div class="card-sub">Estimate only; not a payment or guaranteed amount.</div>
      <div class="card-sub">${bounty.distanceMiles == null ? 'Distance unavailable' : `${bounty.distanceMiles.toFixed(1)} mi away`}</div>
      <div class="card-sub address-wrap">Pickup location: ${Number(bounty.latitude).toFixed(5)}, ${Number(bounty.longitude).toFixed(5)}</div>
      <button class="btn" id="sheetClaimBtn">CLAIM BOUNTY</button>`;
    sheet.className = 'target-sheet open';
    document.getElementById('sheetClaimBtn').onclick = (event) => claimJob(bounty.jobId, event.currentTarget);
  }

  async function showMap() {
    const revision = ++jobRevision;
    stopCamera();
    pickupSubmission = null;
    pickupFrames = [];
    stateScreen.style.display = 'none';
    jobView.style.display = 'none';
    mapView.style.display = 'block';
    initMap();
    setTimeout(() => map.invalidateSize(), 50);
    markers.forEach((marker) => map.removeLayer(marker));
    markers = [];
    document.getElementById('targetSheet').className = 'target-sheet';

    const [payload, position] = await Promise.all([driverApi('map'), getPosition(false)]);
    if (revision !== jobRevision || !accessToken) return;
    renderVerifiedPickups(payload.verifiedPickups);
    renderActiveLoads(payload.activeLoads);
    (payload.bounties || []).forEach((bounty) => {
      bounty.distanceMiles = position
        ? distanceMiles(position.coords.latitude, position.coords.longitude, bounty.latitude, bounty.longitude)
        : null;
      const marker = L.marker([bounty.latitude, bounty.longitude], { icon: bountyIcon }).addTo(map);
      marker.on('click', () => showTargetSheet(bounty));
      markers.push(marker);
    });
    openList.textContent = payload.bounties?.length
      ? `${payload.bounties.length} available ${payload.bounties.length === 1 ? 'bounty' : 'bounties'} on the map.`
      : 'No open bounties right now. The real map will update when a Resident requests pickup.';
  }

  async function claimJob(jobId, button) {
    button.disabled = true;
    button.textContent = 'CLAIMING…';
    const { error } = await sb.rpc('claim_job', { p_job_id: jobId });
    if (error) {
      showToast(`Claim failed: ${error.message}`, true);
      await showMap();
      return;
    }
    history.replaceState(null, '', `${location.pathname}?job=${jobId}`);
    showToast('Bounty claimed ✓');
    await showCurrentJob(jobId);
  }

  function stopCamera() {
    camera?.close();
    camera = null;
  }

  async function startCamera(button) {
    const video = document.getElementById('webcam');
    if (!video?.isConnected) return;
    stopCamera();
    const current = window.WatchtowerScannerCamera.createSession(video);
    camera = current;
    button.disabled = true;
    try {
      const ready = await current.open();
      if (camera !== current) return;
      if (!ready) throw new Error('No usable pickup camera frame.');
      button.disabled = false;
    } catch (error) {
      if (camera !== current) return;
      button.disabled = false;
      button.textContent = 'RESTART PICKUP CAMERA';
      showToast(error.message, true);
    }
  }

  async function advance(job, button) {
    button.disabled = true;
    const rpcName = job.status === 'CLAIMED' ? 'job_mark_en_route' : 'job_mark_arrived';
    const { error } = await sb.rpc(rpcName, { p_job_id: job.id });
    if (error) showToast(error.message, true);
    await showCurrentJob(job.id);
  }

  async function captureAndVerify(job, button) {
    if (button.disabled) return;
    if (button.textContent === 'RESTART PICKUP CAMERA') {
      button.textContent = pickupFrames.length ? 'CAPTURE DETAIL VIEW' : 'CAPTURE WIDE VIEW';
      await startCamera(button); return;
    }
    const revision = jobRevision;
    button.disabled = true;
    try {
      if (!pickupSubmission) {
        const angle = pickupFrames.length ? 'detail' : 'wide';
        const imageBase64 = camera.capture();
        const position = await getPosition(true);
        if (revision !== jobRevision) return;
        const {latitude,longitude,accuracy:gpsAccuracyM}=position.coords;
        if (!Number.isFinite(latitude)||Math.abs(latitude)>90||!Number.isFinite(longitude)||Math.abs(longitude)>180||!Number.isFinite(gpsAccuracyM)||gpsAccuracyM<=0||gpsAccuracyM>100) throw new Error('Fresh GPS accuracy within 100 m required.');
        const bytes=Uint8Array.from(atob(imageBase64),c=>c.charCodeAt(0));
        const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
        if (revision !== jobRevision) return;
        const captureId=crypto.randomUUID();
        pickupFrames.push({captureId,captureAngle:angle,imageBase64,sha256,objectPath:userId+'/'+job.id+'/'+captureId+'/image.jpg',latitude,longitude,gpsAccuracyM});
        if (angle==='wide') {button.textContent='CAPTURE DETAIL VIEW';showToast('Wide view saved. Move closer for a different detail view.');return;}
        pickupSubmission={jobId:job.id,pickupEvidence:[...pickupFrames]};
      }
      button.textContent='VERIFYING PICKUP';
      const result=await driverApi('verify',{method:'POST',body:JSON.stringify(pickupSubmission)});
      if(revision!==jobRevision)return;
      if(result.job?.job_status!=='PICKUP_VERIFIED')throw new Error('Pickup verification not confirmed.');
      pickupSubmission=null;pickupFrames=[];stopCamera();renderVerifiedPickups(result.verifiedPickups);
      history.replaceState(null,'',location.pathname);showToast('Pickup verified and recorded in your Active Load.');await showMap();
    } catch(error) {
      if(revision!==jobRevision)return;
      showToast(error.message,true);
      if(error.status===401||error.status===403){showBlocked('Your Driver session ended or access changed. <a href="/resident.html">Return to Resident Home</a>.');return;}
      if([409,422].includes(error.status)||!pickupSubmission){pickupSubmission=null;pickupFrames=[];button.textContent='RETAKE WIDE VIEW';}
      else button.textContent='RETRY SAME PICKUP EVIDENCE';
    } finally {if(revision===jobRevision)button.disabled=false;}
  }

  function renderEvidence(root, result) {
    const title = document.createElement('h3');
    title.textContent = 'Resident collection evidence';
    root.replaceChildren(title);
    const details = document.createElement('p');
    details.textContent = `${result.itemCount} recorded items · Collection ${result.collectionId}`;
    root.append(details);
    const photo = (src, alt) => {
      if (!src) return;
      const img = document.createElement('img');
      img.className = 'resident-photo';
      img.alt = alt;
      img.src = src;
      img.referrerPolicy = 'no-referrer';
      root.append(img);
    };
    photo(result.stagingPhoto, 'Resident staging photo');
    for (const item of result.items) {
      const label = document.createElement('p');
      label.textContent = item.summary;
      root.append(label);
      item.photos.forEach((url) => photo(url, 'Original evidence: ' + item.summary));
    }
  }

  async function showCurrentJob(requestedJobId) {
    const revision = ++jobRevision;
    stopCamera();
    pickupSubmission = null;
    pickupFrames = [];
    let query = sb.from('jobs').select('id,scan_id,driver_id,status,claimed_at,en_route_at,arrived_at,pickup_verified_at');
    query = requestedJobId
      ? query.eq('id', requestedJobId)
      : query.eq('driver_id', userId).in('status', ['CLAIMED', 'EN_ROUTE', 'ARRIVED']).order('created_at', { ascending: false }).limit(1);
    const { data: rows, error } = await query;
    if (jobRevision !== revision) return;
    const job = Array.isArray(rows) ? rows[0] : rows;
    if (error || !job || job.driver_id !== userId || job.status === 'PICKUP_VERIFIED') return showMap();

    mapView.style.display = 'none';
    jobView.style.display = 'block';
    const labels = { CLAIMED: 'CLAIMED', EN_ROUTE: 'EN ROUTE', ARRIVED: 'ARRIVED · VERIFY PICKUP' };
    const action = job.status === 'CLAIMED'
      ? '<button class="btn" id="jobAction">I\'M ON MY WAY</button>'
      : job.status === 'EN_ROUTE'
        ? '<button class="btn" id="jobAction">I\'VE ARRIVED</button>'
        : '<div id="videoWrap"><video id="webcam" autoplay playsinline muted></video></div><button class="btn" id="jobAction" disabled>CAPTURE WIDE VIEW</button>';
    jobCard.innerHTML = `<div class="card active"><span class="status-pill">${labels[job.status]}</span><div class="card-title">Job #${escapeHtml(job.id)}</div><section id="jobEvidence" aria-live="polite"></section>${action}<button class="btn secondary" id="backToMapBtn">VIEW MAP</button></div>`;
    document.getElementById('backToMapBtn').onclick = () => {
      history.replaceState(null, '', location.pathname);
      showMap().catch((mapError) => showToast(mapError.message, true));
    };
    const button = document.getElementById('jobAction');
    button.onclick = (event) => job.status === 'ARRIVED'
      ? captureAndVerify(job, event.currentTarget)
      : advance(job, event.currentTarget);
    const evidence = document.getElementById('jobEvidence');
    evidence.textContent = 'Loading the assigned collection evidence...';
    try {
      const result = await driverApi('evidence', {}, { jobId: job.id });
      if (revision !== jobRevision || !evidence.isConnected) return;
      renderEvidence(evidence, result);
      if (job.status === 'ARRIVED' && result.ready) await startCamera(button);
      else if (job.status === 'ARRIVED') button.textContent = 'COLLECTION EVIDENCE NEEDS REVIEW';
    } catch (failure) {
      if (revision !== jobRevision || !evidence.isConnected) return;
      evidence.textContent = failure.message;
    }
  }

  async function init() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) {
      return showBlocked('Sign in before entering Driver mode. <a href="/?return=driver#resident-sign-in">Sign in</a>.');
    }
    accessToken = session.access_token;
    userId = session.user.id;
    sb.auth.onAuthStateChange?.((_event, updated) => {
      if (updated?.user?.id === userId) accessToken = updated.access_token;
      else {
        accessToken = null;
        showBlocked('Sign in again before entering Driver mode. <a href="/resident.html">Resident Home</a>.');
      }
    });
    const { data: driver } = await sb.from('drivers').select('verification_status').eq('user_id', userId).maybeSingle();
    if (!driver || driver.verification_status !== 'verified') {
      return showBlocked('Driver mode requires verified Driver privilege. <a href="resident.html">Return to Resident Home</a>.');
    }
    residentContextLink.removeAttribute('aria-current');
    driverContextLink.setAttribute('aria-current', 'page');
    const requested = Number(new URLSearchParams(location.search).get('job')) || null;
    await showCurrentJob(requested);
    setInterval(() => {
      if (mapView.style.display !== 'none') showMap().catch((error) => showToast(error.message, true));
    }, 20000);
  }

  window.addEventListener('pagehide', stopCamera);
  init().catch((error) => showBlocked(escapeHtml(error.message || 'Driver mode failed to load.')));
})().catch((error) => {
  console.error('Driver configuration failed:', error);
  const stateText = document.getElementById('stateText');
  if (stateText) stateText.textContent = 'Driver configuration is unavailable.';
});
