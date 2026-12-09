/* Pre-cuts the Natural Earth 1:10m land into 10° tiles plus short coastline/border chunks,
 * so the app only draws what is on screen in close-ups.
 * usage: node build-hi-tiles.js <countries-10m.json> <topojson-client.js> <out.js> <polygon-clipping> */
const fs = require('fs');
const topo = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const tj = require(process.argv[3]);
const pc = require(process.argv[5]); // robust boolean ops: clean pieces, no zero-width slivers
const CELL = 10, DENS = 0.25, RND = v => Math.round(v * 1e3) / 1e3;
const D2R = Math.PI / 180;
const dist = (a, b) => { const h = Math.sin((b[1] - a[1]) * D2R / 2) ** 2 + Math.cos(a[1] * D2R) * Math.cos(b[1] * D2R) * Math.sin((b[0] - a[0]) * D2R / 2) ** 2; return 2 * Math.asin(Math.min(1, Math.sqrt(h))); };

// insert points along runs that lie on the tile border, at shared absolute positions, so
// neighboring tiles' edges match exactly when drawn as great-circle segments
let dropped = 0;
/** even-odd point-in-polygon over all rings (planar lon/lat, same plane the cutter works in) */
function inPoly([px, py], rings) {
  let inside = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** a point strictly inside a polygon piece (outer ring minus holes), or null */
function interiorPoint(piece) {
  const outer = piece[0];
  let y0 = Infinity, y1 = -Infinity;
  for (const [, y] of outer) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  for (const f of [0.5, 0.37, 0.63, 0.21, 0.79]) {
    const y = y0 + (y1 - y0) * f + 1e-7, xs = [];
    for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) {
      const [xi, yi] = outer[i], [xj, yj] = outer[j];
      if ((yi > y) !== (yj > y)) xs.push((xj - xi) * (y - yi) / (yj - yi) + xi);
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      if (xs[k + 1] - xs[k] < 1e-6) continue;
      const pt = [(xs[k] + xs[k + 1]) / 2, y];
      if (inPoly(pt, piece)) return pt;
    }
  }
  return null;
}
function densify(ring, x0, y0, x1, y1) {
  const out = [];
  const on = (v, e) => Math.abs(v - e) < 1e-9;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    out.push(p);
    for (const [k, e] of [[1, y0], [1, y1], [0, x0], [0, x1]]) {
      if (on(p[k], e) && on(q[k], e)) {
        const j = 1 - k, a = p[j], b = q[j], dir = Math.sign(b - a);
        if (!dir) break;
        let g = dir > 0 ? Math.floor(a / DENS + 1) * DENS : Math.ceil(a / DENS - 1) * DENS;
        while ((b - g) * dir > 1e-9) { const pt = [0, 0]; pt[k] = e; pt[j] = g; out.push(pt); g += dir * DENS; }
        break;
      }
    }
  }
  return out;
}
const ringArea = r => { let s = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; s += p[0] * q[1] - q[0] * p[1]; } return s / 2; };

const land = tj.feature(topo, topo.objects.land);
const polys = [];
(land.features || [land]).forEach(f => { const g = f.geometry; (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).forEach(p => polys.push(unwrapPoly(p))); });

// Shapes that cross the 180° meridian (Eurasia via Chukotka, Fiji, ...) jump from +180 to
// -180 in their coordinates. Cut naively in flat lon/lat, that jump becomes a band of fake
// land right around the world. Make such rings continuous (longitudes past 180 allowed);
// tiles beyond ±180 are folded back afterwards. Rings that wind round a pole (Antarctica)
// can't be unwrapped and are left as they are.
function unwrapRing(ring) {
  const out = [ring[0].slice()];
  for (let i = 1; i < ring.length; i++) {
    let x = ring[i][0];
    const px = out[i - 1][0];
    while (x - px > 180) x -= 360;
    while (x - px < -180) x += 360;
    out.push([x, ring[i][1]]);
  }
  const closes = Math.abs(out[out.length - 1][0] - out[0][0]) < 1e-6;
  return closes ? out : ring;
}
function unwrapPoly(p) {
  const outer = unwrapRing(p[0]);
  if (outer === p[0]) return p;
  let mx = 0; for (const [x] of outer) mx += x; mx /= outer.length;
  return [outer].concat(p.slice(1).map(h => {
    const u = unwrapRing(h); let hx = 0; for (const [x] of u) hx += x; hx /= u.length;
    const k = Math.round((mx - hx) / 360) * 360;
    return u.map(([x, y]) => [x + k, y]);
  }));
}

