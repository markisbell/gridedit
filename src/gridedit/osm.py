"""OpenStreetMap data for the editor: streets, buildings and existing power
infrastructure for a bbox.

The editor needs two layers per chosen area: the walkable/drivable street
graph (for snapping drawn cables) and building footprints (for house
connections). Additionally, OSM's mapped power infrastructure (``power=line/
minor_line`` overhead runs, poles/towers, substations and transformer
towers) is fetched as a read-only REFERENCE overlay — where the community
has mapped the real grid, students can trace it instead of inventing one.
Everything comes from the Overpass API as plain JSON — no osmnx, no
geopandas. Responses are cached on disk per rounded bbox, because Overpass
rate-limits and an editing session re-fetches the same area often.

The reply is pre-digested for the frontend:
- ``streets``: [{id, nodes: [[lon, lat], ...]}] — one polyline per way,
- ``buildings``: [{id, center: [lon, lat], outline: [[lon, lat], ...]}],
- ``power``: {lines: [{id, kind: line|minor_line, nodes, voltage?}],
  stations: [{id, pos, kind: substation|transformer|transformer_tower,
  name?}], poles: [[lon, lat], ...]}.
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import httpx

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
MAX_BBOX_DEG2 = 0.001            # ~ 3 km² at German latitudes: keep areas small
_UA = {"User-Agent": "gridedit/0.1 (educational LV-grid editor)"}

_QUERY = """
[out:json][timeout:25];
(
  way["highway"~"^(residential|living_street|service|unclassified|tertiary|secondary|primary|footway|path|track)$"]({s},{w},{n},{e});
  way["building"]({s},{w},{n},{e});
  way["power"~"^(line|minor_line|substation)$"]({s},{w},{n},{e});
  node["power"~"^(pole|tower|substation|transformer)$"]({s},{w},{n},{e});
);
out body geom;
"""


class BboxTooLarge(ValueError):
    pass


def _cache_key(s: float, w: float, n: float, e: float) -> str:
    # "v2": cache layout changed when the power overlay was added — old
    # entries lack it, so a version bump forces a clean refetch per area
    raw = f"v2:{s:.5f},{w:.5f},{n:.5f},{e:.5f}"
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
                   headers=_UA, timeout=60.0)
    r.raise_for_status()
    raw = r.json()

    streets: list[dict[str, Any]] = []
    buildings: list[dict[str, Any]] = []
    p_lines: list[dict[str, Any]] = []
    p_stations: list[dict[str, Any]] = []
    p_poles: list[list[float]] = []

    def _station(el_id: int, pos: list[float], kind: str, tags: dict) -> None:
        st: dict[str, Any] = {"id": el_id, "pos": pos, "kind": kind}
        name = tags.get("name") or tags.get("operator")
        if name:
            st["name"] = name
        p_stations.append(st)

    for el in raw.get("elements", []):
        tags = el.get("tags", {})
        pw = tags.get("power")
        if el.get("type") == "node":
            pos = [round(el["lon"], 7), round(el["lat"], 7)]
            if pw in ("pole", "tower"):
                p_poles.append(pos)
            elif pw in ("substation", "transformer"):
                _station(el["id"], pos, pw, tags)
            continue
        if el.get("type") != "way" or "geometry" not in el:
            continue
        pts = [[round(g["lon"], 7), round(g["lat"], 7)] for g in el["geometry"]]
        lon = sum(p[0] for p in pts) / len(pts)
        lat = sum(p[1] for p in pts) / len(pts)
        center = [round(lon, 7), round(lat, 7)]
        if pw in ("line", "minor_line"):
            line: dict[str, Any] = {"id": el["id"], "kind": pw, "nodes": pts}
            if tags.get("voltage"):
                line["voltage"] = tags["voltage"]
            p_lines.append(line)
        elif pw == "substation" and "building" not in tags:
            _station(el["id"], center, "substation", tags)   # fenced compound
        elif "building" in tags:
            buildings.append({"id": el["id"], "center": center, "outline": pts})
            # transformer towers / built substations double as reference marks
            if tags.get("building") == "transformer_tower" or pw == "substation":
                _station(el["id"], center,
                         "transformer_tower" if tags.get("building") == "transformer_tower"
                         else "substation", tags)
        elif "highway" in tags:
            streets.append({"id": el["id"], "nodes": pts})

    out = {"bbox": [s, w, n, e], "streets": streets, "buildings": buildings,
           "power": {"lines": p_lines, "stations": p_stations, "poles": p_poles}}
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(out), encoding="utf-8")
    return out


def geocode(q: str, limit: int = 5,
            cache_dir: str | Path = "./cache/geocode") -> list[dict[str, Any]]:
    """Resolve a place name via Nominatim (OSM's geocoder), cached on disk.

    Returns ``[{name, lat, lon, kind}]``, best match first. Search is
    triggered per Enter press in the UI (no autocomplete) to respect the
    Nominatim usage policy; identical queries come from the cache.
    """
    q = " ".join(q.split())          # normalize whitespace
    if len(q) < 2:
        return []
    key = hashlib.sha1(f"v1:{q.lower()}:{limit}".encode()).hexdigest()[:16]
    cache = Path(cache_dir) / f"{key}.json"
    if cache.exists():
        return json.loads(cache.read_text(encoding="utf-8"))

    r = httpx.get(NOMINATIM_URL,
                  params={"q": q, "format": "jsonv2", "limit": limit,
                          "accept-language": "de"},
                  headers=_UA, timeout=20.0)
    r.raise_for_status()
    hits = [{"name": h.get("display_name", q),
             "lat": float(h["lat"]), "lon": float(h["lon"]),
             "kind": h.get("type", "")}
            for h in r.json()]
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(hits, ensure_ascii=False), encoding="utf-8")
    return hits
