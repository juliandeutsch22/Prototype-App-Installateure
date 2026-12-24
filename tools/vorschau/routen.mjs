/**
 * DIE ROUTENLISTE DER VORSCHAU — aus `src/app/navigation.ts`, nicht von Hand.
 *
 * `fotos.mjs` kannte 35 fest eingetragene Routen; die Vermessung vom
 * 23.11.2026 fand 65 (Plan, Abschnitt 2.1). Wer eine Seite dazubaut, trägt
 * sie in `NAV`/`UNTER` ein — und damit steht sie hier. Was die Navigation
 * nicht kennt (Akten, Unterzustände, Seiten ohne Menüpunkt, die Zustände aus
 * `faelle.ts`), steht in `ZUSATZ` mit der Rolle der Seite, zu der es gehört.
 *
 * `navigation.ts` und `lib/module.ts` werden mit esbuild gebündelt und
 * geladen: dieselben Rollen, dieselben Module, dieselbe Regel wie im Menü.
 *
 *   node tools/vorschau/routen.mjs        → die Liste als Tabelle
 */
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const hier = path.dirname(fileURLToPath(import.meta.url));
const wurzel = path.resolve(hier, '..', '..');

/** Lädt `navigation.ts` samt `aktiveSchalter` — einmal je Lauf. */
async function navigationLaden() {
  const eingang = [
    "export { NAV, UNTER } from '@/app/navigation';",
    "export { aktiveSchalter } from '@/lib/module';",
  ].join('\n');
  const ergebnis = await build({
    stdin: { contents: eingang, resolveDir: wurzel, loader: 'ts' },
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    logLevel: 'silent',
    alias: { '@': path.join(wurzel, 'src'), '@shared': path.join(wurzel, 'shared') },
  });
  const ordner = mkdtempSync(path.join(tmpdir(), 'vorschau-routen-'));
  const datei = path.join(ordner, 'navigation.mjs');
  writeFileSync(datei, ergebnis.outputFiles[0].text);
  try {
    return await import(pathToFileURL(datei).href);
  } finally {
    rmSync(ordner, { recursive: true, force: true });
  }
}

export const ROLLEN = ['Mitarbeiter', 'Verwaltung', 'Buchhaltung', 'Projektleiter', 'Geschäftsführung', 'Administrator'];

/** Die Rolle, aus der eine Seite im Bild steht, wenn nichts anderes verlangt ist — wie die „Hauptrolle“ der Vermessung. */
export function hauptrolle(rollen) {
  return rollen.includes('Administrator') ? 'Administrator' : rollen[0];
}

