import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listAssignmentsForUserInRange } from '@/lib/db/assignments';
import { listTermineDerPerson } from '@/lib/db/termine';
import type { Termin } from '@/types';
import { eingeteiltText, planAdresse, termineDerPersonText } from './eingeteilt';

/**
 * „AN 3 TAGEN EINGETEILT“ (Durchsicht 15.11.2026, V1): beim Genehmigen eines
 * Urlaubs und beim Erfassen einer Krankmeldung steht, ob die Person im
 * Zeitraum eingeteilt ist — mit dem Sprung in den Plan, wo umgeplant wird.
 * Vorher erfuhr der Planer davon erst beim Öffnen der Woche.
 *
 * Nur Tage und Anzahl, keine Baustellen: wer genehmigt, entscheidet über die
 * Abwesenheit, nicht über die Einsätze. Den Sprung bekommt, wer planen darf
 * (`darfPlanen`); die Buchhaltung sieht den Satz ohne Weg, den sie nicht
 * gehen kann. Ohne Einsatzplanung (`an`) wird nicht gefragt.
 *
 * DAZU DIE TERMINE (P-6, Durchsicht 23.11.2026): wer am Donnerstag die
 * Besichtigung macht, steht in keinem Einsatz. Wer Termine nicht lesen darf
 * (die Buchhaltung), bekommt von der Datenbank keine und sieht den Satz wie bisher.
 */
export default function EingeteiltHinweis({ companyId, an, darfPlanen, uid, von, bis, vorne }: {
  companyId: string;
  an: boolean;
  darfPlanen: boolean;
  uid: string;
  von: string;
  bis: string;
  /** Was davor steht (etwa Name und Zeitraum) — nur, wenn es etwas zu sagen gibt. */
  vorne?: string;
}) {
  const [tage, setTage] = useState<string[] | null>(null);
  const [termine, setTermine] = useState<Termin[]>([]);

  useEffect(() => {
    if (!an) return;
    let weg = false;
    listAssignmentsForUserInRange(companyId, uid, von, bis)
      .then((a) => { if (!weg) setTage([...new Set(a.map((x) => x.date))].sort()); })
      // Kommt die Auskunft nicht, steht nichts da — die Entscheidung hängt nicht an ihr.
      .catch(() => { if (!weg) setTage(null); });
    listTermineDerPerson(companyId, uid, von, bis)
      .then((t) => { if (!weg) setTermine(t); })
      .catch(() => { if (!weg) setTermine([]); });
    return () => { weg = true; };
  }, [an, companyId, uid, von, bis]);

  const eingeteilt = tage ?? [];
  if (!an || (eingeteilt.length === 0 && termine.length === 0)) return null;
  const text = [
    eingeteilt.length > 0 ? eingeteiltText(eingeteilt) : null,
    termine.length > 0 ? termineDerPersonText(termine) : null,
  ].filter(Boolean).join(', ');
  const erster = [...eingeteilt, ...termine.map((t) => t.datum)].sort()[0];
  return (
    <span className="mt-1 block text-meta">
      <span className="pr-2 text-warning">{vorne ? `${vorne}${text.replace(/^An/, 'an')}` : text}</span>
      {/* 44 px für den Finger über Polster und Gegenrand — die Zeile bleibt so hoch wie ihr Text (V-5). */}
      {darfPlanen && ' '}
      {darfPlanen && <Link className="link -my-3 inline-block py-3" to={planAdresse(erster)}>Im Plan ansehen</Link>}
    </span>
  );
}
