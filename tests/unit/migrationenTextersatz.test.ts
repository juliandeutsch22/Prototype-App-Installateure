import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FUNKTION_MUSS_ENTHALTEN } from '../supabase/funktionMussEnthalten';

/**
 * WÄCHTER TEXTERSATZ (Z-15, Durchsicht 23.11.2026).
 *
 * Viele Migrationen ändern eine Funktion, indem sie ihren Text aus der
 * Datenbank holen (`pg_get_functiondef`), eine Stelle ersetzen und ihn neu
 * einspielen. Der Rumpf der Funktion steht danach in KEINER Datei mehr ganz.
 * Wer sie später „aus der letzten Migrationsdatei“ neu definiert, verwirft
 * jeden Ersatz dazwischen — still, denn die neue Fassung läuft. So geschah
 * Z-2: `20261116020000` stellte `urlaub_entscheiden` auf die Arbeitstage zum
 * Datum um, `20261116030000` definierte sie mit dem alten Rumpf neu.
 *
 * Dieser Wächter liest die Migrationen in der Reihenfolge, in der sie laufen,
 * und schlägt an, wenn eine Funktion nach einem Textersatz noch einmal mit
 * `create function` definiert wird. Eine bewusste Neufassung vom Endstand
 * (Regel 13: Text aus `\\sf`, nicht aus der Datei) bekommt einen Eintrag in
 * `BEWUSSTE_NEUFASSUNGEN` — und die Funktion eine Zeile in
 * `tests/supabase/funktionMussEnthalten.ts`, die gegen die Datenbank prüft,
 * dass dabei nichts verloren ging.
 *
 * WIE EIN EINTRAG AUSSIEHT:
 *
 *   {
 *     funktion: 'public.rechnung_anlegen',       // Schema.Name, klein
 *     migration: '2026…_….sql',                  // die Datei mit der Neufassung
 *     grund: 'Neufassung vom Endstand (\\sf) für …; die Merkmale der Ersätze
 *             (…) stehen in funktionMussEnthalten.ts',
 *   }
 *
 * Jeder Eintrag muss gebraucht werden (sonst rot) — so bleibt die Liste kurz
 * und wahr.
 */

const MIGRATIONEN = join(__dirname, '../../supabase/migrations');

interface Neufassung {
  funktion: string;
  migration: string;
  grund: string;
}

