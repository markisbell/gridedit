// Serialize the editor grid to gridformat LV grid documents
// (../gridgen/docs/FORMAT.md §1) — the files netzsim's convert_osm_lv consumes.
// gridformat has exactly ONE slack per file, so a drawing with several
// substations exports as one document per station component (the grids are
// electrically separate by rule). The chosen transformer rides along as the
// extension field `trafo`.
import {
  DEFAULT_PEAK_KW, DEFAULT_TRAFO, MAIN_CABLES, SERVICE_CABLES, stationsOf,
  type GridState,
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
}

export function toGridformatDocs(g: GridState, baseName: string): ExportSplit {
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
  };
}

/** Browser download of a document as a JSON file. */
export function downloadGrid(doc: GridformatDoc, filename: string): void {
  const blob = new Blob([JSON.stringify(doc, null, 1)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".json") ? filename : `${filename}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
