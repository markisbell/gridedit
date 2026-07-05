import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "./api";
import type { Building, LonLat, OsmArea } from "./types";
import { buildStreetGraph, routeOnStreets, snapCandidates, snapToStreets, type Snap } from "./graph";
import {
  DEFAULT_CABLE, DEFAULT_MV_LINE, DEFAULT_SERVICE_CABLE, DEFAULT_TRAFO,
  MAIN_CABLES, MV_LINES, SERVICE_CABLES,
  bumpSeq, emptyGrid, gridReducer, layerOf, lvEndpoint, mvEndpoint, nearestNode,
  newId, polyLen, snapToGridLines, sourceOf, stationOf, stationsOf,
  type GridLine, type GridNode, type Layer, type Selection, type Tool,
} from "./model";
import { fromGridformat, fromMvDoc } from "./export";
import CheckPanel from "./components/CheckPanel";
import EditorMap from "./components/EditorMap";
import ExportPanel from "./components/ExportPanel";
import LoadPanel from "./components/LoadPanel";
import MenuTab from "./components/MenuTab";
import SearchBox from "./components/SearchBox";
import SidePanel from "./components/SidePanel";

const NODE_JOIN_M = 15;   // clicks this close to an existing node connect to it
const CABINET_SNAP_M = 20;
const HOUSE_STUB_M = 120; // how far a building center may sit from the street
const DIRECT_DROP_M = 40; // a cabinet this close connects with a straight drop
const LONG_DROP_M = 45;   // laterals beyond this get a warning (practice ~35 m)

