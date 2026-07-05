# CLAUDE.md — gridedit project context & development state

> Handoff document for future development sessions: what exists, how it fits
> together, what is verified. Sibling repos: `../gridgen` (gridformat contract
> + cable catalogs), `../EchtzeitNetzSimulator` (netzsim, consumes the output).

## 1. What this is

**gridedit** is the *manual* gridgen: an interactive LV-grid editor on
OpenStreetMap, built for education/demos. You draw a real low-voltage grid on
a real village and hand it to netzsim for live simulation:

0. **Ort suchen** — topbar search box (right, next to DE/EN): Enter triggers
   a Nominatim lookup (backend proxy `GET /geocode`, disk cache
   `./cache/geocode`, deliberately no autocomplete per Nominatim policy);
   clicking a hit flies the map there (zoom 15). `SearchBox.tsx` +
   `EditorMap` `flyTo` prop (seq-counter so the same target re-flies).
1. **Gebiet wählen** — drag a rectangle; streets + buildings come from
   Overpass (backend proxy, disk cache `./cache/osm`, bbox ≤ 0.001 deg²).
   The same query also fetches the **mapped power infrastructure**
   (`power=line/minor_line` ways, poles/towers, substations, transformer
   towers) as a read-only teal REFERENCE overlay — students trace the real
   grid where OSM has it. Topbar toggle "⚡ OSM-Netz" (only shown when the
   area has any); lines dashed (HV thicker), stations as white/teal circles
   with hover tooltip (kind + name/operator + voltage), poles as dots;
   everything non-interactive resp. click-through, so drawing over it works.
   Cache key is versioned ("v2") — pre-overlay cache entries refetch.
2. **Station platzieren** — the Ortsnetzstation snaps onto a street (or is
   placed freely with Ctrl); rating 100–1000 kVA (DIN 42500 set), primary 10
   or 20 kV, **per station**. Multiple stations are allowed; each spans its
   own island and the ONE hard rule is that two stations' grids must never be
   connected (`stationOf` BFS guard, hint on violation). Deleting a station
   requires no attached lines.
3. **Leitung ziehen** — clicks chain cables that route along the street graph
   (Dijkstra, live dashed preview); the toolbar picker selects the NAYY main
   cable (4x95…3x240/120) *before* laying; snap ≤ 15 m onto existing nodes
   closes rings. Esc ladder: finish chain → leave tool → drop selection.
   **Ctrl held = free placement**: amber cursor at the raw position, straight
   segment exactly where clicked; releasing Ctrl snaps back to streets.
   Continuing from an off-street node connects straight back to the street.
4. **Schrank setzen** — click a line to split it at that point (cabinet node,
   both halves inherit the cable) or near a junction to convert it. Delete
   demotes back to junction (blocked while service drops attach).
5. **Häuser anschließen** — click a building: service drop (NAYY 4x25…4x95)
   routes building → street → nearest cabinet; one per building; editable
   peak kW (default 4, the diversified household peak). Guard: the *line*
   tool rejects building clicks — houses connect only via cabinets.
6. **MV layer** (NS/MS switch in the topbar; inactive layer renders dimmed,
   editing tools are layer-scoped): Umspannwerk 110/20 or 110/10 kV
   (25/40/63 MVA std units) as the MV slack; **MS-Leitungen are free-flow**
   (straight segments, never street-snapped) from a catalogue of NA2XS2Y
   cables and AL1 overhead lines (overhead renders dashed, violet layer
   color #9333ea); Großverbraucher (Einkaufszentrum/Schnellladepark,
   50–1000 kW) and Erzeugungsanlagen (Wind/Biogas/PV-Park) place freely and
   connect via MS-Leitung; **LV stations are valid MV endpoints** (their
   MV/LV trafo is the MV load). Island rule per layer: two Umspannwerke's
   grids must not connect (`sourceOf(grid, node, layer)`). The MV layer has
   its own check (`POST /check-mv`, models the 110-kV feed explicitly) and
   **exports as its own document per Umspannwerk** (`format:"gridedit-mv"`,
   `POST /export-mv`; buses carry subtype + station trafo rating, lines carry
   geometry + cable/overhead kind; LV grids enter as lumped station loads).
   netzsim consumes these (catalog "Eigene", 110-kV feed + per-type
   profiles). The whole drawing (incl. MV) survives reloads via a
   **localStorage draft autosave** restored on startup.
7. **Prüfen & Export** — gridformat **E-Check** + one-shot **pandapower peak
   solve** (voltage in 230-V base, max line loading, trafo utilisation);
   check names AND failure details render **fully German** in the UI (i18n
   `checks.*` map + `DETAIL_DE` regex table in CheckPanel; MV check details
   are German server-side). Download JSON or save into netzsim's
   `data/user_grids/` where it appears in the grid browser ("Eigene" tab)
   **without restart**, trafo rating honored via the `trafo: {sn_kva,
   hv_kv}` extension field. With several stations the drawing exports as
   **one gridformat doc per station component** (`<name>-1`, `-2`, …;
   gridformat has exactly one slack) plus **one MV doc per Umspannwerk**
   (`<name>-ms`); components without a station/UW are warned about and
   skipped. A FAIL never blocks the export — the verdict is stamped into
   the file (`echeck` field) and surfaced as a note in netzsim.
