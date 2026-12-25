import { useEffect, useState } from 'react';
import type { AppUser } from '@/types';
import { useAktualisierungsRunde } from '@/lib/aktualisieren';
import { listAssignmentsForUserInRange } from '@/lib/db/assignments';
import { DEFAULT_WEEKLY_HOURS, DEFAULT_WORK_DAYS } from '@/lib/db/benutzerVorgaben';
import { plusTage } from '@shared/freistellungGrund';
import { fmtStunden, localDateStr, todayStr, wochenstundenVon } from '@/lib/time';
import Card from '@/components/Card';
import { List, ListRow } from '@/components/ListRow';

/** So lange gilt eine Person als neu; danach fragt die Akte nicht mehr nach. */
const NEU_TAGE = 30;
/** Bis hierher zählt ein geplanter Einsatz — weiter plant niemand. */
const VORAUS_TAGE = 365;

/**
 * NOCH ZU TUN IN EINER NEUEN AKTE (D4-C3, Paket 19 der Durchsicht vom
 * 23.11.2026). Nach dem Anlegen lagen Arbeitszeit und erster Einsatz an
 * verschiedenen Stellen, und nichts führte hin.
 *
 * NUR, WAS SICH BELEGEN LÄSST: die Arbeitszeit steht noch auf der Vorgabe
 * (eine gespeicherte Arbeitszeit, auch dieselbe, legt einen Verlauf an und
 * erledigt die Zeile), oder es gibt keinen Einsatz. Ob das Startpasswort
 * weitergegeben ist, weiß Senklot nicht — eine Zeile dazu wäre geraten; der
 * Hinweis mit dem Passwort steht nach dem Anlegen in der Liste.
 *
 * Bei allen, die schon länger da sind, lädt das Blatt nichts und zeigt nichts.
 */
export default function NochZuTun({ person, zeitkonto, einteilbar }: {
  person: AppUser;
  /** Führt ein Zeitkonto — ohne eines hat die Arbeitszeit nichts, woran sie wirkt. */
  zeitkonto: boolean;
  /** Steht im Einsatzplan, und wer hier liest, darf ihn öffnen. */
  einteilbar: boolean;
}) {
  const heute = todayStr();
  const angelegt = person.createdAt ? localDateStr(new Date(person.createdAt)) : null;
  const neu = person.active !== false && !!angelegt && angelegt > plusTage(heute, -NEU_TAGE);
  const fragt = neu && einteilbar;
  // `null` = nicht geladen oder gescheitert: dann behauptet das Blatt nichts.
  const [ohneEinsatz, setOhneEinsatz] = useState<boolean | null>(null);

  const runde = useAktualisierungsRunde();

  // Nur für eine andere Person zurück auf „unbekannt“: beim Aktualisieren bliebe sonst kurz ein Loch.
  useEffect(() => setOhneEinsatz(null), [fragt, angelegt, person.uid]);
  useEffect(() => {
    if (!fragt || !angelegt) return;
    let weg = false;
    listAssignmentsForUserInRange(person.companyId, person.uid, angelegt, plusTage(heute, VORAUS_TAGE))
      .then((liste) => { if (!weg) setOhneEinsatz(liste.length === 0); })
      .catch(() => undefined);
    return () => { weg = true; };
  }, [fragt, angelegt, heute, person.companyId, person.uid, runde]);

  const tage = person.workDays?.length ? person.workDays : DEFAULT_WORK_DAYS;
  const vorgabe = neu && zeitkonto && !person.arbeitszeitVerlauf?.length
    && wochenstundenVon(person.weeklyTargetHours) === DEFAULT_WEEKLY_HOURS
    && !Object.keys(person.tagessoll ?? {}).length
    && tage.length === DEFAULT_WORK_DAYS.length && DEFAULT_WORK_DAYS.every((t) => tage.includes(t));

  if (!vorgabe && !ohneEinsatz) return null;
  return (
    <Card title="Noch zu tun">
      <List>
        {vorgabe && (
          <ListRow to="?bereich=arbeitszeit" pfeil title="Arbeitszeit prüfen"
            subtitle={`Steht auf der Vorgabe: ${fmtStunden(DEFAULT_WEEKLY_HOURS)} Std, Mo–Fr`} />
        )}
        {ohneEinsatz && (
          <ListRow to="/assignments" pfeil title="Einsatz planen" subtitle="Noch nicht eingeteilt" />
        )}
      </List>
    </Card>
  );
}
