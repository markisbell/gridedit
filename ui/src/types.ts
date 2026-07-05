// Shapes returned by the gridedit backend (see src/gridedit/osm.py).

export type LonLat = [number, number];

export interface Street {
  id: number;
  nodes: LonLat[];
}

export interface Building {
  id: number;
  center: LonLat;
  outline: LonLat[];
}

// Existing power infrastructure mapped in OSM — a read-only reference
// overlay (overhead runs, poles, substations / transformer towers).
export interface PowerLine {
  id: number;
  kind: "line" | "minor_line";
  nodes: LonLat[];
  voltage?: string;
}

export interface PowerStation {
  id: number;
  pos: LonLat;
  kind: "substation" | "transformer" | "transformer_tower";
  name?: string;
}

export interface PowerOverlay {
  lines: PowerLine[];
  stations: PowerStation[];
  poles: LonLat[];
}

export interface OsmArea {
  bbox: [number, number, number, number]; // s, w, n, e
  streets: Street[];
  buildings: Building[];
  power?: PowerOverlay;      // absent in pre-v2 cache entries
}
