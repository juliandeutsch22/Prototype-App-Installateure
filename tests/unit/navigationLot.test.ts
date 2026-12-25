/**
 * Die Navigation der Linie „Lot“ (Protokoll Abschnitt 5): neue Gruppen,
 * aber JE ROLLE EXAKT DIESELBEN MENÜPUNKTE wie vor dem Umbau.
 *
 * Die Listen unten sind der Stand vor dem Umbau (Commit 4abb9ca), von Hand
 * festgehalten. Eine Rolle, die einen Punkt verliert oder dazugewinnt, fällt
 * hier auf — auch wenn die Umgruppierung sonst alles richtig macht.
 */
import { describe, it, expect } from 'vitest';
import type { Role } from '@/types';
import {
  aktiverReiter, bereichDesPfads, navForRole, navGroupsForRole, reiterFuer, SCHNELLWAHL_ROLLEN, tabBarForRole, NAV_GROUPS,
} from '@/app/navigation';

const VORHER: Record<Role, string[]> = {
  Mitarbeiter: ['/', '/time', '/material', '/my-schedule', '/my-projects', '/vacations', '/worksheets', '/settings'],
  Verwaltung: ['/', '/time', '/material', '/vacations', '/worksheets', '/customers', '/wartungen', '/anforderungen', '/lager', '/settings'],
  Buchhaltung: ['/', '/time', '/vacations', '/worksheets', '/quotes', '/customers', '/settings', '/invoices', '/accounting'],
  Projektleiter: ['/', '/time', '/material', '/vacations', '/worksheets', '/quotes', '/customers', '/wartungen', '/anforderungen', '/lager', '/admin-projects', '/assignments', '/settings'],
  Geschäftsführung: ['/', '/time', '/material', '/vacations', '/worksheets', '/quotes', '/customers', '/wartungen', '/anforderungen', '/lager', '/admin-projects', '/assignments', '/user-mgmt', '/settings', '/costing', '/invoices', '/accounting'],
  Administrator: ['/', '/time', '/material', '/vacations', '/worksheets', '/quotes', '/customers', '/wartungen', '/anforderungen', '/lager', '/admin-projects', '/assignments', '/user-mgmt', '/settings', '/costing', '/invoices', '/accounting'],
};

const ROLLEN = Object.keys(VORHER) as Role[];
const sortiert = (a: string[]) => [...a].sort();

/*
  SEIT DEM UMBAU DAZUGEKOMMEN, jeder Punkt mit seinem Paket und schaltbar:
  ohne ihn gilt die Liste von damals unverändert. Bewusst nachgezogen —
  was neu ist, steht unten als eigener Fall.
*/
const OHNE_NEUE = { 'baustellen.auftragseingang': false, nachrichten: false };
/**
 * Der Auftragseingang (M02b) — für jede Rolle, die Kunden liest; die
 * Nachrichten (M10/B09) für jede Rolle.
 */
const NEU: Record<Role, string[]> = {
  Mitarbeiter: ['/nachrichten'],
  Verwaltung: ['/eingaenge', '/nachrichten'],
  Buchhaltung: ['/eingaenge', '/nachrichten'],
  Projektleiter: ['/eingaenge', '/nachrichten'],
  Geschäftsführung: ['/eingaenge', '/nachrichten'],
  Administrator: ['/eingaenge', '/nachrichten'],
};

describe('Je Rolle exakt die bisherigen Menüpunkte', () => {
  it.each(ROLLEN)('%s', (rolle) => {
    expect(sortiert(navForRole(rolle, OHNE_NEUE).map((i) => i.path))).toEqual(sortiert(VORHER[rolle]));
    // Die Gruppen verteilen dieselben Punkte — keiner doppelt, keiner verloren.
    const gruppiert = navGroupsForRole(rolle, OHNE_NEUE).flatMap((g) => g.items.map((i) => i.path));
    expect(sortiert(gruppiert)).toEqual(sortiert(VORHER[rolle]));
  });

  it.each(ROLLEN)('%s: mit den Standards kommen genau Auftragseingang (M02b) und Nachrichten (M10) dazu', (rolle) => {
    expect(sortiert(navForRole(rolle).map((i) => i.path))).toEqual(sortiert([...VORHER[rolle], ...NEU[rolle]]));
    const gruppiert = navGroupsForRole(rolle).flatMap((g) => g.items.map((i) => i.path));
    expect(sortiert(gruppiert)).toEqual(sortiert([...VORHER[rolle], ...NEU[rolle]]));
  });

  it('die Zusatzrechte wirken wie vorher', () => {
    const pl = navForRole('Projektleiter', undefined, { rechnungenLesen: true, projektleitungImEinsatzplan: true });
    expect(pl.map((i) => i.path)).toEqual(expect.arrayContaining(['/invoices', '/my-schedule']));
    // Gegenprobe: ohne sie nicht.
    const ohne = navForRole('Projektleiter').map((i) => i.path);
    expect(ohne).not.toContain('/invoices');
    expect(ohne).not.toContain('/my-schedule');
  });

  it('abgeschaltete Module bleiben abgeschaltet', () => {
    const ohneMaterial = navForRole('Geschäftsführung', { material: false }).map((i) => i.path);
    expect(ohneMaterial).not.toContain('/anforderungen');
    expect(ohneMaterial).not.toContain('/lager');
  });
});

