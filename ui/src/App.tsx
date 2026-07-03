import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "./api";
import type { LonLat, OsmArea } from "./types";
import { buildStreetGraph } from "./graph";
import EditorMap from "./components/EditorMap";

type Phase = "idle" | "selecting" | "loading" | "loaded";

export default function App() {
  const { t, i18n } = useTranslation();
  const [phase, setPhase] = useState<Phase>("idle");
  const [area, setArea] = useState<OsmArea | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [snap, setSnap] = useState<LonLat | null>(null);

  const graph = useMemo(() => {
    if (!area) return null;
    const [s, , n] = area.bbox;
    return buildStreetGraph(area.streets, (s + n) / 2);
  }, [area]);

  const selectBbox = async (s: number, w: number, n: number, e: number) => {
    if ((n - s) * (e - w) > 0.001) {              // mirror the backend guard
      setError(t("status.tooBig"));
      setPhase(area ? "loaded" : "idle");
      return;
    }
    setPhase("loading");
    setError(null);
    try {
      setArea(await api.osmArea(s, w, n, e));
      setPhase("loaded");
    } catch (e2) {
      setError(t("status.failed", { msg: String(e2) }));
      setPhase(area ? "loaded" : "idle");
    }
  };

  const status = error ? error
    : phase === "idle" ? t("status.idle")
    : phase === "selecting" ? t("tool.selecting")
    : phase === "loading" ? t("status.loading")
    : area ? t("status.loaded", {
        streets: area.streets.length, buildings: area.buildings.length,
        nodes: graph?.nodes.size ?? 0, edges: graph?.nEdges ?? 0,
      })
    : "";

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">{t("app.title")}</span>
        <button className={phase === "selecting" ? "primary on" : "primary"}
                onClick={() => setPhase(phase === "selecting" ? (area ? "loaded" : "idle") : "selecting")}>
          {phase === "selecting" ? t("tool.cancel")
            : area ? t("tool.reset") : t("tool.selectArea")}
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
        <EditorMap selecting={phase === "selecting"} area={area} graph={graph}
                   onBbox={selectBbox} onSnapInfo={setSnap} />
      </main>

      <footer className="statusbar">
        <span>{status}</span>
        {snap && (
          <span className="muted">
            {t("status.snap", { lat: snap[1].toFixed(6), lon: snap[0].toFixed(6) })}
          </span>
        )}
      </footer>
    </div>
  );
}
