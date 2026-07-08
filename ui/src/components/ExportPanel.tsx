import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type ExportResult } from "../api";
import { downloadGrid, toGridformatDocs, toMvDocs } from "../export";
import type { GridState } from "../model";

/** Netz exportieren: name the grid, download the JSON files, or save them
 *  straight into netzsim's user-grids catalog. With several transformers the
 *  LV drawing splits into one gridformat document per station part; the MV
 *  layer exports as its own document per Umspannwerk (stations become lumped
 *  loads). E-Check verdicts are stamped into saved files server-side. */
export default function ExportPanel({ grid, onClose }: {
  grid: GridState;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("mein-netz");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<ExportResult[]>([]);
  const [error, setError] = useState<string | null>(null);

  const split = () => toGridformatDocs(grid, name.trim() || "mein-netz");
  const mv = () => toMvDocs(grid, name.trim() || "mein-netz");
  const orphans = split().orphanNodes + split().orphanLines;
  const mvOrphans = mv().orphanMv;
  const nMvDocs = mv().docs.length;
  // stations whose drawn LV grid will be cross-referenced (lv_ref) — netzsim
  // then splices the real street grid instead of a lumped load
  const nLvRefs = mv().docs.reduce(
    (n, d) => n + d.buses.filter((b) => b.lv_ref).length, 0);

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved([]);
    try {
      const out: ExportResult[] = [];
      for (const doc of split().docs) {
        out.push(await api.exportGrid(doc));
      }
      for (const doc of mv().docs) {
        out.push(await api.exportMvGrid(doc));
      }
      setSaved(out);
    } catch (e) {
      setError(t("export.failed", { msg: String(e) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sidepanel export-panel">
      <div className="sp-head">
        <b>{t("tool.export")}</b>
        <button className="sp-close" onClick={onClose}>×</button>
      </div>
      <label>
        {t("export.name")}
        <input value={name}
               onChange={(e) => { setName(e.target.value); setSaved([]); }} />
      </label>
      {orphans > 0 && (
        <div className="sp-note bad">{t("export.orphans", { n: orphans })}</div>
      )}
      {mvOrphans > 0 && (
        <div className="sp-note bad">{t("export.mvOrphans", { n: mvOrphans })}</div>
      )}
      {nMvDocs > 0 && (
        <div className="sp-note">{t("export.mvNote", { n: nMvDocs })}</div>
      )}
      {nLvRefs > 0 && (
        <div className="sp-note ok">{t("export.lvRefNote", { n: nLvRefs })}</div>
      )}
      <button onClick={() => [...split().docs, ...mv().docs]
        .forEach((d) => downloadGrid(d, d.name))}>
        {t("export.download")}
      </button>
      <button className="primary" onClick={save} disabled={busy}>
        {t("export.save")}
      </button>
      {saved.length > 0 && (
        <div className="sp-note ok">
          {t("export.saved", { id: saved.map((s) => s.id).join(", ") })}
        </div>
      )}
      {error && <div className="sp-note bad">{error}</div>}
    </div>
  );
}
