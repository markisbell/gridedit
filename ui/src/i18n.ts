import i18n from "i18next";
import { initReactI18next } from "react-i18next";

// Bilingual UI (German default, English fallback) — same pattern as netzsim;
// `de: typeof en` keeps the dictionaries in sync at compile time.
const en = {
  app: { title: "gridedit — grid editor" },
  tool: {
    selectArea: "Select area",
    selecting: "Drag a rectangle on the map…",
    cancel: "Cancel",
    reset: "New area",
    station: "Place station",
    line: "Draw line",
    cabinet: "Place cabinet",
    house: "Connect houses",
  },
  hint: {
    placeStation: "Click a street position for the substation.",
    lineStart: "Click the station or an existing node to start the line.",
    lineNext: "Click to route the next segment along the streets — Esc finishes.",
    offStreet: "No street nearby — click closer to a street.",
    noRoute: "No street route found to this point.",
    needStation: "Place the substation first.",
    stationLocked: "Lines exist — the station can no longer be moved.",
    cabinet: "Click a line — near a node, that node becomes the cabinet.",
    cabinetMiss: "No line nearby.",
    houseClick: "Click a building — it connects to the nearest cabinet.",
    houseDupe: "Building is already connected.",
    houseNoCabinet: "Place a cable cabinet first.",
    lineToHouse: "Houses connect via a cable cabinet — place a cabinet first, then use “Connect houses”.",
  },
  panel: {
    station: "Substation",
    rating: "Rated power",
    hv: "Primary voltage",
    line: "Line",
    cable: "Cable",
    parallel: "Parallel cables",
    length: "Length",
    delete: "Delete",
    deleteStationHint: "Only removable while no lines exist.",
    cabinet: "Cable cabinet",
    houses: "Service connections",
    service: "Service connection",
    peak: "Peak load (kW)",
    deleteCabinetHint: "Delete the service connections first.",
  },
  summary: {
    grid: "{{kva}} kVA · {{lines}} lines · {{len}} m cable · {{cabinets}} cabinets · {{houses}} houses",
  },
  status: {
    idle: "Zoom to a village, then select the editing area.",
    loading: "Loading streets and buildings…",
    loaded: "{{streets}} streets · {{buildings}} buildings · street graph: {{nodes}} nodes / {{edges}} edges",
    tooBig: "Area too large — choose a smaller section (about one village).",
    failed: "Loading failed: {{msg}}",
    snap: "snap: {{lat}}, {{lon}}",
  },
};

const de: typeof en = {
  app: { title: "gridedit — Netz-Editor" },
  tool: {
    selectArea: "Gebiet wählen",
    selecting: "Rechteck auf der Karte aufziehen…",
    cancel: "Abbrechen",
    reset: "Neues Gebiet",
    station: "Station platzieren",
    line: "Leitung ziehen",
    cabinet: "Schrank setzen",
    house: "Häuser anschließen",
  },
  hint: {
    placeStation: "Ortsnetzstation auf eine Straße setzen (klicken).",
    lineStart: "Startpunkt anklicken: Station oder vorhandener Knoten.",
    lineNext: "Klicken setzt das nächste Segment entlang der Straßen — Esc beendet.",
    offStreet: "Keine Straße in der Nähe — näher an eine Straße klicken.",
    noRoute: "Keine Straßenroute zu diesem Punkt gefunden.",
    needStation: "Zuerst die Ortsnetzstation platzieren.",
    stationLocked: "Es gibt schon Leitungen — die Station kann nicht mehr verschoben werden.",
    cabinet: "Auf eine Leitung klicken — nahe einem Knoten wird dieser zum Schrank.",
    cabinetMiss: "Keine Leitung in der Nähe.",
    houseClick: "Gebäude anklicken — Anschluss an den nächstgelegenen Schrank.",
    houseDupe: "Gebäude ist bereits angeschlossen.",
    houseNoCabinet: "Zuerst einen Kabelverteilerschrank setzen.",
    lineToHouse: "Häuser werden über einen Kabelverteilerschrank angeschlossen — erst Schrank setzen, dann „Häuser anschließen“.",
  },
  panel: {
    station: "Ortsnetzstation",
    rating: "Bemessungsleistung",
    hv: "Oberspannung",
    line: "Leitung",
    cable: "Kabeltyp",
    parallel: "Parallelkabel",
    length: "Länge",
    delete: "Löschen",
    deleteStationHint: "Nur entfernbar, solange keine Leitungen existieren.",
    cabinet: "Kabelverteilerschrank",
    houses: "Hausanschlüsse",
    service: "Hausanschluss",
    peak: "Spitzenlast (kW)",
    deleteCabinetHint: "Erst die Hausanschlüsse löschen.",
  },
  summary: {
    grid: "{{kva}} kVA · {{lines}} Leitungen · {{len}} m Kabel · {{cabinets}} Schränke · {{houses}} Häuser",
  },
  status: {
    idle: "Zu einem Ort zoomen, dann das Bearbeitungsgebiet wählen.",
    loading: "Straßen und Gebäude werden geladen…",
    loaded: "{{streets}} Straßen · {{buildings}} Gebäude · Straßengraph: {{nodes}} Knoten / {{edges}} Kanten",
    tooBig: "Gebiet zu groß — kleineren Ausschnitt wählen (etwa ein Dorf).",
    failed: "Laden fehlgeschlagen: {{msg}}",
    snap: "Fang: {{lat}}, {{lon}}",
  },
};

i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, de: { translation: de } },
  lng: "de",
  fallbackLng: "en",
  interpolation: { escapeValue: false },
});

export default i18n;