// polygon-clipping occasionally trips on floating-point edge cases: retry with the
// rectangle nudged by a microscopic amount (far below the 1/1000° output precision)
function clipRetry(geom, x0, y0, x1, y1) {
  for (const e of [0, 1e-7, -1e-7, 3e-7, -3e-7, 1e-6]) {
    try { return pc.intersection(geom, [[[x0 + e, y0 + e], [x1 - e, y0 + e], [x1 - e, y1 - e], [x0 + e, y1 - e], [x0 + e, y0 + e]]]); } catch (err) { /* try next nudge */ }
  }
  return null;
}
// last resort: cut a stubborn tile as four quarters (recursively); pieces share the tile
function clipSplit(geom, x0, y0, x1, y1, depth) {
  if (depth > 8) return null;
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, out = [];
  for (const [a, b, c, d] of [[x0, y0, mx, my], [mx, y0, x1, my], [x0, my, mx, y1], [mx, my, x1, y1]]) {
    const r = clipRetry(geom, a, b, c, d) || clipSplit(geom, a, b, c, d, depth + 1);
    if (!r) { console.warn('  lost sub-square', a, b, c, d); continue; }
    out.push(...r);
  }
  return out;
}
const cells = new Map();
for (const poly of polys) {
  const ext = poly[0];
  let bx0 = 180, by0 = 90, bx1 = -180, by1 = -90;
  for (const [x, y] of ext) { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); by0 = Math.min(by0, y); by1 = Math.max(by1, y); }
  const rect = (x0, y0, x1, y1) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
  for (let cx = Math.floor(bx0 / CELL) * CELL; cx < bx1; cx += CELL) {
    // two-stage cut (column, then tile) keeps the big continents fast to process
    let col;
    col = clipRetry(poly, cx, -90, cx + CELL, 90);
    if (!col) { console.warn('column clip failed at', cx, '- cutting tiles from the full shape'); col = poly; }
    if (!col.length) continue;
    for (let cy = Math.floor(by0 / CELL) * CELL; cy < by1; cy += CELL) {
    const x0 = cx, y0 = cy, x1 = cx + CELL, y1 = cy + CELL;
    let pieces;
    pieces = clipRetry(col, x0, y0, x1, y1) || clipSplit(col, x0, y0, x1, y1, 0);
    if (!pieces) { console.warn('tile clip failed', cx, cy); continue; }
    if (!pieces.length) continue;
    const sh = cx >= 180 ? -360 : cx < -180 ? 360 : 0; // fold unwrapped tiles back into -180..180
    const key = (cx + sh) + ',' + cy;
    if (!cells.has(key)) cells.set(key, { c: [cx + sh + CELL / 2, cy + CELL / 2], polys: [] });
    for (const piece of pieces) {
      // sanity check: a failed/retried cut can hand back pieces that cover open water
      // (e.g. straight bands copied across the Davis Strait); keep only pieces whose
      // interior is really inside the source land shape
      const ip = interiorPoint(piece);
      if (ip && !inPoly(ip, poly)) { dropped++; continue; }
      const rings = piece.map(ring => {
        const open = ring.slice(0, -1);
        const d = densify(open, x0, y0, x1, y1).map(([x, y]) => [RND(x + sh), RND(y)]);
        d.push(d[0]);
        return d;
      }).filter(r => r.length >= 4 && Math.abs(ringArea(r)) > 1e-9);
      if (rings.length) cells.get(key).polys.push(rings);
    }
    }
  }
}
const circleOf = (center, coordsList) => { let r = 0; for (const co of coordsList) for (const p of co) r = Math.max(r, dist(center, p)); return +r.toFixed(4); };
const tiles = [...cells.values()].map(t => ({ c: t.c, r: circleOf(t.c, t.polys.flat()), p: t.polys }));

// coastline + border chunks (short lines, culled individually)
function chunks(lines, n) {
  const out = [];
  for (const line of lines) for (let i = 0; i < line.length - 1; i += n) {
    const seg = line.slice(i, i + n + 1).map(([x, y]) => [RND(x > 180 ? x - 360 : x < -180 ? x + 360 : x), RND(y)]);
    const mid = seg[seg.length >> 1];
    out.push({ c: mid, r: circleOf(mid, [seg]), l: seg });
  }
  return out;
}
const coast = chunks(polys.flat(), 150);
const borders = chunks(tj.mesh(topo, topo.objects.countries, (a, b) => a !== b).coordinates, 150);
// compact: each line/ring -> delta-encoded integers in 1/1000 degree
const enc = line => { const o = []; let px = 0, py = 0; for (const [x, y] of line) { const ix = Math.round(x * 1e3), iy = Math.round(y * 1e3); o.push(ix - px, iy - py); px = ix; py = iy; } return o; };
const out = {
  tiles: tiles.map(t => [t.c, t.r, t.p.map(rings => rings.map(enc))]),
  coast: coast.map(k => [k.c, k.r, enc(k.l)]),
  borders: borders.map(k => [k.c, k.r, enc(k.l)]),
};
console.log('dropped', dropped, 'pieces outside the source land');
fs.writeFileSync(process.argv[4], 'window.WORLD_HI_TILES=' + JSON.stringify(out) + ';');
console.log('tiles', tiles.length, 'coast chunks', coast.length, 'border chunks', borders.length);
