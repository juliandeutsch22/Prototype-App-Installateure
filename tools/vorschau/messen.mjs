/**
 * Geht jede Route auf vier Breiten durch und meldet, was aus seinem Behaelter
 * laeuft. Siehe `tools/vorschau/README.md`.
 *
 * Voraussetzung: `npm run vorschau` laeuft in einem zweiten Fenster.
 */
import { chromium } from 'playwright';
import { aufklappen, BREITEN, echteBefunde, ROUTEN, ueberlaufMessen } from './ueberlauf.mjs';

const BASIS = process.env.VORSCHAU_URL ?? 'http://localhost:5199/tools/vorschau/';

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PFAD || undefined,
});
const befunde = [];

for (const [pfad, rolle] of ROUTEN) {
  for (const [bname, breite] of BREITEN) {
    const seite = await browser.newPage({ locale: 'de-AT', timezoneId: 'Europe/Vienna', viewport: { width: breite, height: 1000 } });
    const fehler = [];
    seite.on('pageerror', (e) => fehler.push(String(e).slice(0, 140)));
    try {
      await seite.goto(`${BASIS}?pfad=${encodeURIComponent(pfad)}&rolle=${rolle}`, {
        waitUntil: 'networkidle', timeout: 20000,
      });
      await seite.waitForTimeout(800);

      await aufklappen(seite);
      const r = await seite.evaluate(ueberlaufMessen);
      const echt = echteBefunde(r.raus);
      if (echt.length || r.seitenUeberlauf || fehler.length) {
        befunde.push({ pfad, rolle, bname, raus: echt, seitenUeberlauf: r.seitenUeberlauf, fehler });
      }
    } catch (e) {
      befunde.push({ pfad, rolle, bname, absturz: String(e).slice(0, 140) });
    }
    await seite.close();
  }
}
await browser.close();

let schwer = 0;
for (const f of befunde) {
  if (f.absturz) { console.log(`\n### ${f.pfad} [${f.bname}] ABSTURZ ${f.absturz}`); schwer++; continue; }
  console.log(`\n### ${f.pfad} · ${f.rolle} · ${f.bname}${f.seitenUeberlauf ? '  ← SEITE SCROLLT WAAGRECHT' : ''}`);
  if (f.seitenUeberlauf) schwer++;
  for (const e of f.fehler) { console.log(`  JS-FEHLER: ${e}`); schwer++; }
  const gesehen = new Set();
  for (const b of f.raus) {
    const k = b.art + b.el;
    if (gesehen.has(k)) continue;
    gesehen.add(k);
    console.log(`  [${b.art}] +${b.px}px  ${b.el}`);
  }
}
console.log(`\n${befunde.length} Ansichten mit Befunden · ${schwer} schwerwiegend`);
process.exit(schwer > 0 ? 1 : 0);
