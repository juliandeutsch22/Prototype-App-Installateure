/**
 * Geht jede Route auf vier Breiten durch und meldet, was aus seinem Behaelter
 * laeuft. Siehe `tools/vorschau/README.md`.
 *
 * Voraussetzung: `npm run vorschau` laeuft in einem zweiten Fenster.
 */
import { chromium } from 'playwright';

const BASIS = process.env.VORSCHAU_URL ?? 'http://localhost:5199/tools/vorschau/';

/** Jede Route einmal — und die Startseite zusaetzlich aus drei Rollen. */
const ROUTEN = [
  ['/', 'Administrator'], ['/', 'Mitarbeiter'], ['/', 'Buchhaltung'],
  ['/time', 'Mitarbeiter'], ['/voice', 'Mitarbeiter'],
  ['/material', 'Mitarbeiter'], ['/anforderungen', 'Administrator'], ['/lager', 'Administrator'],
  ['/my-schedule', 'Mitarbeiter'], ['/my-projects', 'Mitarbeiter'],
  ['/vacations', 'Administrator'], ['/worksheets', 'Administrator'], ['/worksheet', 'Administrator'],
  ['/quotes', 'Administrator'], ['/customers', 'Administrator'], ['/wartungen', 'Administrator'],
  ['/admin-projects', 'Administrator'],
  // Die Akten — seit Schritt 7 am Schreibtisch zweispaltig.
  ['/customers/k1', 'Administrator'], ['/admin-projects/p1', 'Administrator'],
  ['/quotes/q1', 'Administrator'], ['/user-mgmt/u1', 'Administrator'],
  ['/assignments/tag', 'Administrator'], ['/assignments/woche', 'Administrator'],
  ['/user-mgmt', 'Administrator'],
  ['/settings/meldungen', 'Administrator'], ['/settings/firma', 'Administrator'],
  ['/settings/saetze', 'Administrator'], ['/settings/module', 'Administrator'],
  ['/settings/sicherung', 'Administrator'],
  ['/settings/nummern', 'Administrator'], ['/settings/personal', 'Administrator'],
  ['/settings/konten', 'Administrator'], ['/settings/support', 'Administrator'],
  ['/impressum', 'Administrator'], ['/datenschutz', 'Administrator'],
  ['/costing', 'Administrator'], ['/invoices', 'Administrator'], ['/accounting', 'Administrator'],
];

/**
 * 834 px steht in der Mitte, und dort ist der blinde Fleck: die Seitenleiste
 * ist schon da, der Platz aber knapp. Telefon und Schreibtisch sind beide
 * gutmuetig.
 */
const BREITEN = [['iphone', 375], ['mobil', 390], ['tablet', 834], ['desktop', 1440]];

