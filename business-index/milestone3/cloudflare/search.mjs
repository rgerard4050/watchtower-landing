const allowed = new Set(['q', 'city', 'county', 'state', 'industry', 'website', 'limit', 'page', 'suggest']);
const normalize = s => s.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function check(condition) {
  if (!condition) throw new RangeError('Invalid search parameters');
}

export function plan(params, useGeo = true) {
  const input = Object.create(null);
  for (const [key, value] of params) {
    check(allowed.has(key) && !(key in input) && value.length <= (key === 'industry' ? 140 : 100)
      && !/[\p{Cc}\uFFFD]/u.test(value));
    input[key] = value.trim();
  }
  const { q = '', city = '', county = '', state = '', industry = '', website = '',
    limit = '36', page = '1' } = input;
  check(/^[1-9]\d?$/.test(limit) && +limit <= 36 && /^[1-9]\d{0,2}$/.test(page)
    && +page <= 100 && (!state || /^[a-z]{2}$/i.test(state)) && ['', 'yes', 'no'].includes(website));
  const suggest = input.suggest === '1';
  check(input.suggest === undefined || (suggest && normalize(q).length >= 2 && +limit <= 5 && +page === 1));
  const terms = normalize(q).split(' ').filter(t => t && (suggest || !['near', 'in'].includes(t)));
  const sector = normalize(industry).split(' ').filter(Boolean);
  check(terms.length + sector.length <= 16 && (!q || terms.length) && (!industry || sector.length));
  const name = terms.join(' ');
  const match = [...(suggest ? [] : terms).map(t => '"' + t + '"*'), ...sector.map(t => 'industry:"' + t + '"*')];
  const where = [], args = [];
  function condition(expr, value) {
    where.push(expr);
    args.push(value);
  }
  if (match.length) condition('terms MATCH ?', match.join(' AND '));
  // Normalization only retains letters, digits and spaces. Seek to the first
  // matching name and stop at the page limit instead of sorting every hit.
  if (suggest) {
    condition('p.normalized >= ?', name);
    condition('p.normalized < ?', name + '\u{10ffff}');
  }
  if (state) condition('p.state = ?', state.toUpperCase());
  if (city) {
    check(normalize(city));
    condition('p.city_key = ?', normalize(city));
  }
  if (county) {
    check(normalize(county));
    condition('p.county_key = ?', normalize(county).replace(/ county$/, ''));
  }
  if (website) condition('p.has_website = ?', Number(website === 'yes'));
  check(where.length);
  // FTS drives the rowid lookups even for unselective filters such as state.
  const source = match.length ? 'terms CROSS JOIN places p ON p.rowid=terms.rowid' : 'places p';
  const rank = name && !suggest ? 'CASE WHEN p.normalized=? THEN 0 WHEN p.normalized LIKE ? THEN 1 WHEN p.normalized LIKE ? THEN 2 ELSE 3 END,' : '';
  if (rank) args.push(name, name + '%', '%' + name + '%');
  const offset = (+page - 1) * +limit;
  const fields = 'SELECT p.id,p.name,p.slug,p.city,p.county,p.state,p.industry,p.address,p.postal,p.latitude,p.longitude,p.has_website FROM ';
  const order = ' ORDER BY ' + rank + ' p.normalized,p.rowid';
  const geo = useGeo && !suggest && !sector.length && where.length === 1 && /^[a-z]{3,}$|^[0-9]{5}$/.test(name);
  if (geo) {
    // Mutually exclusive branches. Missing keys keep the regular FTS plan,
    // including businesses outside the named city and all ranking tiers.
    const sql = 'SELECT * FROM (' + fields +
      'geo_hits g CROSS JOIN places p ON p.rowid=g.place WHERE g.token=? AND g.pos>? ORDER BY g.pos LIMIT ?)' +
      ' UNION ALL SELECT * FROM (' + fields + source +
      ' WHERE terms MATCH ?' + order +
      // A WHERE guard still visits FTS postings. LIMIT 0 skips opening that cursor.
      ' LIMIT CASE WHEN EXISTS (SELECT 1 FROM geo_hits WHERE token=?) THEN 0 ELSE ? END OFFSET ?)';
    return {sql, args:[name,offset,+limit+1,...args,name,+limit+1,offset], limit:+limit, page:+page};
  }
  return {sql:fields + source + ' WHERE ' + where.join(' AND ') + order + ' LIMIT ? OFFSET ?',
    args:[...args,+limit+1,offset], limit:+limit, page:+page};
}

function reply(data, status = 200, headers = {}) {
  return Response.json(data, {status, headers: {'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers}});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/search') return reply({error:'Not found'},404);
    if (request.method !== 'GET') return reply({error:'GET required'},405,{Allow:'GET'});
    let query;
    try {
      check(url.search.length <= 1800 && !/%(?![0-9A-F]{2})/i.test(url.search));
      query = plan(url.searchParams);
    } catch {
      return reply({error:'Invalid search parameters'},400);
    }
    const {sql,args,page,limit} = query;
    try {
      const {results} = await env.SEARCH.prepare(sql).bind(...args).all();
      return reply({items: results.slice(0,limit), page, hasMore: page < 100 && results.length > limit});
    } catch {
      return reply({error:'Directory search unavailable'},503);
    }
  }
};
