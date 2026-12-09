"""Build the offline road network for driving routes from Natural Earth's 1:10m roads (public domain).

    pip install pyshp shapely numpy
    python3 build-roads.py ne_10m_roads.shp ../app/src/main/assets/www/data/roads.json

Natural Earth has the world's major roads (highways, main roads and ferry links), not every street.
This turns them into a routing graph:
  - a road that ends within ~1 km of another road is joined to it (T-junctions in the source
    data often miss by a little), and roads are split wherever they cross, since crossings in the
    source data often have no shared point;
  - nodes are road ends and junctions; each edge keeps its shape, simplified to ~200 m;
  - each edge records its road class, which the router uses to prefer highways.
Output (JSON, coordinates in 1/1000 degree):
  { "n": [lon, lat, lon, lat, ...]  node positions
    "e": [[a, b, cls, dx, dy, dx, dy, ...], ...]  edges: node a to node b, class, then the shape's
        interior points as deltas from a (first) and from each other }
Classes: 0 major highway / beltway / bypass, 1 secondary highway, 2 road / unknown, 3 track, 4 ferry.
"""
import sys, json, math
from collections import defaultdict
import shapefile

src, out = sys.argv[1], sys.argv[2]
Q = 1000                       # grid: 1/1000 degree (~110 m)
SNAP = 6                       # join a dangling road end to a point within 6 grid cells (~650 m)
SIMPLIFY = 0.002               # Douglas-Peucker tolerance in degrees (~200 m)

def cls_of(rec):
    if rec['featurecla'] == 'Ferry' or 'Ferry' in (rec['type'] or ''): return 4
    t = rec['type']
    if t in ('Major Highway', 'Beltway', 'Bypass'): return 0
    if t == 'Secondary Highway': return 1
    if t == 'Track': return 3
    return 2

rd = shapefile.Reader(src)
lines = []                     # (cls, [(qx, qy), ...])
for sr in rd.iterShapeRecords():
    c = cls_of(sr.record)
    pts, parts = sr.shape.points, list(sr.shape.parts) + [len(sr.shape.points)]
    for i in range(len(parts) - 1):
        q = []
        for x, y in pts[parts[i]:parts[i + 1]]:
            p = (round(x * Q), round(y * Q))
            if not q or q[-1] != p: q.append(p)
        if len(q) >= 2: lines.append((c, q))
print('lines', len(lines))

# how many lines touch each grid point
use = defaultdict(int)
for c, q in lines:
    for p in set(q): use[p] += 1

