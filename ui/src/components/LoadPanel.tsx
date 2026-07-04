import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type ExportListItem } from "../api";

/** Laden: reopen an already exported gridformat grid — from the saved-exports
 *  folder (what "In netzsim speichern" wrote) or any local JSON file. The
 *  loaded grid MERGES into the current drawing, so a multi-station export
 *  reassembles from its per-station files. */
export default function LoadPanel({ onLoad, onClose }: {
  onLoad: (doc: unknown, sourceName: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [items, setItems] = useState<ExportListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    api.exportsList()
      .then((r) => setItems(r.exports))
      .catch((e) => { setItems([]); setError(String(e)); });
  }, []);

  const loadSaved = async (it: ExportListItem) => {
    setError(null);
    try {
      const doc = await api.exportsGet(it.filename);
      if (await onLoad(doc, it.name)) onClose();
    } catch (e) {
      setError(String(e));
    }
  };

  const loadFile = async (f: File) => {
    setError(null);
    try {
      const doc = JSON.parse(await f.text());
      if (await onLoad(doc, f.name)) onClose();
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div className="sidepanel">
      <div className="sp-head">
        <b>{t("tool.load")}</b>
        <button className="sp-close" onClick={onClose}>×</button>
      </div>
      <div className="sp-note">{t("load.saved")}</div>
      {items === null && <div className="sp-note">…</div>}
      {items !== null && items.length === 0 && <div className="sp-note">{t("load.empty")}</div>}
      {items !== null && items.length > 0 && (
        <div className="load-list">
          {items.map((it) => (
            <button key={it.filename} onClick={() => loadSaved(it)}>
              {it.name}
              <span className="muted">
                {it.mv ? ` · MS · ${it.buses}⚬ · ${it.houses}▾` : ` · ${it.buses}⚬ · ${it.houses}⌂`}
              </span>
            </button>
          ))}
        </div>
      )}
      <button onClick={() => fileRef.current?.click()}>{t("load.file")}</button>
      <input ref={fileRef} type="file" accept=".json,application/json" hidden
             onChange={(e) => {
               const f = e.target.files?.[0];
               if (f) loadFile(f);
               e.target.value = "";
             }} />
      {error && <div className="sp-note bad">{error}</div>}
    </div>
  );
}
