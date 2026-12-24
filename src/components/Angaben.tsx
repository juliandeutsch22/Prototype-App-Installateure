import { Fragment, isValidElement, type ReactNode } from 'react';

/**
 * GEMESSENES IN EINER BEGLEITZEILE (E-V3, Paket 11 der Durchsicht vom
 * 23.11.2026): Nummer, Uhrzeit, Stunden, Menge, Betrag — in Plex Mono, in der
 * Schriftgröße der Zeile, ohne Rahmen und nie umgebrochen. Das Datum einer
 * Meta-Zeile gehört nicht hierher, es bleibt in DM Sans.
 *
 * NICHT DER STEMPEL UND NICHT `.nr`. Der Stempel (`ListRow nummer`,
 * `.zeile-nr`) ist gerahmt und steht nur an der einen Nummer neben dem Titel;
 * `.nr` heißt allein „nicht am Bindestrich umbrechen“ und liegt auch auf
 * Telefonnummern, Mengen und Datum — eine Schrift dort träfe sie alle.
 */
export function Nummer({ children }: { children: ReactNode }) {
  return <span className="nummer">{children}</span>;
}

const istLeer = (t: ReactNode) => t == null || typeof t === 'boolean' || t === '';
const istGemessen = (t: ReactNode) => isValidElement(t) && t.type === Nummer;
/** Ein Text kann seinen Punkt schon mitbringen („Bad · Familie Huber“, `baustellenTitel`) — er zählt dann als zwei Angaben. */
const wortangaben = (t: ReactNode) => (typeof t === 'string' ? t.split('·').length : 1);

/** So viele Wortangaben trägt eine Zeile; zwischen zweien steht der eine Punkt. */
const HOECHSTENS = 2;

/**
 * DIE TEILE EINER BEGLEITZEILE (Punktregel, `style.md` „Text und Punkte“) —
 * statt `join(' · ')`. Mit `join` trug eine Zeile je nach Daten zwei bis
 * sechs Teile und ebenso viele Punkte; hier kennt eine Stelle die Höchstzahl:
 *
 *   - ein Punkt nur zwischen zwei Wortangaben, höchstens einer je Zeile;
 *   - vor und nach Gemessenem (`Nummer`) ein fester Abstand statt des Punkts
 *     (E-B18);
 *   - eine dritte Wortangabe beginnt eine neue Zeile — nichts fällt weg.
 *
 * Leere Teile (`null`, `false`, `''`) bleiben aus, wie bisher mit
 * `filter(Boolean)`. Können alle fehlen, entscheidet der Aufrufer, ob es die
 * Zeile gibt. Der Punkt hängt am Wort davor: keine Zeile beginnt mit ihm.
 *
 * Für `title`, `aria-label` und `<option>` weiter eine Zeichenkette: dort
 * gibt es keinen Abstand und keine Schrift, nur das Zeichen trennt.
 */
export default function Angaben({ teile }: { teile: ReactNode[] }) {
  const zeilen: ReactNode[][] = [];
  let worte = 0;
  for (const teil of teile) {
    if (istLeer(teil)) continue;
    const gewicht = istGemessen(teil) ? 0 : wortangaben(teil);
    if (!zeilen.length || worte + gewicht > HOECHSTENS) {
      zeilen.push([]);
      worte = 0;
    }
    worte += gewicht;
    zeilen[zeilen.length - 1].push(teil);
  }
  const zeile = (z: ReactNode[]) => z.map((teil, i) => (
    <Fragment key={i}>
      {i > 0 && (istGemessen(teil) || istGemessen(z[i - 1])
        // Das Leerzeichen bleibt für Vorlesehilfe, Suche und Kopieren; die Breite gibt der Stil.
        ? <span className="angaben-abstand"> </span>
        : '\u00a0· ')}
      {teil}
    </Fragment>
  ));
  if (zeilen.length < 2) return <>{zeilen.map(zeile)}</>;
  return <>{zeilen.map((z, i) => <Fragment key={i}>{i > 0 && ' '}<span className="block">{zeile(z)}</span></Fragment>)}</>;
}
