"""gridedit backend: a thin FastAPI service for the interactive grid editor.

Endpoints (grown milestone by milestone):
- ``GET /osm?s=&w=&n=&e=``  — streets + buildings for the chosen area
  (Overpass, cached). The frontend snaps drawn cables to these streets.
- ``POST /check``  — gridformat E-Check + one-shot pandapower peak solve.
- ``POST /export`` — write the gridformat JSON into netzsim's user-grids folder.
"""
from __future__ import annotations

import logging

import httpx
from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from .gridcheck import export_grid, run_check
from .osm import BboxTooLarge, fetch_area

log = logging.getLogger("gridedit.api")

app = FastAPI(title="gridedit", version="0.1.0")
app.add_middleware(CORSMiddleware, allow_origins=["*"],
                   allow_methods=["*"], allow_headers=["*"])


@app.get("/health")
def health():
    return {"status": "ok"}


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


@app.post("/check")
def check(doc: dict = Body(...)):
    """Structural E-Check + peak-load power flow for a gridformat document."""
    try:
        return run_check(doc)
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(422, f"not a valid gridformat grid: {exc!r}")


@app.post("/export")
def export(doc: dict = Body(...), filename: str | None = Query(None)):
    """Save the gridformat document into the user-grids folder (overwrites)."""
    try:
        return export_grid(doc, filename)
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(422, f"not a valid gridformat grid: {exc!r}")
