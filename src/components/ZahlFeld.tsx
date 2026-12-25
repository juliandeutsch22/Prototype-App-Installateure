import { useEffect, useState, type ComponentProps, type InputHTMLAttributes } from 'react';
import { InputField } from './Field';
import { leseZahl, zahlAlsText, type ZahlBereich } from '@/lib/zahl';
import { TASTATUR, type Tastatur } from '@/lib/tastatur';

type Basis = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'inputMode'>;
/** Die Beigaben des Felds: Einheit und Zusatz (`InputField`). */
type Beigaben = Pick<ComponentProps<typeof InputField>, 'einheit' | 'hint'>;

/*
  MIT MINUS EINE ANDERE TASTATUR (Durchsicht 23.11.2026, D1-A22): die
  Zifferntastatur des iPhones hat ein Komma, aber kein Minus — ein negativer
  Start-Saldo ließ sich dort nicht eintippen.
*/
const zahlTastatur = (negativ?: boolean): Tastatur => (negativ ? 'vorzeichen' : 'komma');

/**
 * EIN FELD FÜR BETRÄGE UND MENGEN (Testbericht 30.09.2026, M15).
 *
 * Text statt `type="number"`: ein Zahlenfeld des Browsers liefert bei
 * „7.500,50“ einen leeren Wert, und daraus wurde 0 — still. Hier bleibt der
 * Text, wie er getippt wurde, gelesen wird mit `leseZahl`, und was sich nicht
 * eindeutig lesen lässt, steht unter dem Feld. Gemeldet wird nach dem
 * Verlassen des Feldes, nicht bei jedem Tastendruck — „7.“ ist auf dem Weg
 * zu „7.500,50“ kein Fehler.
 *
 * Der Wert bleibt TEXT beim Aufrufer; zur Zahl wird er beim Speichern mit
 * `leseZahl`/`zahlOder`. So geht keine Eingabe verloren, die noch nicht fertig ist.
 */
export default function ZahlFeld({
  id,
  label,
  value,
  onChange,
  pflicht,
  negativ,
  tastatur,
  bereich,
  ...rest
}: Basis & Beigaben & {
  id: string;
  label: string;
  value: string | number;
  onChange: (text: string) => void;
  pflicht?: boolean;
  /** Negative Werte zulassen (etwa eine Rückzahlung). */
  negativ?: boolean;
  /** Nur, wo es von der Regel abweicht: `komma` an einem Feld, dessen Minus die seltene Ausnahme ist. */
  tastatur?: Tastatur;
  /** Was das Feld annimmt; außerhalb steht der Fehler darunter, und gespeichert wird nicht. */
  bereich?: ZahlBereich;
}) {
  const [verlassen, setVerlassen] = useState(false);
  const fehler = verlassen ? leseZahl(String(value ?? ''), { negativ, bereich }).fehler : null;
  return (
    <div>
      <InputField
        id={id}
        label={label}
        pflicht={pflicht}
        type="text"
        tastatur={tastatur ?? zahlTastatur(negativ)}
        autoComplete="off"
        value={String(value ?? '')}
        data-zahl={negativ ? 'negativ' : ''}
        data-ab={bereich?.ab}
        data-bis={bereich?.bis}
        aria-invalid={fehler ? true : undefined}
        aria-describedby={fehler ? `${id}-fehler` : undefined}
        {...rest}
        onChange={(e) => onChange(e.target.value)}
        onBlur={(e) => {
          setVerlassen(true);
          rest.onBlur?.(e);
        }}
      />
      {fehler && (
        <p id={`${id}-fehler`} className="mt-1 text-meta text-danger" aria-live="polite">
          {fehler}
        </p>
      )}
    </div>
  );
}

/**
 * Dasselbe ohne Beschriftung — für Tabellenzellen (Positionen), die ihre
 * Beschriftung über `aria-label` tragen.
 */