/*
  DIE BEREICHE (Linie V11, 24.12.2026). Aus sechs Gruppen mit bis zu 21
  Zeilen wurden sieben Bereiche der Arbeit und zwei darunter; die Seiten eines
  Bereichs sind seine Reiter. Die Listen oben sagen, dass dabei keine Seite
  fehlt; hier steht, wo sie liegt.
*/
describe('Die Bereiche', () => {
  const pfade = (rolle: Role, name: string, module?: Record<string, boolean>) =>
    navGroupsForRole(rolle, module).find((b) => b.group === name)?.items.map((i) => i.path);

  it('stehen in fester Reihenfolge, Nachrichten und Einstellungen am Ende', () => {
    expect([...NAV_GROUPS]).toEqual(['Heute', 'Planung', 'Aufträge', 'Kunden', 'Geld', 'Team', 'Lager', 'Nachrichten', 'Einstellungen']);
    expect(navGroupsForRole('Geschäftsführung').map((g) => g.group)).toEqual([...NAV_GROUPS]);
  });

  it('die Leitung: der Weg eines Auftrags ist die Reihe der Reiter', () => {
    expect(pfade('Geschäftsführung', 'Aufträge')).toEqual(['/eingaenge', '/quotes', '/admin-projects', '/worksheets', '/wartungen']);
    expect(pfade('Geschäftsführung', 'Geld')).toEqual(['/invoices', '/costing']);
    // Geöffnet wird der Bereich trotzdem auf den Baustellen, nicht auf dem Eingang.
    expect(navGroupsForRole('Geschäftsführung').find((b) => b.group === 'Aufträge')!.path).toBe('/admin-projects');
  });

  it('der Monteur: „Zeit“ und „Material“ heißen, was er dort tut', () => {
    const m = navGroupsForRole('Mitarbeiter');
    expect(m.map((b) => b.label)).toEqual(['Heute', 'Planung', 'Aufträge', 'Zeit', 'Material', 'Nachrichten', 'Mein Konto']);
    expect(pfade('Mitarbeiter', 'Aufträge')).toEqual(['/my-projects', '/worksheets']);
    expect(pfade('Mitarbeiter', 'Team')).toEqual(['/time', '/vacations']);
  });

  it.each(ROLLEN)('%s: jeder Bereich öffnet eine seiner Seiten, und jede Seite kennt ihren Bereich', (rolle) => {
    for (const b of navGroupsForRole(rolle, { 'kunden.liegenschaften': true })) {
      expect(b.items.map((i) => i.path), b.label).toContain(b.path);
      for (const i of b.items) expect(bereichDesPfads(i.path), i.path).toBe(b.group);
    }
  });

  it('auch Akten und Formulare gehören zu ihrem Bereich', () => {
    expect(bereichDesPfads('/customers/k1')).toBe('Kunden');
    expect(bereichDesPfads('/worksheet/s1')).toBe('Aufträge');
    expect(bereichDesPfads('/invoices/kontoauszug')).toBe('Geld');
    expect(bereichDesPfads('/nachrichten/k1')).toBe('Nachrichten');
  });
});

