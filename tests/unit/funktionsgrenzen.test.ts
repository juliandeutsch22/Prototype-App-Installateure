import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * WÄCHTER ZEILENGRENZE FÜR DATENBANKFUNKTIONEN (L-2, M-16 — Durchsicht
 * 23.11.2026).
 *
 * PostgREST gibt je Antwort höchstens `db-max-rows` Zeilen zurück — auch für
 * eine Funktion, ohne Fehler und ohne Hinweis (`kern.ts`, `SEITE`). Der Wert
 * des gehosteten Projekts steht in `DEPLOYMENT.md` (abzulesen); der Code darf
 * sich auf keinen bestimmten verlassen. So verlor die Nachkalkulation still
 * Materialkosten, sobald 25 Baustellen mehr als 1.000 Ausgabezeilen hatten
 * (L-1, M-2), und die Rechnungsvorschau Ausgaben einer großen Baustelle
 * (N-L-1). `abfragegrenzen.test.ts` prüft nur Tabellenabfragen.
 *
 * Hier gilt: jeder Aufruf einer Funktion, die laut ihrer letzten Definition
 * eine Zeilenmenge liefert (`returns setof …` / `returns table (…)`), blättert
 * (`.range(` am Aufruf oder `rpcAlle`) — oder hat einen Eintrag in
 * `AUSNAHMEN` mit Grund. Begrenzt die Funktion selbst (`limit` im Rumpf), nennt
 * der Eintrag die Stelle in `begrenzt`; die Prüfung sucht sie in der letzten
 * Definition.
 *
 * DIE HÜLLEN MIT VERÄNDERLICHEM NAMEN (`HUELLEN`): sieben Stellen (dazu `rpcAlle`) rufen
 * `.rpc(name, …)` mit einem Namen aus einer Variablen. Ihre Funktionen werden
 * über die Aufrufe der Hülle gefunden; eine neue solche Stelle ist rot, bis sie
 * hier steht.
 *
 * GRENZE DES WÄCHTERS: er liest Quelltext. Ein Aufruf, der erst in einer
 * späteren Zeile blättert (`const q = c.rpc(…); … q.range(…)`), zählt als
 * ungeblättert und braucht einen Eintrag. Eine Funktion, deren Rückgabe ein
 * Textersatz änderte, hätte hier den alten Typ — ein Textersatz ändert ihn nie
 * (`create or replace` erlaubt es nicht).
 */

const WURZEL = join(__dirname, '../..');
const SRC = join(WURZEL, 'src');
const MIGRATIONEN = join(WURZEL, 'supabase/migrations');

interface Ausnahme { grund: string; begrenzt?: string }

