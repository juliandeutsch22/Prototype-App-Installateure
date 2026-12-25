/**
 * DIE ÜBERLAUFMESSUNG, EINMAL (Paket 28): Routen, Breiten, die Liste dessen,
 * was kein Fehler ist, und die Messung selbst. Zwei Aufrufer: das Skript
 * `messen.mjs` (Durchgang mit Bericht) und `tests/links/ueberlauf.spec.ts`
 * (die CI). Standen sie getrennt, hätte die eine Liste die andere bald überholt.
 */

/** Jede Route einmal — und die Startseite zusaetzlich aus drei Rollen. */
export const ROUTEN = [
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
export const BREITEN = [['iphone', 375], ['mobil', 390], ['tablet', 834], ['desktop', 1440]];

/** Was die Messung meldet, ohne dass es ein Fehler waere. */
export const HARMLOS = [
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
  (b) => b.nurZeichen,
  // Eine Zeile, gewollt gekürzt: der Ort unter dem Kunden und die Balken der Tagesleiste. Der ganze Text steht einen Tipp weiter.
  (b) => b.art === 'abgeschnitten' && /^span\.(einsatz-klappzeile-ort|baustelle-kurz|tagesleiste-(wo|wann))\b/.test(b.el),
  // Die Uhrzeit steht mittig auf ihrer Linie; nach 17:40 ragt sie mit der halben Breite in den leeren Rand des Blatts.
  (b) => b.art === 'laeuft ueber' && b.px <= 12 && b.el.startsWith('div.tagesleiste-feld'),
  (b) => b.art === 'abgeschnitten' && b.el.includes('truncate'),
  (b) => b.el.includes('th.sticky'),
  (b) => b.leiste,
  // Ein Eingabefeld, dessen WERT länger ist als das Feld, scrollt in sich —
  // so verhält sich jedes Textfeld. Ragt das Feld selbst aus der Seite,
  // meldet die Messung es weiter („ragt hinaus"). Auch als „abgeschnitten“
  // (mit `text-overflow: ellipsis`) — bis 23.11.2026 griff das nur bei „läuft über“.
  (b) => (b.art === 'laeuft ueber' || b.art === 'abgeschnitten') && b.el.startsWith('input'),
];

/** Alles aufklappen: sonst misst man die zugeklappte Hälfte der App. */
export async function aufklappen(seite) {
  await seite.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
  for (const k of (await seite.locator('button[aria-expanded="false"]').all()).slice(0, 6)) {
    try { await k.click({ timeout: 1500 }); } catch { /* nicht jeder ist klickbar */ }
  }
  await seite.waitForTimeout(400);
  await seite.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
  await seite.waitForTimeout(300);
}

/** Läuft im Browser (`seite.evaluate`) und ist deshalb in sich geschlossen. */
export function ueberlaufMessen() {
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
    // Am Handy nur das Zeichen, der Text bleibt für den Vorleser: das runde Plus und der Stand neben „seit … Tagen“.
    const nurZeichen = el.matches('.daumen[data-symbol] > .lot-knopf, .rechnung-status-kurz > .stand') && cs.overflow === 'hidden';
    if (bb.right > VW + 1.5 && !scrollbarerVorfahr(el)) {
      raus.push({ art: 'ragt hinaus', px: Math.round(bb.right - VW), el: nenn(el), versteckt, wisch, marke, nurZeichen });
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
      raus.push({ art: kuerzt ? 'abgeschnitten' : 'laeuft ueber', px: el.scrollWidth - el.clientWidth, el: nenn(el), leiste, info, versteckt, wisch, marke, nurZeichen });
    }
  }
  return { raus, seitenUeberlauf: document.documentElement.scrollWidth > VW + 1 };
}

/** Was nach Abzug der gewollten Kürzungen übrig bleibt. */
export const echteBefunde = (raus) => raus.filter((b) => !HARMLOS.some((f) => f(b)));
