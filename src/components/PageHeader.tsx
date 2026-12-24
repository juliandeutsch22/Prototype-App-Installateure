import { useContext, useLayoutEffect, useRef, type ReactElement, type ReactNode } from 'react';
import { Link, useInRouterContext, useLocation } from 'react-router-dom';
import { SeitenHilfeKnopf } from './SeitenHilfe';
import { Modulskizze, Stempel, type SkizzenMotiv } from './Planlinie';
import { BereichsKopf, UnterreiterAnmeldung, UnterreiterLeiste } from './unterreiterLeiste';
import { gruppeVon } from '@/app/navigation';
import { wortfugen } from '@/lib/wortfugen';
import { mitListenAdresse } from '@/lib/listenAdresse';
import { useKopfTitel } from './KopfTitel';
import { aktionSymbol, useEinziehen } from './useEinziehen';
import Icon from './Icon';
import { useAmHandy } from '@/lib/breiten';

/*
  DIE SKIZZE JE BEREICH (Planlinie, Seitenplan). Zentral nach der Adresse der
  Listenseite, damit jede Hauptseite ihren Akzent ohne eigene Zeile bekommt —
  und keine Akte, kein Unterreiter: dort ist die Adresse eine andere, und die
  Seite hat ihren eigenen Akzent (Eckmarken) oder keinen. Die Einsatzplanung
  fehlt mit Absicht: ihr Akzent ist das Raster der Planungsfläche.
*/
const SKIZZE_JE_SEITE: Record<string, SkizzenMotiv> = {
  '/': 'bau',
  '/admin-projects': 'baustelle',
  '/my-projects': 'baustelle',
  '/worksheets': 'schein',
  '/quotes': 'angebot',
  '/customers': 'kunde',
  '/wartungen': 'wartung',
  '/invoices': 'rechnung',
  '/costing': 'waage',
  '/time': 'zeit',
  '/vacations': 'zeit',
  '/sonderurlaub': 'zeit',
  '/accounting': 'team',
  '/user-mgmt': 'team',
  '/material': 'lager',
  '/anforderungen': 'lager',
  '/lager': 'lager',
  '/settings': 'einstellungen',
};

/*
  BESCHREIBUNG ODER AUSKUNFT (Textregel 1, `style.md` „Text und Punkte“). Eine
  Zeile unter dem Titel, nicht zwei: der Kopf hat drei feste Zeilen (E31).
*/
type Unterzeile =
  | {
    /** Beschreibt die Seite (bloßer Text) oder trägt die Angaben einer Akte (Bausteine). */
    subtitle?: ReactNode;
    auskunft?: never;
  }
  | {
    subtitle?: never;
    /**
     * Eine Angabe, die sich ändert — Datum, Dateiname, Zahl. Bleibt auf jeder
     * Breite stehen und steht nie in der Hilfe: als bloßer `subtitle` gälte
     * derselbe Text als Beschreibung und verschwände am Handy.
     */
    auskunft?: ReactNode;
  };

/**
 * DER SEITENKOPF DER LINIE „LOT“ (Regel 2): überall gleich gebaut.
 *
 *   Ortszeile   klein und grau über dem Titel (wo bin ich, welcher Tag);
 *               ohne Angabe die Gruppe aus dem Menü („Aufträge“, „Geld“ …)
 *   Titel       30 px am Tablet und Schreibtisch, 24 px am Handy, halbfett
 *   Meta        eine Zeile darunter
 *   Stand       die Kennzahlen der Seite als ruhige Zeile (E24)
 *   rechts      „Hilfe zu dieser Seite“, das ⋯ der Seite, die Hauptaktion
 *
 * AM HANDY (V11) steht Neues als Plus neben dem Titel und verdeckt nichts;
 * rollt der Kopf weg, wartet es als Kreis im Daumenbereich (`useEinziehen`).
 * Eine Aktion, die ihr Wort braucht („Wareneingang“, „Rechnung stellen“),
 * und jede Aktion einer Akte steht mit ihrem Wort unter dem Titel — so hat
 * der Name die ganze Breite.
 *
 * DER STAND GEHÖRT ZUM KOPF (E24, 25.10.2026). Als eigener Streifen zwischen
 * zwei Linien stand er zwischen Kopf und Arbeit und machte aus einem Block
 * drei. Im Kopf liest er sich wie der Kopf eines Dokuments: was die Seite
 * ist, und wie sie gerade steht.
 *
 * SEIT DER PLANLINIE (E30, 30.10.2026) IST ER EIN PLANKOPF: der Stand steht
 * als Schriftfeld über die ganze Breite — gleich breite Felder wie im
 * Schriftfeld einer Zeichnung, rechts die Skizze des Bereichs, darunter das
 * Lineal. Ohne Kennzahlen gibt es kein Schriftfeld (und keine Skizze): es
 * wird keine Zahl erfunden, um ein Feld zu füllen.
 *
 * DREI FESTE ZEILEN (E31, 31.10.2026): Ortszeile, Titelzeile, Meta. Die
 * Knöpfe rechts gehören zur Titelzeile und stehen mittig zu ihrer ersten
 * Zeile — vorher hingen sie oben an der Ortszeile und saßen 15 px über der
 * Mitte der Überschrift. Ein Rückweg (Akte, Angebot) steht IN der
 * Ortszeile statt darüber; so beginnt jede Seite auf derselben Höhe.
 */
