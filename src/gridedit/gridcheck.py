"""Prüfen & Export: validate an editor-built grid and hand it to netzsim.

Two layers, mirroring how gridgen self-validates its generated grids:

* the structural **E-Check** from the sibling ``gridformat`` package (slack,
  connectivity, consumers-on-cabinets, cable sanity, ...), power-flow-free;
* an optional one-shot **pandapower** solve at coincident peak load (worst
  case): voltage band, max line loading, and the analytic transformer
  utilisation against the chosen rating. Skipped gracefully when pandapower
  is not installed (``pip install -e ".[check]"``).

Export writes the gridformat JSON into a *user grids* folder that netzsim's
catalog scans (default: the sibling repo's ``data/user_grids``).
"""
from __future__ import annotations

import json
import math
import os
import re
import unicodedata
from pathlib import Path

from gridformat import check_grid
from gridformat.model import Grid

_PF = 0.95                      # assumed load power factor for the peak solve
_TAN_PHI = math.tan(math.acos(_PF))


def run_check(doc: dict) -> dict:
    """Structural E-Check + (if available) peak-load power flow for ``doc``."""
    grid = Grid.from_dict(doc)
    rep = check_grid(grid, character=doc.get("character"))
    return {
        "echeck": {
            "ok": rep.ok,
            "checks": [{"name": c.name, "ok": c.ok, "detail": c.detail}
                       for c in rep.checks],
        },
        "powerflow": _peak_powerflow(grid, doc),
    }


def _peak_powerflow(grid: Grid, doc: dict) -> dict:
    try:
        import pandapower as pp
    except ImportError:
        return {"available": False}

    net = pp.create_empty_network(f_hz=50.0)
    for b in grid.buses:
        pp.create_bus(net, vn_kv=b.vn_kv, name=b.name)
    for line in grid.lines:
        pp.create_line_from_parameters(
            net, line.from_bus, line.to_bus,
            length_km=max(line.length_km, 1e-4),
            r_ohm_per_km=line.r_ohm_per_km, x_ohm_per_km=line.x_ohm_per_km,
            c_nf_per_km=line.c_nf_per_km, max_i_ka=line.max_i_ka or 0.1,
            parallel=line.parallel, in_service=line.closed)
    for ld in grid.loads:
        pp.create_load(net, ld.bus, p_mw=ld.peak_mw,
                       q_mvar=ld.peak_mw * _TAN_PHI)
    pp.create_ext_grid(net, grid.slack_bus, vm_pu=1.0)

    try:
        pp.runpp(net)
    except Exception as exc:                        # non-convergence etc.
        return {"available": True, "converged": False, "error": str(exc)}

    p_slack = float(net.res_ext_grid.p_mw.sum())
    q_slack = float(net.res_ext_grid.q_mvar.sum())
    s_slack_kva = math.hypot(p_slack, q_slack) * 1000.0
    sn_kva = float((doc.get("trafo") or {}).get("sn_kva") or 0.0)
    return {
        "available": True,
        "converged": bool(net.converged),
        "vm_min_pu": round(float(net.res_bus.vm_pu.min()), 4),
        "vm_max_pu": round(float(net.res_bus.vm_pu.max()), 4),
        "max_line_loading": (round(float(net.res_line.loading_percent.max()), 1)
                             if len(net.line) else None),
        "total_peak_mw": round(float(net.res_load.p_mw.sum()) if len(net.load) else 0.0, 4),
        "trafo_utilization": (round(s_slack_kva / sn_kva * 100.0, 1)
                              if sn_kva > 0 else None),
    }


