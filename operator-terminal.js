(() => {
  const tabs = document.getElementById('operator-tabs');
  const panel = document.getElementById('operator-panel');
  const status = document.getElementById('operator-status');
  let revision = 0;
  let inspectionCamera;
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
    intake: 'Manual Intake editing is unavailable. Authoritative receipts created from verified Active Loads are visible in Active Loads.',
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

  function closeInspection() {
    inspectionCamera?.close();
    inspectionCamera = null;
  }

  function clearPanel() {
    closeInspection();
    panel.replaceChildren();
  }

  async function operatorRequest(path, payload) {
    const { data } = await window.watchtowerAuth.auth.getSession();
    if (!data?.session) throw new Error('Sign in again to access Operator data.');
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session.access_token },
      body: JSON.stringify(payload),
    });
    const dataResponse = await response.json().catch(() => null);
    if (!response.ok || !dataResponse) throw new Error(response.status === 401
      ? 'Sign in again to access Operator data.'
      : dataResponse?.error || 'This recovery data is unavailable.');
    return dataResponse;
  }

  function request(action, params = {}, resource = 'recovery') {
    return operatorRequest('/api/marketplace?resource=' + resource, { action, ...params });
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

  function manualQuoteForm(root, detail, itemId, active) {
    const form = label(root, 'form', '');
    label(form, 'h3', 'Record a verified quotation');
    const gradeMaterial = label(label(form, 'label', 'Material '), 'select', '');
    gradeMaterial.name = 'materialId';
    for (const material of detail.allowedMaterials) gradeMaterial.add(new Option(material.replaceAll('_',' '), material));
    const inputs = [
      ['buyerName','Buyer'],['facility','Facility'],['tradeGrade','Verified grade'],['quoteEvidence','Quote document reference'],
      ['effectiveAt','Quote effective date and time','datetime-local'],['expiresAt','Quote expiration date and time','datetime-local'],
      ['pricePerLb','USD per pound','number'],['minWeightLb','Minimum payable pounds','number'],['maxWeightLb','Maximum payable pounds','number'],
      ['weightLb','Verified weight in pounds','number'],['nonPayablePercent','Non-payable percentage','number'],['scaleEvidence','Scale ticket reference'],
      ['costEvidence','Recovery cost worksheet reference'],['processingCostCents','Processing cost in cents','number'],
      ['transportCostCents','Transport cost in cents','number'],['additionalCostCents','Additional cost in cents','number'],
      ['minimumContributionCents','Required contribution in cents','number'],['reason','Review reason'],
    ];
    for (const [name, caption, type] of inputs) {
      const input = label(label(form, 'label', `${caption} `), 'input', '');
      input.name = name; input.type = type || 'text'; input.required = true;
      if (type === 'number') { input.min = '0'; input.step = 'any'; }
      else if (!type) input.maxLength = 300;
    }
    const weightBasis = label(label(form, 'label', 'Measurement source '), 'select', '');
    weightBasis.name = 'weightBasis';
    weightBasis.add(new Option('Verified scale','verified_scale'));
    weightBasis.add(new Option('Verified buyer scale','verified_buyer_scale'));
    for (const [name, caption] of [['confirmedQuote','I verified the buyer quotation and supporting records'],
      ['safetyConfirmed','I confirmed handling and preparation requirements'],['specialistConfirmed','Specialist clearance is documented']]) {
      const check = label(label(form,'label',`${caption} `),'input','');
      check.name = name; check.type = 'checkbox'; check.required = name !== 'specialistConfirmed';
    }
    const submit = label(form,'button','Preview valuation');
    const feedback = label(form,'p',''); feedback.setAttribute('role','status');
    let pending;
    let edits = 0;
    form.addEventListener('input', () => { edits += 1; pending = null; submit.textContent = 'Preview valuation'; });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      const submittedEdits = edits;
      submit.disabled = true;
      try {
        if (!pending) {
          const quote = Object.fromEntries(new FormData(form));
          for (const [name,,type] of inputs) {
            if (type === 'number') quote[name] = Number(quote[name]);
            if (type === 'datetime-local') quote[name] = new Date(quote[name]).toISOString();
          }
          for (const field of ['confirmedQuote','safetyConfirmed','specialistConfirmed']) quote[field] = quote[field] === 'on';
          const reason = quote.reason; delete quote.reason;
          const requestId = crypto.randomUUID();
          const result = await request('preview_manual_revaluation', { itemId, requestId, quote }, 'valuation');
          if (active !== revision || submittedEdits !== edits) return;
          pending = { itemId, requestId, quote, reason, expectedVersion: result.expectedVersion };
          feedback.textContent = `Estimated Resident offer ${money(result.offer.residentHighUsd)}. Review the original evidence before confirming.`;
          submit.textContent = 'Confirm and record valuation';
        } else {
          await request('record_manual_revaluation', pending, 'valuation');
          if (active !== revision) return;
          feedback.textContent = 'Valuation recorded.';
          submit.hidden = true;
        }
      } catch (error) {
        if (active === revision) feedback.textContent = error.message;
      } finally { submit.disabled = false; }
    });
  }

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
    clearPanel();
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
      if (detail.verification) {
        const report = label(card, 'section', '');
        label(report, 'h3', detail.verification.visuallyMatched ? 'Staging evidence matched' : 'Staging evidence needs attention');
        const assetLabels = new Map(detail.items.map(({ id, summary }) => [id, summary]));
        for (const row of detail.verification.items) {
          label(report, 'p', `${assetLabels.get(row.assetId) || 'Recorded item'} · ${row.outcome.replaceAll('_', ' ')}`);
        }
        for (const finding of detail.verification.findings) label(report, 'p', finding.replaceAll('_', ' '));
        for (const { url } of detail.verification.photos) appendPhoto(report, url, 'Staging verification evidence');
      }
      for (const item of detail.items) {
        const row = label(card, 'article', '');
        label(row, 'h3', item.summary);
        label(row, 'p', 'Recorded gross high estimate ' + money(item.estimatedGrossHigh));
        if (item.valuationEvidence) label(row, 'p', item.valuationEvidence);
        appendPhoto(row, item.photo, 'Private material evidence');
        appendPhoto(row, item.additionalPhoto, 'Additional asset view');
      }
      if (!detail.verification?.visuallyMatched) reviewForm(card, detail, active);
      label(card, 'h3', 'Routing history');
      for (const event of detail.events) label(card, 'p', [event.routing_action || event.event_type, event.routing_reason, event.created_at].filter(Boolean).join(' | '));
      const back = label(card, 'button', 'Back to review queue');
      back.addEventListener('click', () => void show('queue'));
    } catch (error) {
      if (active === revision) status.textContent = error.message;
    }
  }

  function recoveryPreparation(root, detail, itemId, active) {
    const section = label(root, 'section', '');
    label(section, 'h3', 'Private recovery preparation');
    label(section, 'p', 'Plan the next commercial action without authorizing a valuation, collection staging, pickup or payment.');
    const history = label(section, 'div', '');
    const feedback = label(section, 'p', '');
    feedback.setAttribute('role', 'status');
    const form = label(section, 'form', '');
    const pathway = label(label(form, 'label', 'Recovery pathway '), 'select', '');
    const pathways = {hold:'Hold for review',whole_asset_resale:'Whole asset resale',parts_recovery:'Parts recovery',material_recycling:'Material recycling',specialist_review:'Specialist review'};
    for (const [value,caption] of Object.entries(pathways)) pathway.add(new Option(caption,value));
    const controls = {};
    for (const [key,caption,max] of [
      ['buyerProspect','Buyer prospects',500],['evidenceNeeded','Outstanding evidence',2000],
      ['commercialNotes','Commercial assumptions (unverified)',2000],['nextAction','Next action',1000],
    ]) {
      const field = label(label(form,'label',caption+' '),'textarea','');
      field.maxLength = max; field.rows = 3; field.required = key === 'nextAction'; controls[key] = field;
    }
    const identity = detail.assessment?.identification || {};
    controls.evidenceNeeded.value = (identity.evidenceRequired || []).map(value=>value.replaceAll('_',' ')).join(', ').slice(0,2000);
    if (identity.safetyHold) pathway.value = 'specialist_review';
    const save = label(form,'button','Save private recovery plan'); save.type='submit'; save.disabled=true;
    const refresh = label(section,'button','Reload recovery history'); refresh.type='button';
    let pending = null, busy = false, loaded = false, generation = 0;
    function showHistory(plans) {
      history.replaceChildren();
      if (!plans.length) label(history,'p','No private recovery plans recorded.');
      for (const plan of plans) {
        const row = label(history,'article','');
        label(row,'h4',pathways[plan.pathway] || 'Recorded recovery plan');
        label(row,'p',new Date(plan.created_at).toLocaleString()+' | Collection version '+plan.collection_version);
        for (const [caption,value] of [['Buyer prospects',plan.buyer_prospect],['Outstanding evidence',plan.evidence_needed],['Commercial assumptions',plan.commercial_notes],['Next action',plan.next_action]]) {
          if(value) label(row,'p',caption+': '+value);
        }
      }
    }
    async function load() {
      if(busy || active!==revision)return;
      busy=true; save.disabled=refresh.disabled=true;
      try {
        const data = await request('read_recovery_plans',{itemId},'valuation');
        if(active!==revision)return;
        if(!Array.isArray(data.plans))throw new Error('Recovery history unavailable.');
        showHistory(data.plans); loaded=true;
        feedback.textContent='Private history loaded.';
      } catch(error) {
        if(active===revision){loaded=false; feedback.textContent=error.message;}
      } finally {
        busy=false; refresh.disabled=false;
        save.disabled=!loaded || !Number.isSafeInteger(detail.expectedVersion);
      }
    }
    refresh.addEventListener('click',()=>void load());
    form.addEventListener('input',()=>{generation++;pending=null;feedback.textContent='';});
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      if(busy || !loaded || save.disabled || active!==revision || !controls.nextAction.value.trim())return;
      const submitted=generation;
      pending ??= {itemId,requestId:crypto.randomUUID(),expectedVersion:detail.expectedVersion,pathway:pathway.value,
        ...Object.fromEntries(Object.entries(controls).map(([key,field])=>[key,field.value.trim()]))};
      busy=true; save.disabled=refresh.disabled=true;
      for(const field of [pathway,...Object.values(controls)])field.disabled=true;
      try {
        const result=await request('record_recovery_plan',pending,'valuation');
        if(active!==revision || submitted!==generation)return;
        if(!result.plan || result.plan.request_id!==pending.requestId)throw new Error('Recovery plan storage was not confirmed.');
        pending=null;
        controls.nextAction.value='';
        const data=await request('read_recovery_plans',{itemId},'valuation');
        if(active!==revision)return;
        if(!Array.isArray(data.plans))throw new Error('Plan recorded; reload history to verify.');
        showHistory(data.plans);
        feedback.textContent='Private recovery plan recorded. No offer, pickup or payment authorized.';
      } catch(error) {
        if(active===revision)feedback.textContent=error.message;
      } finally {
        busy=false; save.disabled=refresh.disabled=false;
        for(const field of [pathway,...Object.values(controls)])field.disabled=false;
      }
    });
    void load();
  }

  async function showValuation(itemId) {
    const active = ++revision;
    clearPanel();
    status.textContent = 'Loading asset evidence...';
    try {
      const detail = await request('preview_revaluation', { itemId }, 'valuation');
      if (active !== revision) return;
      status.textContent = '';
      label(panel, 'h2', detail.summary);
      appendPhoto(panel, detail.photo, 'Saved material evidence');
      appendPhoto(panel, detail.additionalPhoto, 'Additional material evidence');
      if (detail.assessment) {
        const assessment = detail.assessment;
        const identity = assessment.identification || {};
        const report = label(panel, 'section', '');
        label(report, 'h3', 'Asset assessment');
        label(report, 'p', [identity.manufacturer, identity.modelNumber, identity.objectName].filter(Boolean).join(' / ') || 'Identity requires confirmation.');
        if (identity.visibleCondition) label(report, 'p', identity.visibleCondition);
        if (identity.completeness) label(report, 'p', identity.completeness);
        if (identity.safetyHold) label(report, 'p', 'Safety hold: specialist handling review required.');
        for (const evidence of identity.evidenceRequired || []) label(report, 'p', 'Evidence needed: ' + evidence.replaceAll('_', ' '));
        if (assessment.recommendation) label(report, 'p', assessment.recommendation);
        if (!assessment.pricing) label(report, 'p', 'Pricing pending: a documented quotation, grade and verified weight are required.');
        if (detail.classificationStatus === 'correction_needs_reverification') {
          label(report, 'p', 'Classification mismatch: the saved Operator correction is not currently eligible for this asset evidence/version. Re-verify the physical item before pricing.');
        } else if (detail.classificationStatus === 'no_compatible_category') {
          label(report, 'p', 'Classification mismatch: no supported buyer pricing category maps to the saved identification. Confirm the whole asset category; do not price a mixed assembly using a constituent-metal rate.');
        }
        const download = label(panel, 'button', 'Download asset assessment');
        download.type = 'button';
        download.addEventListener('click', async () => {
          download.disabled = true;
          try { await window.WatchtowerAssessment.download(detail, () => active === revision && download.isConnected); }
          catch { if (active === revision) status.textContent = 'The assessment could not be exported.'; }
          finally { download.disabled = false; }
        });
      }
      if (Number.isSafeInteger(detail.expectedVersion)) recoveryPreparation(panel, detail, itemId, active);
      if (detail.available && Number.isSafeInteger(detail.expectedVersion)) { const box=label(panel,"section",""); label(box,"h3","Operator classification correction"); const feedback=label(box,"p","Checking eligibility..."); try { const check=await request("check_classification",{itemId},"valuation"); if(active!==revision)return; feedback.textContent=check.eligible?"Verify the physical asset before correcting its classification.":"Classification correction unavailable."; if(check.eligible===true){const form=label(box,"form",""); const name=label(label(form,"label","Corrected asset name "),"input",""); name.required=true;name.maxLength=200; const material=label(label(form,"label","Commercial category "),"select",""); for(const id of ["electronics_parts","circuit_board","processor","computer_memory","connector_scrap","electronics_device","hard_drive"])material.add(new Option(id.replaceAll("_"," "),id)); const reason=label(label(form,"label","Correction reason "),"textarea","");reason.required=true;reason.maxLength=1000;const evidence=label(label(form,"label","Supporting evidence "),"textarea","");evidence.required=true;evidence.maxLength=1000;const save=label(form,"button","Record classification correction");save.type="submit";let pending=null;form.addEventListener("input",()=>pending=null);form.addEventListener("submit",async e=>{e.preventDefault();if(save.disabled||active!==revision)return;save.disabled=true;pending??={itemId,requestId:crypto.randomUUID(),expectedVersion:detail.expectedVersion,objectName:name.value,materialId:material.value,reason:reason.value,evidenceReference:evidence.value};try{const r=await request("record_classification",pending,"valuation");if(active!==revision)return;if(!r.correction?.request_id)throw new Error("Correction not confirmed.");feedback.textContent="Correction recorded. Original evidence preserved. No valuation authorized.";form.hidden=true;}catch(error){if(active===revision)feedback.textContent=error.message;}finally{save.disabled=false;}});}}catch(error){if(active===revision)feedback.textContent=error.message;} }
      if(detail.correction?.request_id){const corrected=label(panel,"section","");label(corrected,"h3",detail.correctionEligible===true?"Verified operator classification":"Recorded operator classification correction");label(corrected,"p",detail.correction.corrected_object_name);label(corrected,"p","Commercial category: "+detail.correction.material_id.replaceAll("_"," "));label(corrected,"p","Reason: "+detail.correction.reason);label(corrected,"p","Evidence: "+detail.correction.evidence_reference);label(corrected,"p",detail.correctionEligible===true?"Eligible for this saved asset version. Original AI identification retained.":"Not eligible for pricing until re-verified. Original AI identification retained.");}
      const offer = detail.offer;
      if (!offer) {
        label(panel, 'p', 'This asset needs documented quotation, grade, weight and recovery costs.');
        if (detail.available && detail.allowedMaterials?.length) {
          manualQuoteForm(panel, detail, itemId, active);
        } else {
          const guidance = label(panel, 'section', '');
          label(guidance, 'h3', detail.classificationStatus === 'correction_needs_reverification'
            ? 'Classification needs re-verification' : 'Valuation blocked');
          if (!detail.available) {
            label(guidance, 'p', 'This record is not eligible for saved-asset revaluation. Review its collection status and evidence before continuing.');
          } else if (detail.classificationStatus === 'correction_needs_reverification') {
            label(guidance, 'p', 'A saved Operator category correction is no longer eligible for this evidence or asset version. Re-verify the physical identification before using any commercial category.');
          } else {
            label(guidance, 'p', 'No supported buyer category maps to this saved identification. Verify the complete physical asset and record a justified classification correction before pricing; do not use a component metal price for a mixed assembly.');
          }
          label(guidance, 'p', 'The asset remains saved. No estimate, bounty or payment has been authorized.');
          const queue = label(guidance, 'button', 'Open operator review queue');
          queue.type = 'button';
          queue.addEventListener('click', () => void show('queue'));
        }
        const purchasing = label(panel, 'button', 'Open buyer pricing');
        purchasing.type = 'button';
        purchasing.addEventListener('click', () => void show('purchasing'));
      }
      else {
        label(panel, 'p', `${offer.sourceName} · ${offer.grade} · ${offer.weightHighLb} lb`);
        label(panel, 'p', `${money(offer.pricePerLb)}/lb · ${offer.nonPayablePercent}% non-payable · ${money(offer.recoveryCostUsd)} recovery costs`);
        label(panel, 'p', `Estimated Resident offer ${money(offer.residentHighUsd)} · quote expires ${new Date(offer.expiresAt).toLocaleString()}`);
        const form = label(panel, 'form', '');
        const reason = label(label(form, 'label', 'Review reason '), 'textarea', '');
        reason.required = true;
        reason.maxLength = 1000;
        const submit = label(form, 'button', 'Apply reviewed valuation');
        submit.type = 'submit';
        const feedback = label(form, 'p', '');
        feedback.setAttribute('role', 'status');
        let pending;
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const note = reason.value.trim();
          if (submit.disabled || !note) return;
          pending ??= { itemId, approvalId: offer.approvalId, expectedVersion: detail.expectedVersion,
            requestId: crypto.randomUUID(), reason: note };
          reason.readOnly = true;
          submit.disabled = true;
          feedback.textContent = 'Recording valuation...';
          try {
            await request('apply_revaluation', pending, 'valuation');
            if (active === revision) feedback.textContent = 'Valuation recorded. Collection staging remains a separate step.';
          } catch (error) {
            if (active !== revision) return;
            feedback.textContent = error.message;
            submit.disabled = false;
          }
        });
      }
      const back = label(panel, 'button', 'Back to unvalued assets');
      back.addEventListener('click', () => void show('valuation'));
    } catch (error) {
      if (active === revision) status.textContent = error.message;
    }
  }

  const buyerNames = Object.freeze({
    'cmc-orlando': 'CMC Recycling', 'cmc-jacksonville': 'CMC Recycling',
    'cmc-gainesville': 'CMC Recycling', rockaway: 'Rockaway Recycling', boardsort: 'Boardsort',
  });
  const manualReferenceSources = Object.freeze([
    { name: 'Cash for Computers Scrap', url: 'https://cashforcomputerscrap.com/pricing/freight', note: 'Commercial price copying is not authorized; request a current buyer quotation.' },
    { name: 'SkillCrew USA', url: 'https://skillcrewusa.com/escrap-prices', note: 'Published prices are indicative; automated commercial reuse requires written permission.' },
    { name: 'BoardBuy', url: 'https://www.boardbuy.com/pricing/scrap/circuit-boards', note: 'Grade labels are not normalized; request an exact-grade quotation.' },
    { name: 'Dollar Metal', url: 'https://www.dollarmetal.com/electronics-recycling/electronics-recyclers-pricing/', note: 'Reference link only; no numeric extraction is enabled.' },
    { name: 'Gold Refining Forum', url: 'https://goldrefiningforum.com/', note: 'Commercial research, analysis, and data mining require written permission.' },
  ]);
  const buyerStatusHelp = Object.freeze({
    permission_pending: 'Automated collection requires documented source permission. Contact the buyer for a quotation.',
    adapter_pending: 'Automated import is not available. Obtain a documented quotation.',
    stale: 'Reference prices have expired. Refresh before using them.',
    awaiting_refresh: 'Permission is configured. Refresh to retrieve the catalog.',
    available: 'Published reference only. A verified quotation is required for acquisition.',
    quote_required: 'Contact the buyer for current pricing.',
    unavailable: 'Source unavailable. Contact the buyer directly.',
    layout_changed: 'Catalog format requires review before prices can be used.',
  });
  function quoteImportForm(root, active) {
    const form = label(root, 'form', '');
    label(form, 'h3', 'Import supplier quotations');
    label(form, 'p', 'Imports remain inactive candidates. They do not authorize offers, staging or payments.');
    const channel = label(label(form, 'label', 'Intake channel '), 'select', '');
    channel.add(new Option('Single quotation', 'manual_quote'));
    channel.add(new Option('Spreadsheet CSV', 'spreadsheet'));
    channel.add(new Option('Supplier report CSV', 'scheduled_report'));
    function field(parent, caption, name, type = 'text') {
      const input = label(label(parent, 'label', caption + ' '), 'input', '');
      input.name = name; input.type = type; input.required = true;
      if (type === 'number') { input.min = '0'; input.step = 'any'; }
      if (type === 'text') input.maxLength = 500;
      return input;
    }
    const source = field(form, 'Supplier document reference', 'sourceReference');
    const permission = field(form, 'Supplier authorization reference', 'authorizationReference');
    const manual = label(form, 'fieldset', '');
    label(manual, 'legend', 'Quotation details');
    const fields = [
      ['rateId','Quotation line ID'], ['buyerId','Buyer reference ID'], ['buyerName','Buyer name'],
      ['facility','Facility'], ['materialId','Material ID'], ['tradeGrade','Trade grade'],
      ['evidenceReference','Price evidence reference'], ['pricePerLb','USD per pound','number'],
      ['minWeightLb','Minimum payable pounds','number'], ['maxWeightLb','Maximum payable pounds','number'],
      ['effectiveAt','Effective time','datetime-local'], ['expiresAt','Expiration time','datetime-local'],
    ];
    for (const [name, caption, type] of fields) field(manual, caption, name, type);
    const csvBox = label(form, 'fieldset', '');
    label(csvBox, 'legend', 'Supplier CSV');
    const csv = label(label(csvBox, 'label', 'Paste CSV including header '), 'textarea', '');
    csv.required = true; csv.maxLength = 200000; csv.rows = 6;
    label(csvBox, 'p', 'Required columns: rateId,buyerId,buyerName,facility,materialId,tradeGrade,evidenceReference,currency,unit,pricePerLb,minWeightLb,maxWeightLb,effectiveAt,expiresAt');
    label(csvBox, 'p', 'Use USD, lb and ISO timestamps with timezone. Maximum 200 rows.');
    const submit = label(form, 'button', 'Preview quotation import');
    submit.type = 'submit';
    const feedback = label(form, 'p', ''); feedback.setAttribute('role', 'status');
    const results = label(form, 'div', '');
    let pending = null, edits = 0;
    function reset() {
      edits += 1; pending = null; results.replaceChildren();
      feedback.textContent = ''; submit.textContent = 'Preview quotation import';
      const single = channel.value === 'manual_quote';
      manual.hidden = manual.disabled = !single; csvBox.hidden = csvBox.disabled = single;
    }
    form.addEventListener('input', reset);
    form.addEventListener('change', reset);
    reset();
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (submit.disabled || active !== revision) return;
      const generation = edits;
      submit.disabled = true;
      try {
        if (!pending) {
          const batch = { sourceKind: channel.value, sourceReference: source.value.trim(), authorizationReference: permission.value.trim() };
          if (channel.value === 'manual_quote') {
            const row = { currency: 'USD', unit: 'lb' };
            for (const [name,,type] of fields) {
              const value = form.elements.namedItem(name).value;
              row[name] = type === 'number' ? Number(value) : type === 'datetime-local' ? new Date(value).toISOString() : value.trim();
            }
            batch.rows = [row];
          } else batch.csv = csv.value;
          const response = await request('preview_quote_import', { batch }, 'valuation');
          if (active !== revision || generation !== edits) return;
          const preview = response.batch;
          if (!preview?.fingerprint || !Array.isArray(preview.candidates) || !preview.candidates.length ||
            preview.candidates.some(row => row.verified !== false || row.active !== false)) throw new Error('Quotation preview was not returned as inactive candidates.');
          pending = { batch, fingerprint: preview.fingerprint };
          results.replaceChildren();
          for (const row of preview.candidates) label(results, 'p', row.buyerName + ' | ' + row.tradeGrade + ' | ' + String(row.pricePerLb) + ' USD/lb | Inactive');
          feedback.textContent = 'Review the candidate prices before recording. No Resident offer is authorized.';
          submit.textContent = 'Record inactive quotations';
        } else {
          const response = await request('record_quote_import', pending, 'valuation');
          if (active !== revision || generation !== edits) return;
          if (!response.recorded) throw new Error('Quotation storage was not confirmed.');
          pending = null; results.replaceChildren();
          feedback.textContent = 'Inactive quotation candidates recorded. Verified valuation is a separate step.';
          submit.textContent = 'Preview quotation import';
        }
      } catch (error) {
        if (active === revision && generation === edits) feedback.textContent = error.message;
      } finally { submit.disabled = false; }
    });
  }

  async function showCatalog(source, active) {
    try {
      const response = await request('catalog_history', { sourceId: source.id }, 'valuation');
      if (active !== revision) return;
      clearPanel();
      label(panel, 'h2', source.facility);
      const back = label(panel, 'button', 'Back to purchasing sources');
      back.addEventListener('click', () => void show('purchasing'));
      const details = label(panel, 'section', '');
      for (const event of response.changes) {
        const row = label(panel, 'p', `${new Date(event.observed_at).toLocaleString()} · ${event.status} · ${event.added} added, ${event.changed} changed, ${event.removed} removed`);
        if (!event.new_hash) continue;
        const button = label(row, 'button', 'View observed catalog');
        button.addEventListener('click', async () => {
          const requested = ++revision;
          try {
            const { snapshot } = await request('catalog_snapshot', { sourceId: source.id, revision: event.new_hash }, 'valuation');
            if (requested !== revision) return;
            details.replaceChildren();
            label(details, 'h3', `Observed catalog · ${snapshot.effective_on || 'Publisher date unavailable'}`);
            for (const item of snapshot.rows) label(details, 'p', `${item.group} · ${item.grade} · ${item.rawPrice}`);
          } catch (error) {
            if (requested === revision) status.textContent = error.message;
          }
        });
      }
    } catch (error) {
      if (active === revision) status.textContent = error.message;
    }
  }

  function inspectionPreview(root, active) {
    const video = label(root, 'video', '');
    video.autoplay = video.playsInline = video.muted = true;
    video.setAttribute('aria-label', 'Operator inspection camera');
    video.hidden = true;
    const photo = label(root, 'img', '');
    photo.alt = 'Current Operator inspection preview';
    photo.hidden = true;
    const open = label(root, 'button', 'Enable inspection camera');
    const capture = label(root, 'button', 'Capture inspection preview');
    const feedback = label(root, 'p', '');
    feedback.setAttribute('role', 'status');
    open.type = capture.type = 'button';
    capture.disabled = true;
    open.addEventListener('click', async () => {
      closeInspection();
      photo.hidden = true;
      photo.removeAttribute('src');
      video.hidden = false;
      capture.disabled = open.disabled = true;
      const camera = window.WatchtowerScannerCamera.createSession(video);
      inspectionCamera = camera;
      try {
        const ready = await camera.open();
        if (revision !== active || inspectionCamera !== camera) return;
        if (!ready) throw new Error('No usable inspection camera frame.');
        feedback.textContent = 'Camera ready for job evidence comparison.';
        capture.disabled = false;
        open.textContent = 'Restart inspection camera';
      } catch (error) {
        if (revision !== active || inspectionCamera !== camera) return;
        closeInspection();
        video.hidden = true;
        feedback.textContent = error.message;
      } finally {
        if (revision === active) open.disabled = false;
      }
    });
    capture.addEventListener('click', () => {
      if (revision !== active || !inspectionCamera) return;
      try {
        photo.src = 'data:image/jpeg;base64,' + inspectionCamera.capture();
        closeInspection();
        video.hidden = true;
        photo.hidden = false;
        capture.disabled = true;
        open.textContent = 'Retake inspection preview';
        feedback.textContent = 'Preview captured for comparison. Intake and settlement require separate verified records.';
      } catch (error) {
        feedback.textContent = error.message;
      }
    });
  }

  function compassReview(root, jobId, active) {
    const form = label(root, 'form', '');
    const question = label(label(form, 'label', 'Question for Compass'), 'input', '');
    question.maxLength = 500;
    question.placeholder = 'What should we do with this verified asset?';
    const submit = label(form, 'button', 'Ask Compass');
    submit.type = 'submit';
    const feedback = label(form, 'p', '');
    feedback.setAttribute('role', 'status');
    const result = label(form, 'div', '');

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (active !== revision || submit.disabled) return;
      submit.disabled = true;
      result.replaceChildren();
      feedback.textContent = 'Reviewing verified asset records...';
      try {
        const recommendation = await operatorRequest('/api/compass', { job_id: jobId, question: question.value.trim() });
        if (active !== revision) return;
        feedback.textContent = '';
        label(result, 'h3', recommendation.summary);
        label(result, 'p', recommendation.reason);
        if (recommendation.next_steps?.length) {
          const steps = label(result, 'ul', '');
          for (const step of recommendation.next_steps) label(steps, 'li', step);
        }
      } catch (error) {
        if (active === revision) feedback.textContent = error.message;
      } finally {
        if (active === revision) submit.disabled = false;
      }
    });
  }

  async function showJobEvidence(jobId) {
    const active = ++revision;
    clearPanel();
    status.textContent = 'Loading job custody evidence...';
    try {
      const detail = await request('job_evidence', { jobId });
      if (active !== revision) return;
      status.textContent = '';
      const card = label(panel, 'section', '');
      label(card, 'h2', 'Job #' + detail.jobId + ' evidence');
      label(card, 'p', 'Status: ' + String(detail.status).replaceAll('_', ' '));
      const collection = detail.collection;
      if (collection) {
        label(card, 'p', 'Collection ' + collection.collectionId);
        appendPhoto(card, collection.stagingPhoto, 'Resident staging evidence');
        for (const item of collection.items) {
          const itemSection = label(card, 'article', '');
          label(itemSection, 'h3', item.summary);
          label(itemSection, 'p', 'Asset ' + item.assetId);
          item.photos.forEach((url) => appendPhoto(itemSection, url, 'Original Resident evidence'));
        }
      } else label(card, 'p', 'No canonical Resident collection is linked to this job.');
      const pickupEvidence = Array.isArray(detail.pickupEvidence)
        ? detail.pickupEvidence : (detail.pickup ? [detail.pickup] : []);
      if (pickupEvidence.length) {
        label(card, 'h3', 'Verified Driver pickup evidence');
        for (const capture of pickupEvidence) {
          const section = label(card, 'article', '');
          label(section, 'h4', `Driver capture · ${capture.captureAngle || 'angle not recorded'}`);
          if (capture.capturedAt) label(section, 'p', 'Captured: ' + capture.capturedAt);
          if (capture.sha256) label(section, 'p', 'SHA-256: ' + capture.sha256);
          appendPhoto(section, capture.photo, `Independent Driver pickup evidence · ${capture.captureAngle || 'angle not recorded'}`);
        }
        if (detail.pickupComparison) {
          const comparison = label(card, 'section', '');
          label(comparison, 'h4', 'Persisted pickup comparison');
          label(comparison, 'p', `Batch verified: ${detail.pickupComparison.verified ? 'Yes' : 'No'} · visually distinct: ${detail.pickupComparison.visuallyDistinct ? 'Yes' : 'No'}`);
          const results = detail.pickupComparison.report || detail.pickupComparison.pairs;
          if (results) label(comparison, 'pre', JSON.stringify(results, null, 2));
        } else {
          label(card, 'p', 'Persisted pickup comparison is unavailable for these evidence records.');
        }
      }
      if (detail.intake) label(card, 'p', `Recorded intake ${detail.intake.intake_number} · ${detail.intake.weight_lb} lb`);
      if (detail.passportId) {
        label(card, 'p', 'Passport ' + detail.passportId);
        compassReview(card, detail.jobId, active);
      }
      if (collection && pickupEvidence.length) inspectionPreview(card, active);
      label(card, 'button', 'Back to job evidence').addEventListener('click', () => void show('scanner'));
    } catch (error) {
      if (active === revision) status.textContent = error.message;
    }
  }

  async function show(view) {
    const active = ++revision;
    clearPanel();
    for (const button of tabs.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.view === view));
    if (unavailable[view]) {
      status.textContent = unavailable[view];
      return;
    }
    status.textContent = 'Loading authorized records...';
    try {
      if (view === 'purchasing') {
        const data = await request('catalog_sources', {}, 'valuation');
        if (active !== revision) return;
        status.textContent = '';
        label(panel, 'h2', 'Private purchasing references');
        label(panel, 'p', 'Published prices are not binding quotations.');
        const back = label(panel, 'button', 'Back to asset valuation');
        back.addEventListener('click', () => void show('valuation'));
        const importDetails = label(panel, 'details', '');
        label(importDetails, 'summary', 'Import documented supplier pricing');
        quoteImportForm(importDetails, active);
        const references = label(panel, 'section', '');
        label(references, 'h3', 'Manual reference links');
        label(references, 'p', 'These sources are not automatically collected. Published prices and forum discussions are not binding quotations or verified grades.');
        for (const source of manualReferenceSources) {
          const row = label(references, 'article', '');
          label(row, 'h4', source.name);
          label(row, 'p', source.note);
          const link = label(row, 'a', 'Open reference');
          link.href = source.url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
        }
        for (const source of data.sources) {
          const row = label(panel, 'article', '');
          label(row, 'h3', (buyerNames[source.id] || 'Buyer') + ' - ' + source.facility);
          if (source.url) {
            try {
              const url = new URL(source.url);
              if (url.protocol === 'https:') {
                const link = label(row, 'a', 'Open buyer website');
                link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
              }
            } catch { /* Invalid source URL. */ }
          }
          label(row, 'p', `${source.status.replaceAll('_', ' ')}${source.effectiveOn ? ` · published ${source.effectiveOn}` : ''}`);
          if (Object.hasOwn(buyerStatusHelp, source.status)) label(row, 'p', buyerStatusHelp[source.status]);
          if (source.observedAt) {
            label(row, 'p', `Last checked ${new Date(source.observedAt).toLocaleString()}`);
            label(row, 'button', 'Catalog history').addEventListener('click', () => void showCatalog(source, ++revision));
          }
          if (source.enabled) {
            const refresh = label(row, 'button', 'Refresh public catalog');
            refresh.addEventListener('click', async () => {
              refresh.disabled = true;
              try {
                await request('refresh_catalog', { sourceId: source.id }, 'valuation');
                if (active === revision) void show('purchasing');
              } catch (error) {
                if (active !== revision) return;
                status.textContent = error.message;
                refresh.disabled = false;
              }
            });
          }
        }
        return;
      }
      const isValuation = view === 'valuation';
      const isBounties = view === 'bounties';
      const isActiveLoads = view === 'active-loads';
      const data = isValuation ? await request('list', {}, 'valuation')
        : await request(view === 'queue' ? 'list' : isBounties ? 'bounties'
          : isActiveLoads ? 'active_loads' : 'jobs');
      if (active !== revision) return;
      if (isValuation) {
        status.textContent = data.items.length ? '' : 'No unvalued assets in editable collections.';
        label(panel, 'h2', 'Saved unvalued assets');
        for (const item of data.items) {
          const row = label(panel, 'article', '');
          const button = label(row, 'button', item.summary);
          button.addEventListener('click', () => void showValuation(item.id));
        }
        return;
      }
      if (isActiveLoads) {
        status.textContent = data.loads.length ? '' : 'No authoritative Active Load custody records.';
        label(panel, 'h2', 'Authoritative Active Loads and Intake receipts');
        label(panel, 'p', 'Loaded materials and custody status come from persisted load, item, and event records. PICKUP_VERIFIED alone is not an Active Load.');
        for (const load of data.loads) {
          const row = label(panel, 'article', '');
          label(row, 'h3', `Load ${load.id}`);
          label(row, 'p', `Status: ${load.status} · Job #${load.job_id} · Scan ${load.scan_id}`);
          label(row, 'p', `Driver ${load.driver_user_id} · started ${new Date(load.started_at).toLocaleString()}`);
          label(row, 'p', `Verified collection ${load.collection_id} · staging verification ${load.staging_verification_id}`);
          if (load.status === 'INTAKE_RECEIVED') {
            label(row, 'p', `Received by ${load.received_by} at ${load.destination} · ${load.net_lb} lb net`);
            label(row, 'p', `Operator-reported receipt reference: ${load.receipt_reference}`);
            label(row, 'p', `Intake ${load.intake_id} · Passport ${load.intakeMaterials[0]?.passport_id ?? 'unavailable'}`);
          }
          const materials = label(row, 'ul', '');
          for (const item of load.items) {
            const snapshot = item.material_snapshot || {};
            const names = Array.isArray(snapshot.materials) ? snapshot.materials.join(', ') : 'Recorded materials unavailable';
            label(materials, 'li', `${snapshot.summary || 'Recorded material'} — ${names} · source item ${item.collection_item_id}`);
          }
          const events = label(row, 'ol', '');
          for (const event of load.events) {
            label(events, 'li', `${event.event_type.replaceAll('_', ' ')} · ${event.actor_role} ${event.actor_user_id} · ${new Date(event.created_at).toLocaleString()}`);
          }
          if (load.status === 'ACTIVE') {
            const details = label(row, 'details', '');
            label(details, 'summary', 'Record Intake receipt');
            label(details, 'p', 'Only record receipt after the listed materials are physically presented. Weights and receipt reference are Operator-reported; this form does not verify a scale or external ticket.');
            const form = label(details, 'form', '');
            const field = (caption, type, maxLength) => {
              const container = label(form, 'label', caption);
              const input = document.createElement('input');
              input.type = type;
              input.required = true;
              if (maxLength) input.maxLength = maxLength;
              if (type === 'number') {
                input.min = '0';
                input.step = '0.001';
              }
              container.append(input);
              return input;
            };
            const destination = field('Receiving destination', 'text', 200);
            const receiptReference = field('Operator-reported receipt reference', 'text', 200);
            const gross = field('Gross weight (lb)', 'number');
            const tare = field('Tare weight (lb)', 'number');
            const submit = label(form, 'button', 'Record Intake receipt');
            submit.type = 'submit';
            const idempotencyKey = crypto.randomUUID();
            form.addEventListener('submit', async (event) => {
              event.preventDefault();
              submit.disabled = true;
              try {
                await request('receive_active_load', {
                  activeLoadId: load.id,
                  destination: destination.value,
                  receiptReference: receiptReference.value,
                  grossLb: Number(gross.value),
                  tareLb: Number(tare.value),
                  idempotencyKey,
                });
                if (active === revision) void show('active-loads');
              } catch (error) {
                if (active === revision) status.textContent = error.message;
                submit.disabled = false;
              }
            });
          }
        }
        return;
      }
      const records = view === 'queue' ? data.collections : data.jobs;
      status.textContent = records.length ? '' : isBounties ? 'No canonical bounty jobs returned.' : 'No records returned.';
      label(panel, 'h2', view === 'queue' ? 'Private collections awaiting review'
        : view === 'scanner' ? 'Scan and compare authorized job evidence'
          : isBounties ? 'Canonical bounty jobs' : 'Recovery jobs');
      for (const record of records) {
        const row = label(panel, 'article', '');
        label(row, 'p', (isBounties ? 'Bounty job #' : 'Job #') + record.id + ' | ' + new Date(record.created_at).toLocaleString());
        if (view === 'queue') {
          const button = label(row, 'button', 'Review ' + record.item_count + ' materials');
          button.addEventListener('click', () => void showDetail(record.id));
        } else {
          label(row, 'p', record.status);
          label(row, 'button', 'Open job evidence').addEventListener('click', () => void showJobEvidence(record.id));
        }
      }
      if (view === 'queue') {
        const section = label(panel,'section','');
        label(section,'h2','Resident requests');
        try {
          const { requests, residentOutcomesRequired } = await request('resident_requests');
          if (active !== revision) return;
          if (!requests.length) label(section,'p','No open requests.');
          for (const entry of requests) {
            const card = label(section,'article','');
            label(card,'h3',entry.summary || (entry.kind === 'handling_review' ? 'Handling review' : 'Collection support'));
            label(card,'p',`${entry.reason.replaceAll('_',' ')} · ${entry.status.replaceAll('_',' ')} · ${new Date(entry.createdAt).toLocaleString()}`);
            label(card,'p',`Collection ${entry.collectionId}${entry.itemId ? ` · asset ${entry.itemId}` : ''}`);
            appendPhoto(card, entry.photo, 'Private request evidence');
            appendPhoto(card, entry.additionalPhoto, 'Additional request evidence');
            appendPhoto(card, entry.followupPhoto, 'Requested follow-up evidence');
            const secondary = entry.kind === 'secondary_exception';
            if (secondary && Number.isFinite(entry.confidence)) {
              label(card, 'p', `Automated identification confidence ${Math.round(entry.confidence * 100)}%`);
            }
            let outcome;
            let explanation;
            if (residentOutcomesRequired) {
              const field = label(card, 'label', 'Resident next step');
              outcome = document.createElement('select');
              outcome.add(new Option('Choose next step', ''));
              if (entry.kind !== 'handling_review' && !entry.handlingHold) outcome.add(new Option('Keep this item in private inventory', 'keep_private'));
              outcome.add(new Option('Leave the item in place', 'do_not_move'));
              outcome.add(new Option('Contact collection support', 'contact_support'));
              field.append(outcome);
              if (secondary) {
                const reasonField = label(card, 'label', 'Decision reason');
                explanation = document.createElement('textarea');
                explanation.maxLength = 1000;
                reasonField.append(explanation);
              }
            }
            for (const [caption, state] of [['Mark in review','in_review'],['Resolve request','resolved']]) {
              if (entry.status === state) continue;
              const button = label(card,'button',caption);
              button.addEventListener('click', async () => {
                if (state === 'resolved' && outcome && !outcome.value) {
                  status.textContent = 'Choose a next step for the Resident.';
                  outcome.focus();
                  return;
                }
                if (secondary && !explanation?.value.trim()) {
                  status.textContent = 'Enter a reason for the decision.';
                  explanation?.focus();
                  return;
                }
                button.disabled = true;
                try {
                  if (secondary) await request('close_secondary_exception', {
                    requestId: entry.id, outcome: outcome.value, reason: explanation.value.trim(),
                  });
                  else await request('update_resident_request', { requestId: entry.id, status: state,
                    ...(state === 'resolved' && outcome ? { outcome: outcome.value } : {}) });
                  if (active === revision) void show('queue');
                } catch (error) {
                  if (active === revision) status.textContent = error.message;
                  button.disabled = false;
                }
              });
            }
          }
        } catch {
          if (active === revision) label(section,'p','Resident request records are unavailable.');
        }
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
    window.watchtowerAuth.auth.onAuthStateChange?.((_event, session) => {
      if (session?.user?.id === operatorId) return;
      revision += 1;
      clearPanel();
      tabs.hidden = true;
      status.textContent = 'Sign in again to access Operator data.';
    });
    tabs.addEventListener('click', (event) => {
      if (event.target.dataset.view) void show(event.target.dataset.view);
    });
    const view = new URLSearchParams(location.search).get('view');
    void show(['bounties', 'scanner', 'active-loads'].includes(view) ? view : 'queue');
  });
  window.addEventListener('pagehide', closeInspection);
})();
