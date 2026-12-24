import { describe, it, expect } from 'vitest';
import { MODULE, aktiveModule, zieheMit, modul } from '@/lib/module';
import { navForRole, SCHNELLWAHL_ROLLEN, tabBarForRole, canAccess } from '@/app/navigation';

/**
 * Module: welche Bereiche ein Betrieb benutzt.
 *
 * Die gefährlichen Fehler sind hier nicht die offensichtlichen. Ein Tab, der
 * nicht verschwindet, fällt sofort auf. Was NICHT auffällt:
 *
 *  - eine Ansicht, die noch erreichbar ist, weil nur die Navigation filtert
 *  - ein Modul, das ohne seine Abhängigkeit weiterläuft und dann für jede
 *    Zeile „keine Aussage" meldet
 *  - ein Kernbereich, den jemand versehentlich abschalten kann
 *
 * Genau diese drei stehen hier.
 */

// Testbericht 30.09.2026, G26 — die Nachkalkulation rechnet auch das Material.
describe('Wie die Module beschrieben sind', () => {
  it('die Nachkalkulation stellt den Erlös gegen Personal- UND Materialkosten (G26)', () => {
    const zweck = modul('nachkalkulation')?.zweck ?? '';
    expect(zweck).toContain('Erlös gegen Personal- und Materialkosten');
    // Vorher hieß es „Erlös gegen Personalkosten“ — als fehlte das Material.
    expect(zweck).not.toMatch(/gegen Personalkosten/);
  });
});

describe('Welche Module gelten', () => {
  it('nimmt ohne Festlegung die Standardwerte', () => {
    const an = aktiveModule(undefined);
    expect(an.has('rechnungen')).toBe(true);
    expect(an.has('material')).toBe(true);
  });

  it('folgt der Festlegung des Betriebs', () => {
    const an = aktiveModule({ material: false });
    expect(an.has('material')).toBe(false);
    expect(an.has('rechnungen')).toBe(true);
  });

  it('schaltet ein Modul mit ab, dessen Grundlage fehlt', () => {
    /**
     * Die Nachkalkulation braucht einen Erlös, und der kommt aus den
     * Rechnungen. Ohne sie zeigte sie für jede Baustelle „keine Aussage" —
     * eine Ansicht, die nur mitteilt, dass sie nichts mitteilen kann.
     */
    const an = aktiveModule({ rechnungen: false });
    expect(an.has('rechnungen')).toBe(false);
    expect(an.has('nachkalkulation')).toBe(false);
  });

  it('ignoriert eine Festlegung zu einem Modul, das es nicht mehr gibt', () => {
    /*
      DER FALL, DER WIRKLICH VORKOMMT. Die KI-Spracherfassung ist am 19.09.
      ersatzlos entfernt worden — in den Betriebsdaten steht ihr Schalter aber
      weiter, denn niemand wandert durch fremde Firmendokumente, um einen
      Schlüssel zu löschen, den ohnehin niemand mehr liest.

      Geprüft wird deshalb, dass ein UNBEKANNTER Schlüssel folgenlos bleibt
      und die übrigen Module unverändert lässt.
    */
    const an = aktiveModule({ ki: true, gibtsNicht: false });
    expect(an.has('rechnungen')).toBe(true);
    expect([...an].some((m) => (m as string) === 'ki')).toBe(false);
  });

  it('sagt VORHER, was mit abgeschaltet wuerde', () => {
    // Ueberraschung ist bei Einstellungen das Gegenteil von Kontrolle.
    expect(zieheMit('rechnungen', undefined)).toEqual(['nachkalkulation']);
    expect(zieheMit('material', undefined)).toEqual([]);
  });

  it('kennt keinen Schalter fuer den Kern', () => {
    /**
     * Zeiterfassung, Kunden, Baustellen, Benutzer und Einstellungen stehen
     * bewusst NICHT in der Modulliste. Ein Schalter, mit dem man die Anlage
     * unbenutzbar macht, ist kein Freiheitsgrad, sondern eine Falle.
     */
    const ids = MODULE.map((m) => m.id);
    for (const kern of ['zeit', 'kunden', 'baustellen', 'benutzer', 'einstellungen']) {
      expect(ids).not.toContain(kern);
    }
  });

  it('gibt jedem Modul einen Zweck und eine Wirkung', () => {
    // Ein Schalter ohne Erklaerung ist eine Zumutung: niemand weiss, was
    // passiert, wenn er ihn umlegt.
    for (const m of MODULE) {
      expect(m.zweck.length).toBeGreaterThan(10);
      expect(m.betrifft.length).toBeGreaterThan(0);
      expect(modul(m.id)).toBeDefined();
    }
  });
});

