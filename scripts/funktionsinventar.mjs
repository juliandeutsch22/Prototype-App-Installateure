#!/usr/bin/env node
/*
  FUNKTIONSINVENTAR (V10, 13.11.2026).

  Der Umbau auf die Designlinie V10 ändert die Gestalt jeder Seite, nicht
  ihren Funktionsumfang. Damit das nicht nur behauptet ist, liest dieses
  Skript aus dem Quelltext jede Bedienstelle:

    - Knöpfe (`Button`, `IconButton`, `button`) mit ihrem Text oder Namen,
    - Verweise (`KnopfLink`, `Link`, `NavLink`, `a`) mit Text und Ziel,
    - Menü- und Reitereinträge (Objekte mit `label` in einer Liste),
    - Beschriftungen von Feldern (`label`-Eigenschaft),
    - zugängliche Namen und Hinweise (`aria-label`, `title`),
    - Routen und Weiterleitungen (`Route path`, `Navigate to`).

  `node scripts/funktionsinventar.mjs [ziel]` schreibt den Stand als neue
  Vorher-Datei (ohne Angabe nach `docs/ui-umbau/funktionsinventar-vorher.json`).
  Die Prüfung `tests/unit/funktionsinventar.test.ts` hält fest, dass jeder
  Eintrag des Stands vor dem Umbau noch vorhanden ist — oder mit Begründung in
  `docs/ui-umbau/v10-entfernt.json` steht. Gelesen wird nur Statisches;
  dynamische Texte stehen als `{…}`, damit der Eintrag nicht an Daten hängt.

  DIE ROHE LISTE (Durchsicht 23.11.2026, Regel 3, Bericht 13 Auflage 9).
  Bis dahin entdoppelte `inventar()` selbst je Datei: zwei gleiche Knöpfe in
  einer Datei waren ein Eintrag, und fiel einer weg, blieb die Prüfung grün.
  Jetzt steht jede Bedienstelle für sich da; `fehlendJeDatei()` zählt je
  Datei, wie oft ein Schlüssel vorkommt, und meldet jede gesunkene Zahl.
  `entdoppelt()` gibt die frühere Form, wo sie noch gebraucht wird.
*/
import ts from 'typescript';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const WURZEL = process.cwd();
// Die Vorher-Datei der V10 (13.11.2026) bleibt, wie sie ist — überschrieben wird sie nur, wer sie ausdrücklich nennt.
const ZIEL = process.argv[2] ?? 'docs/ui-umbau/funktionsinventar-vorher.json';

function dateien(ordner) {
  return readdirSync(ordner).flatMap((n) => {
    const p = join(ordner, n);
    if (statSync(p).isDirectory()) return dateien(p);
    return p.endsWith('.tsx') ? [p] : [];
  });
}

/** Der statische Text eines Ausdrucks; Dynamisches als `{…}`. */
function text(knoten) {
  if (!knoten) return '';
  if (ts.isStringLiteral(knoten) || ts.isNoSubstitutionTemplateLiteral(knoten)) return knoten.text;
  if (ts.isTemplateExpression(knoten)) {
    return knoten.head.text + knoten.templateSpans.map((s) => `{…}${s.literal.text}`).join('');
  }
  if (ts.isJsxExpression(knoten)) return knoten.expression ? text(knoten.expression) : '';
  if (ts.isParenthesizedExpression(knoten)) return text(knoten.expression);
  if (ts.isConditionalExpression(knoten)) return `${text(knoten.whenTrue)}|${text(knoten.whenFalse)}`;
  return '{…}';
}

function kinderText(element) {
  if (!ts.isJsxElement(element)) return '';
  const teile = [];
  for (const k of element.children) {
    if (ts.isJsxText(k)) { const t = k.text.replace(/\s+/g, ' ').trim(); if (t) teile.push(t); }
    else if (ts.isJsxExpression(k) && k.expression) {
      const t = text(k.expression);
      if (t && t !== '{…}') teile.push(t); else if (t) teile.push('{…}');
    } else if (ts.isJsxElement(k) || ts.isJsxSelfClosingElement(k)) {
      const t = kinderText(k);
      if (t) teile.push(t);
    }
  }
  return teile.join(' ').replace(/\s+/g, ' ').replace(/(\{…\} ?)+/g, '{…} ').trim();
}

function attribute(oeffnend) {
  const a = {};
  for (const p of oeffnend.attributes.properties) {
    if (!ts.isJsxAttribute(p) || !p.name) continue;
    const name = p.name.getText();
    a[name] = p.initializer ? text(p.initializer) : 'true';
  }
  return a;
}

const KNOEPFE = new Set(['Button', 'IconButton', 'button']);
const VERWEISE = new Set(['KnopfLink', 'Link', 'NavLink', 'a']);

