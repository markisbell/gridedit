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