describe('Die Reiter eines Bereichs', () => {
  const reiter = (rolle: Role, name: string, mehr: { alle?: boolean; module?: Record<string, boolean>; einspielen?: boolean } = {}) =>
    reiterFuer(navGroupsForRole(rolle, mehr.module).find((b) => b.group === name)!, rolle, { wochenplanFuerAlle: !!mehr.alle, einspielen: mehr.einspielen });
  const worte = (l: { label: string }[]) => l.map((r) => r.label);

  it('Kontoauszug nur für die, die Zahlungen verbuchen', () => {
    expect(worte(reiter('Buchhaltung', 'Geld'))).toEqual(['Rechnungen', 'Kontoauszug']);
    expect(worte(reiter('Geschäftsführung', 'Geld'))).toEqual(['Rechnungen', 'Kontoauszug', 'Nachkalkulation']);
    const pl = navGroupsForRole('Projektleiter', undefined, { rechnungenLesen: true, projektleitungImEinsatzplan: false }).find((b) => b.group === 'Geld')!;
    expect(worte(reiterFuer(pl, 'Projektleiter'))).toEqual(['Rechnungen']);
  });

  it('das Lager mit Bestand, Katalog und Inventur; Einspielen und Zuordnen unter „Katalog“', () => {
    const l = reiter('Geschäftsführung', 'Lager');
    expect(worte(l)).toEqual(['Anforderungen', 'Bestand', 'Katalog', 'Inventur', 'Anfordern']);
    expect(aktiverReiter(l, '/lager')?.label).toBe('Bestand');
    expect(aktiverReiter(l, '/lager', '?reiter=inventur')?.label).toBe('Inventur');
    // Ein fremder Wert in der Adresse zeigt den Bestand — wie die Seite.
    expect(aktiverReiter(l, '/lager', '?reiter=quatsch')?.label).toBe('Bestand');
    // Einspielen und Zuordnen gehören zum Katalog: kein Reiter, der auftaucht und wieder
    // verschwindet — „Katalog“ bleibt markiert, solange man dort arbeitet (D3-C8).
    const mitRecht = reiter('Geschäftsführung', 'Lager', { einspielen: true });
    expect(worte(mitRecht)).toEqual(worte(l));
    expect(aktiverReiter(mitRecht, '/lager', '?reiter=import')?.label).toBe('Katalog');
    expect(aktiverReiter(mitRecht, '/lager', '?reiter=quatsch')?.label).toBe('Bestand');
    // Gegenprobe: wer nicht einspielen darf, sieht bei eingetippter Adresse den Bestand — und den auch markiert.
    const ohneRecht = reiter('Verwaltung', 'Lager');
    expect(aktiverReiter(ohneRecht, '/lager', '?reiter=import')?.label).toBe('Bestand');
  });

  it('die Team-Woche nur, wenn der Betrieb sie freigibt', () => {
    expect(worte(reiter('Mitarbeiter', 'Planung'))).toEqual(['Mein Plan']);
    const offen = reiter('Mitarbeiter', 'Planung', { alle: true });
    expect(worte(offen)).toHaveLength(2);
    expect(aktiverReiter(offen, offen[1].to)).toBe(offen[1]);
  });

  it('in einer Akte und in einem Formular steht kein Reiter', () => {
    const a = reiter('Geschäftsführung', 'Aufträge');
    expect(aktiverReiter(a, '/admin-projects')?.label).toBe('Baustellen');
    expect(aktiverReiter(a, '/admin-projects/p1')).toBeUndefined();
    expect(aktiverReiter(a, '/quotes/neu')).toBeUndefined();
    expect(aktiverReiter(a, '/worksheet/s1')).toBeUndefined();
  });
});

describe('Fußinsel am Handy', () => {
  it.each(ROLLEN)('%s: höchstens vier Bereiche und „Mehr“ mit dem Rest — zusammen alles', (rolle) => {
    const { unten, mehr } = tabBarForRole(rolle);
    // Mit dem Plus sind es drei: fünf Ziele passen, sechs nicht.
    expect(unten.length).toBe(SCHNELLWAHL_ROLLEN.includes(rolle) ? 3 : 4);
    expect(sortiert([...unten.flatMap((b) => b.items), ...mehr].map((i) => i.path))).toEqual(sortiert([...VORHER[rolle], ...NEU[rolle]]));
    // Auftragseingang und Nachrichten ändern die Ziele unten nicht.
    expect(unten.map((b) => b.group)).toEqual(tabBarForRole(rolle, OHNE_NEUE).unten.map((b) => b.group));
    expect(mehr[0].path).toBe('/nachrichten');
  });
});

/*
  DIE LIEGENSCHAFTEN (M02c) sind „Optional“ und ab Werk aus: mit den
  Standards bleibt jede Navigation, wie sie oben steht. Eingeschaltet kommt
  ihr Eintrag für jede Rolle dazu, die Kunden liest — neben den Kunden, die
  Ziele unten bleiben.
*/
describe('Liegenschaften eingeschaltet (M02c)', () => {
  const AN = { 'kunden.liegenschaften': true };
  it.each(ROLLEN)('%s', (rolle) => {
    const neu = rolle === 'Mitarbeiter' ? [] : ['/liegenschaften'];
    expect(sortiert(navForRole(rolle, AN).map((i) => i.path))).toEqual(sortiert([...VORHER[rolle], ...NEU[rolle], ...neu]));
    expect(tabBarForRole(rolle, AN).unten.map((i) => i.path)).toEqual(tabBarForRole(rolle).unten.map((i) => i.path));
  });
});
