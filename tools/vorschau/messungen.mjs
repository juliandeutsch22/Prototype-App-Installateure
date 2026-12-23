/**
 * DIE MESSUNGEN DER VERMESSUNG, IM REPO (Durchsicht 23.11.2026, Paket 8
 * Schritt 3). Die Skripte der Vermessung (`lauf.mjs`, `inseite.mjs`,
 * `text.mjs`) lagen nur in einem Arbeitsverzeichnis und sind mit dem
 * Neustart der Umgebung verloren. Hier stehen die vier Messungen neu, mit den
 * Berichtigungen der Gegenprüfung (Bericht 8):
 *
 *   tastflaeche  Antippbares unter 44 px. Ein umgebendes `label` und das
 *                Klick-Ziel der Elternzeile zählen zur Tastfläche (sonst
 *                meldete die Messung `chat-suche` und `ue-person` falsch);
 *                abgeschnittene Elemente (außerhalb geparkte Wischaktionen)
 *                zählen nicht als sichtbar.
 *   flucht       Zeilenanfänge in einem Blatt gegen `--blatt-rand`.
 *   punkte       Trennpunkte „·“ und „•“ je sichtbarer Textzeile.
 *   falz         Wörter auf der Seite und über dem Falz (ohne Rollen).
 *
 * Gemessen wird nach Ruhe (`werkzeug.mjs`) — ohne gekürzte Übergänge.
 *
 *   node tools/vorschau/messungen.mjs [--seite /time] [--rolle Mitarbeiter|alle] [--breiten 390,1440]
 *        [--messung tastflaeche,flucht,punkte,falz] [--aufgeklappt] [--ziel messung.json]
 *
 * Die Messfunktionen laufen im Browser (`seite.evaluate`) und sind deshalb
 * in sich geschlossen; `tests/links/messskripte.spec.ts` ruft sie ebenso.
 */
import fs from 'node:fs';
import { argumente, aufRuheWarten, BASIS, browserStarten, seiteOeffnen } from './werkzeug.mjs';
import { adresse, hauptrolle, routenListe } from './routen.mjs';

/**
 * Antippbares unter dem Mindestmaß — im Browser. `labelZaehlt` und
 * `zeileZaehlt` schalten die beiden Berichtigungen ab (nur für die Gegenprobe);
 * `nur` misst nur, was auf diesen Wähler passt.
 */
