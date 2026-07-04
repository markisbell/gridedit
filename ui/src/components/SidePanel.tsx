import { useTranslation } from "react-i18next";
import {
  DEFAULT_HV_TRAFO, DEFAULT_TRAFO, HV_KV, HV_TRAFO_MVA, MAIN_CABLES,
  MV_KV_OPTIONS, MV_LINES, SERVICE_CABLES, TRAFO_KVA, layerOf,
  type ConsumerType, type GenType, type GridAction, type GridState, type Selection,
} from "../model";

/** Config panel for the selected element: transformer rating for the station,
 *  cable type / parallel count for a line (service drops additionally carry
 *  the house's peak load), house count + demote for a cabinet. */
export default function SidePanel({ grid, selection, dispatch, onClose }: {
  grid: GridState;
  selection: Selection;
  dispatch: (a: GridAction) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  if (selection.kind === "station") {
    const node = grid.nodes[selection.id];
    if (!node || node.kind !== "station") return null;
    const trafo = node.trafo ?? DEFAULT_TRAFO;
    const locked = grid.lines.some((l) => l.from === node.id || l.to === node.id);
    return (
      <div className="sidepanel">
        <div className="sp-head">
          <b>{t("panel.station")}</b>
          <button className="sp-close" onClick={onClose}>×</button>
        </div>
        <label>
          {t("panel.rating")}
          <select value={trafo.sKva}
                  onChange={(e) => dispatch({ type: "setTrafo", nodeId: node.id, sKva: +e.target.value })}>
            {TRAFO_KVA.map((v) => <option key={v} value={v}>{v} kVA</option>)}
          </select>
        </label>
        <label>
          {t("panel.hv")}
          <select value={trafo.hvKv}
                  onChange={(e) => dispatch({ type: "setTrafo", nodeId: node.id, hvKv: +e.target.value })}>
            {HV_KV.map((v) => <option key={v} value={v}>{v} kV / 0,4 kV</option>)}
          </select>
        </label>
        <button className="danger" disabled={locked}
                onClick={() => { dispatch({ type: "deleteStation", nodeId: node.id }); onClose(); }}>
          {t("panel.delete")}
        </button>
        {locked && <div className="sp-note">{t("panel.deleteStationHint")}</div>}
      </div>
    );
  }

  if (selection.kind === "multi") {
    const byKind: Record<string, number> = {};
    for (const id of selection.nodeIds) {
      const nd = grid.nodes[id];
      if (nd) byKind[nd.kind] = (byKind[nd.kind] ?? 0) + 1;
    }
    const mvCount = (byKind.hvstation ?? 0) + (byKind.consumer ?? 0) + (byKind.gen ?? 0);
    return (
      <div className="sidepanel">
        <div className="sp-head">
          <b>{t("panel.multi")}</b>
          <button className="sp-close" onClick={onClose}>×</button>
        </div>
        <div className="sp-note">
          {t("panel.multiCounts", {
            lines: selection.lineIds.length, cabinets: byKind.cabinet ?? 0,
            houses: byKind.house ?? 0, junctions: byKind.junction ?? 0,
            stations: byKind.station ?? 0, mv: mvCount,
          })}
        </div>
        <div className="sp-note">{t("panel.multiNote")}</div>
        <button className="danger"
                onClick={() => {
                  dispatch({ type: "deleteMany", nodeIds: selection.nodeIds, lineIds: selection.lineIds });
                  onClose();
                }}>
          {t("panel.delete")}
        </button>
      </div>
    );
  }

  if (selection.kind === "node") {
    const node = grid.nodes[selection.id];
    if (!node) return null;
    const locked = grid.lines.some((l) => l.from === node.id || l.to === node.id);
    const del = (
      <>
        <button className="danger" disabled={locked}
                onClick={() => { dispatch({ type: "deleteNode", nodeId: node.id }); onClose(); }}>
          {t("panel.delete")}
        </button>
        {locked && <div className="sp-note">{t("panel.deleteNodeHint")}</div>}
      </>
    );
    if (node.kind === "hvstation") {
      const hv = node.hvTrafo ?? DEFAULT_HV_TRAFO;
      return (
        <div className="sidepanel">
          <div className="sp-head">
            <b>{t("panel.hvstation")}</b>
            <button className="sp-close" onClick={onClose}>×</button>
          </div>
          <label>
            {t("panel.hvRating")}
            <select value={hv.snMva}
                    onChange={(e) => dispatch({ type: "setHvTrafo", nodeId: node.id, snMva: +e.target.value })}>
              {HV_TRAFO_MVA.map((v) => <option key={v} value={v}>{v} MVA</option>)}
            </select>
          </label>
          <label>
            {t("panel.mvVoltage")}
            <select value={hv.mvKv}
                    onChange={(e) => dispatch({ type: "setHvTrafo", nodeId: node.id, mvKv: +e.target.value })}>
              {MV_KV_OPTIONS.map((v) => <option key={v} value={v}>110 kV / {v} kV</option>)}
            </select>
          </label>
          {del}
        </div>
      );
    }
    if (node.kind === "consumer" && node.consumer) {
      return (
        <div className="sidepanel">
          <div className="sp-head">
            <b>{t("panel.consumer")}</b>
            <button className="sp-close" onClick={onClose}>×</button>
          </div>
          <label>
            {t("panel.ctype")}
            <select value={node.consumer.ctype}
                    onChange={(e) => dispatch({ type: "setConsumer", nodeId: node.id, ctype: e.target.value as ConsumerType })}>
              <option value="mall">{t("panel.ctypeMall")}</option>
              <option value="charge">{t("panel.ctypeCharge")}</option>
            </select>
          </label>
          <label>
            {t("panel.power")}
            <input type="number" min={50} max={1000} step={10} value={node.consumer.kw}
                   onChange={(e) => {
                     const v = parseFloat(e.target.value);
                     if (Number.isFinite(v) && v > 0) {
                       dispatch({ type: "setConsumer", nodeId: node.id, kw: v });
                     }
                   }} />
          </label>
          {del}
        </div>
      );
    }
    if (node.kind === "gen" && node.gen) {
      return (
        <div className="sidepanel">
          <div className="sp-head">
            <b>{t("panel.gen")}</b>
            <button className="sp-close" onClick={onClose}>×</button>
          </div>
          <label>
            {t("panel.ctype")}
            <select value={node.gen.gtype}
                    onChange={(e) => dispatch({ type: "setGen", nodeId: node.id, gtype: e.target.value as GenType })}>
              <option value="wind">{t("panel.gtypeWind")}</option>
              <option value="biogas">{t("panel.gtypeBiogas")}</option>
              <option value="pv">{t("panel.gtypePv")}</option>
            </select>
          </label>
          <label>
            {t("panel.power")}
            <input type="number" min={50} max={10000} step={50} value={node.gen.kw}
                   onChange={(e) => {
                     const v = parseFloat(e.target.value);
                     if (Number.isFinite(v) && v > 0) {
                       dispatch({ type: "setGen", nodeId: node.id, kw: v });
                     }
                   }} />
          </label>
          {del}
        </div>
      );
    }
    return null;
  }

  if (selection.kind === "cabinet") {
    const node = grid.nodes[selection.id];
    if (!node || node.kind !== "cabinet") return null;
    const services = grid.lines.filter(
      (l) => l.role === "service" && (l.from === node.id || l.to === node.id));
    return (
      <div className="sidepanel">
        <div className="sp-head">
          <b>{t("panel.cabinet")}</b>
          <button className="sp-close" onClick={onClose}>×</button>
        </div>
        <div className="sp-row">
          <span>{t("panel.houses")}</span>
          <span>{services.length}</span>
        </div>
        <button className="danger" disabled={services.length > 0}
                onClick={() => { dispatch({ type: "demoteCabinet", nodeId: node.id }); onClose(); }}>
          {t("panel.delete")}
        </button>
        {services.length > 0 && <div className="sp-note">{t("panel.deleteCabinetHint")}</div>}
      </div>
    );
  }

  const line = grid.lines.find((l) => l.id === selection.id);
  if (!line) return null;
  const isService = line.role === "service";
  const isMv = layerOf(line) === "mv";
  const catalog = isMv ? MV_LINES : isService ? SERVICE_CABLES : MAIN_CABLES;
  const house = isService ? grid.nodes[line.to] : undefined;
  return (
    <div className="sidepanel">
      <div className="sp-head">
        <b>{t(isMv ? "panel.mvLine" : isService ? "panel.service" : "panel.line")}</b>
        <button className="sp-close" onClick={onClose}>×</button>
      </div>
      <label>
        {t("panel.cable")}
        <select value={line.cable}
                onChange={(e) => dispatch({ type: "setCable", id: line.id, cable: e.target.value })}>
          {catalog.map((c) => (
            <option key={c.type} value={c.type}>
              {c.type} · {Math.round(c.imax * 1000)} A
            </option>
          ))}
        </select>
      </label>
      {!isService && !isMv && (
        <label>
          {t("panel.parallel")}
          <select value={line.parallel}
                  onChange={(e) => dispatch({ type: "setCable", id: line.id, parallel: +e.target.value })}>
            {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}×</option>)}
          </select>
        </label>
      )}
      {house && (
        <label>
          {t("panel.peak")}
          <input type="number" min={0.1} max={100} step={0.1} value={house.peakKw ?? 0}
                 onChange={(e) => {
                   const v = parseFloat(e.target.value);
                   if (Number.isFinite(v) && v > 0) {
                     dispatch({ type: "setHousePeak", nodeId: house.id, peakKw: v });
                   }
                 }} />
        </label>
      )}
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
