// The client-side street graph: nodes at every street polyline point, edges
// between consecutive points with metric lengths. This is what drawn cables
// snap to (nearest point on any street segment) and route along (shortest
// path along streets) — the interactive counterpart of gridgen's lv_osm
// street routing.
import type { LonLat, Street } from "./types";

export interface StreetGraph {
  /** node key -> position */
  nodes: Map<string, LonLat>;
  /** node key -> [{to, lengthM}] */
  adj: Map<string, { to: string; lengthM: number }[]>;
  /** all street segments with metre-projected endpoints, for snap queries */
  segments: { a: LonLat; b: LonLat; am: [number, number]; bm: [number, number]; lengthM: number }[];
  /** equirectangular projection to local metres (around the area center) */
  toM: (p: LonLat) => [number, number];
  nEdges: number;
}

const keyOf = (p: LonLat) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`;

export function buildStreetGraph(streets: Street[], centerLat: number): StreetGraph {
  const cosl = Math.cos((centerLat * Math.PI) / 180);
  const toM = (p: LonLat): [number, number] => [p[0] * 111320 * cosl, p[1] * 110540];

  const nodes = new Map<string, LonLat>();
  const adj = new Map<string, { to: string; lengthM: number }[]>();
  const segments: StreetGraph["segments"] = [];
  let nEdges = 0;

  const ensure = (p: LonLat): string => {
    const k = keyOf(p);
    if (!nodes.has(k)) {
      nodes.set(k, p);
      adj.set(k, []);
    }
    return k;
  };

  for (const st of streets) {
    for (let i = 0; i < st.nodes.length - 1; i++) {
      const a = st.nodes[i];
      const b = st.nodes[i + 1];
      const ka = ensure(a);
      const kb = ensure(b);
      if (ka === kb) continue;
      const am = toM(a);
      const bm = toM(b);
      const len = Math.hypot(bm[0] - am[0], bm[1] - am[1]);
      adj.get(ka)!.push({ to: kb, lengthM: len });
      adj.get(kb)!.push({ to: ka, lengthM: len });
      segments.push({ a, b, am, bm, lengthM: len });
      nEdges += 1;
    }
  }
  return { nodes, adj, segments, toM, nEdges };
}

export interface Snap {
  point: LonLat;      // the snapped position on the street
  distM: number;      // how far the query point was from the street
  segIdx: number;     // which segment was hit
  t: number;          // 0..1 position along that segment
}

/** Nearest point on any street segment, or null when farther than maxM. */
export function snapToStreets(g: StreetGraph, p: LonLat, maxM = 30): Snap | null {
  const pm = g.toM(p);
  let best: { d2: number; point: LonLat; segIdx: number; t: number } | null = null;
  for (let i = 0; i < g.segments.length; i++) {
    const s = g.segments[i];
    const dx = s.bm[0] - s.am[0];
    const dy = s.bm[1] - s.am[1];
    const L2 = dx * dx + dy * dy;
    const t = L2 === 0 ? 0
      : Math.max(0, Math.min(1, ((pm[0] - s.am[0]) * dx + (pm[1] - s.am[1]) * dy) / L2));
    const cx = s.am[0] + t * dx;
    const cy = s.am[1] + t * dy;
    const d2 = (pm[0] - cx) ** 2 + (pm[1] - cy) ** 2;
    if (!best || d2 < best.d2) {
      best = {
        d2, segIdx: i, t,
        point: [s.a[0] + t * (s.b[0] - s.a[0]), s.a[1] + t * (s.b[1] - s.a[1])],
      };
    }
  }
  if (!best) return null;
  const d = Math.sqrt(best.d2);
  return d <= maxM ? { point: best.point, distM: d, segIdx: best.segIdx, t: best.t } : null;
}

/** The k nearest street attachment points (one per segment, sorted by
 *  distance). A single greedy snap can pick a street pointing the wrong way
 *  and force a huge routing detour — house drops try several candidates. */
export function snapCandidates(g: StreetGraph, p: LonLat, maxM: number, k = 4): Snap[] {
  const pm = g.toM(p);
  const all: { d2: number; point: LonLat; segIdx: number; t: number }[] = [];
  for (let i = 0; i < g.segments.length; i++) {
    const s = g.segments[i];
    const dx = s.bm[0] - s.am[0];
    const dy = s.bm[1] - s.am[1];
    const L2 = dx * dx + dy * dy;
    const t = L2 === 0 ? 0
      : Math.max(0, Math.min(1, ((pm[0] - s.am[0]) * dx + (pm[1] - s.am[1]) * dy) / L2));
    const cx = s.am[0] + t * dx;
    const cy = s.am[1] + t * dy;
    const d2 = (pm[0] - cx) ** 2 + (pm[1] - cy) ** 2;
    if (d2 <= maxM * maxM) {
      all.push({ d2, segIdx: i, t, point: [s.a[0] + t * (s.b[0] - s.a[0]), s.a[1] + t * (s.b[1] - s.a[1])] });
    }
  }
  all.sort((a, b) => a.d2 - b.d2);
  return all.slice(0, k).map((c) => ({
    point: c.point, distM: Math.sqrt(c.d2), segIdx: c.segIdx, t: c.t,
  }));
}

export interface Route {
  geometry: LonLat[];  // from.point .. street nodes .. to.point
  lengthM: number;
}

/** Shortest path along streets between two snapped points (Dijkstra; the snap
 *  points enter the graph virtually via their segment's endpoints). Returns
 *  null when the two points are unreachable or (nearly) identical. */
export function routeOnStreets(g: StreetGraph, from: Snap, to: Snap): Route | null {
  const segF = g.segments[from.segIdx];
  const segT = g.segments[to.segIdx];
  if (!segF || !segT) return null;

  if (from.segIdx === to.segIdx) {
    const len = Math.abs(from.t - to.t) * segF.lengthM;
    if (len < 0.5) return null;
    return { geometry: [from.point, to.point], lengthM: len };
  }

  // Dijkstra with a lazy binary heap, seeded at both endpoints of the start
  // segment with the partial in-segment distances.
  const dist = new Map<string, number>();
  const prev = new Map<string, string | null>();
  const heap: { k: string; d: number }[] = [];
  const push = (k: string, d: number, p: string | null) => {
    const cur = dist.get(k);
    if (cur !== undefined && cur <= d) return;
    dist.set(k, d);
    prev.set(k, p);
    heap.push({ k, d });
    let i = heap.length - 1;
    while (i > 0) {
      const par = (i - 1) >> 1;
      if (heap[par].d <= heap[i].d) break;
      [heap[par], heap[i]] = [heap[i], heap[par]];
      i = par;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && heap[l].d < heap[m].d) m = l;
        if (r < heap.length && heap[r].d < heap[m].d) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };

  const kTa = keyOf(segT.a);
  const kTb = keyOf(segT.b);
  push(keyOf(segF.a), from.t * segF.lengthM, null);
  push(keyOf(segF.b), (1 - from.t) * segF.lengthM, null);

  const settled = new Set<string>();
  while (heap.length) {
    const { k, d } = pop();
    if (d !== dist.get(k) || settled.has(k)) continue;
    settled.add(k);
    if (settled.has(kTa) && settled.has(kTb)) break;
    for (const e of g.adj.get(k) ?? []) push(e.to, d + e.lengthM, k);
  }

  const candA = dist.has(kTa) ? dist.get(kTa)! + to.t * segT.lengthM : Infinity;
  const candB = dist.has(kTb) ? dist.get(kTb)! + (1 - to.t) * segT.lengthM : Infinity;
  const total = Math.min(candA, candB);
  if (!isFinite(total) || total < 0.5) return null;

  const chain: string[] = [];
  for (let k: string | null = candA <= candB ? kTa : kTb; k; k = prev.get(k) ?? null) chain.push(k);
  chain.reverse();
  // a snap exactly on a graph vertex duplicates that point — drop consecutive
  // duplicates (a zero-length segment turns the polyline-offset math into NaN)
  const raw = [from.point, ...chain.map((k) => g.nodes.get(k)!), to.point];
  const geometry = raw.filter(
    (p, i) => i === 0 || p[0] !== raw[i - 1][0] || p[1] !== raw[i - 1][1]);
  return { geometry, lengthM: total };
}
