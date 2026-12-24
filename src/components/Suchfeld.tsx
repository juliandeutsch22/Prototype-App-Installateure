import Icon from './Icon';

/**
 * DAS SUCHFELD — eine Gestalt für jede Suche auf einer Seite (Paket 9, V-5,
 * V-B4, D4-B5): Lupe, Feld, ein Rahmen. Vorher gab es vier Formen: in der
 * Listenleiste, in den Nachrichten (Rahmen als `label`), in der
 * Mitarbeiterübersicht (ohne Lupe, Platzhalter 2,5 : 1) und in den
 * Einstellungen (Formularfeld mit Beschriftung darüber).
 *
 * DER RAHMEN IST DAS `label`. Das Feld selbst ist 40 px hoch; als `div`
 * nahmen Lupe und Rand den Tipp nicht an. So trifft jeder Punkt der 44 px.
 *
 * Sichtbar sagt der Platzhalter, wonach gesucht wird; `name` ist der Name
 * für die Vorlesehilfe.
 *
 * NICHT GEMEINT sind Felder, die eine Baustelle, einen Kunden, eine Person
 * oder einen Artikel in ein Formular WÄHLEN: das sind Formularfelder mit
 * Beschriftung und Trefferliste (`suchfeldWaechter.test.ts` nennt sie).
 */
export default function Suchfeld({
  id,
  wert,
  onChange,
  platzhalter,
  name = 'Suche',
  ohneVorschlaege = false,
  className = '',
}: {
  id: string;
  wert: string;
  onChange: (wert: string) => void;
  platzhalter: string;
  /** Der Name für die Vorlesehilfe; ohne Angabe „Suche“. */
  name?: string;
  /** Keine Vorschläge des Browsers aus früheren Eingaben (Nachrichten: Namen und Text anderer Gespräche). */
  ohneVorschlaege?: boolean;
  /** Nur Breite und Lage; die Gestalt kommt von hier. */
  className?: string;
}) {
  return (
    <label className={`listenleiste-suche ${className}`.trim()}>
      <Icon name="lupe" size={18} aria-hidden="true" />
      <input
        id={id}
        type="search"
        aria-label={name}
        placeholder={platzhalter}
        autoComplete={ohneVorschlaege ? 'off' : undefined}
        value={wert}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
