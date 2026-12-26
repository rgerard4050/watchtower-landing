const group = document.querySelector('.profile-actions');
const address = document.querySelector('dl.facts dd')?.textContent.trim();
if (group && address) {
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