def run_check_mv(doc: dict) -> dict:
    """Structural check + peak power flow for an MV-layer document from the
    editor (custom shape — gridformat has no MV representation yet):

    ``{name, mv_kv, slack, buses: [{name, kind: uw|station|consumer|gen|
    junction, geo, sn_mva?, p_kw?, gen_kw?}], lines: [{from, to, length_km,
    r_ohm_per_km, x_ohm_per_km, c_nf_per_km, max_i_ka, type}]}``

    The solve models the full 110-kV feed: ext_grid -> standard HV/MV
    transformer (pandapower std unit) -> the drawn MV net. Loads are the
    consumers and MV/LV stations (their LV demand), generation injects as
    sgen — reverse power flow through the Umspannwerk is expected with wind.
    """
    buses = doc.get("buses", [])
    lines = doc.get("lines", [])
    nb = len(buses)
    slack = int(doc.get("slack", 0))
    checks = []

    uw = [i for i, b in enumerate(buses) if b.get("kind") == "uw"]
    ok_slack = len(uw) == 1 and 0 <= slack < nb and buses[slack].get("kind") == "uw"
    checks.append({"name": "slack (Umspannwerk)", "ok": ok_slack,
                   "detail": "" if ok_slack else f"{len(uw)} Umspannwerke im Teilnetz"})

    adj: dict = {}
    for l in lines:
        adj.setdefault(l["from"], []).append(l["to"])
        adj.setdefault(l["to"], []).append(l["from"])
    reached, stack = set(), [slack] if 0 <= slack < nb else []
    while stack:
        u = stack.pop()
        if u in reached:
            continue
        reached.add(u)
        stack.extend(adj.get(u, ()))
    ok_conn = len(reached) == nb
    checks.append({"name": "connected", "ok": ok_conn,
                   "detail": "" if ok_conn else f"{nb - len(reached)} Knoten ohne Verbindung zum UW"})

    bad_p = [i for i, l in enumerate(lines)
             if not (l.get("length_km", 0) > 0 and l.get("r_ohm_per_km", -1) >= 0
                     and l.get("x_ohm_per_km", -1) >= 0 and l.get("max_i_ka", 0) > 0)]
    checks.append({"name": "line parameters", "ok": not bad_p,
                   "detail": "" if not bad_p else f"{len(bad_p)} Leitung(en) mit unplausiblen Werten"})

    n_load = sum(1 for b in buses if b.get("p_kw"))
    n_gen = sum(1 for b in buses if b.get("gen_kw"))
    checks.append({"name": "loads/generation attached", "ok": n_load + n_gen > 0,
                   "detail": "" if n_load + n_gen else "weder Lasten noch Erzeuger angeschlossen"})

    out = {"echeck": {"ok": all(c["ok"] for c in checks), "checks": checks}}
    out["powerflow"] = _peak_powerflow_mv(doc) if ok_slack and ok_conn else {"available": False}
    return out


def _peak_powerflow_mv(doc: dict) -> dict:
    try:
        import pandapower as pp
    except ImportError:
        return {"available": False}

    buses = doc["buses"]
    lines = doc.get("lines", [])
    mv_kv = float(doc.get("mv_kv", 20))
    slack = int(doc.get("slack", 0))
    sn_mva = float(buses[slack].get("sn_mva", 40))

    net = pp.create_empty_network(f_hz=50.0)
    b_hv = pp.create_bus(net, vn_kv=110.0, name="HV")
    pp.create_ext_grid(net, b_hv, vm_pu=1.0)
    idx = [pp.create_bus(net, vn_kv=mv_kv, name=b.get("name", f"B{i}"))
           for i, b in enumerate(buses)]
    std = f"{sn_mva:g} MVA 110/{int(mv_kv)} kV"
    pp.create_transformer(net, b_hv, idx[slack], std_type=std, name="UW")
    for l in lines:
        pp.create_line_from_parameters(
            net, idx[l["from"]], idx[l["to"]],
            length_km=max(float(l["length_km"]), 1e-4),
            r_ohm_per_km=float(l["r_ohm_per_km"]), x_ohm_per_km=float(l["x_ohm_per_km"]),
            c_nf_per_km=float(l.get("c_nf_per_km", 0.0)),
            max_i_ka=float(l.get("max_i_ka", 0.3)) or 0.3)
    for i, b in enumerate(buses):
        if b.get("p_kw"):
            p = float(b["p_kw"]) / 1000.0
            pp.create_load(net, idx[i], p_mw=p, q_mvar=p * _TAN_PHI)
        if b.get("gen_kw"):
            pp.create_sgen(net, idx[i], p_mw=float(b["gen_kw"]) / 1000.0, q_mvar=0.0)

    try:
        pp.runpp(net)
    except Exception as exc:
        return {"available": True, "converged": False, "error": str(exc)}

    return {
        "available": True,
        "converged": bool(net.converged),
        "vm_min_pu": round(float(net.res_bus.vm_pu[1:].min()), 4),
        "vm_max_pu": round(float(net.res_bus.vm_pu[1:].max()), 4),
        "max_line_loading": (round(float(net.res_line.loading_percent.max()), 1)
                             if len(net.line) else None),
        "total_peak_mw": round(float(net.res_load.p_mw.sum()) if len(net.load) else 0.0, 4),
        "total_gen_mw": round(float(net.res_sgen.p_mw.sum()) if len(net.sgen) else 0.0, 4),
        "trafo_utilization": round(float(net.res_trafo.loading_percent.max()), 1),
    }


