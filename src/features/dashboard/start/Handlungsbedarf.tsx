import { useState } from 'react';
import { Link } from 'react-router-dom';
import Icon from '@/components/Icon';
import OhneUmbruch from '@/components/OhneUmbruch';
import { summe, type Abschnitt, type Ton, type Zeile } from './abschnitte';
import { ausgeblendetText } from './einrichtung';

/*
  DIE ZEICHEN DER STARTSEITE (Planlinie B3). „Leise“ heißt hier: zu tun, aber
  ohne Eile (einplanen, zuteilen, nachbestellen) — also der offene Kreis mit
  gedämpftem Wort, nicht der Haken von „erledigt“.
*/
const TON: Record<Ton, string> = {
  fehl: 'stand-fehl',
  warn: 'stand-warn',
  leise: 'stand-offen stand-leise-wort',
  ok: 'stand-erledigt',
  info: 'stand-geplant',
  abwesend: 'stand-storniert',
  einsatz: 'stand-info',
};

/** Der Abschnitt der Leitung, der nicht heute sein muss (`themen.ts`). */
const WOCHE = 't-woche';

/**
 * Eine Zeile: Titel, ein Detail, Status (Punkt + grauer Text, Rot nur für
 * Überfälliges), am Ende der nächste Schritt als Knopf oder, wo es keinen
 * eigenen gibt, der Pfeil. In schmalen Karten steht der Status vorn in der
 * Detailzeile, am Schreibtisch rechts — so wird der Titel nie abgeschnitten.
 *
 * DER KNOPF IST EIN BILD, KEIN ZWEITES ZIEL (V11): die ganze Zeile ist der
 * Verweis und trifft sich mit 44 px überall.
 */
function EintragZeile({ z }: { z: Zeile }) {
  const status = z.status && <span className={`stand ${TON[z.status.ton]}`}>{z.status.text}</span>;
  const inhalt = (
    <>
      <span className="start-text min-w-0 flex-1">
        <span className="start-titel block font-normal text-ink-deep"><OhneUmbruch text={z.titel} /></span>
        {(z.detail || z.status) && (
          // Fließtext, nicht Flexbox: bricht das Detail um, bleibt der Punkt
          // beim Status und das Detail läuft in der nächsten Zeile weiter.
          <span className="start-detail mt-0.5 block text-meta text-ink-muted">
            {/* Am Telefon steht der Status vorn in der Detailzeile. */}
            {status && <span className="start-status-vorn">{status}{z.detail && <span aria-hidden="true"> · </span>}</span>}
            <OhneUmbruch text={z.detail} />
          </span>
        )}
      </span>
      {status && <span className="start-status-rechts shrink-0">{status}</span>}
      {z.schritt
        ? <span className="start-schritt">{z.schritt}</span>
        : (z.to || z.oeffnen) && <Icon name="weiter" size={16} className="zeile-pfeil shrink-0" />}
    </>
  );
  return (
    <li className="border-t border-line first:border-t-0">
      {z.oeffnen ? (
        /*
          EIN KNOPF, KEIN VERWEIS (E98): die Zeile öffnet ein Fenster und
          bleibt auf der Seite. `data-vorschau-ausloeser`: ein Klick auf eine
          andere Zeile wechselt die offene Vorschau, statt sie erst zu
          schließen (wie die Balken im Monat).
        */
        <button
          type="button"
          data-vorschau-ausloeser=""
          aria-haspopup="dialog"
          onClick={(e) => z.oeffnen?.(e.currentTarget, e.detail > 0 ? e.clientX : null)}
          className="start-zeile flex min-h-touch w-full items-center gap-3 text-left hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent-deep"
        >
          {inhalt}
        </button>
      ) : z.to ? (
        <Link to={z.to} className="start-zeile flex min-h-touch items-center gap-3 hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent-deep">
          {inhalt}
        </Link>
      ) : (
        <div className="start-zeile flex min-h-touch items-center gap-3">{inhalt}</div>
      )}
    </li>
  );
}

function AbschnittBlock({ a, ohneKopf = false }: {
  a: Abschnitt;
  /** Der Titel der Karte sagt es schon; der Name des Bereichs bleibt für die Vorlesehilfe. */
  ohneKopf?: boolean;
}) {
  const [offen, setOffen] = useState(false);
  const zeilen = offen && a.weiter && 'aufklappen' in a.weiter ? [...a.zeilen, ...a.weiter.aufklappen] : a.zeilen;
  const rest = a.anzahl - a.zeilen.length;
  return (
    <section aria-label={a.titel} className="start-gruppe">
      {/* Die Zahl im Achskreis, der Titel auf der Achse (Planlinie B5). */}
      {!ohneKopf && (
        <h3 className="start-abschnitt">
          <span className="achskreis">{a.anzahl}</span> <span>{a.titel}</span>
          <span className="abschnitt-linie" aria-hidden="true" />
        </h3>
      )}
      <ul>
        {zeilen.map((z) => <EintragZeile key={z.key} z={z} />)}
      </ul>
      {a.weiter && 'to' in a.weiter && (
        <Link to={a.weiter.to} className="start-weiter link-weiter">
          und {rest} weitere
        </Link>
      )}
      {a.weiter && 'aufklappen' in a.weiter && (
        <button type="button" className="start-weiter w-full text-left" aria-expanded={offen} onClick={() => setOffen((o) => !o)}>
          {/* Ohne „›“: es klappt hier auf und führt nirgends hin (D1-A15). */}
          {offen ? 'weniger anzeigen' : `und ${rest} weitere`}
        </button>
      )}
    </section>
  );
}

