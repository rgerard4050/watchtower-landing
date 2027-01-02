const group = document.querySelector('.profile-actions');
const profile = document.querySelector('.profile');
const firstDt = document.querySelector('dl.facts dt')?.textContent.trim();
const address = document.querySelector('dl.facts dd')?.textContent.trim();
const reviewedDisposition = profile?.dataset.reviewedDisposition;
const isServiceAreaOnly =
  profile?.dataset.serviceAreaOnly === 'true' ||
  group?.dataset.serviceAreaOnly === 'true' ||
  firstDt !== 'Published address';

if (group) {
  if (reviewedDisposition!=='historical' && !isServiceAreaOnly && address) {
    const map = document.createElement('a');
    map.className = 'cta';
    map.href = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(address);
    map.textContent = 'Directions';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'cta';
    copy.textContent = 'Copy address';
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(address);
        copy.textContent = 'Address copied';
      } catch {
        window.prompt('Copy this address', address);
      }
    };
    group.append(map, copy);
  }

  const share = document.createElement('button');
  share.type = 'button';
  share.className = 'cta-secondary';
  share.textContent = 'Share profile';
  share.onclick = async () => {
    const canonical =
      document.querySelector('link[rel="canonical"]')?.getAttribute('href') ||
      (window.location.origin + window.location.pathname);
    try {
      await navigator.clipboard.writeText(canonical);
      share.textContent = 'Link copied';
      window.setTimeout(() => {
        share.textContent = 'Share profile';
      }, 2500);
    } catch {
      window.prompt('Copy this profile link', canonical);
    }
  };
  group.append(share);

  // Keep the static QR Code button directly beside Share profile.
  const qrButton = group.querySelector('.qr-code-button');
  if (qrButton) share.after(qrButton);
}

// Read only the approved, rights-cleared public state for this exact profile.
async function displayOwnerUpdates(){
 const id=location.pathname.split('/').filter(Boolean).at(-1)?.replace(/\.html$/,'');
 if(reviewedDisposition||!group||!/^place-[0-9a-f-]{1,80}$/.test(id||''))return;
 try{
  const response=await fetch('/api/directory-state?id='+encodeURIComponent(id),{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(4000)});
  if(!response.ok)return;
  const result=await response.json(),row=result.rows?.find(r=>r.business_id===id&&r.claim_status==='approved');
  if(!row)return;
  const section=document.createElement('section');section.className='owner-reviewed-details';section.setAttribute('aria-label','Owner-authorized information');
  const h=document.createElement('h2');h.textContent='Owner-authorized information';section.append(h);
  const note=document.createElement('p');note.textContent='These updates are separate from the published source record. Owner consent and publication rights were reviewed; individual field check dates are not recorded.';section.append(note);
  const add=(label,value,href)=>{if(typeof value!=='string'||!value.trim())return false;const p=document.createElement('p');const name=document.createElement('strong');name.textContent=label+': ';p.append(name);
   if(href){const a=document.createElement('a');a.href=href;a.textContent=value;a.rel='noopener noreferrer';p.append(a)}else p.append(document.createTextNode(value));section.append(p);return true};
  const phone=String(row.phone||'').trim(),digits=phone.replace(/\D/g,'');
  if(/^\+?[0-9().\-\s]{7,25}$/.test(phone)&&digits.length>=7&&digits.length<=15){
   add('Phone',phone,'tel:'+(phone.startsWith('+')?'+':'')+digits);
   for(const a of group.querySelectorAll('a[href^="tel:"]'))a.textContent='Source-listed phone';
  }
  let site;
  try{const u=new URL(row.website);if(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password)site=u.href}catch{}
  if(site){
   add('Website',site,site);
   for(const a of group.querySelectorAll('a'))if(/Visit business website/i.test(a.textContent))a.textContent='Source-listed website';
  }
  add('Hours',row.hours);add('Description',row.short_description);add('Services',row.services);
  if(section.childElementCount===2)return;
  group.before(section);
 }catch{/* Source profile remains intact if dynamic owner state is unavailable. */}
}
void displayOwnerUpdates();

