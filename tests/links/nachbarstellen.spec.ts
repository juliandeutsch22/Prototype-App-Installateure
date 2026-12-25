import { test, expect } from '@playwright/test';

/**
 * ZWEI ZEILENHÖHEN DERSELBEN STUFE STEHEN NICHT NEBENEINANDER (Paket 9, V-B1;
 * Entscheidung E-V1: nur diese Stellen, keine Regel über alle Stufen).
 */
test('Module: „Betrifft: …“ hat die Zeilenhöhe der Beschreibung darüber (vorher 18 unter 24)', async ({ page }) => {
  await page.goto('./?pfad=%2Fsettings%2Fmodule&rolle=Administrator', { waitUntil: 'networkidle' });
  // Seit D4-T5 hinter dem Pfeil an der Zeile.
  await page.getByRole('button', { name: 'Was Material und Lager betrifft' }).click();
  const zeilen = page.locator('.zeile-meta:has(.text-meta)');
  await expect(zeilen.first()).toBeVisible();
  const hoehen = await zeilen.evaluateAll((es) => [...new Set(es.flatMap((e) => [...e.querySelectorAll('span.block')].map((s) => `${getComputedStyle(s).fontSize}/${getComputedStyle(s).lineHeight}`)))]);
  expect(hoehen).toEqual(['13px/24px']);
});

test('Kundenakte: der Verweis im Kartenkopf hat dieselbe Zeile wie der in der Kontextspalte (vorher 19,5 neben 16), 44 px Tastfläche', async ({ page }) => {
  await page.goto('./?pfad=%2Fcustomers%2Fk1&rolle=Administrator', { waitUntil: 'networkidle' });
  const verweise = page.locator('.karte-kopf .akten-verweis').locator('visible=true');
  await expect(verweise.first()).toBeVisible();
  const masse = await verweise.evaluateAll((es) => es.map((e) => ({ hauptteil: !e.closest('.akten-kontext'), zeile: getComputedStyle(e).lineHeight, hoehe: e.getBoundingClientRect().height })));
  expect(new Set(masse.map((m) => m.hauptteil)).size).toBe(2);
  expect([...new Set(masse.map((m) => m.zeile))]).toEqual(['16px']);
  for (const m of masse) expect(m.hoehe).toBeGreaterThanOrEqual(44);
});
