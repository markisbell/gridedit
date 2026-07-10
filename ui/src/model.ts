// The editor's grid model — what M5 serializes to gridformat (osm_lv_grid.schema).
import type { LonLat } from "./types";

export interface Cable {
  type: string;
  r: number;     // Ω/km
  x: number;     // Ω/km
  imax: number;  // kA, one cable
}

// LV cable catalogs: the SOURCE OF TRUTH is gridgen (cables.py), served by
// the backend as GET /catalogs. The values below are only the startup seed
// (offline fallback); loadCatalogs() replaces them in place before drawing
// begins, so a gridgen catalog change propagates without touching this file.
export const MAIN_CABLES: Cable[] = [
  { type: "NAYY 4x95", r: 0.32, x: 0.08, imax: 0.225 },
  { type: "NAYY 4x120", r: 0.253, x: 0.078, imax: 0.258 },
  { type: "NAYY 4x150", r: 0.206, x: 0.078, imax: 0.293 },
  { type: "NAYY 3x185/95", r: 0.164, x: 0.077, imax: 0.333 },
  { type: "NAYY 3x240/120", r: 0.125, x: 0.077, imax: 0.39 },
];
export const SERVICE_CABLES: Cable[] = [
  { type: "NAYY 4x25", r: 1.2, x: 0.082, imax: 0.107 },
  { type: "NAYY 4x35", r: 0.868, x: 0.082, imax: 0.129 },
  { type: "NAYY 4x50", r: 0.641, x: 0.082, imax: 0.153 },
  { type: "NAYY 4x70", r: 0.443, x: 0.08, imax: 0.188 },
  { type: "NAYY 4x95", r: 0.32, x: 0.08, imax: 0.225 },
];

/** Refresh both catalogs from the backend (gridgen's cables.py). Mutates the
 *  exported arrays IN PLACE so every consumer — dropdowns, export lookups,
 *  the map style — sees the fetched values without re-importing. Failures
 *  keep the seed: the editor stays usable against an older backend. */
export async function loadCatalogs(): Promise<void> {
  try {
    const r = await fetch("/api/catalogs");
    if (!r.ok) return;
    const c = (await r.json()) as { main?: Cable[]; service?: Cable[] };
    if (c.main?.length) MAIN_CABLES.splice(0, MAIN_CABLES.length, ...c.main);
    if (c.service?.length) SERVICE_CABLES.splice(0, SERVICE_CABLES.length, ...c.service);
  } catch { /* offline / old backend: keep the seed */ }
}
export const DEFAULT_CABLE = "NAYY 4x150";
export const DEFAULT_SERVICE_CABLE = "NAYY 4x25";
export const DEFAULT_PEAK_KW = 4;     // diversified household peak per connection

// DIN 42500 distribution transformer sizes (kVA) for the Ortsnetzstation.
export const TRAFO_KVA = [100, 160, 250, 400, 630, 1000];
export const HV_KV = [10, 20];
export const DEFAULT_TRAFO = { sKva: 400, hvKv: 20 };

// ---------------------------------------------------------------------------
// Medium-voltage layer: line catalogue (cables + overhead), HV/MV transformer
// sizes, large consumers and generation units. MV lines are free-flow (no
// street snapping) — real MV runs cross-country.
export interface MvLine extends Cable {
  kind: "cable" | "overhead";
  cNf: number;   // nF/km (overhead lines are near-zero, cables are not)
}

export const MV_LINES: MvLine[] = [
  { type: "NA2XS2Y 1x150 RM/25 12/20 kV", r: 0.206, x: 0.116, imax: 0.319, kind: "cable", cNf: 250 },
  { type: "NA2XS2Y 1x240 RM/25 12/20 kV", r: 0.122, x: 0.112, imax: 0.417, kind: "cable", cNf: 304 },
  { type: "70-AL1/11-ST1A 20.0", r: 0.4132, x: 0.339, imax: 0.29, kind: "overhead", cNf: 9.7 },
  { type: "122-AL1/20-ST1A 20.0", r: 0.2376, x: 0.323, imax: 0.41, kind: "overhead", cNf: 10.3 },
];
export const DEFAULT_MV_LINE = "NA2XS2Y 1x150 RM/25 12/20 kV";

