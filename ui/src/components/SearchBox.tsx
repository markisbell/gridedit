import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type GeocodeHit } from "../api";

/** Ortssuche in der Kopfleiste: Enter löst die Nominatim-Suche aus (bewusst
 *  kein Autocomplete — Nominatim-Nutzungsrichtlinie), ein Klick auf einen
 *  Treffer fliegt die Karte dorthin. Esc schließt die Trefferliste. */
export default function SearchBox({ onGoto }: {
  onGoto: (lat: number, lon: number) => void;
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<GeocodeHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const search = async () => {
    // Wert direkt aus dem Feld: robust auch bei Einfügen + sofortigem Enter
    const query = (inputRef.current?.value ?? q).trim();
    if (query.length < 2 || busy) return;
    setBusy(true);
    try {
      const r = await api.geocode(query);
      setHits(r.hits);
    } catch {
      setHits([]);
    } finally {
      setBusy(false);
    }
  };

  const pick = (h: GeocodeHit) => {
    setHits(null);
    setQ(shortName(h.name));
    inputRef.current?.blur();
    onGoto(h.lat, h.lon);
  };

  // "Kappeln, Schleswig-Flensburg, …" -> die ersten zwei Glieder reichen
  const shortName = (name: string) =>
    name.split(",").slice(0, 2).map((s) => s.trim()).join(", ");

  return (
    <div className="place-search">
      <input ref={inputRef} value={q} placeholder={t("search.placeholder")}
             title={t("search.title")}
             onChange={(e) => { setQ(e.target.value); setHits(null); }}
             onKeyDown={(e) => {
               if (e.key === "Enter") search();
               if (e.key === "Escape") { setHits(null); inputRef.current?.blur(); }
             }} />
      {busy && <span className="muted">…</span>}
      {hits !== null && (
        <div className="place-hits">
          {hits.length === 0 && <span className="muted">{t("search.none")}</span>}
          {hits.map((h, i) => (
            <button key={i} onClick={() => pick(h)} title={h.name}>
              {shortName(h.name)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
