// Serialize the editor grid to gridformat LV grid documents
// (../gridgen/docs/FORMAT.md §1) — the files netzsim's convert_osm_lv consumes.
// gridformat has exactly ONE slack per file, so a drawing with several
// substations exports as one document per station component (the grids are
// electrically separate by rule). The chosen transformer rides along as the
// extension field `trafo`.
import {
  CONSUMER_TYPES, DEFAULT_CABLE, DEFAULT_HV_TRAFO, DEFAULT_MV_LINE,
  DEFAULT_PEAK_KW, DEFAULT_TRAFO, GEN_TYPES,
  MAIN_CABLES, MV_LINES, SERVICE_CABLES,
  layerOf, newId, stationsOf,
  type ConsumerType, type GenType,
  type GridLine, type GridNode, type GridState,
} from "./model";
import type { LonLat } from "./types";

const CABLES = [...MAIN_CABLES, ...SERVICE_CABLES];

export interface GridformatDoc {
  name: string;
  station: LonLat;
  slack_bus: number;
  buses: { name: string; vn_kv: number; geo: LonLat; role: string }[];
  lines: {
    from: number; to: number; length_km: number;
    r_ohm_per_km: number; x_ohm_per_km: number; c_nf_per_km: number;
    max_i_ka: number; parallel: number; type: string; geometry: LonLat[];
  }[];
  loads: { bus: number; peak_mw: number }[];
  trafo: { sn_kva: number; hv_kv: number };
}

export interface ExportSplit {
  docs: GridformatDoc[];
  /** nodes/lines in components without any station — NOT exported */
  orphanNodes: number;
  orphanLines: number;
  /** the drawing contains MV-layer elements (not exportable via gridformat yet) */
  hasMv: boolean;
}

export function toGridformatDocs(gAll: GridState, baseName: string): ExportSplit {
  // gridformat §1 covers LV grids only — the MV layer stays in the editor
  const hasMv = Object.values(gAll.nodes).some((n) => layerOf(n) === "mv")
    || gAll.lines.some((l) => layerOf(l) === "mv");
  const g: GridState = {
    nodes: Object.fromEntries(Object.entries(gAll.nodes)
      .filter(([, n]) => layerOf(n) === "lv")),
    lines: gAll.lines.filter((l) => layerOf(l) === "lv"),
  };
  const stations = stationsOf(g);
  const adj = new Map<string, string[]>();
  for (const l of g.lines) {
    (adj.get(l.from) ?? adj.set(l.from, []).get(l.from)!).push(l.to);
    (adj.get(l.to) ?? adj.set(l.to, []).get(l.to)!).push(l.from);
  }

  const claimed = new Set<string>();
  const docs = stations.map((st, si) => {
    // the station's component (each component has at most one station, by rule)
    const comp = new Set<string>([st.id]);
    const stack = [st.id];
    while (stack.length) {
      const n = stack.pop()!;
      for (const m of adj.get(n) ?? []) {
        if (!comp.has(m)) {
          comp.add(m);
          stack.push(m);
        }
      }
    }
    comp.forEach((id) => claimed.add(id));

    const ids = [...comp];
    const order = [
      st.id,
      ...ids.filter((id) => id !== st.id && g.nodes[id].kind !== "house"),
      ...ids.filter((id) => g.nodes[id].kind === "house"),
    ];
    const idx = new Map(order.map((id, i) => [id, i]));

    let nCab = 0;
    let nJct = 0;
    let nHouse = 0;
    const buses = order.map((id) => {
      const n = g.nodes[id];
      const [busName, role] =
        n.kind === "station" ? ["LV_station", "slack"]
        : n.kind === "cabinet" ? [`KVS_${++nCab}`, "cabinet"]
        : n.kind === "house" ? [`H_${++nHouse}`, "load"]
        : [`K_${++nJct}`, "backbone"];
      return { name: busName, vn_kv: 0.4, geo: n.pos, role };
    });

    const lines = g.lines
      .filter((l) => comp.has(l.from))
      .map((l) => {
        const cab = CABLES.find((c) => c.type === l.cable) ?? CABLES[0];
        return {
          from: idx.get(l.from)!, to: idx.get(l.to)!,
          length_km: +(l.lengthM / 1000).toFixed(6),
          r_ohm_per_km: cab.r, x_ohm_per_km: cab.x, c_nf_per_km: 0.0,
          max_i_ka: cab.imax, parallel: l.parallel, type: l.cable,
          geometry: l.geometry,
        };
      });

    const loads = order
      .filter((id) => g.nodes[id].kind === "house")
      .map((id) => ({
        bus: idx.get(id)!,
        peak_mw: +((g.nodes[id].peakKw ?? DEFAULT_PEAK_KW) / 1000).toFixed(6),
      }));

    const trafo = st.trafo ?? DEFAULT_TRAFO;
    return {
      name: stations.length > 1 ? `${baseName}-${si + 1}` : baseName,
      station: st.pos, slack_bus: 0, buses, lines, loads,
      trafo: { sn_kva: trafo.sKva, hv_kv: trafo.hvKv },
    };
  });

  return {
    docs,
    orphanNodes: Object.keys(g.nodes).filter((id) => !claimed.has(id)).length,
    orphanLines: g.lines.filter((l) => !claimed.has(l.from)).length,
    hasMv,
  };
}