/** Funktionen mit Zeilenmenge, die ungeblättert gerufen werden dürfen — je mit Grund. */
const AUSNAHMEN: Record<string, Ausnahme> = {
  // Je Person, je Zeitraum oder fest klein — wächst nicht mit dem Bestand des Betriebs.
  kollegen: { grund: 'Belegschaft — wächst mit Einstellungen, nicht mit der Zeit; gerufen nur, wenn `users` höchstens eine Zeile liefert' },
  zeitkonto_salden: { grund: 'Eine Zeile je Person (oder genau eine mit `p_user`)' },
  zeitkonto_monatsende: { grund: 'Eine Zeile je Person' },
  zeitkonto_frueher: { grund: 'Eine Zeile je früherem Dienstverhältnis einer Person; ohne `p_user` nur die Ausgetretenen, die zurückkamen' },
  zeitkonto_monate: { grund: 'Eine Zeile je Person und Monat im gefragten Zeitraum; der Aufrufer fragt höchstens ein Jahr' },
  urlaub_teile: { grund: 'Je genehmigtem Urlaub einer Person, der über den Jahreswechsel oder Verfallstag reicht, zwei bis drei Zeilen — ein bis zwei solche Urlaube im Jahr' },
  einsatz_tage: { grund: 'Eine Zeile je Tag des gefragten Zeitraums (Monatsansicht)' },
  meine_abwesenheit: { grund: 'Die eigenen Abwesenheiten eines Kontos; die Funktion weist mehr als 400 Tage je Aufruf ab (P-2), längere Zeiträume fragt `meineAbwesenheit` in Stücken — höchstens eine Zeile je Abwesenheit und Tag einer Person' },
  wochenplan_abwesend: { grund: 'Abwesenheiten im gefragten Zeitraum (eine Woche oder ein Monat) — je Person und Abwesenheit eine Zeile' },
  baustelle_materialstand: { grund: 'Genau eine Zeile (Summen einer Baustelle)' },
  offene_posten: { grund: 'Genau eine Zeile (Zähler)' },
  scheine_unverrechnet_stand: { grund: 'Genau eine Zeile (Zähler)' },
  scheine_verrechnet: {
    grund: 'Höchstens so viele Zeilen wie Kennungen übergeben werden; die Aufrufer übergeben höchstens 150 (Scheinliste) bzw. 20 je Knopfdruck (Baustellenakte) — Bericht 7, V-2',
  },
  ruest_angefordert: { grund: 'Je Position der übergebenen Rüstlisten eine Zeile — begrenzt durch die Rüstlisten eines Einsatztages' },
  lager_frei: { grund: 'Mit Liste: je übergebenem Artikel höchstens eine Zeile; der Aufrufer fragt in Portionen (`pg/materials.ts`, LISTE_HOECHSTENS)' },
  kennzeichen_aus_buchungen: { grund: 'Je Kennzeichen eine Zeile — wächst mit dem Fuhrpark, nicht mit der Zeit' },
  naechste_nummern: { grund: 'Je Nummernkreis eine Zeile (drei)' },
  naechste_nummern_vorschau: { grund: 'Je Nummernkreis eine Zeile (drei)' },
  kontoauszug_schon_verbucht: { grund: 'Höchstens so viele Zeilen wie Kennungen übergeben werden — die Umsätze eines eingelesenen Auszugs, in Portionen' },
  scheine_neu: { grund: 'Unterschriebene Scheine seit dem letzten Blick der Person — die Startseite zeigt sie; „gesehen“ leert die Menge' },
  notzugang_meldungen: { grund: 'Noch nicht zur Kenntnis genommene Notzugänge — die Leitung leert die Menge', begrenzt: 'limit 20' },
  support_bereiche: { grund: 'Je Bereich einer Freigabe eine Zeile — eine Handvoll' },
  plattform_leitungskonten: { grund: 'Leitungskonten eines Betriebs — eine Handvoll' },
  plattform_leitung_mit_zweitem_faktor: { grund: 'Leitungskonten eines Betriebs — eine Handvoll' },
  zwei_faktor_ohne_faktor: { grund: 'Leitungskonten des Betriebs ohne zweiten Faktor — eine Handvoll' },
  plattform_betriebe: { grund: 'Je Betrieb der Plattform eine Zeile; die Plattformseite zeigt alle — bei mehr als einigen hundert Betrieben braucht sie Seiten (benannte Grenze, Paket 29)' },
  schlussrechnungen_ohne_abzug: { grund: 'Schlussrechnungen mit fehlendem Abzug — Prüfliste, die der Betrieb abarbeitet; wächst nicht mit der Zeit' },
  wartung_erledigt_vorschlaege: { grund: 'Vorschläge aus den letzten Scheinen — begrenzt auf offene Wartungen mit einem passenden Schein' },
  // Schreibende Funktionen, die je betroffenem Tag oder Einsatz eine Zeile melden.
  einsatz_folgetage: { grund: 'Schreibt; je Tag des Zeitraums eine Zeile — der Rumpf lässt höchstens 62 Tage zu', begrenzt: 'höchstens 62 Tage' },
  einsatz_folgetage_entfernen: { grund: 'Schreibt; je Tag des Zeitraums eine Zeile — der Rumpf lässt höchstens 62 Tage zu', begrenzt: 'höchstens 62 Tage' },
  einsatz_umplanen: { grund: 'Schreibt einen Einsatz um; genau eine Zeile' },
  support_freigaben_offen: { grund: 'Offene Freigaben an die Plattform — gültige, nicht widerrufene, mit Frist; eine Handvoll' },
  suche_auftragseingaenge: { grund: 'Der Eingang blättert mit Schlüssel (`.limit(EINGANG_SEITE)` und `weiter`, `pg/auftragseingaenge.ts`) — in der Anweisung danach, die der Wächter nicht sieht' },
  // Die Funktion begrenzt selbst — `begrenzt` steht so in ihrer letzten Definition.
  rechnungen_des_kunden: { grund: 'Begrenzt im Rumpf (Kundenakte, höchstens 2.000)', begrenzt: 'limit greatest(1, least(coalesce(p_grenze, 500), 2000))' },
  baustellen_auswahl: { grund: 'Begrenzt im Rumpf (Auswahlfeld, höchstens 500; die App fragt 50)', begrenzt: 'limit least(greatest(coalesce(p_anzahl, 50), 1), 500)' },
  katalog_nummern_suche: { grund: 'Begrenzt im Rumpf (Suchtreffer)', begrenzt: 'limit p_anzahl' },
  liegenschaften_suche: { grund: 'Begrenzt im Rumpf (Suchtreffer, höchstens 200)', begrenzt: 'limit least(greatest(coalesce(p_grenze, 50), 1), 200)' },
  preisverlauf: { grund: 'Begrenzt im Rumpf', begrenzt: 'limit p_anzahl' },
  fehlerprotokoll_plattform: { grund: 'Begrenzt im Rumpf (höchstens 500)', begrenzt: 'limit 500' },
  nachrichten_postfach: { grund: 'Begrenzt im Rumpf (eine Seite des Posteingangs)', begrenzt: 'limit greatest(1, least(coalesce(p_anzahl, 30), 100))' },
  nachrichten_verlauf: { grund: 'Begrenzt im Rumpf (eine Seite des Verlaufs)', begrenzt: 'limit greatest(1, least(coalesce(p_anzahl, 50), 200))' },
  plattform_betrieb_protokoll: { grund: 'Begrenzt im Rumpf (höchstens 500)', begrenzt: 'limit least(greatest(coalesce(p_grenze, 100), 1), 500)' },
  plattform_geloeschte_betriebe: { grund: 'Begrenzt im Rumpf (höchstens 500)', begrenzt: 'limit 500' },
  // Ohne Grenze im Rumpf, aber klein durch die Sache.
  nachricht_meldungen: { grund: 'Gemeldete Nachrichten im gewählten Stand — die Arbeitsliste der Leitung, die mit dem Erledigen schrumpft' },
};

