import { useTranslation } from "react-i18next";
import { HV_KV, MAIN_CABLES, TRAFO_KVA, type GridAction, type GridState, type Selection } from "../model";

/** Config panel for the selected element: transformer rating for the station,
 *  cable type / parallel count for a line — the "standard sets" of M3. */
export default function SidePanel({ grid, selection, dispatch, onClose }: {
  grid: GridState;
  selection: Selection;
  dispatch: (a: GridAction) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  if (selection.kind === "station") {
    if (!grid.stationId) return null;
    const locked = grid.lines.length > 0;
    return (
      <div className="sidepanel">
        <div className="sp-head">
          <b>{t("panel.station")}</b>
          <button className="sp-close" onClick={onClose}>×</button>
        </div>
        <label>
          {t("panel.rating")}
          <select value={grid.trafo.sKva}
                  onChange={(e) => dispatch({ type: "setTrafo", sKva: +e.target.value })}>
            {TRAFO_KVA.map((v) => <option key={v} value={v}>{v} kVA</option>)}
          </select>
        </label>
        <label>
          {t("panel.hv")}
          <select value={grid.trafo.hvKv}
                  onChange={(e) => dispatch({ type: "setTrafo", hvKv: +e.target.value })}>
            {HV_KV.map((v) => <option key={v} value={v}>{v} kV / 0,4 kV</option>)}
          </select>
        </label>
        <button className="danger" disabled={locked}
                onClick={() => { dispatch({ type: "deleteStation" }); onClose(); }}>
          {t("panel.delete")}
        </button>
        {locked && <div className="sp-note">{t("panel.deleteStationHint")}</div>}
      </div>
    );
  }

  const line = grid.lines.find((l) => l.id === selection.id);
  if (!line) return null;
  return (
    <div className="sidepanel">
      <div className="sp-head">
        <b>{t("panel.line")}</b>
        <button className="sp-close" onClick={onClose}>×</button>
      </div>
      <label>
        {t("panel.cable")}
        <select value={line.cable}
                onChange={(e) => dispatch({ type: "setCable", id: line.id, cable: e.target.value })}>
          {MAIN_CABLES.map((c) => (
            <option key={c.type} value={c.type}>
              {c.type} · {Math.round(c.imax * 1000)} A
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("panel.parallel")}
        <select value={line.parallel}
                onChange={(e) => dispatch({ type: "setCable", id: line.id, parallel: +e.target.value })}>
          {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}×</option>)}
        </select>
      </label>
      <div className="sp-row">
        <span>{t("panel.length")}</span>
        <span>{Math.round(line.lengthM)} m</span>
      </div>
      <button className="danger"
              onClick={() => { dispatch({ type: "deleteLine", id: line.id }); onClose(); }}>
        {t("panel.delete")}
      </button>
    </div>
  );
}
