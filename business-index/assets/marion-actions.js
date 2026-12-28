const group = document.querySelector('.profile-actions');
const profile = document.querySelector('.profile');
const firstDt = document.querySelector('dl.facts dt')?.textContent.trim();
const address = document.querySelector('dl.facts dd')?.textContent.trim();
const isServiceAreaOnly =
  profile?.dataset.serviceAreaOnly === 'true' ||
  group?.dataset.serviceAreaOnly === 'true' ||
  firstDt !== 'Published address';

if (group) {
  if (!isServiceAreaOnly && address) {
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
}
