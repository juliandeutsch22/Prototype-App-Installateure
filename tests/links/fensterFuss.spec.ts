import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * DER FUSS IM BILD (Durchsicht 23.11.2026, Paket 9: D1-C1, D1-B15, D2-A2,
 * D2-A3, D3-4, D3-5).
 *
 * „Zeit buchen“ lag beim Öffnen des Blatts 580 px unter dem Rand, „Kunde
 * anlegen“ 690 px. Die Hauptaktion eines Fensters liegt beim Öffnen im
 * sichtbaren Bereich — am Handy (390 × 844) und am Schreibtisch
 * (1440 × 900).
 *
 * AUSNAHMELISTE: was heute noch darunter liegt, berichtigt das Paket seiner
 * Seite (`Fensteraktionen fest`). Die Prüfung verlangt, dass eine Ausnahme
 * noch nötig ist — ist die Stelle berichtigt, wird sie rot, bis der Eintrag
 * gestrichen ist.
 */
type Weg = 'haupt' | 'zeile' | ((page: Page, breite: number) => Promise<void>);
type Fall = {
  fenster: string;
  pfad: string;
  rolle?: string;
  weg: Weg;
  haupt: string;
  /** Nur auf dieser Breite ein Fenster; sonst steht das Formular auf der Seite. */
  nur?: number;
  ausnahme?: Partial<Record<390 | 1440, string>>;
};

const zeilenmenue = (eintrag: string): Weg => async (page) => {
  await page.locator('main .zeile button[aria-haspopup="menu"]').first().click();
  await page.getByRole('menuitem', { name: eintrag, exact: true }).click();
};
/** Bearbeiten einer Akte: die Speicherleiste kommt mit der ersten Änderung. */
const akteAendern: Weg = async (page, breite) => {
  if (breite < 760) {
    await page.locator('.seitenkopf-rechts button[aria-haspopup="menu"], .plankopf button[aria-haspopup="menu"]').first().click();
    await page.getByRole('menuitem', { name: 'Bearbeiten', exact: true }).click();
  } else await page.getByRole('button', { name: 'Bearbeiten', exact: true }).first().click();
  const feld = page.getByRole('dialog').locator('input:visible').first();
  await feld.fill(`${await feld.inputValue()} neu`);
};

const PAKET_18 = 'Paket 18: Fuß der „Neu“-Fenster';
const FAELLE: Fall[] = [
  { fenster: 'Neuer Eintrag', pfad: '/time', rolle: 'Mitarbeiter', weg: 'haupt', haupt: 'Zeit buchen', nur: 390 },
  { fenster: 'Eintrag bearbeiten', pfad: '/time', rolle: 'Mitarbeiter', weg: 'zeile', haupt: 'Änderungen speichern', nur: 390 },
  { fenster: 'Zeit erfassen', pfad: '/accounting', weg: async (page) => { await page.getByRole('button', { name: 'Zeit erfassen', exact: true }).first().click(); }, haupt: 'Zeit buchen' },
  { fenster: 'Kunde bearbeiten (Akte)', pfad: '/customers/k1', weg: akteAendern, haupt: 'Speichern' },
  { fenster: 'Baustelle bearbeiten (Akte)', pfad: '/admin-projects/p1', weg: akteAendern, haupt: 'Speichern' },
  { fenster: 'Rechnung', pfad: '/invoices', weg: 'zeile', haupt: 'Zahlung erfassen' },
  { fenster: 'Artikel', pfad: '/lager', weg: 'zeile', haupt: 'Wareneingang' },
  { fenster: 'Handwerksschein', pfad: '/worksheets', weg: 'zeile', haupt: 'Weiterbearbeiten' },
  { fenster: 'Antrag stellen', pfad: '/vacations', rolle: 'Mitarbeiter', weg: 'haupt', haupt: 'Antrag einreichen', nur: 390 },
  { fenster: 'Neuer Eingang', pfad: '/eingaenge', weg: 'haupt', haupt: 'Eingang erfassen' },
  { fenster: 'Einsatz planen', pfad: '/assignments/woche', weg: 'haupt', haupt: 'Einsatz speichern' },
  { fenster: 'Neuer Kunde', pfad: '/customers', weg: 'haupt', haupt: 'Kunde anlegen', ausnahme: { 390: PAKET_18, 1440: PAKET_18 } },
  { fenster: 'Kunde bearbeiten (Liste)', pfad: '/customers', weg: zeilenmenue('Bearbeiten'), haupt: 'Änderungen speichern', ausnahme: { 390: PAKET_18, 1440: PAKET_18 } },
  { fenster: 'Neue Baustelle', pfad: '/admin-projects', weg: 'haupt', haupt: 'Anlegen', ausnahme: { 390: PAKET_18, 1440: PAKET_18 } },
  { fenster: 'Neue Wartung', pfad: '/wartungen', weg: 'haupt', haupt: 'Speichern', ausnahme: { 390: PAKET_18, 1440: PAKET_18 } },
  // Beim Bau gefunden, nicht in der Liste des Plans:
  { fenster: 'Wartung', pfad: '/wartungen', weg: 'zeile', haupt: 'Erledigt', ausnahme: { 390: 'Paket 18: Fenster der Wartung' } },
  { fenster: 'Material zurückgeben', pfad: '/material', rolle: 'Mitarbeiter', weg: 'zeile', haupt: 'Retoure erfassen', ausnahme: { 390: 'Paket 14: Retoure' } },
  { fenster: 'Sonderurlaub: Antrag stellen', pfad: '/sonderurlaub', rolle: 'Mitarbeiter', weg: 'haupt', haupt: 'Antrag einreichen', nur: 390, ausnahme: { 390: 'Paket 19: Urlaub und Sonderurlaub' } },
];

