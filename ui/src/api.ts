import type { OsmArea } from "./types";
import type { GridformatDoc, MvDoc } from "./export";

const API = "/api";

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`${API}${path}`);
  if (!r.ok) throw new Error(`GET ${path} -> ${r.status} ${await r.text()}`);
  return r.json();
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`POST ${path} -> ${r.status} ${await r.text()}`);
  return r.json();
}

export interface CheckResult {
  echeck: { ok: boolean; checks: { name: string; ok: boolean; detail: string }[] };
  powerflow: {
    available: boolean;
    converged?: boolean;
    error?: string;
    vm_min_pu?: number;
    vm_max_pu?: number;
    max_line_loading?: number | null;
    total_peak_mw?: number;
    total_gen_mw?: number;
    trafo_utilization?: number | null;
  };
}

export interface ExportResult {
  saved: string;
  id: string;
  filename: string;
}

export interface GeocodeHit {
  name: string;
  lat: number;
  lon: number;
  kind: string;
}

export interface ExportListItem {
  filename: string;
  name: string;
  buses: number;
  houses: number;
  mv?: boolean;               // an MV-layer export (format "gridedit-mv")
}

export const api = {
  /** Streets + buildings for the bbox (south, west, north, east). */
  osmArea: (s: number, w: number, n: number, e: number) =>
    get<OsmArea>(`/osm?s=${s.toFixed(5)}&w=${w.toFixed(5)}&n=${n.toFixed(5)}&e=${e.toFixed(5)}`),
  /** Place-name search (Nominatim proxy) for the map search box. */
  geocode: (q: string) => get<{ hits: GeocodeHit[] }>(`/geocode?q=${encodeURIComponent(q)}`),
  /** gridformat E-Check + peak-load power flow. */
  check: (doc: GridformatDoc) => post<CheckResult>("/check", doc),
  /** MV-layer structural check + peak power flow (110-kV feed + HV/MV trafo). */
  checkMv: (doc: MvDoc) => post<CheckResult>("/check-mv", doc),
  /** Save the grid into netzsim's user-grids folder. */
  exportGrid: (doc: GridformatDoc) => post<ExportResult>("/export", doc),
  /** Save an MV-layer document into the same folder. */
  exportMvGrid: (doc: MvDoc) => post<ExportResult>("/export-mv", doc),
  /** Saved exports, reopenable in the editor. */
  exportsList: () => get<{ exports: ExportListItem[] }>("/exports"),
  exportsGet: (filename: string) => get<unknown>(`/exports/${encodeURIComponent(filename)}`),
};
