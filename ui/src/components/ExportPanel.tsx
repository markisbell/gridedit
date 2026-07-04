import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type ExportResult } from "../api";
import { downloadGrid, toGridformatDocs } from "../export";
import type { GridState } from "../model";

/** Netz exportieren: name the grid, download the gridformat JSON, or save it
 *  straight into netzsim's user-grids catalog. With several transformers the
 *  drawing splits into one document per station part; the E-Check verdict is
 *  stamped into saved files server-side. */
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
  const orphans = split().orphanNodes + split().orphanLines;

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved([]);
    try {
      const out: ExportResult[] = [];
      for (const doc of split().docs) {
        out.push(await api.exportGrid(doc));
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
      {split().hasMv && (
        <div className="sp-note">{t("export.mvNote")}</div>
      )}
      <button onClick={() => split().docs.forEach((d) => downloadGrid(d, d.name))}>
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
