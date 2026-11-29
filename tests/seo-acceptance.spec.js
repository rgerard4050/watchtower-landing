const { test, expect } = require('@playwright/test');

const canonicalOrigin = 'https://www.ocalaassetsecurity.com';
const sitemapNamespace = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const publicPaths = ['/', '/business', '/boxes', '/marketplace', '/learn', '/journal', '/agents', '/app-rescue'];
const privatePaths = ['/resident', '/scanner', '/app', '/driver-board', '/operator-scanner', '/terminal', '/operations/control'];
const production = process.env.SEO_PRODUCTION === '1';
const previewUrl = process.env.SEO_PREVIEW_URL;
const noindex = /\bnoindex\b/i;

test('sitemap and robots are served anonymously and list only the canonical public pages', async ({ request, page, baseURL }) => {
  const origin = production ? canonicalOrigin : baseURL;
  const [sitemap, robots] = await Promise.all([
    request.get(`${origin}/sitemap.xml`, { maxRedirects: 0 }),
    request.get(`${origin}/robots.txt`, { maxRedirects: 0 }),
  ]);

  expect(sitemap.status()).toBe(200);
  expect(sitemap.headers()['content-type']).toMatch(/^(application|text)\/xml\b/i);
  const locations = await page.evaluate(({ source, namespace }) => {
    const xml = new DOMParser().parseFromString(source, 'application/xml');
    if (xml.querySelector('parsererror') || xml.documentElement.localName !== 'urlset'
      || xml.documentElement.namespaceURI !== namespace) {
      throw new Error('Invalid sitemap XML');
    }
    return Array.from(xml.documentElement.children, (entry) => {
      const loc = entry.getElementsByTagNameNS(namespace, 'loc');
      if (entry.localName !== 'url' || entry.namespaceURI !== namespace || loc.length !== 1) {
        throw new Error('Invalid sitemap URL entry');
      }
      return loc[0].textContent.trim();
    });
  }, { source: await sitemap.text(), namespace: sitemapNamespace });
  expect(locations.sort()).toEqual(publicPaths.map((path) => canonicalOrigin + path).sort());

  expect(robots.status()).toBe(200);
  expect(robots.headers()['content-type']).toMatch(/^text\/plain\b/i);
  const robotsText = await robots.text();
  expect(robotsText).toMatch(/^User-agent:\s*\*\s*$/m);
  expect(robotsText.match(/^Sitemap:[^\r\n]+/gm)).toEqual([`Sitemap: ${canonicalOrigin}/sitemap.xml`]);
  expect(robotsText).toMatch(/^Allow:\s*\/\s*$/m);
  expect(robotsText).not.toMatch(/^Disallow:\s*\/\s*$/m);
});

