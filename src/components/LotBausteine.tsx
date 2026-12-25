import { useRef, type ReactNode } from 'react';
import Icon from './Icon';
import { useWischen, WischAktionen, type WischAktion } from './useWischen';
import { TASTATUR } from '@/lib/tastatur';

/**
 * Kleine Bausteine der Linie „Lot“ (Protokoll Abschnitt 4), die es vor dem
 * Umbau nicht gab. Die Gestaltung steht in `src/styles/lot.css`; hier steht
 * nur, was Bedienung und Vorlesehilfe brauchen.
 */

/**
 * „und N weitere anzeigen“ — am Ende einer Gruppe, die nach 20 Zeilen
 * abbricht (Regel 4). Der Knopf sagt, wie viele noch kommen, damit niemand
 * eine gekürzte Liste für vollständig hält.
 */
export function MehrAnzeigen({
  anzahl,
  onClick,
  laedt = false,
}: {
  /** Wie viele noch nicht gezeigt sind; unbekannt (seitenweise vom Server) als `null`. */
  anzahl: number | null;
  onClick: () => void;
  laedt?: boolean;
}) {
  if (anzahl === 0) return null;
  return (
    <button type="button" className="mehr-laden" onClick={onClick} disabled={laedt} aria-busy={laedt}>
      {laedt ? 'Wird geladen …' : anzahl == null ? 'Weitere anzeigen' : `und ${anzahl} weitere anzeigen`}
    </button>
  );
}

/**
 * Eine Auswahl als Segmente — auch als Reiter (Entwurf `.wahl`). Jedes
 * Segment ist ein Knopf mit `aria-pressed`, die Gruppe trägt ihren Namen.
 */
export function Segmente<T extends string>({
  name,
  werte,
  wert,
  onChange,
}: {
  name: string;
  /**
   * `anzahl` nur, wo sie Handlungsbedarf zählt (Protokoll 7.7) und vollständig
   * bekannt ist — `undefined` zeigt keine Zahl statt einer geratenen.
   */
  werte: readonly { wert: T; text: string; anzahl?: number }[];
  wert: T;
  onChange: (w: T) => void;
}) {
  return (
    <div className="segment" role="group" aria-label={name}>
      {werte.map((w) => (
        <button
          key={w.wert}
          type="button"
          aria-pressed={w.wert === wert}
          className={w.wert === wert ? 'segment-an' : undefined}
          onClick={() => onChange(w.wert)}
        >
          {w.text}
          {/* Ein echtes Leerzeichen, kein Abstand per CSS: vorgelesen wird „Retouren 1“, nicht „Retouren1“. */}
          {/* Eine Null zählt keinen Handlungsbedarf und steht nicht da (D6, E86) — der Reiter bleibt leise. */}
          {w.anzahl !== undefined && w.anzahl > 0 && <> <span className="segment-anzahl">{w.anzahl}</span></>}
        </button>
      ))}
    </div>
  );
}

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
 *
 * Steht hier bei der Listenleiste, nicht in eigener Datei: für 0,3 KB lüde
 * sonst jede Listenansicht eine Datei mehr (Leistungsbudget).
 */
