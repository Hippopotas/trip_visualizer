/* Yoji – globe animation engine.
 * draw(t) is a pure function of time, so live preview, scrubbing and
 * frame-by-frame video export all render identical frames. */
(function (global) {
  'use strict';

  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeInOutSine = t => -(Math.cos(Math.PI * t) - 1) / 2;
  const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
  const easeOutBack = t => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
  const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

  /* ---------- sphere math ---------- */
  function angDist(a, b) { // radians between [lon,lat] points
    const dLat = (b[1] - a[1]) * D2R, dLon = (b[0] - a[0]) * D2R;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * D2R) * Math.cos(b[1] * D2R) * Math.sin(dLon / 2) ** 2;
    return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  const haversineKm = (a, b) => angDist([a.lon, a.lat], [b.lon, b.lat]) * 6371;
  function slerp(a, b, t) { // great-circle interpolation of [lon,lat]
    const f1 = a[1] * D2R, l1 = a[0] * D2R, f2 = b[1] * D2R, l2 = b[0] * D2R;
    const v1 = [Math.cos(f1) * Math.cos(l1), Math.cos(f1) * Math.sin(l1), Math.sin(f1)];
    const v2 = [Math.cos(f2) * Math.cos(l2), Math.cos(f2) * Math.sin(l2), Math.sin(f2)];
    const om = Math.acos(clamp(v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2], -1, 1));
    if (om < 1e-9) return a.slice();
    const so = Math.sin(om), s1 = Math.sin((1 - t) * om) / so, s2 = Math.sin(t * om) / so;
    const x = s1 * v1[0] + s2 * v2[0], y = s1 * v1[1] + s2 * v2[1], z = s1 * v1[2] + s2 * v2[2];
    return [Math.atan2(y, x) * R2D, Math.atan2(z, Math.hypot(x, y)) * R2D];
  }
  /** Mean direction of points (good globe center for a set of places). */
  function centroid(pts) {
    let x = 0, y = 0, z = 0;
    for (const [lon, lat] of pts) {
      const f = lat * D2R, l = lon * D2R;
      x += Math.cos(f) * Math.cos(l); y += Math.cos(f) * Math.sin(l); z += Math.sin(f);
    }
    const n = Math.hypot(x, y, z);
    if (n < 1e-9) return pts[0] ? pts[0].slice() : [0, 20];
    return [Math.atan2(y, x) * R2D, Math.atan2(z, Math.hypot(x, y)) * R2D];
  }

  /** A path over the globe: ground track + arc height profile. */
  class GlobePath {
    constructor(lonlats, peak) {
      this.pts = lonlats;
      this.peak = peak; // max altitude in globe radii (0 for road trips)
      this.cum = [0];
      for (let i = 1; i < lonlats.length; i++) this.cum.push(this.cum[i - 1] + angDist(lonlats[i - 1], lonlats[i]));
      this.len = this.cum[this.cum.length - 1] || 1e-12;
    }
    indexAt(s) {
      const target = clamp(s, 0, 1) * this.len;
      let lo = 0, hi = this.cum.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.cum[mid] <= target) lo = mid; else hi = mid - 1; }
      return Math.min(lo, this.pts.length - 2);
    }
    ground(s) {
      if (this.pts.length < 2) return this.pts[0].slice();
      const target = clamp(s, 0, 1) * this.len, i = this.indexAt(s);
      const seg = this.cum[i + 1] - this.cum[i];
      return slerp(this.pts[i], this.pts[i + 1], seg > 0 ? (target - this.cum[i]) / seg : 0);
    }
    /** flight profile: climb out, hold cruising altitude, descend and land.
     *  Climb takes ~400 km of ground and descent ~450 km (less on short hops). */
    alt(s) {
      if (!this.peak) return 0;
      const x = clamp(s, 0, 1) * this.len, L = this.len;
      const up = Math.min(0.32 * L, 400 / 6371), down = Math.min(0.4 * L, 450 / 6371);
      const a = clamp(x / up, 0, 1), d = clamp((L - x) / down, 0, 1);
      return this.peak * Math.min(1 - (1 - a) * (1 - a), d * d * (3 - 2 * d));
    }
    sFor(i) { return this.cum[i] / this.len; }
  }

  /* ---------- camera ---------- */
  /** straight camera move: pan the center and change zoom directly, with no pull-out in between.
   *  cost ~ how much the picture changes (zoom ratio + pan distance in screen widths) */
  function directInterp(a, b, W) {
    const d = angDist(a.c, b.c), z = Math.log(b.R / a.R);
    const pan = d * Math.sqrt(a.R * b.R) / W;
    const fn = t => ({ c: slerp(a.c, b.c, t), R: Math.exp(Math.log(a.R) + z * t) });
    fn.cost = Math.abs(z) + Math.min(pan, 6);
    return fn;
  }

  /* ---------- styles ---------- */
  const STYLES = {
    midnight: { name: 'Midnight', space: ['#0d1a2e', '#03060d'], stars: true, ocean: ['#1d4f7a', '#0a2440'], land: '#2c5a3f', landHi: '#3d7553',
      border: 'rgba(220,240,255,0.22)', coast: 'rgba(200,235,255,0.28)', grat: 'rgba(160,210,255,0.08)', atmo: 'rgba(110,180,255,',
      panel: 'rgba(7,14,26,0.80)', panelText: '#ffffff', panelSub: 'rgba(255,255,255,0.68)', labelBg: 'rgba(7,14,26,0.88)', labelText: '#ffffff', header: '#ffffff', dark: true, river: 'rgba(90,150,200,0.75)', state: 'rgba(220,240,255,0.13)' },
    atlas: { name: 'Atlas', space: ['#e9eef3', '#c8d3de'], stars: false, ocean: ['#a9d3ec', '#6ea7cd'], land: '#efe6cf', landHi: '#f7f1e2',
      border: 'rgba(120,95,60,0.35)', coast: 'rgba(60,100,130,0.35)', grat: 'rgba(40,80,120,0.10)', atmo: 'rgba(120,180,230,',
      panel: 'rgba(255,255,255,0.92)', panelText: '#18222f', panelSub: 'rgba(24,34,47,0.62)', labelBg: 'rgba(255,255,255,0.96)', labelText: '#18222f', header: '#18222f', dark: false, river: 'rgba(90,150,200,0.8)', state: 'rgba(120,95,60,0.25)' },
    neon: { name: 'Neon', space: ['#120a24', '#040208'], stars: true, ocean: ['#1a1240', '#0b0720'], land: '#2b2160', landHi: '#3a2d80',
      border: 'rgba(255,120,220,0.30)', coast: 'rgba(130,200,255,0.45)', grat: 'rgba(160,120,255,0.12)', atmo: 'rgba(190,110,255,',
      panel: 'rgba(18,10,36,0.84)', panelText: '#fbf3ff', panelSub: 'rgba(251,243,255,0.66)', labelBg: 'rgba(18,10,36,0.9)', labelText: '#fbf3ff', header: '#fbf3ff', dark: true, river: 'rgba(110,90,230,0.8)', state: 'rgba(255,120,220,0.16)' },
    desert: { name: 'Desert', space: ['#2b1d16', '#0d0806'], stars: true, ocean: ['#2e6d7d', '#123844'], land: '#c9a46b', landHi: '#dcbb83',
      border: 'rgba(80,50,20,0.35)', coast: 'rgba(255,240,210,0.35)', grat: 'rgba(255,220,170,0.08)', atmo: 'rgba(255,200,140,',
      panel: 'rgba(26,16,10,0.82)', panelText: '#fff6ea', panelSub: 'rgba(255,246,234,0.68)', labelBg: 'rgba(26,16,10,0.9)', labelText: '#fff6ea', header: '#fff6ea', dark: true, river: 'rgba(60,130,145,0.85)', state: 'rgba(80,50,20,0.25)' },
  };
  const resolveStyle = key => STYLES[key] || STYLES.midnight;

  /* ---------- geometry from bundled Natural Earth data ---------- */
  const GEO = {};
  function geo(lo) { // lo: lighter 1:110m data for zoomed-out views, 1:50m for close-ups
    const k = lo && global.WORLD_TOPO_LO ? 'lo' : 'hi';
    if (GEO[k]) return GEO[k];
    const topo = k === 'lo' ? global.WORLD_TOPO_LO : global.WORLD_TOPO, tj = global.topojson;
    const land = tj.feature(topo, topo.objects.land || topo.objects.countries);
    const borders = tj.mesh(topo, topo.objects.countries, (a, b) => a !== b);
    // split into pieces with bounding circles, so only what can be on screen gets drawn
    const polys = [];
    for (const f of land.features || [land]) {
      const g = f.geometry || f;
      if (g.type === 'Polygon') polys.push(g.coordinates); else if (g.type === 'MultiPolygon') polys.push(...g.coordinates);
    }
    GEO[k] = {
      land, borders, grat: global.d3.geoGraticule10(),
      landParts: polys.map(c => bcircle({ type: 'Polygon', coordinates: c })),
      borderParts: borders.coordinates.map(c => bcircle({ type: 'LineString', coordinates: c })),
    };
    return GEO[k];
  }

  const wrapAngle = a => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
  const lerpAngle = (a, b, t) => a + wrapAngle(b - a) * t;

  /** 1:10m data, pre-cut into 10° tiles and short line chunks (tools/build-hi-tiles.js),
   *  so close-ups only draw what is on screen. */
  let HI = null;
  function hiGeo() {
    if (HI || !global.WORLD_HI_TILES) return HI;
    const d3 = global.d3, T = global.WORLD_HI_TILES;
    const dec = a => { const o = []; let x = 0, y = 0; for (let i = 0; i < a.length; i += 2) { x += a[i]; y += a[i + 1]; o.push([x / 1e3, y / 1e3]); } return o; };
    const tiles = T.tiles.map(([c, r, polys]) => {
      const coords = polys.map(rings => {
        let poly = { type: 'Polygon', coordinates: rings.map(dec) };
        if (d3.geoArea(poly) > 2 * Math.PI) poly.coordinates.forEach(ring => ring.reverse()); // keep d3's winding
        return poly.coordinates;
      });
      return { c, r, g: { type: 'MultiPolygon', coordinates: coords } };
    });
    const lines = list => list.map(([c, r, l]) => ({ c, r, g: { type: 'LineString', coordinates: dec(l) } }));
    HI = { land: tiles, coast: lines(T.coast), borders: lines(T.borders) };
    return HI;
  }

  function bcircle(g) {
    const d3 = global.d3, c = d3.geoCentroid(g); let r = 0;
    const visit = co => { if (typeof co[0] === 'number') r = Math.max(r, d3.geoDistance(c, co)); else co.forEach(visit); };
    visit(g.coordinates);
    return { g, c, r };
  }
  let EXTRA = null;
  function extraGeo() {
    if (EXTRA || !global.WORLD_EXTRA) return EXTRA;
    const X = global.WORLD_EXTRA;
    EXTRA = { lakes: X.lakes.map(bcircle), rivers: X.rivers.map(bcircle), states: X.states.map(bcircle) };
    return EXTRA;
  }

  const TRAVEL_SLOW = 1.12; // vehicles take 12% longer than the base timings below
  // The 1:10m map takes over once 1 km is this many pixels at the focus point. Below that its
  // extra detail is smaller than a pixel and only costs time (1:50m is about a vertex per 5 km).
  const HI_PX_PER_KM = 0.6;
  /* ---------- drawing helpers ---------- */
  function rrect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  const SYS = 'Roboto, "Segoe UI", system-ui, -apple-system, sans-serif';
  /** Font pairs: h for headings (title, totals, city and route names), b for everything else.
   *  hw forces the heading weight (Bebas Neue has one), hs scales headings (condensed faces
   *  need a bit more size), caps puts headings in capitals. Files are bundled (css/fonts.css). */
  const FONT_PAIRS = {
    classic:   { name: 'Classic',   h: SYS, b: SYS },
    editorial: { name: 'Editorial', h: '"Playfair Display", Georgia, serif', b: '"Source Sans 3", ' + SYS },
    playful:   { name: 'Playful',   h: 'Fredoka, ' + SYS, b: 'Nunito, ' + SYS, hw: 600 },
    poster:    { name: 'Poster',    h: '"Bebas Neue", Impact, ' + SYS, b: '"Work Sans", ' + SYS, hw: 400, hs: 1.22, caps: true },
    modern:    { name: 'Modern',    h: 'Montserrat, ' + SYS, b: 'Inter, ' + SYS },
    techy:     { name: 'Techy',     h: '"Space Grotesk", ' + SYS, b: '"Space Mono", monospace', hw: 700, bw: 700, bs: 0.9 },
  };
  let FP = FONT_PAIRS.classic; // the pair in use (set at the start of each frame)
  /** role 'h' heading or 'b' body */
  const font = (w, px, role = 'b') => {
    const h = role === 'h', fam = h ? FP.h : FP.b;
    const wt = h ? FP.hw || w : FP.bw && w >= 600 ? FP.bw : w, sc = (h ? FP.hs : FP.bs) || 1;
    return `${wt} ${Math.max(1, Math.round(px * sc))}px ${fam}`;
  };
  const caps = (text, role) => (role === 'h' && FP.caps ? text.toUpperCase() : text);
  function fitFont(ctx, text, weight, px, maxW, role = 'b') {
    ctx.font = font(weight, px, role);
    const w = ctx.measureText(caps(text, role)).width;
    if (w > maxW) { px *= maxW / w; ctx.font = font(weight, px, role); }
    return px;
  }
  /** wait until a pair's files are loaded, so the first frame (and the video) uses them */
  function loadFonts(key) {
    const P = FONT_PAIRS[key];
    if (!P || P === FONT_PAIRS.classic || !global.document || !document.fonts) return Promise.resolve();
    const w = [P.hw || 800, P.hw || 700].concat([500, 600, 700, 800]);
    return Promise.all([...new Set(w.map((x, i) => `${x} 40px ${i < 2 ? P.h : P.b}`))].map(f => document.fonts.load(f, 'AzÉé→').catch(() => null)));
  }
  /* Plane (top view, nose at +x, unit = half length). Livery picks up the route color. */
  function mirror(half) { return half.concat(half.slice().reverse().map(([x, y]) => [x, -y])); }
  const WING = [[0.28, 0.1], [-0.12, 0.98], [-0.34, 0.98], [-0.2, 0.1]];
  const TAIL = [[-0.66, 0.08], [-0.86, 0.42], [-0.98, 0.42], [-0.92, 0.06]];
  function poly(ctx, pts, flip) { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, flip ? -y : y) : ctx.moveTo(x, flip ? -y : y))); ctx.closePath(); }
  function fuselage(ctx) {
    ctx.beginPath(); ctx.moveTo(1.02, 0);
    ctx.bezierCurveTo(1.0, 0.1, 0.86, 0.13, 0.68, 0.13); ctx.lineTo(-0.8, 0.1);
    ctx.quadraticCurveTo(-1.04, 0.07, -1.04, 0); ctx.quadraticCurveTo(-1.04, -0.07, -0.8, -0.1);
    ctx.lineTo(0.68, -0.13); ctx.bezierCurveTo(0.86, -0.13, 1.0, -0.1, 1.02, 0); ctx.closePath();
  }
  function planeSilhouette(ctx) { for (const f of [false, true]) { poly(ctx, WING, f); ctx.fill(); poly(ctx, TAIL, f); ctx.fill(); } fuselage(ctx); ctx.fill(); }
  /* flat (top-view) plane, used for the small badge on the caption card */
  function lift(pts, up, h) { return pts.map(([x, y]) => [x + up[0] * h, y + up[1] * h]); }
  function polyAt(ctx, pts, up, h, flip) { poly(ctx, lift(flip ? pts.map(([x, y]) => [x, -y]) : pts, up, h)); }
  function drawPlane(ctx, x, y, ang, size, accent, bank = 0, up = [0, 0], t = 0) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(ang); ctx.scale(size, size * (1 - 0.14 * Math.abs(bank)));
    ctx.lineJoin = 'round';
    const white = ctx.createLinearGradient(0, -1, 0, 1);
    white.addColorStop(0, '#f4f7fb'); white.addColorStop(0.45, '#ffffff'); white.addColorStop(1, '#bfc9d6');
    const dark = shade(accent, -0.35);
    // halo so the plane pops on any map
    ctx.strokeStyle = 'rgba(10,15,30,0.35)'; ctx.lineWidth = 0.1;
    for (const f of [false, true]) { poly(ctx, WING, f); ctx.stroke(); poly(ctx, TAIL, f); ctx.stroke(); }
    fuselage(ctx); ctx.stroke();
    // wings (low-mounted): white with a darker trailing edge, colored tips
    for (const f of [false, true]) {
      const k = f ? -1 : 1;
      poly(ctx, WING, f);
      const wg = ctx.createLinearGradient(0.28, 0, -0.34, 0);
      wg.addColorStop(0, '#ffffff'); wg.addColorStop(0.7, '#e3e9f1'); wg.addColorStop(1, '#a9b5c5');
      ctx.fillStyle = wg; ctx.fill();
      ctx.lineWidth = 0.02; ctx.strokeStyle = 'rgba(40,50,70,0.45)'; ctx.stroke();
      poly(ctx, [[-0.08, 0.86], [-0.12, 0.98], [-0.34, 0.98], [-0.3, 0.86]], f); ctx.fillStyle = accent; ctx.fill();
      // engines: barrel shading, a dark intake and a bright lip
      const ey = 0.44 * k;
      const eg = ctx.createLinearGradient(0, ey - 0.08, 0, ey + 0.08);
      eg.addColorStop(0, shade(accent, 0.35)); eg.addColorStop(0.5, accent); eg.addColorStop(1, dark);
      ctx.beginPath(); ctx.ellipse(0.06, ey, 0.17, 0.08, 0, 0, Math.PI * 2); ctx.fillStyle = eg; ctx.fill();
      ctx.beginPath(); ctx.ellipse(0.22, ey, 0.035, 0.07, 0, 0, Math.PI * 2); ctx.fillStyle = '#1b2436'; ctx.fill();
      ctx.beginPath(); ctx.ellipse(0.225, ey, 0.012, 0.03, 0, 0, Math.PI * 2); ctx.fillStyle = '#c9d2de'; ctx.fill();
      // horizontal stabilisers, a little above the wing line
      polyAt(ctx, TAIL, up, 0.06, f); ctx.fillStyle = accent; ctx.fill(); ctx.strokeStyle = dark; ctx.lineWidth = 0.02; ctx.stroke();
    }
    // fuselage: a cylinder, built up in layers from its shaded underside to a bright top
    for (let i = 0; i <= 4; i++) {
      const h = 0.12 * i / 4;
      ctx.save(); ctx.translate(up[0] * h, up[1] * h);
      fuselage(ctx);
      ctx.fillStyle = i < 4 ? shade('#9aa7b8', i * 0.12) : white; ctx.fill();
      ctx.restore();
    }
    ctx.save(); ctx.translate(up[0] * 0.12, up[1] * 0.12);
    fuselage(ctx); ctx.lineWidth = 0.022; ctx.strokeStyle = 'rgba(40,50,70,0.45)'; ctx.stroke();
    // livery: cheatline + belly band in the route color, a glint along the spine
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(0.62, 0.07); ctx.lineTo(-0.82, 0.06); ctx.moveTo(0.62, -0.07); ctx.lineTo(-0.82, -0.06);
    ctx.lineWidth = 0.035; ctx.strokeStyle = accent; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0.7, -0.025); ctx.lineTo(-0.7, -0.02); ctx.lineWidth = 0.03; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke();
    // windows + cockpit
    ctx.fillStyle = 'rgba(30,45,75,0.6)';
    for (let i = 0; i < 10; i++) { ctx.beginPath(); ctx.arc(0.52 - i * 0.12, 0.1, 0.016, 0, Math.PI * 2); ctx.arc(0.52 - i * 0.12, -0.1, 0.016, 0, Math.PI * 2); ctx.fill(); }
    ctx.beginPath(); ctx.moveTo(0.97, 0); ctx.quadraticCurveTo(0.9, 0.11, 0.79, 0.095); ctx.lineTo(0.79, -0.095); ctx.quadraticCurveTo(0.9, -0.11, 0.97, 0);
    const cg = ctx.createLinearGradient(0.8, -0.1, 0.95, 0.1); cg.addColorStop(0, '#5d7fae'); cg.addColorStop(1, '#16223a');
    ctx.fillStyle = cg; ctx.fill();
    ctx.restore();
    // tail fin: stands up off the fuselage in the route color, with a white badge
    const finH = 0.5;
    const F = [lift([[-0.58, 0]], up, 0.12)[0], lift([[-1.02, 0]], up, 0.12)[0], lift([[-1.06, 0]], up, finH + 0.12)[0], lift([[-0.88, 0]], up, finH + 0.12)[0]];
    const fl = Math.hypot(up[0], up[1]);
    if (fl > 0.02) {
      poly(ctx, F);
      const fg = ctx.createLinearGradient(F[0][0], F[0][1], F[3][0], F[3][1]);
      fg.addColorStop(0, dark); fg.addColorStop(1, shade(accent, 0.2));
      ctx.fillStyle = fg; ctx.fill(); ctx.lineWidth = 0.02; ctx.strokeStyle = dark; ctx.stroke();
      const m = lift([[-0.93, 0]], up, finH * 0.62 + 0.12)[0];
      ctx.beginPath(); ctx.ellipse(m[0], m[1], 0.05, 0.05 * Math.min(1, fl * 1.4) + 0.012, Math.atan2(up[1], up[0]), 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff'; ctx.fill();
    } else { // seen from directly above: the fin is a line along the spine
      ctx.beginPath(); ctx.moveTo(-0.58, 0); ctx.lineTo(-1.0, 0); ctx.lineWidth = 0.11; ctx.strokeStyle = accent; ctx.stroke();
    }
    // navigation lights: red port, green starboard, white strobe blinking on the tail
    ctx.beginPath(); ctx.arc(-0.24, -0.99, 0.035, 0, Math.PI * 2); ctx.fillStyle = '#ff3b3b'; ctx.fill();
    ctx.beginPath(); ctx.arc(-0.24, 0.99, 0.035, 0, Math.PI * 2); ctx.fillStyle = '#35e07a'; ctx.fill();
    if ((t * 1.3) % 1 < 0.1) {
      const sp = lift([[-1.02, 0]], up, finH + 0.14)[0];
      const sg = ctx.createRadialGradient(sp[0], sp[1], 0, sp[0], sp[1], 0.16);
      sg.addColorStop(0, 'rgba(255,255,255,1)'); sg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sp[0], sp[1], 0.16, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  /* ---------- 3D plane ----------
   * A small low-poly airliner (x forward, y right, z up; unit = half the length), projected
   * with the map camera so it is seen from the same low angle as the land beneath it. */
  const rgbOf = hex => { const h = hex.replace('#', ''), n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const PLANE_MODEL = (() => {
    const faces = []; // {p:[[x,y,z]...], n:[x,y,z], part, solid}
    const add = (p, n, part, solid = true) => faces.push({ p, n, part, solid });
    // fuselage: rings along the body, tapering to the nose and sweeping up to the tail
    const ST = [1.04, 1.0, 0.94, 0.86, 0.76, 0.6, 0.3, 0, -0.3, -0.55, -0.72, -0.86, -0.97, -1.04];
    const rad = x => x > 0.62 ? 0.13 * Math.sqrt(Math.max(0, 1 - ((x - 0.62) / 0.43) ** 2)) : x < -0.5 ? 0.13 * (1 - 0.72 * ((-0.5 - x) / 0.54) ** 1.2) : 0.13;
    const zc = x => x < -0.5 ? 0.07 * ((-0.5 - x) / 0.54) ** 1.5 : 0;
    const N = 16, ring = x => Array.from({ length: N }, (_, k) => { const a = (k / N) * 2 * Math.PI; return [x, rad(x) * Math.cos(a), zc(x) + rad(x) * Math.sin(a)]; });
    for (let i = 0; i < ST.length - 1; i++) {
      const A = ring(ST[i]), B = ring(ST[i + 1]), dr = (rad(ST[i]) - rad(ST[i + 1])) / (ST[i] - ST[i + 1]);
      for (let k = 0; k < N; k++) {
        const a = ((k + 0.5) / N) * 2 * Math.PI, sn = Math.sin(a);
        const n = [-dr, Math.cos(a), sn], l = Math.hypot(...n);
        const mx = (ST[i] + ST[i + 1]) / 2;
        let part = sn > 0.45 ? 'top' : sn > 0 ? 'window' : sn > -0.45 ? 'stripe' : 'belly';
        if (mx > 0.78 && mx < 0.97 && sn > 0.2 && sn < 0.95) part = 'cockpit';
        add([A[k], A[(k + 1) % N], B[(k + 1) % N], B[k]], n.map(v => v / l), part);
      }
    }
    // wings (slight dihedral) with colored tips and winglets
    for (const k of [1, -1]) {
      const W = [[0.3, 0.1 * k, -0.05], [-0.12, 0.98 * k, 0.04], [-0.34, 0.98 * k, 0.04], [-0.22, 0.1 * k, -0.05]];
      add(W, [0, 0, 1], 'wing', false);
      add([[-0.1, 0.9 * k, 0.035], [-0.12, 0.98 * k, 0.04], [-0.34, 0.98 * k, 0.04], [-0.31, 0.9 * k, 0.035]], [0, 0, 1], 'accent', false);
      add([[-0.16, 0.98 * k, 0.04], [-0.34, 0.98 * k, 0.04], [-0.36, 0.99 * k, 0.11], [-0.28, 0.99 * k, 0.11]], [0, k, 0], 'accent', false);
      add([[-0.66, 0.07 * k, 0.08], [-0.86, 0.42 * k, 0.1], [-0.98, 0.42 * k, 0.1], [-0.93, 0.05 * k, 0.08]], [0, 0, 1], 'wing', false);
      // engine: a short cylinder slung under the wing, dark intake at the front
      const ey = 0.42 * k, ez = -0.13, er = 0.075, x0 = 0.28, x1 = -0.06, M = 10;
      for (let j = 0; j < M; j++) {
        const a0 = (j / M) * 2 * Math.PI, a1 = ((j + 1) / M) * 2 * Math.PI, am = (a0 + a1) / 2;
        const P = (x, a) => [x, ey + er * Math.cos(a), ez + er * Math.sin(a)];
        add([P(x0, a0), P(x0, a1), P(x1, a1), P(x1, a0)], [0, Math.cos(am), Math.sin(am)], 'engine');
      }
      add(Array.from({ length: M }, (_, j) => [x0, ey + er * Math.cos(-j / M * 2 * Math.PI), ez + er * Math.sin(-j / M * 2 * Math.PI)]), [1, 0, 0], 'intake');
      add([[0.18, ey, -0.06], [0.0, ey, -0.06], [-0.02, ey, -0.04], [0.2, ey, -0.04]], [0, k, 0], 'wing', false);
    }
    // tail fin
    add([[-0.56, 0, 0.1], [-1.0, 0, 0.13], [-1.08, 0, 0.58], [-0.88, 0, 0.58]], [0, 1, 0], 'fin', false);
    return { faces, rad, zc };
  })();

  /** fr: {F, R, U} screen-space unit vectors (x right, y down, z away from the viewer) of the
   *  vehicle's forward, right and up directions */
  function drawPlane3D(ctx, x, y, size, fr, accent, t) {
    const { F, R: Rt, U } = fr;
    const P = ([a, b, c]) => [x + size * (a * F[0] + b * Rt[0] + c * U[0]), y + size * (a * F[1] + b * Rt[1] + c * U[1]), a * F[2] + b * Rt[2] + c * U[2]];
    const Nv = ([a, b, c]) => [a * F[0] + b * Rt[0] + c * U[0], a * F[1] + b * Rt[1] + c * U[1], a * F[2] + b * Rt[2] + c * U[2]];
    const Lt = (() => { const v = [-0.3, -0.5, -0.8], l = Math.hypot(...v); /* light from over the viewer's shoulder */ return v.map(c => c / l); })();
    const acc = rgbOf(accent), cols = {
      top: [250, 252, 255], window: [236, 240, 246], stripe: acc, belly: [196, 204, 216], cockpit: [40, 62, 100],
      wing: [232, 236, 242], accent: acc, engine: acc, intake: [26, 32, 46], fin: acc,
    };
    const list = [];
    for (const f of PLANE_MODEL.faces) {
      let n = Nv(f.n);
      if (n[2] > 0) { if (f.solid) continue; n = [-n[0], -n[1], -n[2]]; } // facing away: cull solids, flip thin parts
      const pts = f.p.map(P);
      let dz = 0; for (const q of pts) dz += q[2];
      const lam = Math.max(0, n[0] * Lt[0] + n[1] * Lt[1] + n[2] * Lt[2]);
      const k = 0.74 + 0.4 * lam, spec = Math.pow(lam, 18) * 60, c = cols[f.part];
      list.push({ pts, z: dz / pts.length, col: `rgb(${Math.min(255, c[0] * k + spec) | 0},${Math.min(255, c[1] * k + spec) | 0},${Math.min(255, c[2] * k + spec) | 0})` });
    }
    list.sort((a, b) => b.z - a.z); // painter's algorithm: far faces first
    ctx.save(); ctx.lineJoin = 'round'; ctx.lineWidth = 0.8;
    for (const f of list) {
      ctx.beginPath(); f.pts.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath();
      ctx.fillStyle = f.col; ctx.fill(); ctx.strokeStyle = f.col; ctx.stroke();
    }
    // windows along whichever side faces us, a white badge on the fin
    const side = Nv([0, 1, 0])[2] < 0 ? 1 : -1;
    ctx.fillStyle = 'rgba(30,45,75,0.75)';
    for (let i = 0; i < 12; i++) {
      const xx = 0.6 - i * 0.11, r = PLANE_MODEL.rad(xx), a = 0.32;
      const q = P([xx, side * r * Math.cos(a), PLANE_MODEL.zc(xx) + r * Math.sin(a)]);
      if (Nv([0, side * Math.cos(a), Math.sin(a)])[2] < 0) { ctx.beginPath(); ctx.arc(q[0], q[1], size * 0.016, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.beginPath();
    for (let i = 0; i <= 16; i++) { const a = i / 16 * 2 * Math.PI, q = P([-0.93 + 0.06 * Math.cos(a), 0, 0.38 + 0.06 * Math.sin(a)]); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }
    ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.fill();
    // nav lights + tail strobe
    const light = (pt, col, r) => { const q = P(pt); ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill(); };
    light([-0.3, -0.99, 0.11], '#ff3b3b', size * 0.03); light([-0.3, 0.99, 0.11], '#35e07a', size * 0.03);
    if ((t * 1.3) % 1 < 0.1) {
      const q = P([-1.08, 0, 0.6]), g = ctx.createRadialGradient(q[0], q[1], 0, q[0], q[1], size * 0.16);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(q[0], q[1], size * 0.16, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  /** the plane's shadow on the ground: its outline flattened onto the map plane */
  function drawPlaneShadow3D(ctx, x, y, size, fr, alt) {
    ctx.save();
    ctx.setTransform(ctx.getTransform().multiply(new DOMMatrix([fr.F[0] * size * 0.9, fr.F[1] * size * 0.9, fr.R[0] * size * 0.9, fr.R[1] * size * 0.9, x, y])));
    ctx.fillStyle = `rgba(0,0,0,${clamp(0.38 - alt * 0.25, 0.12, 0.38)})`;
    planeSilhouette(ctx);
    ctx.restore();
  }
  /* Car: a chunky little hatchback in the drive color, extruded so it has real sides, with
   * racing stripes, a roof rack, a suitcase and a pennant on the aerial. */
  function orient(ctx, ang, fr) { if (fr) ctx.transform(fr.F[0], fr.F[1], fr.R[0], fr.R[1], 0, 0); else ctx.rotate(ang); }
  function drawCar(ctx, x, y, ang, size, color, bob = 0, up = [0, 0], t = 0, fr = null) {
    ctx.save();
    ctx.translate(x + size * 0.12, y + size * 0.2); orient(ctx, ang, fr); ctx.scale(size, size);
    rrect(ctx, -1.02, -0.56, 2.04, 1.12, 0.34); ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.translate(x, y - bob); orient(ctx, ang, fr); ctx.scale(size, size);
    const U = (h, f) => { ctx.save(); ctx.translate(up[0] * h, up[1] * h); f(); ctx.restore(); };
    // headlight beams on the ground
    const hb = ctx.createLinearGradient(0.9, 0, 2.4, 0);
    hb.addColorStop(0, 'rgba(255,244,190,0.45)'); hb.addColorStop(1, 'rgba(255,244,190,0)');
    ctx.beginPath(); ctx.moveTo(0.92, -0.38); ctx.lineTo(2.4, -0.9); ctx.lineTo(2.4, 0.9); ctx.lineTo(0.92, 0.38); ctx.closePath(); ctx.fillStyle = hb; ctx.fill();
    // tires
    ctx.fillStyle = '#10151e';
    for (const wx of [0.56, -0.6]) for (const wy of [-0.58, 0.4]) { rrect(ctx, wx - 0.2, wy, 0.4, 0.18, 0.07); ctx.fill(); }
    // body sides: stacked layers from a dark sill up to the shoulder line
    const BH = 0.32;
    for (let i = 0; i <= 5; i++) U(BH * i / 5, () => { rrect(ctx, -1, -0.5, 2, 1, 0.32); ctx.fillStyle = shade(color, -0.45 + i * 0.06); ctx.fill(); });
    U(BH, () => {
      rrect(ctx, -1, -0.5, 2, 1, 0.32);
      const bg = ctx.createLinearGradient(0, -0.5, 0, 0.5);
      bg.addColorStop(0, shade(color, 0.3)); bg.addColorStop(0.5, color); bg.addColorStop(1, shade(color, -0.15));
      ctx.fillStyle = bg; ctx.fill(); ctx.lineWidth = 0.04; ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      for (const sy of [-0.17, 0.07]) { ctx.fillRect(0.4, sy, 0.56, 0.1); ctx.fillRect(-0.98, sy, 0.26, 0.1); }
      ctx.fillStyle = '#fff6c4'; rrect(ctx, 0.86, -0.42, 0.13, 0.2, 0.06); ctx.fill(); rrect(ctx, 0.86, 0.22, 0.13, 0.2, 0.06); ctx.fill();
      ctx.fillStyle = '#ff4d4d'; rrect(ctx, -1.0, -0.42, 0.08, 0.16, 0.04); ctx.fill(); rrect(ctx, -1.0, 0.26, 0.08, 0.16, 0.04); ctx.fill();
    });
    // cabin: glass sides rising to the roof
    const CH = 0.26;
    for (let i = 1; i <= 4; i++) U(BH + CH * i / 4, () => { rrect(ctx, -0.66, -0.4, 1.0, 0.8, 0.18); ctx.fillStyle = i < 4 ? `rgba(28,42,66,${0.75 + i * 0.05})` : shade(color, 0.15); ctx.fill(); });
    U(BH + CH, () => {
      ctx.beginPath(); ctx.moveTo(0.34, -0.4); ctx.lineTo(0.2, -0.32); ctx.lineTo(0.2, 0.32); ctx.lineTo(0.34, 0.4); ctx.closePath(); ctx.fillStyle = '#2a3e60'; ctx.fill();
      // roof rack + suitcase
      ctx.strokeStyle = 'rgba(30,30,30,0.7)'; ctx.lineWidth = 0.035;
      ctx.beginPath(); ctx.moveTo(-0.56, -0.32); ctx.lineTo(0.14, -0.32); ctx.moveTo(-0.56, 0.32); ctx.lineTo(0.14, 0.32); ctx.stroke();
    });
    const SH = 0.2;
    for (let i = 1; i <= 3; i++) U(BH + CH + SH * i / 3, () => { rrect(ctx, -0.5, -0.25, 0.52, 0.5, 0.07); ctx.fillStyle = i < 3 ? '#8a4f22' : '#d08443'; ctx.fill(); });
    U(BH + CH + SH, () => {
      ctx.strokeStyle = '#6b3a17'; ctx.lineWidth = 0.03; rrect(ctx, -0.5, -0.25, 0.52, 0.5, 0.07); ctx.stroke();
      ctx.fillStyle = '#6b3a17'; ctx.fillRect(-0.27, -0.25, 0.06, 0.5);
      ctx.beginPath(); ctx.arc(-0.39, 0.12, 0.065, 0, Math.PI * 2); ctx.fillStyle = '#ff7ad9'; ctx.fill();
      ctx.beginPath(); ctx.arc(-0.1, -0.12, 0.05, 0, Math.PI * 2); ctx.fillStyle = '#7c9cff'; ctx.fill();
    });
    // aerial with a fluttering pennant
    const a0 = [-0.8 + up[0] * BH, 0.3 + up[1] * BH], a1 = [-0.8 + up[0] * (BH + 0.75), 0.3 + up[1] * (BH + 0.75)];
    ctx.beginPath(); ctx.moveTo(a0[0], a0[1]); ctx.lineTo(a1[0] - 0.08, a1[1]); ctx.lineWidth = 0.025; ctx.strokeStyle = '#333'; ctx.stroke();
    const fl = Math.sin(t * 14) * 0.06;
    ctx.beginPath(); ctx.moveTo(a1[0] - 0.08, a1[1]); ctx.lineTo(a1[0] - 0.42, a1[1] + 0.06 + fl); ctx.lineTo(a1[0] - 0.08 - up[0] * 0.18, a1[1] - up[1] * 0.18 + 0.02);
    ctx.closePath(); ctx.fillStyle = '#ffb547'; ctx.fill();
    ctx.restore();
  }
  function shade(hex, k) { // lighten (k>0) or darken (k<0)
    const h = hex.replace('#', ''), n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    const f = c => Math.round(k > 0 ? c + (255 - c) * k : c * (1 + k));
    return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
  }
  /** a playful tag for the caption, based on the trip */
  /** the automatic trip name, from how far it goes */
  function autoTripName(mode) { return mode === 'car' ? 'Road Trip' : 'Flight'; }
  /** the caption's trip name: the user's own if they gave one, else the automatic one */
  function tripTag(L) { return ((L.trip.name || '').trim() || autoTripName(L.mode)).toUpperCase(); }
  function tripHours(L) { return L.mode === 'car' ? L.km / 80 : L.km / 820 + 0.5; }
  function fmtHours(h) { const m = Math.round(h * 60 / 5) * 5; return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}`; }
  function hexA(hex, a) {
    const h = hex.replace('#', ''), n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  }
  const fmtInt = n => Math.round(n).toLocaleString('en-US');
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const DEFAULT_TITLE = 'My Trip';
  function defaultTitle() { return DEFAULT_TITLE; }
  function fmtDate(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    return `${MONTHS[m - 1]} ${d}, ${y}`;
  }
  function mulberry(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  /* ---------- terrain (WebGL) ---------- */
  // gray shaded relief (W/E halves), elevation, and the color terrain: land (W/E halves) + water
  const RELIEF_SRC = ['data/relief/relief-w.jpg', 'data/relief/relief-e.jpg', 'data/relief/elevation.png',
    'data/relief/color-w.jpg', 'data/relief/color-e.jpg', 'data/relief/ocean.jpg'];
  const RELIEF_RGB = [false, false, false, true, true, true];
  let RELIEF_P = null, RELIEF_READY = null;
  function loadRelief() {
    if (!RELIEF_P) {
      const load = src => new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
      RELIEF_P = Promise.all(RELIEF_SRC.map(load)).then(imgs => (RELIEF_READY = imgs.every(Boolean) ? imgs : null));
    }
    return RELIEF_P;
  }
  const RELIEF_FS = `precision highp float;
    uniform vec2 uRes, uFocus; uniform float uRD, uSp, uCp, uD;
    uniform vec3 uE, uN, uU; uniform sampler2D uW, uEa, uDem, uCW, uCE, uOc; uniform float uK, uElev; uniform int uLayer;
    const float PI = 3.141592653589793;
    void main() {
      vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
      float sx = (px.x - uFocus.x) / uRD, sy = (uFocus.y - px.y) / uRD;
      // Work relative to the focus point F = (0,0,1): close in, the camera sits a hair above the
      // ground, and the textbook |C|^2 - 1 loses nearly all its digits in 32-bit floats, which
      // slid the terrain away from the vector map (a "ghost" map) the further the camera zoomed in.
      vec3 Dc = vec3(0.0, -uD * uSp, uD * uCp);                       // camera = F + Dc
      vec3 dir = vec3(sx, uSp + uCp * sy, -uCp + uSp * sy);
      float a = dot(dir, dir), hb = dot(Dc, dir) + dir.z, c = uD * uD + 2.0 * uD * uCp;
      float disc = hb * hb - a * c;
      if (disc <= 0.0 || hb >= 0.0) { gl_FragColor = vec4(0.0); return; }
      vec3 q = Dc + dir * (c / (-hb + sqrt(disc)));                   // near root, no cancellation
      vec3 w = q.x * uE + q.y * uN + (1.0 + q.z) * uU;
      float lat = atan(w.z, length(w.xy)), lon = atan(w.y, w.x);
      float fx = lon / (2.0 * PI) + 0.5, fy = 0.5 - lat / PI;
      if (uLayer == 1) { gl_FragColor = vec4(texture2D(uOc, vec2(fx, fy)).rgb, 1.0); return; }  // water colors
      float s = fx < 0.5 ? texture2D(uW, vec2(fx * 2.0, fy)).r : texture2D(uEa, vec2(fx * 2.0 - 1.0, fy)).r;
      if (uLayer == 2) { // land colors, with the shaded relief pushed a bit harder for depth
        vec3 col = fx < 0.5 ? texture2D(uCW, vec2(fx * 2.0, fy)).rgb : texture2D(uCE, vec2(fx * 2.0 - 1.0, fy)).rgb;
        gl_FragColor = vec4(clamp(col * clamp(1.0 + (s / 0.8078 - 1.0) * 0.6, 0.55, 1.35), 0.0, 1.0), 1.0);
        return;
      }
      float e = texture2D(uDem, vec2(fx, fy)).r;
      float g = 0.5 + (s / 0.8078 - 1.0) * uK + e * uElev;
      gl_FragColor = vec4(vec3(clamp(g, 0.0, 1.0)), 1.0);
    }`;
  class Relief {
    static create(imgs, W, H) { try { return new Relief(imgs, W, H); } catch (e) { console.warn('terrain disabled:', e.message); return null; } }
    constructor(imgs, W, H) {
      const cv = this.canvas = document.createElement('canvas'); cv.width = W; cv.height = H;
      const gl = this.gl = cv.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false, alpha: true });
      if (!gl) throw new Error('no WebGL');
      const sh = (type, src) => { const o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
      const pr = this.pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }'));
      gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, RELIEF_FS));
      gl.linkProgram(pr); if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
      gl.useProgram(pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      const max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      ['uW', 'uEa', 'uDem', 'uCW', 'uCE', 'uOc'].forEach((name, i) => {
        let img = imgs[i];
        if (img.width > max) { const c = document.createElement('canvas'); c.width = max; c.height = Math.round(img.height * max / img.width); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); img = c; }
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        const fmt = RELIEF_RGB[i] ? gl.RGB : gl.LUMINANCE;
        gl.texImage2D(gl.TEXTURE_2D, 0, fmt, fmt, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.uniform1i(gl.getUniformLocation(pr, name), i);
      });
      this.u = {};
      for (const n of ['uRes', 'uFocus', 'uRD', 'uSp', 'uCp', 'uD', 'uE', 'uN', 'uU', 'uK', 'uElev', 'uLayer']) this.u[n] = gl.getUniformLocation(pr, n);
      this.resize(W, H);
    }
    resize(W, H) {
      if (this.W === W && this.H === H) return;
      this.W = W; this.H = H;
      this.canvas.width = W; this.canvas.height = H;
      this.gl.viewport(0, 0, W, H);
    }
    /** layer 0: gray relief for blending into a style's colors; 1: water colors; 2: land colors */
    render(r, layer = 0) {
      const gl = this.gl, u = this.u;
      if (gl.isContextLost()) return false;
      const l0 = r.cam.c[0] * D2R, f0 = r.cam.c[1] * D2R, sl = Math.sin(l0), cl = Math.cos(l0), sf = Math.sin(f0), cf = Math.cos(f0);
      gl.uniform2f(u.uRes, r.W, r.H); gl.uniform2f(u.uFocus, r.fcx, r.fcy);
      gl.uniform1f(u.uRD, r.cam.R * r._d); gl.uniform1f(u.uSp, r._sp); gl.uniform1f(u.uCp, r._cp); gl.uniform1f(u.uD, r._d);
      const E = [-sl, cl, 0], N = [-sf * cl, -sf * sl, cf], cb = r._cbr, sb = r._sbr; // turn east/north by the bearing
      gl.uniform3f(u.uE, E[0] * cb - N[0] * sb, E[1] * cb - N[1] * sb, E[2] * cb - N[2] * sb);
      gl.uniform3f(u.uN, E[0] * sb + N[0] * cb, E[1] * sb + N[1] * cb, E[2] * sb + N[2] * cb);
      gl.uniform3f(u.uU, cf * cl, cf * sl, sf);
      gl.uniform1f(u.uK, 1.5); gl.uniform1f(u.uElev, r.style.dark ? 0.22 : 0.16); gl.uniform1i(u.uLayer, layer);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return true;
    }
    dispose() { const ext = this.gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); }
  }

  /* ---------- renderer ---------- */
  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.legs = []; this.segs = []; this.duration = 1;
      const rnd = mulberry(7);
      this.stars = Array.from({ length: 260 }, () => [rnd(), rnd(), rnd() * rnd()]);
    }

    setSize(W, H) {
      this._down = null;
      this.canvas.width = W; this.canvas.height = H;
      this.W = W; this.H = H;
      this.u = Math.min(W, H) / 1080;
      const ar = H / W;
      if (ar > 1.25) { // 9:16 stories
        this.focus = { x0: 0.06 * W, y0: 0.15 * H, x1: 0.94 * W, y1: 0.69 * H };
        this.cap = { x: 0.06 * W, y: 0.73 * H, w: 0.88 * W, h: 0.17 * H };
      } else if (ar > 0.8) { // square
        this.focus = { x0: 0.08 * W, y0: 0.13 * H, x1: 0.92 * W, y1: 0.68 * H };
        this.cap = { x: 0.06 * W, y: 0.71 * H, w: 0.88 * W, h: 0.24 * H };
      } else { // 16:9
        this.focus = { x0: 0.37 * W, y0: 0.08 * H, x1: 0.97 * W, y1: 0.94 * H };
        this.cap = { x: 0.04 * W, y: 0.50 * H, w: 0.31 * W, h: 0.40 * H };
      }
      this.fcx = (this.focus.x0 + this.focus.x1) / 2;
      this.fcy0 = this.fcy = (this.focus.y0 + this.focus.y1) / 2;
      this.fw = this.focus.x1 - this.focus.x0; this.fh = this.focus.y1 - this.focus.y0;
      this.Rglobe = Math.min(this.fw, this.fh) * 0.47;   // whole globe visible
      this.Rmax = this.Rglobe * 55;                       // ~150 km across, drawn with the 1:10m map
      const d3 = global.d3;
      // tilted perspective globe: d3 handles clipping/resampling, raw() does the camera maths
      this.proj = d3.geoProjection((l, f) => this.raw(l, f)).precision(0.4)
        .clipExtent([[-4, -4], [W + 4, H + 4]]);
      // keep the terrain's WebGL canvas and its textures: only its size changes. Rebuilding it
      // re-uploads every terrain image, which froze the preview for most of a second whenever it
      // stepped down to a smaller size mid-play
      if (this.relief) this.relief.resize(W, H);
      this.path = d3.geoPath(this.proj, this.ctx);
    }

    /** Screen direction (radians, y down) from a to b when the globe is centered on c, before roll. */
    dirAt(c, a, b) {
      const l0 = c[0] * D2R, sf0 = Math.sin(c[1] * D2R), cf0 = Math.cos(c[1] * D2R);
      const xy = ([lon, lat]) => { const l = lon * D2R - l0, f = lat * D2R; return [Math.cos(f) * Math.sin(l), cf0 * Math.sin(f) - sf0 * Math.cos(f) * Math.cos(l)]; };
      const A = xy(a), B = xy(b), dx = B[0] - A[0], dy = -(B[1] - A[1]);
      return Math.hypot(dx, dy) < 1e-9 ? null : Math.atan2(dy, dx);
    }
    /** Roll that points the trip a→b straight up the screen. */
    rollFor(c, a, b, fallback) { const d = this.dirAt(c, a, b); return d == null ? fallback : wrapAngle(-Math.PI / 2 - d); }

    /* camera fit: globe center, radius and roll so the points sit in the focus area */
    fit(lonlats, pad, alts, dirA, dirB) {
      const c = centroid(lonlats);
      const roll = dirA ? this.rollFor(c, dirA, dirB, 0) : 0, cr = Math.cos(roll), sr = Math.sin(roll);
      const l0 = c[0] * D2R, f0 = c[1] * D2R, sf0 = Math.sin(f0), cf0 = Math.cos(f0);
      let mx = 1e-6, my = 1e-6;
      lonlats.forEach(([lon, lat], i) => {
        const l = lon * D2R - l0, f = lat * D2R, h = 1 + (alts ? alts[i] : 0);
        const x = Math.cos(f) * Math.sin(l) * h, y = -(cf0 * Math.sin(f) - sf0 * Math.cos(f) * Math.cos(l)) * h;
        mx = Math.max(mx, Math.abs(x * cr - y * sr)); my = Math.max(my, Math.abs(x * sr + y * cr));
      });
      const R = Math.min(this.fw * (1 - pad) / (2 * mx), this.fh * (1 - pad) / (2 * my));
      return { c, R: clamp(R, this.Rglobe * 0.92, this.Rmax), roll };
    }

    /** trips: [{from,to,date,mode,route?,km?}] */
    build(trips, settings) {
      this.settings = settings;
      hiGeo(); extraGeo(); // one-off prep so the first close-up doesn't stutter
      this.style = resolveStyle(settings.style);
      this.accent = settings.accent || '#ffb547';
      this.accent2 = settings.accent2 || '#4fd1c5';
      const speed = clamp(settings.speed || 1, 0.25, 4);

      this.legs = trips.map(t => {
        const a = [t.from.lon, t.from.lat], b = [t.to.lon, t.to.lat];
        const ang = angDist(a, b), mode = t.mode === 'car' ? 'car' : 'plane';
        let pts, km, peak = 0;
        if (mode === 'car') {
          pts = t.route && t.route.length > 1 ? t.route : Array.from({ length: 33 }, (_, i) => slerp(a, b, i / 32));
          km = t.km || ang * 6371 * 1.25;
        } else {
          const n = clamp(Math.round(ang * R2D * 1.5), 32, 220);
          pts = Array.from({ length: n + 1 }, (_, i) => slerp(a, b, i / n));
          km = ang * 6371;
          // cruising altitude: the same for every jet flight (short hops cruise a little lower).
          // Drawn ~1.8x the real 11-12 km so it stays visible.
          peak = 0.0032 * Math.min(1, Math.sqrt(km / 900));
        }
        const path = new GlobePath(pts, peak);
        // fit the whole route (arc top included) tightly, with the trip running up the screen
        const S = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
        const samp = S.map(s => path.ground(s)).concat(pts.filter((_, i) => i % 6 === 0));
        const alts = S.map(s => path.alt(s)).concat(pts.filter((_, i) => i % 6 === 0).map(() => 0));
        const fv = this.fit(samp, 0.2, alts);
        // mid-trip pull-out (a touch wider than the tight fit) and close-up zoom at either end
        // one zoom level for the whole trip: both cities in view, but never wider than
        // about the continental US (~4,400 km) across the frame
        // the tilted view squashes north-south distances, so frame a little tighter than a flat fit,
        // and never wider than ~2,000 km across (wider would put a lot of sky in the tilted view)
        const Rcap = this.fw / (2000 / 6371);
        const Rtrip = clamp(fv.R * 1.3, Rcap, this.Rglobe * 40);
        // if the route is wider than the view, the camera follows the vehicle (k -> 1)
        const follow = clamp(1 - fv.R / Rtrip, 0, 1) ** 0.6;
        return { trip: t, path, km, mode, fit: fv, Rtrip, follow, a, b };
      });

      // unique places
      const places = new Map();
      const addPlace = (loc, legIdx) => {
        const key = loc.lat.toFixed(2) + ',' + loc.lon.toFixed(2);
        if (!places.has(key)) places.set(key, { key, name: loc.name, ll: [loc.lon, loc.lat], firstLeg: legIdx, country: loc.country });
        return places.get(key);
      };
      this.legs.forEach((L, i) => { L.p0 = addPlace(L.trip.from, i); L.p1 = addPlace(L.trip.to, i + 0.999); });
      this.places = [...places.values()];
      const allPts = this.places.map(p => p.ll);
      this.allView = allPts.length ? this.fit(allPts, 0.18) : { c: [10, 25], R: this.Rglobe, roll: 0 };
      this.allView.R = Math.min(this.allView.R, this.Rglobe * 1.6);
      this.allView.roll = 0;

      // timeline – tuned for short-form video
      const HOLD_PUSH = 1.12;
      const segs = [];
      let t = 0;
      const push = (type, dur, extra) => { segs.push(Object.assign({ type, t0: t, t1: t + dur }, extra)); t += dur; };
      // trips run back to back: a quick camera move into each trip, a short beat on arrival
      let prev = null, prevLeg = null;
      const fin = this.finale(), FADE = clamp(2.6 / speed, 1.6, 4);
      this.legs.forEach((L, i) => {
        const start = { c: this.tripCenter(L, 0), R: L.Rtrip };
        // the reel opens with the finale in reverse: fade in from black while zooming in to the first trip
        if (!i) { push('intro', FADE, { leg: 0, close: start, fin }); prev = start; prevLeg = null; }
        const fly = directInterp(prev || start, start, this.W);
        if (i) push('move', clamp(0.4 + fly.cost * 0.08, 0.5, 0.8) / speed, { leg: i, fly, prevLeg });
        const travel = L.mode === 'car'
          ? clamp(1.25 + 0.5 * Math.log2(1 + L.km / 200), 1.6, 3.6)
          : clamp(0.85 + 0.32 * Math.log2(1 + L.km / 200), 1.1, 2.3); // planes are quick
        push('travel', travel * TRAVEL_SLOW / speed, { leg: i });
        push('hold', 0.25 / speed, { leg: i, push: HOLD_PUSH });
        prev = { c: L.path.pts[L.path.pts.length - 1], R: L.Rtrip * HOLD_PUSH };
        prevLeg = L;
      });
      // finale: pull back to the whole globe with every route drawn, fading to black
      if (prev) push('outro', FADE, { close: prev, fin });
      else push('end', 0.8, { view: this.allView });
      this.segs = segs; this._down = null;
      this.duration = t;
      // a gentle camera turn on every trip, swinging the other way each time, never more than
      // BEARING_MAX either side of north-up
      const BEARING_MAX = 7 * D2R;
      this.turns = this.legs.map((L, i) => {
        const mine = segs.filter(s => s.leg === i);
        return { t0: mine[0].t0, t1: mine[mine.length - 1].t1, from: i ? (i % 2 ? 1 : -1) * BEARING_MAX : 0, to: (i % 2 ? -1 : 1) * BEARING_MAX };
      });
      // and level the camera out for the finale
      const zo = segs.find(s => s.type === 'outro');
      if (zo && this.turns.length) this.turns.push({ t0: zo.t0, t1: zo.t1, from: this.turns[this.turns.length - 1].to, to: 0 });
      this.totalKm = this.legs.reduce((s, L) => s + L.km, 0);
      this.countries = new Set(this.legs.flatMap(L => [L.trip.from.country, L.trip.to.country]).filter(Boolean)).size;
      return this;
    }

    legRoll() { return 0; } // north stays up

    /** The far end of the intro and outro: a whole-globe view centered on all the trips. If every
     *  place can be seen from one side of the globe it stays put; if not, it turns slowly (never far
     *  enough to show the whole world) towards the side with more of the hidden places. */
    finale() {
      const A = this.allView, c = [A.c[0], clamp(A.c[1], -60, 60)];
      const hidden = this.places.filter(p => angDist(c, p.ll) > 75 * D2R);
      let spin = 0;
      if (hidden.length) {
        const east = hidden.filter(p => ((p.ll[0] - c[0] + 540) % 360) - 180 > 0).length;
        spin = (east >= hidden.length - east ? 1 : -1) * 40;
      }
      return { c, R: this.Rglobe * 0.82, spin };
    }
    /** camera on the way between a close view (k = 0) and the finale's globe (k = 1) */
    finaleCam(close, fin, k) {
      const z = easeInOutSine(k), pan = smoothstep(0.1, 0.9, k);
      const far = [fin.c[0] + fin.spin * k, fin.c[1]]; // the slow turn runs the whole time
      return { c: slerp(close.c, far, pan), R: Math.exp(lerp(Math.log(close.R), Math.log(fin.R), z)), roll: 0 };
    }
    /** how dark the screen is at time t: the intro fades in, the outro fades out */
    fadeAt(t) {
      const seg = this.segAt(t);
      if (!seg) return 0;
      const lt = this.lt(seg, t);
      if (seg.type === 'intro') return 1 - smoothstep(0, 0.65, lt);
      if (seg.type === 'outro') return smoothstep(0.35, 1, lt);
      return 0;
    }

    /** camera center during a trip: the route's middle, sliding towards the vehicle when the route is too big to fit */
    tripCenter(L, p) { return slerp(L.fit.c, L.path.ground(p), L.follow); }

    segAt(t) {
      const segs = this.segs;
      if (!segs.length) return null;
      for (const s of segs) if (t < s.t1) return s;
      return segs[segs.length - 1];
    }
    lt(seg, t) { return clamp((t - seg.t0) / Math.max(1e-6, seg.t1 - seg.t0), 0, 1); }

    /** camera at time t -> {c:[lon,lat], R, roll} */
    /** camera at time t, smoothed: a weighted average of the planned camera over ±0.35 s, so
     *  every change of zoom or direction eases in and out instead of starting abruptly */
    cameraAt(t) {
      // a narrower window at high speeds, where a whole trip can take about a second
      const N = 6, win = 0.35 / Math.sqrt(Math.max(1, (this.settings && this.settings.speed) || 1));
      let x = 0, y = 0, z = 0, lr = 0, wsum = 0, br = 0;
      for (let k = -N; k <= N; k++) {
        const w = Math.cos((k / (N + 1)) * Math.PI / 2) ** 2;
        const v = this.rawCameraAt(clamp(t + (k / N) * win, 0, this.duration));
        const lon = v.c[0] * D2R, lat = v.c[1] * D2R;
        x += w * Math.cos(lat) * Math.cos(lon); y += w * Math.cos(lat) * Math.sin(lon); z += w * Math.sin(lat);
        lr += w * Math.log(v.R); br += w * this.bearingAt(clamp(t + (k / N) * win, 0, this.duration)); wsum += w;
      }
      return { c: [Math.atan2(y, x) * R2D, Math.atan2(z, Math.hypot(x, y)) * R2D], R: Math.exp(lr / wsum), roll: 0, bearing: br / wsum };
    }

    bearingAt(t) {
      const T = this.turns;
      if (!T || !T.length) return 0;
      for (const k of T) if (t < k.t1) return t <= k.t0 ? k.from : lerp(k.from, k.to, easeInOutSine((t - k.t0) / (k.t1 - k.t0)));
      return T[T.length - 1].to;
    }

    rawCameraAt(t) {
      const seg = this.segAt(t);
      if (!seg) return { c: [10, 25], R: this.Rglobe, roll: 0 };
      const lt = this.lt(seg, t), A = this.allView;
      switch (seg.type) {
        case 'move': {
          const e = easeInOutCubic(lt), v = seg.fly(e);
          const r0 = seg.prevLeg ? this.legRoll(seg.prevLeg, v.c) : 0;
          const r1 = this.legRoll(this.legs[seg.leg], v.c);
          v.roll = lerpAngle(r0, r1, easeInOutSine(lt));
          return v;
        }
        case 'travel': { // constant zoom, no pull-out
          const L = this.legs[seg.leg], p = easeInOutSine(this.lt(seg, t));
          return { c: this.tripCenter(L, p), R: L.Rtrip, roll: 0 };
        }
        case 'hold': { // push in on the destination
          const L = this.legs[seg.leg], e = easeInOutCubic(lt);
          const c = slerp(this.tripCenter(L, 1), L.path.pts[L.path.pts.length - 1], e);
          return { c, R: L.Rtrip * lerp(1, seg.push, easeOutCubic(lt)), roll: 0 };
        }
        case 'intro': return this.finaleCam(seg.close, seg.fin, 1 - lt);
        case 'outro': return this.finaleCam(seg.close, seg.fin, lt);
        default: return seg.view;
      }
    }

    /* ---- projection helpers (match d3.geoOrthographic().rotate([-lon0,-lat0])) ---- */
    /* Camera model (globe radius = 1): F is the point under the screen focus, the camera sits
     * d radii away from F, pitched by `pitch` towards the south so it looks north across the
     * globe. Everything (d3 paths, routes, labels, the WebGL terrain) uses these same numbers. */
    setCamera(cam) {
      this.cam = cam;
      const rz = cam.R / this.Rglobe;
      const tilt = !this.settings || this.settings.tilt !== false;
      const pitch = cam.pitch != null ? cam.pitch : tilt ? lerp(0.1, 62 * D2R, smoothstep(1.05, 3, rz)) : 0;
      // steep tilts show the globe's curve: lift the focus point so the horizon sits near the top
      this.fcy = this.fcy0 + (this.fcyShift != null ? this.fcyShift : -0.06 * Math.min(1, 0.9 * this.H / this.W)) * this.H * Math.sin(pitch) / Math.sin(70 * D2R);
      const d = (this.focalK || 1.6) * this.H / cam.R;
      const sp = Math.sin(pitch), cp = Math.cos(pitch);
      this._d = d; this._sp = sp; this._cp = cp; this._Cy = -d * sp; this._Cz = 1 + d * cp;
      // Clip circle: must stay on the near side of the horizon (circle of radius `hor` around
      // the camera's nadir) AND in front of the camera's near plane (outside a cap of radius
      // `gam` around the point the view direction points away from). Use the largest circle
      // that fits in both, centered on F's meridian; it always covers the screen's ground.
      const beta = Math.atan2(d * sp, 1 + d * cp);           // nadir is beta south of F
      const Cn = Math.hypot(this._Cy, this._Cz);
      const hor = Math.acos(1 / Cn) - 0.0005;
      const nearK = d + cp - 0.15 * d;                       // keep depth > 15% of the focus distance
      let m = 0, rad = hor;
      if (nearK < 1) {
        const k = (pitch - beta) - Math.acos(nearK);
        if (k < hor) { m = (hor - k) / 2; rad = Math.max(0.01, (hor + k) / 2); }
      }
      const b2 = beta - m;                                     // F's latitude in the clip frame
      this._sb = Math.sin(b2); this._cb = Math.cos(b2);
      // Bearing: the camera may turn a little away from looking due north. The clip center sits
      // b2 behind F (towards the camera), and d3's roll turns the frame so F is straight ahead.
      const brg = cam.bearing || 0;
      this._cbr = Math.cos(brg); this._sbr = Math.sin(brg);
      const f1 = cam.c[1] * D2R, l1 = cam.c[0] * D2R, az = brg + Math.PI;
      const f2 = Math.asin(clamp(Math.sin(f1) * Math.cos(b2) + Math.cos(f1) * Math.sin(b2) * Math.cos(az), -1, 1));
      const l2 = l1 + Math.atan2(Math.sin(az) * Math.sin(b2) * Math.cos(f1), Math.cos(b2) - Math.sin(f1) * Math.sin(f2));
      const capC = [l2 * R2D, Math.max(-89.999, Math.min(89.999, f2 * R2D))];
      let gam = 0;
      if (Math.abs(brg) > 1e-6) { // roll so that F lands due "north" of the clip center
        const dl = l1 - l2, al = Math.atan2(Math.sin(dl) * Math.cos(f1), Math.cos(f2) * Math.sin(f1) - Math.sin(f2) * Math.cos(f1) * Math.cos(dl)) * R2D;
        // F must land straight ahead: longitude 0 and latitude +b2 in the clip frame. (Testing the
        // longitude alone let the 180°-off solution through, which drew the vector map rotated
        // away from the terrain and the cities: a ghost map on close-ups.)
        const want = b2 * R2D, off = g => { const q = global.d3.geoRotation([-capC[0], -capC[1], g])(cam.c); return Math.abs(q[0]) + Math.abs(q[1] - want); };
        gam = [al, -al, 180 - al, al - 180].reduce((best, g) => (off(g) < off(best) ? g : best));
      }
      // d3 puts the projection center at `translate`; we want F at the focus
      const rc = this.raw(0, 0);
      this._clipC = capC; this._clipR = rad;   // used for culling map pieces
      this.proj.rotate([-capC[0], -capC[1], gam]).scale(cam.R).translate([this.fcx + rc[0] * cam.R, this.fcy - rc[1] * cam.R]).clipAngle(rad * R2D);
      this._l0 = cam.c[0] * D2R; this._sf0 = Math.sin(cam.c[1] * D2R); this._cf0 = Math.cos(cam.c[1] * D2R);
      const o = this.camProj(0, 0, 0);
      this.gc = [this.fcx + o[0] * cam.R, this.fcy - o[1] * cam.R];   // globe center on screen
      this.Rapp = cam.R * d / Math.sqrt(Cn * Cn - 1);                 // apparent globe radius
      this.pitch = pitch;
      this.limb = this.limbVisible();
    }
    /** F-frame point -> [x, y (up), depth] in units where 1 = cam.R pixels at F. */
    camProj(x, y, z) {
      const ry = y - this._Cy, rz = z - this._Cz;
      const depth = ry * this._sp - rz * this._cp;
      return [x * this._d / depth, (ry * this._cp + rz * this._sp) * this._d / depth, depth];
    }
    /** d3 raw projection: lon/lat (radians) around the camera's nadir -> plane. */
    raw(l, f) {
      const cf = Math.cos(f), X = cf * Math.sin(l), Y = Math.sin(f), Z = cf * Math.cos(l);
      const p = this.camProj(X, Y * this._cb - Z * this._sb, Y * this._sb + Z * this._cb);
      return [p[0], p[1]];
    }
    /** Does the ray through screen pixel (px,py) hit the globe? */
    rayHits(px, py) {
      const k = 1 / (this.cam.R * this._d), sx = (px - this.fcx) * k, sy = (this.fcy - py) * k;
      const dx = sx, dy = this._sp + this._cp * sy, dz = -this._cp + this._sp * sy;
      const a = dx * dx + dy * dy + dz * dz, b = 2 * (this._Cy * dy + this._Cz * dz), c = this._Cy * this._Cy + this._Cz * this._Cz - 1;
      return b * b - 4 * a * c > 0;
    }
    limbVisible() {
      const { W, H } = this;
      return ![[0, 0], [W, 0], [0, H], [W, H], [W / 2, 0]].every(([x, y]) => this.rayHits(x, y));
    }
    /** project [lon,lat] at altitude h (globe radii) -> [x, y, visible, perspective scale] */
    p3(ll, h) {
      const l = ll[0] * D2R - this._l0, f = ll[1] * D2R, cf = Math.cos(f), k = 1 + (h || 0);
      const xe = cf * Math.sin(l) * k, yn = (this._cf0 * Math.sin(f) - this._sf0 * cf * Math.cos(l)) * k;
      const x = xe * this._cbr - yn * this._sbr, y = xe * this._sbr + yn * this._cbr; // camera right / forward
      const z = (this._sf0 * Math.sin(f) + this._cf0 * cf * Math.cos(l)) * k;
      let vis;
      if (!h) vis = y * this._Cy + z * this._Cz > 1;
      else { // hidden if the line of sight hits the globe first
        const Dx = x, Dy = y - this._Cy, Dz = z - this._Cz;
        const a = Dx * Dx + Dy * Dy + Dz * Dz, b = 2 * (this._Cy * Dy + this._Cz * Dz), c = this._Cy * this._Cy + this._Cz * this._Cz - 1;
        const disc = b * b - 4 * a * c;
        vis = true;
        if (disc > 0) { const t1 = (-b - Math.sqrt(disc)) / (2 * a); if (t1 > 0 && t1 < 1 - 1e-5) vis = false; }
      }
      const p = this.camProj(x, y, z);
      if (p[2] <= 0) vis = false;
      return [this.fcx + p[0] * this.cam.R, this.fcy - p[1] * this.cam.R, vis, this._d / Math.max(1e-9, p[2])];
    }

    /** Terrain layer (WebGL). Created once its images are loaded. */
    /** 'color' (natural colors), 'relief' (shading in the style's colors) or false (flat) */
    terrainMode() {
      const t = this.settings ? this.settings.terrain : 'color';
      return t === false || t === 'false' ? false : t === 'relief' ? 'relief' : 'color';
    }
    ensureRelief() {
      if (!this.terrainMode()) return null;
      if (!this.relief && RELIEF_READY) this.relief = Relief.create(RELIEF_READY, this.W, this.H);
      if (this.relief) this.relief.resize(this.W, this.H); // the video size may have changed since
      return this.relief;
    }
    async ready() {
      await loadFonts(this.settings && this.settings.fonts);
      if (!this.terrainMode()) return;
      await loadRelief();
      this.ensureRelief();
    }

    /** Land, lakes, rivers, coastlines and borders: 1:50m when zoomed out, culled 1:10m closer in. */
    drawMap(st) {
      const { ctx, u } = this, R = this.cam.R, d3 = global.d3, c = this.cam.c;
      const Ra = this.Rapp, gx = this.gc[0], gy = this.gc[1];
      const lg = ctx.createRadialGradient(gx - Ra * 0.35, gy - Ra * 0.4, Ra * 0.05, gx, gy, Ra);
      lg.addColorStop(0, st.landHi); lg.addColorStop(1, st.land);
      // a piece can only show if it reaches into the clip circle (and the screen)
      const reach = Math.hypot(this.W, this.H) / R;
      const view = this.limb || reach >= 1 ? this._clipR : Math.min(this._clipR, Math.asin(reach) * (1 + 2 * Math.sin(this.pitch)));
      const cc = this.limb || reach >= 1 ? this._clipC : c;
      const vis = it => d3.geoDistance(cc, it.c) < view + it.r + 0.002;
      const G = geo(R < this.Rglobe * 1.3); // 1:110m for the whole-globe shots, 1:50m in between
      ctx.beginPath(); this.path(G.grat); ctx.strokeStyle = st.grat; ctx.lineWidth = 1.2 * u; ctx.stroke();
      const hi = R / 6371 > (this.hiPxPerKm || HI_PX_PER_KM) && hiGeo();
      const relief = this.ensureRelief();
      if (relief && this.terrainMode() === 'color' && this.drawColorMap(st, G, hi, vis, relief) !== false) return; // false: WebGL failed, draw the plain map
      // land + coastline in one pass
      ctx.beginPath();
      if (hi) { for (const it of hi.land) if (vis(it)) this.path(it.g); } else for (const it of G.landParts) if (vis(it)) this.path(it.g);
      ctx.fillStyle = lg; ctx.fill();
      if (hi) { ctx.beginPath(); for (const it of hi.coast) if (vis(it)) this.path(it.g); } // tile edges must not be stroked
      ctx.strokeStyle = st.coast; ctx.lineWidth = 1.4 * u; ctx.lineJoin = 'round'; ctx.stroke();
      // terrain: shaded relief + elevation tint, blended into the style's colors
      if (relief && relief.render(this, 0)) {
        ctx.save();
        ctx.globalCompositeOperation = st.dark ? 'overlay' : 'soft-light';
        ctx.globalAlpha = 1 - 0.45 * smoothstep(14, 55, R / this.Rglobe);
        ctx.drawImage(relief.canvas, 0, 0);
        ctx.restore();
      }
      // lakes punch water back into the land
      const X = extraGeo();
      if (X) {
        ctx.beginPath(); for (const it of X.lakes) if (vis(it)) this.path(it.g);
        const og = ctx.createRadialGradient(gx - Ra * 0.35, gy - Ra * 0.4, Ra * 0.05, gx, gy, Ra);
        og.addColorStop(0, st.ocean[0]); og.addColorStop(1, st.ocean[1]);
        ctx.fillStyle = og; ctx.fill(); ctx.strokeStyle = st.coast; ctx.lineWidth = 1 * u; ctx.stroke();
        if (R > this.Rglobe * 1.25) { // rivers + state/province lines once we're closer than a whole-globe view
          ctx.globalAlpha = smoothstep(1.25, 2.2, R / this.Rglobe);
          ctx.beginPath(); for (const it of X.rivers) if (vis(it)) this.path(it.g);
          ctx.strokeStyle = st.river; ctx.lineWidth = 1.3 * u; ctx.lineJoin = 'round'; ctx.stroke();
          ctx.beginPath(); for (const it of X.states) if (vis(it)) this.path(it.g);
          ctx.setLineDash([5 * u, 5 * u]); ctx.strokeStyle = st.state; ctx.lineWidth = 1.2 * u; ctx.stroke(); ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        }
      }
      // country borders on top
      ctx.beginPath();
      if (hi) { for (const it of hi.borders) if (vis(it)) this.path(it.g); } else for (const it of G.borderParts) if (vis(it)) this.path(it.g);
      ctx.strokeStyle = st.border; ctx.lineWidth = 1.3 * u; ctx.stroke();
    }

    /** natural-color map: greens, browns and blues from Natural Earth II under crisp vector lines */
    drawColorMap(st, G, hi, vis, relief) {
      const { ctx, u, R } = { ctx: this.ctx, u: this.u, R: this.cam.R };
      if (!relief.render(this, 1)) return false;
      ctx.drawImage(relief.canvas, 0, 0);                      // water everywhere on the globe
      ctx.beginPath(); this.path(G.grat); ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1 * u; ctx.stroke();
      // land colors, clipped to the vector land so coasts stay sharp at any zoom
      ctx.save();
      ctx.beginPath();
      if (hi) { for (const it of hi.land) if (vis(it)) this.path(it.g); } else for (const it of G.landParts) if (vis(it)) this.path(it.g);
      ctx.clip();
      relief.render(this, 2); ctx.drawImage(relief.canvas, 0, 0);
      ctx.restore();
      ctx.beginPath();
      if (hi) { for (const it of hi.coast) if (vis(it)) this.path(it.g); } else for (const it of G.landParts) if (vis(it)) this.path(it.g);
      ctx.strokeStyle = 'rgba(25,60,85,0.45)'; ctx.lineWidth = 1.1 * u; ctx.lineJoin = 'round'; ctx.stroke();
      const X = extraGeo();
      if (X) {
        ctx.beginPath(); for (const it of X.lakes) if (vis(it)) this.path(it.g);
        ctx.fillStyle = '#5f9fd0'; ctx.fill(); ctx.strokeStyle = 'rgba(25,60,85,0.4)'; ctx.lineWidth = 0.9 * u; ctx.stroke();
        if (R > this.Rglobe * 1.25) {
          ctx.globalAlpha = smoothstep(1.25, 2.2, R / this.Rglobe);
          ctx.beginPath(); for (const it of X.rivers) if (vis(it)) this.path(it.g);
          ctx.strokeStyle = 'rgba(60,130,195,0.85)'; ctx.lineWidth = 1.3 * u; ctx.lineJoin = 'round'; ctx.stroke();
          ctx.beginPath(); for (const it of X.states) if (vis(it)) this.path(it.g);
          ctx.setLineDash([5 * u, 5 * u]); ctx.strokeStyle = 'rgba(90,70,55,0.35)'; ctx.lineWidth = 1.1 * u; ctx.stroke(); ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        }
      }
      ctx.beginPath();
      if (hi) { for (const it of hi.borders) if (vis(it)) this.path(it.g); } else for (const it of G.borderParts) if (vis(it)) this.path(it.g);
      ctx.strokeStyle = 'rgba(80,55,45,0.55)'; ctx.lineWidth = 1.3 * u; ctx.stroke();
    }

    /* ---- frame ---- */
    draw(t) {
      const { ctx, W, H, u } = this, st = this.style;
      t = clamp(t, 0, this.duration);
      FP = FONT_PAIRS[this.settings && this.settings.fonts] || FONT_PAIRS.classic;
      const seg = this.segAt(t);
      const cam = this.cameraAt(t);
      this.setCamera(cam);
      const R = cam.R;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;

      // space
      const sg = ctx.createRadialGradient(this.fcx, this.fcy, 0, this.fcx, this.fcy, Math.max(W, H) * 0.9);
      sg.addColorStop(0, st.space[0]); sg.addColorStop(1, st.space[1]);
      ctx.fillStyle = sg; ctx.fillRect(0, 0, W, H);
      const sphere = { type: 'Sphere' }, gx = this.gc[0], gy = this.gc[1], Ra = this.Rapp;
      if (this.limb) {
        if (st.stars) {
          const drift = (cam.c[0] / 360) * W * 0.05;
          for (const [sx, sy, b] of this.stars) {
            const x = ((sx * W + drift) % W + W) % W;
            ctx.fillStyle = `rgba(255,255,255,${0.25 + b * 0.7})`;
            ctx.fillRect(x, sy * H, (1 + b * 2) * u, (1 + b * 2) * u);
          }
        }
        // atmosphere: glow around the limb, which becomes a hazy horizon when the camera tilts
        const ag = ctx.createRadialGradient(gx, gy, Ra * 0.96, gx, gy, Ra * 1.14 + 30 * u);
        ag.addColorStop(0, st.atmo + '0.6)'); ag.addColorStop(0.3, st.atmo + '0.22)'); ag.addColorStop(1, st.atmo + '0)');
        ctx.fillStyle = ag; ctx.fillRect(0, 0, W, H);
      }
      // ocean with lighting
      const og = ctx.createRadialGradient(gx - Ra * 0.35, gy - Ra * 0.4, Ra * 0.05, gx, gy, Ra);
      og.addColorStop(0, st.ocean[0]); og.addColorStop(1, st.ocean[1]);
      ctx.fillStyle = og; ctx.beginPath(); this.path(sphere); ctx.fill();
      this.drawMap(st);
      if (this.limb) { // rim shading + bright horizon line for depth
        const rg = ctx.createRadialGradient(gx - Ra * 0.25, gy - Ra * 0.3, Ra * 0.55, gx, gy, Ra);
        rg.addColorStop(0, 'rgba(0,0,0,0)'); rg.addColorStop(1, st.dark ? 'rgba(0,0,10,0.5)' : 'rgba(20,40,70,0.22)');
        ctx.fillStyle = rg; ctx.beginPath(); this.path(sphere); ctx.fill();
        ctx.strokeStyle = st.atmo + '0.55)'; ctx.lineWidth = 3 * u; ctx.stroke();
      }
      if (!seg) return;

      // ---- state
      const legIdx = seg.leg != null ? seg.leg : this.legs.length;
      const curP = seg.type === 'travel' ? easeInOutSine(this.lt(seg, t)) : null;
      const mv = seg.type === 'move' || seg.type === 'intro';
      const done = seg.type === 'hold' ? legIdx + 1 : (mv || seg.type === 'travel') ? legIdx : this.legs.length;
      const outro = seg.type === 'end' || seg.type === 'outro'; // finale: every route drawn in full

      // ---- travel paths
      for (let i = 0; i < this.legs.length; i++) {
        if (i < done) this.strokeLeg(this.legs[i], 1, outro ? 1 : 0.7, 6.5 * u, false);
        else if (i === legIdx && curP != null) this.strokeLeg(this.legs[i], curP, 1, 9 * u, true);
      }
      if (curP != null && curP < 1) this.strokeLeg(this.legs[legIdx], 1, 0.75, 5 * u, false, true, curP); // remaining route
      if (mv) { // dotted preview of the upcoming route
        const a = smoothstep(0.45, 1, this.lt(seg, t));
        if (a > 0) this.strokeLeg(this.legs[legIdx], 1, a, 5 * u, false, true);
      }

      // ---- places
      for (const p of this.places) {
        const shown = p.firstLeg < done || p.firstLeg === legIdx || outro || (seg.type === 'travel' && p === this.legs[legIdx].p1);
        if (!shown) continue;
        const [x, y, vis] = this.p3(p.ll, 0);
        if (!vis || x < -40 || x > W + 40 || y < -40 || y > H + 40) continue;
        let r = 7 * u;
        if (p.firstLeg === legIdx && mv) r *= easeOutBack(clamp((t - seg.t0) / 0.5, 0, 1));
        ctx.beginPath(); ctx.arc(x, y, Math.max(0, r + 3.5 * u), 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill();
        ctx.beginPath(); ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2); ctx.fillStyle = this.accent; ctx.fill();
      }
      if (seg.type === 'hold') {
        const L = this.legs[legIdx], lt = this.lt(seg, t);
        const [x, y] = this.p3(L.path.pts[L.path.pts.length - 1], 0);
        ctx.beginPath(); ctx.arc(x, y, (10 + 64 * easeOutCubic(lt)) * u, 0, Math.PI * 2);
        ctx.strokeStyle = hexA(this.accent, 0.85 * (1 - lt)); ctx.lineWidth = 4 * u; ctx.stroke();
      }

      // ---- labels
      const labels = [];
      if (legIdx >= 0 && legIdx < this.legs.length) {
        const L = this.legs[legIdx], lt = this.lt(seg, t), prev = this.legs[legIdx - 1];
        // The trip's start label goes below its pin when the route heads up the screen, so the two
        // don't overlap. It slides there during the move instead of jumping.
        const downTarget = this.labelDown(legIdx);
        let aFrom = 1, aTo = 0, down = downTarget;
        if (seg.type === 'move') {
          // names stay on screen while the camera moves between trips: the city we're leaving from
          // was the last trip's destination, so it simply stays; anything else hands over smoothly
          const shared = prev && (prev.p1 === L.p0 || angDist(prev.p1.ll, L.p0.ll) < 60 / 6371); // e.g. CDG then Paris
          aFrom = shared || !prev ? 1 : smoothstep(0.15, 0.6, lt);
          down = downTarget * smoothstep(0, 1, lt);
          if (prev) {
            const fadeOut = 1 - smoothstep(0.35, 0.95, lt);
            if (!shared && prev.p1 !== L.p1) labels.push({ p: prev.p1, a: fadeOut, main: true });
            if (prev.p0 !== L.p0 && prev.p0 !== L.p1 && prev.p0 !== prev.p1) labels.push({ p: prev.p0, a: 0.9 * fadeOut, main: true, below: this.labelDown(legIdx - 1) });
          }
        }
        if (seg.type === 'travel') aTo = 0.6 * smoothstep(0, 0.3, t - seg.t0) + 0.4 * smoothstep(0.85, 1, lt);
        if (seg.type === 'hold') { aFrom = 0.9; aTo = 1; }
        if (aFrom > 0) labels.unshift({ p: L.p0, a: aFrom, main: true, below: down });
        if (aTo > 0 && L.p1 !== L.p0) labels.splice(1, 0, { p: L.p1, a: aTo, main: true, pop: aTo });
      } else if (seg.type === 'end') {
        const a = smoothstep(0, 0.12, this.lt(seg, t));
        if (this.places.length <= 30) this.places.forEach(p => labels.push({ p, a, main: false }));
      }
      this.drawLabels(labels);

      // ---- vehicle
      if (curP != null) {
        const L = this.legs[legIdx];
        const g0 = L.path.ground(curP), h = L.path.alt(curP);
        const [x, y, vis, ps] = this.p3(g0, h);
        const pk = clamp(ps, 0.75, 1.35);
        if (vis) {
          this.drawPuffs(L, curP, t);
          const car = L.mode === 'car';
          const fr = this.vehicleFrame(L.path, curP, h, car ? Math.max(4, L.km * 0.01) : 120);
          if (car) {
            // the car is drawn in its ground plane (fr.F, fr.R); find "up" in that plane's coordinates
            const det = fr.F[0] * fr.R[1] - fr.F[1] * fr.R[0] || 1e-9;
            const up = [(fr.U[0] * fr.R[1] - fr.U[1] * fr.R[0]) / det, (fr.F[0] * fr.U[1] - fr.F[1] * fr.U[0]) / det];
            drawCar(ctx, x, y, 0, 52 * u * pk, this.accent2, Math.abs(Math.sin(t * 22)) * 2.5 * u, up, t, fr);
          } else {
            const [gx, gy, gvis] = this.p3(g0, 0);
            const lift = L.path.peak ? h / L.path.peak : 0; // 0 on the ground, 1 at cruise
            const size = 84 * u * pk * (1 + 0.2 * lift);
            if (gvis) drawPlaneShadow3D(ctx, gx, gy, size, fr, lift);
            drawPlane3D(ctx, x, y + Math.sin(t * 3.1) * 1.5 * u, size, fr, this.accent, t);
          }
        }
      }

      // ---- overlays
      this.drawHeader(seg, t, done, curP);
      this.drawCaption(seg, t);
      const dark = this.fadeAt(t);
      if (dark > 0) { ctx.globalAlpha = dark; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
    }

    /** Screen-space frame of a vehicle at path position s, altitude h: unit vectors (x right,
     *  y down, z away from the viewer) for its forward, right and up directions. The heading
     *  comes from the ground track over a stretch of route, so climbs, descents and wiggly
     *  roads never make it twitch. */
    vehicleFrame(P, s, h, spanKm) {
      const v3 = ll => { const l = ll[0] * D2R, f = ll[1] * D2R; return [Math.cos(f) * Math.cos(l), Math.cos(f) * Math.sin(l), Math.sin(f)]; };
      const toLL = v => { const r = Math.hypot(v[0], v[1], v[2]); return [[Math.atan2(v[1], v[0]) * R2D, Math.asin(v[2] / r) * R2D], r - 1]; };
      const w = Math.min(0.08, spanKm / 6371 / P.len);
      const n = v3(P.ground(s)), A = v3(P.ground(Math.max(0, s - w))), B = v3(P.ground(Math.min(1, s + w)));
      let T = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
      const dn = T[0] * n[0] + T[1] * n[1] + T[2] * n[2]; T = [T[0] - dn * n[0], T[1] - dn * n[1], T[2] - dn * n[2]];
      const tl = Math.hypot(...T) || 1; T = T.map(c => c / tl);
      const Rt = [T[1] * n[2] - T[2] * n[1], T[2] * n[0] - T[0] * n[2], T[0] * n[1] - T[1] * n[0]];
      const k = 1 + h, d = 2e-4;
      const at = v => { const [ll, alt] = toLL(v); const q = this.p3(ll, alt); return [q[0], q[1], this._d / Math.max(1e-9, q[3]), q[3]]; };
      const base = n.map(c => c * k), o = at(base, h), pxr = this.cam.R * o[3] * d;
      const axis = dir => { const q = at(base.map((c, i) => c + dir[i] * d)); const v = [(q[0] - o[0]) / pxr, (q[1] - o[1]) / pxr, (q[2] - o[2]) / d]; const l = Math.hypot(...v) || 1; return v.map(c => c / l); };
      return { F: axis(T), R: axis(Rt), U: axis(n) };
    }

    /** contrail puffs behind a plane, exhaust puffs behind a car */
    drawPuffs(L, p, t) {
      if (L.mode !== 'car') return this.drawContrail(L, p);
      const { ctx, u } = this, car = true, P = L.path;
      const step = car ? 0.006 : 0.01, n = car ? 6 : 9;
      const ph = (t * (car ? 9 : 5)) % 1; // puffs drift backwards
      for (let k = n; k >= 1; k--) {
        const s = p - (k - 1 + ph) * step - step * 0.6;
        if (s <= 0) continue;
        const q = this.p3(P.ground(s), P.alt(s));
        if (!q[2]) continue;
        const f = (k - 1 + ph) / n;
        const r = (car ? 5 + 9 * f : 6 + 13 * f) * u * clamp(q[3], 0.75, 1.35);
        ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, Math.PI * 2);
        ctx.fillStyle = car ? `rgba(225,225,230,${0.45 * (1 - f)})` : `rgba(255,255,255,${0.55 * (1 - f)})`;
        ctx.fill();
      }
    }

    /** a thin contrail: a soft white streak behind a plane that tapers and fades out */
    drawContrail(L, p) {
      const { ctx, u } = this, P = L.path;
      const span = Math.min(0.3, 750 / Math.max(1, L.km)); // ~750 km of sky, less of a short hop
      const N = 24, pts = [];
      for (let i = 0; i <= N; i++) {
        const s = p - span * (i / N);
        if (s <= 0) break;
        const q = this.p3(P.ground(s), P.alt(s));
        if (!q[2]) break;
        pts.push(q);
      }
      if (pts.length < 2) return;
      ctx.save(); ctx.lineCap = 'round';
      for (let i = 1; i < pts.length; i++) {
        const f = (i - 0.5) / N, a = pts[i - 1], b = pts[i];
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
        ctx.strokeStyle = `rgba(255,255,255,${(0.6 * (1 - f) * (1 - f)).toFixed(3)})`;
        ctx.lineWidth = (4.5 - 2.5 * f) * u * clamp(a[3], 0.75, 1.35);
        ctx.stroke();
      }
      ctx.restore();
    }

    /** Draw a leg's arc up to progress s (0..1). Hidden parts behind the globe are skipped. */
    strokeLeg(L, s, alpha, width, head, dotted, s0 = 0) {
      const { ctx, u } = this, col = L.mode === 'car' ? this.accent2 : this.accent, P = L.path;
      const last = s >= 1 ? P.pts.length - 1 : P.indexAt(s);
      const runs = []; let run = [];
      const add = (ll, ss) => {
        const q = this.p3(ll, P.alt(ss));
        if (q[2]) run.push(q); else if (run.length) { runs.push(run); run = []; }
      };
      if (s0 > 0) add(P.ground(s0), s0);
      for (let i = s0 > 0 ? P.indexAt(s0) + 1 : 0; i <= last; i++) add(P.pts[i], P.sFor(i));
      if (s < 1) add(P.ground(s), s);
      if (run.length) runs.push(run);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const r of runs) {
        if (r.length < 2) continue;
        ctx.beginPath(); r.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        if (dotted) {
          ctx.setLineDash([1, 12 * u]); ctx.lineWidth = width;
          const lightMap = !this.style.dark || (this.terrainMode() === 'color' && this.relief);
          ctx.strokeStyle = lightMap ? `rgba(20,30,45,${0.55 * alpha})` : `rgba(255,255,255,${0.6 * alpha})`; ctx.stroke();
          ctx.setLineDash([]);
          continue;
        }
        if (this.terrainMode() === 'color' && this.relief) { // dark edge so routes read on the bright map
          ctx.strokeStyle = `rgba(20,30,45,${0.35 * alpha})`; ctx.lineWidth = width * 1.9; ctx.stroke();
        } else { ctx.strokeStyle = hexA(col, 0.22 * alpha); ctx.lineWidth = width * 3; ctx.stroke(); }
        ctx.strokeStyle = hexA(col, alpha); ctx.lineWidth = width; ctx.stroke();
      }
      if (head && runs.length) {
        const r = runs[runs.length - 1], [x, y] = r[r.length - 1];
        const g = ctx.createRadialGradient(x, y, 0, x, y, 26 * u);
        g.addColorStop(0, hexA(col, 0.55)); g.addColorStop(1, hexA(col, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 26 * u, 0, Math.PI * 2); ctx.fill();
      }
    }

    drawLabels(list) {
      const { ctx, u, W } = this, st = this.style, placed = [];
      for (const lb of list) {
        const p = lb.p, [x, y, vis] = this.p3(p.ll, 0);
        if (!vis) continue;
        const px = lb.main ? 36 * u : 26 * u;
        ctx.font = font(lb.main ? 700 : 600, px, 'h');
        // size the pill from the font's real capital height, so every font pair sits evenly in it
        const name = caps(p.name, 'h'), tw = ctx.measureText(name).width, capH = this.capHeight(ctx.font);
        const bh = capH * 2.35, bw = tw + bh * 0.9;
        const dn = +lb.below || 0; // 0 above the pin .. 1 below it
        let bx = clamp(x - bw / 2, 12 * u, W - bw - 12 * u), by = lerp(y - bh - 20 * u, y + 20 * u, dn);
        if (by < 10 * u) by = y + 20 * u;
        const rect = [bx, by, bx + bw, by + bh];
        if (placed.some(r => !(rect[2] < r[0] || rect[0] > r[2] || rect[3] < r[1] || rect[1] > r[3]))) {
          if (!lb.main) continue;
          by = y + 20 * u; rect[1] = by; rect[3] = by + bh; // flip below the pin
        }
        placed.push(rect);
        ctx.save();
        ctx.globalAlpha = lb.a;
        const s = lb.pop != null ? 0.85 + 0.15 * easeOutBack(lb.pop) : 1;
        ctx.translate(bx + bw / 2, by + bh / 2); ctx.scale(s, s); ctx.translate(-(bx + bw / 2), -(by + bh / 2));
        ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowBlur = 10 * u; ctx.shadowOffsetY = 3 * u;
        rrect(ctx, bx, by, bw, bh, bh / 2); ctx.fillStyle = st.labelBg; ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.fillStyle = st.labelText; ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'center';
        ctx.fillText(name, bx + bw / 2, by + (bh + capH) / 2); // capitals centered; descenders use the bottom padding
        ctx.restore();
      }
      ctx.textAlign = 'left';
    }

    /** 1 if a leg's start label sits below its pin (the route heads up the screen), else 0.
     *  Decided once per leg from the camera as the trip sets off, so it never flips mid-trip. */
    labelDown(i) {
      if (!this._down) this._down = [];
      if (this._down[i] == null) {
        const L = this.legs[i], seg = this.segs.find(s => s.type === 'travel' && s.leg === i), keep = this.cam;
        this.setCamera(this.cameraAt(seg ? seg.t0 : 0));
        this._down[i] = this.p3(L.b, 0)[1] < this.p3(L.a, 0)[1] ? 1 : 0;
        this.setCamera(keep);
      }
      return this._down[i];
    }

    /** height of a capital letter in the current canvas font (cheap; measured each time so a
     *  font that finishes loading mid-preview is picked up) */
    capHeight(f) {
      const h = this.ctx.measureText('H').actualBoundingBoxAscent;
      return h > 0 ? h : parseFloat(/(\d+(?:\.\d+)?)px/.exec(f)[1]) * 0.7;
    }

    unit() { const mi = this.settings.units === 'mi'; return { f: mi ? 0.621371 : 1, short: mi ? 'mi' : 'km', long: mi ? 'miles' : 'km' }; }

    drawHeader(seg, t, done, curP) {
      const { ctx, u, W } = this, st = this.style, s = this.settings;
      let km = 0;
      for (let i = 0; i < Math.min(done, this.legs.length); i++) km += this.legs[i].km;
      if (curP != null) km += this.legs[seg.leg].km * curP;
      const a = 1;
      if (a <= 0) return;
      const U = this.unit();
      ctx.save(); ctx.globalAlpha = a;
      const pad = 44 * u, top = this.H > this.W * 1.25 ? 72 * u : 40 * u;
      ctx.shadowColor = st.dark ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.8)'; ctx.shadowBlur = 12 * u;
      ctx.fillStyle = st.header; ctx.textBaseline = 'top';
      const title = ((s.title || '').trim() || DEFAULT_TITLE).toUpperCase();
      fitFont(ctx, title, 800, 30 * u, W * 0.5, 'h'); ctx.fillText(title, pad, top);
      ctx.font = font(500, 24 * u); ctx.globalAlpha = a * 0.75;
      const n = this.legs.length, cur = seg.leg != null ? seg.leg + 1 : 0;
      ctx.fillText(cur ? `Trip ${cur} of ${n}` : `${n} trips`, pad, top + 42 * u);
      ctx.globalAlpha = a; ctx.textAlign = 'right';
      ctx.font = font(800, 44 * u, 'h'); ctx.fillText(fmtInt(km * U.f), W - pad, top - 4 * u);
      ctx.font = font(600, 22 * u); ctx.globalAlpha = a * 0.75;
      ctx.fillText(U.short === 'mi' ? 'MILES TRAVELED' : 'KM TRAVELED', W - pad, top + 46 * u);
      ctx.restore();
    }

    drawCaption(seg, t) {
      if (seg.leg == null) return;
      const i = seg.leg, mine = this.segs.filter(s => s.leg === i);
      // the first trip's caption waits until the intro has zoomed most of the way in
      const t0 = mine[0].type === 'intro' ? mine[0].t1 - 0.6 : mine[0].t0, t1 = mine[mine.length - 1].t1;
      const a = smoothstep(t0, t0 + 0.25, t) * (1 - smoothstep(t1 - 0.15, t1, t));
      if (a <= 0) return;
      const slide = 1 - easeOutCubic(clamp((t - t0) / 0.3, 0, 1));
      const { ctx, u } = this, st = this.style, L = this.legs[i], trip = L.trip, c = this.cap;
      const land = this.W > this.H * 1.25, col = L.mode === 'car' ? this.accent2 : this.accent, U = this.unit();
      ctx.save();
      ctx.globalAlpha = a; ctx.translate(0, slide * 40 * u);
      ctx.shadowColor = 'rgba(0,0,0,0.3)'; ctx.shadowBlur = 24 * u; ctx.shadowOffsetY = 6 * u;
      const h = land ? Math.min(c.h, 300 * u) : Math.min(c.h, 230 * u), y = c.y;
      rrect(ctx, c.x, y, c.w, h, 28 * u); ctx.fillStyle = st.panel; ctx.fill();
      ctx.shadowColor = 'transparent';
      const px = c.x + 36 * u, inner = c.w - 72 * u;
      rrect(ctx, c.x, y + 28 * u, 8 * u, h - 56 * u, 4 * u); ctx.fillStyle = col; ctx.fill();
      ctx.textBaseline = 'alphabetic'; ctx.fillStyle = col;
      const top = fmtDate(trip.date).toUpperCase() + '  ·  ' + tripTag(L);
      fitFont(ctx, top, 800, 28 * u, inner - 70 * u);
      ctx.fillText(top, px, y + 62 * u);
      // vehicle badge, top right
      const bx = c.x + c.w - 58 * u, by = y + 54 * u, bob = Math.sin(t * 5) * 3 * u;
      ctx.beginPath(); ctx.arc(bx, by, 32 * u, 0, Math.PI * 2); ctx.fillStyle = hexA(col, 0.18); ctx.fill();
      if (L.mode === 'car') drawCar(ctx, bx, by + bob * 0.4, -0.08, 25 * u, col, 0);
      else drawPlane(ctx, bx, by + bob, -Math.PI / 4, 26 * u, col, 0);
      ctx.fillStyle = st.panelText;
      ctx.fillStyle = st.panelText;
      if (land) {
        fitFont(ctx, trip.from.name, 800, 46 * u, inner, 'h'); ctx.fillText(caps(trip.from.name, 'h'), px, y + 128 * u);
        ctx.fillStyle = st.panelSub; ctx.font = font(700, 30 * u); ctx.fillText('↓', px, y + 172 * u);
        ctx.fillStyle = st.panelText; fitFont(ctx, trip.to.name, 800, 46 * u, inner, 'h'); ctx.fillText(caps(trip.to.name, 'h'), px, y + 226 * u);
      } else {
        const routeTxt = `${trip.from.name}  →  ${trip.to.name}`;
        fitFont(ctx, routeTxt, 800, 54 * u, inner, 'h'); ctx.fillText(caps(routeTxt, 'h'), px, y + 132 * u);
      }
      ctx.fillStyle = st.panelSub;
      const sub = [`${fmtInt(L.km * U.f)} ${U.short}`, `~${fmtHours(tripHours(L))}`].filter(Boolean).join('   ·   ');
      fitFont(ctx, sub, 500, 28 * u, inner);
      ctx.fillText(sub, px, y + (land ? h - 36 * u : 186 * u));
      ctx.restore();
    }

  }

  global.Yoji = { autoTripName, Renderer, STYLES, FONT_PAIRS, loadFonts, haversineKm, fmtDate, loadRelief, defaultTitle };
})(window);