const ruhig = async (page: Page) => {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
};
async function oeffnen(page: Page, f: Pick<Fall, 'pfad' | 'rolle' | 'weg'>, breite: number): Promise<Locator> {
  await page.goto(`./?pfad=${encodeURIComponent(f.pfad)}&rolle=${encodeURIComponent(f.rolle ?? 'Administrator')}`, { waitUntil: 'networkidle' });
  await ruhig(page);
  if (f.weg === 'haupt') await page.locator('.seitenkopf-rechts .daumen button').first().click();
  else if (f.weg === 'zeile') await page.locator('main .zeile .zeile-ziel:visible').first().click();
  else await f.weg(page, breite);
  const fenster = page.getByRole('dialog');
  await expect(fenster).toHaveCount(1);
  await ruhig(page);
  // Das Fenster fährt ein: gemessen wird, was steht.
  await fenster.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined))));
  return fenster;
}

/** Liegt der Knopf ganz im Bild und wird er dort getroffen (nichts davor)? */
const imBild = (knopf: Locator) => knopf.evaluate((el) => {
  const r = el.getBoundingClientRect();
  const rollt = el.closest('.fenster-inhalt, .blatt-inhalt')!.getBoundingClientRect();
  const unten = Math.min(rollt.bottom, window.innerHeight);
  if (r.top < rollt.top - 1 || r.bottom > unten + 1) return false;
  const getroffen = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!getroffen && el.contains(getroffen);
});

for (const [breite, hoehe] of [[390, 844], [1440, 900]] as const) {
  test.describe(`${breite} × ${hoehe}`, () => {
    test.use({ viewport: { width: breite, height: hoehe }, hasTouch: breite < 760 });
    for (const f of FAELLE.filter((x) => !x.nur || x.nur === breite)) {
      const grund = f.ausnahme?.[breite];
      test(`${f.fenster}: „${f.haupt}“ ${grund ? `liegt noch unter dem Rand (${grund})` : 'ist beim Öffnen im Bild'}`, async ({ page }) => {
        const fenster = await oeffnen(page, f, breite);
        // „Weiterbearbeiten“ ist ein Verweis in Knopfgestalt (`KnopfLink`).
        const knopf = fenster.getByRole('button', { name: f.haupt, exact: true }).or(fenster.getByRole('link', { name: f.haupt, exact: true }));
        await expect(knopf).toHaveCount(1);
        expect(await imBild(knopf), grund ? 'berichtigt? Dann den Eintrag aus der Ausnahmeliste streichen' : undefined).toBe(!grund);
      });
    }
  });
}

test.describe('Fuß bis an die Kante', () => {
  for (const [breite, hoehe] of [[834, 1112], [1440, 900]] as const) for (const pfad of ['/customers/k1', '/admin-projects/p1']) {
    test(`Speicherleiste im Akten-Fenster deckt bis zur Kante: ${pfad}, ${breite}`, async ({ page }) => {
      await page.setViewportSize({ width: breite, height: hoehe });
      const fenster = await oeffnen(page, { pfad, weg: akteAendern }, breite);
      for (const anteil of [0, 0.5, 1]) {
        const m = await fenster.evaluate((el, a) => {
          const rollt = el.querySelector('.fenster-inhalt')!;
          rollt.scrollTop = (rollt.scrollHeight - rollt.clientHeight) * a;
          const l = el.querySelector('.aktionsleiste')!.getBoundingClientRect();
          const r = rollt.getBoundingClientRect();
          return { unten: r.bottom - l.bottom, links: l.left - r.left, rechts: r.right - l.right };
        }, anteil);
        // Vorher 20 px, in denen die Felder durchliefen.
        expect(Math.abs(m.unten), `bei ${anteil * 100} % gerollt`).toBeLessThanOrEqual(1);
        expect(Math.abs(m.links)).toBeLessThanOrEqual(1);
        expect(Math.abs(m.rechts)).toBeLessThanOrEqual(1);
      }
    });
  }
});

