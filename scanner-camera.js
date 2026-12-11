(() => {
  function openStream() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access is not available in this browser.');
    return navigator.mediaDevices.getUserMedia({ video: {
      facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 },
    }, audio: false });
  }

  function stopStream(video, stream) {
    if (video.srcObject === stream) video.srcObject = null;
    stream?.getTracks().forEach((track) => track.stop());
  }

  function hasLiveFrame(video, stream) {
    const track = stream?.getVideoTracks()[0];
    return track?.readyState === 'live' && track.enabled && !track.muted && video.srcObject === stream
      && !video.paused && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
  }

  function supportsTorch(stream) {
    const track = stream?.getVideoTracks()[0];
    return track?.getCapabilities?.().torch === true;
  }

  async function setTorch(stream, enabled) {
    const track = stream?.getVideoTracks()[0];
    if (!track || !supportsTorch(stream)) return false;
    await track.applyConstraints({ advanced: [{ torch: Boolean(enabled) }] });
    return true;
  }

  function toJpeg(source, width, height, maxEdge = 1600, quality = 0.82) {
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Photo processing is unavailable in this browser.');
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    if (!base64 || Math.floor(base64.length * 3 / 4) > 3 * 1024 * 1024) {
      throw new Error('This photo is too large to process. Choose a smaller image.');
    }
    return base64;
  }

  function waitForFrame(video, isPlayable, signal) {
      return new Promise((resolve, reject) => {
        let frame;
        let finished = false;
        const events = ['loadeddata', 'playing', 'timeupdate'];
        const timeout = setTimeout(() => finish(new Error('No usable live camera frame.')), 6500);
        const abort = () => finish(signal.reason);
        function finish(error) {
          if (finished) return;
          finished = true;
          clearTimeout(timeout);
          signal.removeEventListener('abort', abort);
          for (const event of events) video.removeEventListener(event, check);
          if (frame != null) video.cancelVideoFrameCallback?.(frame);
          if (error) reject(error);
          else resolve();
        }
        function check() {
          if (isPlayable()) finish();
          else if (!finished && video.requestVideoFrameCallback) frame = video.requestVideoFrameCallback(check);
        }
        if (signal.aborted) return abort();
        signal.addEventListener('abort', abort, { once: true });
        video.play().then(() => {
          if (finished) return;
          if (video.requestVideoFrameCallback) frame = video.requestVideoFrameCallback(check);
          else {
            for (const event of events) video.addEventListener(event, check);
            check();
          }
        }, finish);
      });
  }

  function encodePhoto(source, quality) {
      const width = source.videoWidth || source.naturalWidth || source.width;
      const height = source.videoHeight || source.naturalHeight || source.height;
      if (!width || !height) throw new Error('The camera or image is not ready.');
      return toJpeg(source, width, height, 1600, quality);
  }

  function createSession(video) {
    let stream;
    let pending;
    let ready = false;
    function close() {
      pending?.abort();
      pending = null;
      ready = false;
      stopStream(video, stream);
      stream = null;
    }
    return {
      async open() {
        close();
        const operation = new AbortController();
        pending = operation;
        try {
          const granted = await openStream();
          if (operation.signal.aborted) {
            stopStream(video, granted);
            return false;
          }
          stream = granted;
          video.srcObject = granted;
          await waitForFrame(video, () => hasLiveFrame(video, granted), operation.signal);
          if (pending !== operation || operation.signal.aborted) return false;
          ready = hasLiveFrame(video, granted);
          return ready;
        } catch (error) {
          if (operation.signal.aborted) return false;
          close();
          throw error;
        } finally {
          if (pending === operation) pending = null;
        }
      },
      capture() {
        if (!ready || !hasLiveFrame(video, stream)) throw new Error('Wait for a usable live camera frame.');
        return encodePhoto(video, 0.82);
      },
      close,
    };
  }

  window.WatchtowerScannerCamera = Object.freeze({
    openStream, stopStream, hasLiveFrame, supportsTorch, setTorch, waitForFrame, toJpeg: encodePhoto, createSession,
  });
})();