8. **Laden** — reopen any exported file: the panel lists the saved exports
   (backend `GET /exports` on the user-grids folder; MV docs carry an MS
   badge) plus a local file picker. Loading auto-fetches the OSM area
   around the grid (bbox clamped to the Overpass cap for big MV drawings)
   and **merges** into the current drawing, so multi-station exports
   reassemble from their per-station files; MV exports reload via
   `fromMvDoc`. House↔OSM-building association is not in gridformat and is
   lost on reload; a station reloaded from an MV doc starts LV-empty (its
   village lives in the separate LV files).

All milestones M1–M5 of the original roadmap are **done and browser-verified**.

## 2. Layout & architecture

```
gridedit/
├── pyproject.toml            # deps fastapi/uvicorn/httpx; [check] = pandapower
│                             #   (INSTALLED in .venv); pip install -e ../gridgen
├── docs/                     # Benutzerhandbuch.tex/.pdf (German user manual,
│                             #   latexmk -pdf) + img/ screenshots
├── src/gridedit/
│   ├── osm.py                # Overpass fetch_area (UA header!, cache, bbox guard)
│   │                         #   + geocode (Nominatim proxy, cached)
│   ├── gridcheck.py          # run_check + run_check_mv (E-Check + peak power-
│   │                         #   flow), export_grid + export_grid_mv (echeck stamp)
│   ├── api.py                # FastAPI :8010 — /health /osm /geocode /check
│   │                         #   /check-mv /export /export-mv /exports /exports/{f}
│   └── main.py               # uvicorn entry (console script `gridedit`)
└── ui/                       # Vite+React+TS+Leaflet, port 5180, /api→:8010
    └── src/
        ├── model.ts          # GridState + reducer, NAYY + MV catalogs (mirror
        │                     #   gridgen cables.py), TRAFO_KVA, layers, lineOffsets
        ├── graph.ts          # street graph, snapToStreets, routeOnStreets
        ├── export.ts         # toGridformatDocs + toMvDocs (per station/UW) and
        │                     #   the inverses fromGridformat + fromMvDoc, download
        ├── App.tsx           # tools/selection/layer state, click logic, menus
        └── components/       # EditorMap (Leaflet layers + interactions),
                              #   SidePanel (station/line/cabinet/service/MV),
                              #   MenuTab, CheckPanel, ExportPanel, LoadPanel
```

- The **editor model** is client-side only (React reducer); nothing persists
  except the exported gridformat JSON. Bus order on export: station (slack,
  bus 0) → backbone/cabinets → houses.
- **Rendering**: cables sharing a street segment get perpendicular pixel
  offsets (leaflet-polylineoffset; greedy coloring, n×4 px, magnitudes only —
  ± of equal size can coincide since offset is direction-relative). The model
  keeps every cable on the street centerline.
- **Export dir**: `GRIDEDIT_EXPORT_DIR`, default sibling
  `../EchtzeitNetzSimulator/data/user_grids`, fallback `./exports`.

## 3. How to run (dev)

```bash
# backend (once: python -m venv .venv; pip install -e . -e ../gridgen; pip install pandapower)
.venv/Scripts/python.exe -m gridedit.main          # http://127.0.0.1:8010
# frontend
cd ui && npm install && npm run dev                # http://localhost:5180
```
netzsim's `.claude/launch.json` has a `gridedit-ui` entry for the preview
tooling. Kill a stuck port via `Get-NetTCPConnection -LocalPort 8010`.

## 4. Verified / gotchas

- E2E verified in the browser: draw → check (E-Check caught 81-m laterals;
  PF 230 V / 1.7 % / 0.6 %) → save → netzsim catalog lists `user_…`, converts
  with the rated trafo, solves. Same round trip verified for MV exports
  (40-MVA UW + 3-MW wind → nightly reverse flow through the UW in netzsim).
  netzsim suite: 75 tests incl. user grids + gridedit-mv import.
- **Overpass needs the User-Agent header** (else 406) — set in `osm.py`.
- **Vite full-reloads the page when a newly installed dep is first
  optimized** — looked like state-wiping bugs during in-browser testing.
  HMR + Leaflet "map already initialized" console errors are benign.
- **TS/leaflet augmentation**: extend `PolylineOptions` in a *module* d.ts
  (`import "leaflet"` first); a script-context `declare module "leaflet"`
  *replaces* the types and breaks the build.
- PowerShell 5.1 eats embedded ASCII quotes in `git commit -m` here-strings —
  use typographic quotes or reword.

## 5. Sensible next steps (not requested yet)

- Normally-open ring ties (`closed: false` in gridformat) for suburban
  topology; the E-Check already knows the rule.
- Undo (drafts persist via export + Laden since 2026-07-04).
- Sizing assistance: suggest cable cross-sections from downstream peak
  (gridgen `pick_cable`), show ampacity headroom per line.
- Fully interconnected MV+LV district export (today: MV doc lumps the LV
  grids as station loads); MATPOWER export lives in gridgen phase 3.
- Import the OSM power overlay as editable elements (minor_line runs ->
  MS-Leitungen, substations -> station suggestions) instead of trace-only.