/**
 * BRAUCHT DICH HEUTE: EINE Karte, je Thema ein Abschnitt (Designlinie: keine
 * Karte in der Karte). Höchstens drei Zeilen je Abschnitt; leere fallen weg.
 *
 * WAS WARTEN KANN, STEHT EINEN TIPP ENTFERNT (V11, vorher „Zu erledigen“):
 * bei der Leitung standen die Themen der Woche gleich laut unter den
 * dringenden. Jetzt nennt eine Zeile ihre Zahl und klappt alle auf. Liegt
 * nur anderes an, steht es offen da, und der Titel verspricht kein „heute“.
 */
export default function Handlungsbedarf({
  abschnitte,
  zaehlwort,
  ausgeblendet = [],
}: {
  abschnitte: Abschnitt[];
  /** „Themen“ bei der Geschäftsführung — für die Zeile „Ausgeblendet“, die sonst auch Einträge zählt. */
  zaehlwort?: string;
  /**
   * Selbst ausgeblendete Themen, die trotzdem anstehen (E68). Sie stehen
   * nicht still weg: unten eine Zeile mit ihrer Zahl, ein Tipp zeigt sie.
   */
  ausgeblendet?: Abschnitt[];
}) {
  const [zeigen, setZeigen] = useState(false);
  const [wocheOffen, setWocheOffen] = useState(false);
  if (abschnitte.length === 0 && ausgeblendet.length === 0) return null;
  const jetzt = abschnitte.filter((a) => a.key !== WOCHE);
  const woche = abschnitte.find((a) => a.key === WOCHE);
  const nurWoche = !!woche && jetzt.length === 0;
  const zahl = summe(nurWoche ? abschnitte : jetzt);
  return (
    <section className="panel karte start-karte start-aufgaben" aria-labelledby="zu-erledigen-titel">
      <header className="karte-kopf start-karte-kopf">
        <h2 id="zu-erledigen-titel" className="titel-karte">
          {/*
            EINE SCHREIBWEISE FÜR ANZAHLEN IN TITELN (D12, E86): die Zahl in
            Klammern nach dem Titel, wie überall in der App („Positionen (3)“).
          */}
          {`Braucht dich ${nurWoche ? 'diese Woche' : 'heute'} (${zahl})`}
        </h2>
      </header>
      <div className="karte-buendig start-karte-inhalt">
        {jetzt.map((a) => <AbschnittBlock key={a.key} a={a} />)}
        {woche && !nurWoche && (
          <button type="button" className="start-weiter start-wartet w-full text-left" aria-expanded={wocheOffen} onClick={() => setWocheOffen((o) => !o)}>
            {wocheOffen ? 'weniger anzeigen' : `${woche.anzahl} ${woche.anzahl === 1 ? 'weiteres, das' : 'weitere, die'} warten ${woche.anzahl === 1 ? 'kann' : 'können'}`}
          </button>
        )}
        {/* Aufgeklappt gleich alle: ein zweites „und N weitere“ darunter wäre ein Tipp zu viel. */}
        {woche && (nurWoche || wocheOffen) && (
          <AbschnittBlock a={nurWoche ? woche : alleZeilen(woche)} ohneKopf={nurWoche} />
        )}
        {abschnitte.length === 0 && (
          <p className="start-ausgeblendet-leer">In den eingeblendeten Themen steht nichts an.</p>
        )}
        {ausgeblendet.length > 0 && (
          <>
            <button type="button" className="start-weiter w-full text-left" aria-expanded={zeigen} onClick={() => setZeigen((z) => !z)}>
              {ausgeblendetText(ausgeblendet.length, summe(ausgeblendet), !!zaehlwort)} · {zeigen ? 'verbergen' : 'anzeigen'}
            </button>
            {zeigen && (
              <div aria-label="Ausgeblendet">
                {ausgeblendet.map((a) => <AbschnittBlock key={`aus-${a.key}`} a={a} />)}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function alleZeilen(a: Abschnitt): Abschnitt {
  return a.weiter && 'aufklappen' in a.weiter ? { ...a, zeilen: [...a.zeilen, ...a.weiter.aufklappen], weiter: undefined } : a;
}

export { EintragZeile, AbschnittBlock };