export function tastflaechenMessen({ mindest = 44, labelZaehlt = true, zeileZaehlt = true, nur = null } = {}) {
  const WAEHLER = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="menuitem"], [role="link"]';
  const name = (el) => {
    const c = typeof el.className === 'string' ? el.className.split(/\s+/).filter(Boolean).slice(0, 3).join('.') : '';
    const t = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    return `${el.tagName.toLowerCase()}${c ? '.' + c : ''} "${t}"`;
  };
  const vereinen = (a, b) => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) });
  /* Was von einem Element zu sehen ist: geschnitten mit jedem Vorfahren, der abschneidet, und mit der Seitenbreite. */
  const sichtbarerTeil = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0 || el.closest('[inert]')) return null;
    const r = el.getBoundingClientRect();
    let x = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    x.left = Math.max(x.left, 0); x.right = Math.min(x.right, document.documentElement.clientWidth);
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) === 0) return null;
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible' || s.clipPath !== 'none') {
        const b = a.getBoundingClientRect();
        if (s.overflowX !== 'visible') { x.left = Math.max(x.left, b.left); x.right = Math.min(x.right, b.right); }
        if (s.overflowY !== 'visible') { x.top = Math.max(x.top, b.top); x.bottom = Math.min(x.bottom, b.bottom); }
      }
    }
    return x.right - x.left > 1 && x.bottom - x.top > 1 ? x : null;
  };
  /* Pseudo-Elemente, die die Fläche strecken (`.zeile-ziel::after { inset: 0 }`). */
  const pseudo = (el, wo) => {
    const s = getComputedStyle(el, wo);
    if (s.content === 'none' || s.position !== 'absolute') return null;
    const cb = getComputedStyle(el).position !== 'static' ? el : el.offsetParent;
    if (!cb) return null;
    const b = cb.getBoundingClientRect();
    const px = (v) => (v.endsWith('px') ? parseFloat(v) : null);
    const [t, l, rr, bo] = [px(s.top), px(s.left), px(s.right), px(s.bottom)];
    if (t === null || l === null || rr === null || bo === null) return null;
    return { left: b.left + l, top: b.top + t, right: b.right - rr, bottom: b.bottom - bo };
  };
  const reactKlick = (el) => {
    const k = Object.keys(el).find((x) => x.startsWith('__reactProps$'));
    return !!(k && el[k] && typeof el[k].onClick === 'function') || el.hasAttribute('onclick');
  };
  /*
    DER ECHTE TIPP (Bericht 8: „mit elementFromPoint und echtem Tipp“): auf
    der Mittellinie in beiden Richtungen nachsehen, welcher Punkt das Ziel
    trifft — das Element selbst, sein `label` oder die Zeile außerhalb eines
    anderen Bedienelements. Das erfasst, was die Geometrie allein übersieht:
    ein Vorfahr, der abschneidet, und ein Nachbar, der darüber liegt.
  */
  const getroffen = (x, y, trifft) => {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
    const e = document.elementFromPoint(x, y);
    return !!e && trifft(e);
  };
  const raus = [];
  for (const el of document.querySelectorAll(WAEHLER)) {
    if (el.closest('[aria-hidden="true"]')) continue;
    if (nur && !el.matches(nur)) continue;
    if (!sichtbarerTeil(el)) continue;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    const teil = sichtbarerTeil(el);
    if (!teil) continue;
    let lab = null;
    let zeile = null;
    let f = { ...teil };
    const durch = [];
    for (const wo of ['::before', '::after']) { const p = pseudo(el, wo); if (p) { f = vereinen(f, p); durch.push(wo); } }
    if (labelZaehlt && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) {
      lab = el.closest('label') ?? (el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null);
      const lt = lab && sichtbarerTeil(lab);
      if (lt) { f = vereinen(f, lt); durch.push('label'); } else lab = null;
    }
    if (zeileZaehlt) {
      // Das Klick-Ziel der Elternzeile (z. B. `ue-vergleich-zeile` mit `onClick`): ein Tipp daneben trifft die Zeile.
      let a = el.parentElement;
      for (let i = 0; i < 4 && a && a !== document.body && a.tagName !== 'MAIN'; i++, a = a.parentElement) {
        if (a.getAttribute('role') === 'dialog') break;
        const ar = a.getBoundingClientRect();
        if (reactKlick(a) && ar.height <= 160) { const at = sichtbarerTeil(a); if (at) { f = vereinen(f, at); durch.push('zeile'); zeile = a; } break; }
      }
    }
    const trifft = (e) => e === el || el.contains(e)
      || (!!lab && (e === lab || lab.contains(e)))
      || (!!zeile && zeile.contains(e) && !e.closest(WAEHLER));
    const mx = (teil.left + teil.right) / 2;
    const my = (teil.top + teil.bottom) / 2;
    let wh = 0;
    let wb = 0;
    for (let y = Math.floor(f.top) - 2; y <= f.bottom + 2; y++) if (getroffen(mx, y + 0.5, trifft)) wh++;
    for (let x = Math.floor(f.left) - 2; x <= f.right + 2; x++) if (getroffen(x + 0.5, my, trifft)) wb++;
    // Nirgends zu treffen: verdeckt oder außerhalb des Bildes geparkt (Sprunglink vor dem Fokus) — nicht sichtbar.
    if (wh === 0 || wb === 0) continue;
    const b = teil.right - teil.left;
    const h = teil.bottom - teil.top;
    if (wb + 0.5 >= mindest && wh + 0.5 >= mindest) continue;
    const cls = typeof el.className === 'string' ? el.className : '';
    let ausnahme = null;
    if (cls.includes('min-h-[2.25rem]')) ausnahme = 'Knopf „klein“ (36 px, knopf.ts — Nebenknöpfe in einer Zeile)';
    else if (/\bmo-(hg|kopf)\b/.test(cls) && innerWidth >= 760) ausnahme = 'Monatsraster am Tablet (dichtes Raster, E88)';
    else if (el.tagName === 'A' && getComputedStyle(el).display === 'inline' && [...(el.parentElement?.childNodes ?? [])].some((n) => n !== el && n.nodeType === 3 && n.textContent.trim())) ausnahme = 'Verweis im Fließtext';
    raus.push({ el: name(el), b: Math.round(b), h: Math.round(h), wb: Math.round(wb), wh: Math.round(wh), durch, ausnahme });
  }
  scrollTo(0, 0);
  return raus;
}

