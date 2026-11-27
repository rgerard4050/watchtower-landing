(() => {
  const canonical = 'https://www.ocalaassetsecurity.com';
  const allowed = new Set(['/', '/business', '/boxes', '/learn', '/journal', '/marketplace']);
  const page = new URL(location.href);
  if (page.origin !== canonical || !allowed.has(page.pathname) || page.search || page.hash
    || navigator.globalPrivacyControl || navigator.doNotTrack === '1') return;

  const measurementId = 'G-RMDV3RMXV9';
  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = gtag;
  gtag('js', new Date());
  gtag('config', measurementId, {
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });
  gtag('event', 'page_view', {
    send_to: measurementId, page_location: canonical + page.pathname,
    page_title: document.title, page_referrer: '',
  });
  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurementId;
  script.referrerPolicy = 'no-referrer';
  document.head.append(script);
})();