// Sentinel-branded QR code card (Level H, drawn fully client-side from assets/sentinel-qr.js).
const qrTrigger = document.querySelector('.qr-code-button');
if (qrTrigger) {
  const IVORY = '#FCFAF5';
  const BRASS = '#B8923A';
  const GREEN = '#1B3B2B';
  const SLATE = '#55625B';
  const CARD_W = 1100;
  let modal = null;
  let lastFocus = null;
  let logoPromise = null;

  const loadLogo = () => {
    if (!logoPromise) {
      logoPromise = new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = '/business-index/assets/sentinel-logo.png';
      });
    }
    return logoPromise;
  };

  const roundedRect = (ctx, x, y, w, h, r) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  };

  const wrapText = (ctx, text, maxWidth) => {
    const words = text.split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';
    for (const word of words) {
      const trial = line ? line + ' ' + word : word;
      if (ctx.measureText(trial).width <= maxWidth || !line) line = trial;
      else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
    return lines;
  };

  const encodeQr = (url) => {
    const make = window.qrcode;
    if (typeof make !== 'function') throw new Error('QR encoder not loaded');
    make.stringToBytes = make.stringToBytesFuncs['UTF-8'];
    const qr = make(0, 'H');
    qr.addData(url, 'Byte');
    qr.make();
    return qr;
  };

  const drawCard = async (canvas, { name, url, subtitle }) => {
    const qr = encodeQr(url);
    const count = qr.getModuleCount();
    const quiet = 4;
    const scale = Math.max(8, Math.floor(760 / (count + quiet * 2)));
    const qrPx = (count + quiet * 2) * scale;
    const logo = await loadLogo();

    const ctx = canvas.getContext('2d');
    const nameFont = '700 58px "Source Serif 4", Georgia, "Times New Roman", serif';
    const subFont = '700 30px "Source Sans 3", "Segoe UI", system-ui, sans-serif';
    ctx.font = nameFont;
    const nameLines = wrapText(ctx, name, CARD_W - 180);
    const top = 64;
    const nameTop = top + qrPx + 44;
    const nameLineH = 70;
    const subTop = nameTop + nameLines.length * nameLineH + 14;
    const cardH = subTop + 40 + 70;

    canvas.width = CARD_W;
    canvas.height = cardH;

    // Warm ivory card with a thin heritage brass rounded outer border.
    ctx.fillStyle = IVORY;
    ctx.fillRect(0, 0, CARD_W, cardH);
    ctx.lineWidth = 8;
    ctx.strokeStyle = BRASS;
    roundedRect(ctx, 14, 14, CARD_W - 28, cardH - 28, 40);
    ctx.stroke();

    // Forest green modules on ivory.
    const qrX = Math.round((CARD_W - qrPx) / 2);
    const qrY = top;
    ctx.fillStyle = IVORY;
    ctx.fillRect(qrX, qrY, qrPx, qrPx);
    ctx.fillStyle = GREEN;
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) ctx.fillRect(qrX + (c + quiet) * scale, qrY + (r + quiet) * scale, scale, scale);
      }
    }

    // Centered rounded-square window (~21.5% of the QR symbol width) holding the Sentinel emblem.
    const symbolPx = count * scale;
    const win = Math.round(symbolPx * 0.215);
    const wx = Math.round(qrX + qrPx / 2 - win / 2);
    const wy = Math.round(qrY + qrPx / 2 - win / 2);
    const radius = Math.round(win * 0.18);
    ctx.fillStyle = IVORY;
    roundedRect(ctx, wx, wy, win, win, radius);
    ctx.fill();
    ctx.lineWidth = Math.max(4, Math.round(win * 0.035));
    ctx.strokeStyle = BRASS;
    roundedRect(ctx, wx, wy, win, win, radius);
    ctx.stroke();
    if (logo) {
      const inset = Math.round(win * 0.12);
      ctx.save();
      roundedRect(ctx, wx, wy, win, win, radius);
      ctx.clip();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(logo, wx + inset, wy + inset, win - inset * 2, win - inset * 2);
      ctx.restore();
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = GREEN;
    ctx.font = nameFont;
    nameLines.forEach((line, i) => ctx.fillText(line, CARD_W / 2, nameTop + i * nameLineH));
    ctx.fillStyle = SLATE;
    ctx.font = subFont;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '2px';
    ctx.fillText(subtitle, CARD_W / 2, subTop);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    canvas.dataset.qrModules = String(count);
    canvas.dataset.qrWindow = String(win);
  };

  const buildModal = () => {
    const wrap = document.createElement('div');
    wrap.className = 'qr-modal';
    wrap.hidden = true;
    wrap.innerHTML =
      '<div class="qr-backdrop" data-qr-close></div>' +
      '<div class="qr-dialog" role="dialog" aria-modal="true" aria-labelledby="qr-dialog-title" tabindex="-1">' +
      '<h2 id="qr-dialog-title" class="qr-dialog-title">Profile QR Code</h2>' +
      '<canvas class="qr-canvas" role="img"></canvas>' +
      '<p class="qr-status" role="status" aria-live="polite"></p>' +
      '<div class="qr-modal-actions">' +
      '<button type="button" class="cta qr-download">Download PNG</button>' +
      '<button type="button" class="cta-secondary qr-close">Close</button>' +
      '</div></div>';
    document.body.append(wrap);
    wrap.addEventListener('click', (event) => {
      if (event.target.closest('[data-qr-close]') || event.target.closest('.qr-close')) closeModal();
    });
    wrap.querySelector('.qr-download').addEventListener('click', () => {
      const canvas = wrap.querySelector('canvas');
      const slug = qrTrigger.dataset.qrSlug || 'profile';
      const status = wrap.querySelector('.qr-status');
      const save = (href, revoke) => {
        const a = document.createElement('a');
        a.href = href;
        a.download = slug + '-sentinel-qr.png';
        document.body.append(a);
        a.click();
        a.remove();
        if (revoke) window.setTimeout(() => URL.revokeObjectURL(href), 4000);
        status.textContent = 'PNG download started.';
      };
      if (canvas.toBlob) {
        canvas.toBlob((blob) => {
          if (blob) save(URL.createObjectURL(blob), true);
          else save(canvas.toDataURL('image/png'), false);
        }, 'image/png');
      } else {
        save(canvas.toDataURL('image/png'), false);
      }
    });
    wrap.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeModal();
      } else if (event.key === 'Tab') {
        const focusable = [...wrap.querySelectorAll('button')];
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    });
    return wrap;
  };

  const closeModal = () => {
    if (!modal || modal.hidden) return;
    modal.hidden = true;
    document.body.classList.remove('qr-modal-open');
    (lastFocus || qrTrigger).focus();
  };

  const openModal = async () => {
    if (!modal) modal = buildModal();
    lastFocus = document.activeElement;
    const name = qrTrigger.dataset.qrName || document.querySelector('.profile h1')?.textContent.trim() || 'Sentinel Business Index';
    const url =
      qrTrigger.dataset.qrUrl ||
      document.querySelector('link[rel="canonical"]')?.getAttribute('href') ||
      window.location.href;
    const subtitle = qrTrigger.dataset.qrSubtitle || 'MARION COUNTY · SENTINEL BUSINESS INDEX';
    const canvas = modal.querySelector('canvas');
    canvas.setAttribute('aria-label', 'QR code linking to the ' + name + ' profile');
    modal.querySelector('.qr-status').textContent = '';
    modal.hidden = false;
    document.body.classList.add('qr-modal-open');
    modal.querySelector('.qr-download').focus();
    try {
      await drawCard(canvas, { name, url, subtitle });
      canvas.dataset.qrReady = 'true';
    } catch (error) {
      canvas.dataset.qrReady = 'false';
      modal.querySelector('.qr-status').textContent = 'The QR code could not be drawn. Use Share profile to copy the link instead.';
    }
  };

  qrTrigger.addEventListener('click', openModal);
}