/** Ein Dateiname aus Pfad und Zustand — eindeutig, ohne Sonderzeichen. */
export function routenName(r) {
  const teile = [r.pfad.replace(/^\//, '').replace(/[/?=&#]+/g, '_') || 'start'];
  for (const [k, v] of Object.entries(r.abfrage ?? {})) teile.push(`${k}-${String(v).replace(/[^a-z0-9.-]+/gi, '-')}`);
  return teile.join('__');
}

/*
  WAS DIE NAVIGATION NICHT KENNT. `basis` ist die Seite, deren Rollen gelten;
  `abfrage` sind die Parameter der Vorschau (`?module=`, `?fall=`, …), `rollen`
  steht nur, wo sie von der Basis abweichen.
*/
const ZUSATZ = [
  { pfad: '/worksheet', basis: '/worksheets', rollen: ['Mitarbeiter', 'Projektleiter', 'Geschäftsführung', 'Administrator'] },
  { pfad: '/customers/k1', basis: '/customers' },
  { pfad: '/admin-projects/p1', basis: '/admin-projects' },
  { pfad: '/quotes/q1', basis: '/quotes' },
  { pfad: '/eingaenge/e1', basis: '/eingaenge' },
  { pfad: '/liegenschaften/l1', basis: '/liegenschaften' },
  { pfad: '/lager/inventur/i1', basis: '/lager' },
  { pfad: '/invoices/kontoauszug', basis: '/invoices' },
  { pfad: '/nachrichten/k-direkt', basis: '/nachrichten' },
  // Die eigene Akte und die einer fremden Person (N-D-2: vorher zeigte jede Adresse die eigene).
  { pfad: '/user-mgmt/u1', basis: '/user-mgmt' },
  { pfad: '/user-mgmt/u3', basis: '/user-mgmt' },
  { pfad: '/assignments/woche', basis: '/assignments', abfrage: { ansicht: 'monat' }, mitAbfrageImPfad: true },
  { pfad: '/assignments/woche', basis: '/assignments', abfrage: { sicht: 'baustellen' }, mitAbfrageImPfad: true },
  { pfad: '/accounting', basis: '/accounting', abfrage: { ansicht: 'woche' }, mitAbfrageImPfad: true },
  { pfad: '/', basis: '/', abfrage: { module: 'zeiterfassung.timer' } },
  { pfad: '/_muster', rollen: ['Administrator'] },
  { pfad: '/impressum', rollen: ['Administrator'] },
  { pfad: '/datenschutz', rollen: ['Administrator'] },
  { pfad: '/plattform', rollen: ['Plattformadministrator'] },
  // Die Zustände aus `faelle.ts` (Paket 8): Bildschirme, die nur in einem bestimmten Zustand entstehen.
  { pfad: '/login', rollen: ['Administrator'], abfrage: { fall: 'abgemeldet' } },
  { pfad: '/', rollen: ['Mitarbeiter'], abfrage: { fall: 'faktor-pruefen' } },
  { pfad: '/', rollen: ['Administrator'], abfrage: { fall: 'faktor-einrichten' } },
  { pfad: '/', rollen: ['Mitarbeiter'], abfrage: { fall: 'startpasswort' } },
  { pfad: '/', rollen: ['Administrator'], abfrage: { fall: 'einblick' } },
  { pfad: '/', rollen: ['Administrator'], abfrage: { fall: 'supportband' } },
  { pfad: '/', rollen: ['Mitarbeiter'], abfrage: { fall: 'offline' } },
  { pfad: '/', rollen: ['Mitarbeiter'], abfrage: { fall: 'live-weg' } },
  { pfad: '/', rollen: ['Mitarbeiter'], abfrage: { fall: 'neue-fassung' } },
  { pfad: '/time', rollen: ['Mitarbeiter'], abfrage: { fall: 'fehlertafel' } },
  { pfad: '/settings/papierkorb', basis: '/settings', rollen: ['Administrator'], abfrage: { fall: 'papierkorb' } },
  { pfad: '/invoices', rollen: ['Projektleiter'], abfrage: { fall: 'rechnungenLesen' } },
  { pfad: '/vacations', rollen: ['Administrator'], abfrage: { fall: 'abwesenheiten' } },
  { pfad: '/sonderurlaub', rollen: ['Administrator'], abfrage: { fall: 'abwesenheiten' } },
  { pfad: '/accounting', rollen: ['Administrator'], abfrage: { firma: 'zeitMonatsabschluss' } },
  { pfad: '/invoices', rollen: ['Buchhaltung'], abfrage: { firma: 'rechnungsarten' } },
  { pfad: '/', rollen: ['Administrator'], abfrage: { bestand: 'leer' } },
  ...['offen', 'angenommen', 'abgelehnt', 'neuere_fassung', 'ungueltig', 'zu_viele', 'fehler'].map((annahme) => ({
    pfad: '/angebot/annehmen', rollen: ['Administrator'], abfrage: { annahme }, hash: 'VORSCHAU-kein-echter-Link-nur-zum-Ansehen-0',
  })),
];

/**
 * Alle Routen: `{ pfad, rollen, abfrage, hash?, quelle }`. `abfrage.module`
 * ist gesetzt, wo das Modul ab Werk aus ist — sonst stünde „Kein Zugriff“ da.
 */
export async function routenListe() {
  const { NAV, UNTER, aktiveSchalter } = await navigationLaden();
  const abWerk = aktiveSchalter({});
  const liste = [];
  const rollenVon = (basis) => NAV.find((n) => n.path === basis)?.roles ?? ['Administrator'];
  const modulVon = (basis) => NAV.find((n) => n.path === basis)?.modul;
  const mitModul = (abfrage, modul) => (modul && !abWerk.has(modul) ? { ...abfrage, module: [abfrage.module, modul].filter(Boolean).join(',') } : abfrage);

  for (const n of NAV) {
    const unter = UNTER[n.path];
    if (!unter) {
      liste.push({ pfad: n.path, rollen: n.roles, abfrage: mitModul({}, n.modul), quelle: 'navigation' });
      // Eine Zusatzrolle (z. B. Projektleitung mit „Rechnungen lesen“) steht als eigener Eintrag in ZUSATZ.
      continue;
    }
    for (const u of unter) {
      const rollen = u.roles ? n.roles.filter((r) => u.roles.includes(r)) : n.roles;
      let abfrage = mitModul({}, n.modul);
      for (const m of u.nurMitModul ?? []) if (!abWerk.has(m) && !(u.nurMitModul ?? []).some((x) => abWerk.has(x))) abfrage = mitModul(abfrage, m);
      // Die Team-Woche (`nurMitSchalter`) zeigt die Vorschau ohnehin: die Beispielfirma hat `wochenplanFuerAlle`.
      liste.push({ pfad: `${n.path}/${u.pfad}`, rollen: rollen.length ? rollen : n.roles, abfrage, quelle: 'navigation' });
    }
  }
  for (const z of ZUSATZ) {
    const basis = z.basis ?? z.pfad;
    const rollen = z.rollen ?? rollenVon(basis);
    const abfrage = mitModul({ ...(z.abfrage ?? {}) }, z.basis ? modulVon(basis) : undefined);
    liste.push({ pfad: z.pfad, rollen, abfrage, ...(z.hash ? { hash: z.hash } : {}), ...(z.mitAbfrageImPfad ? { mitAbfrageImPfad: true } : {}), quelle: 'zusatz' });
  }
  return liste;
}

/** Die Adresse der Vorschau für eine Route und eine Rolle. */
export function adresse(basis, r, rolle) {
  const p = new URLSearchParams();
  // Abfragen der Seite selbst (`?ansicht=monat`) gehören in `pfad`, die der Vorschau daneben.
  const seiten = r.mitAbfrageImPfad ? `?${new URLSearchParams(r.abfrage).toString()}` : '';
  p.set('pfad', `${r.pfad}${seiten}`);
  p.set('rolle', rolle);
  if (!r.mitAbfrageImPfad) for (const [k, v] of Object.entries(r.abfrage ?? {})) p.set(k, String(v));
  return `${basis}?${p.toString()}${r.hash ? `#${r.hash}` : ''}`;
}

if (process.argv[1] && process.argv[1].endsWith('routen.mjs')) {
  const liste = await routenListe();
  for (const r of liste) {
    const abfrage = Object.entries(r.abfrage).map(([k, v]) => `${k}=${v}`).join('&');
    console.log(`${r.pfad.padEnd(28)} ${abfrage.padEnd(48)} ${r.rollen.join(', ')}`);
  }
  console.log(`\n${liste.length} Routen (${liste.filter((r) => r.quelle === 'navigation').length} aus navigation.ts, ${liste.filter((r) => r.quelle === 'zusatz').length} zusätzlich)`);
}
