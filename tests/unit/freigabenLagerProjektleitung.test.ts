/**
 * Testbericht 30.09.2026, Paket 3c — Freigaben statt neuer Rollen (M37, M38).
 * Die Grenze zieht die Datenbank (`tests/supabase/freigabenLagerProjektleitung.test.ts`);
 * hier: welche Wege erscheinen, und dass eine Freigabe mit der Rolle fällt.
 */
import { describe, it, expect } from 'vitest';
import { canAccess, navForRole, unterseitenFuer, zusatzrechte } from '@/app/navigation';
import { suchAktionen } from '@/app/suchAktionen';
import { neuFuerMenue } from '@/features/customers/neuFuer';
import {
  darfAngeboteSchreiben, darfEinkaufSehen, darfKatalogEinspielen, einplanbar,
} from '@/lib/permissions';
import { alsEntwurf, alsProfil } from '@/features/users/benutzerEntwurf';
import type { AppUser } from '@/types';

const pfade = (r: Parameters<typeof navForRole>[0], z?: Parameters<typeof navForRole>[2]) =>
  navForRole(r, undefined, z).map((i) => i.path);

describe('M38 — Rechnungen lesen', () => {
  it('die Projektleitung sieht „Rechnungen“ nur mit Freigabe', () => {
    expect(pfade('Projektleiter')).not.toContain('/invoices');
    expect(pfade('Projektleiter', { rechnungenLesen: true })).toContain('/invoices');
    expect(canAccess('Projektleiter', '/invoices', undefined, { rechnungenLesen: true })).toBe(true);
    expect(canAccess('Projektleiter', '/invoices')).toBe(false);
  });

  it('die Freigabe öffnet keiner anderen Rolle etwas', () => {
    expect(pfade('Mitarbeiter', { rechnungenLesen: true })).not.toContain('/invoices');
    expect(pfade('Verwaltung', { rechnungenLesen: true })).not.toContain('/invoices');
    expect(canAccess('Verwaltung', '/invoices', undefined, { rechnungenLesen: true })).toBe(false);
  });

  it('die Zusatzrechte kommen aus der eigenen Zeile und dem Betrieb', () => {
    expect(zusatzrechte({ rechnungenLesen: true }, { projektleitungImEinsatzplan: true }))
      .toEqual({ rechnungenLesen: true, projektleitungImEinsatzplan: true, leitungImEinsatzplan: false, angeboteSchreiben: false });
    expect(zusatzrechte(null, null)).toEqual({ rechnungenLesen: false, projektleitungImEinsatzplan: false, leitungImEinsatzplan: false, angeboteSchreiben: false });
    expect(zusatzrechte(null, { leitungImEinsatzplan: true }).leitungImEinsatzplan).toBe(true);
  });
});

/*
  „Angebote schreiben“ (A-13). GEGENPROBE: ohne den Eintrag am Reiter und an
  der Unterseite sind die ersten drei rot.
*/
describe('A-13 — Angebote schreiben', () => {
  const mit = { angeboteSchreiben: true };
  const unter = (r: Parameters<typeof navForRole>[0], z?: typeof mit) => unterseitenFuer('/settings', r, {}, undefined, z).map((s) => s.pfad);

  it('die Verwaltung sieht „Angebote“ nur mit Freigabe', () => {
    expect(pfade('Verwaltung')).not.toContain('/quotes');
    expect(pfade('Verwaltung', mit)).toContain('/quotes');
    expect(canAccess('Verwaltung', '/quotes', undefined, mit)).toBe(true);
    expect(canAccess('Verwaltung', '/quotes')).toBe(false);
    expect(canAccess('Verwaltung', '/quotes', { angebote: false }, mit)).toBe(false);
  });

  it('wer verwirft, holt auch zurück: der Papierkorb kommt für Verwaltung und Buchhaltung dazu', () => {
    for (const r of ['Verwaltung', 'Buchhaltung'] as const) {
      expect(unter(r), r).not.toContain('papierkorb');
      expect(unter(r, mit).filter((p) => p !== 'papierkorb'), r).toEqual(unter(r));
      expect(unter(r, mit), r).toContain('papierkorb');
    }
    // Ohne das Modul öffnet die Freigabe nichts.
    expect(zusatzrechte(mit, { modules: { angebote: false } }).angeboteSchreiben).toBe(false);
    expect(zusatzrechte(mit, {}).angeboteSchreiben).toBe(true);
  });

  it('Suche und Akte bieten „Neues Angebot“ an, sonst nichts dazu', () => {
    const suche = (u: object) => suchAktionen({ companyId: 'c', role: 'Verwaltung', ...u } as never, { id: 'c' } as never).map((a) => a.text);
    expect(suche(mit)).toEqual([...suche({}), 'Neues Angebot'].sort((a, b) => suche(mit).indexOf(a) - suche(mit).indexOf(b)));
    expect(suche({})).not.toContain('Neues Angebot');
    const akte = (z?: typeof mit) => neuFuerMenue('Verwaltung', undefined, { kunde: 'k' }, () => undefined, z).map((i) => i.label);
    expect(akte(mit)).toEqual(['Neuer Eingang', 'Neues Angebot']);
    expect(akte()).toEqual(['Neuer Eingang']);
  });

  it('Führung immer, Monteur nie — auch mit gesetztem Haken', () => {
    for (const role of ['Projektleiter', 'Geschäftsführung', 'Administrator'] as const) expect(darfAngeboteSchreiben({ role }), role).toBe(true);
    for (const role of ['Verwaltung', 'Buchhaltung'] as const) {
      expect(darfAngeboteSchreiben({ role }), role).toBe(false);
      expect(darfAngeboteSchreiben({ role, ...mit }), role).toBe(true);
    }
    expect(darfAngeboteSchreiben({ role: 'Mitarbeiter', ...mit })).toBe(false);
    expect(pfade('Mitarbeiter', mit)).toEqual(pfade('Mitarbeiter'));
    expect(unter('Mitarbeiter', mit)).toEqual(unter('Mitarbeiter'));
  });

  it('fällt mit der Rolle', () => {
    const vera = { id: 'v', uid: 'v', companyId: 'c', name: 'Vera', email: 'v@x.at', role: 'Verwaltung', ...mit } as AppUser;
    expect(alsProfil(alsEntwurf(vera)).angeboteSchreiben).toBe(true);
    expect(alsProfil({ ...alsEntwurf(vera), role: 'Buchhaltung' }).angeboteSchreiben).toBe(true);
    expect(alsProfil({ ...alsEntwurf(vera), role: 'Mitarbeiter' }).angeboteSchreiben).toBe(false);
  });
});