/**
 * Die Stellen, die `.rpc(` mit einem Namen aus einer Variablen rufen. `aufrufe`
 * findet die Namen über die Aufrufe der Hülle (erstes Argument als Text);
 * `namen` zählt sie auf, wo der Name an Ort und Stelle entsteht.
 */
const HUELLEN: Array<{ datei: string; huelle?: string; namen?: string[]; blaettert?: string }> = [
  { datei: 'src/lib/db/pg/kern.ts', blaettert: '`abfragen` holt jede Seite mit `.range` (SEITE)',
    namen: ['suche_auftragseingaenge', 'suche_customers', 'suche_invoices', 'suche_material_orders',
      'suche_projects', 'suche_quotes', 'suche_wartungen', 'suche_work_sheets'] },
  { datei: 'src/lib/db/pg/plattform.ts', huelle: 'rpcOhneErgebnis' },
  { datei: 'src/lib/db/pg/nachrichten.ts', huelle: 'aufruf' },
  { datei: 'src/lib/db/pg/inventur.ts', huelle: 'rpc' },
  { datei: 'src/lib/db/pg/invoices.ts', namen: ['rechnung_ausstellen', 'rechnung_ersetzen'] },
  { datei: 'src/lib/db/zeitsitzungen.ts', namen: ['zeit_timer_zeitraum_buchen', 'zeit_timer_abschnitt_verwerfen'] },
  { datei: 'src/lib/sync/supabaseSender.ts', namen: [
    'schein_speichern', 'schein_unterschreiben', 'zeit_timer_befehl', 'zeit_timer_buchen',
    'zeit_timer_zeitraum_buchen', 'zeit_timer_abschnitt_verwerfen', 'nachricht_senden'] },
];

