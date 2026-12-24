import { test, expect, type Page } from '@playwright/test';

/**
 * DER FOKUSRING IST ZU SEHEN, WO IMMER ER STEHT (E-B22, E95; Durchsicht
 * 23.11.2026, D4-A6).
 *
 * Der Ring trägt eine Farbe: Petrol, auf dunklen Flächen Weiß. Gemessen war
 * er auf der dunklen Karte des laufenden Arbeitstags mit 2,2 : 1 zu schwach,
 * der Papierkorb dort mit 1,1 : 1 gar nicht zu sehen. WCAG 1.4.11 verlangt
 * 3 : 1 gegen die Fläche, auf der er liegt — und genau die wird hier gelesen:
 * am Punkt des Rings, nicht am Element.
 */
const oeffnen = async (page: Page, pfad: string, rolle: string, weiteres = '') => {
  await page.goto(`./?pfad=${encodeURIComponent(pfad)}&rolle=${encodeURIComponent(rolle)}${weiteres}`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
};

type Ring = { el: string; farbe: string; grund: string; kontrast: number };

const ringeMessen = (page: Page, bereich: string): Promise<Ring[]> => page.evaluate((wo) => {
  type F = [number, number, number, number];
  const lesen = (f: string): F => {
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    c.clearRect(0, 0, 1, 1); c.fillStyle = f; c.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const hell = (f: F) => {
    const [r, g, b] = f.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const raus: Ring[] = [];
  for (const el of document.querySelectorAll<HTMLElement>(`${wo} :is(button, a[href], [tabindex="0"], input[type="checkbox"], input[type="radio"]):not(:disabled)`)) {
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    el.focus({ focusVisible: true } as FocusOptions);
    if (document.activeElement !== el) continue;
    const s = getComputedStyle(el);
    if (s.outlineStyle === 'none' || !parseFloat(s.outlineWidth)) continue; // Felder mit eigener Linie: fokusRahmen.spec.ts
    const r = el.getBoundingClientRect();
    const mitte = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth) / 2;
    // Links in der Mitte der Höhe: dort liegt der Ring auf einer geraden Kante, auch bei runden Knöpfen.
    const x = r.left - mitte; const y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
    let grund: F = [255, 255, 255, 1];
    for (const unter of document.elementsFromPoint(x, y)) {
      const u = getComputedStyle(unter);
      // Der Kreis im Symbolknopf füllt nur den Inhalt; der Ring liegt in seinem Polster.
      if (unter === el && u.backgroundClip === 'content-box') continue;
      const f = lesen(u.backgroundColor);
      if (f[3] > 0.99) { grund = f; break; }
    }
    const [a, b] = [hell(lesen(s.outlineColor)), hell(grund)].sort((p, q) => q - p);
    raus.push({
      el: `${el.tagName.toLowerCase()}.${String(el.className).split(/\s+/).slice(0, 2).join('.')} „${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}“`,
      farbe: s.outlineColor, grund: `rgb(${grund.slice(0, 3).join(', ')})`, kontrast: Math.round(((a + 0.05) / (b + 0.05)) * 10) / 10,
    });
  }
  return raus;
}, bereich);

const zuSchwach = (ringe: Ring[]) => [...new Set(ringe.filter((r) => r.kontrast < 3).map((r) => `${r.el}: ${r.farbe} auf ${r.grund} = ${r.kontrast}`))];

for (const satz of ['light', 'dark'] as const) {
  test.describe(satz === 'dark' ? 'im dunklen Satz' : 'im hellen Satz', () => {
    // Wie `darstellung.ts` es setzt; danach abwarten, bis die Farben fertig übergeblendet haben.
    const setzen = async (page: Page) => {
      if (satz === 'dark') await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity));
    };

    for (const [pfad, rolle] of [
      ['/', 'Administrator'], ['/time', 'Mitarbeiter'], ['/material', 'Mitarbeiter'], ['/nachrichten', 'Mitarbeiter'],
      ['/assignments', 'Administrator'], ['/assignments/monat', 'Administrator'], ['/uebersicht', 'Administrator'],
      ['/invoices', 'Administrator'], ['/lager', 'Administrator'], ['/settings/module', 'Administrator'],
      ['/settings/personal', 'Administrator'],
    ] as const) {
      test(`Der Ring hebt sich überall ab: ${pfad}`, async ({ page }) => {
        await oeffnen(page, pfad, rolle);
        await setzen(page);
        const ringe = await ringeMessen(page, 'body');
        expect(ringe.length).toBeGreaterThan(8);
        expect(zuSchwach(ringe)).toEqual([]);
      });
    }

    test('Auf der Karte des laufenden Arbeitstags steht er weiß', async ({ page }) => {
      await oeffnen(page, '/', 'Mitarbeiter', '&module=zeiterfassung.timer');
      // Die Vorschau hat keinen laufenden Tag: der Zustand der Karte wird gesetzt, wie die App ihn setzt.
      await page.locator('.arbeitstag').first().evaluate((el) => el.setAttribute('data-stand', 'laeuft'));
      await setzen(page);
      const ringe = await ringeMessen(page, ".arbeitstag[data-stand='laeuft']");
      expect(ringe.length).toBeGreaterThan(1);
      expect(zuSchwach(ringe)).toEqual([]);
      expect(new Set(ringe.map((r) => r.farbe))).toEqual(new Set(['rgb(255, 255, 255)']));
    });
  });
}
