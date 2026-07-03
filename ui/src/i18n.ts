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
  },
  hint: {
    placeStation: "Click a street position for the substation.",
    lineStart: "Click the station or an existing node to start the line.",
    lineNext: "Click to route the next segment along the streets — Esc finishes.",
    offStreet: "No street nearby — click closer to a street.",
    noRoute: "No street route found to this point.",
    needStation: "Place the substation first.",
    stationLocked: "Lines exist — the station can no longer be moved.",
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
  },
  summary: {
    grid: "{{kva}} kVA · {{lines}} lines · {{len}} m cable",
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
  },
  hint: {
    placeStation: "Ortsnetzstation auf eine Straße setzen (klicken).",
    lineStart: "Startpunkt anklicken: Station oder vorhandener Knoten.",
    lineNext: "Klicken setzt das nächste Segment entlang der Straßen — Esc beendet.",
    offStreet: "Keine Straße in der Nähe — näher an eine Straße klicken.",
    noRoute: "Keine Straßenroute zu diesem Punkt gefunden.",
    needStation: "Zuerst die Ortsnetzstation platzieren.",
    stationLocked: "Es gibt schon Leitungen — die Station kann nicht mehr verschoben werden.",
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
  },
  summary: {
    grid: "{{kva}} kVA · {{lines}} Leitungen · {{len}} m Kabel",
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
