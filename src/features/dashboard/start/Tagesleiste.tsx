import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Nummer } from '@/components/Angaben';
import Avatar from '@/components/Avatar';
import { einsatzZeit } from '@/features/assignments/einsatzZeit';
import { uhrzeit } from '@/features/assignments/aktuellerEinsatz';
import { JE_ABSCHNITT } from './abschnitte';
import type { PlanPerson } from './regeln';
import { lage, marken, reihen, skala, uhr } from './stundenskala';

/** So viele stehen da, der Rest in der Planung — die Startseite ist nicht der Plan. */
const PERSONEN = 8;

/** Wer fehlt: mit `von` und `bis` nur stundenweise, sonst den ganzen Tag. */
export interface Fehlt { uid: string; name: string; text: string; von?: string; bis?: string }

/**
 * WER IST WO ALS TAG (V11): je Person eine Zeile, ihre Einsätze als Balken
 * unter der Stundenskala, das Lot steht auf jetzt. Als Liste nach Baustellen
 * sagte die Karte, wer wo ist — nicht, bis wann und was danach kommt.
 *
 * Ein Balken öffnet dieselbe Vorschau wie die Zeile am Handy (E98).
 */
export default function Tagesleiste({ personen, fehlen, ziel, oeffnen }: {
  personen: PlanPerson[];
  fehlen: Fehlt[];
  /** Der Tag in der Planung. */
  ziel: string;
  /** Ohne Vorschau führt der Balken in die Planung. */
  oeffnen?: (e: { nummer: string; name: string }, anker: HTMLButtonElement, klickX: number | null) => void;
}) {
  const jetzt = useJetzt();
  const s = skala(personen);
  const stunde = uhr(jetzt);
  const imBild = stunde >= s.von && stunde <= s.bis;
  const da = personen.slice(0, PERSONEN);
  // Wer nur stundenweise weg und sonst im Einsatz ist, steht einmal da: das Fehlen in der eigenen Zeile.
  const eingeteilt = new Set(personen.map((p) => p.uid));
  const ganzWeg = fehlen.filter((f) => !eingeteilt.has(f.uid));
  const weg = ganzWeg.slice(0, JE_ABSCHNITT);
  const rest = personen.length + ganzWeg.length - da.length - weg.length;
  const fehltBalken = (f: Fehlt) => {
    const [b] = reihen([{ id: f.uid, projectNumber: '', customerName: '', von: f.von ?? null, bis: f.bis ?? null }], s, stunde)[0];
    return (
      <div key={`weg-${f.uid}-${f.text}`} className="tagesleiste-reihe">
        <Link to={ziel} aria-label={`${f.name}, ${f.text}`} title={f.text} className="tagesleiste-balken schraffur" style={{ left: `${b.links}%`, width: `${b.breite}%` }}>
          <span className="tagesleiste-weg">{f.text}</span>
        </Link>
      </div>
    );
  };
  return (
    <>
      <div className="tagesleiste">
        <div className="tagesleiste-feld" aria-hidden="true">
          {marken(s).map((h) => (
            <span key={h} className="tagesleiste-stunde" style={{ left: `${lage(h, s)}%` }}>
              {/* Neben der Uhrzeit am Lot wäre die Ziffer nicht zu lesen. */}
              {!(imBild && Math.abs(h - stunde) < 0.75) && <span className="tagesleiste-ziffer">{h}:00</span>}
            </span>
          ))}
          {imBild && (
            <span className="tagesleiste-lot" style={{ left: `${lage(stunde, s)}%` }}>
              <span className="tagesleiste-jetzt">{uhrzeit(jetzt)}</span>
            </span>
          )}
        </div>
        {da.length > 0 && (
          <section aria-label="Im Einsatz">
            {da.map((p) => (
              <div key={p.uid} role="group" aria-label={p.name} className="tagesleiste-person">
                <p className="tagesleiste-name"><Avatar name={p.name} size={28} /><span className="min-w-0">{p.name}</span></p>
                <div className="tagesleiste-reihen">
                  {reihen(p.einsaetze, s, stunde).map((r, i) => (
                    <div key={i} className="tagesleiste-reihe">
                      {r.map((b) => {
                        const zeit = einsatzZeit({ zeitVon: b.von, zeitBis: b.bis });
                        const props = {
                          className: `tagesleiste-balken ${b.spaeter ? 'tagesleiste-spaeter' : 'tagesleiste-begonnen'}`,
                          style: { left: `${b.links}%`, width: `${b.breite}%` },
                          title: `${b.customerName} (${b.projectNumber}), ${zeit ?? 'ganztags'}`,
                        };
                        const inhalt = (
                          <>
                            <span className="tagesleiste-wo">{b.customerName}</span>{' '}
                            <span className="tagesleiste-wann">{zeit ? <Nummer>{zeit}</Nummer> : 'ganztags'}</span>
                          </>
                        );
                        return oeffnen ? (
                          <button
                            key={b.id}
                            type="button"
                            // Ein Klick auf einen anderen Balken wechselt die offene Vorschau, statt sie erst zu schließen (wie im Monat).
                            data-vorschau-ausloeser=""
                            aria-haspopup="dialog"
                            onClick={(e) => oeffnen({ nummer: b.projectNumber, name: b.customerName }, e.currentTarget, e.detail > 0 ? e.clientX : null)}
                            {...props}
                          >
                            {inhalt}
                          </button>
                        ) : <Link key={b.id} to={ziel} {...props}>{inhalt}</Link>;
                      })}
                    </div>
                  ))}
                  {fehlen.filter((f) => f.uid === p.uid).map(fehltBalken)}
                </div>
              </div>
            ))}
          </section>
        )}
        {weg.length > 0 && (
          <section aria-label="Abwesend">
            {weg.map((f) => (
              <div key={`${f.uid}-${f.text}`} className="tagesleiste-person">
                <p className="tagesleiste-name"><Avatar name={f.name} size={28} /><span className="min-w-0">{f.name}</span></p>
                <div className="tagesleiste-reihen">{fehltBalken(f)}</div>
              </div>
            ))}
          </section>
        )}
      </div>
      {rest > 0 && <Link to={ziel} className="start-weiter link-weiter">und {rest} weitere</Link>}
    </>
  );
}

/** Die Seite steht im Büro oft stundenlang offen — das Lot geht mit. */
function useJetzt(): Date {
  const [jetzt, setJetzt] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setJetzt(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  return jetzt;
}
