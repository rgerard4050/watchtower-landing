(() => {
  const tabs = document.getElementById('operator-tabs');
  const panel = document.getElementById('operator-panel');
  const status = document.getElementById('operator-status');
  let revision = 0;
  const reviewDecisions = {
    approve: 'Approve evidence',
    reject: 'Reject',
    hold: 'Hold',
    request_evidence: 'Request additional evidence',
    request_valuation: 'Request valuation review',
    flag_duplicate: 'Flag potential duplicate',
    flag_safety: 'Flag safety concern',
  };
  const unavailable = {
    intake: 'Intake is unavailable in this release. Verified intake and processing are downstream of Active Load.',
    nodes: 'No verified node operations source is connected to this terminal.',
    dispatch: 'Manifest, dispatch run, and stop data are unavailable in staging.',
    cashier: 'Money movement is disabled. Verified settlement has not been enabled.',
    ledger: 'An authoritative USD recovery ledger is unavailable.',
  };

  function label(root, tag, value) {
    const node = document.createElement(tag);
    node.textContent = value;
    root.append(node);
    return node;
  }

  async function request(action, params = {}) {
    const { data } = await window.watchtowerAuth.auth.getSession();
    if (!data?.session) throw new Error('Sign in again to access Operator data.');
    const response = await fetch('/api/marketplace?resource=recovery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session.access_token },
      body: JSON.stringify({ action, ...params }),
    });
    const dataResponse = await response.json().catch(() => null);
    if (!response.ok || !dataResponse) throw new Error(response.status === 401
      ? 'Sign in again to access Operator data.'
      : dataResponse?.error || 'This recovery data is unavailable.');
    return dataResponse;
  }

  function appendPhoto(target, source, alt) {
    if (!source) return;
    const img = document.createElement('img');
    img.src = source;
    img.alt = alt;
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    target.append(img);
  }

  const money = (value) => value == null ? 'Unavailable' : '$' + Number(value).toFixed(2);

  function reviewForm(card, detail, active) {
    label(card, 'h3', 'Operator review');
    if (!Array.isArray(detail.reviews)) {
      label(card, 'p', 'Review recording is unavailable.');
      return;
    }
    const form = label(card, 'form', '');
    const decision = label(label(form, 'label', 'Decision '), 'select', '');
    for (const [value, title] of Object.entries(reviewDecisions)) {
      const option = label(decision, 'option', title);
      option.value = value;
      option.disabled = value === 'approve' && !detail.finalPhoto;
    }
    const reason = label(label(form, 'label', 'Reason '), 'textarea', '');
    reason.required = true;
    reason.maxLength = 1000;
    const confirmation = label(form, 'label', '');
    const reviewed = label(confirmation, 'input', '');
    reviewed.type = 'checkbox';
    reviewed.disabled = !detail.finalPhoto;
    confirmation.append(' I reviewed the final staging photo. ');
    const save = label(form, 'button', 'Record decision');
    save.type = 'submit';
    let submission;
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (save.disabled) return;
      if (!reason.value.trim() || (decision.value === 'approve' && !reviewed.checked)) {
        status.textContent = 'Enter a reason and review the final photo before approving.';
        return;
      }
      const fields = { collectionId: detail.collectionId, decision: decision.value, reason: reason.value.trim(), finalPhotoReviewed: reviewed.checked };
      const fingerprint = JSON.stringify(fields);
      if (submission?.fingerprint !== fingerprint) submission = { fingerprint, requestId: crypto.randomUUID() };
      save.disabled = true;
      try {
        await request('record_review', { ...fields, requestId: submission.requestId });
        if (active === revision) await showDetail(detail.collectionId);
      } catch (error) {
        if (active === revision) status.textContent = error.message;
      } finally {
        save.disabled = false;
      }
    });
    label(card, 'h3', 'Review history');
    for (const review of detail.reviews) {
      label(card, 'p', [reviewDecisions[review.decision], review.reason, review.operator_user_id, review.created_at].filter(Boolean).join(' | '));
    }
  }

  async function showDetail(collectionId) {
    const active = ++revision;
    panel.replaceChildren();
    status.textContent = 'Loading private collection...';
    try {
      const detail = await request('detail', { collectionId });
      if (active !== revision) return;
      status.textContent = '';
      const card = label(panel, 'section', '');
      label(card, 'h2', 'Locked collection');
      label(card, 'p', 'Collection ' + detail.collectionId);
      label(card, 'p', 'Resident record ' + detail.residentId);
      label(card, 'p', detail.itemCount + ' accepted items');
      label(card, 'p', 'Estimated gross ' + money(detail.estimate?.estimated_total_high_usd));
      label(card, 'p', 'Estimated Resident offer ' + money(detail.estimate?.resident_offer_usd));
      label(card, 'p', 'Estimated Driver share ' + money(detail.estimate?.driver_offer_usd));
      label(card, 'p', 'Estimated company allocation ' + money(detail.estimate?.watchtower_share_usd));
      label(card, 'p', 'Funding ' + detail.fundingStatus);
      label(card, 'h3', 'Final staging photo');
      appendPhoto(card, detail.finalPhoto, 'Final staged collection');
      if (!detail.finalPhoto) label(card, 'p', 'Final staging photo unavailable.');
      for (const item of detail.items) {
        const row = label(card, 'article', '');
        label(row, 'h3', item.summary);
        label(row, 'p', 'Recorded gross high estimate ' + money(item.estimatedGrossHigh));
        if (item.valuationEvidence) label(row, 'p', item.valuationEvidence);
        appendPhoto(row, item.photo, 'Private material evidence');
        appendPhoto(row, item.additionalPhoto, 'Additional asset view');
      }
      reviewForm(card, detail, active);
      label(card, 'h3', 'Routing history');
      for (const event of detail.events) label(card, 'p', [event.routing_action || event.event_type, event.routing_reason, event.created_at].filter(Boolean).join(' | '));
      const back = label(card, 'button', 'Back to review queue');
      back.addEventListener('click', () => void show('queue'));
    } catch (error) {
      if (active === revision) status.textContent = error.message;
    }
  }

  async function show(view) {
    const active = ++revision;
    panel.replaceChildren();
    for (const button of tabs.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.view === view));
    if (unavailable[view]) {
      status.textContent = unavailable[view];
      return;
    }
    status.textContent = 'Loading authorized records...';
    try {
      const data = await request(view === 'queue' ? 'list' : 'jobs');
      if (active !== revision) return;
      const records = view === 'queue' ? data.collections : data.jobs;
      status.textContent = records.length ? '' : 'No records returned.';
      label(panel, 'h2', view === 'queue' ? 'Private collections awaiting review' : 'Recovery jobs');
      for (const record of records) {
        const row = label(panel, 'article', '');
        label(row, 'p', record.id + ' | ' + new Date(record.created_at).toLocaleString());
        if (view === 'queue') {
          const button = label(row, 'button', 'Review ' + record.item_count + ' materials');
          button.addEventListener('click', () => void showDetail(record.id));
        } else label(row, 'p', record.status);
      }
    } catch (error) {
      if (active === revision) status.textContent = error.message;
    }
  }

  window.watchtowerOperatorReady?.then((ready) => {
    if (!ready) return;
    document.getElementById('operator-identity').textContent = window.watchtowerOperatorIdentity.email || 'Verified Operator';
    document.getElementById('sign-out').addEventListener('click', window.watchtowerSignOut);
    const operatorId = window.watchtowerOperatorIdentity.id;
    window.watchtowerAuth.auth.onAuthStateChange((_event, session) => {
      if (session?.user?.id === operatorId) return;
      revision += 1;
      panel.replaceChildren();
      tabs.hidden = true;
      status.textContent = 'Sign in again to access Operator data.';
    });
    tabs.addEventListener('click', (event) => {
      if (event.target.dataset.view) void show(event.target.dataset.view);
    });
    void show(new URLSearchParams(location.search).get('view') === 'bounties' ? 'bounties' : 'queue');
  });
})();
