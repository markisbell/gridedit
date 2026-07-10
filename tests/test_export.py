"""Regression net for the backend-owned export naming (2026-07-10): the
editor sends ``lv_ref`` as the RAW LV export name; the backend normalizes it
with the SAME slugify that names the files — the former TS mirror of slugify
is gone, so these tests pin the contract on the only remaining copy."""
from __future__ import annotations

import json

import pytest

from gridedit.gridcheck import export_grid_mv, slugify


def _mv_doc(lv_ref: str) -> dict:
    """Minimal valid gridedit-mv document: UW + one station with a drawn
    LV grid (lv_ref), connected by one line."""
    return {
        "format": "gridedit-mv",
        "name": "Test Bezirk",
        "mv_kv": 20,
        "slack": 0,
        "buses": [
            {"name": "u1", "kind": "uw", "geo": [9.93, 54.66], "sn_mva": 40},
            {"name": "s1", "kind": "station", "geo": [9.94, 54.66],
             "sn_kva": 400, "p_kw": 120, "lv_ref": lv_ref},
        ],
        "lines": [
            {"from": 0, "to": 1, "length_km": 1.2,
             "r_ohm_per_km": 0.2, "x_ohm_per_km": 0.12, "c_nf_per_km": 250,
             "max_i_ka": 0.36, "type": "NA2XS2Y 1x150 RM/25 12/20 kV",
             "kind": "cable", "geometry": [[9.93, 54.66], [9.94, 54.66]]},
        ],
    }


def test_slugify_idempotent_and_umlauts():
    assert slugify("Mein Netz-2") == "mein-netz-2"
    assert slugify("Übungsdorf Süd") == "ubungsdorf-sud"    # NFKD: Ü -> U + mark
    assert slugify("") == "netz"
    for raw in ("Mein Netz-2", "Übungsdorf Süd", "already-slugged_1"):
        assert slugify(slugify(raw)) == slugify(raw)        # backend may re-slug


def test_export_mv_normalizes_raw_lv_ref(tmp_path, monkeypatch):
    monkeypatch.setenv("GRIDEDIT_EXPORT_DIR", str(tmp_path))
    out = export_grid_mv(_mv_doc("Mein Netz-2"))
    saved = json.loads((tmp_path / out["filename"]).read_text(encoding="utf-8"))
    station = next(b for b in saved["buses"] if b["kind"] == "station")
    # the file carries the SLUG — exactly what the sibling LV export is named,
    # so netzsim's gridedit_mv_import resolves the file without any UI slug
    assert station["lv_ref"] == "mein-netz-2"
    assert saved["buses"][0].get("lv_ref") is None          # UW untouched


def test_export_mv_keeps_preslugged_lv_ref(tmp_path, monkeypatch):
    """Docs from older clients arrive already slugged — idempotent pass-through."""
    monkeypatch.setenv("GRIDEDIT_EXPORT_DIR", str(tmp_path))
    out = export_grid_mv(_mv_doc("mein-netz-2"))
    saved = json.loads((tmp_path / out["filename"]).read_text(encoding="utf-8"))
    station = next(b for b in saved["buses"] if b["kind"] == "station")
    assert station["lv_ref"] == "mein-netz-2"


def test_catalogs_endpoint_serves_gridgen():
    """GET /catalogs must be gridgen's catalogs object-identical — the UI
    refreshes its seed from this, making gridgen the single source."""
    pytest.importorskip("gridgen.cables")
    from gridgen.cables import MAIN_CATALOG, SERVICE_CATALOG

    from gridedit.api import catalogs
    out = catalogs()
    assert out["main"] is MAIN_CATALOG
    assert out["service"] is SERVICE_CATALOG
    for cab in (*out["main"], *out["service"]):
        assert set(cab) == {"type", "r", "x", "imax"}       # the UI's Cable shape