/** Zeilenanfänge in den Blättern gegen die Flucht (`--blatt-rand`) — im Browser. */
export function fluchtMessen() {
  const BLATT = ".inhalt .karte:not(.karte .karte):not(:is(.fenster, .fenster-breit, .blatt, [role='dialog'], .akten-kontext, .beleg-kontext) .karte), .inhalt :is(.ue-liste, .ue-liste-woche, .ue-vergleich, .lot-einrichtung)";
  const raus = [];
  for (const blatt of document.querySelectorAll(BLATT)) {
    const br = blatt.getBoundingClientRect();
    if (!br.width || !br.height) continue;
    const rand = parseFloat(getComputedStyle(blatt).getPropertyValue('--blatt-rand')) || 0;
    const soll = br.left + rand;
    const titel = (blatt.querySelector('.titel-karte')?.textContent ?? '').trim().slice(0, 40);
    const zeilen = new Map();
    const lauf = document.createTreeWalker(blatt, NodeFilter.SHOW_TEXT);
    for (let n = lauf.nextNode(); n; n = lauf.nextNode()) {
      if (!n.textContent.trim()) continue;
      const el = n.parentElement;
      if (!el || el.closest('[aria-hidden="true"], .sr-only, [role="dialog"], [role="menu"]')) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const r = document.createRange();
      r.selectNodeContents(n);
      for (const q of r.getClientRects()) {
        if (q.width < 1 || q.right < br.left || q.left > br.right) continue;
        const k = Math.round(q.top / 4);
        const alt = zeilen.get(k);
        if (!alt || q.left < alt.links) zeilen.set(k, { links: q.left, text: n.textContent.trim().slice(0, 40), el: el.className && typeof el.className === 'string' ? el.className.split(/\s+/)[0] : el.tagName.toLowerCase() });
      }
    }
    for (const z of zeilen.values()) {
      const dx = Math.round((z.links - soll) * 10) / 10;
      if (Math.abs(dx) > 1) raus.push({ blatt: titel || '(ohne Titel)', dx, art: dx < 0 ? 'links der Flucht' : 'rechts der Flucht', text: z.text, el: z.el });
    }
  }
  return raus;
}

/**
 * Trennpunkte je sichtbarer Textzeile — im Browser. Gemeldet ab `ab` Punkten
 * in einer Zeile; die Regel erlaubt einen (`style.md`, „Text und Punkte“).
 * Eine Zeile ist, was auf derselben Höhe steht (bis 6 px): DM Sans und Plex
 * Mono liegen in einer Zeile um einen Pixel versetzt.
 */
export function punkteMessen({ ab = 2 } = {}) {
  const zeilen = new Map();
  const lauf = document.createTreeWalker(document.querySelector('main') ?? document.body, NodeFilter.SHOW_TEXT);
  for (let n = lauf.nextNode(); n; n = lauf.nextNode()) {
    const t = n.textContent;
    if (!/[·•]/.test(t)) continue;
    const el = n.parentElement;
    if (!el || el.closest('[aria-hidden="true"], .sr-only')) continue;
    const block = el.closest('li, p, dd, dt, td, div, h1, h2, h3, figcaption') ?? el;
    for (let i = 0; i < t.length; i++) {
      if (t[i] !== '·' && t[i] !== '•') continue;
      const r = document.createRange();
      r.setStart(n, i); r.setEnd(n, i + 1);
      const q = r.getBoundingClientRect();
      if (!q.width || !q.height) continue;
      let z = zeilen.get(block);
      if (!z) { z = []; zeilen.set(block, z); }
      const mitte = (q.top + q.bottom) / 2;
      const da = z.find((x) => Math.abs(x.mitte - mitte) < 6);
      if (da) da.anzahl++; else z.push({ mitte, anzahl: 1 });
    }
  }
  const raus = [];
  for (const [block, z] of zeilen) for (const { anzahl } of z) {
    if (anzahl >= ab) raus.push({ punkte: anzahl, text: (block.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 200) });
  }
  return raus;
}