// ---------------------------------------------------------------------------
// MV-layer document (custom shape — gridformat has no MV representation yet).
// One document per Umspannwerk component; MV/LV stations carry the summed
// peak of their drawn LV grid (fallback: 50 % of the trafo rating). The
// `format` marker lets consumers (netzsim's catalog, the editor's Laden)
// tell MV exports apart from gridformat LV files.
export interface MvDoc {
  format: "gridedit-mv";
  name: string;
  mv_kv: number;
  slack: number;
  buses: {
    name: string; kind: string; geo: LonLat;
    sn_mva?: number;           // uw: HV/MV transformer rating
    sn_kva?: number;           // station: its MV/LV transformer rating
    p_kw?: number; gen_kw?: number;
    subtype?: string;          // consumer: mall|charge · gen: wind|biogas|pv
    lv_ref?: string;           // station: filename stem of its drawn LV grid
  }[];
  lines: {
    from: number; to: number; length_km: number;
    r_ohm_per_km: number; x_ohm_per_km: number; c_nf_per_km: number;
    max_i_ka: number; type: string; kind: string; geometry: LonLat[];
  }[];
}

/** Mirror of the backend's ``slugify`` (gridcheck.py): exported files are
 *  named by the slug, and ``lv_ref`` must match the saved filename stem. */
function slugify(name: string): string {
  const s = name.normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase();
  return s || "netz";
}