describe('M38 — Projektleitung im Einsatzplan', () => {
  it('„Mein Einsatzplan“ nur, wenn der Betrieb es einschaltet', () => {
    expect(pfade('Projektleiter')).not.toContain('/my-schedule');
    expect(pfade('Projektleiter', { projektleitungImEinsatzplan: true })).toContain('/my-schedule');
  });

  it('einteilbar nur mit Schalter; Büro nie', () => {
    const pl = { role: 'Projektleiter' as const, active: true };
    expect(einplanbar(pl, null)).toBe(false);
    expect(einplanbar(pl, { projektleitungImEinsatzplan: true })).toBe(true);
    expect(einplanbar({ role: 'Mitarbeiter', active: true }, null)).toBe(true);
    expect(einplanbar({ role: 'Mitarbeiter', active: false }, null)).toBe(false);
    expect(einplanbar({ role: 'Verwaltung', active: true }, { projektleitungImEinsatzplan: true })).toBe(false);
  });
});

/*
  V12 (Durchsicht 15.11.2026, E2): Geschäftsführung und Administrator
  einplanbar, wenn der Betrieb es einschaltet. Gegenprobe: vorher nie.
*/
describe('V12 — Geschäftsführung und Administrator im Einsatzplan', () => {
  it('einteilbar und „Mein Einsatzplan“ nur mit Schalter', () => {
    for (const rolle of ['Geschäftsführung', 'Administrator'] as const) {
      expect(einplanbar({ role: rolle, active: true }, null)).toBe(false);
      expect(einplanbar({ role: rolle, active: true }, { leitungImEinsatzplan: true })).toBe(true);
      expect(einplanbar({ role: rolle, active: false }, { leitungImEinsatzplan: true })).toBe(false);
      expect(pfade(rolle)).not.toContain('/my-schedule');
      expect(pfade(rolle, { leitungImEinsatzplan: true })).toContain('/my-schedule');
    }
  });

  it('bleibt gleich: der Schalter öffnet weder der Projektleitung noch dem Büro etwas', () => {
    expect(einplanbar({ role: 'Projektleiter', active: true }, { leitungImEinsatzplan: true })).toBe(false);
    expect(einplanbar({ role: 'Buchhaltung', active: true }, { leitungImEinsatzplan: true })).toBe(false);
    expect(pfade('Projektleiter', { leitungImEinsatzplan: true })).not.toContain('/my-schedule');
  });
});

describe('M37 — Lager', () => {
  it('Katalog einspielen: Leitung immer, Verwaltung mit Freigabe', () => {
    expect(darfKatalogEinspielen({ role: 'Geschäftsführung' })).toBe(true);
    expect(darfKatalogEinspielen({ role: 'Verwaltung' })).toBe(false);
    expect(darfKatalogEinspielen({ role: 'Verwaltung', katalogEinspielen: true })).toBe(true);
    expect(darfKatalogEinspielen({ role: 'Buchhaltung', katalogEinspielen: true })).toBe(false);
  });

  it('Einkaufspreise sehen: mit eigener Freigabe oder mit „Katalog einspielen“', () => {
    expect(darfEinkaufSehen({ role: 'Verwaltung' })).toBe(false);
    expect(darfEinkaufSehen({ role: 'Verwaltung', einkaufSehen: true })).toBe(true);
    expect(darfEinkaufSehen({ role: 'Verwaltung', katalogEinspielen: true })).toBe(true);
    expect(darfEinkaufSehen({ role: 'Projektleiter', einkaufSehen: true })).toBe(false);
  });
});

describe('Eine Freigabe fällt mit der Rolle', () => {
  const lagerist = {
    id: 'l', uid: 'l', companyId: 'c', name: 'Leo Lager', email: 'l@x.at', role: 'Verwaltung',
    katalogEinspielen: true, einkaufSehen: true,
  } as AppUser;

  it('wird die Verwaltung zum Monteur, gehen beide Lager-Freigaben mit', () => {
    const p = alsProfil({ ...alsEntwurf(lagerist), role: 'Mitarbeiter' });
    expect(p.katalogEinspielen).toBe(false);
    expect(p.einkaufSehen).toBe(false);
  });

  it('bleibt sie Verwaltung, bleiben sie', () => {
    const p = alsProfil(alsEntwurf(lagerist));
    expect(p).toMatchObject({ katalogEinspielen: true, einkaufSehen: true, rechnungenLesen: false });
  });
});