def slugify(name: str) -> str:
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    s = re.sub(r"[^a-zA-Z0-9_-]+", "-", s).strip("-").lower()
    return s or "netz"


def export_dir() -> Path:
    """Where exported grids land. ``GRIDEDIT_EXPORT_DIR`` wins; otherwise the
    sibling netzsim repo's ``data/user_grids`` (the folder its catalog scans),
    falling back to ``./exports`` when netzsim is not checked out next door."""
    env = os.environ.get("GRIDEDIT_EXPORT_DIR")
    if env:
        return Path(env)
    netzsim_data = Path(__file__).resolve().parents[3] / "EchtzeitNetzSimulator" / "data"
    if netzsim_data.is_dir():
        return netzsim_data / "user_grids"
    return Path("./exports")


def export_grid(doc: dict, filename: str | None = None) -> dict:
    """Validate ``doc`` parses as gridformat, stamp the E-Check verdict into
    the file (educational grids MAY fail advisory rules — they stay loadable,
    but consumers can flag them), then write it. Same name overwrites —
    iterating on a drawing keeps one file."""
    grid = Grid.from_dict(doc)                       # raises on malformed input
    rep = check_grid(grid, character=doc.get("character"))
    doc = dict(doc, echeck={"ok": rep.ok, "failures": [c.name for c in rep.failures]})
    return _write_export(doc, filename)


def export_grid_mv(doc: dict, filename: str | None = None) -> dict:
    """Export an MV-layer document (``format: "gridedit-mv"``): run the MV
    structural check, stamp the verdict, write into the same user-grids
    folder. netzsim's catalog dispatches on the ``format`` marker."""
    if doc.get("format") != "gridedit-mv":
        raise ValueError("missing format='gridedit-mv'")
    rep = run_check_mv(doc)["echeck"]
    # ``lv_ref`` arrives as the LV export's RAW display name — the backend
    # owns the filename slugs, so it is normalized HERE (the editor mirrors
    # no slug logic). slugify is idempotent: already-slugged values from
    # older clients pass through unchanged.
    buses = [dict(b, lv_ref=slugify(str(b["lv_ref"]))) if b.get("lv_ref") else b
             for b in doc.get("buses", [])]
    doc = dict(doc, buses=buses,
               echeck={"ok": rep["ok"],
                       "failures": [c["name"] for c in rep["checks"] if not c["ok"]]})
    return _write_export(doc, filename)


def _write_export(doc: dict, filename: str | None) -> dict:
    slug = slugify(filename or doc.get("name") or "netz")
    out = export_dir()
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"{slug}.json"
    path.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
    return {"saved": str(path), "id": f"user_{slug}", "filename": path.name,
            "echeck_ok": doc["echeck"]["ok"]}
