import { useMemo } from 'react';
import type { AppUser, TimeEntry } from '@/types';
import { fuehrtZeitkonto } from '@/lib/permissions';
import { dezemberHalbtage, fmtMin, offeneWerktage, todayStr } from '@/lib/time';
import { WEICHES_TRENNZEICHEN } from '@/lib/wortfugen';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import { Nummer } from '@/components/Angaben';
import {
  artWort, kurzeZeit, montagDerWoche, summeDerTage, tagesauswertung, tageDerWoche, tippText, wochentagKurz,
  type Tageswert,
} from '@/features/accounting/tagesauswertung';

/** Ein kurzer Tag soll nicht wie ein voller aussehen: ohne Soll gilt ein Achtstundentag als Höhe. */
const HOEHE_MINDESTENS = 8 * 60;

/**
 * DIE EIGENE WOCHE AM HANDY (Linie V11): sieben Tage, je einer mit seinen
 * Stunden als Balken und dem Soll als Strich — auf einen Blick, was gebucht
 * ist und welcher Tag fehlt. Vorher stand dort nur die Summe; den fehlenden
 * Dienstag fand, wer die Liste darunter Zeile für Zeile las.
 *
 * GERECHNET WIRD HIER NICHTS: es ist die Tagesauswertung der
 * Mitarbeiterübersicht mit den Buchungen, die die Seite ohnehin geladen hat.
 * Büro und Person sehen damit denselben Tag gleich.
 *
 * Kein Tag ist ein Knopf — gebucht und nachgetragen wird an einer Stelle
 * (der Hauptknopf und die Liste), nicht an zwei.
 */
export default function WocheAufEinenBlick({ profil, eintraege, halbeTage, bereit }: {
  /** `null`, solange oder falls das Stammdatenblatt nicht da ist — dann steht kein Soll da. */
  profil: AppUser | null;
  eintraege: readonly TimeEntry[];
  halbeTage: ReturnType<typeof dezemberHalbtage>;
  bereit: boolean;
}) {
  const heute = todayStr();
  const mitSoll = !!profil?.appStartDate && fuehrtZeitkonto(profil);
  const werte = useMemo(() => {
    const tage = tageDerWoche(montagDerWoche(heute));
    const dieseWoche = eintraege.filter((e) => e.date >= tage[0] && e.date <= tage[6]);
    return tagesauswertung({
      user: profil ?? { workDays: [], weeklyTargetHours: 0 },
      eintraege: dieseWoche,
      tage,
      // Dieselbe Regel wie überall — nur wer ein Zeitkonto führt, dem fehlt ein Tag.
      fehlend: mitSoll ? offeneWerktage(profil, dieseWoche, new Date(`${tage[0]}T00:00:00`), new Date(`${tage[6]}T00:00:00`)) : [],
      halbeTage,
      heute,
    });
  }, [profil, eintraege, halbeTage, heute, mitSoll]);
  const summe = summeDerTage(werte);
  const hoechstens = Math.max(HOEHE_MINDESTENS, ...werte.map((t) => Math.max(t.istMin, mitSoll ? t.tagessollMin ?? 0 : 0)));
  const anteil = (min: number) => `${Math.round((min / hoechstens) * 100)}%`;

  return (
    <Card
      title="Diese Woche"
      className="woche-blick"
      hint={mitSoll
        ? 'Je Tag deine gebuchten Stunden als Balken, der feine Strich ist das Soll des Tages. „Soll bisher“ zählt bis gestern.'
        : 'Je Tag deine gebuchten Stunden als Balken.'}
      action={
        <p className={`woche-summe${bereit ? '' : ' invisible'}`}>
          <Nummer>{fmtMin(summe.istMin)}</Nummer>
          {mitSoll && summe.sollMin > 0 && <span> von <Nummer>{fmtMin(summe.sollMin)}</Nummer> Soll bisher</span>}
        </p>
      }
    >
      <ul className="woche-tage" aria-busy={!bereit || undefined}>
        {werte.map((t) => (
          <li key={t.tag} data-heute={t.tag === heute ? '' : undefined}>
            <span role="img" aria-label={bereit ? tippText(t) : wochentagKurz(t.tag)} className="woche-tag">
              <span className="woche-tag-name">{wochentagKurz(t.tag)}</span>
              <span className="woche-saeule">
                {bereit && <Saeule tag={t} anteil={anteil} />}
                {mitSoll && t.tagessollMin !== null && t.tagessollMin > 0 && (
                  <span className="woche-soll" style={{ bottom: anteil(t.tagessollMin) }} />
                )}
              </span>
              <span className={t.zustand === 'fehlt' ? 'woche-wert woche-wert-fehlt' : 'woche-wert'}>{bereit && <Wert tag={t} />}</span>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Saeule({ tag: t, anteil }: { tag: Tageswert; anteil: (min: number) => string }) {
  if (t.zustand === 'fehlt') return <Icon name="warnung" size={16} className="woche-fehlt" />;
  if (t.istMin > 0) return <span className="woche-balken" style={{ height: anteil(t.istMin) }} />;
  // Abwesend heißt schraffiert, wie im Plan und im Kalender.
  if (t.abwesenheit) return <span className="woche-balken schraffur" style={{ height: anteil(t.tagessollMin || HOEHE_MINDESTENS) }} />;
  return null;
}

/** Die Spalte ist rund 45 px breit: „Berufsschule“ bricht an der Wortfuge, nicht mitten im Wort. */
const mitFugen = (wort: string) => wort.replace(/(?!^)(aus|gleich|schule|urlaub|frei|stellung|besuch|zahlter)/g, `${WEICHES_TRENNZEICHEN}$1`);

/** Die Stunden, das Wort der Abwesenheit oder „fehlt“ — Farbe und Muster sagen nie allein, was los ist. */
function Wert({ tag: t }: { tag: Tageswert }) {
  if (t.zustand === 'fehlt') return <>fehlt</>;
  if (t.istMin > 0) return <Nummer>{kurzeZeit(t.istMin)}</Nummer>;
  if (t.abwesenheit) return <>{mitFugen(artWort(t.abwesenheit, t.eintraege.find((e) => e.status !== 'Anwesend')?.comment))}</>;
  // Ein Feiertag unter der Woche sähe ohne Wort aus wie ein vergessener Tag.
  if (t.zustand === 'frei') return <span className="text-ink-muted">frei</span>;
  return null;
}
