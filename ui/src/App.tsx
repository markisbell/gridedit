import { useEffect, useMemo, useReducer, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "./api";
import type { LonLat, OsmArea } from "./types";
import { buildStreetGraph, routeOnStreets, snapToStreets, type Snap } from "./graph";
import { emptyGrid, gridReducer, nearestNode, newId, type Selection, type Tool } from "./model";
import EditorMap from "./components/EditorMap";
import SidePanel from "./components/SidePanel";

const NODE_JOIN_M = 15;   // clicks this close to an existing node connect to it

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

  const graph = useMemo(() => {
    if (!area) return null;
    const [s, , n] = area.bbox;
    return buildStreetGraph(area.streets, (s + n) / 2);
  }, [area]);

  // transient hints fade out on their own
  useEffect(() => {
    if (!hint) return;
    const id = setTimeout(() => setHint(null), 4000);
    return () => clearTimeout(id);
  }, [hint]);

  // Escape: finish the line chain, then leave the tool, then drop the selection
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (drawFrom) setDrawFrom(null);
      else if (tool !== "pan") setTool("pan");
      else setSelection(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawFrom, tool]);

  const toggleTool = (tl: Tool) => {
    setTool(tool === tl ? "pan" : tl);
    setDrawFrom(null);
    setSelection(null);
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
      dispatch({ type: "reset" });                          // grid belongs to the old area
      setSelection(null);
      setDrawFrom(null);
      setPhase("loaded");
    } catch (e2) {
      setHint(t("status.failed", { msg: String(e2) }));
      setPhase(area ? "loaded" : "idle");
    }
  };

  const onStreetClick = (sn: Snap | null) => {
    if (!graph) return;
    if (!sn) {
      setHint(t("hint.offStreet"));
      return;
    }
    if (tool === "station") {
      if (grid.stationId && grid.lines.length) {
        setHint(t("hint.stationLocked"));
        return;
      }
      dispatch({ type: "placeStation", pos: sn.point });
      setTool("pan");
      setSelection({ kind: "station" });
      return;
    }
    if (tool !== "line") return;
    if (!grid.stationId) {
      setHint(t("hint.needStation"));
      return;
    }
    const near = nearestNode(grid, sn.point, graph.toM, NODE_JOIN_M);
    if (!drawFrom) {
      if (near) setDrawFrom(near.id);
      else setHint(t("hint.lineStart"));
      return;
    }
    const fromNode = grid.nodes[drawFrom];
    if (!fromNode) {
      setDrawFrom(null);
      return;
    }
    const fromSnap = snapToStreets(graph, fromNode.pos, 30);
    const target = near && near.id !== drawFrom ? near : null;
    const toSnap = target ? snapToStreets(graph, target.pos, 30) : sn;
    const route = fromSnap && toSnap ? routeOnStreets(graph, fromSnap, toSnap) : null;
    if (!route) {
      setHint(t("hint.noRoute"));
      return;
    }
    const toId = target ? target.id : newId("n");
    dispatch({
      type: "addLine", from: drawFrom, toId,
      toPos: target ? undefined : sn.point,
      geometry: route.geometry, lengthM: route.lengthM,
    });
    setDrawFrom(toId);                                      // keep chaining
  };

  const totalLen = grid.lines.reduce((s, l) => s + l.lengthM, 0);
  const status = hint ? hint
    : tool === "area" ? t("tool.selecting")
    : tool === "station" ? t("hint.placeStation")
    : tool === "line" ? (drawFrom ? t("hint.lineNext") : t("hint.lineStart"))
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
        <button className={tool === "area" ? "primary on" : "primary"}
                onClick={() => toggleTool("area")}>
          {tool === "area" ? t("tool.cancel")
            : area ? t("tool.reset") : t("tool.selectArea")}
        </button>
        <button className={tool === "station" ? "on" : ""} disabled={phase !== "loaded"}
                onClick={() => toggleTool("station")}>
          {t("tool.station")}
        </button>
        <button className={tool === "line" ? "on" : ""} disabled={!grid.stationId}
                onClick={() => toggleTool("line")}>
          {t("tool.line")}
        </button>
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
                   onBbox={selectBbox} onSnapInfo={setSnap}
                   onStreetClick={onStreetClick} onSelect={setSelection} />
        {selection && (
          <SidePanel grid={grid} selection={selection} dispatch={dispatch}
                     onClose={() => setSelection(null)} />
        )}
      </main>

      <footer className="statusbar">
        <span>{status}</span>
        {grid.stationId && (
          <span className="muted">
            {t("summary.grid", {
              kva: grid.trafo.sKva, lines: grid.lines.length, len: Math.round(totalLen),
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
