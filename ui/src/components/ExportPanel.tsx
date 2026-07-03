import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type CheckResult, type ExportResult } from "../api";
import { downloadGrid, toGridformat } from "../export";
import type { GridState } from "../model";

const V_BASE = 230; // display phase voltage like netzsim, not p.u.

/** Prüfen & Export: name the grid, run the structural E-Check + peak power
 *  flow on the backend, download the gridformat JSON, or save it straight
 *  into netzsim's user-grids catalog. */
export default function ExportPanel({ grid, onClose }: {
  grid: GridState;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("mein-netz");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  const [saved, setSaved] = useState<ExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const doc = () => toGridformat(grid, name.trim() || "mein-netz");

  const runCheck = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.check(doc()));
    } catch (e) {
      setError(t("export.failed", { msg: String(e) }));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      setSaved(await api.exportGrid(doc()));
    } catch (e) {
      setError(t("export.failed", { msg: String(e) }));
    } finally {
      setBusy(false);
    }
  };

  const pf = result?.powerflow;
  return (
    <div className="sidepanel export-panel">
      <div className="sp-head">
        <b>{t("tool.export")}</b>
        <button className="sp-close" onClick={onClose}>×</button>
      </div>
      <label>
        {t("export.name")}
        <input value={name} onChange={(e) => { setName(e.target.value); setSaved(null); }} />
      </label>

      <button onClick={runCheck} disabled={busy}>
        {busy ? t("export.checking") : t("export.check")}
      </button>

      {result && (
        <div className="check-report">
          <div className="sp-row">
            <span>{t("export.echeck")}</span>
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
      )}

      <button onClick={() => downloadGrid(doc(), name.trim() || "mein-netz")}>
        {t("export.download")}
      </button>
      <button className="primary" onClick={save} disabled={busy}>
        {t("export.save")}
      </button>
      {saved && <div className="sp-note ok">{t("export.saved", { id: saved.id })}</div>}
      {error && <div className="sp-note bad">{error}</div>}
    </div>
  );
}
