(() => {
  'use strict';

  async function embedPhoto(url) {
    const response = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(8000) });
    if (!response.ok || Number(response.headers.get('content-length')) > 3 * 1024 * 1024) throw new Error();
    const blob = await response.blob();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(blob.type) || !blob.size || blob.size > 3 * 1024 * 1024) throw new Error();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  async function download(detail, isCurrent) {
    const assessment = detail.assessment;
    const urls = [detail.photo, detail.additionalPhoto];
    const images = await Promise.allSettled(urls.map((url) => url ? embedPhoto(url) : null));
    if (!isCurrent()) return;
    const report = document.implementation.createHTMLDocument('Watchtower asset assessment');
    report.documentElement.lang = 'en';
    const meta = report.createElement('meta');
    meta.charset = 'utf-8';
    report.head.prepend(meta);
    const style = report.createElement('style');
    style.textContent = 'body{font:16px/1.55 system-ui;color:#162527;max-width:760px;margin:32px auto;padding:0 18px}h1,h2{line-height:1.2}li{margin:.35em 0}figure{margin:1em 0;break-inside:avoid}img{max-width:100%;max-height:72vh}figcaption{margin-top:.35em}@media print{body{margin:0;max-width:none;padding:0}}';
    report.head.append(style);
    const add = (tag, text, parent = report.body) => {
      const node = report.createElement(tag);
      node.textContent = text;
      parent.append(node);
      return node;
    };
    add('h1', 'Watchtower asset assessment');
    add('p', new Date().toLocaleDateString());
    add('h2', assessment.summary);
    add('h3', 'Identification and visible condition');
    const identification = assessment.identification || {};
    add('p', [identification.manufacturer, identification.modelNumber, identification.objectName].filter(Boolean).join(' · ') || 'Identity requires confirmation.');
    add('p', identification.visibleCondition || 'Condition requires physical inspection.');
    if (identification.completeness) add('p', identification.completeness);
    if (identification.safetyHold) add('p', 'Specialist handling review required before movement.');
    add('h3', 'Photographic evidence');
    let count = 0;
    for (const [index, result] of images.entries()) {
      if (result.status !== 'fulfilled' || !result.value) continue;
      const figure = add('figure', '');
      const image = add('img', '', figure);
      image.alt = index === 0 ? 'Original asset photograph' : 'Supplemental asset photograph';
      image.src = result.value;
      add('figcaption', image.alt, figure);
      count += 1;
    }
    if (!count) add('p', 'Photographs were unavailable at export.');
    else if (images.some((result) => result.status === 'rejected')) add('p', 'Some photographs were unavailable at export.');
    add('h3', 'Pricing evidence');
    const pricing = assessment.pricing;
    if (pricing) {
      add('p', pricing.basis);
      add('p', [pricing.grade, `${pricing.weightLb} lb verified weight`,
        `Quotation valid through ${new Date(pricing.expiresAt).toLocaleDateString()}`].filter(Boolean).join(' · '));
      add('p', `Estimated Resident value: $${pricing.estimatedResidentUsd.toFixed(2)}. Pickup and payment require Watchtower approval.`);
    } else add('p', 'A supported estimate is pending documented pricing, grade, and weight.');
    add('h3', 'Recommended recovery');
    add('p', assessment.recommendation);
    const file = new Blob(['<!doctype html>\n', report.documentElement.outerHTML], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.hidden = true;
    link.href = url;
    link.download = 'watchtower-asset-assessment.html';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  window.WatchtowerAssessment = Object.freeze({ download });
})();