const BEWUSSTE_NEUFASSUNGEN: readonly Neufassung[] = [
  {
    funktion: 'public.urlaub_entscheiden',
    migration: '20261116030000_za_nichts_zu_genehmigen.sql',
    grund:
      'Der Rückfall Z-2 selbst: die Neufassung schrieb den Rumpf von vor dem Textersatz aus 20261116020000 ab. '
      + 'Die Migration bleibt (Produktion wird nicht umgeschrieben); behoben in '
      + '20261130010000_urlaub_tage_nach_verlauf.sql. funktionMussEnthalten.ts hält urlaubstage_person fest.',
  },
  {
    funktion: 'public.rechnung_anlegen',
    migration: '20261130030000_rechnung_haertung.sql',
    grund:
      'Paket 3 (G-5, G-6, G-16, N-G-1, N-G-2, N-G-4): Neufassung vom Endstand (pg_get_functiondef) nach dem Textersatz aus '
      + '20261116060000; die Migration prüft am Ende selbst, dass ruest_position, material_je_ausgabe, erstellungsversuch und '
      + 'leistungsnachweis erhalten sind, und funktionMussEnthalten.ts hält ruest_position und material_je_ausgabe fest.',
  },
  {
    funktion: 'public.krankmeldung_speichern',
    migration: '20261130050000_krank_ende_und_sperre.sql',
    grund:
      'Paket 5 (Z-4, N-Z-2): Neufassung vom Endstand nach dem Textersatz aus 20261116020000 (Arbeitstage zum Datum); '
      + 'beim Zusammenführen nachgesehen: sie rechnet weiter über app.urlaubstage_person, funktionMussEnthalten.ts hält das fest.',
  },
  {
    funktion: 'app.betriebsurlaub_fuer_person',
    migration: '20261224006000_betriebsurlaub_austritt.sql',
    grund:
      'Prüfung 24.12.2026, Fund 1: Neufassung vom Endstand (pg_get_functiondef) nach dem Textersatz auf die Arbeitstage zum Datum; '
      + 'funktionMussEnthalten.ts hält app.urlaubstage_person und app.tagesanteil fest.',
  },
  {
    funktion: 'public.baustellen_liste',
    migration: '20261224021000_baustellen_geteilt.sql',
    grund:
      'V11: ein Parameter kommt dazu, deshalb neu angelegt; der Betrieb steht wie nach dem Textersatz aus 20261130012000 '
      + '(coalesce(app.betrieb(), app.supportbetrieb())), supportAnsehenListen.test.ts und funktionMussEnthalten.ts halten das fest.',
  },
  {
    funktion: 'public.person_loeschen',
    migration: '20261225060000_person_loeschen_vollstaendig.sql',
    grund:
      'S-12: Neufassung vom Endstand (pg_get_functiondef) mit allen Nachträgen, ergänzt um die mit S-12 markierten '
      + 'Stellen; personLoeschen.test.ts hält jeden Schlüssel der Datenauskunft gegen den Bericht, '
      + 'funktionMussEnthalten.ts die Tabellen der früheren Textersätze.',
  },
  {
    funktion: 'public.freistellung_beantragen',
    migration: '20261228045000_freistellung_fuer_jemanden.sql',
    grund:
      'Z-9: der Rumpf zieht vom Endstand (prosrc) nach app.freistellung_anlegen um, damit Antrag und Eintrag des Büros dieselben '
      + 'Prüfungen haben; hier bleibt der Aufruf für die eigene Person. funktionMussEnthalten.ts hält die Textersätze dort fest.',
  },
  {
    funktion: 'public.rechnung_anlegen',
    migration: '20270302010000_rechnungsempfaenger.sql',
    grund:
      'Empfänger und Zustellanschrift (E-B9), Neufassung vom Endstand (pg_get_functiondef). funktionMussEnthalten.ts hält Grundlage und Basis des Rücklasses (20261227110000) neben den älteren Merkmalen fest.',
  },
  {
    funktion: 'app.rechnung_eingefroren',
    migration: '20270302010000_rechnungsempfaenger.sql',
    grund:
      'Die Zustellanschrift friert mit ein (E-B9), Neufassung vom Endstand. funktionMussEnthalten.ts hält die Spalten des Rücklasses aus 20261227110000 fest.',
  },
  {
    funktion: 'public.kunde_umbenennen',
    migration: '20270302010000_rechnungsempfaenger.sql',
    grund:
      'Die Vorgabe „Rechnungen zustellen an“ (E-B9), Neufassung vom Endstand. funktionMussEnthalten.ts hält die Konditionen aus 20261227050000 fest.',
  },
  {
    funktion: 'public.kunden_zusammenfuehren',
    migration: '20270302010000_rechnungsempfaenger.sql',
    grund:
      'Empfänger und Zustellung wandern mit (E-B9), Neufassung vom Endstand. funktionMussEnthalten.ts hält die Konditionen aus 20261227050000 fest.',
  },
  {
    funktion: 'public.person_auskunft',
    migration: '20270302010000_rechnungsempfaenger.sql',
    grund:
      'Empfänger, Zustellung, Mails und Mahnungen in der Auskunft (E-B9), Neufassung vom Endstand. funktionMussEnthalten.ts hält alle früheren Ersätze samt Bestellungen (20261230070000) fest.',
  },
  {
    funktion: 'public.person_loeschen',
    migration: '20270302010000_rechnungsempfaenger.sql',
    grund:
      'Die Vorgabe der Zustellung wird geleert (E-B9), Neufassung vom Endstand. funktionMussEnthalten.ts hält alle früheren Ersätze samt Bestellungen (20261230070000) fest.',
  },
  {
    funktion: 'public.rechnung_ausstellen',
    migration: '20270302020000_sammelrechnung.sql',
    grund:
      'Sperren und Zeitraum je Baustelle (E-F5), Neufassung vom Endstand (pg_get_functiondef). funktionMussEnthalten.ts hält die Fristen aus 20261227070000 fest.',
  },
  {
    funktion: 'public.baustelle_umnummern',
    migration: '20270302020000_sammelrechnung.sql',
    grund:
      'Die Nummer wandert auch auf Sammelrechnungen mit (E-F5), Neufassung vom Endstand. funktionMussEnthalten.ts hält den Abgleich mit dem gelesenen Stand aus 20261229080000 fest.',
  },
];

interface Ereignis {
  datei: string;
  stelle: number;
  art: 'ersatz' | 'neu';
  funktion: string;
}

/** Kommentare fallen weg: ein „create function“ in einem Kommentar definiert nichts. */
function ohneKommentare(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length)).replace(/--[^\n]*/g, (m) => ' '.repeat(m.length));
}