// HV/MV substation (Umspannwerk): standard pandapower units, 110 kV primary.
export const HV_TRAFO_MVA = [25, 40, 63];
export const MV_KV_OPTIONS = [20, 10];
export const DEFAULT_HV_TRAFO = { snMva: 40, mvKv: 20 };

// Large MV consumers + generation units (defaults + sensible ranges, kW)
export const CONSUMER_TYPES = {
  mall: { defaultKw: 300 },
  charge: { defaultKw: 300 },   // HPC park, 150-300 kW per user spec
} as const;
export const GEN_TYPES = {
  wind: { defaultKw: 3000 },
  biogas: { defaultKw: 500 },
  pv: { defaultKw: 2000 },
} as const;
export type ConsumerType = keyof typeof CONSUMER_TYPES;
export type GenType = keyof typeof GEN_TYPES;

export type Layer = "lv" | "mv";
export const layerOf = (x: { layer?: Layer }): Layer => x.layer ?? "lv";

export type Tool =
  | "pan" | "area"
  | "station" | "line" | "cabinet" | "house"          // LV layer
  | "hvstation" | "mvline" | "consumer" | "gen";      // MV layer

export interface GridNode {
  id: string;
  pos: LonLat;             // snapped onto a street (houses: the building center)
  kind: "station" | "junction" | "cabinet" | "house"
      | "hvstation" | "consumer" | "gen";
  layer?: Layer;           // omitted = "lv" (backwards compatible)
  buildingId?: number;     // houses: which OSM building this connects
  peakKw?: number;         // houses: diversified peak load
  trafo?: { sKva: number; hvKv: number };   // LV stations: the chosen unit
  hvTrafo?: { snMva: number; mvKv: number };            // Umspannwerk
  consumer?: { ctype: ConsumerType; kw: number };       // large MV consumer
  gen?: { gtype: GenType; kw: number };                 // MV generation unit
}

export interface GridLine {
  id: string;
  from: string;            // node ids
  to: string;              // service lines: `to` is always the house node
  geometry: LonLat[];      // street-routed polyline (MV: free-flow segments)
  lengthM: number;
  cable: string;           // type in MAIN/SERVICE (LV) or MV_LINES (MV)
  parallel: number;
  role: "main" | "service";
  layer?: Layer;           // omitted = "lv"
}

export interface GridState {
  nodes: Record<string, GridNode>;
  lines: GridLine[];
}

export type Selection =
  | { kind: "station"; id: string }
  | { kind: "line"; id: string }
  | { kind: "cabinet"; id: string }
  | { kind: "node"; id: string }                               // hvstation/consumer/gen
  | { kind: "multi"; nodeIds: string[]; lineIds: string[] };   // rectangle select

const makeEmpty = (): GridState => ({ nodes: {}, lines: [] });
export const emptyGrid = makeEmpty();

export const stationsOf = (g: GridState): GridNode[] =>
  Object.values(g.nodes).filter((n) => n.kind === "station");

/** The source whose grid `nodeId` belongs to on the given layer (BFS over
 *  that layer's lines only), or null for a floating component. LV components
 *  trace to a station (LV transformer), MV components to the Umspannwerk.
 *  Two different results = two separate grids that must never be connected.
 *  A station sits on BOTH layers (LV slack, MV load) — layer-scoped traversal
 *  keeps the islands independent. */
export function sourceOf(g: GridState, nodeId: string, layer: Layer): string | null {
  const srcKind = layer === "mv" ? "hvstation" : "station";
  const adj = new Map<string, string[]>();
  for (const l of g.lines) {
    if (layerOf(l) !== layer) continue;
    (adj.get(l.from) ?? adj.set(l.from, []).get(l.from)!).push(l.to);
    (adj.get(l.to) ?? adj.set(l.to, []).get(l.to)!).push(l.from);
  }
  const seen = new Set([nodeId]);
  const stack = [nodeId];
  while (stack.length) {
    const n = stack.pop()!;
    if (g.nodes[n]?.kind === srcKind) return n;
    for (const m of adj.get(n) ?? []) {
      if (!seen.has(m)) {
        seen.add(m);
        stack.push(m);
      }
    }
  }
  return null;
}

export const stationOf = (g: GridState, nodeId: string): string | null =>
  sourceOf(g, nodeId, "lv");