function dateien(verzeichnis: string): string[] {
  return readdirSync(verzeichnis).flatMap((n) => {
    const p = join(verzeichnis, n);
    if (statSync(p).isDirectory()) return dateien(p);
    return /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

/** Letzte Definition je Funktion in `public`: liefert sie eine Zeilenmenge, und ihr Text. */
function definitionen(): Map<string, { menge: boolean; text: string }> {
  const raus = new Map<string, { menge: boolean; text: string }>();
  for (const datei of readdirSync(MIGRATIONEN).filter((d) => d.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(MIGRATIONEN, datei), 'utf8');
    const kopf = /create\s+(?:or\s+replace\s+)?function\s+(?:"?public"?\s*\.\s*)?"?([a-z0-9_]+)"?\s*\(/gi;
    const treffer = [...sql.matchAll(kopf)].filter((m) => !/\bapp\s*\.\s*$/i.test(sql.slice(Math.max(0, (m.index ?? 0)), (m.index ?? 0) + m[0].length - m[1].length - 1)));
    treffer.forEach((m, i) => {
      if (/function\s+"?app"?\s*\./i.test(m[0])) return;
      // Die Argumentliste bis zur passenden Klammer überspringen.
      let tiefe = 1;
      let j = (m.index ?? 0) + m[0].length;
      while (j < sql.length && tiefe > 0) {
        if (sql[j] === '(') tiefe += 1;
        else if (sql[j] === ')') tiefe -= 1;
        j += 1;
      }
      const ende = i + 1 < treffer.length ? (treffer[i + 1].index ?? sql.length) : sql.length;
      raus.set(m[1].toLowerCase(), {
        menge: /^\s*returns\s+(setof|table)\b/i.test(sql.slice(j, j + 40)),
        text: sql.slice(m.index ?? 0, ende),
      });
    });
  }
  return raus;
}

interface Aufruf { datei: string; zeile: number; funktion: string; blaettert: boolean }

function aufrufe(): { liste: Aufruf[]; veraenderlich: string[] } {
  const liste: Aufruf[] = [];
  const veraenderlich: string[] = [];
  const quellen = dateien(SRC).map((p) => ({ datei: relative(WURZEL, p), text: readFileSync(p, 'utf8') }));
  const zeileVon = (text: string, stelle: number) => text.slice(0, stelle).split('\n').length;
  for (const { datei, text } of quellen) {
    for (const m of text.matchAll(/\.rpc\(\s*(?:(['"])([a-z0-9_]+)\1|([^'"\s][^,)]*))/g)) {
      const stelle = m.index ?? 0;
      if (m[2]) {
        // Bis zum Ende der Anweisung: blättert der Aufruf selbst?
        const rest = text.slice(stelle, text.indexOf(';', stelle) === -1 ? undefined : text.indexOf(';', stelle));
        liste.push({ datei, zeile: zeileVon(text, stelle), funktion: m[2], blaettert: /\.range\(/.test(rest) });
      } else {
        veraenderlich.push(`${datei}:${zeileVon(text, stelle)}`);
      }
    }
    // Über `rpcAlle` gerufen: blättert immer.
    for (const m of text.matchAll(/\brpcAlle\s*(?:<[^(]*?>)?\(\s*(['"])([a-z0-9_]+)\1/g)) {
      liste.push({ datei, zeile: zeileVon(text, m.index ?? 0), funktion: m[2], blaettert: true });
    }
  }
  for (const h of HUELLEN) {
    const blaettert = Boolean(h.blaettert);
    for (const n of h.namen ?? []) liste.push({ datei: h.datei, zeile: 0, funktion: n, blaettert });
    if (h.huelle) {
      const q = quellen.find((x) => x.datei === h.datei)!;
      // Mit Typangabe wie `aufruf<Record<string, unknown>[]>('…'` — die spitzen Klammern dürfen sich schachteln.
      const muster = new RegExp(`\\b${h.huelle}\\s*(?:<[^(]*?>)?\\(\\s*(['"])([a-z0-9_]+)\\1`, 'g');
      for (const m of q.text.matchAll(muster)) {
        liste.push({ datei: h.datei, zeile: zeileVon(q.text, m.index ?? 0), funktion: m[2], blaettert });
      }
    }
  }
  return { liste, veraenderlich };
}

describe('Wächter Zeilengrenze für Datenbankfunktionen (L-2, M-16)', () => {
  const defs = definitionen();
  const { liste, veraenderlich } = aufrufe();

  it('jeder Aufruf einer Funktion mit Zeilenmenge blättert oder ist begründet', () => {
    const offen = liste
      .filter((a) => defs.get(a.funktion)?.menge && !a.blaettert && !AUSNAHMEN[a.funktion])
      .map((a) => `${a.funktion} (${a.datei}:${a.zeile})`);
    expect([...new Set(offen)].sort()).toEqual([]);
  });

  it('jede Stelle mit veränderlichem Funktionsnamen steht in HUELLEN', () => {
    const bekannt = new Set(HUELLEN.map((h) => h.datei));
    expect(veraenderlich.filter((s) => !bekannt.has(s.split(':')[0]))).toEqual([]);
    // … und jede Hülle gibt es noch.
    expect(HUELLEN.filter((h) => !veraenderlich.some((s) => s.startsWith(`${h.datei}:`))).map((h) => h.datei)).toEqual([]);
  });

  it('jede Ausnahme wird gebraucht, nennt einen Grund — und wer „begrenzt im Rumpf“ sagt, begrenzt dort', () => {
    const gerufen = new Set(liste.filter((a) => !a.blaettert).map((a) => a.funktion));
    const unbenutzt = Object.keys(AUSNAHMEN).filter((f) => !gerufen.has(f) || !defs.get(f)?.menge);
    expect(unbenutzt).toEqual([]);
    for (const [f, a] of Object.entries(AUSNAHMEN)) {
      expect(a.grund.length, f).toBeGreaterThan(10);
      if (a.begrenzt) expect(defs.get(f)!.text.toLowerCase(), f).toContain(a.begrenzt.toLowerCase());
    }
  });

  it('die Nachkalkulation und die Rechnungsvorschau blättern (L-1, M-2, N-L-1)', () => {
    for (const f of ['ausgegebenes_material_gesamt', 'schein_einkaufspreise', 'ausgegebenes_material']) {
      expect(defs.get(f)?.menge, f).toBe(true);
      expect(AUSNAHMEN[f], f).toBeUndefined();
    }
  });

  it('Gegenprobe: findet überhaupt Aufrufe mit Zeilenmenge, geblätterte wie ungeblätterte', () => {
    const mitMenge = liste.filter((a) => defs.get(a.funktion)?.menge);
    expect(mitMenge.filter((a) => a.blaettert).length).toBeGreaterThan(5);
    expect(mitMenge.filter((a) => !a.blaettert).length).toBeGreaterThan(20);
    // Die sieben Stellen aus Bericht 7 und `rpcAlle` selbst (dessen Aufrufe oben als geblättert zählen).
    expect(veraenderlich).toHaveLength(8);
  });
});
