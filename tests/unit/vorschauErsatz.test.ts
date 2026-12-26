import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Die handgeschriebenen Ersatzmodule der Vorschau tragen jeden Export ihres
 * Vorbilds.
 *
 * Am 02.10.2026 fehlte `kontoUmstellen` in `tools/vorschau/sitzung.ts`. Vite
 * brach darauf die Abhängigkeitssuche ab, die Vorschau lud sich beim ersten
 * Aufruf neu, und die Linkprüfung in der CI scheiterte an einer
 * abgebrochenen Navigation — eine Rolle von sechs, je nach Reihenfolge. Die
 * Datenschicht erzeugt `stubs-erzeugen.mjs` aus den Quellen; diese beiden
 * nicht, darum hier.
 */

/*
  AUCH MEHRZEILIGE `export { … } from …` MIT `as` (Integration Welle 2): die
  Suche las nur einzeilige Blöcke. `ohneFaktor` stand in einem mehrzeiligen
  Block von `auth/sitzung.ts` und fehlte im Ersatz — die Vorschau brach ab.
*/
function exporte(pfad: string): string[] {
  const text = readFileSync(pfad, 'utf8');
  const einzeln = [...text.matchAll(/^export (?:async )?(?:function|const|class) ([A-Za-z0-9_]+)/gm)].map((m) => m[1]);
  const bloecke = [...text.matchAll(/^export \{([^}]+)\}/gm)]
    .flatMap((m) => m[1].split(','))
    .map((t) => t.trim().split(/\s+as\s+/).pop()!.trim())
    .filter((t) => /^[A-Za-z0-9_]+$/.test(t));
  return [...einzeln, ...bloecke].sort();
}

/* Die handgeschriebenen Module unter `fest/` ersetzen das erzeugte ganz — sie brauchen jeden Export. */
const FEST = readdirSync('tools/vorschau/fest/pg').map((d) => [`src/lib/db/pg/${d}`, `tools/vorschau/fest/pg/${d}`] as const);

describe('Ersatzmodule der Vorschau', () => {
  for (const [vorbild, ersatz] of [
    ['src/lib/auth/sitzung.ts', 'tools/vorschau/sitzung.ts'],
    ['src/lib/auth/provisionUser.ts', 'tools/vorschau/provisionUser.ts'],
    /*
      `leer.ts` steht auch für `lib/push.ts`. Am 09.11.2026 fehlten dort
      `pushProbe` und `pushAbgleichen` (E69): die Abhängigkeitssuche brach ab
      wie am 02.10. Firebase und Supabase prüft hier niemand mit — deren
      übrige Exporte braucht nur `push.ts` selbst und `main.tsx`, beide
      ersetzt die Vorschau ganz.
    */
    ['src/lib/push.ts', 'tools/vorschau/leer.ts'],
    ...FEST,
  ]) {
    it(`${ersatz} trägt jeden Export von ${vorbild}`, () => {
      const fehlt = exporte(vorbild).filter((x) => !exporte(ersatz).includes(x));
      expect(fehlt).toEqual([]);
    });
  }

  it('Gegenprobe: die Suche findet die Exporte überhaupt', () => {
    expect(exporte('src/lib/auth/sitzung.ts')).toEqual(expect.arrayContaining(['anmelden', 'kontoUmstellen', 'InactiveUserError']));
  });
});

/**
 * Die erzeugten Ersatzmodule (`stubs-erzeugen.mjs`) liefern, was DATEN und
 * FEST für sie vorsehen.
 *
 * Bis 13.10.2026 galt ein Eintrag in DATEN nur, wenn der Name mit list, get
 * usw. begann — `stundenDerBaustellen` und die beiden Kundenlisten blieben
 * NOOP, und die Kundenseite stürzte bei „Anschrift prüfen“ ab. Und weil
 * `invoices` in FEST zweimal stand, fehlte `scheineAufRechnung`. Beides fiel
 * erst in der Bestandsaufnahme (K4) auf, als Fehlerseite im Bestand.
 */
