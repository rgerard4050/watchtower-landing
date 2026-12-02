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
  let mediaStream;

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

  async function driverApi(resource, options = {}) {
    const response = await fetch(`/api/driver?resource=${encodeURIComponent(resource)}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error?.message || 'Driver service failed.');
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

  function renderActiveLoad(load) {
    const box = document.getElementById('activeLoad');
    if (!load?.count) {
      box.style.display = 'none';
      return;
    }
    document.getElementById('activeLoadText').textContent = `${load.count} ${load.count === 1 ? 'pickup' : 'pickups'} · ${money(load.estimatedDriverOfferUsd)} estimated Driver offer · not payment`;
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
    stopCamera();
    stateScreen.style.display = 'none';
    jobView.style.display = 'none';
    mapView.style.display = 'block';
    initMap();
    setTimeout(() => map.invalidateSize(), 50);
    markers.forEach((marker) => map.removeLayer(marker));
    markers = [];
    document.getElementById('targetSheet').className = 'target-sheet';

    const [payload, position] = await Promise.all([driverApi('map'), getPosition(false)]);
    renderActiveLoad(payload.activeLoad);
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
    if (mediaStream) mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }

  async function startCamera() {
    const video = document.getElementById('webcam');
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      video.srcObject = mediaStream;
    } catch {
      showToast('Camera access is required to verify pickup.', true);
    }
  }

  async function advance(job, button) {
    button.disabled = true;
    const rpcName = job.status === 'CLAIMED' ? 'job_mark_en_route' : 'job_mark_arrived';
    const { error } = await sb.rpc(rpcName, { p_job_id: job.id });
    if (error) showToast(error.message, true);
    await showCurrentJob(job.id);
  }

  let pickupFrames = [];
  async function captureAndVerify(job, button) {
    const video = document.getElementById('webcam');
    if (!video?.videoWidth) return showToast('Camera is not ready yet.', true);
    button.disabled = true;
    try {
      const angle = pickupFrames.length ? 'detail' : 'wide';
      const imageBase64 = window.WatchtowerScannerCamera.toJpeg(video, 0.82);
      const position = await getPosition(true);
      const { latitude, longitude, accuracy: gpsAccuracyM } = position.coords;
      if (!Number.isFinite(latitude) || Math.abs(latitude)>90 || !Number.isFinite(longitude) || Math.abs(longitude)>180 || !Number.isFinite(gpsAccuracyM) || gpsAccuracyM<=0 || gpsAccuracyM>100) throw new Error('Fresh GPS accuracy within 100 m required.');
      const bytes = Uint8Array.from(atob(imageBase64), c=>c.charCodeAt(0));
      const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)), b=>b.toString(16).padStart(2,'0')).join('');
      const captureId = crypto.randomUUID();
      pickupFrames.push({captureId,captureAngle:angle,imageBase64,sha256,objectPath:`${userId}/${job.id}/${captureId}/image.jpg`,latitude,longitude,gpsAccuracyM});
      if (angle==='wide') {
        button.textContent='CAPTURE DETAIL VIEW';
        showToast('Wide view saved. Move closer for a different detail view.');
        return;
      }
      button.textContent='VERIFYING…';
      const result = await driverApi('verify',{method:'POST',body:JSON.stringify({jobId:job.id,pickupEvidence:pickupFrames})});
      if (result.job?.job_status!=='PICKUP_VERIFIED') throw new Error('Pickup verification not confirmed.');
      pickupFrames=[];
      stopCamera();
      renderActiveLoad(result.activeLoad);
      history.replaceState(null,'',location.pathname);
      showToast('Pickup verified and added to Active Load ✓');
      await showMap();
    } catch(error) {
      pickupFrames=[];
      button.textContent='RETAKE WIDE VIEW';
      showToast(error.message,true);
    } finally { button.disabled=false; }
  }

  async function showCurrentJob(requestedJobId) {
    pickupFrames = [];
    stopCamera();
    let query = sb.from('jobs').select('id,scan_id,driver_id,status,claimed_at,en_route_at,arrived_at,pickup_verified_at');
    query = requestedJobId
      ? query.eq('id', requestedJobId)
      : query.eq('driver_id', userId).in('status', ['CLAIMED', 'EN_ROUTE', 'ARRIVED']).order('created_at', { ascending: false }).limit(1);
    const { data: rows, error } = await query;
    const job = Array.isArray(rows) ? rows[0] : rows;
    if (error || !job || job.driver_id !== userId || job.status === 'PICKUP_VERIFIED') return showMap();

    mapView.style.display = 'none';
    jobView.style.display = 'block';
    const labels = { CLAIMED: 'CLAIMED', EN_ROUTE: 'EN ROUTE', ARRIVED: 'ARRIVED · VERIFY PICKUP' };
    const action = job.status === 'CLAIMED'
      ? '<button class="btn" id="jobAction">I\'M ON MY WAY</button>'
      : job.status === 'EN_ROUTE'
        ? '<button class="btn" id="jobAction">I\'VE ARRIVED</button>'
        : '<div id="videoWrap"><video id="webcam" autoplay playsinline muted></video></div><button class="btn" id="jobAction">CAPTURE WIDE VIEW</button>';
    jobCard.innerHTML = `<div class="card active"><span class="status-pill">${labels[job.status]}</span><div class="card-title">Job #${job.id}</div>${action}<button class="btn secondary" id="backToMapBtn">VIEW MAP</button></div>`;
    document.getElementById('backToMapBtn').onclick = () => {
      history.replaceState(null, '', location.pathname);
      showMap().catch((mapError) => showToast(mapError.message, true));
    };
    document.getElementById('jobAction').onclick = (event) => job.status === 'ARRIVED'
      ? captureAndVerify(job, event.currentTarget)
      : advance(job, event.currentTarget);
    if (job.status === 'ARRIVED') await startCamera();
  }

  async function init() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) {
      const next = encodeURIComponent(location.href);
      return showBlocked(`Sign in before entering Driver mode. <a href="index.html?next=${next}">Sign in</a>.`);
    }
    accessToken = session.access_token;
    userId = session.user.id;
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

  init().catch((error) => showBlocked(escapeHtml(error.message || 'Driver mode failed to load.')));
})().catch((error) => {
  console.error('Driver configuration failed:', error);
  const stateText = document.getElementById('stateText');
  if (stateText) stateText.textContent = 'Driver configuration is unavailable.';
});
