import { Children, isValidElement, useState, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes, type ReactNode } from 'react';
import { TASTATUR, type Tastatur } from '@/lib/tastatur';
import { geraetZeigtDeutsch, istZeitfeld, zeitfeldDeutsch } from '@/lib/zeitfeldDeutsch';

/*
 * `max-w-full min-w-0` GEHOEREN ZUR GRUNDAUSSTATTUNG, nicht zur Zierde.
 *
 * Die Breite eines `<select>` richtet sich nach seiner LAENGSTEN OPTION. In
 * der Einsatzplanung steht dort „Wohnungseigentümergemeinschaft Hauptstraße
 * 112–118 (B-2026-0147)" — das Feld wurde damit breiter als das Telefon, zog
 * die Karte mit auf und schob gemessen 195 Pixel aus dem Bild. Ein globaler
 * Wortumbruch hilft dagegen NICHT: Optionen brechen nicht um.
 *
 * `max-w-full` deckelt das Feld auf die Breite seines Behaelters, ohne es wie
 * `w-full` zu zwingen, ihn auszufuellen — das haette die Felder gesprengt, die
 * absichtlich schmal in einer Kartenkopfzeile stehen. `min-w-0` erlaubt
 * zusaetzlich das Schrumpfen, wo ein Feld in einer Flex-Zeile sitzt.
 */
/*
 * EIN FEHLERHAFTES FELD IST ROT UMRANDET (Testbericht Runde 6, G14). Mehrere
 * Formulare setzten `aria-invalid` und schrieben die Meldung darunter — zu
 * sehen war am Feld selbst nichts. Rot ist der Zustand „Fehler“ der Linie.
 */
const fieldBase =
  'min-h-touch min-w-0 max-w-full rounded border border-line-strong bg-surface px-3 py-2 text-base text-ink placeholder:text-ink-placeholder aria-[invalid=true]:border-danger focus:border-brand-fixed';

/**
 * Pflichtfelder kennzeichnen — der Stern und was daran hängt.
 *
 * WOZU. Aus dem Betrieb: „bei allen Eingaben sollten Pflichtfelder
 * gekennzeichnet werden." Vorher erfuhr man erst nach dem Absenden, dass
 * etwas fehlt — bei einem Formular mit acht Feldern heisst das: ausfüllen,
 * abschicken, Fehlermeldung lesen, suchen. Der Stern beantwortet die Frage
 * vorher.
 *
 * DER STERN IST NICHT DIE GANZE KENNZEICHNUNG. Er ist Farbe und Form, also
 * für einen Vorleser nichts. Die zweite Hälfte steht am Feld selbst:
 * `aria-required`, das jede Sprachausgabe als „Pflichtfeld" ansagt.
 *
 * ER STEHT AUSDRÜCKLICH NICHT IM ZUGÄNGLICHEN NAMEN. Ein zusätzliches
 * „(Pflichtfeld)" im Label wäre naheliegend und doppelt gemoppelt: die
 * Ansage käme zweimal, und der Name des Feldes hiesse nicht mehr „Von",
 * sondern „Von (Pflichtfeld)" — womit jeder Verweis darauf, in der App wie im
 * Test, eine Zeichenkette suchen müsste, die nichts benennt.
 *
 * DER STERN DARF NICHT LÜGEN. Er gehört an genau die Felder, deren Fehlen das
 * Formular tatsächlich zurückweist — ein Stern an einem Feld, das man leer
 * lassen kann, ist genauso irreführend wie ein fehlender an einem, das man
 * nicht leer lassen darf. Deshalb wird `required` NICHT mitgesetzt: die
 * Prüfung des Browsers käme mit eigenen Meldungen in einer anderen Sprache
 * und einer anderen Reihenfolge als die der App.
 */
export function Beschriftung({ label, pflicht, id }: { label: string; pflicht?: boolean; id: string }) {
  return (
    <span className="flex items-baseline gap-1">
      {/* Beschriftungen begleiten den Wert; Überschriften gliedern das Formular. */}
      <label htmlFor={id} className="text-meta font-normal text-ink-muted">
        {label}
      </label>
      {/*
        DER STERN STEHT NEBEN DEM LABEL, NICHT DARIN.

        Im Label wäre er Teil von dessen Text — das Feld hiesse dann „Von *"
        statt „Von". Für den Vorleser fängt `aria-hidden` das ab, für alles
        andere nicht: jede Suche nach der Beschriftung, in der App wie im
        Test, müsste ab dann den Stern mitraten. Fünfzehn bestehende Tests
        haben genau das gemeldet, als er noch drinstand.
      */}
      {/* `leading-none`: sonst macht der Stern die Beschriftungszeile höher
          als die eines Feldes ohne Stern, und zwei Felder nebeneinander
          stehen um ein paar Pixel versetzt. */}
      {pflicht && (
        <span aria-hidden="true" className="leading-none text-danger">
          *
        </span>
      )}
    </span>
  );
}

