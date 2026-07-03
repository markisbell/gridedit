# gridedit — manual gridgen

An **interactive LV-grid editor on OpenStreetMap**: the manual counterpart to
the synthetic [`gridgen`](../gridgen) generator, producing the same
**gridformat** JSON that [`EchtzeitNetzSimulator`](../EchtzeitNetzSimulator)
(netzsim) consumes — so a hand-drawn grid can be simulated, equipped
(batteries, meters, PV, EV) and saved as a teaching scenario immediately.

## The editing flow

1. **Choose an area** on the map (small bbox — a village); streets and
   building footprints are fetched from the Overpass API and cached.
2. **Place the substation transformer** (power rating from the standard
   ladder, voltage rating 20/0.4 or 10/0.4 kV).
3. **Draw lines that snap onto the streets** (shortest path along the street
   graph between clicks); afterwards assign each line a **cable from the
   standard sets** (gridgen's NAYY main + service catalogs).
4. **Place cable cabinets and nodes** on the drawn lines and **connect each
   house** to its cabinet via a service drop.

Structural validation reuses gridformat's E-Check; a one-shot pandapower
solve provides an electrical sanity check.

## Status

Early scaffold. Working today: the FastAPI backend (`:8010`) with
`GET /osm?s=&w=&n=&e=` — streets + buildings for a bbox (Overpass, disk-cached,
size-limited). The Leaflet editor frontend is the next milestone.

## Run

```bash
python -m venv .venv && .venv\Scripts\activate
pip install -e . -e ../gridgen        # gridformat + cable catalogs come from gridgen
gridedit                               # backend on http://127.0.0.1:8010
```