function inventar() {
  const eintraege = [];
  for (const pfad of dateien(join(WURZEL, 'src'))) {
    const datei = relative(WURZEL, pfad);
    const quelle = readFileSync(pfad, 'utf8');
    const sf = ts.createSourceFile(pfad, quelle, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const neu = (art, inhalt, zusatz = '') => {
      const t = String(inhalt ?? '').trim();
      if (!t || t === '{…}') return;
      eintraege.push({ datei, art, text: t, ...(zusatz ? { ziel: zusatz } : {}) });
    };
    const besuche = (k) => {
      if (ts.isJsxElement(k) || ts.isJsxSelfClosingElement(k)) {
        const oeffnend = ts.isJsxElement(k) ? k.openingElement : k;
        const tag = oeffnend.tagName.getText();
        const a = attribute(oeffnend);
        const inhalt = kinderText(k);
        if (KNOEPFE.has(tag)) neu('knopf', a['aria-label'] || inhalt || a.title);
        if (VERWEISE.has(tag)) neu('verweis', a['aria-label'] || inhalt || a.title, a.to || a.href || '');
        if (tag === 'Route' && a.path) neu('route', a.path);
        if (tag === 'Navigate' && a.to) neu('weiterleitung', a.to);
        if (a.label && !KNOEPFE.has(tag) && !VERWEISE.has(tag)) neu('beschriftung', a.label, tag);
        if (a['aria-label'] && !KNOEPFE.has(tag) && !VERWEISE.has(tag)) neu('name', a['aria-label'], tag);
        // Das Suchfeld trägt seinen Namen für die Vorlesehilfe als `name` und setzt ihn am `input` (Paket 9): dieselbe Bedienstelle wie vorher von Hand.
        if (tag === 'Suchfeld' && a.name) neu('name', a.name, 'input');
        if (a.title && !KNOEPFE.has(tag) && !VERWEISE.has(tag) && tag !== 'Card' && tag !== 'PageHeader') neu('hinweis', a.title, tag);
        if (tag === 'PageHeader' && a.title) neu('seite', a.title);
        if (tag === 'Card' && a.title) neu('blatt', a.title);
      }
      // Menü-, Reiter- und Auswahleinträge: Objekte mit `label` in einer Liste.
      if (ts.isObjectLiteralExpression(k) && ts.isArrayLiteralExpression(k.parent)) {
        const label = k.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText() === 'label');
        if (label && ts.isPropertyAssignment(label)) neu('eintrag', text(label.initializer));
      }
      ts.forEachChild(k, besuche);
    };
    besuche(sf);
  }
  return eintraege.sort((x, y) => schluessel(x).localeCompare(schluessel(y)));
}

const schluessel = (e) => `${e.datei}\u0000${e.art}\u0000${e.text}\u0000${e.ziel ?? ''}`;
/** Ohne Datei — so vergleicht die Prüfung der V10, die einen Wechsel des Bausteins zulässt. */
const kern = (e) => `${e.art}\u0000${e.text}\u0000${e.ziel ?? ''}`;

/** Die frühere Form: je Datei jeder Schlüssel einmal. */
function entdoppelt(liste) {
  const einzeln = new Map();
  for (const e of liste) einzeln.set(schluessel(e), e);
  return [...einzeln.values()].sort((x, y) => schluessel(x).localeCompare(schluessel(y)));
}

/**
 * Was je Datei seltener geworden ist als in `vorher` — abzüglich der
 * begründeten Einträge in `entfernt` (je Eintrag eine Bedienstelle derselben
 * Datei). Rückgabe: `{ datei, art, text, ziel?, vorher, jetzt, begruendet }`.
 */
function fehlendJeDatei(vorher, jetzt, entfernt = []) {
  const zaehlen = (liste) => {
    const m = new Map();
    for (const e of liste) m.set(schluessel(e), (m.get(schluessel(e)) ?? 0) + 1);
    return m;
  };
  const a = zaehlen(vorher);
  const b = zaehlen(jetzt);
  const g = zaehlen(entfernt);
  const beispiel = new Map(vorher.map((e) => [schluessel(e), e]));
  const raus = [];
  for (const [k, n] of a) {
    const da = b.get(k) ?? 0;
    const begruendet = g.get(k) ?? 0;
    if (da + begruendet < n) {
      const e = beispiel.get(k);
      raus.push({ datei: e.datei, art: e.art, text: e.text, ...(e.ziel ? { ziel: e.ziel } : {}), vorher: n, jetzt: da, begruendet });
    }
  }
  return raus;
}

/**
 * DIE ZAHL IST KEIN TITEL (V11, 24.12.2026). Seit der Maßlinie nennt eine Karte
 * ihre Anzahl als `anzahl`, nicht mehr im Titel: aus „Mahnlauf ({…})“ wurde
 * „Mahnlauf“ mit der Zahl daneben. Dieselbe Karte — verglichen wird deshalb der
 * Titel ohne die angehängte Zahl. Wie `inventar()` zählt ein rein dynamischer
 * Titel nicht. Dass die Zahl selbst nicht verloren geht, hält
 * `tests/unit/cardAnzahl.test.ts`.
 */
function ohneZahlImTitel(liste) {
  return liste.flatMap((e) => {
    if (e.art !== 'blatt') return [e];
    const teile = e.text.split('|').map((t) => t.replace(/(\S)(?: \(\{…\}\)|\{…\})$/, '$1'));
    const text = [...new Set(teile)].join('|');
    return text === '{…}' ? [] : [{ ...e, text }];
  });
}

export { inventar, entdoppelt, fehlendJeDatei, kern, ohneZahlImTitel };

if (process.argv[1] && process.argv[1].endsWith('funktionsinventar.mjs')) {
  const liste = inventar();
  writeFileSync(join(WURZEL, ZIEL), `${JSON.stringify(liste, null, 1)}\n`);
  console.log(`${liste.length} Bedienstellen → ${ZIEL}`);
}
