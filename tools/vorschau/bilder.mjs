/**
 * DAS BILDWERKZEUG (Durchsicht 23.11.2026, Plan Regel 5, Paket 8 Schritt 2).
 *
 * Vor jedem Seitenumbau die Vorher-Bilder einer Seite, danach Vorher und
 * Nachher nebeneinander — und zwei Fassungen einer Stelle nebeneinander für
 * die Vorlagen an den Auftraggeber (Abschnitt 10.6). Aufrufe: README dieses
 * Ordners, Abschnitt „Bildwerkzeug“.
 *
 *   node tools/vorschau/bilder.mjs aufnehmen <ordner> [--seite /invoices] [--rolle Buchhaltung|alle]
 *        [--breiten 375,390,834,1440] [--satz hell,dunkel] [--zustaende grund,offen,hilfe,mehr,haupt,zeile,zeilenmenue]
 *        [--ausschnitt '.plankopf'] [--css vorschlag.css]
 *   node tools/vorschau/bilder.mjs vergleichen <vorher> <nachher> <ziel> [--links Vorher] [--rechts Nachher]
 *   node tools/vorschau/bilder.mjs nebeneinander <ziel.png> <bild-a.png> <bild-b.png> [--links "Fassung A"] [--rechts "Fassung B"]
 *   node tools/vorschau/bilder.mjs routen
 *
 * Voraussetzung für `aufnehmen`: die Vorschau läuft (`npm run vorschau`,
 * anderer Port über `VORSCHAU_URL`). Die Routen kommen aus `routen.mjs`,
 * also aus `navigation.ts`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { argumente, aufRuheWarten, BASIS, browserStarten, seiteOeffnen } from './werkzeug.mjs';
import { adresse, hauptrolle, routenListe, routenName } from './routen.mjs';

const ALLE_ZUSTAENDE = ['grund', 'offen', 'hilfe', 'mehr', 'haupt', 'zeile', 'zeilenmenue'];

/*
  WIE EIN ZUSTAND ENTSTEHT — je von einer frisch geladenen Seite aus, damit
  keiner vom vorigen abhängt. Die Wähler sind die der Bausteine: das „i“
  (`SeitenHilfeKnopf`), das ⋯ (`RowMenu`) im Seitenkopf, die Hauptaktion in
  `.daumen` (`PageHeader`), die erste Zeile (`ListRow`, `.zeile-ziel`).
*/
const sichtbar = async (seite, waehler) => {
  for (const l of await seite.locator(waehler).all()) if (await l.isVisible().catch(() => false)) return l;
  return null;
};

async function aufklappen(seite) {
  await seite.evaluate(() => document.querySelectorAll('main details').forEach((d) => (d.open = true)));
  for (const k of (await seite.locator('main button[aria-expanded="false"]:not([aria-haspopup])').all()).slice(0, 14)) {
    try { await k.click({ timeout: 1500 }); } catch { /* nicht jeder ist klickbar */ }
  }
  await seite.evaluate(() => document.querySelectorAll('main details').forEach((d) => (d.open = true)));
}

/** Führt einen Zustand herbei. Gibt `null` zurück, wenn es ihn auf dieser Seite nicht gibt (mit Grund). */
async function zustandHerstellen(seite, zustand) {
  if (zustand === 'grund') return { ganzeSeite: true };
  if (zustand === 'offen') { await aufklappen(seite); return { ganzeSeite: true }; }
  if (zustand === 'hilfe') {
    const k = await sichtbar(seite, 'button[aria-label="Hilfe zu dieser Seite"]');
    if (!k) return { fehlt: 'keine „Hilfe zu dieser Seite“' };
    await k.click();
    return {};
  }
  if (zustand === 'mehr') {
    const k = await sichtbar(seite, '.seitenkopf-rechts button[aria-haspopup="menu"], .plankopf button[aria-haspopup="menu"]');
    if (!k) return { fehlt: 'kein ⋯ im Seitenkopf' };
    await k.click();
    return {};
  }
  if (zustand === 'haupt') {
    const k = await sichtbar(seite, '.seitenkopf-rechts .daumen button, .seitenkopf-rechts .daumen a');
    if (!k) return { fehlt: 'keine Hauptaktion im Seitenkopf' };
    await k.click();
    return {};
  }
  if (zustand === 'zeile' || zustand === 'zeilenmenue') {
    // Das ⋯ der Zeile selbst, wo es eines gibt (Listen der Leitung); sonst das ⋯ im Fenster der Zeile.
    const amZeile = zustand === 'zeilenmenue' ? await sichtbar(seite, 'main .zeile button[aria-haspopup="menu"]') : null;
    if (amZeile) { await amZeile.click(); return {}; }
    const z = await sichtbar(seite, 'main .zeile .zeile-ziel');
    if (!z) return { fehlt: 'keine Zeile' };
    await z.click();
    if (zustand === 'zeile') return {};
    await aufRuheWarten(seite);
    const k = await sichtbar(seite, '[role="dialog"] button[aria-haspopup="menu"]');
    if (!k) return { fehlt: 'kein ⋯ an der ersten Zeile oder in ihrem Fenster' };
    await k.click();
    return {};
  }
  throw new Error(`Unbekannter Zustand „${zustand}“ — bekannt: ${ALLE_ZUSTAENDE.join(', ')}`);
}

