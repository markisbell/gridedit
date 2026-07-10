"""gridedit backend: a thin FastAPI service for the interactive grid editor.

Endpoints (grown milestone by milestone):
- ``GET /osm?s=&w=&n=&e=``  — streets + buildings for the chosen area
  (Overpass, cached). The frontend snaps drawn cables to these streets.
- ``POST /check``  — gridformat E-Check + one-shot pandapower peak solve.
- ``POST /export`` — write the gridformat JSON into netzsim's user-grids folder.
"""
from __future__ import annotations

import json
import logging
import re

import httpx
from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from gridgen.cables import MAIN_CATALOG, SERVICE_CATALOG

from .gridcheck import export_dir, export_grid, export_grid_mv, run_check, run_check_mv
from .osm import BboxTooLarge, fetch_area, geocode

log = logging.getLogger("gridedit.api")

app = FastAPI(title="gridedit", version="0.1.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"],
                   allow_methods=["*"], allow_headers=["*"])


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/catalogs")
def catalogs():
    """The LV cable catalogs, straight from gridgen (the single source of
    truth) — the editor refreshes its built-in seed from this at startup,
    so a gridgen catalog change propagates without touching the UI code."""
    return {"main": MAIN_CATALOG, "service": SERVICE_CATALOG}


@app.get("/osm")
def osm(s: float = Query(...), w: float = Query(...),
        n: float = Query(...), e: float = Query(...)):
    """Streets + buildings for the bbox (south, west, north, east)."""
    try:
        return fetch_area(s, w, n, e)
    except BboxTooLarge as exc:
        raise HTTPException(422, str(exc))
    except httpx.HTTPError as exc:
        raise HTTPException(502, f"Overpass request failed: {exc}")
    except (ValueError, KeyError) as exc:
        # an OVERLOADED Overpass may answer 200 with a truncated/HTML body —
        # that parse failure is an upstream problem, not a server bug (502,
        # not a bare 500, so the editor shows a retryable error)
        raise HTTPException(502, f"Overpass returned an unusable response: {exc!r}")


@app.get("/geocode")
def geocode_place(q: str = Query(..., min_length=2, max_length=120)):
    """Place-name search (Nominatim proxy, cached) for the map's search box."""
    try:
        return {"hits": geocode(q)}
    except httpx.HTTPError as exc:
        raise HTTPException(502, f"geocoding failed: {exc}")


@app.post("/check")
def check(doc: dict = Body(...)):
    """Structural E-Check + peak-load power flow for a gridformat document."""
    try:
        return run_check(doc)
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(422, f"not a valid gridformat grid: {exc!r}")


@app.post("/check-mv")
def check_mv(doc: dict = Body(...)):
    """Structural check + peak power flow for an MV-layer document
    (110-kV feed + standard HV/MV transformer modelled explicitly)."""
    try:
        return run_check_mv(doc)
    except (KeyError, TypeError, ValueError, IndexError) as exc:
        raise HTTPException(422, f"not a valid MV document: {exc!r}")


@app.post("/export")
def export(doc: dict = Body(...), filename: str | None = Query(None)):
    """Save the gridformat document into the user-grids folder (overwrites)."""
    try:
        return export_grid(doc, filename)
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(422, f"not a valid gridformat grid: {exc!r}")


@app.post("/export-mv")
def export_mv(doc: dict = Body(...), filename: str | None = Query(None)):
    """Save an MV-layer document (format 'gridedit-mv') into the same folder."""
    try:
        return export_grid_mv(doc, filename)
    except (KeyError, TypeError, ValueError, IndexError) as exc:
        raise HTTPException(422, f"not a valid MV document: {exc!r}")


@app.get("/exports")
def exports_list():
    """Saved exports (the user-grids folder) — reopenable in the editor."""
    out = []
    d = export_dir()
    if d.is_dir():
        for f in sorted(d.glob("*.json")):
            try:
                doc = json.loads(f.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                continue
            mv = doc.get("format") == "gridedit-mv"
            buses = doc.get("buses", [])
            out.append({"filename": f.name, "name": doc.get("name", f.stem),
                        "buses": len(buses), "mv": mv,
                        "houses": (sum(1 for b in buses if b.get("p_kw"))
                                   if mv else len(doc.get("loads", [])))})
    return {"exports": out}


@app.get("/exports/{filename}")
def exports_get(filename: str):
    """One saved gridformat document, for loading back into the editor."""
    if not re.fullmatch(r"[A-Za-z0-9_-]+(\.json)?", filename):
        raise HTTPException(422, "invalid filename")
    path = export_dir() / (filename if filename.endswith(".json") else f"{filename}.json")
    if not path.is_file():
        raise HTTPException(404, f"no export '{filename}'")
    return json.loads(path.read_text(encoding="utf-8"))
