import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ImFensterContext } from './imFenster';

/**
 * Die feste Leiste unten an Formularen (Designlinie „Fassung 3",
 * docs/design/linie.md § 6/8 D).
 *
 * AM TELEFON klebt sie über der Reiterleiste (`--reiter-hoehe` aus
 * Layout.tsx): Summe und Knöpfe bleiben im Blick, egal wie lang das
 * Formular ist — wer unten angekommen ist, muss nicht zurückblättern, um zu
 * sehen, was er gleich bucht. AM SCHREIBTISCH steht sie ohne Fläche
 * rechtsbündig unter dem Formular.
 *
 * `links` ist der Nebenknopf (Abbrechen, Zurück), `rechts` der Hauptknopf;
 * am Telefon im Verhältnis 1:2, damit der Daumen den richtigen trifft.
 *
 * IM FENSTER UND IM BLATT klebt sie in jeder Breite am unteren Rand (U1,
 * Muster 3; Durchsicht 23.11.2026, D1-B15, D1-C1): der Knopf ist schon beim
 * Öffnen zu sehen.
 */
export default function Aktionsleiste({
  summe,
  links,
  rechts,
  linksSymbol = false,
  erstNachDemRollen = false,
  ruht = false,
  steht = false,
  hinweis,
}: {
  summe?: { name: ReactNode; wert: ReactNode };
  links?: ReactNode;
  rechts: ReactNode;
  /**
   * `links` ist ein Symbolknopf (E82): seine Spalte ist so breit wie er, der
   * Hauptknopf bekommt den Rest. Ohne den Schalter bleibt es bei 2 : 3, damit
   * ein Knopf, dessen linker Nachbar zwischen Text und Platzhalter wechselt,
   * nicht in der Breite springt.
   */
  linksSymbol?: boolean;
  /**
   * ERST KLEBEN, WENN MAN INS FORMULAR GEROLLT IST (Runde 3, G22). Die
   * Zeiterfassung steht am Handy unter Saldo und Hinweisen; beim Öffnen lag
   * die klebende Leiste genau über dem Datumsfeld. Mit diesem Schalter steht
   * sie beim Öffnen an ihrem Platz unter dem Formular und klebt erst, wenn
   * gerollt wurde und der Anfang des Formulars über der Bildschirmmitte
   * steht. Nur dort gesetzt: in den Akten soll der Speichern-Balken nach der
   * ersten Änderung sofort im Blick sein.
   *
   * IM BLATT OHNE WIRKUNG (D1-B15): dort rollt nicht die Seite, sondern der
   * Inhalt des Blatts — die Leiste wartete auf ein Rollen, das nie kam, und
   * „Zeit buchen“ lag 580 px unter dem Rand. Der Grund für das Warten gilt
   * dort auch nicht: das Formular beginnt am Anfang des Blatts, über dem
   * Datumsfeld steht nichts.
   */
  erstNachDemRollen?: boolean;
  /**
   * NICHTS MEHR OFFEN, DAS SPEICHERN IST BESTÄTIGT (B4, 15.11.2026). Der
   * Haken zeichnet sich im Knopf („Gespeichert“), dann zieht sich die
   * klebende Leiste nach unten zurück und gibt den Inhalt frei. Nur wo sie
   * klebt (Handy und Tablet); am Schreibtisch steht sie still unter dem
   * Formular und bleibt. Ändert jemand wieder etwas, kommt sie sofort.
   * Setzen erst nach der Antwort des Servers — nie als Vermutung.
   */
  ruht?: boolean;
  /** Klebt nicht, sondern steht an ihrem Platz: ein anderes Blatt wurde zuletzt geändert (`Speicherleiste`, D4-B1). */
  steht?: boolean;
  /** Eine Zeile über den Knöpfen: was dem gesperrten Hauptknopf noch fehlt (D1-C4). */
  hinweis?: ReactNode;
}) {
  const leiste = useRef<HTMLDivElement>(null);
  const imFenster = useContext(ImFensterContext);
  const wartet = erstNachDemRollen && !imFenster;
  const [frei, setFrei] = useState(wartet);

  useEffect(() => {
    const el = leiste.current;
    const formular = el?.closest('form') ?? el?.parentElement;
    if (!wartet || !el || !formular) return;
    let gerollt = false;
    let bild = 0;
    const pruefen = () => {
      bild = 0;
      const oben = formular.getBoundingClientRect().top;
      setFrei(!gerollt || oben > window.innerHeight / 2);
    };
    const nachRollen = () => {
      gerollt = true;
      if (!bild) bild = window.requestAnimationFrame(pruefen);
    };
    const spaeter = () => {
      if (!bild) bild = window.requestAnimationFrame(pruefen);
    };
    pruefen();
    window.addEventListener('scroll', nachRollen, { passive: true });
    window.addEventListener('resize', spaeter);
    // Lädt über dem Formular etwas nach (Saldo, fehlende Tage), rutscht es ohne Rollen.
    const beobachter = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(spaeter);
    beobachter?.observe(document.body);
    return () => {
      beobachter?.disconnect();
      window.removeEventListener('scroll', nachRollen);
      window.removeEventListener('resize', spaeter);
      if (bild) window.cancelAnimationFrame(bild);
    };
  }, [wartet]);

  return (
    <div ref={leiste} className={frei || steht ? 'aktionsleiste aktionsleiste-frei' : 'aktionsleiste'} data-ruht={ruht ? '' : undefined}>
      {summe && (
        <p className="aktionsleiste-summe">
          <span>{summe.name}</span>
          <b>{summe.wert}</b>
        </p>
      )}
      {hinweis}
      <div className={linksSymbol ? 'aktionsleiste-knoepfe aktionsleiste-knoepfe-symbol' : 'aktionsleiste-knoepfe'}>
        {links}
        {rechts}
      </div>
    </div>
  );
}
