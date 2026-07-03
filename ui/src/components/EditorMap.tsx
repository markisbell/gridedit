import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { OsmArea, LonLat } from "../types";
import { snapToStreets, routeOnStreets, type StreetGraph, type Snap } from "../graph";
import { widthFor, type GridState, type Selection, type Tool } from "../model";

const TILE_URL = "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png";
const CABLE_COLOR = "#1d4ed8";
const SELECT_COLOR = "#f2ae00";   // netzsim station amber

const ll = (p: LonLat) => [p[1], p[0]] as [number, number];

/** The editing canvas: a Leaflet map with (1) drag-a-rectangle area selection,
 *  (2) the loaded area as faint streets + building footprints, and (3) the
 *  drawn grid — station, junctions, street-routed cables — with a live snap
 *  cursor and a dashed route preview while a line chain is being drawn. */
export default function EditorMap({ selecting, tool, area, graph, grid, selection, drawFromId, onBbox, onSnapInfo, onStreetClick, onSelect }: {
  selecting: boolean;
  tool: Tool;
  area: OsmArea | null;
  graph: StreetGraph | null;
  grid: GridState;
  selection: Selection | null;
  drawFromId: string | null;
  onBbox: (s: number, w: number, n: number, e: number) => void;
  onSnapInfo: (p: LonLat | null) => void;
  onStreetClick: (s: Snap | null) => void;
  onSelect: (s: Selection | null) => void;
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
  const onBboxRef = useRef(onBbox);
  onBboxRef.current = onBbox;
  const onSnapRef = useRef(onSnapInfo);
  onSnapRef.current = onSnapInfo;
  const onStreetClickRef = useRef(onStreetClick);
  onStreetClickRef.current = onStreetClick;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // map + interaction wiring (once)
  useEffect(() => {
    if (!elRef.current) return;
    const map = L.map(elRef.current, { zoomSnap: 0.25 })
      .setView([54.66, 9.93], 15);          // Kappeln area — a known demo village
    mapRef.current = map;
    L.tileLayer(TILE_URL, { maxZoom: 20 }).addTo(map);
    L.control.attribution({ prefix: false, position: "bottomleft" }).addAttribution(
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
    ).addTo(map);
    areaLayerRef.current = L.layerGroup().addTo(map);
    gridLayerRef.current = L.layerGroup().addTo(map);   // after areaLayer -> cables on top

    const clearPreview = () => {
      previewRef.current?.remove();
      previewRef.current = null;
    };

    // rectangle selection: mousedown -> drag -> mouseup while select mode is on
    let start: L.LatLng | null = null;
    let rect: L.Rectangle | null = null;
    map.on("mousedown", (e: L.LeafletMouseEvent) => {
      if (!selectingRef.current) return;
      start = e.latlng;
      map.dragging.disable();
      rect = L.rectangle(L.latLngBounds(start, start),
        { color: "#2563eb", weight: 1.5, fillOpacity: 0.08 }).addTo(map);
    });
    map.on("mousemove", (e: L.LeafletMouseEvent) => {
      if (start && rect) rect.setBounds(L.latLngBounds(start, e.latlng));
      // snap cursor + route preview, only while an editing tool is active
      const g = graphRef.current;
      const tl = toolRef.current;
      if (g && !start && (tl === "station" || tl === "line")) {
        const snap = snapToStreets(g, [e.latlng.lng, e.latlng.lat], 30);
        if (snap) {
          if (!snapRef.current) {
            snapRef.current = L.circleMarker(ll(snap.point), {
              radius: 5, color: "#2563eb", weight: 2, fillColor: "#7fd1ff", fillOpacity: 0.9,
              interactive: false,
            }).addTo(map);
          } else {
            snapRef.current.setLatLng(ll(snap.point));
          }
          onSnapRef.current(snap.point);
        } else {
          snapRef.current?.remove();
          snapRef.current = null;
          onSnapRef.current(null);
        }
        // dashed preview of the street route from the chain's last node
        const df = drawFromRef.current;
        const fromNode = df ? gridRef.current.nodes[df] : null;
        if (tl === "line" && snap && fromNode) {
          const fs = snapToStreets(g, fromNode.pos, 30);
          const route = fs ? routeOnStreets(g, fs, snap) : null;
          if (route) {
            if (!previewRef.current) {
              previewRef.current = L.polyline([], {
                color: "#2563eb", weight: 3, dashArray: "6 6", opacity: 0.65, interactive: false,
              }).addTo(map);
            }
            previewRef.current.setLatLngs(route.geometry.map(ll));
          } else {
            clearPreview();
          }
        } else {
          clearPreview();
        }
      } else if (snapRef.current || previewRef.current) {
        snapRef.current?.remove();
        snapRef.current = null;
        clearPreview();
        onSnapRef.current(null);
      }
    });
    map.on("mouseup", (e: L.LeafletMouseEvent) => {
      if (!start || !rect) return;
      const b = L.latLngBounds(start, e.latlng);
      start = null;
      rect.remove();
      rect = null;
      map.dragging.enable();
      onBboxRef.current(b.getSouth(), b.getWest(), b.getNorth(), b.getEast());
    });

    // editing clicks (station placement, line chaining)
    map.on("click", (e: L.LeafletMouseEvent) => {
      if (selectingRef.current) return;
      const tl = toolRef.current;
      if (tl !== "station" && tl !== "line") return;
      const g = graphRef.current;
      if (!g) return;
      onStreetClickRef.current(snapToStreets(g, [e.latlng.lng, e.latlng.lat], 30));
    });

    return () => { map.remove(); mapRef.current = null; };
  }, []);

  // selection mode / editing tools: crosshair cursor
  useEffect(() => {
    const el = mapRef.current?.getContainer();
    if (el) el.style.cursor = selecting || tool === "station" || tool === "line" ? "crosshair" : "";
  }, [selecting, tool]);

  // render the loaded area: streets faint, buildings as footprints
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
      L.polygon(b.outline.map(ll), {
        color: "#8a93a3", weight: 0.6, fillColor: "#b7bfcc", fillOpacity: 0.45,
        interactive: false,
      }).addTo(layer);
    }
    for (const st of area.streets) {
      L.polyline(st.nodes.map(ll), {
        color: "#6b7480", weight: 1.6, opacity: 0.85, interactive: false,
      }).addTo(layer);
    }
    const [s, w, n, e] = area.bbox;
    map.fitBounds(L.latLngBounds([s, w], [n, e]).pad(0.05));
  }, [area]);

  // render the drawn grid: cables, junctions, the station
  useEffect(() => {
    const layer = gridLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    for (const line of grid.lines) {
      const sel = selection?.kind === "line" && selection.id === line.id;
      const pl = L.polyline(line.geometry.map(ll), {
        color: sel ? SELECT_COLOR : CABLE_COLOR,
        weight: widthFor(line.cable) + (sel ? 1.5 : 0),
        opacity: 0.95,
      }).addTo(layer);
      pl.on("click", (ev) => {
        if (toolRef.current !== "pan") return;   // in draw mode the map click handles it
        L.DomEvent.stopPropagation(ev);
        onSelectRef.current({ kind: "line", id: line.id });
      });
    }
    for (const nd of Object.values(grid.nodes)) {
      if (nd.id === grid.stationId) continue;
      const active = nd.id === drawFromId;
      L.circleMarker(ll(nd.pos), {
        radius: active ? 6 : 4,
        color: active ? SELECT_COLOR : CABLE_COLOR,
        weight: 2, fillColor: "#ffffff", fillOpacity: 1, interactive: false,
      }).addTo(layer);
    }
    if (grid.stationId && grid.nodes[grid.stationId]) {
      const st = grid.nodes[grid.stationId];
      const cls = "station-marker"
        + (selection?.kind === "station" ? " sel" : "")
        + (grid.stationId === drawFromId ? " active" : "");
      const mk = L.marker(ll(st.pos), {
        icon: L.divIcon({ className: "", html: `<div class="${cls}"></div>`, iconSize: [18, 18], iconAnchor: [9, 9] }),
      }).addTo(layer);
      mk.on("click", () => {
        const tl = toolRef.current;
        if (tl === "pan") {
          onSelectRef.current({ kind: "station" });
        } else if (tl === "line") {
          const g = graphRef.current;   // start/close a chain at the station
          if (g) onStreetClickRef.current(snapToStreets(g, st.pos, 30));
        }
      });
    }
  }, [grid, selection, drawFromId]);

  return <div ref={elRef} className="editor-map" />;
}