export function toMvDocs(g: GridState, baseName: string): { docs: MvDoc[]; orphanMv: number } {
  const hvs = Object.values(g.nodes).filter((n) => n.kind === "hvstation");
  // vertical integration (Phase 5): each station's drawn LV grid exports as
  // its own gridformat file — named exactly like toGridformatDocs names it.
  // Stations WITH a drawn LV grid reference that file via ``lv_ref``, so
  // netzsim splices the real street grid instead of the lumped load.
  const lvOnly: GridState = {
    nodes: Object.fromEntries(Object.entries(g.nodes)
      .filter(([, n]) => layerOf(n) === "lv")),
    lines: g.lines.filter((l) => layerOf(l) === "lv"),
  };
  const lvStations = stationsOf(lvOnly);
  const lvRefOf = new Map(lvStations.map((st, si) => [
    st.id,
    slugify(lvStations.length > 1 ? `${baseName}-${si + 1}` : baseName),
  ]));
  const mvAdj = new Map<string, string[]>();
  for (const l of g.lines) {
    if (layerOf(l) !== "mv") continue;
    (mvAdj.get(l.from) ?? mvAdj.set(l.from, []).get(l.from)!).push(l.to);
    (mvAdj.get(l.to) ?? mvAdj.set(l.to, []).get(l.to)!).push(l.from);
  }
  const lvAdj = new Map<string, string[]>();
  for (const l of g.lines) {
    if (layerOf(l) !== "lv") continue;
    (lvAdj.get(l.from) ?? lvAdj.set(l.from, []).get(l.from)!).push(l.to);
    (lvAdj.get(l.to) ?? lvAdj.set(l.to, []).get(l.to)!).push(l.from);
  }
  // a station's MV load = its LV grid's summed house peaks
  const lvLoadKw = (stationId: string): number => {
    const seen = new Set([stationId]);
    const stack = [stationId];
    let kw = 0;
    while (stack.length) {
      const n = stack.pop()!;
      const nd = g.nodes[n];
      if (nd?.kind === "house") kw += nd.peakKw ?? DEFAULT_PEAK_KW;
      for (const m of lvAdj.get(n) ?? []) {
        if (!seen.has(m)) {
          seen.add(m);
          stack.push(m);
        }
      }
    }
    return kw;
  };

  const claimed = new Set<string>();
  const docs = hvs.map((uw, i) => {
    const comp = new Set([uw.id]);
    const stack = [uw.id];
    while (stack.length) {
      const n = stack.pop()!;
      for (const m of mvAdj.get(n) ?? []) {
        if (!comp.has(m)) {
          comp.add(m);
          stack.push(m);
        }
      }
    }
    comp.forEach((id) => claimed.add(id));
    const ids = [uw.id, ...[...comp].filter((id) => id !== uw.id)];
    const idx = new Map(ids.map((id, j) => [id, j]));
    const buses = ids.map((id) => {
      const n = g.nodes[id];
      const base = { name: n.id, geo: n.pos };
      if (n.kind === "hvstation") {
        return { ...base, kind: "uw", sn_mva: (n.hvTrafo ?? DEFAULT_HV_TRAFO).snMva };
      }
      if (n.kind === "station") {
        const kw = lvLoadKw(n.id);
        const trafo = n.trafo ?? DEFAULT_TRAFO;
        // a station with a drawn LV grid references its gridformat export;
        // stations without houses stay lumped (p_kw fallback)
        const ref = kw > 0 ? lvRefOf.get(n.id) : undefined;
        return { ...base, kind: "station", sn_kva: trafo.sKva,
                 p_kw: kw > 0 ? kw : 0.5 * trafo.sKva,
                 ...(ref ? { lv_ref: ref } : {}) };
      }
      if (n.kind === "consumer") {
        return { ...base, kind: "consumer", subtype: n.consumer?.ctype ?? "mall",
                 p_kw: n.consumer?.kw ?? 300 };
      }
      if (n.kind === "gen") {
        return { ...base, kind: "gen", subtype: n.gen?.gtype ?? "pv",
                 gen_kw: n.gen?.kw ?? 1000 };
      }
      return { ...base, kind: "junction" };
    });
    const lines = g.lines
      .filter((l) => layerOf(l) === "mv" && comp.has(l.from) && comp.has(l.to))
      .map((l) => {
        const cab = MV_LINES.find((c) => c.type === l.cable) ?? MV_LINES[0];
        return {
          from: idx.get(l.from)!, to: idx.get(l.to)!,
          length_km: +(l.lengthM / 1000).toFixed(6),
          r_ohm_per_km: cab.r, x_ohm_per_km: cab.x, c_nf_per_km: cab.cNf,
          max_i_ka: cab.imax, type: l.cable, kind: cab.kind, geometry: l.geometry,
        };
      });
    return {
      format: "gridedit-mv" as const,
      name: hvs.length > 1 ? `${baseName}-ms-${i + 1}` : `${baseName}-ms`,
      mv_kv: (uw.hvTrafo ?? DEFAULT_HV_TRAFO).mvKv, slack: 0, buses, lines,
    };
  });

  const orphanMv = Object.values(g.nodes)
    .filter((n) => layerOf(n) === "mv" && !claimed.has(n.id)).length
    + g.lines.filter((l) => layerOf(l) === "mv" && !claimed.has(l.from)).length;
  return { docs, orphanMv };
}

/** Inverse of toGridformatDocs for ONE document: map a gridformat LV grid
 *  back into editor nodes + lines (fresh ids, mergeable into the current
 *  drawing — a multi-station export reassembles from its per-station files).
 *  The OSM building association of houses is not part of gridformat and is
 *  lost; reloaded houses are plain load nodes at their coordinates. */
export function fromGridformat(doc: unknown): { nodes: Record<string, GridNode>; lines: GridLine[] } {
  const d = doc as Partial<GridformatDoc> & { loads?: { bus: number; peak_mw: number }[] };
  if (!d || !Array.isArray(d.buses) || !Array.isArray(d.lines)) {
    throw new Error("not a gridformat grid (buses/lines missing)");
  }
  const peaks = new Map<number, number>(
    (d.loads ?? []).map((l) => [l.bus, l.peak_mw * 1000]));
  const trafo = d.trafo
    ? { sKva: Number(d.trafo.sn_kva) || DEFAULT_TRAFO.sKva, hvKv: Number(d.trafo.hv_kv) || DEFAULT_TRAFO.hvKv }
    : { ...DEFAULT_TRAFO };

  const nodes: Record<string, GridNode> = {};
  const idOf: string[] = d.buses.map((b, i) => {
    if (!Array.isArray(b.geo) || b.geo.length !== 2) {
      throw new Error(`bus ${i} has no geo coordinates`);
    }
    const kind: GridNode["kind"] =
      b.role === "slack" ? "station"
      : b.role === "cabinet" ? "cabinet"
      : b.role === "load" ? "house"
      : "junction";
    const id = newId(kind === "station" ? "s" : kind === "cabinet" ? "c" : kind === "house" ? "h" : "n");
    nodes[id] = {
      id, pos: [b.geo[0], b.geo[1]], kind,
      ...(kind === "station" ? { trafo: { ...trafo } } : {}),
      ...(kind === "house" ? { peakKw: peaks.get(i) ?? DEFAULT_PEAK_KW } : {}),
    };
    return id;
  });

  const lines: GridLine[] = d.lines.map((l, li) => {
    const from = idOf[l.from];
    const to = idOf[l.to];
    if (!from || !to) throw new Error(`line ${li} references an unknown bus`);
    const service = nodes[from].kind === "house" || nodes[to].kind === "house";
    return {
      id: newId("l"), from, to,
      geometry: Array.isArray(l.geometry) && l.geometry.length >= 2
        ? l.geometry.map((p) => [p[0], p[1]] as LonLat)
        : [nodes[from].pos, nodes[to].pos],
      lengthM: (Number(l.length_km) || 0) * 1000,
      cable: l.type || DEFAULT_CABLE,
      parallel: Number(l.parallel) || 1,
      role: service ? "service" : "main",
    };
  });
  return { nodes, lines };
}