/**
 * Die Erklärung des Sterns, einmal je Formular.
 *
 * Ein Zeichen, das nirgends erklärt wird, ist eine Vermutung. Steht unter dem
 * Formular, nicht darüber: wer ausfüllt, liest von oben nach unten und
 * braucht die Erklärung erst, wenn ihm der Stern zum ersten Mal begegnet ist.
 */
export function Pflichthinweis() {
  return (
    <p className="text-meta text-ink-muted">
      <span aria-hidden="true" className="text-danger">
        *
      </span>{' '}
      Pflichtfeld
    </p>
  );
}

interface InputFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  id: string;
  /** Ohne dieses Feld weist das Formular ab — sichtbar als Stern. */
  pflicht?: boolean;
  /** Welche Tastatur am Telefon aufgeht — nach der Art des Feldes (`lib/tastatur.ts`, Regel in `style.md`). */
  tastatur?: Tastatur;
  /**
   * Fester Text vor der Eingabe, im selben Rahmen („WN-“ vor dem Kennzeichen).
   * Er gehört nicht zum Wert und steht deshalb auch nicht im Namen des Felds.
   */
  vorsatz?: string;
  /**
   * Ein kurzer Zusatz unter dem Feld („im Betrieb seit“). In der Beschriftung
   * brach er bei zwei Feldern nebeneinander um, und das eine Feld stand tiefer
   * als das andere (D4-A7).
   */
  hint?: string;
  /**
   * Die Einheit als Beigabe am rechten Rand des Felds („€/h“, „%“, „Tage“;
   * D3-C12). Sie gehört nicht zum Wert — „78“ bleibt „78“ —, steht nicht im
   * Namen des Felds und wird als Beschreibung mitgelesen. Die Zahl davor
   * steht rechtsbündig bei ihr.
   */
  einheit?: string;
}

/**
 * Beschriftetes Eingabefeld — Label ist Pflicht (Barrierearmut).
 *
 * Bei Datum und Uhrzeit steht der Wert darunter deutsch, wo das Gerät das
 * Feld in seinem eigenen Format zeichnet (U10, E5: das Rad des Geräts
 * bleibt, der Text daneben ist immer deutsch — `zeitfeldDeutsch`). Für die
 * Vorlesehilfe ist die Zeile ausgeblendet: sie liest den Wert im Feld.
 */
export function InputField({ label, id, pflicht, tastatur, vorsatz, hint, einheit, className = '', ...rest }: InputFieldProps) {
  const zeitfeld = istZeitfeld(rest.type);
  // Auch ohne `value` (ungesteuertes Feld) folgt die Zeile der Eingabe.
  const [eigenerWert, setEigenerWert] = useState(String(rest.defaultValue ?? ''));
  const [klartext, setKlartext] = useState(false);
  const passwort = rest.type === 'password';
  const wert = rest.value !== undefined ? String(rest.value ?? '') : eigenerWert;
  const deutsch = zeitfeld && !geraetZeigtDeutsch(rest.type as 'date') ? zeitfeldDeutsch(wert, rest.type as 'date') : '';
  // Fehler, Zusatz und Einheit gehören alle zur Ansage — keines verdrängt das andere.
  const beschrieben = [rest['aria-describedby'], einheit && `${id}-einheit`, hint && `${id}-hint`].filter(Boolean).join(' ') || undefined;
  const eingabe = (
    <input
      id={id}
      aria-required={pflicht || undefined}
      className={`${fieldBase} ${vorsatz ? 'flex-1 rounded-l-none' : ''} ${className}`}
      {...(tastatur && TASTATUR[tastatur])}
      {...rest}
      type={passwort && klartext ? 'text' : rest.type}
      aria-describedby={beschrieben}
      onChange={zeitfeld && rest.value === undefined ? (e) => { setEigenerWert(e.target.value); rest.onChange?.(e); } : rest.onChange}
    />
  );
  return (
    <div className="flex flex-col gap-1.5">
      <Beschriftung label={label} pflicht={pflicht} id={id} />
      {vorsatz ? (
        <div className="flex">
          <span aria-hidden="true" className="flex shrink-0 items-center rounded-l border border-r-0 border-line-strong bg-surface-2 px-3 text-base text-ink-muted">
            {vorsatz}
          </span>
          {eingabe}
        </div>
      ) : einheit ? (
        <div className="feld-beigabe feld-einheit" data-kurz={einheit.length === 1 || undefined} data-lang={einheit.length > 4 || undefined}>
          {eingabe}
          <span id={`${id}-einheit`}>{einheit}</span>
        </div>
      ) : passwort ? (
        /*
          PASSWORT ANZEIGEN (D4-C7): am Telefon mit Handschuhen vertippt man
          sich blind. Der Knopf steht im Feld; sein Name nennt das Feld, ohne
          dass eine Suche nach der Beschriftung ihn für das Feld hält.
        */
        <div className="feld-beigabe feld-passwort">
          {eingabe}
          <button type="button" aria-controls={id} aria-pressed={klartext} onClick={() => setKlartext((k) => !k)}>
            {klartext ? 'Verbergen' : 'Anzeigen'}<span className="sr-only">: {label}</span>
          </button>
        </div>
      ) : eingabe}
      {deutsch && <p className="feld-deutsch" aria-hidden="true">{deutsch}</p>}
      {hint && <p id={`${id}-hint`} className="text-meta text-ink-muted">{hint}</p>}
    </div>
  );
}

