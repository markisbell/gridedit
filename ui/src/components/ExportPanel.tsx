import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type CheckResult, type ExportResult } from "../api";
import { downloadGrid, toGridformatDocs } from "../export";
import type { GridState } from "../model";

const V_BASE = 230; // display phase voltage like netzsim, not p.u.

/** Prüfen & Export: name the grid, run the structural E-Check + peak power
 *  flow on the backend, download the gridformat JSON, or save it straight
 *  into netzsim's user-grids catalog. With several substations the drawing
 *  splits into one document per station (electrically separate by rule) —
 *  checks, downloads and saves then cover every part. */
export default function ExportPanel({ grid, onClose }: {
  grid: GridState;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("mein-netz");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<{ name: string; result: CheckResult }[]>([]);
  const [saved, setSaved] = useState<ExportResult[]>([]);
  const [error, setError] = useState<string | null>(null);

  const split = () => toGridformatDocs(grid, name.trim() || "mein-netz");
  const orphans = split().orphanNodes + split().orphanLines;

  const runCheck = async () => {
    setBusy(true);
    setError(null);
    setResults([]);
    try {
      const out: { name: string; result: CheckResult }[] = [];
      for (const doc of split().docs) {
        out.push({ name: doc.name, result: await api.check(doc) });
      }
      setResults(out);
    } catch (e) {
      setError(t("export.failed", { msg: String(e) }));
    } finally {
      setBusy(false);
    }
  };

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

  const multi = split().docs.length > 1;
  return (
    <div className="sidepanel export-panel">
      <div className="sp-head">
        <b>{t("tool.export")}</b>
        <button className="sp-close" onClick={onClose}>×</button>
      </div>
      <label>
        {t("export.name")}
        <input value={name}
               onChange={(e) => { setName(e.target.value); setSaved([]); setResults([]); }} />
      </label>
      {orphans > 0 && (
        <div className="sp-note bad">{t("export.orphans", { n: orphans })}</div>
      )}

      <button onClick={runCheck} disabled={busy}>
        {busy ? t("export.checking") : t("export.check")}
      </button>

      {results.map(({ name: docName, result }) => {
        const pf = result.powerflow;
        return (
          <div className="check-report" key={docName}>
            <div className="sp-row">
              <span>{multi ? docName : t("export.echeck")}</span>
              <span className={result.echeck.ok ? "ok" : "bad"}>
                {result.echeck.ok ? "PASS" : "FAIL"}
              </span>
            </div>
            <ul className="check-list">
              {result.echeck.checks.map((c) => (
                <li key={c.name} className={c.ok ? "ok" : "bad"}>
                  {c.ok ? "✓" : "✗"} {c.name}
                  {c.detail && <span className="muted"> — {c.detail}</span>}
                </li>
              ))}
            </ul>
            {pf && !pf.available && <div className="sp-note">{t("export.pfUnavailable")}</div>}
            {pf && pf.available && (
              <>
                <div className="sp-row">
                  <span>{t("export.powerflow")}</span>
                  <span className={pf.converged ? "ok" : "bad"}>
                    {pf.converged ? t("export.converged") : t("export.notConverged")}
                  </span>
                </div>
                {pf.converged && (
                  <ul className="check-list">
                    <li>
                      {t("export.vRange", {
                        min: Math.round((pf.vm_min_pu ?? 1) * V_BASE),
                        max: Math.round((pf.vm_max_pu ?? 1) * V_BASE),
                      })}
                    </li>
                    {pf.max_line_loading != null && (
                      <li>{t("export.lineLoad", { v: pf.max_line_loading })}</li>
                    )}
                    {pf.trafo_utilization != null && (
                      <li>{t("export.trafoLoad", { v: pf.trafo_utilization })}</li>
                    )}
                  </ul>
                )}
                {!pf.converged && pf.error && <div className="sp-note">{pf.error}</div>}
              </>
            )}
          </div>
        );
      })}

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