/** Wörter im Inhalt und über dem Falz (Seite nicht gerollt) — im Browser. */
export function falzMessen() {
  const main = document.querySelector('main') ?? document.body;
  const falz = innerHeight;
  let gesamt = 0;
  let oben = 0;
  const lauf = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
  for (let n = lauf.nextNode(); n; n = lauf.nextNode()) {
    const woerter = n.textContent.match(/[\p{L}\p{N}][\p{L}\p{N}.,:/–-]*/gu);
    if (!woerter) continue;
    const el = n.parentElement;
    if (!el || el.closest('[aria-hidden="true"], .sr-only, nav')) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const r = document.createRange();
    r.selectNodeContents(n);
    const q = r.getBoundingClientRect();
    if (!q.width || !q.height) continue;
    gesamt += woerter.length;
    if (q.top + scrollY < falz) oben += woerter.length;
  }
  return { gesamt, ueberDemFalz: oben, seitenhoehe: document.documentElement.scrollHeight };
}

const MESSUNGEN = { tastflaeche: tastflaechenMessen, flucht: fluchtMessen, punkte: punkteMessen, falz: falzMessen };

async function laufen(o) {
  const messungen = String(o.messung ?? 'tastflaeche,flucht,punkte,falz').split(',');
  for (const m of messungen) if (!MESSUNGEN[m]) throw new Error(`Unbekannte Messung „${m}“ — bekannt: ${Object.keys(MESSUNGEN).join(', ')}`);
  const breiten = String(o.breiten ?? '390,1440').split(',').map(Number);
  const routen = (await routenListe()).filter((r) => !o.seite || r.pfad.startsWith(String(o.seite)));
  const browser = await browserStarten();
  const ergebnis = [];
  try {
    for (const r of routen) {
      const rollen = o.rolle === 'alle' ? r.rollen : [o.rolle && r.rollen.includes(o.rolle) ? o.rolle : hauptrolle(r.rollen)];
      for (const rolle of rollen) for (const breite of breiten) {
        const s = await seiteOeffnen(browser, adresse(BASIS, r, rolle), { breite });
        try {
          if (o.aufgeklappt) {
            await s.seite.evaluate(() => document.querySelectorAll('main details').forEach((d) => (d.open = true)));
            for (const k of (await s.seite.locator('main button[aria-expanded="false"]:not([aria-haspopup])').all()).slice(0, 14)) {
              try { await k.click({ timeout: 1500 }); } catch { /* nicht jeder ist klickbar */ }
            }
            await aufRuheWarten(s.seite);
          }
          const zeile = { pfad: r.pfad, abfrage: r.abfrage, rolle, breite, fehler: s.fehler };
          for (const m of messungen) zeile[m] = await s.seite.evaluate(MESSUNGEN[m]);
          ergebnis.push(zeile);
          process.stdout.write('.');
        } finally {
          await s.schliessen();
        }
      }
    }
  } finally {
    await browser.close();
  }
  if (o.ziel) fs.writeFileSync(String(o.ziel), JSON.stringify(ergebnis, null, 1));
  console.log('');
  for (const z of ergebnis) {
    const kopf = `${z.pfad} ${Object.entries(z.abfrage).map(([k, v]) => `${k}=${v}`).join(' ')} · ${z.rolle} · ${z.breite}`;
    const zeilen = [];
    for (const t of z.tastflaeche ?? []) zeilen.push(`  [tastfläche] ${t.wb} × ${t.wh}${t.durch.length ? ` (mit ${t.durch.join(', ')})` : ''} ${t.el}${t.ausnahme ? ` — Ausnahme: ${t.ausnahme}` : ''}`);
    for (const f of z.flucht ?? []) zeilen.push(`  [flucht] ${f.dx > 0 ? '+' : ''}${f.dx} px ${f.art} — ${f.blatt}: „${f.text}“ (${f.el})`);
    for (const p of z.punkte ?? []) zeilen.push(`  [punkte] ${p.punkte} in einer Zeile — „${p.text}“`);
    if (z.falz) zeilen.push(`  [falz] ${z.falz.ueberDemFalz} von ${z.falz.gesamt} Wörtern über dem Falz, Seite ${z.falz.seitenhoehe} px`);
    for (const e of z.fehler) zeilen.push(`  JS-FEHLER: ${e}`);
    if (zeilen.length) console.log(`\n### ${kopf}\n${zeilen.join('\n')}`);
  }
  const tast = ergebnis.flatMap((z) => (z.tastflaeche ?? []).filter((t) => !t.ausnahme));
  console.log(`\n${ergebnis.length} Ansichten gemessen · Tastfläche: ${tast.length} unter dem Mindestmaß (ohne benannte Ausnahmen)${o.ziel ? ` · Rohdaten: ${o.ziel}` : ''}`);
}

if (process.argv[1] && process.argv[1].endsWith('messungen.mjs')) await laufen(argumente(process.argv.slice(2)));
