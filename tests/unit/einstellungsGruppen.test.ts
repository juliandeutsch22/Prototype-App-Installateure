import { describe, expect, it } from 'vitest';
import { EINSTELLUNGS_GRUPPEN, inDerselbenGruppe } from '@/features/settings/gruppen';
import { unterseitenFuer } from '@/app/navigation';

/*
  DIE REITER DER EINSTELLUNGEN NACH GRUPPEN (V11). Alle Unterseiten in einer
  Leiste brauchten am Schreibtisch zwei Zeilen. Die Gefahr dabei: eine Seite,
  die in keiner Gruppe steht, wäre von nirgends mehr zu erreichen.
*/
const alle = unterseitenFuer('/settings', 'Administrator').map((s) => s.pfad);
const leiste = (aktiv: string) => alle.filter((p) => inDerselbenGruppe(aktiv, p));

describe('Einstellungen: Reiter nach Gruppen', () => {
  it('zeigt neben „Übersicht“ nur die Seiten derselben Gruppe', () => {
    expect(leiste('rechnung').sort()).toEqual(['konten', 'nummern', 'rechnung', 'saetze', 'uebersicht']);
    expect(leiste('meldungen').sort()).toEqual(['meldungen', 'uebersicht']);
  });

  it('jede Unterseite steht in ihrer eigenen Leiste, und jede in höchstens einer Gruppe', () => {
    for (const p of alle) expect(leiste(p), p).toContain(p);
    const pfade = EINSTELLUNGS_GRUPPEN.flat().flatMap((g) => g.pfade);
    expect(new Set(pfade).size).toBe(pfade.length);
  });

  it('was keiner Gruppe zugeordnet ist, steht bei der letzten — nicht nirgends', () => {
    expect(inDerselbenGruppe('support', 'etwas-neues')).toBe(true);
    expect(inDerselbenGruppe('etwas-neues', 'uebersicht')).toBe(true);
  });
});