export function Suchfeld({
  id,
  wert,
  onChange,
  platzhalter,
  name = 'Suche',
  className = '',
}: {
  id: string;
  wert: string;
  onChange: (wert: string) => void;
  platzhalter: string;
  /** Der Name für die Vorlesehilfe; ohne Angabe „Suche“. */
  name?: string;
  /** Nur Breite und Lage; die Gestalt kommt von hier. */
  className?: string;
}) {
  return (
    <label className={`listenleiste-suche ${className}`.trim()}>
      <Icon name="lupe" size={18} aria-hidden="true" />
      <input
        id={id}
        type="search"
        {...TASTATUR.suche}
        aria-label={name}
        placeholder={platzhalter}
        value={wert}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/**
 * DIE LISTENLEISTE (Design-Entwurf, Punkt 2): Reiter links, Suche rechts,
 * Zusatzfilter daneben — auf jeder Listenseite gleich. Vorher baute jede
 * Seite ihre eigene Anordnung: die Suche mal links, mal rechts, mit
 * Beschriftung darüber und Hilfetext darunter oder ohne, die Reiter mal
 * gestreckt, mal schmal.
 *
 * Sichtbar sagt der Platzhalter, wonach gesucht wird; der Name des Felds
 * bleibt für die Vorlesehilfe. Am Handy steht die Suche über den Reitern:
 * blendet eine Seite die Reiter beim Tippen aus (Scheine), rutscht das Feld
 * nicht unter dem Finger weg.
 */
export function Listenleiste({
  reiter,
  suche,
  zusatz,
}: {
  reiter?: ReactNode;
  suche?: {
    id: string;
    wert: string;
    onChange: (wert: string) => void;
    platzhalter: string;
    /** Der Name für die Vorlesehilfe; ohne Angabe „Suche“. */
    name?: string;
  };
  /** Ein Zusatzfilter neben der Suche (eine Auswahl, ein Kästchen). */
  zusatz?: ReactNode;
}) {
  return (
    <div className="listenleiste">
      {reiter && <div className="listenleiste-reiter">{reiter}</div>}
      {(suche || zusatz) && (
        <div className="listenleiste-werkzeug">
          {zusatz && <div className="listenleiste-zusatz">{zusatz}</div>}
          {suche && <Suchfeld {...suche} />}
        </div>
      )}
    </div>
  );
}

/**
 * Eine Kurzzeile zum Aufklappen (Akten, Regel 6): Name, Wert in einer Zeile,
 * die Einzelheiten darunter. `<details>` und nicht ein eigener Zustand: der
 * Browser macht Tastatur, Vorlesehilfe und Suche im Inhalt (Strg+F öffnet
 * ihn) von sich aus richtig.
 */
export function Kurzzeile({
  name,
  wert,
  offen = false,
  id,
  breit = false,
  children,
}: {
  name: ReactNode;
  wert?: ReactNode;
  offen?: boolean;
  id?: string;
  /** Inhalt ohne Einrückung — für Formulare in einer schmalen Spalte. */
  breit?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="kurz" open={offen} id={id}>
      <summary className="kurz-kopf">
        <span className="kurz-name">{name}</span>
        <span className="kurz-wert">{wert}</span>
        <span className="kurz-zeichen" aria-hidden="true">›</span>
      </summary>
      <div className={breit ? 'kurz-inhalt-breit' : 'kurz-inhalt'}>{children}</div>
    </details>
  );
}

export interface LotPunkt {
  titel: ReactNode;
  zeit?: ReactNode;
  text?: ReactNode;
  /** Der Punkt, an dem es gerade steht — als Ring in Bernstein. */
  jetzt?: boolean;
  /** Eine Handlung am Eintrag, rechts auf Höhe des Titels (z. B. „ausblenden“). */
  aktion?: ReactNode;
  /** Fester Schlüssel des Eintrags — nötig, wenn Einträge verschwinden können. */
  schluessel?: string;
}

/**
 * DER LOT-VERLAUF (Regel 7): ein senkrechter Strich mit Punkten, der
 * jetzige als Ring. Für Verläufe in Akten und Seitenfenstern.
 */
export function LotVerlauf({ punkte, name }: { punkte: LotPunkt[]; name: string }) {
  if (punkte.length === 0) return null;
  return (
    <ol className="lot" aria-label={name}>
      {punkte.map((p, i) => {
        const inhalt = (
          <>
            <p className="lot-titel">{p.titel}</p>
            {p.zeit && <p className="lot-zeit">{p.zeit}</p>}
            {p.text && <div className="text-meta text-ink-muted">{p.text}</div>}
          </>
        );
        return (
          <li
            key={p.schluessel ?? i}
            className={`${p.jetzt ? 'lot-jetzt' : 'lot-punkt'}${p.aktion ? ' lot-mit-aktion' : ''}`}
            aria-current={p.jetzt ? 'step' : undefined}
          >
            {p.aktion ? <><div className="lot-inhalt">{inhalt}</div><div className="lot-aktion">{p.aktion}</div></> : inhalt}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Die Sprungleiste einer Akte (Regel 6): am Schreibtisch links stehend, an
 * Tablet und Handy waagrecht mitlaufend.
 */
export function Sprungleiste({ ziele }: { ziele: { id: string; text: string }[] }) {
  return (
    <nav className="sprungleiste" aria-label="Auf dieser Seite">
      {ziele.map((z) => (
        <a key={z.id} href={`#${z.id}`} className="sprung-link">
          {z.text}
        </a>
      ))}
    </nav>
  );
}

/** Seltene Felder eines Formulars (Regel 9) — zugeklappt, ausser es steht schon etwas darin. */
export function WeitereAngaben({
  offen = false,
  titel = 'Weitere Angaben',
  zusatz,
  onUmschalten,
  children,
}: {
  offen?: boolean;
  titel?: string;
  /**
   * Was darin steht, leise unter dem Titel (10.10.2026). Als Teil des Titels
   * lief die lange Aufzählung der Zeiterfassung fett über zwei Zeilen und
   * sah aus wie eine Überschrift ohne Inhalt.
   */
  zusatz?: ReactNode;
  /**
   * Der Aufrufer führt Auf und Zu selbst (`offen`), etwa weil die Klappe
   * aufgeht, sobald darin etwas fehlt. Ohne ihn klappt der Browser.
   */
  onUmschalten?: () => void;
  children: ReactNode;
}) {
  return (
    <details className="weiteres" open={offen}>
      <summary className="weiteres-kopf" onClick={onUmschalten && ((e) => { e.preventDefault(); onUmschalten(); })}>
        {titel}
        {zusatz && <span className="weiteres-zusatz">{zusatz}</span>}
      </summary>
      <div className="weiteres-inhalt">{children}</div>
    </details>
  );
}

/**
 * Eine Zeile einer Arbeitsliste (Regel 3): Auswahlkästchen für Sammelaktionen,
 * der antippbare Inhalt öffnet die Einzelheiten, und genau EIN Knopf führt den
 * häufigsten nächsten Schritt aus.
 */
export function Arbeitszeile({
  name,
  gewaehlt,
  onWahl,
  onOeffnen,
  schritt,
  wischen,
  children,
}: {
  /** Für die Vorlesehilfe: wofür steht die Zeile („Anforderung 4711“). */
  name: string;
  gewaehlt?: boolean;
  onWahl?: (an: boolean) => void;
  onOeffnen: () => void;
  schritt?: { text: string; onClick: () => void; laeuft?: boolean };
  /** Am Handy nach links wischen gibt diese Aktionen frei (F15) — derselbe Aufruf wie der Schritt. */
  wischen?: WischAktion[];
  children: ReactNode;
}) {
  const zeile = useRef<HTMLLIElement>(null);
  const wisch = useWischen(zeile, !!wischen?.length);
  return (
    <li ref={zeile} className="arbeitszeile" data-wischbar={wisch.an ? '' : undefined}>
      {/* Ohne Kästchen bleibt der Platz frei, damit alle Zeilen fluchten. */}
      {!onWahl && <span className="arbeitszeile-ohne-wahl" aria-hidden="true" />}
      {onWahl && (
        <label className="arbeitszeile-wahl">
          <input
            type="checkbox"
            className="checkbox"
            checked={!!gewaehlt}
            onChange={(e) => onWahl(e.target.checked)}
            aria-label={`${name} auswählen`}
          />
        </label>
      )}
      <button type="button" className="arbeitszeile-inhalt" onClick={onOeffnen}>
        {children}
        {/* Dass die Zeile ein Fenster öffnet, zeigt der Pfeil wie in jeder Liste (D3-B16). Er steht im Knopf, damit auch er trifft. */}
        <Icon name="weiter" size={16} className="zeile-pfeil" />
      </button>
      {schritt && (
        <button
          type="button"
          className="arbeitszeile-schritt"
          onClick={schritt.onClick}
          disabled={schritt.laeuft}
          aria-label={`${schritt.text}: ${name}`}
        >
          {schritt.text}
        </button>
      )}
      {wisch.an && wischen && <WischAktionen aktionen={wischen} offen={wisch.offen} schliessen={wisch.schliessen} />}
    </li>
  );
}

/**
 * Die Sammelleiste (Regel 3): wie viele gewählt sind, eine Sammelaktion,
 * „Auswahl aufheben“. Am Handy steht sie über der unteren Leiste.
 */
export function Sammelleiste({
  anzahl,
  aktion,
  onAufheben,
}: {
  anzahl: number;
  aktion: { text: string; onClick: () => void; laeuft?: boolean };
  onAufheben: () => void;
}) {
  if (anzahl < 1) return null;
  return (
    <div className="sammelleiste" role="region" aria-label="Auswahl">
      <span>{anzahl === 1 ? '1 ausgewählt' : `${anzahl} ausgewählt`}</span>
      <span className="sammelleiste-knoepfe">
        <button type="button" className="sammel-knopf" onClick={aktion.onClick} disabled={aktion.laeuft}>
          {aktion.text}
        </button>
        <button type="button" className="sammel-text" onClick={onAufheben}>
          Auswahl aufheben
        </button>
      </span>
    </div>
  );
}
