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

export interface OsmArea {
  bbox: [number, number, number, number]; // s, w, n, e
  streets: Street[];
  buildings: Building[];
}
