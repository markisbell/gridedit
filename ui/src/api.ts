import type { OsmArea } from "./types";

const API = "/api";

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`${API}${path}`);
  if (!r.ok) throw new Error(`GET ${path} -> ${r.status} ${await r.text()}`);
  return r.json();
}

export const api = {
  /** Streets + buildings for the bbox (south, west, north, east). */
  osmArea: (s: number, w: number, n: number, e: number) =>
    get<OsmArea>(`/osm?s=${s.toFixed(5)}&w=${w.toFixed(5)}&n=${n.toFixed(5)}&e=${e.toFixed(5)}`),
};