/** Was die Messung meldet, ohne dass es ein Fehler waere. */
const HARMLOS = [
  (b) => b.el.includes('sr-only'),
  (b) => b.el.includes('titel-karte') && b.px <= 8,
  // Dieselben 8 px überall, wo das „i" am rechten Rand einer Zeile steht:
  // seine Tastfläche ragt um genau diese negativen Ränder hinaus.
  (b) => b.info && b.px <= 8,
  (b) => b.el.includes('input') && b.el.includes('file'),
  /*
    DIE FALSCHMELDUNGEN DER DURCHSICHT VOM 23.11.2026 (V-16, Bericht 8). Ohne
    sie standen 35 Ansichten mit Meldungen da, und keine davon war ein Fehler —
    so liest niemand mehr die Liste. Jede hat ihren Grund in der README.
  */
  // Vorlesetext: in einem `.sr-only`-Elternteil (Schalter) oder selbst auf 1 px beschnitten (`ue-zahl-name` ab Tablet).
  (b) => b.versteckt,
  // Das 45°-Häkchen der Maßmarke ragt 3 px über ihre 1 px Breite — und mit ihr jeder Elternteil.
  (b) => b.marke && b.px <= 3,
  // Wischaktionen parken rechts außerhalb der Zeile, die sie abschneidet.
  (b) => b.wisch,
  // Gewollt gekürzt (E91).
  (b) => b.art === 'abgeschnitten' && b.el.includes('zeit-kurz-name'),
  // Die feste Breite des Zustands ist schmaler als sein umbrechender Inhalt; zu sehen ist nichts.
  (b) => b.art === 'laeuft ueber' && b.el.startsWith('span.zeile-zustand'),
  // Die Maßkette der Zeiterfassung: innerhalb des Blatts, nicht sichtbar.
  (b) => b.art === 'laeuft ueber' && b.px <= 12 && /^(ol\.lot|li\.lot-punkt)|\.masskette-pause-text\b/.test(b.el),
  (b) => b.art === 'abgeschnitten' && b.el.includes('truncate'),
  (b) => b.el.includes('th.sticky'),
  (b) => b.leiste,
  // Ein Eingabefeld, dessen WERT länger ist als das Feld, scrollt in sich —
  // so verhält sich jedes Textfeld. Ragt das Feld selbst aus der Seite,
  // meldet die Messung es weiter („ragt hinaus"). Auch als „abgeschnitten“
  // (mit `text-overflow: ellipsis`) — bis 23.11.2026 griff das nur bei „läuft über“.
  (b) => (b.art === 'laeuft ueber' || b.art === 'abgeschnitten') && b.el.startsWith('input'),
];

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

      // ALLES aufklappen — sonst misst man die zugeklappte Haelfte der App.
      await seite.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
      for (const k of (await seite.locator('button[aria-expanded="false"]').all()).slice(0, 6)) {
        try { await k.click({ timeout: 1500 }); } catch { /* nicht jeder ist klickbar */ }
      }
      await seite.waitForTimeout(400);
      await seite.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
      await seite.waitForTimeout(300);

      const r = await seite.evaluate(() => {
        const VW = document.documentElement.clientWidth;
        const raus = [];
        const nenn = (el) => {
          const t = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 46);
          const c = typeof el.className === 'string' ? el.className.split(/\s+/).slice(0, 3).join('.') : '';
          return `${el.tagName.toLowerCase()}${c ? '.' + c : ''} "${t}"`;
        };
        const scrollbarerVorfahr = (el) => {
          for (let a = el.parentElement; a; a = a.parentElement) {
            if (/(auto|scroll)/.test(getComputedStyle(a).overflowX)) return true;
          }
          return false;
        };
        for (const el of document.querySelectorAll('main *')) {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;
          const bb = el.getBoundingClientRect();
          if (!bb.width || !bb.height) continue;
          // Vorlesetext und geparkte Wischaktionen (V-16): erkannt am Ort im Baum, nicht am Klassennamen allein.
          const versteckt = !!el.closest('.sr-only') || el.clientWidth === 1 || (bb.width <= 1 && cs.overflow !== 'visible');
          const wisch = !!el.closest('.wisch-aktionen') || !!el.querySelector('.wisch-aktionen');
          const marke = el.matches('.masslinie-marke') || !!el.querySelector('.masslinie-marke');
          if (bb.right > VW + 1.5 && !scrollbarerVorfahr(el)) {
            raus.push({ art: 'ragt hinaus', px: Math.round(bb.right - VW), el: nenn(el), versteckt, wisch, marke });
          }
          if (el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0 && !/(auto|scroll)/.test(cs.overflowX)) {
            const kuerzt = cs.textOverflow === 'ellipsis';
            // Die Aktionsleiste reicht in einer Karte absichtlich bis an deren
            // Kanten (negativer Rand = Polsterung des Kartenkörpers): 16 px am
            // Handy, seit E86 ab Tablet 24 px — `--blatt-rand`, nicht eine feste Zahl.
            const rand = parseFloat(getComputedStyle(el).getPropertyValue('--blatt-rand')) || 16;
            const leiste = !!el.querySelector(':scope > .aktionsleiste') && el.scrollWidth - el.clientWidth <= rand + 1;
            // Ragt ein „i" (InfoButton: aria-controls + aria-expanded) über den rechten Rand?
            const rechts = el.getBoundingClientRect().right;
            const info = [...el.querySelectorAll('button[aria-controls][aria-expanded]')]
              .some((k) => k.getBoundingClientRect().right > rechts + 1);
            raus.push({ art: kuerzt ? 'abgeschnitten' : 'laeuft ueber', px: el.scrollWidth - el.clientWidth, el: nenn(el), leiste, info, versteckt, wisch, marke });
          }
        }
        return { raus, seitenUeberlauf: document.documentElement.scrollWidth > VW + 1 };
      });

      const echt = r.raus.filter((b) => !HARMLOS.some((f) => f(b)));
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
