(() => {
  const canonical = 'https://www.ocalaassetsecurity.com';
  const allowed = new Set(['/', '/business', '/boxes', '/learn', '/journal', '/marketplace']);
  const page = new URL(location.href);
  const parameters = { utm_source: 'campaign_source', utm_medium: 'campaign_medium', utm_campaign: 'campaign_name',
    utm_content: 'campaign_content', utm_term: 'campaign_term' };
  if (page.origin !== canonical || !allowed.has(page.pathname)
    || (page.hash && !/^#[a-z0-9-]{1,60}$/i.test(page.hash))
    || navigator.globalPrivacyControl || navigator.doNotTrack === '1') return;
  const safeReturn = (value) => ['scanner', 'collections', 'driver'].includes(value);
  if ([...page.searchParams].some(([key, value]) => !(Object.hasOwn(parameters, key) || (key === 'return' && safeReturn(value))))) return;
  const normalize = (entries) => Object.fromEntries(Object.entries(entries)
    .filter(([key, value]) => Object.hasOwn(parameters, key) && typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,59}$/i.test(value)));
  let attribution = normalize(Object.fromEntries(page.searchParams));
  const storageKey = 'watchtower_public_campaign';
  try {
    if (Object.keys(attribution).length) sessionStorage.setItem(storageKey, JSON.stringify(attribution));
    else attribution = normalize(JSON.parse(sessionStorage.getItem(storageKey) || '{}') || {});
  } catch { /* Campaign reporting still works for this visit without browser storage. */ }

  const measurementId = 'G-RMDV3RMXV9';
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = gtag;
  gtag('js', new Date());
  gtag('config', measurementId, {
    send_page_view: false,
    page_location: canonical + page.pathname,
    page_referrer: '',
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  const campaign = Object.fromEntries(Object.entries(attribution).map(([key, value]) => [parameters[key], value]));
  function track(event) {
    if (!['page_view', 'scanner_open', 'generate_lead'].includes(event)) return;
    gtag('event', event, {
      send_to: measurementId, page_location: canonical + page.pathname,
      page_title: document.title, page_referrer: '', ...campaign,
    });
  }
  window.WatchtowerMetrics = Object.freeze({ track, attribution: Object.freeze(attribution) });
  document.addEventListener('click', (event) => {
    if (event.target.closest?.('[data-watchtower-metrics="scanner_open"]')) track('scanner_open');
  });
  track('page_view');
  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurementId;
  script.referrerPolicy = 'no-referrer';
  document.head.append(script);
})();
