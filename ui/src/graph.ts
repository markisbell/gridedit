// The client-side street graph: nodes at every street polyline point, edges
// between consecutive points with metric lengths. This is what drawn cables
// snap to (nearest point on any street segment) and route along (shortest
// path, M3) — the interactive counterpart of gridgen's lv_osm street routing.
import type { LonLat, Street } from "./types";

export interface StreetGraph {
  /** node key -> position */
  nodes: Map<string, LonLat>;
  /** node key -> [{to, lengthM}] */
  adj: Map<string, { to: string; lengthM: number }[]>;
  /** all street segments with metre-projected endpoints, for snap queries */
  segments: { a: LonLat; b: LonLat; am: [number, number]; bm: [number, number] }[];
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
      segments.push({ a, b, am, bm });
      nEdges += 1;
    }
  }
  return { nodes, adj, segments, toM, nEdges };
}

export interface Snap {
  point: LonLat;      // the snapped position on the street
  distM: number;      // how far the query point was from the street
}

/** Nearest point on any street segment, or null when farther than maxM. */
export function snapToStreets(g: StreetGraph, p: LonLat, maxM = 30): Snap | null {
  const pm = g.toM(p);
  let best: { d2: number; point: LonLat } | null = null;
  for (const s of g.segments) {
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
        d2,
        point: [s.a[0] + t * (s.b[0] - s.a[0]), s.a[1] + t * (s.b[1] - s.a[1])],
      };
    }
  }
  if (!best) return null;
  const d = Math.sqrt(best.d2);
  return d <= maxM ? { point: best.point, distM: d } : null;
}
