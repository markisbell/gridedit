import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { OsmArea, LonLat } from "../types";
import { snapToStreets, type StreetGraph } from "../graph";

const TILE_URL = "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png";

/** The editing canvas: a Leaflet map with (1) drag-a-rectangle area selection
 *  and (2) the loaded area rendered as faint streets + building footprints,
 *  with a live snap cursor that proves the street-graph math (M3's basis). */
export default function EditorMap({ selecting, area, graph, onBbox, onSnapInfo }: {
  selecting: boolean;
  area: OsmArea | null;
  graph: StreetGraph | null;
  onBbox: (s: number, w: number, n: number, e: number) => void;
  onSnapInfo: (p: LonLat | null) => void;
}) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const areaLayerRef = useRef<L.LayerGroup | null>(null);
  const snapRef = useRef<L.CircleMarker | null>(null);
  const selectingRef = useRef(selecting);
  selectingRef.current = selecting;
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const onBboxRef = useRef(onBbox);
  onBboxRef.current = onBbox;
  const onSnapRef = useRef(onSnapInfo);
  onSnapRef.current = onSnapInfo;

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
      // live snap cursor over the loaded area
      const g = graphRef.current;
      if (g && !start) {
        const snap = snapToStreets(g, [e.latlng.lng, e.latlng.lat], 30);
        if (snap) {
          if (!snapRef.current) {
            snapRef.current = L.circleMarker([snap.point[1], snap.point[0]], {
              radius: 5, color: "#2563eb", weight: 2, fillColor: "#7fd1ff", fillOpacity: 0.9,
              interactive: false,
            }).addTo(map);
          } else {
            snapRef.current.setLatLng([snap.point[1], snap.point[0]]);
          }
          onSnapRef.current(snap.point);
        } else {
          snapRef.current?.remove();
          snapRef.current = null;
          onSnapRef.current(null);
        }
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

    return () => { map.remove(); mapRef.current = null; };
  }, []);

  // selection mode: crosshair cursor
  useEffect(() => {
    const el = mapRef.current?.getContainer();
    if (el) el.style.cursor = selecting ? "crosshair" : "";
  }, [selecting]);

  // render the loaded area: streets faint, buildings as footprints
  useEffect(() => {
    const layer = areaLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();
    snapRef.current?.remove();
    snapRef.current = null;
    if (!area) return;
    for (const b of area.buildings) {
      L.polygon(b.outline.map(([lon, lat]) => [lat, lon] as [number, number]), {
        color: "#8a93a3", weight: 0.6, fillColor: "#b7bfcc", fillOpacity: 0.45,
        interactive: false,
      }).addTo(layer);
    }
    for (const st of area.streets) {
      L.polyline(st.nodes.map(([lon, lat]) => [lat, lon] as [number, number]), {
        color: "#6b7480", weight: 1.6, opacity: 0.85, interactive: false,
      }).addTo(layer);
    }
    const [s, w, n, e] = area.bbox;
    map.fitBounds(L.latLngBounds([s, w], [n, e]).pad(0.05));
  }, [area]);

  return <div ref={elRef} className="editor-map" />;
}
