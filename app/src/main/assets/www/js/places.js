/* Place lookup and driving routes, all offline:
 *  - towns and cities: GeoNames cities1000 (data/places.json, built by tools/build-places.py)
 *  - airports: OpenFlights (data/airports.js)
 *  - driving routes: Natural Earth roads + a small A* router (js/roads.js, data/roads.json) */
(function (global) {
  'use strict';
  const AIR = global.AIRPORTS || []; // [iata, name, city, country, lat, lon]
  const norm = s => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const AIR_IDX = AIR.map(a => ({ a, name: norm(a[1]) }));
  const byIata = new Map(AIR.map(a => [a[0], a]));

  const fromAirport = a => ({
    name: a[2] || a[1], country: a[3], lat: a[4], lon: a[5], code: a[0], sub: `${a[0]} · ${a[1]}, ${a[3]}`,
  });

  /* ---- towns and cities ---- */
  let P = null, loading = null;
  // folded names, with other spellings after a \n, so one search covers both
  let KEY = null;
  function ready() {
    if (P) return Promise.resolve();
    if (!loading) loading = fetch('data/places.json').then(r => r.json()).then(j => {
      KEY = j.p.map(r => norm(r[0]) + (r[6] ? '\n' + norm(r[6]).split('|').join('\n') : ''));
      P = j;
    }).catch(e => { loading = null; throw e; });
    return loading;
  }
  ready().catch(() => {});

  function fromPlace(i) {
    const r = P.p[i], country = P.c[r[1]], st = r[2] >= 0 ? P.a[r[2]] : null;
    const state = st && st[0] !== r[0] ? st[0] : '';
    return { name: r[0], country, lat: r[3] / 1e3, lon: r[4] / 1e3, sub: [state, country].filter(Boolean).join(', ') };
  }
  /** does "OR", "Oregon", "France" or "UK" fit place i? */
  function qualifies(i, qual) {
    const r = P.p[i], st = r[2] >= 0 ? P.a[r[2]] : null, c = norm(P.c[r[1]]);
    if (st && (norm(st[1]) === qual || norm(st[0]).startsWith(qual))) return true;
    return countryFits(c, qual);
  }
  function countryFits(c, qual) {
    const alias = { uk: 'united kingdom', usa: 'united states', us: 'united states', uae: 'united arab emirates' }[qual];
    return c.startsWith(qual) || (!!alias && c === alias);
  }

  /** Search by airport code, town or city (any common spelling), or airport name. Needs ready(). */
  function searchLocal(q, limit = 7) {
    let [n, qual] = norm(q).split(/\s*,\s*/);
    if (!n) return [];
    const out = [], seen = new Set();
    const push = (loc, key) => { if (!seen.has(key)) { seen.add(key); out.push(loc); } };
    if (/^[a-z]{3}$/.test(n) && byIata.has(n.toUpperCase())) push(fromAirport(byIata.get(n.toUpperCase())), 'A' + n);
    const airOk = a => !qual || countryFits(norm(a[3]), qual);
    // an airport called exactly that ("Heathrow", "Schiphol") comes first unless a town has that name too
    const airExact = n.length > 3 ? AIR_IDX.filter(r => r.name === n && airOk(r.a)) : [];
    if (P) {
      // rows are biggest first; an exact name counts as much as a place 20x the size that only starts with it
      const hits = [], nl = '\n' + n, altPrefix = n.length >= 5;
      for (let i = 0; i < KEY.length; i++) {
        const k = KEY[i];
        let s = 0;
        if (k === n || k.startsWith(n + '\n') || k.includes(nl + '\n') || k.endsWith(nl)) s = 20;
        else if (k.startsWith(n) || (altPrefix && k.includes(nl))) s = 1;
        else continue;
        if (qual && !qualifies(i, qual)) continue;
        hits.push([s * (P.p[i][5] + 1), i]);
      }
      hits.sort((a, b) => b[0] - a[0]);
      if (!hits.length || hits[0][0] < 20 * 1000) for (const r of airExact) push(fromAirport(r.a), 'A' + r.a[0]);
      for (const [, i] of hits) {
        const r = P.p[i];
        push(fromPlace(i), r[0] + '|' + r[1] + '|' + r[2]);
        if (out.length >= limit) break;
      }
    }
    for (const r of airExact) push(fromAirport(r.a), 'A' + r.a[0]);
    if (n.length > 3 && out.length < limit) for (const r of AIR_IDX) {
      if (r.name.includes(n) && airOk(r.a)) push(fromAirport(r.a), 'A' + r.a[0]);
      if (out.length >= limit) break;
    }
    return out.slice(0, limit);
  }

  /** Best single match, for the paste list and the example. */
  async function resolve(q) {
    try { await ready(); } catch (e) { /* airports still work */ }
    return searchLocal(q, 1)[0] || null;
  }

  /** Driving route along the main roads as { route: [[lon,lat],...], km }, or null when there is none. */
  async function roadRoute(a, b) {
    await global.Roads.load();
    return global.Roads.route(a, b);
  }

  global.Places = { ready, searchLocal, resolve, roadRoute };
})(window);