interface TextareaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  id: string;
  /** Wie beim Eingabefeld: die Beschriftung sagt „Pflicht“ (etwa der Grund einer Rücknahme). */
  pflicht?: boolean;
}

/**
 * Mehrzeiliges Feld mit Beschriftung — für Beschreibungen, die beim Anlegen
 * und in der Akte gleich aussehen sollen (Testbericht 30.09.2026, G5).
 */
export function TextareaField({ label, id, pflicht, className = '', rows = 3, ...rest }: TextareaFieldProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <Beschriftung label={label} pflicht={pflicht} id={id} />
      <textarea id={id} rows={rows} className={`${fieldBase} ${className}`} {...rest} />
    </div>
  );
}

interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  id: string;
  /** Ohne eine Wahl weist das Formular ab — sichtbar als Stern. */
  pflicht?: boolean;
  children: ReactNode;
}

/**
 * Wie viele Zeichen eine Option höchstens haben darf, damit sie in einer
 * halben Formularzeile ganz zu lesen ist. Gemessen in Poppins 16 px: die
 * schmalste halbe Spalte (Seitenfenster, 190 px) fasst nach Polster und
 * Pfeil rund 140 px Text, also gut fünfzehn Zeichen.
 */
const HALBE_ZEILE_ZEICHEN = 15;

/** Der Text der längsten Option — auch in `optgroup`s und aus Listen. */
function laengsteOption(children: ReactNode): number {
  let laengste = 0;
  Children.forEach(children, (kind) => {
    if (!isValidElement<{ children?: ReactNode }>(kind)) return;
    if (kind.type === 'optgroup') {
      laengste = Math.max(laengste, laengsteOption(kind.props.children));
    } else if (kind.type === 'option') {
      const text = Children.toArray(kind.props.children)
        .filter((t) => typeof t === 'string' || typeof t === 'number')
        .join('');
      laengste = Math.max(laengste, text.length);
    }
  });
  return laengste;
}

export function SelectField({
  label,
  id,
  pflicht,
  className = '',
  children,
  ...rest
}: SelectFieldProps) {
  /*
    LANGE WAHLMÖGLICHKEITEN BEKOMMEN DIE GANZE ZEILE (Testbericht Runde 6,
    G14). Optionen brechen nicht um: in der halben Spalte eines `FormGrid`
    stand „Tagesgrenze (Überstunden j…“ und „Nicht festgelegt (zählt wie
    Fa…“. Entschieden wird an der längsten Option, nicht an der gewählten —
    sonst spränge das Formular beim Wählen. Ausserhalb eines `FormGrid`
    wirkt die Klasse nicht.
  */
  const breit = laengsteOption(children) > HALBE_ZEILE_ZEICHEN;
  return (
    <div className={breit ? 'feld-breit flex min-w-0 flex-col gap-1.5' : 'flex min-w-0 flex-col gap-1.5'}>
      {label && <Beschriftung label={label} pflicht={pflicht} id={id} />}
      <select
        id={id}
        aria-required={pflicht || undefined}
        className={`${fieldBase} ${className}`}
        {...rest}
      >
        {children}
      </select>
    </div>
  );
}

interface CheckboxFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: ReactNode;
  id: string;
}

/**
 * Checkbox mit großem Touch-Ziel und einheitlichem Label — seit E95 nur für
 * Auswahl aus einer Liste, Abhaken und eine Bestätigung; jedes Ein/Aus ist
 * ein `Schalter`.
 *
 * Das Aussehen steckt in `.checkbox` (index.css) und nicht hier: es gibt
 * sieben weitere Kästchen in der App, die nicht durch diesen Baustein laufen
 * — eine Klasse ist die einzige Fassung, die alle acht gleich hält.
 */
export function CheckboxField({ label, id, className = '', ...rest }: CheckboxFieldProps) {
  return (
    <label htmlFor={id} className="flex min-h-touch cursor-pointer items-center gap-3 text-fliess text-ink">
      <input id={id} type="checkbox" className={`checkbox ${className}`} {...rest} />
      {label}
    </label>
  );
}

/** Responsives Formular-Raster: 1 Spalte mobil, mehrspaltig ab sm. */
export function FormGrid({ children, cols = 2 }: { children: ReactNode; cols?: 1 | 2 | 3 }) {
  const map = { 1: '', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-2 lg:grid-cols-3' };
  // `feld-breit` (eine Auswahl mit langen Optionen) nimmt die ganze Zeile.
  return <div className={`grid grid-cols-1 gap-4 [&>.feld-breit]:col-span-full ${map[cols]}`}>{children}</div>;
}
