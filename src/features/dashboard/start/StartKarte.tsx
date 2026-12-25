import { useId, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

/**
 * Eine Karte der Startseite, der Kopf wie bei `Card`: Titel des Blatts, die
 * Zahl ruhig daneben. Rechts oder darunter ein Verweis,
 * darin bündige Zeilen. Vorgelesen und gesucht wird weiter „Titel (2)“.
 */
export default function StartKarte({
  titel,
  anzahl,
  was,
  zusatz,
  verweis,
  verweisUnten = false,
  className = '',
  children,
}: {
  titel: string;
  anzahl?: number;
  /** Wovon die Zahl spricht („im Einsatz“) — für die Vorlesehilfe; im Bild steht nur die Zahl. */
  was?: string;
  /** Steht für sich, wo eine Zahl eine Einheit braucht: „(3 Lieferungen)“. */
  zusatz?: string;
  verweis?: { to: string; text: string };
  verweisUnten?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={`panel karte start-karte ${className}`} aria-labelledby={id}>
      <header className="karte-kopf start-karte-kopf">
        <div className="flex w-full items-center justify-between gap-x-3">
          <h2 id={id} className="titel-karte">
            <span className="min-w-0">
              {titel}
              {anzahl != null && <><span className="karte-anzahl" aria-hidden="true">{anzahl}</span><span className="sr-only">{` (${anzahl}${was ? ` ${was}` : ''})`}</span></>}
              {zusatz && <>{' '}<span className="start-karte-zusatz">({zusatz})</span></>}
            </span>
          </h2>
          {verweis && !verweisUnten && (
            <Link to={verweis.to} className="link-weiter inline-flex min-h-touch shrink-0 items-center whitespace-nowrap text-meta">
              {verweis.text}
            </Link>
          )}
        </div>
      </header>
      <div className="karte-buendig start-karte-inhalt">{children}</div>
      {/*
        Der Pfeil kommt aus `link-weiter` (::after). Ein eigenes „›“ dazu ergab
        „Einsatzplanung › ›“ (Testbericht Runde 6, G9).
      */}
      {verweis && verweisUnten && (
        <Link to={verweis.to} className="start-karte-verweis link-weiter">{verweis.text}</Link>
      )}
    </section>
  );
}
