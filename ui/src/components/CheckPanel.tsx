import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type CheckResult } from "../api";
import { toGridformatDocs } from "../export";
import type { GridState } from "../model";

const V_BASE = 230; // display phase voltage like netzsim, not p.u.

/** Plausibilität prüfen: runs the structural E-Check + peak power flow on the
 *  backend as soon as the panel opens — one report per station part. */
export default function CheckPanel({ grid, onClose }: {
  grid: GridState;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(true);
  const [results, setResults] = useState<{ name: string; result: CheckResult }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [hasMv, setHasMv] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const split = toGridformatDocs(grid, "netz");
        if (!cancelled) setHasMv(split.hasMv);
        const out: { name: string; result: CheckResult }[] = [];
        for (const doc of split.docs) {
          out.push({ name: doc.name, result: await api.check(doc) });
        }
        if (!cancelled) setResults(out);
      } catch (e) {
        if (!cancelled) setError(t("export.failed", { msg: String(e) }));
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const multi = results.length > 1;
  return (
    <div className="sidepanel export-panel">
      <div className="sp-head">
        <b>{t("tool.check")}</b>
        <button className="sp-close" onClick={onClose}>×</button>
      </div>
      {busy && <div className="sp-note">{t("export.checking")}</div>}
      {hasMv && <div className="sp-note">{t("export.mvNote")}</div>}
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
      {error && <div className="sp-note bad">{error}</div>}
    </div>
  );
}
