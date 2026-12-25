import type { Gruppe } from './planTypen';

/*
  DER GRUPPENKOPF (Einstufung) — benutzen das Raster der Einsatzplanung, die
  Team-Woche und der Monat. Hier stand bis 10.10.2026 auch das ältere Raster
  der Team-Woche; sie zeichnet seither mit den Bausteinen der Planung
  (`WochenRaster`, `HandyWoche`, je mit `lesen`).
*/

/**
 * Ein Gruppenkopf (Einstufung) — nur, wenn es mehr als eine Gruppe gibt.
 * Eingeklappt bleiben die Zeilen weg; der Kopf sagt, wie viele es sind.
 *
 * Winkel fürs Auf- und Zuklappen, Name, leise die Zahl (E103), wie jede
 * Gruppe in der App. Der Name für die Vorlesehilfe ist „Facharbeiter · 2“.
 */
export function GruppenKopf({
  gruppe,
  spalten,
  offen,
  onUmschalten,
}: {
  gruppe: Gruppe;
  spalten: number;
  offen: boolean;
  onUmschalten: () => void;
}) {
  return (
    <tr>
      <th colSpan={spalten} scope="rowgroup" className="planung-gruppe-zelle">
        <GruppenAchse gruppe={gruppe} offen={offen} onUmschalten={onUmschalten} />
      </th>
    </tr>
  );
}

/**
 * Der Knopf einer Gruppe — in der Woche und im Monat derselbe. Rollt der Plan
 * am Tablet seitlich, bleiben Winkel, Name und Zahl links stehen: in der Woche
 * der ganze Knopf (`sticky`), im Monat seine Teile (`lot-v11-heute.css`).
 */
export function GruppenAchse({
  gruppe,
  offen,
  onUmschalten,
  monat = false,
}: {
  gruppe: Gruppe;
  offen: boolean;
  onUmschalten: () => void;
  /** Im Monat ist der Knopf die ganze Zeile. */
  monat?: boolean;
}) {
  return (
    <button
      type="button"
      className={monat ? 'mo-gruppe' : 'planung-gruppe'}
      aria-expanded={offen}
      aria-label={`${gruppe.name} · ${gruppe.leute.length}`}
      onClick={onUmschalten}
    >
      <span className="gruppe-winkel" aria-hidden="true">
        {offen ? '▾' : '▸'}
      </span>
      {/* Die Zahl steht IM Namen: rollt der Monat am Tablet seitlich, bleiben beide zusammen stehen. */}
      <span className="gruppe-name">
        {gruppe.name}{' '}
        <span className="gruppe-zahl" aria-hidden="true">{gruppe.leute.length}</span>
      </span>
    </button>
  );
}