describe('Navigation folgt den Modulen', () => {
  it('blendet die Eintraege eines abgeschalteten Moduls aus', () => {
    const mit = navForRole('Geschäftsführung', undefined).map((i) => i.path);
    const ohne = navForRole('Geschäftsführung', { material: false }).map((i) => i.path);
    expect(mit).toContain('/material');
    expect(ohne).not.toContain('/material');
    // Der Kern bleibt.
    expect(ohne).toContain('/time');
    expect(ohne).toContain('/admin-projects');
    expect(ohne).toContain('/settings');
  });

  it('macht die Adresse zu, nicht nur den Eintrag unsichtbar', () => {
    /**
     * DER FEHLER, DEN MAN SONST MACHT. Den Eintrag auszublenden nimmt nur den
     * Weg weg, nicht die Adresse: ein Lesezeichen, ein alter Link oder der
     * Zurueck-Knopf fuehren weiter hinein.
     *
     * `canAccess` ist nicht nur eine Auskunft fuer Tests — `RequireNav` ruft
     * genau diese Funktion auf, bevor es eine Ansicht durchlaesst.
     */
    expect(canAccess('Geschäftsführung', '/material', undefined)).toBe(true);
    expect(canAccess('Geschäftsführung', '/material', { material: false })).toBe(false);
  });

  it('laesst die Rollengrenze unberuehrt', () => {
    // Module sind eine Umfangsentscheidung, keine Rechteverwaltung. Ein
    // eingeschaltetes Modul oeffnet niemandem etwas.
    expect(canAccess('Mitarbeiter', '/invoices', undefined)).toBe(false);
  });
});

describe('Die mobile Leiste ist ausgesucht, nicht abgeschnitten', () => {
  it('stellt der Buchhaltung die Rechnungen unten hin', () => {
    /**
     * Vorher nahm das Layout die ersten vier Eintraege der Liste. Das war
     * keine Entscheidung, sondern ein Nebeneffekt der Reihenfolge: bei der
     * Buchhaltung stand „Urlaub" unten, und die Rechnungen — das, worin sie
     * den ganzen Tag arbeitet — lagen unter „Mehr".
     */
    const { unten } = tabBarForRole('Buchhaltung', undefined);
    expect(unten.map((b) => b.path)).toContain('/invoices');
  });

  it('gibt dem Monteur Heute, Plan und Zeit — Material hat das Plus in der Mitte (V11)', () => {
    const { unten, mehr } = tabBarForRole('Mitarbeiter', undefined);
    expect(unten.map((b) => b.path)).toEqual(['/', '/my-schedule', '/time']);
    expect(SCHNELLWAHL_ROLLEN).toEqual(['Mitarbeiter']);
    // Als Seite bleibt es erreichbar.
    expect(mehr.map((i) => i.path)).toContain('/material');
  });

  it('gibt der Verwaltung ihre Arbeit unten: Anforderungen statt Anfordern', () => {
    /**
     * Prüflauf L1, entschieden am 24.09.2026. „Material anfordern“ ist
     * Monteursarbeit; die Anforderungen mit ihrem Zähler lagen unter „Mehr“.
     * Anfordern bleibt dort erreichbar.
     */
    const { unten, mehr } = tabBarForRole('Verwaltung', undefined);
    expect(unten.map((b) => b.path)).toEqual(['/', '/customers', '/time', '/anforderungen']);
    // „Material anfordern“ ist dort ein Reiter neben den Anforderungen, nicht noch einmal unter „Mehr“.
    expect(unten.find((b) => b.path === '/anforderungen')!.items.map((i) => i.path)).toContain('/material');
    expect(mehr.map((i) => i.path)).not.toContain('/material');
  });

  it('haelt die Leiste voll, wenn ein Modul fehlt', () => {
    /**
     * Faellt ein Wunschbereich weg, rueckt der naechste nach. Eine Leiste mit
     * einer Luecke saehe kaputt aus.
     */
    const { unten } = tabBarForRole('Mitarbeiter', { material: false, einsatzplanung: false });
    expect(unten).toHaveLength(3);
    expect(unten.map((b) => b.path)).not.toContain('/my-schedule');
    expect(tabBarForRole('Geschäftsführung', { einsatzplanung: false }).unten).toHaveLength(4);
  });

  it('legt niemanden doppelt in Leiste und Mehr', () => {
    for (const rolle of ['Mitarbeiter', 'Buchhaltung', 'Geschäftsführung'] as const) {
      const { unten, mehr } = tabBarForRole(rolle, undefined);
      const inDerLeiste = unten.flatMap((b) => b.items);
      expect(inDerLeiste.filter((i) => mehr.includes(i))).toEqual([]);
      // Zusammen ergeben sie genau das, was die Rolle sehen darf.
      expect(inDerLeiste.length + mehr.length).toBe(navForRole(rolle, undefined).length);
    }
  });
});

/*
  SONDERURLAUB OHNE DAS MODUL URLAUB (A15, 24.10.2026): die eigene Seite
  steht in der Navigation, solange Urlaub aus ist; mit Urlaub nicht doppelt.
*/
describe('Sonderurlaub ohne das Modul Urlaub', () => {
  it('ohne Urlaub steht „Sonderurlaub“ für jede Rolle in der Navigation', () => {
    for (const rolle of ['Mitarbeiter', 'Buchhaltung', 'Geschäftsführung'] as const) {
      const pfade = navForRole(rolle, { urlaub: false }).map((n) => n.path);
      expect(pfade, rolle).toContain('/sonderurlaub');
      expect(pfade, rolle).not.toContain('/vacations');
    }
  });

  it('bleibt gleich: mit Urlaub steht er auf der Urlaubsseite, nicht doppelt — erreichbar bleibt die Seite', () => {
    const pfade = navForRole('Mitarbeiter').map((n) => n.path);
    expect(pfade).toContain('/vacations');
    expect(pfade).not.toContain('/sonderurlaub');
    expect(canAccess('Mitarbeiter', '/sonderurlaub')).toBe(true);
  });
});
