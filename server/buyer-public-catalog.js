'use strict';

const { createHash } = require('node:crypto');
const { load } = require('cheerio/slim');
const { getMaterial } = require('./material-catalog');

const sources = Object.freeze({
  'cmc-orlando': { format: 'cmc', facility: 'Apopka, FL', url: 'https://www.cmcrecycling.com/locations/orlando' },
  'cmc-jacksonville': { format: 'cmc', facility: 'Jacksonville, FL', url: 'https://www.cmcrecycling.com/locations/jacksonville' },
  'cmc-gainesville': { format: 'cmc', facility: 'Gainesville, FL', url: 'https://www.cmcrecycling.com/locations/gainesville' },
  rockaway: { format: 'rockaway', facility: 'Rockaway, NJ', url: 'https://rockawayrecycling.com/scrap-metal-prices/' },
  boardsort: { format: null, facility: 'Alliance, OH', url: 'https://www.boardsort.com/payout.php' },
});

const exactGrades = new Map(Object.entries({
  'no. 1 copper': 'copper_scrap', 'no. 2 copper': 'copper_scrap',
  '#1 copper tubing / flashing': 'copper_scrap', '#2 copper tubing / bus bar': 'copper_scrap',
  '#1 bare bright wire': 'bare_copper_wire', 'lt copper': 'copper_scrap',
  'insulated cu wire #1 50%': 'copper_wire', 'insulated cu wire #2 40%': 'copper_wire',
  'yellow brass': 'brass', 'red brass': 'brass', 'aluminum cans': 'aluminum_ubc',
  'sheet aluminum': 'aluminum_scrap', 'cast aluminum': 'aluminum_scrap',
  '304 stainless steel': 'stainless_steel',
  '6061 alum (no plate/sheet)': 'aluminum_scrap', '6063 aluminum': 'aluminum_scrap',
  'aluminum clips (mlc)': 'aluminum_scrap', 'clean aluminum wheels': 'aluminum_scrap',
  'ptd aluminum siding': 'aluminum_scrap',
  'brass radiators': 'radiator', 'irony brass radiators': 'radiator',
  'clean lead': 'lead', 'lead batteries - automotive': 'battery',
  'small electric motors': 'electric_motor', 'laptop motherboards': 'circuit_board',
}));
const cmcSteelGrades = new Set(['#1 prepared', '#1 unprepared', '#2 prepared', '#2 unprepared']);
const usDay = (value) => {
  const match = value.match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (!match) return null;
  const date = `${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`;
  const parsed = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === date ? date : null;
};
const clean = (value) => value.replace(/\s+/g, ' ').trim();
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function normalizePrice(rawPrice) {
  const number = String.raw`\d{1,6}(?:,\d{3})*(?:\.\d{1,6})?`;
  const match = rawPrice.match(new RegExp(`^\\$?(${number})(?:\\s*[-–]\\s*\\$?(${number}))?\\s*/\\s*(LB|CWT|EA|EACH|GT|NT|GROSS TON|NET TON)$`, 'i'));
  if (!match) return { availability: /call for pricing|call for quote/i.test(rawPrice) ? 'quote_required' : 'unparsed' };
  const unit = match[3].toUpperCase();
  const low = Number(match[1].replaceAll(',', ''));
  const high = Number((match[2] ?? match[1]).replaceAll(',', ''));
  if (high < low) return { availability: 'unparsed' };
  const pounds = { LB: 1, CWT: 100, GT: 2240, NT: 2000, 'GROSS TON': 2240, 'NET TON': 2000 }[unit];
  return { availability: 'published', currency: 'USD', unit, low, high,
    lowPerLb: pounds ? low / pounds : null, highPerLb: pounds ? high / pounds : null };
}

function cmcRows($) {
  return $('ul.list-pricing').toArray().flatMap((section) => {
    const group = clean($(section).prev('h3').text());
    return $(section).find('li').toArray().map((row) => ({ group,
      grade: clean($(row).find('.list-pricing__list__item').text()),
      rawPrice: clean($(row).find('.list-pricing__list__action').text()),
    }));
  });
}