let seq = 0;
export const newId = (prefix: string) => `${prefix}${++seq}`;

/** After restoring ids from a saved draft, move the counter past them so new
 *  ids cannot collide. */
export function bumpSeq(ids: Iterable<string>): void {
  for (const id of ids) {
    const m = /(\d+)$/.exec(id);
    if (m) seq = Math.max(seq, parseInt(m[1], 10));
  }
}

export type GridAction =
  | { type: "reset" }
  | { type: "placeStation"; id: string; pos: LonLat }
  | { type: "setTrafo"; nodeId: string; sKva?: number; hvKv?: number }
  | { type: "addLine"; from: string; toId: string; toPos?: LonLat; geometry: LonLat[]; lengthM: number; cable: string; layer?: Layer }
  | { type: "setCable"; id: string; cable?: string; parallel?: number }
  | { type: "deleteLine"; id: string }
  | { type: "deleteStation"; nodeId: string }
  | { type: "splitLine"; lineId: string; nodeId: string; pos: LonLat; geomA: LonLat[]; geomB: LonLat[]; lenA: number; lenB: number; kind?: "cabinet" | "junction" }
  | { type: "cabinetAtNode"; nodeId: string }
  | { type: "demoteCabinet"; nodeId: string }
  | { type: "connectHouse"; buildingId: number; nodeId: string; center: LonLat; cabinetId: string; geometry: LonLat[]; lengthM: number; cable: string }
  | { type: "setHousePeak"; nodeId: string; peakKw: number }
  | { type: "merge"; nodes: Record<string, GridNode>; lines: GridLine[] }
  | { type: "deleteMany"; nodeIds: string[]; lineIds: string[] }
  | { type: "placeHvStation"; id: string; pos: LonLat }
  | { type: "setHvTrafo"; nodeId: string; snMva?: number; mvKv?: number }
  | { type: "placeConsumer"; id: string; pos: LonLat; ctype: ConsumerType }
  | { type: "setConsumer"; nodeId: string; ctype?: ConsumerType; kw?: number }
  | { type: "placeGen"; id: string; pos: LonLat; gtype: GenType }
  | { type: "setGen"; nodeId: string; gtype?: GenType; kw?: number }
  | { type: "deleteNode"; nodeId: string };   // hvstation/consumer/gen, no lines attached

const servicesAt = (g: GridState, nodeId: string) =>
  g.lines.filter((l) => l.role === "service" && (l.from === nodeId || l.to === nodeId));