function ereignisse(dateien: Array<{ datei: string; text: string }>): Ereignis[] {
  const liste: Ereignis[] = [];
  for (const { datei, text: roh } of dateien) {
    const text = ohneKommentare(roh);
    if (/pg_get_functiondef/i.test(text)) {
      /*
        ZWEI SCHREIBWEISEN DES ZIELS: unmittelbar im Aufruf
        (`pg_get_functiondef('public.x(…)'::regprocedure)`) oder als erste
        Spalte einer Liste von Ersätzen (`['public.x(…)', 'alt', 'neu']`,
        `20261116020000`). Beide nennen die Funktion mit ihrer Signatur.
      */
      for (const m of text.matchAll(/pg_get_functiondef\(\s*'((?:public|app)\.[a-z0-9_]+)\s*\(/gi)) {
        liste.push({ datei, stelle: m.index ?? 0, art: 'ersatz', funktion: m[1].toLowerCase() });
      }
      for (const m of text.matchAll(/\[\s*'((?:public|app)\.[a-z0-9_]+)\s*\(/gi)) {
        liste.push({ datei, stelle: m.index ?? 0, art: 'ersatz', funktion: m[1].toLowerCase() });
      }
    }
    for (const m of text.matchAll(/create\s+(?:or\s+replace\s+)?function\s+(?:"?(public|app)"?\s*\.\s*)?"?([a-z0-9_]+)"?\s*\(/gi)) {
      liste.push({ datei, stelle: m.index ?? 0, art: 'neu', funktion: `${(m[1] ?? 'public').toLowerCase()}.${m[2].toLowerCase()}` });
    }
  }
  return liste.sort((a, b) => a.datei.localeCompare(b.datei) || a.stelle - b.stelle);
}

/** Jede Neudefinition nach einem Textersatz: (Funktion, Datei des Ersatzes, Datei der Neufassung). */
function verworfeneErsaetze(liste: Ereignis[]): Array<{ funktion: string; ersatz: string; migration: string }> {
  const scharf = new Map<string, string>();
  const funde: Array<{ funktion: string; ersatz: string; migration: string }> = [];
  for (const e of liste) {
    if (e.art === 'ersatz') {
      scharf.set(e.funktion, e.datei);
    } else if (scharf.has(e.funktion)) {
      funde.push({ funktion: e.funktion, ersatz: scharf.get(e.funktion)!, migration: e.datei });
      // Nach einer (erlaubten) Neufassung ist der Rumpf wieder ganz in einer Datei.
      scharf.delete(e.funktion);
    }
  }
  return funde;
}

function alleMigrationen() {
  return readdirSync(MIGRATIONEN)
    .filter((d) => d.endsWith('.sql'))
    .sort()
    .map((datei) => ({ datei, text: readFileSync(join(MIGRATIONEN, datei), 'utf8') }));
}

describe('Wächter Textersatz (Z-15)', () => {
  const funde = verworfeneErsaetze(ereignisse(alleMigrationen()));
  const erlaubt = (f: { funktion: string; migration: string }) =>
    BEWUSSTE_NEUFASSUNGEN.some((n) => n.funktion === f.funktion && n.migration === f.migration);

  it('keine Funktion wird nach einem Textersatz unbemerkt neu definiert', () => {
    const offen = funde.filter((f) => !erlaubt(f))
      .map((f) => `${f.funktion}: Textersatz in ${f.ersatz}, neu definiert in ${f.migration}`);
    expect(offen).toEqual([]);
  });

  it('jeder Eintrag der Ausnahmeliste wird gebraucht und nennt einen Grund', () => {
    const unbenutzt = BEWUSSTE_NEUFASSUNGEN
      .filter((n) => !funde.some((f) => f.funktion === n.funktion && f.migration === n.migration))
      .map((n) => `${n.funktion} in ${n.migration}`);
    expect(unbenutzt).toEqual([]);
    for (const n of BEWUSSTE_NEUFASSUNGEN) expect(n.grund.length, n.funktion).toBeGreaterThan(40);
  });

  it('jede erlaubte Neufassung steht in der Tabelle „Funktion → muss enthalten“', () => {
    const ohne = BEWUSSTE_NEUFASSUNGEN
      .filter((n) => !FUNKTION_MUSS_ENTHALTEN.some((z) => z.funktion.toLowerCase().startsWith(`${n.funktion}(`)))
      .map((n) => n.funktion);
    expect(ohne).toEqual([]);
  });

  it('Gegenprobe: der Wächter erkennt beide Schreibweisen des Ersatzes und lässt Kommentare aus', () => {
    const probe = verworfeneErsaetze(ereignisse([
      { datei: '1_a.sql', text: "create function public.f(x int) returns int as $$ select 1 $$;" },
      { datei: '2_b.sql', text: "do $m$ begin q := pg_get_functiondef('public.f(integer)'::regprocedure); end $m$;" },
      { datei: '3_c.sql', text: "-- create or replace function public.f(\n/* create function public.f( */" },
      { datei: '4_d.sql', text: "create or replace function public.f(x int) returns int as $$ select 2 $$;" },
      { datei: '5_e.sql', text: "do $m$ declare e text[][] := array[['app.g(uuid)', 'a', 'b']]; begin perform pg_get_functiondef(e[1][1]::regprocedure); end $m$;" },
      { datei: '6_f.sql', text: 'create or replace function app.g(p uuid) returns void as $$ $$;' },
      { datei: '7_g.sql', text: 'create or replace function app.g(p uuid) returns void as $$ $$;' },
    ]));
    expect(probe).toEqual([
      { funktion: 'public.f', ersatz: '2_b.sql', migration: '4_d.sql' },
      { funktion: 'app.g', ersatz: '5_e.sql', migration: '6_f.sql' },
    ]);
  });

  it('findet überhaupt Textersätze — sonst prüfte er nichts', () => {
    const ziele = new Set(ereignisse(alleMigrationen()).filter((e) => e.art === 'ersatz').map((e) => e.funktion));
    expect(ziele.has('public.person_auskunft')).toBe(true);
    expect(ziele.has('public.rechnung_anlegen')).toBe(true);
    expect(ziele.size).toBeGreaterThan(30);
  });
});
