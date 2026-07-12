# Test suite — what each file pins, and why

```bash
pip install -e . -e ../gridgen && pip install pytest
pytest
```

The backend suite is deliberately small: gridedit's heavy lifting (drawing,
street routing, serialisation) lives in the TypeScript UI and is covered by
`cd ui && npm run build` (type gate) plus live use; these tests pin the two
backend contracts that other repos depend on. Both run offline (Overpass is
mocked).

| file | purpose |
|---|---|
| `test_export.py` | Regression net for the backend-owned export naming: the editor sends `lv_ref` as the RAW LV export name and the backend normalizes it with the SAME slugify that names the exported files. The former TypeScript mirror of slugify is gone — these tests pin the contract on the only remaining copy (idempotent for already-slugged names, umlaut folding `Übungsdorf Süd` → `ubungsdorf-sud`), which is what keeps netzsim's `lv_ref` splicing finding its files. |
| `test_osm_errors.py` | The `/osm` endpoint must never surface an Overpass hiccup as a bare 500: outages and unusable (truncated/HTML) 200-responses map to **502** — retryable for the editor — and an oversized area to **422**. Pins the error mapping that ended the "OSM Abruf schlägt immer mit 500 fehl" class of debugging sessions. |
