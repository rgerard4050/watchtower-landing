(() => {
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

  window.WatchtowerScannerCamera = Object.freeze({
    waitForFrame(video, isPlayable, signal) {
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
    },
    toJpeg(source, quality) {
      const width = source.videoWidth || source.naturalWidth || source.width;
      const height = source.videoHeight || source.naturalHeight || source.height;
      if (!width || !height) throw new Error('The camera or image is not ready.');
      return toJpeg(source, width, height, 1600, quality);
    },
  });
})();
