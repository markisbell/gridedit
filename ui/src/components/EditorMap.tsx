import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "leaflet-polylineoffset";
import type { OsmArea, LonLat, Building } from "../types";
import { snapToStreets, routeOnStreets, type StreetGraph, type Snap } from "../graph";
import {
  MV_LINES, layerOf, lineOffsets, mvEndpoint, nearestNode, snapToGridLines,
  widthFor, type GridState, type Layer, type Selection, type Tool,
} from "../model";

// Keyless OpenStreetMap standard tiles. (The CARTO basemap used before answers
// keyless requests with an "API KEY REQUIRED" placeholder tile - seen 2026-11.)
// The muted light look is a CSS filter on the tile layer (`.basemap-light` in
// styles.css), so the drawn grid stays the only saturated color on the map.
// Native tiles end at z19; beyond that Leaflet upscales them.
const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const CABLE_COLOR = "#1d4ed8";
const MV_COLOR = "#9333ea";       // medium-voltage layer: violet
const SELECT_COLOR = "#f2ae00";   // netzsim station amber
const CABINET_COLOR = "#15803d";  // netzsim cabinet green
const POWER_COLOR = "#0d9488";    // OSM power reference overlay: teal
const DIM = 0.25;                 // opacity of the inactive voltage layer

const MV_TOOLS = new Set<Tool>(["hvstation", "mvline", "consumer", "gen"]);
const isOverhead = (cable: string) =>
  MV_LINES.find((c) => c.type === cable)?.kind === "overhead";

const ll = (p: LonLat) => [p[1], p[0]] as [number, number];

/** The editing canvas: a Leaflet map with (1) drag-a-rectangle area selection,
 *  (2) the loaded area as faint streets + clickable building footprints, and
 *  (3) the drawn grid — station, junctions, cabinets, street-routed cables and
 *  house service drops — with a snap cursor per tool and a dashed route
 *  preview while a line chain is being drawn. */