export default function PageHeader({
  title,
  subtitle,
  auskunft,
  ort,
  action,
  mehr,
  hilfe,
  stand,
  stempel,
  stempelZusatz,
  skizze,
  nebenAktion,
  zurueck,
}: Unterzeile & {
  title: string;
  /** Ortszeile über dem Titel. */
  ort?: ReactNode;
  /**
   * Die EINE Hauptaktion der Seite (Muster 1 und 2 der Hauptaktion, U1). Ein
   * Knopf, keine Gruppe: zwei Knöpfe nebeneinander wurden am Handy zu zwei
   * halben Balken (Baustellenakte). Den Nebenweg einer Akte trägt `AktenKopf.zweit`,
   * Seltenes das ⋯ (`mehr`). Die Wächter in `bedienregeln.test.ts` prüfen das.
   */
  action?: ReactElement | false | null;
  /** Das ⋯-Menü der Seite (ein `RowMenu`); das einzige ⋯ im Seitenkopf. */
  mehr?: ReactNode;
  /** Einleitung für „Hilfe zu dieser Seite“, vor den gesammelten Erklärungen. */
  hilfe?: ReactNode;
  /** Der Stand der Seite — eine `MetricRow` (oder ihr Platzhalter); wird zum Schriftfeld. */
  stand?: ReactNode;
  /** Nummernstempel neben dem Titel — bei Akten (PR-, AN-, RE-Nummer). */
  stempel?: ReactNode;
  /**
   * Der Stand der Akte als Wort neben dem Stempel — nur am Handy, wo das
   * Schriftfeld nicht im Kopf steht (D1, E86). Ab dem Tablet steht er dort.
   */
  stempelZusatz?: ReactNode;
  /**
   * Die Skizze im Schriftfeld. Ohne Angabe die des Bereichs nach der Adresse
   * (`SKIZZE_JE_SEITE`); `false`, wo die Seite einen anderen Akzent trägt.
   */
  skizze?: SkizzenMotiv | false;
  /**
   * Ein Weg, der nur ab dem Tablet im Kopf steht (Start: „Einsatzplanung“ — dort ist die untere Leiste
   * schon der Weg).
   */
  nebenAktion?: ReactElement | false | null;
  /** Der Weg zurück (Akte, Angebot) — steht als Ortszeile, nicht darüber. */
  zurueck?: { to: string; text: string };
}) {
  const imRouter = useInRouterContext();
  /*
    BESCHREIBUNG ODER ANGABE (D1, E86). Ein Untertitel als bloßer Text
    beschreibt die Seite („Anfordern, Lieferung verfolgen, zurückgeben“) —
    am Handy steht er in der Hilfe, damit der Inhalt früher beginnt. Ein
    Untertitel aus Bausteinen trägt Angaben (Adresse, Datum, Stand) und
    bleibt überall stehen. Für eine Auskunft, die nur Text ist, gibt es
    `auskunft`.
  */
  const beschreibung = typeof subtitle === 'string' ? subtitle : undefined;
  const h1 = useRef<HTMLHeadingElement>(null);
  const satz = useRef<HTMLSpanElement>(null);
  useKopfTitel(h1, satz, title);
  const gefugt = wortfugen(title);
  const leiste = useContext(UnterreiterLeiste);
  const bereich = useContext(BereichsKopf);
  const anmelden = useContext(UnterreiterAnmeldung);
  // Vor dem Zeichnen: sonst stünde die Leiste einen Augenblick doppelt.
  useLayoutEffect(() => anmelden?.(), [anmelden]);
  const daumen = useRef<HTMLDivElement>(null);
  const amHandy = useAmHandy();
  // In einer Akte sagte ein bloßes Plus nicht, was entsteht („Einsatz planen“): dort bleibt das Wort.
  const symbol = zurueck ? null : aktionSymbol(action);
  const mitWort = amHandy && !symbol;
  useEinziehen(daumen, !!symbol);
  return (
    <div className="plankopf">
      <div className="seitenkopf" data-akte={zurueck ? '' : undefined}>
        {zurueck ? (
          <p className="seitenkopf-ort"><Link to={mitListenAdresse(zurueck.to)} className="seitenkopf-zurueck">← {zurueck.text}</Link></p>
        ) : ort ? <p className="seitenkopf-ort">{ort}</p> : imRouter ? <OrtAusDemMenue titel={title} /> : null}
        <div className="seitenkopf-zeile">
          <div className="plankopf-titel">
            {/*
              Ein Block im Titel, damit seine Höhe ohne das Polster messbar ist
              (Raster, E86). Trägt der Titel Wortfugen, steht er zweimal: mit
              den unsichtbaren Trennzeichen für das Auge, ohne sie für
              Vorlesehilfe, Suche und Kopieren — sonst hieße die Überschrift
              „Handwerks‐scheine“, sobald jemand sie vorliest oder sucht.
            */}
            <h1 ref={h1}>
              {gefugt === title
                ? <span ref={satz} className="titel-satz">{title}</span>
                : <><span ref={satz} className="titel-satz" aria-hidden="true">{gefugt}</span><span className="sr-only">{title}</span></>}
            </h1>
            {stempel && <Stempel gross>{stempel}</Stempel>}
            {stempelZusatz && <span className="plankopf-zusatz">{stempelZusatz}</span>}
          </div>
          <div className="seitenkopf-rechts">
            <SeitenHilfeKnopf seite={title} einleitung={hilfe} beschreibung={beschreibung} />
            {mehr}
            {nebenAktion}
            {action && !mitWort && (
              <div ref={daumen} className="daumen" data-symbol={symbol ?? undefined} data-ruhig={symbol && istRuhig(action) ? '' : undefined}>
                {action}
                {symbol && <span className="daumen-symbol" aria-hidden="true"><Icon name={symbol} size={22} /></span>}
              </div>
            )}
          </div>
        </div>
        {auskunft && <div className="seitenkopf-meta">{auskunft}</div>}
        {/* Ein Satz, der die Seite nur beschreibt, steht in ihrer Hilfe (D1, E86; seit V11 auf jeder Breite). */}
        {subtitle && !beschreibung && <div className="seitenkopf-meta">{subtitle}</div>}
        {action && mitWort && <div className="seitenkopf-aktion">{action}</div>}
      </div>
      {/*
        Die Reiter des Bereichs, gleich unter dem Titel: sie sagen, welche Seite
        das ist — die Kennzahlen darunter gehören schon zu ihr. In einer Akte
        (`zurueck`) keine, dort führt der Rückweg hinaus.
      */}
      {!zurueck && bereich?.reiter}
      {stand && (
        <>
          <div className="schriftfeld seitenkopf-stand">
            {stand}
            {imRouter && skizze !== false && <SkizzeDerSeite skizze={skizze} />}
          </div>
          <div className="lineal" aria-hidden="true" />
        </>
      )}
      {leiste}
    </div>
  );
}