async function aufnehmen(o) {
  const [ziel] = o.frei;
  if (!ziel) throw new Error('aufnehmen <ordner> — wohin die Bilder kommen');
  const breiten = String(o.breiten ?? '375,390,834,1440').split(',').map(Number);
  const saetze = String(o.satz ?? 'hell,dunkel').split(',');
  const zustaende = String(o.zustaende ?? ALLE_ZUSTAENDE.join(',')).split(',');
  const css = o.css ? fs.readFileSync(o.css, 'utf8') : null;
  const routen = (await routenListe()).filter((r) => !o.seite || r.pfad.startsWith(String(o.seite)))
    .filter((r) => !o.abfrage || JSON.stringify(r.abfrage).includes(String(o.abfrage)));
  if (routen.length === 0) throw new Error(`Keine Route passt zu --seite ${o.seite}`);
  fs.mkdirSync(ziel, { recursive: true });

  const browser = await browserStarten();
  const aufnahmen = [];
  try {
    for (const r of routen) {
      const rollen = o.rolle === 'alle' ? r.rollen : [o.rolle && r.rollen.includes(o.rolle) ? o.rolle : hauptrolle(r.rollen)];
      for (const rolle of rollen) for (const breite of breiten) for (const satz of saetze) for (const zustand of zustaende) {
        const datei = `${routenName(r)}__${rolle}__${breite}__${satz}__${zustand}.png`;
        const eintrag = { datei, pfad: r.pfad, abfrage: r.abfrage, rolle, breite, satz, zustand };
        const s = await seiteOeffnen(browser, adresse(BASIS, r, rolle), { breite, satz });
        try {
          if (css) { await s.seite.addStyleTag({ content: css }); await aufRuheWarten(s.seite); }
          const z = await zustandHerstellen(s.seite, zustand);
          if (z.fehlt) { aufnahmen.push({ ...eintrag, datei: null, fehlt: z.fehlt }); continue; }
          await aufRuheWarten(s.seite);
          eintrag.seitenbreite = await s.seite.evaluate(() => document.documentElement.scrollWidth);
          const pfad = path.join(ziel, datei);
          if (o.ausschnitt) {
            const el = await sichtbar(s.seite, String(o.ausschnitt));
            if (!el) { aufnahmen.push({ ...eintrag, datei: null, fehlt: `kein ${o.ausschnitt}` }); continue; }
            await el.screenshot({ path: pfad });
          } else {
            await s.seite.screenshot({ path: pfad, fullPage: !!z.ganzeSeite });
          }
          aufnahmen.push({ ...eintrag, fehler: s.fehler });
          process.stdout.write('.');
        } catch (e) {
          aufnahmen.push({ ...eintrag, datei: null, fehler: [...s.fehler, String(e).slice(0, 200)] });
          process.stdout.write('x');
        } finally {
          await s.schliessen();
        }
      }
    }
  } finally {
    await browser.close();
  }
  const kopf = { aufgenommen: new Date().toISOString(), vorschau: BASIS, css: o.css ?? null, ausschnitt: o.ausschnitt ?? null };
  fs.writeFileSync(path.join(ziel, 'index.json'), JSON.stringify({ ...kopf, aufnahmen }, null, 1));
  fs.writeFileSync(path.join(ziel, 'index.html'), galerie(`Aufnahmen ${path.basename(ziel)}`, aufnahmen));
  const mitFehler = aufnahmen.filter((a) => a.fehler?.length);
  console.log(`\n${aufnahmen.filter((a) => a.datei).length} Bilder → ${ziel} (index.html) · ${aufnahmen.filter((a) => a.fehlt).length} Zustände gibt es auf der Seite nicht · ${mitFehler.length} mit Fehlern`);
  for (const a of mitFehler.slice(0, 20)) console.log(`  ${a.pfad} ${a.rolle} ${a.breite} ${a.satz} ${a.zustand}: ${a.fehler.join(' | ')}`);
}

const html = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function galerie(titel, aufnahmen) {
  const zeilen = aufnahmen.map((a) => `<figure><figcaption>${html(`${a.pfad} ${Object.entries(a.abfrage ?? {}).map(([k, v]) => `${k}=${v}`).join(' ')} · ${a.rolle} · ${a.breite} · ${a.satz} · ${a.zustand}`)}${a.fehlt ? ` — <em>${html(a.fehlt)}</em>` : ''}${a.fehler?.length ? ` — <strong>Fehler: ${html(a.fehler.join(' | '))}</strong>` : ''}</figcaption>${a.datei ? `<a href="${html(a.datei)}"><img loading="lazy" src="${html(a.datei)}"></a>` : ''}</figure>`);
  return `<!doctype html><meta charset="utf-8"><title>${html(titel)}</title><style>body{font:14px system-ui;margin:16px}figure{margin:0 0 24px}img{max-width:100%;border:1px solid #ccc}</style><h1>${html(titel)}</h1>${zeilen.join('\n')}`;
}