export default function EditorMap({ selecting, tool, area, graph, grid, selection, drawFromId, drawCable, layer, showPower, powerTip, flyTo, onBbox, onSnapInfo, onMapEdit, onBuilding, onSelect, onBoxSelect }: {
  selecting: boolean;
  tool: Tool;
  area: OsmArea | null;
  graph: StreetGraph | null;
  grid: GridState;
  selection: Selection | null;
  drawFromId: string | null;
  drawCable: string;
  layer: Layer;
  showPower: boolean;
  powerTip: (kind: string, name?: string, voltage?: string) => string;
  flyTo: { lat: number; lon: number; seq: number } | null;
  onBbox: (s: number, w: number, n: number, e: number) => void;
  onSnapInfo: (p: LonLat | null) => void;
  onMapEdit: (p: LonLat, snap: Snap | null, free: boolean) => void;
  onBuilding: (b: Building) => void;
  onSelect: (s: Selection | null) => void;
  onBoxSelect: (b: { s: number; w: number; n: number; e: number }) => void;
}) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const areaLayerRef = useRef<L.LayerGroup | null>(null);
  const gridLayerRef = useRef<L.LayerGroup | null>(null);
  const snapRef = useRef<L.CircleMarker | null>(null);
  const previewRef = useRef<L.Polyline | null>(null);
  const selectingRef = useRef(selecting);
  selectingRef.current = selecting;
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const gridRef = useRef(grid);
  gridRef.current = grid;
  const drawFromRef = useRef(drawFromId);
  drawFromRef.current = drawFromId;
  const drawCableRef = useRef(drawCable);
  drawCableRef.current = drawCable;
  const layerRef = useRef(layer);
  layerRef.current = layer;
  const powerTipRef = useRef(powerTip);
  powerTipRef.current = powerTip;
  const onBboxRef = useRef(onBbox);
  onBboxRef.current = onBbox;
  const onSnapRef = useRef(onSnapInfo);
  onSnapRef.current = onSnapInfo;
  const onMapEditRef = useRef(onMapEdit);
  onMapEditRef.current = onMapEdit;
  const onBuildingRef = useRef(onBuilding);
  onBuildingRef.current = onBuilding;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onBoxSelectRef = useRef(onBoxSelect);
  onBoxSelectRef.current = onBoxSelect;

  // map + interaction wiring (once)
  useEffect(() => {
    if (!elRef.current) return;
    // boxZoom off: Shift+drag is the multi-select rectangle in pan mode
    const map = L.map(elRef.current, { zoomSnap: 0.25, boxZoom: false })
      .setView([54.66, 9.93], 15);          // Kappeln area — a known demo village
    mapRef.current = map;
    L.tileLayer(TILE_URL, { maxZoom: 20, maxNativeZoom: 19, className: "basemap-light" }).addTo(map);
    L.control.attribution({ prefix: false, position: "bottomleft" }).addAttribution(
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    ).addTo(map);
    areaLayerRef.current = L.layerGroup().addTo(map);
    gridLayerRef.current = L.layerGroup().addTo(map);   // after areaLayer -> cables on top

    const clearPreview = () => {
      previewRef.current?.remove();
      previewRef.current = null;
    };
    const showSnapMarker = (p: LonLat | null, free = false) => {
      if (p) {
        if (!snapRef.current) {
          snapRef.current = L.circleMarker(ll(p), {
            radius: 5, weight: 2, fillOpacity: 0.9, interactive: false,
          }).addTo(map);
        }
        snapRef.current.setLatLng(ll(p));
        // amber = free placement (Ctrl held), blue = snapped to a street
        snapRef.current.setStyle(free
          ? { color: "#b45309", fillColor: "#fbbf24" }
          : { color: "#2563eb", fillColor: "#7fd1ff" });
      } else {
        snapRef.current?.remove();
        snapRef.current = null;
      }
      onSnapRef.current(p);
    };

    // rectangle drag: area selection (area tool) or element multi-select
    // (pan mode + Shift held)
    let start: L.LatLng | null = null;
    let rect: L.Rectangle | null = null;
    let boxStart: L.LatLng | null = null;
    let boxRect: L.Rectangle | null = null;
    let suppressClick = false;
    map.on("mousedown", (e: L.LeafletMouseEvent) => {
      if (selectingRef.current) {
        start = e.latlng;
        map.dragging.disable();
        rect = L.rectangle(L.latLngBounds(start, start),
          { color: "#2563eb", weight: 1.5, fillOpacity: 0.08 }).addTo(map);
        return;
      }
      if (toolRef.current === "pan" && e.originalEvent.shiftKey) {
        boxStart = e.latlng;
        map.dragging.disable();
        boxRect = L.rectangle(L.latLngBounds(boxStart, boxStart),
          { color: SELECT_COLOR, weight: 1.5, dashArray: "4 4", fillOpacity: 0.06 }).addTo(map);
      }
    });
    const showPreview = (geometry: LonLat[]) => {
      if (!previewRef.current) {
        previewRef.current = L.polyline([], {
          color: "#2563eb", weight: 3, dashArray: "6 6", opacity: 0.65, interactive: false,
        }).addTo(map);
      }
      previewRef.current.setStyle({ weight: widthFor(drawCableRef.current), color: "#2563eb" });
      previewRef.current.setLatLngs(geometry.map(ll));
    };

    // cursor feedback: snap marker + route preview. Holding Ctrl means FREE
    // placement — the marker turns amber at the raw mouse position and the
    // line preview becomes a straight segment instead of the street route.
    let lastMouse: L.LatLng | null = null;
    const updateCursor = (latlng: L.LatLng, ctrl: boolean) => {
      const g = graphRef.current;
      const tl = toolRef.current;
      const p: LonLat = [latlng.lng, latlng.lat];
      if (!g || start
          || (tl !== "station" && tl !== "line" && tl !== "cabinet" && !MV_TOOLS.has(tl))) {
        if (snapRef.current) showSnapMarker(null);
        clearPreview();
        return;
      }
      if (MV_TOOLS.has(tl)) {
        // MV elements place freely; the marker sticks to connectable nodes
        // and MV lines while laying an MS-Leitung
        const gr = gridRef.current;
        let cursor: LonLat = p;
        if (tl === "mvline") {
          const near = nearestNode(gr, p, g.toM, 15, mvEndpoint);
          const df2 = drawFromRef.current;
          const taps = df2 ? gr.lines.filter((l) => l.from !== df2 && l.to !== df2) : gr.lines;
          const tap = near && near.id !== df2
            ? near.pos
            : snapToGridLines(taps, p, g.toM, 15, "mv")?.point;
          if (tap) cursor = tap;
        }
        showSnapMarker(cursor, true);
        const df2 = drawFromRef.current;
        const fromNode = df2 ? gridRef.current.nodes[df2] : null;
        if (tl === "mvline" && fromNode) {
          if (!previewRef.current) {
            previewRef.current = L.polyline([], {
              color: MV_COLOR, weight: 3, dashArray: "6 6", opacity: 0.65, interactive: false,
            }).addTo(map);
          }
          previewRef.current.setStyle({ color: MV_COLOR });
          previewRef.current.setLatLngs([fromNode.pos, cursor].map(ll));
        } else {
          clearPreview();
        }
        return;
      }
      if (tl === "cabinet") {
        // snap onto drawn lines, or an existing junction that would convert
        const gr = gridRef.current;
        const near = nearestNode(gr, p, g.toM, 15);
        const target = near && near.kind === "junction"
          ? near.pos
          : snapToGridLines(gr.lines, p, g.toM, 20)?.point ?? null;
        showSnapMarker(target);
        clearPreview();
        return;
      }
      // station / line: streets snap, or the raw position while Ctrl is held
      const df = drawFromRef.current;
      const snap = ctrl ? null : snapToStreets(g, p, 30);
      let cursor = ctrl ? p : snap?.point ?? null;
      if (tl === "line" && !ctrl) {
        // an existing node or cable under the cursor wins (clicking taps in),
        // so the marker sticks to it — when a chain is active, its own last
        // segment is not a tap target
        const gr = gridRef.current;
        const near = nearestNode(gr, p, g.toM, 15);
        const tapLines = df ? gr.lines.filter((l) => l.from !== df && l.to !== df) : gr.lines;
        const tap = near && near.id !== df
          ? near.pos
          : snapToGridLines(tapLines, p, g.toM, df ? 15 : 20)?.point;
        if (tap) cursor = tap;
      }
      showSnapMarker(cursor, ctrl);
      const fromNode = df ? gridRef.current.nodes[df] : null;
      if (tl === "line" && fromNode && cursor) {
        if (ctrl) {
          showPreview([fromNode.pos, p]);
          return;
        }
        const fs = snapToStreets(g, fromNode.pos, 30);
        const route = fs && snap ? routeOnStreets(g, fs, snap) : null;
        if (route) {
          showPreview(route.geometry);
          return;
        }
        if (snap) {          // chain node sits off-street (Ctrl-placed) -> straight
          showPreview([fromNode.pos, snap.point]);
          return;
        }
      }
      clearPreview();
    };
    map.on("mousemove", (e: L.LeafletMouseEvent) => {
      if (start && rect) rect.setBounds(L.latLngBounds(start, e.latlng));
      if (boxStart && boxRect) boxRect.setBounds(L.latLngBounds(boxStart, e.latlng));
      lastMouse = e.latlng;
      updateCursor(e.latlng, e.originalEvent.ctrlKey);
    });
    // pressing/releasing Ctrl without moving the mouse re-renders the cursor
    const onCtrl = (e: KeyboardEvent) => {
      if (e.key === "Control" && lastMouse) updateCursor(lastMouse, e.type === "keydown");
    };
    window.addEventListener("keydown", onCtrl);
    window.addEventListener("keyup", onCtrl);
    map.on("mouseup", (e: L.LeafletMouseEvent) => {
      if (start && rect) {
        const b = L.latLngBounds(start, e.latlng);
        start = null;
        rect.remove();
        rect = null;
        map.dragging.enable();
        onBboxRef.current(b.getSouth(), b.getWest(), b.getNorth(), b.getEast());
        return;
      }
      if (boxStart && boxRect) {
        const b = L.latLngBounds(boxStart, e.latlng);
        boxStart = null;
        boxRect.remove();
        boxRect = null;
        map.dragging.enable();
        suppressClick = true;   // the click after the drag must not clear it
        onBoxSelectRef.current({ s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() });
      }
    });

    // editing clicks (station placement, line chaining, cabinet placement);
    // Ctrl+click = free placement for station/line. In pan mode a click on
    // empty map drops the selection (element clicks stop their propagation).
    map.on("click", (e: L.LeafletMouseEvent) => {
      if (selectingRef.current) return;
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      const tl = toolRef.current;
      if (tl === "pan") {
        onSelectRef.current(null);
        return;
      }
      const p: LonLat = [e.latlng.lng, e.latlng.lat];
      if (MV_TOOLS.has(tl)) {
        onMapEditRef.current(p, null, true);   // MV: always free placement
        return;
      }
      if (tl !== "station" && tl !== "line" && tl !== "cabinet") return;
      const g = graphRef.current;
      if (!g) return;
      onMapEditRef.current(p, snapToStreets(g, p, 30), !!e.originalEvent.ctrlKey);
    });

    return () => {
      window.removeEventListener("keydown", onCtrl);
      window.removeEventListener("keyup", onCtrl);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // editing tools: crosshair cursor
  useEffect(() => {
    const el = mapRef.current?.getContainer();
    if (el) el.style.cursor = selecting || tool !== "pan" ? "crosshair" : "";
  }, [selecting, tool]);

  // Ortssuche: zum gewählten Treffer fliegen (Zoom 15 — Auswahl-Maßstab)
  useEffect(() => {
    if (flyTo && mapRef.current) {
      mapRef.current.flyTo([flyTo.lat, flyTo.lon], 15, { duration: 1.2 });
    }
  }, [flyTo]);

  // render the loaded area: streets faint, buildings as clickable footprints
  useEffect(() => {
    const layer = areaLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();
    snapRef.current?.remove();
    snapRef.current = null;
    previewRef.current?.remove();
    previewRef.current = null;
    if (!area) return;
    for (const b of area.buildings) {
      const pg = L.polygon(b.outline.map(ll), {
        color: "#8a93a3", weight: 0.6, fillColor: "#b7bfcc", fillOpacity: 0.45,
      }).addTo(layer);
      pg.on("click", (ev) => {
        const tl = toolRef.current;
        if (tl === "house") {
          onBuildingRef.current(b);
        } else if (tl === "line") {
          // a main line must not terminate at a house — houses connect via a
          // cabinet (house tool); swallow the click so no segment is drawn
          L.DomEvent.stopPropagation(ev);
          onBuildingRef.current(b);
        }
      });
    }
    for (const st of area.streets) {
      L.polyline(st.nodes.map(ll), {
        color: "#6b7480", weight: 1.6, opacity: 0.85, interactive: false,
      }).addTo(layer);
    }
    // OSM power infrastructure — read-only reference overlay (teal). Lines
    // and poles are non-interactive; stations get a hover tooltip but let
    // clicks bubble through so drawing over them keeps working.
    if (showPower && area.power) {
      for (const pl of area.power.lines) {
        L.polyline(pl.nodes.map(ll), {
          color: POWER_COLOR, weight: pl.kind === "line" ? 2.4 : 1.8,
          dashArray: pl.kind === "line" ? "10 5" : "5 4",
          opacity: 0.9, interactive: false,
        }).addTo(layer);
      }
      for (const p of area.power.poles) {
        L.circleMarker(ll(p), {
          radius: 1.8, color: POWER_COLOR, weight: 1, fillColor: POWER_COLOR,
          fillOpacity: 0.9, interactive: false,
        }).addTo(layer);
      }
      for (const st of area.power.stations) {
        L.circleMarker(ll(st.pos), {
          radius: 5, color: POWER_COLOR, weight: 2.5, fillColor: "#ffffff",
          fillOpacity: 1, bubblingMouseEvents: true,
        }).bindTooltip(powerTipRef.current(st.kind, st.name), { direction: "top" })
          .addTo(layer);
      }
    }
    const [s, w, n, e] = area.bbox;
    map.fitBounds(L.latLngBounds([s, w], [n, e]).pad(0.05));
  }, [area, showPower]);

  // render the drawn grid: cables, service drops, junctions, cabinets, station
  useEffect(() => {
    const layer = gridLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    const ordered = [                                   // service drops under the mains
      ...grid.lines.filter((l) => l.role === "service"),
      ...grid.lines.filter((l) => l.role === "main"),
    ];
    // parallel MAIN cables sharing a street run side by side; service drops
    // are never offset — the plugin shifts the WHOLE polyline including its
    // endpoints, which visually disconnects a drop from cabinet and house
    const offsets = lineOffsets(grid.lines.filter((l) => l.role === "main"));
    const multiLines = selection?.kind === "multi" ? new Set(selection.lineIds) : null;
    const multiNodes = selection?.kind === "multi" ? new Set(selection.nodeIds) : null;
    const active = layerRef.current;
    for (const line of ordered) {
      const lLayer = layerOf(line);
      const onActive = lLayer === active;
      const sel = (selection?.kind === "line" && selection.id === line.id)
        || !!multiLines?.has(line.id);
      const offset = line.role === "main" ? offsets.get(line.id) ?? 0 : 0;
      const baseColor = lLayer === "mv" ? MV_COLOR : CABLE_COLOR;
      L.polyline(line.geometry.map(ll), {
        color: sel ? SELECT_COLOR : baseColor,
        weight: widthFor(line.cable, line.role) + (sel ? 1.5 : 0),
        opacity: !onActive ? DIM : line.role === "service" ? 0.8 : 0.95,
        dashArray: lLayer === "mv" && isOverhead(line.cable) ? "10 6" : undefined,
        offset,
        interactive: false,
      }).addTo(layer);
      // an invisible fat twin carries the clicks — thin cables are hard to hit
      // (only the active layer is clickable)
      if (onActive) {
        const hit = L.polyline(line.geometry.map(ll), {
          color: "#000", opacity: 0, weight: 14, offset,
        }).addTo(layer);
        hit.on("click", (ev) => {
          if (toolRef.current !== "pan") return; // in draw mode the map click handles it
          L.DomEvent.stopPropagation(ev);
          onSelectRef.current({ kind: "line", id: line.id });
        });
      }
    }
    for (const nd of Object.values(grid.nodes)) {
      if (nd.kind === "station") continue;
      const activeChain = nd.id === drawFromId;
      const inMulti = !!multiNodes?.has(nd.id);
      const ndLayer = layerOf(nd);
      const onActive = ndLayer === active;
      if (nd.kind === "hvstation" || nd.kind === "consumer" || nd.kind === "gen") {
        // MV elements: divIcon markers (square UW, labeled consumer/gen chips)
        const sel = (selection?.kind === "node" && selection.id === nd.id) || inMulti;
        const label = nd.kind === "hvstation" ? "UW"
          : nd.kind === "consumer" ? (nd.consumer?.ctype === "mall" ? "EKZ" : "HPC")
          : nd.gen?.gtype === "wind" ? "W" : nd.gen?.gtype === "biogas" ? "B" : "PV";
        const cls = `mv-marker ${nd.kind}${sel || activeChain ? " sel" : ""}${!onActive ? " dim" : ""}`;
        const mk = L.marker(ll(nd.pos), {
          icon: L.divIcon({ className: "", html: `<div class="${cls}">${label}</div>`, iconSize: [1, 1], iconAnchor: [0, 0] }),
        }).addTo(layer);
        mk.on("click", (ev) => {
          L.DomEvent.stopPropagation(ev);
          const tl = toolRef.current;
          if (tl === "pan" && onActive) {
            onSelectRef.current({ kind: "node", id: nd.id });
          } else if (tl === "mvline") {
            onMapEditRef.current(nd.pos, null, true);
          }
        });
      } else if (nd.kind === "cabinet") {
        const sel = (selection?.kind === "cabinet" && selection.id === nd.id) || inMulti;
        const cm = L.circleMarker(ll(nd.pos), {
          radius: sel || activeChain ? 8 : 6,
          color: sel || activeChain ? SELECT_COLOR : CABINET_COLOR,
          weight: 2.5, fillColor: "#86efac", fillOpacity: onActive ? 1 : DIM,
          opacity: onActive ? 1 : DIM,
          interactive: onActive,
        }).addTo(layer);
        cm.on("click", (ev) => {
          const tl = toolRef.current;
          if (tl === "pan") {
            L.DomEvent.stopPropagation(ev);
            onSelectRef.current({ kind: "cabinet", id: nd.id });
          }
          // in line/house mode the bubbled map click / building click handles it
        });
      } else {
        L.circleMarker(ll(nd.pos), {
          radius: nd.kind === "house" ? (inMulti ? 4 : 3) : activeChain || inMulti ? 6 : 4,
          color: activeChain || inMulti ? SELECT_COLOR : ndLayer === "mv" ? MV_COLOR : CABLE_COLOR,
          weight: 2, fillColor: "#ffffff",
          fillOpacity: onActive ? 1 : DIM, opacity: onActive ? 1 : DIM,
          interactive: false,
        }).addTo(layer);
      }
    }
    for (const st of Object.values(grid.nodes)) {
      if (st.kind !== "station") continue;
      const cls = "station-marker"
        + ((selection?.kind === "station" && selection.id === st.id)
           || multiNodes?.has(st.id) ? " sel" : "")
        + (st.id === drawFromId ? " active" : "");
      const mk = L.marker(ll(st.pos), {
        icon: L.divIcon({ className: "", html: `<div class="${cls}"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] }),
      }).addTo(layer);
      mk.on("click", (ev) => {
        // the marker handles the click COMPLETELY — without stopping the DOM
        // bubble the map's click handler would process it a second time
        L.DomEvent.stopPropagation(ev);
        const tl = toolRef.current;
        if (tl === "pan") {
          onSelectRef.current({ kind: "station", id: st.id });
        } else if (tl === "line") {
          const g = graphRef.current;   // start/close a chain at this station
          if (g) onMapEditRef.current(st.pos, snapToStreets(g, st.pos, 30), false);
        } else if (tl === "mvline") {
          // the station's MV/LV transformer is the MV load — connectable
          onMapEditRef.current(st.pos, null, true);
        }
      });
    }
  }, [grid, selection, drawFromId, layer]);

  return <div ref={elRef} className="editor-map" />;
}
