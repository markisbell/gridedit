// The editor's grid model — what M5 serializes to gridformat (osm_lv_grid.schema).
// Cable values mirror ../gridgen/src/gridgen/cables.py (NAYY-J aluminium, buried).
import type { LonLat } from "./types";

export interface Cable {
  type: string;
  r: number;     // Ω/km
  x: number;     // Ω/km
  imax: number;  // kA, one cable
}

// Main-line catalogue, ordered by ampacity (gridgen MAIN_CATALOG).
export const MAIN_CABLES: Cable[] = [
  { type: "NAYY 4x95", r: 0.32, x: 0.08, imax: 0.225 },
  { type: "NAYY 4x120", r: 0.253, x: 0.078, imax: 0.258 },
  { type: "NAYY 4x150", r: 0.206, x: 0.078, imax: 0.293 },
  { type: "NAYY 3x185/95", r: 0.164, x: 0.077, imax: 0.333 },
  { type: "NAYY 3x240/120", r: 0.125, x: 0.077, imax: 0.39 },
];
export const DEFAULT_CABLE = "NAYY 4x150";

// DIN 42500 distribution transformer sizes (kVA) for the Ortsnetzstation.
export const TRAFO_KVA = [100, 160, 250, 400, 630];
export const HV_KV = [10, 20];

export type Tool = "pan" | "area" | "station" | "line";

export interface GridNode {
  id: string;
  pos: LonLat;             // snapped onto a street
  kind: "station" | "junction";
}

export interface GridLine {
  id: string;
  from: string;            // node ids
  to: string;
  geometry: LonLat[];      // street-routed polyline
  lengthM: number;
  cable: string;           // type in MAIN_CABLES
  parallel: number;
}

export interface GridState {
  nodes: Record<string, GridNode>;
  lines: GridLine[];
  stationId: string | null;
  trafo: { sKva: number; hvKv: number };
}

export type Selection = { kind: "station" } | { kind: "line"; id: string };

const makeEmpty = (): GridState => ({
  nodes: {},
  lines: [],
  stationId: null,
  trafo: { sKva: 400, hvKv: 20 },
});
export const emptyGrid = makeEmpty();

let seq = 0;
export const newId = (prefix: string) => `${prefix}${++seq}`;

export type GridAction =
  | { type: "reset" }
  | { type: "placeStation"; pos: LonLat }
  | { type: "setTrafo"; sKva?: number; hvKv?: number }
  | { type: "addLine"; from: string; toId: string; toPos?: LonLat; geometry: LonLat[]; lengthM: number }
  | { type: "setCable"; id: string; cable?: string; parallel?: number }
  | { type: "deleteLine"; id: string }
  | { type: "deleteStation" };

export function gridReducer(g: GridState, a: GridAction): GridState {
  switch (a.type) {
    case "reset":
      return makeEmpty();
    case "placeStation": {
      if (g.stationId && g.lines.length) return g;   // locked once lines exist
      const id = g.stationId ?? newId("s");
      return { ...g, stationId: id, nodes: { ...g.nodes, [id]: { id, pos: a.pos, kind: "station" } } };
    }
    case "setTrafo":
      return { ...g, trafo: { sKva: a.sKva ?? g.trafo.sKva, hvKv: a.hvKv ?? g.trafo.hvKv } };
    case "addLine": {
      if (!g.nodes[a.from]) return g;
      const nodes = a.toPos
        ? { ...g.nodes, [a.toId]: { id: a.toId, pos: a.toPos, kind: "junction" as const } }
        : g.nodes;
      if (!nodes[a.toId]) return g;
      const line: GridLine = {
        id: newId("l"), from: a.from, to: a.toId,
        geometry: a.geometry, lengthM: a.lengthM, cable: DEFAULT_CABLE, parallel: 1,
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
        Object.entries(g.nodes).filter(([id]) => id === g.stationId || used.has(id)));
      return { ...g, lines, nodes };
    }
    case "deleteStation": {
      if (g.lines.length || !g.stationId) return g;
      const nodes = { ...g.nodes };
      delete nodes[g.stationId];
      return { ...g, stationId: null, nodes };
    }
  }
}

/** Nearest grid node within maxM metres of p (for connecting/continuing lines). */
export function nearestNode(
  g: GridState, p: LonLat, toM: (q: LonLat) => [number, number], maxM: number,
): GridNode | null {
  const pm = toM(p);
  let best: GridNode | null = null;
  let bd = Infinity;
  for (const nd of Object.values(g.nodes)) {
    const nm = toM(nd.pos);
    const d = Math.hypot(nm[0] - pm[0], nm[1] - pm[1]);
    if (d < bd) { bd = d; best = nd; }
  }
  return bd <= maxM ? best : null;
}

/** Map line weight by cable cross-section (bigger cable = thicker line). */
export const widthFor = (cable: string): number => {
  const i = MAIN_CABLES.findIndex((c) => c.type === cable);
  return 2 + (i < 0 ? 1 : i) * 0.6;
};