/*
  NEBENEINANDER IM BROWSER GESETZT: zwei Bilder mit Beschriftung in einer
  Seite, die der Browser selbst fotografiert — keine Bildbibliothek nötig,
  und Bilder verschiedener Höhe stehen oben bündig.
*/
async function zusammensetzen(browser, ziel, links, rechts, titelLinks, titelRechts, kopf = '') {
  const daten = (p) => `data:image/png;base64,${fs.readFileSync(p).toString('base64')}`;
  const seite = await browser.newPage({ viewport: { width: 400, height: 300 } });
  await seite.setContent(`<!doctype html><meta charset="utf-8"><style>
    body{margin:0;background:#fff;font:600 20px system-ui;color:#111;width:max-content}
    .paar{display:flex;gap:32px;padding:24px;align-items:flex-start;width:max-content}
    figure{margin:0} figcaption{margin:0 0 12px} img{display:block;border:1px solid #bbb}
    .kopf{font:400 14px system-ui;color:#555;padding:24px 24px 0}
  </style>${kopf ? `<div class="kopf">${html(kopf)}</div>` : ''}<div class="paar"><figure><figcaption>${html(titelLinks)}</figcaption><img src="${daten(links)}"></figure><figure><figcaption>${html(titelRechts)}</figcaption><img src="${daten(rechts)}"></figure></div>`);
  await seite.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  await seite.locator('body').screenshot({ path: ziel });
  await seite.close();
}

async function vergleichen(o) {
  const [vorher, nachher, ziel] = o.frei;
  if (!vorher || !nachher || !ziel) throw new Error('vergleichen <vorher> <nachher> <ziel>');
  const pngs = (d) => new Set(fs.readdirSync(d).filter((f) => f.endsWith('.png')));
  const a = pngs(vorher);
  const b = pngs(nachher);
  fs.mkdirSync(ziel, { recursive: true });
  const geaendert = [];
  const gleich = [];
  const browser = await browserStarten();
  try {
    for (const f of [...a].filter((x) => b.has(x)).sort()) {
      if (Buffer.compare(fs.readFileSync(path.join(vorher, f)), fs.readFileSync(path.join(nachher, f))) === 0) { gleich.push(f); continue; }
      await zusammensetzen(browser, path.join(ziel, f), path.join(vorher, f), path.join(nachher, f), o.links ?? 'Vorher', o.rechts ?? 'Nachher', f);
      geaendert.push(f);
      process.stdout.write('.');
    }
  } finally {
    await browser.close();
  }
  const nurVorher = [...a].filter((x) => !b.has(x)).sort();
  const nurNachher = [...b].filter((x) => !a.has(x)).sort();
  const liste = (t, xs, bild) => `<h2>${html(t)} (${xs.length})</h2>${xs.map((f) => (bild ? `<figure><figcaption>${html(f)}</figcaption><a href="${html(f)}"><img loading="lazy" src="${html(f)}"></a></figure>` : `<div>${html(f)}</div>`)).join('\n')}`;
  fs.writeFileSync(path.join(ziel, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Vorher und Nachher</title><style>body{font:14px system-ui;margin:16px}img{max-width:100%;border:1px solid #ccc}figure{margin:0 0 24px}</style><h1>Vorher und Nachher</h1><p>${html(vorher)} → ${html(nachher)}</p>${liste('Geändert', geaendert, true)}${liste('Nur vorher — fehlt danach', nurVorher)}${liste('Nur nachher — neu', nurNachher)}${liste('Pixelgleich', gleich)}`);
  console.log(`\n${geaendert.length} geändert, ${gleich.length} pixelgleich, ${nurVorher.length} nur vorher, ${nurNachher.length} nur nachher → ${ziel}/index.html`);
  // Ein Bild, das danach fehlt, ist ein Zustand, den es nicht mehr gibt — das soll auffallen.
  if (nurVorher.length) process.exitCode = 1;
}

async function nebeneinander(o) {
  const [ziel, links, rechts] = o.frei;
  if (!ziel || !links || !rechts) throw new Error('nebeneinander <ziel.png> <bild-a.png> <bild-b.png>');
  const browser = await browserStarten();
  try {
    await zusammensetzen(browser, ziel, links, rechts, o.links ?? 'Fassung A', o.rechts ?? 'Fassung B');
  } finally {
    await browser.close();
  }
  console.log(`→ ${ziel}`);
}

const [befehl, ...rest] = process.argv.slice(2);
const o = argumente(rest);
if (befehl === 'aufnehmen') await aufnehmen(o);
else if (befehl === 'vergleichen') await vergleichen(o);
else if (befehl === 'nebeneinander') await nebeneinander(o);
else if (befehl === 'routen') {
  for (const r of await routenListe()) console.log(`${routenName(r).padEnd(44)} ${r.rollen.join(', ')}`);
} else {
  console.log('Befehle: aufnehmen, vergleichen, nebeneinander, routen — siehe tools/vorschau/README.md, Abschnitt „Bildwerkzeug“.');
  process.exitCode = 2;
}