export function gridReducer(g: GridState, a: GridAction): GridState {
  switch (a.type) {
    case "reset":
      return makeEmpty();
    case "placeStation": {
      if (g.nodes[a.id]) return g;
      const node: GridNode = { id: a.id, pos: a.pos, kind: "station", trafo: { ...DEFAULT_TRAFO } };
      return { ...g, nodes: { ...g.nodes, [a.id]: node } };
    }
    case "setTrafo": {
      const nd = g.nodes[a.nodeId];
      if (!nd || nd.kind !== "station") return g;
      const cur = nd.trafo ?? DEFAULT_TRAFO;
      const trafo = { sKva: a.sKva ?? cur.sKva, hvKv: a.hvKv ?? cur.hvKv };
      return { ...g, nodes: { ...g.nodes, [a.nodeId]: { ...nd, trafo } } };
    }
    case "addLine": {
      if (!g.nodes[a.from]) return g;
      const layer = a.layer ?? "lv";
      const nodes = a.toPos
        ? { ...g.nodes, [a.toId]: { id: a.toId, pos: a.toPos, kind: "junction" as const, layer } }
        : g.nodes;
      if (!nodes[a.toId]) return g;
      const line: GridLine = {
        id: newId("l"), from: a.from, to: a.toId,
        geometry: a.geometry, lengthM: a.lengthM, cable: a.cable, parallel: 1,
        role: "main", layer,
      };
      return { ...g, nodes, lines: [...g.lines, line] };
    }
    case "setCable":
      return {
        ...g,
        lines: g.lines.map((l) =>
          l.id === a.id ? { ...l, cable: a.cable ?? l.cable, parallel: a.parallel ?? l.parallel } : l),
      };
    case "deleteLine": {
      const lines = g.lines.filter((l) => l.id !== a.id);
      const used = new Set(lines.flatMap((l) => [l.from, l.to]));
      const nodes = Object.fromEntries(
        Object.entries(g.nodes).filter(([id, n]) => KEEP_UNUSED.has(n.kind) || used.has(id)));
      return { ...g, lines, nodes };
    }
    case "deleteStation": {
      const nd = g.nodes[a.nodeId];
      if (!nd || nd.kind !== "station") return g;
      if (g.lines.some((l) => l.from === a.nodeId || l.to === a.nodeId)) return g;
      const nodes = { ...g.nodes };
      delete nodes[a.nodeId];
      return { ...g, nodes };
    }
    case "splitLine": {
      const idx = g.lines.findIndex((l) => l.id === a.lineId);
      if (idx < 0 || g.lines[idx].role !== "main" || g.nodes[a.nodeId]) return g;
      const orig = g.lines[idx];
      const partA: GridLine = { ...orig, id: newId("l"), to: a.nodeId, geometry: a.geomA, lengthM: a.lenA };
      const partB: GridLine = { ...orig, id: newId("l"), from: a.nodeId, geometry: a.geomB, lengthM: a.lenB };
      const lines = [...g.lines];
      lines.splice(idx, 1, partA, partB);
      return {
        ...g, lines,
        nodes: {
          ...g.nodes,
          [a.nodeId]: { id: a.nodeId, pos: a.pos, kind: a.kind ?? "cabinet", layer: layerOf(orig) },
        },
      };
    }
    case "cabinetAtNode": {
      const nd = g.nodes[a.nodeId];
      if (!nd || nd.kind !== "junction") return g;
      return { ...g, nodes: { ...g.nodes, [a.nodeId]: { ...nd, kind: "cabinet" } } };
    }
    case "demoteCabinet": {
      const nd = g.nodes[a.nodeId];
      if (!nd || nd.kind !== "cabinet" || servicesAt(g, a.nodeId).length) return g;
      return { ...g, nodes: { ...g.nodes, [a.nodeId]: { ...nd, kind: "junction" } } };
    }
    case "connectHouse": {
      if (!g.nodes[a.cabinetId] || g.nodes[a.nodeId]) return g;
      if (Object.values(g.nodes).some((n) => n.buildingId === a.buildingId)) return g;
      const house: GridNode = {
        id: a.nodeId, pos: a.center, kind: "house",
        buildingId: a.buildingId, peakKw: DEFAULT_PEAK_KW,
      };
      const drop: GridLine = {
        id: newId("l"), from: a.cabinetId, to: a.nodeId,
        geometry: a.geometry, lengthM: a.lengthM,
        cable: a.cable, parallel: 1, role: "service",
      };
      return { ...g, nodes: { ...g.nodes, [a.nodeId]: house }, lines: [...g.lines, drop] };
    }
    case "setHousePeak": {
      const nd = g.nodes[a.nodeId];
      if (!nd || nd.kind !== "house") return g;
      return { ...g, nodes: { ...g.nodes, [a.nodeId]: { ...nd, peakKw: a.peakKw } } };
    }
    case "merge":   // a loaded gridformat document (fresh ids, cannot collide)
      return { ...g, nodes: { ...g.nodes, ...a.nodes }, lines: [...g.lines, ...a.lines] };
    case "deleteMany": {
      // dependency-aware bulk delete: lines hanging off a deleted node go with
      // it (a house cannot outlive its drop, a cabinet takes its drops along);
      // nodes orphaned by the removal are pruned like in deleteLine
      const killN = new Set(a.nodeIds);
      const killL = new Set(a.lineIds);
      for (const l of g.lines) {
        if (killN.has(l.from) || killN.has(l.to)) killL.add(l.id);
      }
      const lines = g.lines.filter((l) => !killL.has(l.id));
      const used = new Set(lines.flatMap((l) => [l.from, l.to]));
      const nodes = Object.fromEntries(Object.entries(g.nodes).filter(
        ([id, n]) => !killN.has(id) && (KEEP_UNUSED.has(n.kind) || used.has(id))));
      return { ...g, nodes, lines };
    }
    case "placeHvStation": {
      if (g.nodes[a.id]) return g;
      const node: GridNode = {
        id: a.id, pos: a.pos, kind: "hvstation", layer: "mv",
        hvTrafo: { ...DEFAULT_HV_TRAFO },
      };
      return { ...g, nodes: { ...g.nodes, [a.id]: node } };
    }
    case "setHvTrafo": {
      const nd = g.nodes[a.nodeId];
      if (!nd || nd.kind !== "hvstation") return g;
      const cur = nd.hvTrafo ?? DEFAULT_HV_TRAFO;
      const hvTrafo = { snMva: a.snMva ?? cur.snMva, mvKv: a.mvKv ?? cur.mvKv };
      return { ...g, nodes: { ...g.nodes, [a.nodeId]: { ...nd, hvTrafo } } };
    }
    case "placeConsumer": {
      if (g.nodes[a.id]) return g;
      const node: GridNode = {
        id: a.id, pos: a.pos, kind: "consumer", layer: "mv",
        consumer: { ctype: a.ctype, kw: CONSUMER_TYPES[a.ctype].defaultKw },
      };
      return { ...g, nodes: { ...g.nodes, [a.id]: node } };
    }
    case "setConsumer": {
      const nd = g.nodes[a.nodeId];
      if (!nd || nd.kind !== "consumer" || !nd.consumer) return g;
      const consumer = {
        ctype: a.ctype ?? nd.consumer.ctype,
        kw: a.kw ?? (a.ctype ? CONSUMER_TYPES[a.ctype].defaultKw : nd.consumer.kw),
      };
      return { ...g, nodes: { ...g.nodes, [a.nodeId]: { ...nd, consumer } } };
    }
    case "placeGen": {
      if (g.nodes[a.id]) return g;
      const node: GridNode = {
        id: a.id, pos: a.pos, kind: "gen", layer: "mv",
        gen: { gtype: a.gtype, kw: GEN_TYPES[a.gtype].defaultKw },
      };
      return { ...g, nodes: { ...g.nodes, [a.id]: node } };
    }
    case "setGen": {
      const nd = g.nodes[a.nodeId];
      if (!nd || nd.kind !== "gen" || !nd.gen) return g;
      const gen = {
        gtype: a.gtype ?? nd.gen.gtype,
        kw: a.kw ?? (a.gtype ? GEN_TYPES[a.gtype].defaultKw : nd.gen.kw),
      };
      return { ...g, nodes: { ...g.nodes, [a.nodeId]: { ...nd, gen } } };
    }
    case "deleteNode": {
      const nd = g.nodes[a.nodeId];
      if (!nd || !["hvstation", "consumer", "gen"].includes(nd.kind)) return g;
      if (g.lines.some((l) => l.from === a.nodeId || l.to === a.nodeId)) return g;
      const nodes = { ...g.nodes };
      delete nodes[a.nodeId];
      return { ...g, nodes };
    }
  }
}

