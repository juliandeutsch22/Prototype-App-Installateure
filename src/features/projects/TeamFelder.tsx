import { useMemo } from 'react';
import Hinweiszeile from '@/components/Hinweiszeile';
import PersonPicker from '@/components/PersonPicker';
import { SkeletonList } from '@/components/States';
import type { AppUser } from '@/types';

/** Ohne Zuständige läuft eine Eilbestellung ins Leere — das gehört gesagt, nicht erst, wenn ein Monteur wartet. */
export function OhneLeitungHinweis() {
  return (
    <Hinweiszeile stufe="warn">
      <p>
        Ohne zugeteilte Projektleitung erreicht eine Eilzustellung für diese Baustelle
        niemanden. Die Verwaltung wird weiterhin verständigt.
      </p>
    </Hinweiszeile>
  );
}

/**
 * TEAM UND PROJEKTLEITUNG EINER BAUSTELLE — ein Formularabschnitt für „Neue
 * Baustelle“, „Baustelle bearbeiten“ und „Team ändern“ an der Akte
 * (D2-C3, D2-I11). Er stand zweimal da, und die Warnung hing daran.
 *
 * Auf eine Baustelle gehören Monteure, nicht Büro und nicht Leitung. Wer
 * bereits zugeordnet IST, bleibt sichtbar — auch wenn er inzwischen eine
 * andere Rolle hat oder deaktiviert wurde. Sonst hinge er unsichtbar an der
 * Baustelle und ließe sich nicht mehr abwählen. Die Geschäftsführung steht
 * bei der Leitung mit zur Wahl: in kleinen Betrieben fährt sie selbst hinaus.
 */
export default function TeamFelder({ users, namenDa = true, team, leitung, onTeam, onLeitung, idPrefix }: {
  users: AppUser[];
  namenDa?: boolean;
  team: string[];
  leitung: string[];
  onTeam: (uids: string[]) => void;
  onLeitung: (uids: string[]) => void;
  /** `akte` oder `proj` — die Kennungen der Felder, je Fenster eigene. */
  idPrefix: string;
}) {
  const wahl = useMemo(() => {
    const nachName = (passt: (u: AppUser) => boolean) => users.filter(passt).sort((a, b) => a.name.localeCompare(b.name, 'de'));
    return {
      team: nachName((u) => (u.role === 'Mitarbeiter' && u.active !== false) || team.includes(u.uid)),
      leitung: nachName((u) => ((u.role === 'Projektleiter' || u.role === 'Geschäftsführung') && u.active !== false) || leitung.includes(u.uid)),
    };
  }, [users, team, leitung]);
  if (!namenDa) return <SkeletonList rows={4} />;
  return (
    <>
      <PersonPicker
        legend="Zugeordnete Mitarbeiter"
        idPrefix={`${idPrefix}-emp`}
        people={wahl.team.map((u) => ({ uid: u.uid, name: u.name }))}
        selected={team}
        onChange={onTeam}
        emptyHint="Keine aktiven Monteure vorhanden."
      />
      <PersonPicker
        legend="Verantwortliche Projektleitung"
        idPrefix={`${idPrefix}-lead`}
        people={wahl.leitung.map((u) => ({ uid: u.uid, name: u.name, hint: u.role }))}
        selected={leitung}
        onChange={onLeitung}
        emptyHint="Keine Projektleitung angelegt."
      />
      {leitung.length === 0 && <OhneLeitungHinweis />}
    </>
  );
}
