// Serialize the editor grid to a gridformat LV grid document
// (../gridgen/docs/FORMAT.md §1) — the file netzsim's convert_osm_lv consumes.
// The chosen transformer rides along as the extension field `trafo`.
import { MAIN_CABLES, SERVICE_CABLES, DEFAULT_PEAK_KW, type GridState } from "./model";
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

export function toGridformat(g: GridState, name: string): GridformatDoc {
  const station = g.stationId ? g.nodes[g.stationId] : null;
  if (!station) throw new Error("no station");
  // bus order: station first (slack_bus = 0), then backbone/cabinets, then houses
  const ids = Object.keys(g.nodes);
  const order = [
    station.id,
    ...ids.filter((id) => id !== station.id && g.nodes[id].kind !== "house"),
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

  const lines = g.lines.map((l) => {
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

  return {
    name, station: station.pos, slack_bus: 0, buses, lines, loads,
    trafo: { sn_kva: g.trafo.sKva, hv_kv: g.trafo.hvKv },
  };
}

/** Browser download of the document as a JSON file. */
export function downloadGrid(doc: GridformatDoc, filename: string): void {
  const blob = new Blob([JSON.stringify(doc, null, 1)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".json") ? filename : `${filename}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