// node kinds that survive without any attached line (deliberately placed)
const KEEP_UNUSED = new Set(["station", "hvstation", "consumer", "gen"]);

/** Nearest grid node within maxM metres of p (for connecting/continuing
 *  lines). `allow` filters candidates; default = everything except houses. */
export function nearestNode(
  g: GridState, p: LonLat, toM: (q: LonLat) => [number, number], maxM: number,
  allow?: (n: GridNode) => boolean,
): GridNode | null {
  const ok = allow ?? ((n: GridNode) => n.kind !== "house");
  const pm = toM(p);
  let best: GridNode | null = null;
  let bd = Infinity;
  for (const nd of Object.values(g.nodes)) {
    if (!ok(nd)) continue;
    const nm = toM(nd.pos);
    const d = Math.hypot(nm[0] - pm[0], nm[1] - pm[1]);
    if (d < bd) { bd = d; best = nd; }
  }
  return bd <= maxM ? best : null;
}

/** Node kinds an MV line may start or end at: the Umspannwerk, MV junctions,
 *  large consumers, generation units — and LV stations (their MV/LV
 *  transformer is exactly the MV load). */
export const mvEndpoint = (n: GridNode): boolean =>
  n.kind === "hvstation" || n.kind === "consumer" || n.kind === "gen"
  || n.kind === "station"
  || (n.kind === "junction" && layerOf(n) === "mv");

/** LV line endpoints: station, LV junction, cabinet. */
export const lvEndpoint = (n: GridNode): boolean =>
  (n.kind === "station" || n.kind === "cabinet"
   || (n.kind === "junction" && layerOf(n) === "lv"));

