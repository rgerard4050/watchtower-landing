(() => {
  const form = document.getElementById('commercialInquiry');
  const button = form.querySelector('button[type="submit"]');
  const status = document.getElementById('commercialInquiryStatus');
  let previous;

  fetch(form.action, { method: 'HEAD', cache: 'no-store' })
    .then((response) => { form.hidden = response.status !== 204; })
    .catch(() => {});

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled || !form.reportValidity()) return;
    const fields = Object.fromEntries(new FormData(form));
    const fingerprint = JSON.stringify(fields);
    if (previous?.fingerprint !== fingerprint) {
      previous = { fingerprint, requestId: crypto.randomUUID() };
    }
    button.disabled = true;
    status.className = 'msg';
    status.textContent = 'Sending your inquiry…';
    try {
      const response = await fetch('/api/business-inquiry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...fields, requestId: previous.requestId }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.received !== true) {
        throw new Error(result.error || 'Could not send your inquiry. Try again or use the contact email below.');
      }
      form.reset();
      previous = undefined;
      window.WatchtowerMetrics?.track('generate_lead');
      status.className = 'msg ok';
      status.textContent = 'Your inquiry was received. We’ll reply to your business email.';
    } catch (error) {
      status.className = 'msg error';
      status.textContent = error instanceof TypeError
        ? 'Could not send your inquiry. Try again or use the contact email below.'
        : error.message;
    } finally {
      button.disabled = false;
    }
  });
})();
