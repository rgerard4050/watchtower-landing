(() => {
  const base = '/business-index';
  const path = location.pathname;
  const canonical = document.querySelector('link[rel="canonical"]')?.href;
  const privacyKey = 'watchtower_directory_measurement';
  const analyticsAllowed = canonical && new URL(canonical).origin === location.origin
    && location.protocol === 'https:' && !navigator.globalPrivacyControl && navigator.doNotTrack !== '1';
  const measurement = 'G-RMDV3RMXV9';
  function referral() {
    try {
      const host = new URL(document.referrer).hostname.replace(/^www\./, '');
      if (['chatgpt.com', 'claude.ai', 'perplexity.ai', 'copilot.microsoft.com', 'gemini.google.com'].includes(host)) return 'ai_assistant';
      if (['google.com', 'bing.com', 'duckduckgo.com', 'search.yahoo.com'].includes(host)) return 'search_engine';
    } catch { /* A missing referrer is normal. */ }
    return '';
  }
  let enabled = false;
  function track(event, values = {}) {
    if (enabled) window.gtag('event', event, { send_to: measurement, page_location: canonical, page_referrer: '', ...values });
  }
  function enableAnalytics() {
    if (!analyticsAllowed || enabled) return;
    window[`ga-disable-${measurement}`] = false;
    enabled = true;
    if (!window.gtag) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      window.gtag('js', new Date());
      window.gtag('config', measurement, { send_page_view: false, page_location: canonical, page_referrer: '',
        allow_google_signals: false, allow_ad_personalization_signals: false, cookie_expires: 60 * 60 * 24 * 30 });
      const script = document.createElement('script');
      script.async = true;
      script.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurement;
      script.referrerPolicy = 'no-referrer';
      document.head.append(script);
    }
    track('page_view');
    const channel = referral();
    if (channel) track('bi_referral', { source_type: channel });
  }
  try {
    if (localStorage.getItem(privacyKey) === 'allow') enableAnalytics();
  } catch { /* Browsing remains available when browser storage is disabled. */ }
  document.querySelector('#analytics-choice')?.addEventListener('click', () => {
    const dialog = document.createElement('dialog');
    dialog.className = 'analytics-dialog';
    dialog.innerHTML = '<form method="dialog"><h2>Directory analytics</h2><p>Optional analytics counts page visits, searches and business website clicks. It excludes search terms and contact form entries.</p><button value="allow">Allow analytics</button><button value="deny">Decline</button></form>';
    document.body.append(dialog);
    dialog.addEventListener('close', () => {
      if (dialog.returnValue) {
        try { localStorage.setItem(privacyKey, dialog.returnValue); } catch { /* Page preference still applies. */ }
        if (dialog.returnValue === 'allow') enableAnalytics();
        else {
          enabled = false;
          window[`ga-disable-${measurement}`] = true;
        }
      }
      dialog.remove();
    });
    dialog.showModal();
  });
  document.addEventListener('click', event => {
    if (event.target.closest?.('[data-business-website]')) track('bi_website_outbound');
  });

  if (path.startsWith(`${base}/profiles/`) && new URLSearchParams(location.search).get('review') === 'submitted') {
    const note = document.createElement('p');
    note.setAttribute('role', 'status');
    note.className = 'notice';
    note.textContent = 'Request received. The listing will be reviewed before any changes appear.';
    document.querySelector('.profile')?.prepend(note);
  }

  const form = document.querySelector('#directory-search');
  if (!form) return;
  const params = new URLSearchParams(location.search);
  const select = form.elements.state;
  const query = form.elements.q;
  const states = [...select.options].map(option => option.value).filter(Boolean);
  const cache = new Map();
  const results = document.querySelector('#search-results');
  const list = document.querySelector('#matched-businesses');
  const status = document.querySelector('#search-status');
  const more = document.querySelector('#more-matches');
  let searchId = 0;
  let found = [];
  let shown = 0;
  const normalize = value => value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  function load(state) {
    if (!cache.has(state)) {
      cache.set(state, fetch(`${base}/assets/search-${state}.json`).then(response => {
        if (!response.ok) throw new Error('Search data unavailable');
        return response.json();
      }).catch(error => { cache.delete(state); throw error; }));
    }
    return cache.get(state);
  }
  function showMore() {
    for (const [name, slug, city, county, industry, state] of found.slice(shown, shown + 36)) {
      const item = document.createElement('li');
      item.className = 'card';
      const category = document.createElement('p');
      category.className = 'eyebrow';
      category.textContent = industry;
      const title = document.createElement('h2');
      const link = document.createElement('a');
      link.href = `${base}/profiles/${slug}`;
      link.textContent = name;
      title.append(link);
      const location = document.createElement('p');
      location.className = 'meta';
      location.textContent = `${city}, ${state.toUpperCase()} · ${county}`;
      item.append(category, title, location);
      list.append(item);
    }
    shown += 36;
    more.hidden = found.length <= shown;
  }
  async function search(measured) {
    const current = ++searchId;
    const text = normalize(query.value).split(/\s+/).filter(term => term && !['in', 'near'].includes(term));
    const chosen = states.includes(select.value) ? [select.value] : states;
    results.hidden = false;
    list.replaceChildren();
    more.hidden = true;
    status.textContent = 'Searching…';
    try {
      const data = await Promise.all(chosen.map(async state => [state, await load(state)]));
      if (current !== searchId) return;
      found = data.flatMap(([state, records]) => records.filter(([name, slug, city, county, industry]) => {
        const haystack = normalize(`${name} ${slug} ${city} ${county} ${industry} ${state}`);
        return text.every(term => haystack.includes(term));
      }).map(record => [...record, state]));
      found.sort((a, b) => a[0].localeCompare(b[0]));
      shown = 0;
      status.textContent = found.length ? `${found.length.toLocaleString()} businesses found` : 'No matching businesses found.';
      showMore();
      if (measured) track('bi_search');
    } catch {
      if (current === searchId) status.textContent = 'Search is temporarily unavailable. You can browse by state or industry below.';
    }
  }
  form.addEventListener('submit', event => { event.preventDefault(); void search(true); });
  more.addEventListener('click', showMore);
  if (params.has('q') || params.has('state')) {
    query.value = (params.get('q') || '').slice(0, 100);
    if (states.includes(params.get('state'))) select.value = params.get('state');
    void search(false);
  }
})();