/** Ein Zweitknopf als Hauptaktion („Antrag stellen“, solange Anträge warten): sein Plus steht dunkel auf hell. */
const istRuhig = (aktion: ReactElement) => (aktion.props as { variant?: string }).variant === 'secondary';

/*
  Die Skizze im Endfeld des Schriftfelds, ab dem Tablet. Am Handy keine:
  neben dem Titel schob sie die Überschrift um 26 px nach unten, und die
  Seiten begannen je nach Bereich auf verschiedener Höhe (E31).
*/
function SkizzeDerSeite({ skizze }: { skizze?: SkizzenMotiv }) {
  const pfad = useLocation().pathname;
  const motiv = skizze ?? SKIZZE_JE_SEITE[pfad];
  if (!motiv) return null;
  return <div className="schriftfeld-skizze"><Modulskizze motiv={motiv} /></div>;
}

/*
  DIESELBE ORTSZEILE AUF JEDER SEITE (Design-Entwurf, Punkt 1). Vorher
  trugen manche Seiten sie („Geld“, „Team“), andere nicht — der Kopf sah
  von Seite zu Seite anders aus. Wo eine Seite nichts Eigenes sagt (eine
  Akte ihren Typ, ein Rückweg), steht die Gruppe aus dem Menü.
*/
function OrtAusDemMenue({ titel }: { titel: string }) {
  const pfad = useLocation().pathname;
  // Mit der Hülle der Name, den der Bereich für diese Rolle trägt („Zeit“ statt „Team“).
  const gruppe = useContext(BereichsKopf)?.name ?? gruppeVon(pfad);
  if (!gruppe) return null;
  // „KUNDEN / Kunden“ sagt zweimal dasselbe. Die Zeile bleibt leer stehen: der Titel beginnt auf jeder Seite gleich hoch.
  return gruppe === titel ? <p className="seitenkopf-ort" aria-hidden="true">&nbsp;</p> : <p className="seitenkopf-ort">{gruppe}</p>;
}
