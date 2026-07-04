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
    slug = slugify(filename or doc.get("name") or "netz")
    out = export_dir()
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"{slug}.json"
    path.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8")
    return {"saved": str(path), "id": f"user_{slug}", "filename": path.name,
            "echeck_ok": rep.ok}
