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
  for (const link of document.querySelectorAll('header nav a')) {
    if (path === link.pathname || (link.pathname !== base + '/' && path.startsWith(link.pathname + '/'))) {
      link.setAttribute('aria-current', 'page');
    }
  }
  if (!form) return;
  const params = new URLSearchParams(location.search);
  const select = form.elements.state;
  const query = form.elements.q;
  const industryFilter = form.elements.industry;
  const switches = [...document.querySelectorAll('[data-panel]')];
  for (const button of switches) button.addEventListener('click', () => {
    for (const tab of switches) {
      tab.setAttribute('aria-pressed', String(tab === button));
      document.getElementById(tab.dataset.panel).hidden = tab !== button;
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey &&
        !event.target.closest('input,select,textarea,dialog')) {
      event.preventDefault();
      query.focus();
    }
  });
  const sizeSearch = () => {
    query.placeholder = innerWidth < 1000 ? 'Name, ID, city or ZIP code' : 'Name, registration number, city or ZIP';
    if (industryFilter) industryFilter.placeholder = innerWidth < 620 ? 'Any' : 'All industries';
  };
  sizeSearch();
  window.addEventListener('resize', sizeSearch);
  const states = [...select.options].map(option => option.value).filter(Boolean);
  const cache = new Map();
  const results = document.querySelector('#search-results');
  const list = document.querySelector('#matched-businesses');
  const status = document.querySelector('#search-status');
  const more = document.querySelector('#more-matches');
  const map = document.querySelector('#result-map');
  const mapPoints = document.querySelector('#map-points');
  const mapSelection = document.querySelector('#map-selection');
  const mapCaption = document.querySelector('#map-caption');
  let searchId = 0;
  let found = [];
  let shown = 0;
  const normalize = value => value.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  function oneEdit(left, right) {
    if (Math.abs(left.length - right.length) > 1) return false;
    if (left.length > right.length) [left, right] = [right, left];
    let i = 0;
    while (i < left.length && left[i] === right[i]) i += 1;
    if (left.length !== right.length) return left.slice(i) === right.slice(i + 1);
    return left.slice(i + 1) === right.slice(i + 1) ||
      (left[i] === right[i + 1] && left[i + 1] === right[i] && left.slice(i + 2) === right.slice(i + 2));
  }
  function rank(entry, terms, allowTypo) {
    const { names, details, nameWords } = entry;
    const phrase = terms.join(' ');
    if (phrase && names.includes(phrase)) return 0;
    if (phrase && names.some(name => name.includes(phrase))) return 1;
    const unmatched = terms.filter(term => !details.includes(term));
    if (!unmatched.length) return 2;
    const [term] = unmatched;
    return allowTypo && unmatched.length === 1 && term.length >= 5 &&
      nameWords.some(word => oneEdit(term, word)) ? 3 : -1;
  }
  function load(state) {
    if (!cache.has(state)) {
      const region = select.querySelector(`option[value="${state}"]`).textContent;
      cache.set(state, fetch(`${base}/assets/search-${state}.json`).then(response => {
        if (!response.ok) throw new Error('Search data unavailable');
        return response.json();
      }).then(records => records.map(record => {
        const [name, slug, city, county, industry, lat, lon, address = '', aliases = [], kind = 'place',
          addressBasis = '', postal = '', registryStatus = '', number = ''] = record;
        const names = [name, ...aliases].map(normalize);
        return {
          row: [name, slug, city, county, industry, lat, lon, state, address, kind, addressBasis, postal, registryStatus, number],
          sector: normalize(industry),
          names, nameWords: names.flatMap(value => value.split(' ')),
          details: normalize([name, ...aliases, city, county, industry, state, region, address, postal].join(' ')),
        };
      })).then(entries => {
        const postings = new Map();
        for (const entry of entries) {
          for (const word of new Set(entry.details.split(' '))) {
            if (!postings.has(word)) postings.set(word, []);
            postings.get(word).push(entry);
          }
        }
        const namePostings = new Map();
        for (const entry of entries) {
          for (const word of new Set(entry.nameWords)) {
            if (!namePostings.has(word)) namePostings.set(word, []);
            namePostings.get(word).push(entry);
          }
        }
        return {entries, postings, namePostings};
      }).catch(error => { cache.delete(state); throw error; }));
    }
    return cache.get(state);
  }
  function showMore() {
    for (const [name, slug, city, county, industry, , , state, address, kind, addressBasis, postal, registryStatus, number] of found.slice(shown, shown + 36)) {
      const item = document.createElement('li');
      item.className = 'card';
      const category = document.createElement('p');
      category.className = 'eyebrow';
      category.textContent = kind === 'registration' ? ['Registration', state.toUpperCase(), number].filter(Boolean).join(' · ') : industry;
      const title = document.createElement('h2');
      const link = document.createElement('a');
      link.href = `${base}/profiles/${slug}`;
      link.textContent = name;
      title.append(link);
      const location = document.createElement('p');
      location.className = 'meta';
      location.textContent = [`${city}, ${state.toUpperCase()}${postal ? ' ' + postal : ''}`, county].filter(Boolean).join(' · ');
      item.append(category, title, location);
      if (registryStatus) {
        location.textContent = [registryStatus, industry === 'State registration' ? '' : industry].filter(Boolean).join(' · ');
      }
      if (address) {
        const street = document.createElement('p');
        street.className = 'meta';
        street.textContent = address;
        if (addressBasis === 'dbpr') street.title = 'Facility address confirmed by Florida DBPR';
        item.append(street);
      }
      list.append(item);
    }
    shown += 36;
    more.hidden = found.length <= shown;
  }
  function showMap() {
    mapPoints.replaceChildren();
    mapSelection.textContent = 'Select a business marker.';
    const points = found.slice(0, 36).filter(([, , , , , lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon));
    map.hidden = !points.length;
    if (!map.open || !points.length) return;
    const latitudes = points.map(point => point[5]);
    const longitudes = points.map(point => point[6]);
    const bounds = values => [Math.min(...values), Math.max(...values)];
    const position = (value, [low, high]) => low === high ? 50 : 7 + 86 * (value - low) / (high - low);
    const latRange = bounds(latitudes);
    const lonRange = bounds(longitudes);
    mapCaption.textContent = `${points.length} listed locations, plotted by latitude and longitude. North is at the top.`;
    points.forEach(([name, slug, city, , , lat, lon], index) => {
      const marker = document.createElement('button');
      marker.type = 'button';
      marker.className = 'map-pin';
      marker.textContent = String(index + 1);
      marker.title = name;
      marker.setAttribute('aria-label', `${index + 1}. ${name}, ${city}`);
      marker.setAttribute('aria-pressed', 'false');
      marker.style.left = `${position(lon, lonRange)}%`;
      marker.style.top = `${100 - position(lat, latRange)}%`;
      marker.addEventListener('click', () => {
        for (const pin of mapPoints.children) pin.setAttribute('aria-pressed', String(pin === marker));
        const profile = document.createElement('a');
        profile.href = `${base}/profiles/${slug}`;
        profile.textContent = `View ${name}`;
        const directions = document.createElement('a');
        directions.href = `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: `${lat},${lon}` })}`;
        directions.rel = 'noopener noreferrer';
        directions.textContent = 'Open in Google Maps';
        mapSelection.replaceChildren(profile, document.createTextNode(' · '), directions);
      });
      mapPoints.append(marker);
    });
  }
  const useApi = form.dataset.searchApi === '/api/search';
  const fields = ['q', 'state', 'industry'];
  let remoteParams, nextPage, request, suggestions, timer, suggestRequest, highlighted;
  const broader = document.createElement('button');
  broader.type = 'button';
  broader.className = 'link-button';
  broader.textContent = 'Try broader matching (downloads regional listings)';
  broader.hidden = true;

  function criteria() {
    const next = new URLSearchParams();
    for (const key of fields) {
      const value = form.elements[key]?.value.trim();
      if (value) next.set(key, value);
    }
    return next;
  }

  function closeSuggestions() {
    clearTimeout(timer);
    suggestRequest?.abort();
    if (!suggestions) return;
    suggestions.hidden = true;
    query.setAttribute('aria-expanded', 'false');
    query.removeAttribute('aria-activedescendant');
    highlighted = -1;
  }

  async function lookup(values, page, limit, controller) {
    const params = new URLSearchParams(values);
    params.set('limit', limit);
    params.set('page', page);
    const timeout = setTimeout(() => controller.abort(), 4500);
    try {
      const response = await fetch('/api/search?' + params, {signal: controller.signal, credentials:'omit'});
      if (response.status === 400) throw new RangeError();
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!Array.isArray(data.items) || data.items.length > limit || data.page !== page ||
          typeof data.hasMore !== 'boolean' ||
          data.items.some(item => !/^place-[a-f0-9-]{36}$/.test(item.slug))) throw new Error();
      return data;
    } finally {
      clearTimeout(timeout);
    }
  }

  if (useApi) {
    fields.push('city','county','website');
    form.insertAdjacentHTML('afterend', '<details class="extra-filters"><summary>More filters</summary>' +
      '<div><label>City<input form="directory-search" name="city" maxlength="100"></label>' +
      '<label>County<input form="directory-search" name="county" maxlength="100"></label>' +
      '<label>Website<select form="directory-search" name="website"><option value="">Any</option>' +
      '<option value="yes">Listed</option><option value="no">Not listed</option></select></label></div></details>');
    status.after(broader);
    broader.addEventListener('click', () => search(true, true));
    suggestions = document.createElement('ul');
    suggestions.id = 'business-suggestions';
    suggestions.setAttribute('role','listbox');
    suggestions.setAttribute('aria-label','Business suggestions');
    query.closest('.query-field').after(suggestions);
    query.setAttribute('role','combobox');
    query.setAttribute('aria-controls', suggestions.id);
    query.setAttribute('aria-autocomplete','list');
    closeSuggestions();
    query.addEventListener('blur', closeSuggestions);
    suggestions.addEventListener('mousedown', e => e.preventDefault());
    query.addEventListener('input', () => {
      closeSuggestions();
      if (normalize(query.value).length < 2) return;
      timer = setTimeout(async () => {
        const controller = suggestRequest = new AbortController();
        try {
          const values = criteria();
          values.set('suggest','1');
          const {items} = await lookup(values, 1, 5, controller);
          if (controller.signal.aborted || !items.length) return;
          suggestions.replaceChildren();
          for (const item of items) {
            const option = document.createElement('li');
            option.id = 'option-' + item.slug;
            option.setAttribute('role','option');
            option.textContent = item.name + ' · ' + item.city + ', ' + item.state;
            option.addEventListener('click', () => location.assign(base + '/profiles/' + item.slug));
            suggestions.append(option);
          }
          suggestions.hidden = false;
          query.setAttribute('aria-expanded','true');
        } catch { /* Suggestions never trigger a catalog download. */ }
      }, 250);
    });
    query.addEventListener('keydown', event => {
      if (suggestions.hidden) return;
      const options = suggestions.children;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeSuggestions();
      } else if (event.key === 'Enter' && highlighted >= 0) {
        event.preventDefault();
        options[highlighted].click();
      } else if (['ArrowDown','ArrowUp'].includes(event.key)) {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        highlighted = highlighted < 0 ? (step === 1 ? 0 : options.length-1)
          : (highlighted + step + options.length) % options.length;
        for (const option of options) option.setAttribute('aria-selected', String(option === options[highlighted]));
        query.setAttribute('aria-activedescendant',options[highlighted].id);
        options[highlighted].scrollIntoView({block:'nearest'});
      }
    });
  }

  async function fetchPage(current) {
    const page = nextPage;
    more.disabled = true;
    try {
      const data = await lookup(remoteParams, page, 36, request);
      if (current !== searchId) return;
      for (const r of data.items) {
        found.push([r.name, r.slug, r.city, r.county, r.industry, r.latitude, r.longitude,
          r.state, r.address, 'place', '', r.postal]);
      }
      showMore();
      if (page === 1) showMap();
      nextPage = data.hasMore ? page + 1 : 0;
      more.hidden = !nextPage;
      status.textContent = found.length ? (nextPage ? 'Showing ' + found.length + ' businesses' :
        found.length + (found.length === 1 ? ' business found' : ' businesses found')) : 'No matching businesses found.';
      broader.hidden = !!found.length || remoteParams.has('website') || !remoteParams.has('q');
    } finally {
      if (current === searchId) more.disabled = false;
    }
  }

  async function search(measured, staticOnly = false) {
    const current = ++searchId;
    request?.abort();
    closeSuggestions();
    nextPage = 0;
    more.disabled = false;
    broader.hidden = true;
    found = [];
    shown = 0;
    const values = criteria();
    if (measured) {
      history.replaceState(null, '', path + (values.size ? '?' + values : ''));
      track('bi_search');
    }
    const text = normalize(query.value).split(/\s+/).filter(term => term && !['in', 'near'].includes(term));
    const chosen = states.includes(select.value) ? [select.value] : states;
    results.hidden = false;
    list.replaceChildren();
    more.hidden = true;
    map.hidden = true;
    status.textContent = 'Searching…';
    try {
      let fallback = false;
      if (useApi && !staticOnly) {
        if (!values.size) {
          status.textContent = 'Enter a name or choose a filter.';
          return;
        }
        remoteParams = values;
        nextPage = 1;
        request = new AbortController();
        try {
          await fetchPage(current);
          return;
        } catch (error) {
          if (current !== searchId) return;
          nextPage = 0;
          if (error instanceof RangeError) {
            status.textContent = 'Check your filters or shorten the search.';
            return;
          }
          if (values.has('website')) {
            status.textContent = 'Website filtering is unavailable. Clear this filter to retry.';
            return;
          }
          fallback = true;
        }
      }
      const data = await Promise.all(chosen.map(async state => [state, await load(state)]));
      if (current !== searchId) return;
      const sector = normalize(industryFilter?.value || '');
      const city = normalize(values.get('city') || '');
      const county = normalize(values.get('county') || '').replace(/ county$/, '');
      const accepts = entry => (!sector || entry.sector.includes(sector)) &&
        (!city || normalize(entry.row[2]) === city) &&
        (!county || normalize(entry.row[3]).replace(/ county$/, '') === county);
      const terms = [...text].sort((a,b) => b.length-a.length);
      const entries = data.flatMap(([, index]) => {
        if (!terms.length) return index.entries;
        const hits = new Set();
        for (const [word, records] of index.postings) {
          if (word.includes(terms[0])) for (const record of records) hits.add(record);
        }
        return [...hits];
      }).filter(accepts);
      const collect = (records, allowTypo) => records.map(entry => [rank(entry, text, allowTypo), entry.row])
        .filter(([score]) => score >= 0);
      const literal = collect(entries, false);
      let matches = literal;
      if (!literal.length && text.some(term => term.length >= 5 && !/^\d+$/.test(term))) {
        const nearby = data.flatMap(([, index]) => {
          if (terms.length !== 1) return index.entries;
          // Rank accepts only one-edit name words; use the same predicate before ranking.
          // This avoids constructing a full Fuse index for every unsuccessful query.
          const candidates = new Set();
          for (const [word, records] of index.namePostings) {
            if (oneEdit(terms[0], word)) for (const record of records) candidates.add(record);
          }
          return [...candidates];
        });
        matches = collect(nearby.filter(accepts), true);
      }
      matches.sort(([leftRank, left], [rightRank, right]) =>
        leftRank - rightRank || left[0].localeCompare(right[0]) || left[1].localeCompare(right[1]));
      found = matches.map(([, row]) => row);
      shown = 0;
      status.textContent = found.length ? `${found.length.toLocaleString()} ${found.length === 1 ? 'business' : 'businesses'} found${literal.length ? '' : ' for a similar spelling'}` : 'No matching businesses found.';
      showMore();
      showMap();
      if (fallback) status.textContent += ' Using regional listings.';
    } catch {
      if (current === searchId) status.textContent = 'Search is temporarily unavailable. You can browse by state or industry below.';
    }
  }
  form.addEventListener('submit', event => { event.preventDefault(); void search(true); });
  document.getElementById('reset-search')?.addEventListener('click', () => {
    ++searchId;
    request?.abort();
    closeSuggestions();
    form.reset();
    results.hidden = true;
    history.replaceState(null, '', path);
    query.focus();
  });
  more.addEventListener('click', async () => {
    if (!nextPage) return showMore();
    const current = searchId;
    status.textContent = 'Loading more…';
    try { await fetchPage(current); }
    catch { if (current === searchId) status.textContent = 'Could not load more. Please retry.'; }
  });
  map.addEventListener('toggle', showMap);
  if (fields.some(key => params.has(key))) {
    if (useApi) {
      for (const key of ['city','county','website']) {
        if (params.has(key)) {
          form.elements[key].value = params.get(key).slice(0,100);
          form.nextElementSibling.open = true;
        }
      }
    }
    if (industryFilter) industryFilter.value = (params.get('industry') || '').slice(0,140);
    query.value = (params.get('q') || '').slice(0, 100);
    if (states.includes(params.get('state'))) select.value = params.get('state');
    void search(false);
  }
})();