function rockawayRows($) {
  return $('.pricelist-content').toArray().flatMap((section) => {
    const title = $(section).prev('.price-title');
    const group = clean(title.find('h2').text());
    const sourceTimestamp = clean(title.find('.updated').text());
    return $(section).find('tbody tr').toArray().map((row) => ({ group, sourceTimestamp,
      grade: clean($(row).find('td:first-child .wrapper > a').first().text()),
      rawPrice: clean($(row).find('td.price').text()),
      listing: $(row).find('td:first-child .wrapper > a').first().attr('href') || null,
    }));
  });
}

function parseCatalog(sourceId, html) {
  const source = sources[sourceId];
  if (!source?.format) throw new Error('Source adapter is unavailable.');
  const $ = load(html);
  const rawRows = source.format === 'cmc' ? cmcRows($) : rockawayRows($);
  const sourceTimestamp = source.format === 'cmc'
    ? clean($('p').filter((_i, p) => /Last updated:/i.test($(p).text())).first().text())
    : clean($('.ticker .title p').first().text());
  const effectiveOn = usDay(sourceTimestamp);
  if (!rawRows.length || rawRows.length > 500 || rawRows.some((row) => !row.group || !row.grade || !row.rawPrice)) {
    throw new Error('The public catalog layout changed.');
  }
  const unique = new Map();
  for (const raw of rawRows) {
    const key = hash([raw.group.toLowerCase(), raw.grade.toLowerCase(), raw.listing ?? null]);
    const grade = raw.grade.toLowerCase();
    const isCmcSteel = source.format === 'cmc' && raw.group === 'Ferrous Scrap Metal Prices' && cmcSteelGrades.has(grade);
    const materialId = isCmcSteel ? 'ferrous_steel' : exactGrades.get(grade);
    const normalized = { key, ...raw, ...normalizePrice(raw.rawPrice), materialId: getMaterial(materialId)?.id ?? null };
    const duplicate = unique.get(key);
    if (duplicate && JSON.stringify(duplicate) !== JSON.stringify(normalized)) throw new Error('Conflicting rates for a single grade.');
    unique.set(key, normalized);
  }
  const rows = [...unique.values()].sort((a, b) => a.key.localeCompare(b.key));
  const counts = rows.reduce((summary, row) => {
    summary[row.availability] += 1;
    return summary;
  }, { published: 0, quote_required: 0, unparsed: 0 });
  if (!counts.published && !counts.quote_required) throw new Error('The public catalog did not contain verifiable rate rows.');
  return { effectiveOn, sourceTimestamp, counts, rows, contentHash: hash([sourceTimestamp, rows]) };
}

function sourceApproval(sourceId) {
  try {
    const approvals = JSON.parse(process.env.BUYER_PUBLIC_SOURCE_APPROVALS || '{}');
    const approval = Object.hasOwn(approvals, sourceId) ? approvals[sourceId] : null;
    return typeof approval === 'string' && approval.trim() && approval.length <= 500 ? approval.trim() : null;
  } catch {
    return null;
  }
}

function catalogFresh(effectiveOn, observedAt, now = Date.now()) {
  const published = Date.parse(`${effectiveOn}T00:00:00Z`);
  const observed = Date.parse(observedAt);
  return observed <= now && now - observed < 36 * 60 * 60 * 1000
    && published <= now && now - published < 7 * 24 * 60 * 60 * 1000;
}

async function observeCatalog(sourceId, approval, fetcher = fetch) {
  const source = sources[sourceId];
  if (!source?.format || typeof approval !== 'string' || !approval.trim() || approval.length > 500) {
    return { status: 'permission_pending' };
  }
  const base = { sourceId, facility: source.facility, url: source.url, approval: approval.trim(), observedAt: new Date().toISOString() };
  try {
    const response = await fetcher(source.url, {
      signal: AbortSignal.timeout(12000), redirect: 'error', headers: { Accept: 'text/html', 'User-Agent': 'WatchtowerPricing/1.0' },
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return { ...base, status: 'unavailable' };
    const text = await response.text();
    if (text.length > 2_000_000) return { ...base, status: 'layout_changed' };
    const catalog = parseCatalog(sourceId, text);
    const status = catalog.counts.unparsed ? 'layout_changed' : !catalog.counts.published ? 'quote_required' : 'available';
    return { ...base, ...catalog, status };
  } catch (error) {
    return { ...base, status: /catalog|single grade/i.test(error.message) ? 'layout_changed' : 'unavailable' };
  }
}

module.exports = { catalogFresh, observeCatalog, parseCatalog, sourceApproval, sources };