export interface GridSnap {
  lineId: string;
  point: LonLat;
  distM: number;
  vi: number;     // geometry vertex index the hit segment starts at
}

/** Nearest point on any drawn MAIN line's geometry of the given layer
 *  (cabinet placement, line tap-in). */
export function snapToGridLines(
  lines: GridLine[], p: LonLat, toM: (q: LonLat) => [number, number], maxM: number,
  layer: Layer = "lv",
): GridSnap | null {
  const pm = toM(p);
  let best: GridSnap | null = null;
  let bd2 = Infinity;
  for (const line of lines) {
    if (line.role !== "main" || layerOf(line) !== layer) continue;
    for (let i = 0; i < line.geometry.length - 1; i++) {
      const a = line.geometry[i];
      const b = line.geometry[i + 1];
      const am = toM(a);
      const bm = toM(b);
      const dx = bm[0] - am[0];
      const dy = bm[1] - am[1];
      const L2 = dx * dx + dy * dy;
      const t = L2 === 0 ? 0
        : Math.max(0, Math.min(1, ((pm[0] - am[0]) * dx + (pm[1] - am[1]) * dy) / L2));
      const cx = am[0] + t * dx;
      const cy = am[1] + t * dy;
      const d2 = (pm[0] - cx) ** 2 + (pm[1] - cy) ** 2;
      if (d2 < bd2) {
        bd2 = d2;
        best = {
          lineId: line.id, vi: i, distM: Math.sqrt(d2),
          point: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])],
        };
      }
    }
  }
  return best && best.distM <= maxM ? best : null;
}

/** Metric length of a lon/lat polyline. */
export function polyLen(geom: LonLat[], toM: (q: LonLat) => [number, number]): number {
  let len = 0;
  for (let i = 0; i < geom.length - 1; i++) {
    const a = toM(geom[i]);
    const b = toM(geom[i + 1]);
    len += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return len;
}

/** Perpendicular render offset (px) per line so cables sharing a street run
 *  side by side instead of on top of each other. Lines conflict when they use
 *  the same street segment (identical consecutive geometry vertices — routed
 *  lines share exact graph coordinates); greedy coloring assigns each line the
 *  smallest free slot among its conflicts, slot n -> n·4 px. Magnitudes only
 *  (no alternating sign): the plugin offsets relative to each line's own
 *  digitizing direction, so equal-magnitude opposite signs could coincide. */
export function lineOffsets(lines: GridLine[]): Map<string, number> {
  const keyOfP = (p: LonLat) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`;
  const segUsers = new Map<string, string[]>();
  for (const line of lines) {
    for (let i = 0; i < line.geometry.length - 1; i++) {
      const ka = keyOfP(line.geometry[i]);
      const kb = keyOfP(line.geometry[i + 1]);
      const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const u = segUsers.get(k);
      if (u) {
        if (!u.includes(line.id)) u.push(line.id);
      } else {
        segUsers.set(k, [line.id]);
      }
    }
  }
  const conflicts = new Map<string, Set<string>>();
  for (const users of segUsers.values()) {
    if (users.length < 2) continue;
    for (const a of users) {
      for (const b of users) {
        if (a === b) continue;
        if (!conflicts.has(a)) conflicts.set(a, new Set());
        conflicts.get(a)!.add(b);
      }
    }
  }
  const offset = new Map<string, number>();
  for (const line of lines) {
    const used = new Set<number>();
    for (const other of conflicts.get(line.id) ?? []) {
      const o = offset.get(other);
      if (o !== undefined) used.add(o);
    }
    let slot = 0;
    while (used.has(slot * 4)) slot++;
    offset.set(line.id, slot * 4);
  }
  return offset;
}

/** Map line weight: mains by cable cross-section, service drops thin,
 *  MV lines slightly heavier. */
export const widthFor = (cable: string, role: "main" | "service" = "main"): number => {
  if (role === "service") return 1.5;
  const mv = MV_LINES.findIndex((c) => c.type === cable);
  if (mv >= 0) return 3 + mv * 0.3;
  const i = MAIN_CABLES.findIndex((c) => c.type === cable);
  return 2 + (i < 0 ? 1 : i) * 0.6;
};