test('each public page has unique metadata and the homepage identifies the Organization', async ({ request, page, baseURL }) => {
  const origin = production ? canonicalOrigin : baseURL;
  const results = await Promise.all(publicPaths.map(async (path) => {
    const localPath = path === '/' ? '/' : path === '/agents' ? '/agent-api.html' : `${path}.html`;
    const response = await request.get(origin + (production ? path : localPath), { maxRedirects: 0 });
    expect(response.status(), path).toBe(200);
    expect(response.headers()['content-type'], path).toMatch(/^text\/html\b/i);
    expect(response.headers()['x-robots-tag'] ?? '', path).not.toMatch(noindex);
    return { path, source: await response.text() };
  }));
  const metadata = await page.evaluate((pages) => pages.map(({ path, source }) => {
    const { head, body } = new DOMParser().parseFromString(source, 'text/html');
    const getAll = (selector, read) => Array.from(head.querySelectorAll(selector), read);
    return {
      path,
      title: getAll('title', (tag) => tag.textContent.trim()),
      description: getAll('meta[name="description"]', (tag) => tag.content.trim()),
      canonical: getAll('link[rel="canonical"]', (tag) => tag.getAttribute('href')),
      headings: Array.from(body.querySelectorAll('h1'), (tag) => tag.textContent.trim()),
      publicText: Array.from(body.querySelectorAll('h1, h2, p, a, button, .how-desc'), (tag) => tag.textContent.trim()).join(' '),
      destinations: Array.from(body.querySelectorAll('a[href]'), (tag) => tag.getAttribute('href')),
      robots: getAll('meta[name="robots"], meta[name="googlebot"]', (tag) => tag.content),
      organizations: getAll('script[type="application/ld+json"]', (tag) => JSON.parse(tag.textContent))
        .filter((data) => data['@type'] === 'Organization'),
    };
  }), results);

  const expectedContent = new Map([
    ['/agents', { text: 'Do not submit payment until settlement and fulfillment are verified.' }],
    ['/app-rescue', { text: '$149' }],
    ['/agents', { text: 'Do not submit payment until settlement and fulfillment are verified.' }],
    ['/app-rescue', { text: '$149' }],
    ['/', { text: '$40', destination: 'scanner.html' }],
    ['/business', { text: 'material recovery inquiry', destination: 'mailto:contact.watchtowerer@gmail.com?subject=Material%20recovery%20inquiry' }],
    ['/boxes', { text: 'clean, dry container you already own', destination: 'learn.html#local-options' }],
    ['/marketplace', { text: 'when available' }],
    ['/learn', { text: 'Check local recycling options', destination: '#local-options' }],
    ['/journal', { text: '$40', destination: 'scanner.html' }],
  ]);
  for (const { path, title, description, canonical, robots, headings, publicText, destinations } of metadata) {
    expect(title, path).toEqual([expect.stringMatching(/\S/)]);
    expect(description, path).toEqual([expect.stringMatching(/\S/)]);
    expect(canonical, path).toEqual([canonicalOrigin + path]);
    expect(robots.join(', '), path).not.toMatch(noindex);
    if (path !== '/marketplace') expect(headings, path).toEqual([expect.stringMatching(/\S/)]);
    const { text, destination } = expectedContent.get(path);
    expect(publicText, path).toContain(text);
    if (destination) expect(destinations, path).toContain(destination);
    expect(publicText, path).not.toMatch(/\$25 estimated|we ship you|prepaid return label|pay \$49\.99|weekly pickup\?/i);
    expect(destinations.filter((url) => /cash\.app\/pay|scanner\.html\?demo/.test(url)), path).toEqual([]);
  }
  for (const key of ['title', 'description']) {
    expect(new Set(metadata.map((item) => item[key][0])).size).toBe(publicPaths.length);
  }
  expect(metadata.find(({ path }) => path === '/').organizations).toEqual([expect.objectContaining({
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${canonicalOrigin}/#organization`,
    name: 'Ocala Asset Security',
    url: `${canonicalOrigin}/`,
  })]);
});

test('production private pages are noindex and the Resident API requires sign-in', async ({ request }) => {
  test.skip(!production, 'Requires canonical production to verify deployed headers.');
  const redirects = new Map([
    ['/app', '/scanner'], ['/driver-board', '/job'], ['/operator-scanner', '/terminal?view=scanner'],
    ['/operations/control', '/operations/command#missionProgress'],
  ]);
  await Promise.all(privatePaths.map(async (path) => {
    const response = await request.get(canonicalOrigin + path, { maxRedirects: 0 });
    const target = redirects.get(path);
    if (target) {
      expect([307, 308], path).toContain(response.status());
      expect(new URL(response.headers().location, canonicalOrigin).href, path).toBe(canonicalOrigin + target);
      const destination = await request.get(canonicalOrigin + target, { maxRedirects: 0 });
      expect(destination.status(), target).toBe(200);
      expect(destination.headers()['x-robots-tag'], target).toMatch(noindex);
    } else {
      expect(response.status(), path).toBe(200);
      expect(response.headers()['x-robots-tag'], path).toMatch(noindex);
    }
  }));
  const api = await request.get(`${canonicalOrigin}/api/resident-collection`, { maxRedirects: 0 });
  expect(api.status()).toBe(401);
  expect(api.headers()['x-robots-tag']).toMatch(noindex);
});

test('preview is protected or emits noindex for anonymous requests', async ({ request }) => {
  test.skip(!previewUrl, 'Set SEO_PREVIEW_URL to run against a deployed candidate.');
  const preview = new URL(previewUrl);
  expect(preview.protocol).toBe('https:');
  expect(preview.hostname).not.toBe(new URL(canonicalOrigin).hostname);
  expect(preview.hostname).not.toBe('ocalaassetsecurity.com');
  await Promise.all(['/', '/business', '/sitemap.xml'].map(async (path) => {
    const response = await request.get(preview.origin + path, { maxRedirects: 0 });
    if ([401, 403].includes(response.status())) {
      expect(response.headers()['x-vercel-id'], path).toBeTruthy();
      return;
    }
    if ([302, 307].includes(response.status())) {
      const redirect = new URL(response.headers().location, preview.origin);
      expect(redirect.hostname, path).toBe('vercel.com');
      expect(response.headers()['x-robots-tag'], path).toMatch(noindex);
      return;
    }
    expect(response.status(), path).toBe(200);
    expect(response.headers()['x-robots-tag'], path).toMatch(noindex);
  }));
});