export default function App() {
  const { t, i18n } = useTranslation();
  const [tool, setTool] = useState<Tool>("pan");
  const [phase, setPhase] = useState<"idle" | "loading" | "loaded">("idle");
  const [area, setArea] = useState<OsmArea | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [snap, setSnap] = useState<LonLat | null>(null);
  const [grid, dispatch] = useReducer(gridReducer, emptyGrid);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [drawFrom, setDrawFrom] = useState<string | null>(null);
  const [drawCable, setDrawCable] = useState(DEFAULT_CABLE);          // laid by the line tool
  const [serviceCable, setServiceCable] = useState(DEFAULT_SERVICE_CABLE); // laid by the house tool
  const [mvCable, setMvCable] = useState(DEFAULT_MV_LINE);            // laid by the MV line tool
  const [layer, setLayer] = useState<Layer>("lv");
  const [showPower, setShowPower] = useState(true);   // OSM-Referenz-Overlay
  // Ziel der Ortssuche; seq erzwingt das Fliegen auch zum selben Ziel erneut
  const [flyTo, setFlyTo] = useState<{ lat: number; lon: number; seq: number } | null>(null);
  const [openPanel, setOpenPanel] = useState<"load" | "check" | "export" | null>(null);
  const [openMenu, setOpenMenu] = useState<"area" | "net" | "edit" | null>(null);

  const graph = useMemo(() => {
    if (!area) return null;
    const [s, , n] = area.bbox;
    return buildStreetGraph(area.streets, (s + n) / 2);
  }, [area]);

  const stations = useMemo(() => stationsOf(grid), [grid]);
  const cabinets = useMemo(
    () => Object.values(grid.nodes).filter((n) => n.kind === "cabinet"), [grid]);
  const houses = useMemo(
    () => Object.values(grid.nodes).filter((n) => n.kind === "house"), [grid]);
  const mains = useMemo(
    () => grid.lines.filter((l) => l.role === "main" && layerOf(l) === "lv"), [grid]);
  const hvStations = useMemo(
    () => Object.values(grid.nodes).filter((n) => n.kind === "hvstation"), [grid]);

  // transient hints fade out on their own
  useEffect(() => {
    if (!hint) return;
    const id = setTimeout(() => setHint(null), 4000);
    return () => clearTimeout(id);
  }, [hint]);

  // draft autosave: the MV layer cannot round-trip through gridformat yet, so
  // the whole drawing persists in localStorage across reloads. Only a tab in
  // which the user actually EDITED writes the draft — an idle tab (e.g. a
  // second window that merely restored it) must never clobber another tab's
  // ongoing work with its own stale copy.
  const dirtyRef = useRef(false);
  const dispatchU: typeof dispatch = (a) => {
    dirtyRef.current = true;   // a real edit happened in THIS tab
    dispatch(a);
  };
  useEffect(() => {
    if (!dirtyRef.current) return;
    const id = setTimeout(() => {
      if (Object.keys(grid.nodes).length) {
        localStorage.setItem("gridedit.draft", JSON.stringify(grid));
      } else {
        localStorage.removeItem("gridedit.draft");
      }
    }, 400);
    return () => clearTimeout(id);
  }, [grid]);

  // restore the draft once on startup (guarded against StrictMode double-mount)
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    const raw = localStorage.getItem("gridedit.draft");
    if (!raw) return;
    try {
      const draft = JSON.parse(raw) as { nodes: Record<string, GridNode>; lines: GridLine[] };
      if (!draft?.nodes || !Object.keys(draft.nodes).length) return;
      bumpSeq([...Object.keys(draft.nodes), ...draft.lines.map((l) => l.id)]);
      (async () => {
        // streets only matter for the LV layer (MV is free-flow) — and a big
        // MV drawing can exceed the Overpass bbox cap, so prefer the LV bbox
        // and clamp to a cap-sized box around the center as a last resort
        const lvPts = Object.values(draft.nodes)
          .filter((nd) => layerOf(nd) === "lv").map((nd) => nd.pos);
        const pts = lvPts.length ? lvPts : Object.values(draft.nodes).map((nd) => nd.pos);
        const pad = 0.0015;
        let w = Math.min(...pts.map((q) => q[0])) - pad;
        let e = Math.max(...pts.map((q) => q[0])) + pad;
        let s = Math.min(...pts.map((q) => q[1])) - pad;
        let n = Math.max(...pts.map((q) => q[1])) + pad;
        const maxA = 0.001;
        if ((n - s) * (e - w) > maxA) {
          const cx = (w + e) / 2;
          const cy = (s + n) / 2;
          const half = Math.sqrt(maxA) / 2;
          w = cx - half; e = cx + half; s = cy - half; n = cy + half;
        }
        setPhase("loading");
        try {
          setArea(await api.osmArea(s, w, n, e));
          setPhase("loaded");
        } catch {
          setPhase("idle");
        }
        dispatch({ type: "merge", nodes: draft.nodes, lines: draft.lines });
        setHint(t("load.draft"));
      })();
    } catch { /* corrupt draft — ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Escape ladder: menu -> panel -> line chain -> tool -> selection
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (openMenu) setOpenMenu(null);
      else if (openPanel) setOpenPanel(null);
      else if (drawFrom) setDrawFrom(null);
      else if (tool !== "pan") setTool("pan");
      else setSelection(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawFrom, tool, openMenu, openPanel]);

  // Entf/Delete removes the selected element — same rules as the panel button
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      const active = document.activeElement;
      if (active && ["INPUT", "SELECT", "TEXTAREA"].includes(active.tagName)) return;
      if (!selection) return;
      if (selection.kind === "multi") {
        dispatchU({ type: "deleteMany", nodeIds: selection.nodeIds, lineIds: selection.lineIds });
        setSelection(null);
      } else if (selection.kind === "node") {
        if (grid.lines.some((l) => l.from === selection.id || l.to === selection.id)) {
          setHint(t("panel.deleteNodeHint"));
          return;
        }
        dispatchU({ type: "deleteNode", nodeId: selection.id });
        setSelection(null);
      } else if (selection.kind === "line") {
        dispatchU({ type: "deleteLine", id: selection.id });
        setSelection(null);
      } else if (selection.kind === "cabinet") {
        if (grid.lines.some((l) => l.role === "service"
            && (l.from === selection.id || l.to === selection.id))) {
          setHint(t("panel.deleteCabinetHint"));
          return;
        }
        dispatchU({ type: "demoteCabinet", nodeId: selection.id });
        setSelection(null);
      } else if (selection.kind === "station") {
        if (grid.lines.some((l) => l.from === selection.id || l.to === selection.id)) {
          setHint(t("panel.deleteStationHint"));
          return;
        }
        dispatchU({ type: "deleteStation", nodeId: selection.id });
        setSelection(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selection, grid, t]);

  const toggleTool = (tl: Tool) => {
    setTool(tool === tl ? "pan" : tl);
    setDrawFrom(null);
    setSelection(null);
    setOpenPanel(null);
  };

  const showPanel = (p: "load" | "check" | "export") => {
    setOpenPanel(p);
    setTool("pan");
    setDrawFrom(null);
    setSelection(null);
  };

  const onLoadDoc = async (doc: unknown, sourceName: string): Promise<boolean> => {
    const isMv = !!doc && typeof doc === "object"
      && (doc as { format?: string }).format === "gridedit-mv";
    let part: ReturnType<typeof fromGridformat>;
    try {
      part = isMv ? fromMvDoc(doc) : fromGridformat(doc);
    } catch (e) {
      setHint(t("load.bad", { msg: String(e) }));
      return false;
    }
    // fetch the area AROUND the loaded grid so streets/buildings/graph cover
    // it (works from a fresh page; the map pans to the drawing via fitBounds).
    // A big MV drawing can exceed the Overpass cap — clamp to a cap-sized box
    // around the center then (MV is free-flow, streets only matter for LV).
    const pts = Object.values(part.nodes).map((nd) => nd.pos);
    const pad = 0.0015;
    let w = Math.min(...pts.map((p) => p[0])) - pad;
    let e = Math.max(...pts.map((p) => p[0])) + pad;
    let s = Math.min(...pts.map((p) => p[1])) - pad;
    let n = Math.max(...pts.map((p) => p[1])) + pad;
    const maxA = 0.001;
    if ((n - s) * (e - w) > maxA) {
      const cx = (w + e) / 2;
      const cy = (s + n) / 2;
      const half = Math.sqrt(maxA) / 2;
      w = cx - half; e = cx + half; s = cy - half; n = cy + half;
    }
    setPhase("loading");
    try {
      setArea(await api.osmArea(s, w, n, e));
      setPhase("loaded");
    } catch {
      setPhase(area ? "loaded" : "idle");   // grid still loads, map may lack streets
    }
    dispatchU({ type: "merge", nodes: part.nodes, lines: part.lines });
    setHint(t("load.done", { name: sourceName, n: Object.keys(part.nodes).length }));
    return true;
  };

  const selectBbox = async (s: number, w: number, n: number, e: number) => {
    setTool("pan");
    if (n - s < 1e-4 || e - w < 1e-4) return;              // degenerate click, not a drag
    if ((n - s) * (e - w) > 0.001) {                       // mirror the backend guard
      setHint(t("status.tooBig"));
      return;
    }
    setPhase("loading");
    try {
      setArea(await api.osmArea(s, w, n, e));
      dispatchU({ type: "reset" });                          // grid belongs to the old area
      setSelection(null);
      setDrawFrom(null);
      setPhase("loaded");
    } catch (e2) {
      setHint(t("status.failed", { msg: String(e2) }));
      setPhase(area ? "loaded" : "idle");
    }
  };

  const onMapEdit = (p: LonLat, sn: Snap | null, free: boolean) => {
    if (!graph) return;
    const distM = (a: LonLat, b: LonLat) => {
      const am = graph.toM(a);
      const bm = graph.toM(b);
      return Math.hypot(bm[0] - am[0], bm[1] - am[1]);
    };
    if (tool === "station") {
      const pos = free ? p : sn?.point;   // Ctrl -> exactly where clicked
      if (!pos) {
        setHint(t("hint.offStreet"));
        return;
      }
      const id = newId("s");
      dispatchU({ type: "placeStation", id, pos });
      setTool("pan");
      setSelection({ kind: "station", id });
      return;
    }
    if (tool === "line") {
      if (!stations.length) {
        setHint(t("hint.needStation"));
        return;
      }
      // node lookup: what's under the cursor wins; only then the snapped street
      // point (a free-placed node can sit just off a street — the raw position
      // must find it even when the click would snap away from it)
      const near = nearestNode(grid, p, graph.toM, NODE_JOIN_M, lvEndpoint)
        ?? (!free && sn ? nearestNode(grid, sn.point, graph.toM, NODE_JOIN_M, lvEndpoint) : null);
      if (!drawFrom) {
        if (near) {
          setDrawFrom(near.id);
          return;
        }
        // tap an existing main cable: split it at the click point (junction)
        // and start the chain there — e.g. tying a free-placed station into
        // an already drawn line
        const gs = snapToGridLines(grid.lines, p, graph.toM, CABINET_SNAP_M);
        const line = gs ? grid.lines.find((l) => l.id === gs.lineId) : undefined;
        if (gs && line) {
          const geomA = [...line.geometry.slice(0, gs.vi + 1), gs.point];
          const geomB = [gs.point, ...line.geometry.slice(gs.vi + 1)];
          const nodeId = newId("n");
          dispatchU({
            type: "splitLine", lineId: line.id, nodeId, pos: gs.point,
            geomA, geomB, lenA: polyLen(geomA, graph.toM), lenB: polyLen(geomB, graph.toM),
            kind: "junction",
          });
          setDrawFrom(nodeId);
          return;
        }
        setHint(t("hint.lineStart"));
        return;
      }
      const fromNode = grid.nodes[drawFrom];
      if (!fromNode) {
        setDrawFrom(null);
        return;
      }
      let target: { id: string; pos: LonLat } | null =
        near && near.id !== drawFrom ? near : null;
      if (target) {
        // the one hard rule: grids of different substations stay separate
        const sa = stationOf(grid, drawFrom);
        const sb = stationOf(grid, target.id);
        if (sa && sb && sa !== sb) {
          setHint(t("hint.crossStation"));
          return;
        }
      }
      if (!target && !free) {
        // ending on an existing main cable taps it: split at the click point
        // and connect there (Ctrl skips this for deliberately parallel runs)
        const taps = grid.lines.filter((l) => l.from !== drawFrom && l.to !== drawFrom);
        const gs = snapToGridLines(taps, p, graph.toM, NODE_JOIN_M);
        const line = gs ? grid.lines.find((l) => l.id === gs.lineId) : undefined;
        if (gs && line) {
          const sa = stationOf(grid, drawFrom);
          const sb = stationOf(grid, line.from);
          if (sa && sb && sa !== sb) {
            setHint(t("hint.crossStation"));
            return;
          }
          const geomA = [...line.geometry.slice(0, gs.vi + 1), gs.point];
          const geomB = [gs.point, ...line.geometry.slice(gs.vi + 1)];
          const nodeId = newId("n");
          dispatchU({
            type: "splitLine", lineId: line.id, nodeId, pos: gs.point,
            geomA, geomB, lenA: polyLen(geomA, graph.toM), lenB: polyLen(geomB, graph.toM),
            kind: "junction",
          });
          target = { id: nodeId, pos: gs.point };
        }
      }
      let geometry: LonLat[];
      let lengthM: number;
      let newPos: LonLat | undefined;
      if (free) {
        // Ctrl held: straight segment to exactly where clicked (or the node hit)
        const toPos = target ? target.pos : p;
        geometry = [fromNode.pos, toPos];
        lengthM = distM(fromNode.pos, toPos);
        newPos = target ? undefined : p;
      } else {
        if (!sn && !target) {
          setHint(t("hint.offStreet"));
          return;
        }
        const fromSnap = snapToStreets(graph, fromNode.pos, 30);
        const toSnap = target ? snapToStreets(graph, target.pos, 30) : sn;
        const route = fromSnap && toSnap ? routeOnStreets(graph, fromSnap, toSnap) : null;
        if (route) {
          geometry = route.geometry;
          lengthM = route.lengthM;
        } else if (fromSnap && toSnap) {
          setHint(t("hint.noRoute"));       // both on streets but unreachable
          return;
        } else {
          // one endpoint sits off-street (Ctrl-placed earlier): straight segment
          const toPos = target ? target.pos : toSnap!.point;
          geometry = [fromNode.pos, toPos];
          lengthM = distM(fromNode.pos, toPos);
        }
        newPos = target ? undefined : (toSnap ?? sn)!.point;
      }
      if (lengthM < 0.5) return;
      const toId = target ? target.id : newId("n");
      dispatchU({
        type: "addLine", from: drawFrom, toId,
        toPos: target ? undefined : newPos,
        geometry, lengthM, cable: drawCable,
      });
      setDrawFrom(toId);                                    // keep chaining
      return;
    }
    if (tool === "cabinet") {
      const near = nearestNode(grid, p, graph.toM, NODE_JOIN_M, lvEndpoint);
      if (near?.kind === "junction") {
        dispatchU({ type: "cabinetAtNode", nodeId: near.id });
        setSelection({ kind: "cabinet", id: near.id });
        return;
      }
      const gs = snapToGridLines(grid.lines, p, graph.toM, CABINET_SNAP_M);
      const line = gs ? grid.lines.find((l) => l.id === gs.lineId) : undefined;
      if (!gs || !line) {
        setHint(t("hint.cabinetMiss"));
        return;
      }
      const geomA = [...line.geometry.slice(0, gs.vi + 1), gs.point];
      const geomB = [gs.point, ...line.geometry.slice(gs.vi + 1)];
      const nodeId = newId("c");
      dispatchU({
        type: "splitLine", lineId: line.id, nodeId, pos: gs.point,
        geomA, geomB, lenA: polyLen(geomA, graph.toM), lenB: polyLen(geomB, graph.toM),
      });
      setSelection({ kind: "cabinet", id: nodeId });
      return;
    }
    // ----- MV layer tools: everything places FREELY (no street snapping) -----
    if (tool === "hvstation") {
      const id = newId("u");
      dispatchU({ type: "placeHvStation", id, pos: p });
      setTool("pan");
      setSelection({ kind: "node", id });
      return;
    }
    if (tool === "consumer") {
      const id = newId("v");
      dispatchU({ type: "placeConsumer", id, pos: p, ctype: "charge" });
      setTool("pan");
      setSelection({ kind: "node", id });
      return;
    }
    if (tool === "gen") {
      const id = newId("g");
      dispatchU({ type: "placeGen", id, pos: p, gtype: "wind" });
      setTool("pan");
      setSelection({ kind: "node", id });
      return;
    }
    if (tool === "mvline") {
      if (!hvStations.length) {
        setHint(t("hint.needHv"));
        return;
      }
      const near = nearestNode(grid, p, graph.toM, NODE_JOIN_M, mvEndpoint);
      const mvSplit = (gs: NonNullable<ReturnType<typeof snapToGridLines>>, line: GridLine) => {
        const geomA = [...line.geometry.slice(0, gs.vi + 1), gs.point];
        const geomB = [gs.point, ...line.geometry.slice(gs.vi + 1)];
        const nodeId = newId("n");
        dispatchU({
          type: "splitLine", lineId: line.id, nodeId, pos: gs.point,
          geomA, geomB, lenA: polyLen(geomA, graph.toM), lenB: polyLen(geomB, graph.toM),
          kind: "junction",
        });
        return nodeId;
      };
      if (!drawFrom) {
        if (near) {
          setDrawFrom(near.id);
          return;
        }
        const gs = snapToGridLines(grid.lines, p, graph.toM, CABINET_SNAP_M, "mv");
        const line = gs ? grid.lines.find((l) => l.id === gs.lineId) : undefined;
        if (gs && line) {
          setDrawFrom(mvSplit(gs, line));
          return;
        }
        setHint(t("hint.mvlineStart"));
        return;
      }
      const fromNode = grid.nodes[drawFrom];
      if (!fromNode) {
        setDrawFrom(null);
        return;
      }
      let target: { id: string; pos: LonLat } | null =
        near && near.id !== drawFrom ? near : null;
      if (target) {
        const sa = sourceOf(grid, drawFrom, "mv");
        const sb = sourceOf(grid, target.id, "mv");
        if (sa && sb && sa !== sb) {
          setHint(t("hint.crossHv"));
          return;
        }
      }
      if (!target) {
        // ending on an existing MV line taps it (straight split)
        const taps = grid.lines.filter((l) => l.from !== drawFrom && l.to !== drawFrom);
        const gs = snapToGridLines(taps, p, graph.toM, NODE_JOIN_M, "mv");
        const line = gs ? grid.lines.find((l) => l.id === gs.lineId) : undefined;
        if (gs && line) {
          const sa = sourceOf(grid, drawFrom, "mv");
          const sb = sourceOf(grid, line.from, "mv");
          if (sa && sb && sa !== sb) {
            setHint(t("hint.crossHv"));
            return;
          }
          target = { id: mvSplit(gs, line), pos: gs.point };
        }
      }
      const toPos = target ? target.pos : p;
      const lengthM = distM(fromNode.pos, toPos);
      if (lengthM < 0.5) return;
      const toId = target ? target.id : newId("n");
      dispatchU({
        type: "addLine", from: drawFrom, toId,
        toPos: target ? undefined : p,
        geometry: [fromNode.pos, toPos], lengthM, cable: mvCable, layer: "mv",
      });
      setDrawFrom(toId);
      return;
    }
  };

  const onBoxSelect = (b: { s: number; w: number; n: number; e: number }) => {
    const inside = (p: LonLat) => p[0] >= b.w && p[0] <= b.e && p[1] >= b.s && p[1] <= b.n;
    // rectangle select works on the ACTIVE layer only (stations are LV entities)
    const nodeIds = Object.values(grid.nodes)
      .filter((nd) => layerOf(nd) === layer && inside(nd.pos))
      .map((nd) => nd.id);
    const ns = new Set(nodeIds);
    const lineIds = grid.lines
      .filter((l) => layerOf(l) === layer && ns.has(l.from) && ns.has(l.to))
      .map((l) => l.id);
    if (!nodeIds.length && !lineIds.length) {
      setSelection(null);
      return;
    }
    setOpenPanel(null);
    setSelection({ kind: "multi", nodeIds, lineIds });
  };

  const onBuilding = (b: Building) => {
    if (tool === "line") {                 // main lines never terminate at a house
      setHint(t("hint.lineToHouse"));
      return;
    }
    if (!graph || tool !== "house") return;
    if (Object.values(grid.nodes).some((n) => n.buildingId === b.id)) {
      setHint(t("hint.houseDupe"));
      return;
    }
    if (!cabinets.length) {
      setHint(t("hint.houseNoCabinet"));
      return;
    }
    const dist = (a: LonLat, c: LonLat) => {
      const am = graph.toM(a);
      const cm2 = graph.toM(c);
      return Math.hypot(cm2[0] - am[0], cm2[1] - am[1]);
    };
    // several street attachment candidates: the single nearest segment can be
    // a path pointing the wrong way and force a huge detour to the cabinet
    const hSnaps = snapCandidates(graph, b.center, HOUSE_STUB_M, 4);
    if (!hSnaps.length) {
      setHint(t("hint.offStreet"));
      return;
    }
    type Drop = { cabinetId: string; geometry: LonLat[]; lengthM: number };
    let bestRouted: Drop | null = null;
    let bestDirect: Drop | null = null;
    for (const cab of cabinets) {
      // straight beeline, only as a LAST RESORT (streets look natural)
      const dDirect = dist(b.center, cab.pos);
      if (dDirect <= DIRECT_DROP_M && (!bestDirect || dDirect < bestDirect.lengthM)) {
        bestDirect = { cabinetId: cab.id, geometry: [b.center, cab.pos], lengthM: dDirect };
      }
      const cSnap = snapToStreets(graph, cab.pos, 30);
      if (!cSnap) continue;
      for (const hs of hSnaps) {
        const stubM = hs.distM;
        const route = routeOnStreets(graph, hs, cSnap);
        let cand: Drop | null = null;
        if (route) {
          cand = { cabinetId: cab.id, geometry: [b.center, ...route.geometry], lengthM: stubM + route.lengthM };
        } else {
          // routeOnStreets is null for unreachable AND (near-)identical points
          const d = dist(hs.point, cSnap.point);
          if (d <= 1) cand = { cabinetId: cab.id, geometry: [b.center, cab.pos], lengthM: stubM + d };
        }
        if (cand && (!bestRouted || cand.lengthM < bestRouted.lengthM)) bestRouted = cand;
      }
    }
    // prefer the street-routed drop; the beeline only rescues the genuine
    // around-the-block pathology (route disproportionately longer) or a
    // cabinet the street graph cannot reach at all
    const chosen: Drop | null =
      bestRouted && (!bestDirect || bestRouted.lengthM <= bestDirect.lengthM * 2 + 20)
        ? bestRouted
        : bestDirect ?? bestRouted;
    if (!chosen) {
      setHint(t("hint.noRoute"));
      return;
    }
    dispatchU({
      type: "connectHouse", buildingId: b.id, nodeId: newId("h"), center: b.center,
      cabinetId: chosen.cabinetId, geometry: chosen.geometry, lengthM: chosen.lengthM,
      cable: serviceCable,
    });
    if (chosen.lengthM > LONG_DROP_M) {
      setHint(t("hint.longDrop", { len: Math.round(chosen.lengthM) }));
    }
  };

  const totalLen = grid.lines.reduce((s, l) => s + l.lengthM, 0);
  const status = hint ? hint
    : tool === "area" ? t("tool.selecting")
    : tool === "station" ? t("hint.placeStation")
    : tool === "line" ? (drawFrom ? t("hint.lineNext") : t("hint.lineStart"))
    : tool === "cabinet" ? t("hint.cabinet")
    : tool === "house" ? t("hint.houseClick")
    : tool === "hvstation" ? t("hint.placeHv")
    : tool === "mvline" ? (drawFrom ? t("hint.mvlineNext") : t("hint.mvlineStart"))
    : tool === "consumer" || tool === "gen" ? t("hint.placeMv")
    : phase === "loading" ? t("status.loading")
    : phase === "loaded" && area ? t("status.loaded", {
        streets: area.streets.length, buildings: area.buildings.length,
        nodes: graph?.nodes.size ?? 0, edges: graph?.nEdges ?? 0,
      })
    : t("status.idle");

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">{t("app.title")}</span>
        {openMenu && <div className="menu-overlay" onClick={() => setOpenMenu(null)} />}
        <MenuTab label={t("menu.area")} active={tool === "area"}
                 open={openMenu === "area"} onClose={() => setOpenMenu(null)}
                 onToggle={() => setOpenMenu(openMenu === "area" ? null : "area")}
                 items={[
                   {
                     label: tool === "area" ? t("tool.cancel")
                       : area ? t("tool.reset") : t("tool.selectArea"),
                     onClick: () => toggleTool("area"),
                   },
                 ]} />
        <MenuTab label={t("menu.net")} active={openPanel !== null}
                 open={openMenu === "net"} onClose={() => setOpenMenu(null)}
                 onToggle={() => setOpenMenu(openMenu === "net" ? null : "net")}
                 items={[
                   { label: t("tool.load"), disabled: phase === "loading",
                     active: openPanel === "load", onClick: () => showPanel("load") },
                   { label: t("tool.check"), disabled: !stations.length || !grid.lines.length,
                     active: openPanel === "check", onClick: () => showPanel("check") },
                   { label: t("tool.export"), disabled: !stations.length || !grid.lines.length,
                     active: openPanel === "export", onClick: () => showPanel("export") },
                 ]} />
        <MenuTab label={t("menu.edit")}
                 active={tool !== "pan" && tool !== "area"}
                 open={openMenu === "edit"} onClose={() => setOpenMenu(null)}
                 onToggle={() => setOpenMenu(openMenu === "edit" ? null : "edit")}
                 items={layer === "lv" ? [
                   { label: t("tool.station"), disabled: phase !== "loaded",
                     active: tool === "station", onClick: () => toggleTool("station") },
                   { label: t("tool.line"), disabled: !stations.length,
                     active: tool === "line", onClick: () => toggleTool("line") },
                   { label: t("tool.cabinet"), disabled: !mains.length,
                     active: tool === "cabinet", onClick: () => toggleTool("cabinet") },
                   { label: t("tool.house"), disabled: !cabinets.length,
                     active: tool === "house", onClick: () => toggleTool("house") },
                 ] : [
                   { label: t("tool.hvstation"), disabled: phase !== "loaded",
                     active: tool === "hvstation", onClick: () => toggleTool("hvstation") },
                   { label: t("tool.mvline"), disabled: !hvStations.length,
                     active: tool === "mvline", onClick: () => toggleTool("mvline") },
                   { label: t("tool.consumer"), disabled: phase !== "loaded",
                     active: tool === "consumer", onClick: () => toggleTool("consumer") },
                   { label: t("tool.gen"), disabled: phase !== "loaded",
                     active: tool === "gen", onClick: () => toggleTool("gen") },
                 ]} />
        <div className="seg layer-switch" title={t("layer.title")}>
          {(["lv", "mv"] as Layer[]).map((ly) => (
            <button key={ly}
                    className={(layer === ly ? "on " : "") + (ly === "mv" ? "mv" : "")}
                    onClick={() => {
                      if (layer === ly) return;
                      setLayer(ly);
                      setTool("pan");
                      setDrawFrom(null);
                      setSelection(null);
                    }}>
              {t(`layer.${ly}`)}
            </button>
          ))}
        </div>
        {area?.power && (area.power.lines.length + area.power.stations.length
                          + area.power.poles.length) > 0 && (
          <button className={"pwr-toggle" + (showPower ? " on" : "")}
                  title={t("power.title", {
                    lines: area.power.lines.length,
                    stations: area.power.stations.length,
                    poles: area.power.poles.length,
                  })}
                  onClick={() => setShowPower((v) => !v)}>
            ⚡ {t("power.toggle")}
          </button>
        )}
        {tool === "line" && (
          <select className="cable-pick" title={t("panel.cable")} value={drawCable}
                  onChange={(e) => setDrawCable(e.target.value)}>
            {MAIN_CABLES.map((c) => (
              <option key={c.type} value={c.type}>
                {c.type} · {Math.round(c.imax * 1000)} A
              </option>
            ))}
          </select>
        )}
        {tool === "house" && (
          <select className="cable-pick" title={t("panel.cable")} value={serviceCable}
                  onChange={(e) => setServiceCable(e.target.value)}>
            {SERVICE_CABLES.map((c) => (
              <option key={c.type} value={c.type}>
                {c.type} · {Math.round(c.imax * 1000)} A
              </option>
            ))}
          </select>
        )}
        {tool === "mvline" && (
          <select className="cable-pick mv" title={t("panel.cable")} value={mvCable}
                  onChange={(e) => setMvCable(e.target.value)}>
            {MV_LINES.map((c) => (
              <option key={c.type} value={c.type}>
                {c.kind === "overhead" ? "⌁ " : "▬ "}{c.type} · {Math.round(c.imax * 1000)} A
              </option>
            ))}
          </select>
        )}
        <SearchBox onGoto={(lat, lon) =>
          setFlyTo((prev) => ({ lat, lon, seq: (prev?.seq ?? 0) + 1 }))} />
        <div className="lang-switch">
          {(["de", "en"] as const).map((lng) => (
            <button key={lng} className={i18n.language === lng ? "on" : ""}
                    onClick={() => i18n.changeLanguage(lng)}>
              {lng.toUpperCase()}
            </button>
          ))}
        </div>
      </header>

      <main className="content">
        <EditorMap selecting={tool === "area"} tool={tool} area={area} graph={graph}
                   grid={grid} selection={selection} drawFromId={drawFrom}
                   drawCable={drawCable} layer={layer} showPower={showPower}
                   flyTo={flyTo}
                   powerTip={(kind, name, voltage) =>
                     t(`power.${kind}`, { defaultValue: kind })
                     + (voltage ? ` · ${voltage} V` : "")
                     + (name ? ` · ${name}` : "")}
                   onBbox={selectBbox} onSnapInfo={setSnap}
                   onMapEdit={onMapEdit} onBuilding={onBuilding} onSelect={setSelection}
                   onBoxSelect={onBoxSelect} />
        {selection && !openPanel && (
          <SidePanel grid={grid} selection={selection} dispatch={dispatchU}
                     onClose={() => setSelection(null)} />
        )}
        {openPanel === "export" && (
          <ExportPanel grid={grid} onClose={() => setOpenPanel(null)} />
        )}
        {openPanel === "check" && (
          <CheckPanel grid={grid} onClose={() => setOpenPanel(null)} />
        )}
        {openPanel === "load" && (
          <LoadPanel onLoad={onLoadDoc} onClose={() => setOpenPanel(null)} />
        )}
      </main>

      <footer className="statusbar">
        <span>{status}</span>
        {stations.length > 0 && (
          <span className="muted">
            {t("summary.grid", {
              stations: stations.length,
              kva: stations.reduce((s, n) => s + (n.trafo ?? DEFAULT_TRAFO).sKva, 0),
              lines: mains.length, len: Math.round(totalLen),
              cabinets: cabinets.length, houses: houses.length,
            })}
          </span>
        )}
        {snap && (
          <span className="muted">
            {t("status.snap", { lat: snap[1].toFixed(6), lon: snap[0].toFixed(6) })}
          </span>
        )}
      </footer>
    </div>
  );
}
