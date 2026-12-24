import type { Termin } from '@/types';
import { AdresseLink } from '@/components/Kontakt';
import { bezugText, terminKopf } from '@/features/termine/terminText';
import StartKarte from './StartKarte';

/**
 * DEINE TERMINE HEUTE (Plan 10.4) — Besichtigung, Abnahme, Lieferung, an
 * denen man teilnimmt. Mit Adresse, antippbar: wer teilnimmt, fährt hin.
 * Ein Termin bucht nichts; die Zeit bucht man wie immer.
 */
export default function TermineHeute({ termine, planVerweis }: { termine: Termin[]; planVerweis: boolean }) {
  if (termine.length === 0) return null;
  return (
    <StartKarte
      // Darunter: neben „Deine Termine heute“ bräche der Verweis am Handy um.
      verweisUnten
      titel="Deine Termine heute"
      anzahl={termine.length}
      verweis={planVerweis ? { to: '/my-schedule', text: 'Mein Einsatzplan' } : undefined}
    >
      <ul className="start-terminfolge">
        {termine.map((t) => (
          <li key={t.id} className="start-termin">
            <p className="font-semibold text-ink-deep">{terminKopf(t)}</p>
            <p className="text-meta text-ink-muted">{bezugText(t)}</p>
            {t.ortAdresse && <AdresseLink adresse={t.ortAdresse} className="text-fliess" />}
            {t.notiz && <p className="mt-1 whitespace-pre-line text-fliess text-ink">{t.notiz}</p>}
          </li>
        ))}
      </ul>
    </StartKarte>
  );
}
