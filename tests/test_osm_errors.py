"""The /osm endpoint must never surface an Overpass hiccup as a bare 500:
outages and unusable (truncated/HTML) responses map to 502 — retryable for
the editor — and an oversized area to 422. All offline (fetch_area mocked)."""
from __future__ import annotations

import httpx
import pytest
from fastapi import HTTPException

from gridedit import api
from gridedit.osm import BboxTooLarge


def _status_for(monkeypatch, exc: Exception) -> int:
    def boom(*a, **k):
        raise exc
    monkeypatch.setattr(api, "fetch_area", boom)
    with pytest.raises(HTTPException) as ei:
        api.osm(s=54.0, w=9.0, n=54.001, e=9.001)
    return ei.value.status_code


def test_overpass_outage_maps_to_502(monkeypatch):
    assert _status_for(monkeypatch, httpx.ConnectError("overpass down")) == 502


def test_overpass_garbage_response_maps_to_502(monkeypatch):
    # an OVERLOADED Overpass may answer 200 with an HTML/truncated body — the
    # json parse then raises ValueError, which used to escape as a bare 500
    assert _status_for(monkeypatch, ValueError("Expecting value: line 1 column 1")) == 502


def test_bbox_too_large_maps_to_422(monkeypatch):
    assert _status_for(monkeypatch, BboxTooLarge("choose a smaller area")) == 422