/** Inverse of toMvDocs for ONE document: rebuild the MV layer in the editor.
 *  The Umspannwerk keeps its rating/voltage, stations their MV/LV unit;
 *  a station's drawn LV grid is NOT part of the MV doc (it lives in the
 *  per-station gridformat files), so reloaded stations start LV-empty.
 *  ``lv_ref`` is deliberately ignored on reload: it is an export-time
 *  artifact recomputed from the drawing on the next export. */
export function fromMvDoc(doc: unknown): { nodes: Record<string, GridNode>; lines: GridLine[] } {
  const d = doc as Partial<MvDoc>;
  if (!d || d.format !== "gridedit-mv" || !Array.isArray(d.buses) || !Array.isArray(d.lines)) {
    throw new Error("not a gridedit MV grid (format/buses/lines missing)");
  }
  const mvKv = Number(d.mv_kv) || DEFAULT_HV_TRAFO.mvKv;

  const nodes: Record<string, GridNode> = {};
  const idOf: string[] = d.buses.map((b, i) => {
    if (!Array.isArray(b.geo) || b.geo.length !== 2) {
      throw new Error(`bus ${i} has no geo coordinates`);
    }
    const kind: GridNode["kind"] =
      b.kind === "uw" ? "hvstation"
      : b.kind === "station" ? "station"
      : b.kind === "consumer" ? "consumer"
      : b.kind === "gen" ? "gen"
      : "junction";
    const id = newId(
      kind === "hvstation" ? "u" : kind === "consumer" ? "v"
      : kind === "gen" ? "g" : kind === "station" ? "s" : "n");
    const ctype: ConsumerType = b.subtype && b.subtype in CONSUMER_TYPES
      ? b.subtype as ConsumerType : "mall";
    const gtype: GenType = b.subtype && b.subtype in GEN_TYPES
      ? b.subtype as GenType : "pv";
    nodes[id] = {
      id, pos: [b.geo[0], b.geo[1]], kind,
      // stations live on the LV layer (they are dual: LV slack / MV load)
      ...(kind === "station" ? {} : { layer: "mv" as const }),
      ...(kind === "hvstation"
        ? { hvTrafo: { snMva: Number(b.sn_mva) || DEFAULT_HV_TRAFO.snMva, mvKv } } : {}),
      ...(kind === "station"
        ? { trafo: { sKva: Number(b.sn_kva) || DEFAULT_TRAFO.sKva, hvKv: mvKv } } : {}),
      ...(kind === "consumer"
        ? { consumer: { ctype, kw: Number(b.p_kw) || CONSUMER_TYPES[ctype].defaultKw } } : {}),
      ...(kind === "gen"
        ? { gen: { gtype, kw: Number(b.gen_kw) || GEN_TYPES[gtype].defaultKw } } : {}),
    };
    return id;
  });

  const lines: GridLine[] = d.lines.map((l, li) => {
    const from = idOf[l.from];
    const to = idOf[l.to];
    if (!from || !to) throw new Error(`line ${li} references an unknown bus`);
    return {
      id: newId("l"), from, to,
      geometry: Array.isArray(l.geometry) && l.geometry.length >= 2
        ? l.geometry.map((p) => [p[0], p[1]] as LonLat)
        : [nodes[from].pos, nodes[to].pos],
      lengthM: (Number(l.length_km) || 0) * 1000,
      cable: l.type || DEFAULT_MV_LINE,
      parallel: 1, role: "main", layer: "mv",
    };
  });
  return { nodes, lines };
}

/** Browser download of a document as a JSON file. */
export function downloadGrid(doc: GridformatDoc | MvDoc, filename: string): void {
  const blob = new Blob([JSON.stringify(doc, null, 1)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".json") ? filename : `${filename}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
