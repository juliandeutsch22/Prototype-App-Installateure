/**
 * WÄCHTER: DIE GELDWEGE DES BÜROS LAUFEN AUCH IN SAFARI (L-11, Durchsicht 23.11.2026).
 *
 * Bis 29.11.2026 liefen die Wege des Büros nur in Chromium am Schreibtisch,
 * und beide Tablet-Projekte waren `Desktop Chrome` mit anderer Breite. Ein
 * PDF, das Safari anders öffnet, oder ein Ziehen, das am iPad nicht greift,
 * wäre erst im Betrieb aufgefallen. Diese Prüfung hält fest, dass die
 * Geldwege in WebKit am Schreibtisch und am iPad laufen — und dass dabei
 * kein Weg aus Chromium verschwindet.
 *
 * Gegenprobe: am Stand vor L-11 fehlen beide Projekte (rot).
 */
import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import config from '../../playwright.config';

const GELDWEGE = ['rechnungStellen', 'eRechnung', 'pdfAblaeufe', 'kontoauszug', 'belegMail',
  'einsatzplanUmplanen', 'zweiFaktor', 'angebotLink', 'kundenRechnung', 'rechnungskorrektur', 'sammelrechnung'];
const DATEIEN = readdirSync(join(__dirname, '..', 'durchklick')).filter((d) => d.endsWith('.spec.ts'));

type Projekt = NonNullable<typeof config.projects>[number];
// Die Gerätebeschreibungen von Playwright nennen den Browser als `defaultBrowserType`.
const browser = (p: Projekt) => p.use?.browserName ?? (p.use as { defaultBrowserType?: string } | undefined)?.defaultBrowserType;
const projekt = (name: string): Projekt | undefined => config.projects?.find((p) => p.name === name);

function laeuft(p: Projekt, datei: string): boolean {
  if (!p.testMatch) return true;
  const muster = Array.isArray(p.testMatch) ? p.testMatch : [p.testMatch];
  return muster.some((m) => (m instanceof RegExp ? m.test(datei) : datei.includes(String(m))));
}

describe('Browserprojekte: Safari für das Büro und das iPad', () => {
  it('webkit-buero: alle Geldwege in WebKit bei 1.440 px', () => {
    const p = projekt('webkit-buero');
    expect(p, 'Projekt webkit-buero fehlt').toBeDefined();
    expect(browser(p!)).toBe('webkit');
    expect(p!.use?.viewport?.width).toBe(1440);
    for (const weg of GELDWEGE) expect(laeuft(p!, `${weg}.spec.ts`), weg).toBe(true);
  });

  it('webkit-tablet: iPad hochkant mit Finger, Geldwege und Wege des Monteurs wie tablet-834', () => {
    const p = projekt('webkit-tablet');
    expect(p, 'Projekt webkit-tablet fehlt').toBeDefined();
    expect(browser(p!)).toBe('webkit');
    expect(p!.use?.viewport?.width).toBe(834);
    expect(p!.use?.hasTouch).toBe(true);
    for (const weg of GELDWEGE) expect(laeuft(p!, `${weg}.spec.ts`), weg).toBe(true);
    const tablet = projekt('tablet-834')!;
    for (const d of DATEIEN.filter((d) => laeuft(tablet, d))) expect(laeuft(p!, d), d).toBe(true);
  });

  it('bleibt gleich: jeder Geldweg läuft weiter auch in Chromium am Schreibtisch', () => {
    const chromium = projekt('chromium')!;
    for (const weg of GELDWEGE) {
      expect(DATEIEN, `${weg}.spec.ts fehlt im Durchklick`).toContain(`${weg}.spec.ts`);
      expect(laeuft(chromium, `${weg}.spec.ts`), weg).toBe(true);
    }
  });
});