export function ZahlEingabe({
  value,
  onChange,
  negativ,
  stellen,
  className = '',
  ...rest
}: Basis & {
  value: string | number;
  onChange: (text: string) => void;
  negativ?: boolean;
  /** Höchstens so viele Nachkommastellen, wie die Spalte speichert (N-G-4). */
  stellen?: number;
}) {
  const [verlassen, setVerlassen] = useState(false);
  const fehler = verlassen ? leseZahl(String(value ?? ''), { negativ, stellen }).fehler : null;
  return (
    <>
      <input
        type="text"
        {...TASTATUR[zahlTastatur(negativ)]}
        autoComplete="off"
        value={String(value ?? '')}
        data-zahl={negativ ? 'negativ' : ''}
        data-stellen={stellen}
        aria-invalid={fehler ? true : undefined}
        title={fehler ?? undefined}
        className={`${className} ${fehler ? 'border-danger' : ''}`}
        {...rest}
        onChange={(e) => onChange(e.target.value)}
        onBlur={(e) => {
          setVerlassen(true);
          rest.onBlur?.(e);
        }}
      />
      {fehler && <span className="mt-1 block text-meta text-danger">{fehler}</span>}
    </>
  );
}

/**
 * Eine Tabellenzelle für eine Zahl, die der Aufrufer als ZAHL hält (etwa die
 * Positionen einer Rechnung). Der getippte Text bleibt hier stehen, bis er
 * lesbar ist; erst dann geht die Zahl hinaus. Ändert sich die Zahl von aussen
 * (Neuaufbau der Vorschau), folgt der Text.
 */
export function ZahlZelle({
  wert,
  onWert,
  negativ,
  stellen,
  ...rest
}: Basis & {
  wert: number;
  onWert: (n: number) => void;
  negativ?: boolean;
  /** Höchstens so viele Nachkommastellen, wie die Spalte speichert (N-G-4). */
  stellen?: number;
}) {
  const [text, setText] = useState(zahlAlsText(wert));
  useEffect(() => {
    if (leseZahl(text, { negativ, stellen }).wert !== wert) setText(zahlAlsText(wert));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wert]);
  return (
    <ZahlEingabe
      {...rest}
      negativ={negativ}
      stellen={stellen}
      value={text}
      onChange={(t) => {
        setText(t);
        const g = leseZahl(t, { negativ, stellen });
        if (g.fehler === null) onWert(g.wert ?? 0);
      }}
    />
  );
}

/**
 * Das beschriftete Feld für eine Zahl, die der Aufrufer als ZAHL hält (etwa
 * die Sätze eines Betriebs). Wie `ZahlZelle`: der Text bleibt stehen, bis er
 * lesbar ist — sonst würde aus „65,“ sofort „65“, und „65,5“ liesse sich
 * nicht tippen. Leer geht als `null` hinaus.
 */
export function ZahlWertFeld({
  id,
  label,
  wert,
  onWert,
  negativ,
  pflicht,
  leerAls = null,
  bereich,
  ...rest
}: Basis & Beigaben & {
  id: string;
  label: string;
  wert: number | null | undefined;
  onWert: (n: number | null) => void;
  negativ?: boolean;
  pflicht?: boolean;
  /**
   * Welche Zahl der Aufrufer aus einem leeren Feld macht (etwa 0 bei einer
   * Menge). Dann springt ein geleertes Feld nicht auf „0“ zurück, während
   * jemand noch tippt.
   */
  leerAls?: number | null;
  /** Wie bei `ZahlFeld`: außerhalb geht keine Zahl hinaus. */
  bereich?: ZahlBereich;
}) {
  const [text, setText] = useState(zahlAlsText(wert ?? null));
  useEffect(() => {
    if ((leseZahl(text, { negativ, bereich }).wert ?? leerAls) !== (wert ?? null)) setText(zahlAlsText(wert ?? null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wert]);
  return (
    <ZahlFeld
      {...rest}
      id={id}
      label={label}
      pflicht={pflicht}
      negativ={negativ}
      bereich={bereich}
      value={text}
      onChange={(t) => {
        setText(t);
        const g = leseZahl(t, { negativ, bereich });
        if (g.fehler === null) onWert(g.wert);
      }}
    />
  );
}