describe('Erzeugte Ersatzmodule der Vorschau', () => {
  let ziel = '';
  const modul = (name: string) => readFileSync(join(ziel, `${name}.ts`), 'utf8');

  beforeAll(() => {
    ziel = mkdtempSync(join(tmpdir(), 'vorschau-db-'));
    execFileSync('node', ['tools/vorschau/stubs-erzeugen.mjs'], { env: { ...process.env, VORSCHAU_ZIEL: ziel } });
  });
  afterAll(() => rmSync(ziel, { recursive: true, force: true }));

  it('ein Eintrag in DATEN gilt auch ohne passenden Namensanfang', () => {
    expect(modul('timeEntries')).toContain('export const stundenDerBaustellen = () => A([]);');
    expect(modul('customers')).toContain('export const kundenAdressePruefen = () => A(D.kunden.filter(');
    expect(modul('customers')).toContain('export const kundenOhneKundenart = () => A(D.kunden.filter(');
    // Auch im Unterordner `pg/`, den einzelne Ansichten direkt einbinden.
    expect(modul('pg/customers')).toContain('export const kundenAdressePruefen = () => A(');
    // Ein eigener Eintrag schlägt `*`: Ausführungen sind keine Anlagen.
    expect(modul('wartungen')).toContain('export const listAusfuehrungen = () => A([]);');
    expect(modul('invoices')).toContain('export const schlussrechnungenOhneAbzug = () => A([]);');
    expect(modul('wartungen')).toContain('export const listWartungen = () => A(D.wartungen);');
  });

  it('der Katalog vom Server hat in der Vorschau seine Form (18.10.2026)', () => {
    expect(modul('materials')).toContain('export const katalogSeite = () => A({ zeilen: D.materialien, gesamt: D.materialien.length });');
    expect(modul('materials')).toContain('export const katalogAnzahl = () => A(D.materialien.length);');
    expect(modul('materials')).toContain('export const sucheKatalog = () => A(D.materialien);');
    // Eine Aufräumfunktion, kein Versprechen — sonst wirft React beim Verlassen der Seite.
    expect(modul('materials')).toContain('export const katalogBeobachten = () => () => {};');
    expect(modul('materials')).toMatch(/export const subscribeLagerartikel = SUB\(/);
  });

  it('Kundennamensuche und Arbeitszeit-Vorlauf liefern Listen für die echten Ansichten', () => {
    expect(modul('customers')).toContain('export const kundenNachNamen = () => A(D.kunden);');
    expect(modul('timeEntries')).toContain('export const arbeitszeitVorlauf = () => A([]);');
    expect(modul('pg/customers')).toContain('export const kundenNachNamen = () => A(D.kunden);');
    expect(modul('pg/timeEntries')).toContain('export const arbeitszeitVorlauf = () => A([]);');
  });

  /*
    Integration Welle 2: die Mitarbeiterübersicht stürzte in der Vorschau ab
    (`abschlussStand(...).get is not a function`), und „Dein erstes Angebot.“
    erschien nie, weil die Zählung der Angebote die Liste lieferte.
  */
  it('Zeitkonto: die reinen Rechnungen sind echt, nicht NOOP (Z6)', () => {
    expect(modul('zeitkonto')).toContain('export const abschlussStand = (verlauf');
    expect(modul('zeitkonto')).toContain('export const abgeschlosseneMonate = (verlauf');
    expect(modul('zeitkonto')).not.toContain('export const abschlussStand = NOOP;');
  });

  it('Angebote: die Zählungen der Liste „Offen“ sind Zahlen (A6)', () => {
    expect(modul('quotes')).toContain('export const zaehleQuotes = () => A(D.angebote.length);');
    expect(modul('quotes')).toContain("export const zaehleOffeneQuotes = () => A(D.angebote.filter(");
  });

  it('beide FEST-Einträge für Rechnungen gelten', () => {
    expect(modul('invoices')).toContain('export const scheineAufRechnung = () => A([]);');
    expect(modul('invoices')).toContain('export const sucheRechnungen = () => A([]);');
    expect(modul('invoices')).not.toContain('export const scheineAufRechnung = NOOP;');
  });

  // E-B15: der Abgleich zählt über die Antwort — `undefined` ließe die ganze Datei scheitern.
  it('Kontoauszug: frühere Zahlungen sind eine Liste', () => {
    expect(modul('kontoauszug')).toContain('export const kontoauszugFruehere = () => A([]);');
  });

  it('der Timer-Stand im Layout bekommt eine Liste (E66) — sonst bleibt jede Seite weiß', () => {
    // Seit E66 lädt der Anbieter im Layout auf jeder Seite; `undefined` liess `sitzungen.find` werfen.
    expect(modul('zeitsitzungen')).toContain('export const zeitsitzungenLaden = () => A([]);');
    expect(modul('zeitsitzungen')).not.toContain('export const zeitsitzungenLaden = NOOP;');
    // Synchron wie das Vorbild: ein Versprechen wäre ein vermeintlicher Entwurf.
    expect(modul('zeitsitzungen')).toContain('export const letzterTimerEntwurf = () => undefined;');
    // Ein gesendeter Schritt gilt in der Vorschau als vorgemerkt (B7): sonst stünde der Arbeitstag gleich wieder auf „bereit“.
    expect(modul('zeitsitzungen')).toContain("export const timerSenden = () => A('queued');");
  });

  it('bleibt gleich: Schreibendes ist NOOP, Lesendes nach Namen, Abos über SUB', () => {
    expect(modul('customers')).toContain('export const createCustomer = NOOP;');
    expect(modul('customers')).toContain('export const listCustomers = () => A(D.kunden);');
    expect(modul('invoices')).toMatch(/export const subscribe\w+ = SUB\(/);
  });

  it('Monatsabschluss, Zeitfelder und Wartende haben ihre Form (15.11.2026: Zeiterfassung und Übersicht blieben weiß)', () => {
    expect(modul('zeitkonto')).toContain('export const listMonatsabschluesse = () => A([]);');
    expect(modul('zeitfelder')).toContain('export const feldsatzLaden = () => A({ fassung: null, definitionen: [] });');
    expect(modul('wartendeZeiten')).toContain('export const wartendeZeitbuchungen = () => A([]);');
    expect(modul('wartendeZeiten')).toMatch(/export const mitWartenden = \(server/);
  });

  /*
    PAKET 21: gelesen wird hier auch unter Namen ohne „list“ und „get“. Die
    Prüfung liest deshalb den Rückgabetyp des Vorbilds: Was etwas zurückgibt,
    darf in der Vorschau nicht `undefined` liefern.
  */
  const liefertNichts = (quelle: string, erzeugt: string) =>
    [...quelle.matchAll(/^export (?:async )?function (\w+)[\s\S]*?\)(?:: ([^\n]+))? \{\n/gm)]
      .filter(([, , typ]) => typ && typ !== 'Promise<void>' && typ !== 'void')
      .map(([, name]) => name)
      .filter((name) => erzeugt.includes(`export const ${name} = NOOP;`));

  it('Zeitkonto, Urlaubsanspruch und Korrekturanträge: nichts Gelesenes ist `undefined` (Paket 21)', () => {
    for (const [name, pfad] of [['zeitkonto', 'pg/zeitkonto'], ['urlaubsanspruch', 'pg/urlaubsanspruch'], ['zeitkorrekturen', 'zeitkorrekturen']]) {
      expect(liefertNichts(readFileSync(`src/lib/db/${pfad}.ts`, 'utf8'), modul(name)), name).toEqual([]);
    }
    // Gegenprobe: die Suche erkennt eine lesende Funktion — und nimmt eine schreibende aus.
    expect(liefertNichts('export async function stand(\n  m: string,\n): Promise<string[]> {\n}\nexport async function weg(id: string): Promise<void> {\n',
      'export const stand = NOOP;\nexport const weg = NOOP;\n')).toEqual(['stand']);
  });

  it('Paket 21: jede Form stimmt — Liste, Map, Objekt, eigene Zeilen', () => {
    for (const liste of ['monatStand', 'abschlussAenderungen', 'zeitkontoFrueher', 'listZeitkontoBuchungen']) {
      expect(modul('zeitkonto')).toContain(`export const ${liste} = () => A([]);`);
    }
    expect(modul('zeitkonto')).toMatch(/export const zeitkontoMonatsende = \(\) => A\(new Map\(.*ausbezahltMin: 0/);
    expect(modul('zeitkonto')).toContain('export const wegzeitUmstellen = () => A({ buchungen: 12, personen: 4 });');
    expect(modul('zeitkonto')).toContain('export const austrittFolgen = () => A({ buchungen: [],');
    expect(modul('urlaubsanspruch')).toContain('export const listUrlaubHinweise = () => A([]);');
    expect(modul('urlaubsanspruch')).toContain("export const urlaubsjahrUmstellen = () => A('umgestellt');");
    // Kein Versprechen: die Maske liest die Werte sofort.
    expect(modul('zeitkorrekturen')).toContain("=> zeileAlsObjekt('time_entries', a.entwurf ?? {});");
    expect(modul('assignments')).toContain('export const meinNaechsterArbeitstag = () => A(null);');
    // Bleibt gleich: Schreibendes bleibt NOOP.
    expect(modul('zeitkonto')).toContain('export const zeitkontoBuchungEintragen = NOOP;');
  });

  it('die gebuchten Teile eines Urlaubs reichen die Liste durch (als NOOP stürzten Urlaubsseite und Startseite ab)', () => {
    expect(modul('vacations')).toContain('export const mitGebuchtenTeilen = <T,>(urlaube: T) => A(urlaube);');
    expect(modul('vacations')).not.toContain('export const mitGebuchtenTeilen = NOOP');
  });

  it('Mahnkosten, Rückgaben, ältere Nummern und Übergaben haben ihre Form (als NOOP stürzte das Rechnungsfenster ab)', () => {
    for (const m of ['invoices', 'pg/invoices']) for (const f of ['mahnkostenOffen', 'rueckgabenNachRechnung', 'rechnungsnummernVorZeitraum'])
      expect(modul(m), `${m}: ${f}`).toContain(`export const ${f} = () => A([]);`);
    // G-10: die Korrekturen einer Rechnung sind keine Rechnungen (`*`).
    for (const m of ['invoices', 'pg/invoices']) expect(modul(m)).toContain('export const listRechnungskorrekturen = () => A([]);');
    for (const m of ['exportUebergaben', 'pg/exportUebergaben']) {
      expect(modul(m)).toContain('export const exportStandLaden = () => A({ uebergaben: [], nachtraege: [] });');
      expect(modul(m)).toContain('export const zahlungsstapelMitTag = () => A(null);');
      // Bleibt gleich: Schreibendes ist NOOP.
      expect(modul(m)).toContain('export const exportUebergeben = NOOP;');
    }
  });

  it('jeder Aufruf wird gezählt — für die Leistungsprüfung (L11)', () => {
    expect(modul('customers')).toContain("const A = <T,>(v: T) => (ZAEHLEN('abfrage'), Promise.resolve(v));");
    expect(modul('customers')).toContain("ZAEHLEN('abo');");
    // Die eigenen Buchungen bleiben im gewachsenen Bestand die der Beispiele.
    expect(modul('timeEntries')).toContain('export const listOwnEntriesSince = () => A(D.zeitenEigene);');
  });

  it('die laufende Vorschau bleibt unberührt: geschrieben wird nur ins Prüfziel', () => {
    expect(ziel).not.toContain('tools/vorschau');
    expect(modul('customers')).toContain("import * as D from '../daten';");
  });

  /*
    PAKET 8 (Durchsicht 23.11.2026, D3-C0, N-D-2): Formen, ohne die ein
    Bildschirm in der Vorschau nur einen Ladefehler oder die Fehlertafel
    zeigte. Der Wächter erzwingt eine neue Form nicht von selbst — jede steht
    hier von Hand (Plan, Paket 8, Prüfungen).
  */
  it('„Rechnung stellen“, Kontoauszug und Einkaufsliste: die acht Formen (D3-C0)', () => {
    expect(modul('materialOrders')).toContain('export const ausgegebenesMaterial = () => A(D.ausgaben);');
    expect(modul('wartungen')).toContain('export const wartungenDerBaustelle = () => A([]);');
    expect(modul('kontoauszug')).toContain('export const rechnungsKoepfeNachNummer = () => A([]);');
    expect(modul('kontoauszug')).toContain('export const rechnungsKoepfeMitGuthaben = () => A([]);');
    expect(modul('kontoauszug')).toContain('export const kontoauszugSchonVerbucht = () => A(new Map());');
    expect(modul('einkauf')).toContain('export const katalogFuer = () => A(new Map(D.materialien.map(');
    expect(modul('einkauf')).toContain('export const lieferantVorschlag = () => A(D.grosshaendler[0]?.id ?? null);');
    expect(modul('einkauf')).toContain('export const lieferantenNummern = () => A(new Map());');
    expect(modul('lieferantenartikel')).toContain('export const lieferantenNummern = () => A(new Map());');
    // Ein Großhändler und die zwei Zeilen der Einkaufsliste.
    expect(modul('einkauf')).toContain('export const listGrosshaendler = () => A(D.grosshaendler);');
    expect(modul('materialOrders')).toContain('export const subscribeOffeneAnforderungen = SUB([...D.bestellungen, ...D.einkaufszeilen]);');
    // Auch im Unterordner, den einzelne Ansichten direkt einbinden.
    expect(modul('pg/einkauf')).toContain('export const katalogFuer = () => A(new Map(');
  });

  it('Zählliste, Liegenschaftsakte und Auftragseingang haben ihre Form (stürzten ab bzw. standen leer)', () => {
    expect(modul('inventur')).toContain('export const inventurLaden = () => A(D.zaehlliste);');
    expect(modul('inventur')).toContain('export const inventurVorschau = () => A(D.inventurVorschau);');
    expect(modul('liegenschaften')).toContain('export const listLiegenschaften = () => A({ zeilen: D.liegenschaften, weiter: null });');
    expect(modul('liegenschaften')).toContain('export const getLiegenschaft = (_firma: string, id: string) => A(D.liegenschaften.find(');
    expect(modul('liegenschaften')).toContain('export const listTops = () => A(D.tops);');
    expect(modul('liegenschaften')).toContain('export const listBeteiligte = () => A(D.beteiligte);');
    expect(modul('auftragseingaenge')).toContain('export const listEingaenge = (_firma: string, o: { stand: string }) => A({ zeilen: D.eingaenge.filter(');
    expect(modul('auftragseingaenge')).toContain('export const getEingang = (_firma: string, id: string) => A(D.eingaenge.find(');
    expect(modul('auftragseingaenge')).toMatch(/export const zaehleOffeneEingaenge = \(\) => \{ const offen = D\.eingaenge\.filter/);
  });

  it('die falschen Attrappen aus N-D-2 sind gerichtet', () => {
    // Die Akte einer fremden Person zeigt diese Person, nicht immer die eigene.
    expect(modul('users')).toContain('export const getUserByUid = (_firma: string, uid: string) => A(D.benutzer.find((b) => b.uid === uid) ?? null);');
    expect(modul('users')).not.toContain('getUserByUid = () => A(D.benutzer[0])');
    // Der Saldo der Zeiterfassung (D1-T4), der Materialstand der Akte, die Zahlen der Kundenliste, das Gespräch am Einsatz.
    expect(modul('zeitkonto')).toContain('export const zeitkontoSaldo = () => A({ saldoH: 12.5, hasConfig: true, daysWithoutEntry: 0 });');
    expect(modul('projects')).toContain('export const baustelleMaterialstand = () => A({ angefordert: 3,');
    expect(modul('customers')).toContain('export const kundenZuPruefenAnzahl = () => A({ adressePruefen: ');
    expect(modul('nachrichten')).toContain("export const kanalBaustelle = () => A('k-bau');");
    // Nebenbei gefunden: die Materialbereitschaft der Einsatzplanung stand als Ladefehler da.
    expect(modul('materialdeckung')).toContain('export const materialdeckung = () => A({ heute: D.HEUTE, listen: [],');
  });

  it('Fahrzeuglager, Papierkorb, Supportzugang und Annahmeseite haben ihre Form', () => {
    expect(modul('lagerorte')).toContain('export const listFahrzeuge = () => A(D.fahrzeuge);');
    expect(modul('lagerorte')).toContain('export const bestandAmOrt = () => A(D.fahrzeugBestand);');
    // Ein Abo gibt eine Aufräumfunktion zurück, kein Versprechen.
    expect(modul('lagerorte')).toContain('export const bestandBeobachten = () => () => {};');
    expect(modul('workSheets')).toContain('export const listVerworfeneScheine = () => A(D.verworfeneScheine);');
    expect(modul('quotes')).toContain('export const listVerworfeneAngebote = () => A(D.verworfeneAngebote);');
    expect(modul('support')).toContain('export const freigaben = () => A(D.supportFreigaben);');
    expect(modul('support')).toContain('export const istOffen = (f: { widerrufenAm?: number | null; giltBis: number }, jetzt = Date.now()) => !f.widerrufenAm && f.giltBis > jetzt;');
    expect(modul('angebotAnnahme')).toContain('export const annahmeAnfrage = () => A(D.annahmeAntwort());');
  });

  it('die Fehlertafel entsteht nur mit `?fall=fehlertafel` (die reine Rechnung wirft dann)', () => {
    expect(modul('zeitkonto')).toContain("if (D.FALL.has('fehlertafel')) throw new Error(");
    expect(modul('zeitkonto')).toMatch(/export const abschlussStand = [^\n]*\n {2}fehlertafel\(\);/);
  });

  it('bleibt gleich: Kalender, Rüstliste und Bestellvorschläge haben die Form wie vorher', () => {
    expect(modul('assignments')).toContain('export const beobachteEinsatzTage = SUB(new Map<string, number>());');
    expect(modul('einsatzMaterial')).toContain('export const getEinsatzMaterial = () => A(D.ruestlisten[0]);');
    expect(modul('materialdeckung')).toContain('export const bestellvorschlaege = () => A([]);');
    expect(modul('inventur')).toContain('export const inventurListen = () => A(D.inventurListen);');
  });
});

/*
  DIE FÄLLE DER VORSCHAU (Paket 8, `tools/vorschau/faelle.ts`): jeder Name
  steht in der README und wirkt irgendwo — sonst wäre die Liste eine
  Behauptung. Und die Beispieldaten tragen die Felder, die die Ansichten lesen.
*/
describe('Fälle und Beispieldaten der Vorschau (Paket 8)', () => {
  const quellen = ['tools/vorschau/AuthStub.tsx', 'tools/vorschau/sitzung.ts', 'tools/vorschau/main.tsx', 'tools/vorschau/daten.ts', 'tools/vorschau/stubs-erzeugen.mjs']
    .map((d) => readFileSync(d, 'utf8')).join('\n');
  const readme = readFileSync('tools/vorschau/README.md', 'utf8');

  it('jeder Fall steht in der README und wird ausgewertet', async () => {
    const { FAELLE } = await import('../../tools/vorschau/faelle');
    expect(FAELLE.length).toBeGreaterThanOrEqual(12);
    for (const f of FAELLE) {
      expect(readme, `README nennt ${f}`).toContain(`\`${f}\``);
      expect(quellen.includes(`fall('${f}')`) || quellen.includes(`FALL.has('${f}')`), `${f} wirkt`).toBe(true);
    }
  });

  it('Gegenprobe: ein erfundener Fall wirkt nirgends', () => {
    expect(quellen.includes("fall('gibt-es-nicht')")).toBe(false);
  });

  it('der Schein trägt den Namen unter `mitarbeiter`, wie die Ansicht ihn liest (D1-A18)', async () => {
    const { scheine } = await import('../../tools/vorschau/daten');
    const zeit = scheine[0].zeiten[0] as Record<string, unknown>;
    expect(zeit.mitarbeiter).toBe('Max Mustermann');
    expect(zeit).not.toHaveProperty('mitarbeiterName');
  });

  it('bleibt gleich: ohne Abfrageparameter bleiben Bestand und Betrieb wie bisher', async () => {
    const { firma, kunden, baustellen, benutzer, rechnungen } = await import('../../tools/vorschau/daten');
    expect([kunden.length, baustellen.length, benutzer.length, rechnungen.length]).toEqual([3, 3, 7, 3]);
    expect(firma).toMatchObject({ name: 'Perl Installationen GmbH', iban: 'AT12 3456 7890 1234 5678', wochenplanFuerAlle: true });
    expect(firma).not.toHaveProperty('rechnungsarten');
  });

  it('Papierkorb und Supportfreigabe sind ohne Fall leer — wie ein Betrieb, der nichts verworfen hat', async () => {
    const d = (await import('../../tools/vorschau/daten')) as Record<string, unknown>;
    expect(d.verworfeneScheine).toEqual([]);
    expect(d.verworfeneAngebote).toEqual([]);
    expect(d.supportFreigaben).toEqual([]);
  });

  it('die Beispieldatei des Kontoauszugs nennt die offenen Beispielrechnungen', () => {
    const csv = readFileSync('tools/vorschau/beispiele/kontoauszug.csv', 'utf8');
    expect(csv).toContain('2026-0232');
    expect(csv).toContain('2026-0231');
  });
});