# snap dangling ends onto a nearby point of another road
cell = defaultdict(list)
for p in use: cell[(p[0] // SNAP, p[1] // SNAP)].append(p)
ends = defaultdict(int)
for c, q in lines: ends[q[0]] += 1; ends[q[-1]] += 1
moved = {}
for p, k in ends.items():
    if use[p] > 1 or k > 1: continue          # already joined to something
    best, bd = None, (SNAP + 0.5) ** 2
    cx, cy = p[0] // SNAP, p[1] // SNAP
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for o in cell[(cx + dx, cy + dy)]:
                if o == p: continue
                d = (o[0] - p[0]) ** 2 + (o[1] - p[1]) ** 2
                if d < bd: best, bd = o, d
    if best: moved[p] = best
for i, (c, q) in enumerate(lines):
    q = [moved.get(p, p) for p in q]
    q = [p for j, p in enumerate(q) if j == 0 or p != q[j - 1]]
    lines[i] = (c, q)
lines = [(c, q) for c, q in lines if len(q) >= 2]   # a tiny road can collapse to one point
print('snapped ends', len(moved))

# Split every road wherever it crosses or touches another (Natural Earth roads often cross
# without sharing a point there), then give each piece the class of the road it came from.
import shapely, numpy as np
from shapely import LineString, MultiLineString, STRtree
orig = [LineString([(x / Q, y / Q) for x, y in q]) for c, q in lines]
ocls = np.array([c for c, q in lines])

# A road that still dead-ends within ~1 km of another road (beside a stretch with no point to snap
# to) is extended onto it, overshooting a hair so the splitting below sees a crossing.
REACH = 0.01
tree = STRtree(orig)
endcount = defaultdict(int)
for c, q in lines: endcount[q[0]] += 1; endcount[q[-1]] += 1
use = defaultdict(int)
for c, q in lines:
    for p in set(q): use[p] += 1
extended = 0
for i, (c, q) in enumerate(lines):
    co = list(orig[i].coords); changed = False
    for end in (0, -1):
        p = q[end]
        if use[p] > 1 or endcount[p] > 1: continue
        pt = shapely.Point(co[end])
        reach = REACH * (5 if c == 4 else 1)   # ferry routes stop out at sea: let them reach ~5 km to the port roads
        best, bd = None, reach
        for j in tree.query(pt.buffer(reach)):
            if j == i: continue
            d = orig[j].distance(pt)
            if d < bd: best, bd = j, d
        if best is None or bd < 1e-9: continue
        np_ = orig[best].interpolate(orig[best].project(pt))
        vx, vy = np_.x - pt.x, np_.y - pt.y; L = math.hypot(vx, vy)
        tip = (np_.x + vx / L * 0.0003, np_.y + vy / L * 0.0003)   # ~30 m past the road
        if end == 0: co.insert(0, tip)
        else: co.append(tip)
        changed = True; extended += 1
    if changed: orig[i] = LineString(co)
print('dead ends extended onto a nearby road', extended)
pieces = list(shapely.node(MultiLineString(orig)).geoms)
mids = shapely.line_interpolate_point(pieces, 0.5, normalized=True)
idx = STRtree(orig).query_nearest(mids, return_distance=False, all_matches=False)
pcls = np.empty(len(pieces), int); pcls[idx[0]] = ocls[idx[1]]
print('pieces after splitting at crossings', len(pieces))

def dp(pts, tol):
    """Douglas-Peucker on degree coordinates (a little longitude stretch is fine at this tolerance)"""
    if len(pts) < 3: return pts
    keep = [False] * len(pts); keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (x1, y1), (x2, y2) = pts[a], pts[b]
        dx, dy = x2 - x1, y2 - y1; L = math.hypot(dx, dy) or 1e-12
        far, fd = -1, tol
        for i in range(a + 1, b):
            x, y = pts[i]
            d = abs(dy * (x - x1) - dx * (y - y1)) / L
            if d > fd: far, fd = i, d
        if far >= 0: keep[far] = True; stack += [(a, far), (far, b)]
    return [p for p, k in zip(pts, keep) if k]

nid, nodes, edges = {}, [], []
def node(p):
    if p not in nid: nid[p] = len(nodes); nodes.append(p)
    return nid[p]
seen = set()
for g, c in zip(pieces, pcls):
    co = list(g.coords)
    simp = [(round(x * Q), round(y * Q)) for x, y in dp(co, SIMPLIFY)]
    simp = [p for j, p in enumerate(simp) if j == 0 or p != simp[j - 1]]
    if len(simp) < 2 or simp[0] == simp[-1]: continue
    a, b = node(simp[0]), node(simp[-1])
    key = (min(a, b), max(a, b), int(c), len(simp))
    if key in seen: continue
    seen.add(key)
    e = [a, b, int(c)]; px, py = simp[0]
    for x, y in simp[1:-1]: e += [x - px, y - py]; px, py = x, y
    edges.append(e)

# connected components, for the report
par = list(range(len(nodes)))
def find(i):
    while par[i] != i: par[i] = par[par[i]]; i = par[i]
    return i
for e in edges: par[find(e[0])] = find(e[1])
comp = defaultdict(int)
for i in range(len(nodes)): comp[find(i)] += 1
sizes = sorted(comp.values(), reverse=True)
print('nodes', len(nodes), 'edges', len(edges), 'shape points', sum((len(e) - 3) // 2 for e in edges))
print('largest networks', sizes[:8], 'networks', len(sizes))

flat = [v for p in nodes for v in p]
with open(out, 'w') as f:
    json.dump({'n': flat, 'e': edges}, f, separators=(',', ':'))
import os; print('wrote', out, os.path.getsize(out) // 1024, 'KB')
