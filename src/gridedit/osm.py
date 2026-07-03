"""OpenStreetMap data for the editor: streets + buildings for a bbox.

The editor needs two layers per chosen area: the walkable/drivable street
graph (for snapping drawn cables) and building footprints (for house
connections). Both come from the Overpass API as plain JSON — no osmnx, no
geopandas. Responses are cached on disk per rounded bbox, because Overpass
rate-limits and an editing session re-fetches the same area often.

The reply is pre-digested for the frontend:
- ``streets``: [{id, nodes: [[lon, lat], ...]}] — one polyline per way,
- ``buildings``: [{id, center: [lon, lat], outline: [[lon, lat], ...]}].
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import httpx

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
MAX_BBOX_DEG2 = 0.001            # ~ 3 km² at German latitudes: keep areas small

_QUERY = """
[out:json][timeout:25];
(
  way["highway"~"^(residential|living_street|service|unclassified|tertiary|secondary|primary|footway|path|track)$"]({s},{w},{n},{e});
  way["building"]({s},{w},{n},{e});
);
out body geom;
"""


class BboxTooLarge(ValueError):
    pass


def _cache_key(s: float, w: float, n: float, e: float) -> str:
    raw = f"{s:.5f},{w:.5f},{n:.5f},{e:.5f}"
    return hashlib.sha1(raw.encode()).hexdigest()[:16]


def fetch_area(s: float, w: float, n: float, e: float,
               cache_dir: str | Path = "./cache/osm") -> dict[str, Any]:
    """Streets + buildings for the bbox (south, west, north, east), cached."""
    if (n - s) * (e - w) > MAX_BBOX_DEG2:
        raise BboxTooLarge(
            f"bbox is {(n - s) * (e - w):.5f} deg² — choose a smaller area "
            f"(limit {MAX_BBOX_DEG2} ≈ a village)")
    cache = Path(cache_dir) / f"{_cache_key(s, w, n, e)}.json"
    if cache.exists():
        return json.loads(cache.read_text(encoding="utf-8"))

    # Overpass' usage policy rejects anonymous clients (406) — identify ourselves.
    r = httpx.post(OVERPASS_URL, data={"data": _QUERY.format(s=s, w=w, n=n, e=e)},
                   headers={"User-Agent": "gridedit/0.1 (educational LV-grid editor)"},
                   timeout=60.0)
    r.raise_for_status()
    raw = r.json()

    streets: list[dict[str, Any]] = []
    buildings: list[dict[str, Any]] = []
    for el in raw.get("elements", []):
        if el.get("type") != "way" or "geometry" not in el:
            continue
        pts = [[round(g["lon"], 7), round(g["lat"], 7)] for g in el["geometry"]]
        if "building" in el.get("tags", {}):
            lon = sum(p[0] for p in pts) / len(pts)
            lat = sum(p[1] for p in pts) / len(pts)
            buildings.append({"id": el["id"], "center": [round(lon, 7), round(lat, 7)],
                              "outline": pts})
        else:
            streets.append({"id": el["id"], "nodes": pts})

    out = {"bbox": [s, w, n, e], "streets": streets, "buildings": buildings}
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(out), encoding="utf-8")
    return out