test.describe('Aktionsreihe über die volle Breite', () => {
  for (const [breite, hoehe] of [[390, 844], [834, 1112], [1440, 900]] as const) {
    test(`Rechnungsfenster, ${breite}: ⋯ ganz links, Hauptaktion rechts, an der Stelle über den Angaben`, async ({ page }) => {
      await page.setViewportSize({ width: breite, height: hoehe });
      const fenster = await oeffnen(page, { pfad: '/invoices', weg: 'zeile' }, breite);
      const m = await fenster.evaluate((el) => {
        const k = (w: string) => el.querySelector(w)!.getBoundingClientRect();
        const reihe = k('.rechnung-detail-aktionen .fensteraktionen');
        const angaben = k('[aria-label="Rechnungsangaben"]');
        const knoepfe = [...el.querySelectorAll('.rechnung-detail-aktionen .fensteraktionen button')].map((b) => b.getBoundingClientRect());
        return { links: reihe.left - angaben.left, rechts: angaben.right - reihe.right, ersterLinks: knoepfe[0].left - reihe.left, letzterRechts: reihe.right - knoepfe[knoepfe.length - 1].right, darueber: angaben.top - reihe.bottom, anzahl: knoepfe.length };
      });
      expect(Math.abs(m.links)).toBeLessThanOrEqual(1);
      expect(Math.abs(m.rechts)).toBeLessThanOrEqual(1);
      expect(Math.abs(m.ersterLinks)).toBeLessThanOrEqual(1);
      expect(Math.abs(m.letzterRechts)).toBeLessThanOrEqual(1);
      // Bleibt gleich: ⋯ · PDF laden · Zahlung erfassen, über den Rechnungsangaben (V10, Auftrag 11.5).
      expect(m.anzahl).toBe(3);
      expect(m.darueber).toBeGreaterThan(0);
      const namen = await fenster.locator('.rechnung-detail-aktionen button').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label') ?? x.textContent));
      expect(namen.slice(1)).toEqual(['PDF laden', 'Zahlung erfassen']);
    });
  }

  for (const orte of [true, false]) test(`Lager-Artikel ${orte ? 'mit' : 'ohne'} Bestand je Ort: eine Linie vor den Knöpfen, Abstand wie bisher`, async ({ page }) => {
    const fenster = await oeffnen(page, { pfad: '/lager', weg: 'zeile' }, 1440);
    // Ohne weitere Orte (Fähigkeit aus) folgt der Fuß direkt auf die Kennzahlen.
    if (!orte) await fenster.evaluate((el) => { const f = el.querySelector('.fensteraktionen')!; if (!f.previousElementSibling!.matches('dl')) f.previousElementSibling!.remove(); });
    const m = await fenster.evaluate((el) => {
      const fuss = el.querySelector('.fensteraktionen')!;
      // Darüber stehen die Zahlen — mit weiteren Lagerorten „Bestand je Ort“, der seine Linie ebenso trägt.
      const davor = fuss.previousElementSibling!;
      const zahlen = davor.matches('dl') ? davor : davor.querySelector('dl')!;
      const linie = (e: Element, seite: 'Top' | 'Bottom') => {
        const s = getComputedStyle(e);
        return parseFloat(s[`border${seite}Width`]) > 0 && s[`border${seite}Color`] !== 'rgba(0, 0, 0, 0)';
      };
      return { unten: linie(zahlen, 'Bottom'), oben: linie(fuss, 'Top'),
        abstand: fuss.querySelector('button')!.getBoundingClientRect().top - zahlen.getBoundingClientRect().bottom };
    });
    expect([m.unten, m.oben]).toEqual([true, false]);
    // 20 px Abstand der Blöcke, 1 px Linie (jetzt durchsichtig), 16 px Polster.
    expect(Math.round(m.abstand)).toBe(37);
  });
});

test('Ein Feld, in das der Tabulator springt, steht nicht hinter dem Fuß', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const blatt = await oeffnen(page, { pfad: '/time', rolle: 'Mitarbeiter', weg: 'haupt' }, 390);
  const oben = await blatt.locator('.aktionsleiste').evaluate((el) => el.getBoundingClientRect().top);
  await blatt.locator('#date, input[type="date"]').first().focus();
  const gesehen: string[] = [];
  // Datum und Uhrzeit haben je mehrere Halte; danach kommen die Felder, die sonst hinter dem Fuß landen.
  for (let i = 0; i < 24; i += 1) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => {
      const el = document.activeElement!;
      return { inLeiste: !!el.closest('.aktionsleiste'), imBlatt: !!el.closest('.blatt-inhalt, .fenster-inhalt'), unten: el.getBoundingClientRect().bottom, was: el.id || el.textContent?.slice(0, 20) };
    });
    if (f.inLeiste || !f.imBlatt) break;
    gesehen.push(String(f.was));
    expect(f.unten, `„${f.was}“ hinter dem Fuß`).toBeLessThanOrEqual(oben + 1);
  }
  // Gegenprobe zur Prüfung selbst: sie kam an den Feldern vorbei, die unter dem Falz liegen.
  expect(gesehen).toEqual(expect.arrayContaining(['project', 'comment']));
});
