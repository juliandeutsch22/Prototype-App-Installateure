/**
 * DIE GRUPPEN DER EINSTELLUNGEN — in der Reihenfolge, in der jemand sie
 * braucht; je Spalte der Übersicht (ab Schreibtisch zwei) die Gruppen
 * darin. Eine Quelle für die Übersicht, für die Reiter der Unterseiten (am
 * Handy und Tablet: „Übersicht“ und die Seiten derselben Gruppe) und für die
 * Liste neben dem Inhalt (ab Schreibtisch: alle, nach Gruppen).
 */
export const EINSTELLUNGS_GRUPPEN: { titel: string; pfade: string[] }[][] = [
  [
    { titel: 'Dein Konto', pfade: ['meldungen'] },
    { titel: 'Dein Betrieb', pfade: ['firma', 'personal', 'zeitfelder', 'fahrzeuge', 'module'] },
  ],
  [
    { titel: 'Geld und Belege', pfade: ['saetze', 'rechnung', 'nummern', 'konten'] },
    { titel: 'Daten und Zugriff', pfade: ['sicherung', 'nachrichten', 'papierkorb', 'support'] },
  ],
];

/**
 * Welche Unterseiten neben `aktiv` als Reiter stehen. Was in keiner Gruppe
 * steht, gehört zur letzten — wie auf der Übersicht: eine neue Unterseite
 * in `navigation.ts` darf nie unauffindbar sein.
 */
export function inDerselbenGruppe(aktiv: string, pfad: string): boolean {
  const gruppen = EINSTELLUNGS_GRUPPEN.flat();
  const nummer = (p: string) => {
    const n = gruppen.findIndex((g) => g.pfade.includes(p));
    return n < 0 ? gruppen.length - 1 : n;
  };
  return pfad === 'uebersicht' || nummer(aktiv) === nummer(pfad);
}
