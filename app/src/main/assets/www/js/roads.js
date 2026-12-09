/* Offline driving routes on Natural Earth's major roads (data/roads.json, built by
 * tools/build-roads.py). The router prefers highways, joins each trip end to a nearby road
 * junction, and falls back to null (a smooth line) when the two places aren't connected by road. */
(function (global) {
  'use strict';
  const Q = 1000, D2R = Math.PI / 180, RE = 6371;
  // cost per km by road class: highway, secondary highway, road, track, ferry
  const COST = [1, 1.15, 1.3, 1.6, 1.8];
  const CELL = 1; // spatial index cell, degrees

  let G = null, loading = null;

  function hav(lon1, lat1, lon2, lat2) {
    const a = Math.sin((lat2 - lat1) * D2R / 2) ** 2 + Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin((lon2 - lon1) * D2R / 2) ** 2;
    return 2 * RE * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  /** turn the compact JSON into an adjacency list with edge shapes and lengths */
  function prepare(J) {
    const nn = J.n.length / 2, X = new Float64Array(nn), Y = new Float64Array(nn);
    for (let i = 0; i < nn; i++) { X[i] = J.n[2 * i] / Q; Y[i] = J.n[2 * i + 1] / Q; }
    const adj = Array.from({ length: nn }, () => []);
    const edges = J.e.map(e => {
      const a = e[0], b = e[1], cls = e[2], pts = [[X[a], Y[a]]];
      let px = J.n[2 * a], py = J.n[2 * a + 1];
      for (let i = 3; i < e.length; i += 2) { px += e[i]; py += e[i + 1]; pts.push([px / Q, py / Q]); }
      pts.push([X[b], Y[b]]);
      let km = 0; for (let i = 1; i < pts.length; i++) km += hav(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
      return { a, b, cls, pts, km };
    });
    edges.forEach((ed, i) => { adj[ed.a].push(i); adj[ed.b].push(i); });
    const grid = new Map();
    for (let i = 0; i < nn; i++) {
      if (!adj[i].length) continue;
      const k = Math.floor(X[i] / CELL) + ',' + Math.floor(Y[i] / CELL);
      (grid.get(k) || grid.set(k, []).get(k)).push(i);
    }
    return { X, Y, adj, edges, grid };
  }

  function load() {
    if (G) return Promise.resolve(G);
    if (!loading) loading = fetch('data/roads.json').then(r => r.json()).then(J => (G = prepare(J)));
    return loading;
  }

  /** junctions within `km` of a place, nearest first */
  function near(lon, lat, km) {
    const out = [], r = Math.ceil(km / 111 / Math.max(0.2, Math.cos(lat * D2R)) / CELL) + 1, ry = Math.ceil(km / 111 / CELL) + 1;
    const cx = Math.floor(lon / CELL), cy = Math.floor(lat / CELL);
    for (let dx = -r; dx <= r; dx++) for (let dy = -ry; dy <= ry; dy++) {
      let gx = cx + dx; if (gx * CELL >= 180) gx -= 360 / CELL; if (gx * CELL < -180) gx += 360 / CELL;
      const c = G.grid.get(gx + ',' + (cy + dy)); if (!c) continue;
      for (const i of c) { const d = hav(lon, lat, G.X[i], G.Y[i]); if (d <= km) out.push([d, i]); }
    }
    return out.sort((p, q) => p[0] - q[0]);
  }

  /** binary heap of [priority, node] */
  class Heap {
    constructor() { this.a = []; }
    push(p, v) { const a = this.a; a.push([p, v]); let i = a.length - 1; while (i) { const j = (i - 1) >> 1; if (a[j][0] <= a[i][0]) break; [a[i], a[j]] = [a[j], a[i]]; i = j; } }
    pop() {
      const a = this.a, top = a[0], last = a.pop();
      if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[i], a[m]] = [a[m], a[i]]; i = m; } }
      return top;
    }
    get size() { return this.a.length; }
  }

  /** A* from several start junctions (each with a starting cost) to several goal junctions */
  function search(starts, goals, toLon, toLat) {
    const { X, Y, adj, edges } = G, best = new Map(), from = new Map(), goalCost = new Map(goals.map(([c, i]) => [i, c]));
    const h = i => hav(X[i], Y[i], toLon, toLat); // admissible: no road costs less than 1 per km
    const H = new Heap();
    for (const [c, i] of starts) if (!best.has(i) || c < best.get(i)) { best.set(i, c); from.set(i, -1); H.push(c + h(i), i); }
    let found = -1, foundCost = Infinity, steps = 0;
    while (H.size && steps++ < 400000) {
      const [f, i] = H.pop();
      if (f >= foundCost) break;
      const g = best.get(i);
      if (f > g + h(i) + 1e-9) continue; // stale
      if (goalCost.has(i) && g + goalCost.get(i) < foundCost) { found = i; foundCost = g + goalCost.get(i); }
      for (const ei of adj[i]) {
        const e = edges[ei], j = e.a === i ? e.b : e.a, ng = g + e.km * COST[e.cls];
        if (!best.has(j) || ng < best.get(j) - 1e-9) { best.set(j, ng); from.set(j, ei); H.push(ng + h(j), j); }
      }
    }
    if (found < 0) return null;
    const chain = []; let i = found;
    while (from.get(i) !== -1) { const ei = from.get(i); chain.push([ei, i]); const e = edges[ei]; i = e.a === i ? e.b : e.a; }
    return { start: i, end: found, chain: chain.reverse() };
  }

  /** Driving route between two places: { route: [[lon, lat], ...], km } or null if no road links them */
  async function route(a, b) {
    await load();
    const direct = hav(a.lon, a.lat, b.lon, b.lat);
    if (direct < 1) return null;
    // join each end to nearby junctions (the last bit to a town is usually off the major roads)
    const reach = Math.min(120, Math.max(25, direct * 0.5));
    const sN = near(a.lon, a.lat, reach).slice(0, 12), gN = near(b.lon, b.lat, reach).slice(0, 12);
    if (!sN.length || !gN.length) return null;
    const LINK = 1.5; // the unmapped last stretch counts a bit extra, so a nearer junction wins
    const res = search(sN.map(([d, i]) => [d * LINK, i]), gN.map(([d, i]) => [d * LINK, i]), b.lon, b.lat);
    if (!res) return null;
    const { X, Y, edges } = G, pts = [[a.lon, a.lat], [X[res.start], Y[res.start]]];
    let km = hav(a.lon, a.lat, X[res.start], Y[res.start]);
    for (const [ei, to] of res.chain) {
      const e = edges[ei], seg = e.b === to ? e.pts : e.pts.slice().reverse();
      for (let k = 1; k < seg.length; k++) pts.push(seg[k]);
      km += e.km;
    }
    pts.push([b.lon, b.lat]); km += hav(X[res.end], Y[res.end], b.lon, b.lat);
    if (km > direct * 3.5 + 50) return null; // a silly detour: the road network is missing a link here
    return { route: pts.map(([x, y]) => [+x.toFixed(4), +y.toFixed(4)]), km: km * 1.05 }; // +5% for the curves the simplified roads cut
  }

  global.Roads = { load, route, _hav: hav };
})(typeof window !== 'undefined' ? window : globalThis);
