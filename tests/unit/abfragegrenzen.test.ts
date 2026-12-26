import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Die Wachstumsbremse.
 *
 * Gemessen an einem Bestand von zwanzig Monteuren und drei Jahren — 15.660
 * Zeiteinträgen — stand die Startseite nach 29,7 Sekunden. Ursache waren
 * Abfragen ohne jede Grenze: sie luden den gesamten Bestand des Betriebs, um
 * daraus im Browser ein paar Zeilen zu filtern. Zwölf solcher Abfragen gab
 * es, verteilt über acht Ansichten.
 *
 * Einzeln repariert kommen sie zurück. Eine Abfrage ohne Grenze zu schreiben
 * ist die naheliegende, bequeme Variante: sie ist kürzer, sie funktioniert im
 * Test mit dreißig Datensätzen tadellos, und sie fällt erst nach Jahren im
 * Echtbetrieb auf — bei dem Kunden, der die App am längsten benutzt.
 *
 * Deshalb prüft dieser Test die Datenschicht als Ganzes: JEDE Abfrage braucht
 * eine Grenze. Erlaubt sind drei Arten:
 *
 *   1. ein Zeitraum        — `where('date', '>=', …)`
 *   2. eine feste Obergrenze — `limit(n)`
 *   3. ein Gleichheitsfilter auf eine von Natur aus kleine Menge — etwa
 *      `status`, `userId` in Verbindung mit einem Datum, oder eine konkrete
 *      Baustellennummer
 *
 * Wer eine neue Abfrage ohne Grenze hinzufügt, bekommt hier einen Fehlschlag
 * mit dem Namen der Funktion — und muss sich entscheiden, statt es zu
 * übersehen.
 */

const DB_VERZEICHNIS = join(__dirname, '../../src/lib/db');

/** Abfragen, die bewusst ohne Zeit- oder Mengengrenze auskommen. */
const AUSNAHMEN: Record<string, string> = {
  // Die Belegschaft. Wächst mit Einstellungen, nicht mit der Zeit — ein
  // Betrieb mit zwanzig Monteuren hat auch nach zehn Jahren zwanzig Zeilen.
  listUsers: 'Belegschaft — wächst nicht mit der Zeit',
  // M7: Retouren, die auf die Annahme im Lager warten. Jede wird angenommen
  // oder gelöscht; es bleiben so viele, wie gerade unterwegs sind.
  subscribeWartendeRetouren: 'Wartende Retouren — jede wird angenommen oder gelöscht, wächst nicht mit der Zeit',
  /*
    LAGERORTE UND FAHRZEUGE (M04a): wie die Belegschaft ein Stamm des
    Betriebs — ein Fuhrpark von zwanzig Bussen hat auch nach zehn Jahren
    zwanzig Zeilen (stillgelegte bleiben, werden aber nicht mehr). Eine
    Grenze schnitte still einen Ort aus jeder Wahl.
  */
  // Z-8 (Paket 29): eine Arbeitsliste muss vollständig sein; jeder Antrag wird entschieden und fällt heraus.
  listOpenVacations: 'Offene Urlaubsanträge — jeder wird genehmigt oder abgelehnt, die Menge leert sich',
  listLagerorte: 'Orte des Betriebs — wachsen mit Lagern und Fahrzeugen, nicht mit der Zeit',
  listFahrzeuge: 'Fuhrpark — wächst mit den Fahrzeugen, nicht mit der Zeit',
  /*
    DER MATERIALSTAMM STAND HIER — ZU UNRECHT.

    Die Begründung lautete „ein Katalog, den der Betrieb selbst pflegt; er
    wächst mit dem Sortiment, nicht mit dem Betrieb". Das stimmt genau so
    lange, wie er von Hand gepflegt wird. Ein Datanorm-Import bringt 50.000
    bis 500.000 Artikel auf einmal — und dann laden sechs Ansichten den
    ganzen Bestand, vier davon als Live-Abo.

    Die Ausnahme ist am 09.09.2026 entfallen. Beide Abfragen tragen jetzt
    eine Obergrenze; wo sie greift, sagt es die Ansicht (siehe
    `lib/katalogGrenze.ts`).
  */
  /*
    Die Pläne hängen an den Baustellen, nach denen gefragt wird — und gefragt
    wird nur nach denen, die gerade auf dem Schirm stehen. Eine Mengengrenze
    schnitte still ab: der zwanzigste Plan einer Baustelle fehlte, ohne dass
    es jemand merkt. Die Abfrage blättert stattdessen vollständig.
  */
  listMahnungenZuRechnungen: 'Begrenzt durch die genannten Rechnungen — wenige Mahnungen je Rechnung, eine fehlende rechnete zu wenig Mahnkosten',
  listDokumente: 'Begrenzt durch die Baustellen auf dem Schirm — eine Handvoll je Baustelle',
  /*
    DIE ARTIKEL IM REGAL, NICHT DER KATALOG (Analyse 09.10.2026). Die
    Startseite sucht darunter die knappen; mit der Katalog-Grenze fehlten sie
    still, sobald ein Großhandelskatalog eingespielt ist. Ein Import führt
    nichts im Lager — `lagerartikel` entsteht erst mit Bestand —, die Menge
    wächst also mit dem Regal und nicht mit Zeit oder Katalog.
  */
  listLagerartikel: 'Die im Lager geführten Artikel — wächst mit dem Regal, nicht mit dem Katalog',
  /*
    DIE AUSFÜHRUNGEN EINER ANLAGE (17 G): gefragt wird nach genau einer
    Wartung, und die wächst um eine Zeile je Ausführung — eine bis zwölf im
    Jahr. Eine Grenze schnitte die ältesten still ab, und gerade die will
    sehen, wer die Geschichte der Anlage aufmacht.
  */
  listAusfuehrungen: 'Eine Anlage — eine Zeile je Ausführung, höchstens zwölf im Jahr',
  /*
    DER VERLAUF EINER BUCHUNG (E50): eine Zeile je Anlegen, Ändern, Löschen
    dieser einen Buchung. Eine Grenze schnitte genau die ersten Zeilen ab —
    das, was ursprünglich gebucht war.
  */
  listVerlaufEintrag: 'Eine Buchung — eine Zeile je Änderung an ihr',
  /*
    DIE TOPS UND BETEILIGTEN EINER LIEGENSCHAFT (M02c): gefragt wird nach
    genau einem Haus, und die Menge wächst mit seinen Wohnungen bzw. mit den
    Mieterwechseln darin, nicht mit dem Betrieb. Eine Grenze schnitte still
    ein Top aus der Wahl einer Baustelle oder einen Eigentümer aus der Akte;
    die Abfrage blättert stattdessen vollständig.
  */
  listTops: 'Ein Haus — eine Zeile je Wohnung bzw. Einheit',
  listBeteiligte: 'Ein Haus — die Beteiligten dieser Liegenschaft und ihrer Tops',
  /*
    DIE FREIEN ZEITFELDER (M06b): die Definitionen sind ein Stamm wie die
    Fahrzeuge — sie wachsen mit den Angaben, die ein Betrieb wissen will,
    nicht mit der Zeit (ein beendetes Feld bleibt, kommt aber nicht wieder).
    Eine Grenze schnitte den Namen eines Felds ab, an dem noch Werte hängen.
    Die Fassungen werden nur nach Nummer geholt — die der Buchungen auf dem
    Schirm, also höchstens so viele, wie dort vorkommen.
  */
  listZeitfeldDefinitionen: 'Felder des Betriebs — wachsen mit den Angaben, nicht mit der Zeit',
  listZeitfeldFassungen: 'Nur die Fassungen der Buchungen auf dem Schirm, über ihre Nummer',
  /*
    DIE ANGENOMMENEN ANGEBOTE EINER BAUSTELLE (Durchsicht 23.11.2026, A-4):
    Hauptauftrag und Nachträge einer Baustelle — so viele, wie sie Aufträge
    hat. Eine Grenze schnitte still einen angenommenen Nachtrag aus der
    Pauschalrechnung; die Abfrage blättert vollständig.
  */
  listAngenommeneFuerProjekt: 'Eine Baustelle — ihre angenommenen Angebote (Hauptauftrag und Nachträge)',
  /*
    GROSSHÄNDLER UND OFFENE EIGENE POSTEN (Paket 28, 25.12.2026): beide hatten
    eine Grenze (200 und 500), von der die Ansicht nichts sagte. Der Stamm
    wächst mit den Lieferanten; ein Posten fällt mit der Lieferung heraus.
  */
  listGrosshaendler: 'Lieferanten des Betriebs — wachsen mit ihnen, nicht mit der Zeit',
  listLagerPosten: 'Offene eigene Posten der Einkaufsliste — Geliefertes fällt heraus',
  /*
    `subscribePrefs` STAND HIER BIS ZUM 19.09. und ist ersatzlos gefallen.

    Die Firestore-Fassung hörte mit `onSnapshot` auf ein Dokument — der
    Wächter sah das `onSnapshot(` und verlangte eine Grenze, obwohl es um
    genau eine Zeile ging. Die Postgres-Fassung ruft `getPrefs`, und das holt
    mit `.maybeSingle()` genau eine Zeile: der Wächter erkennt das von selbst
    und braucht die Ausnahme nicht mehr.

    Eine Regel, die trägt, statt einer Liste, die jemand pflegt.
  */
};

/**
 * Abfragen, bei denen ein Statusfilter NICHT als Grenze zählt.
 *
 * „Wächst nicht mit der ZEIT" ist nicht dasselbe wie „ist begrenzt". Die Zahl
 * der laufenden Baustellen wächst nicht mit der Historie — abgeschlossene
 * fallen heraus —, wohl aber mit dem Betrieb, und sie wird nie wieder
 * kleiner. Genau deshalb ging `listActiveProjects` jahrelang als begrenzt
 * durch, obwohl sie es nicht war.
 *
 * Wo das Ergebnis an einem AUSWAHLFELD hängt, wiegt das doppelt: dort sieht
 * eine abgeschnittene Liste vollständig aus, egal wie viel fehlt.
 */
const STATUS_REICHT_NICHT: Record<string, string> = {
  listActiveProjects: 'Hängt an der Baustellenauswahl beim Buchen — dort darf nichts fehlen',
};

/** Muster, die eine Grenze belegen. */
const GRENZ_MUSTER = [
  /limit\(/,
  /*
   * DIESELBE GRENZE, IN DER SPRACHE DER POSTGRES-SCHICHT.
   *
   * Mit dem Umzug wandert eine Abfrage von `limit(50)` nach `grenze: 50`.
   * Ohne diese Zeilen fiele der Wächter bei jedem umgestellten Modul um —
   * und die naheliegende „Lösung" wäre, das Modul auszunehmen. Dann wäre er
   * am Ende des Umzugs blind, ohne dass es jemand gemerkt hätte.
   */
  /grenze:/,
  /*
    Die Kennung der Baustelle ist dieselbe Grenze wie ihre Nummer: gefragt
    wird nach den Baustellen auf dem Schirm (Nachkalkulation, höchstens 25 —
    `listQuotesForProjects`, 04.11.2026).
  */
  /\{ art: 'in', feld: '(id|projectNumber|projectId|status)'/,
  /*
    DER ZAHLUNGSSTAND IST DIESELBE ART GRENZE WIE DER STATUS, nur heisst das
    Feld an der Rechnung anders. Offene Forderungen sind der Ausnahmezustand
    und nicht der Bestand: wird diese Liste lang, hat der Betrieb ein anderes
    Problem als die Ladezeit. In der Firestore-Fassung war dasselbe über
    `where('paymentStatus', …)` gedeckt.
  */
  /\{ art: 'in', feld: 'paymentStatus'/,
  /\{ art: 'gleich', feld: '(date|datum|customerId|projectNumber|userId)'/,
  // Die Mahnungen EINER Rechnung (10.10.2026): höchstens drei Stufen.
  /\{ art: 'gleich', feld: 'invoiceId'/,
  // Angebots- und Mahndatum (Belegarchiv, 10.10.2026): derselbe Zeitraum wie
  // beim Rechnungsdatum, und ebenso wäre eine Obergrenze dort ein stilles Loch.
  // Ebenso das Ende einer Bankgarantie (Startseite, 10.10.2026): ±30 Tage.
  /\{ art: 'ab', feld: '(date|datum|invoiceDate|monat|quoteDate|gemahntAm|ruecklassGarantieBis)'/,
  /\{ art: 'enthaelt', feld: 'assignedEmployees'/,
  /where\(\s*'date'\s*,\s*'>=?'/,
  /where\(\s*'date'\s*,\s*'=='/,
  // Das RECHNUNGSdatum ist dieselbe Art Grenze wie `date`, nur heisst das
  // Feld auf der Rechnung anders. Der Buchhaltungs-Export holt darüber
  // seinen Zeitraum — der Zeitraum IST seine Grenze, und ein `limit` wäre
  // dort sogar schädlich: ein Journal, das stillschweigend bei tausend
  // Rechnungen aufhört, ist genau der Fehler, den diese Abfrage behebt.
  /where\(\s*'invoiceDate'\s*,\s*'>=?'/,
  // Monatsbilanzen sind ueber einen Monatsbereich begrenzt — dieselbe Art
  // Grenze wie ein Datumsbereich, nur eine Stufe groeber.
  /where\(\s*'monat'\s*,\s*'>=?'/,
  /where\(\s*'status'\s*,/,
  /where\(\s*'paymentStatus'\s*,/,
  /where\(\s*'projectNumber'\s*,/,
  /where\(\s*'assignedEmployees'\s*,/,
  // Eine `in`-Abfrage auf die Dokument-Id ist von Firestore selbst auf
  // hoechstens 30 Werte begrenzt — enger geht es nicht.
  /where\(\s*'__name__'\s*,\s*'in'/,
];

interface Abfrage {
  datei: string;
  name: string;
  koerper: string;
}

/** Alle exportierten Funktionen der Datenschicht, die Firestore lesen. */
function sammleAbfragen(): Abfrage[] {
  const raus: Abfrage[] = [];
  /*
   * DER WÄCHTER FOLGT DEM CODE.
   *
   * Beim Umzug lag dieselbe Abfrage eine Zeit lang mal in `db/x.ts`, mal in
   * `db/fs/x.ts` und mal in `db/pg/x.ts`. Ein Wächter, der nur das obere
   * Verzeichnis kannte, fand danach weniger Abfragen als vorher und meldete
   * trotzdem grün: von 46 Prüfungen blieben 40 übrig, ohne dass eine einzige
   * rot wurde.
   *
   * Deshalb wird auch die ANZAHL geprüft (siehe unten): ein Wächter, der
   * still weniger bewacht, ist schlimmer als keiner.
   */
  const verzeichnisse = [DB_VERZEICHNIS, join(DB_VERZEICHNIS, 'pg')];
  const dateien: Array<{ datei: string; pfad: string }> = [];
  for (const v of verzeichnisse) {
    let inhalt: string[];
    try {
      inhalt = readdirSync(v).filter((f) => f.endsWith('.ts'));
    } catch {
      continue; // fs/ und pg/ gibt es erst, sobald das erste Modul umzieht
    }
    const zweig = v === DB_VERZEICHNIS ? '' : `${v.split('/').pop()}/`;
    for (const d of inhalt) dateien.push({ datei: `${zweig}${d}`, pfad: join(v, d) });
  }

  for (const { datei, pfad } of dateien) {
    // core.ts und kern.ts halten die Bausteine selbst — dort steht die Grenze
    // naturgemäß nicht, sie wird von den Aufrufern mitgegeben.
    if (datei === 'core.ts' || datei === 'pg/kern.ts') continue;
    // Die Weichen reichen nur weiter; die Abfrage steht in pg/.
    if (/from '\.\/pg\//.test(readFileSync(pfad, 'utf8'))) continue;
    const text = readFileSync(pfad, 'utf8');

    const muster = /export\s+(?:async\s+)?function\s+(\w+)\s*\(/g;
    let treffer: RegExpExecArray | null;
    while ((treffer = muster.exec(text))) {
      const name = treffer[1];
      // Nur Lesezugriffe: Schreiben trifft immer genau ein Dokument.
      if (!/^(list|subscribe|get|find)/.test(name)) continue;

      // Körper bis zur nächsten Export-Zeile oder zum Dateiende.
      const ab = treffer.index;
      const naechster = text.indexOf('\nexport ', ab + 1);
      const koerper = text.slice(ab, naechster === -1 ? text.length : naechster);
      // Nur was tatsächlich MEHRERE Dokumente abfragt. Ein `getDoc(doc(…))`
      // holt genau eines und kann per Definition nicht wachsen — es hier
      // namentlich auszunehmen wäre eine Liste, die jemand pflegen muss.
      // Dieselbe Frage in der Sprache der Postgres-Schicht: `abfragen(…)`
      // und `abonnieren(…)` holen mehrere Zeilen, ein `.single()` genau eine.
      //
      // DIE ECKIGE KLAMMER IST DER PUNKT. Die Aufrufe stehen fast immer mit
      // Typangabe da — `abfragen<Assignment>(…)` —, und ein Muster, das ein
      // `(` unmittelbar nach dem Namen verlangte, ging daran vorbei. So
      // blieben fünfundzwanzig Postgres-Abfragen unbewacht, während der Test
      // grün meldete und sogar bestätigte, er finde etwas in `pg/`.
      const mehrere = /queryTenant|subscribeTenant|getDocs\(|onSnapshot\(|abfragen[<(]|abonnieren[<(]|\.select\(/.test(koerper);
      if (!mehrere) continue;
      /*
        `.single()` und `.maybeSingle()` holen GENAU EINE Zeile — das ist die
        Entsprechung zu `getDoc(doc(…))` und kann per Definition nicht mit dem
        Bestand wachsen. Sie tragen trotzdem ein `.select(`, und ohne diese
        Zeile verlangte der Wächter eine Grenze für einen Einzelzugriff. Die
        einzige Antwort darauf wäre eine Ausnahmeliste gewesen — also eine
        Liste, die jemand pflegen muss, statt einer Regel, die trägt.

        Steht daneben ein echter Mehrzeilen-Aufruf, zählt der: eine Funktion,
        die erst eine Zeile holt und dann eine Liste, braucht ihre Grenze.
      */
      const nurEine = /\.(maybe)?[Ss]ingle\(/.test(koerper)
        && !/queryTenant|subscribeTenant|getDocs\(|onSnapshot\(|abfragen[<(]|abonnieren[<(]/.test(koerper);
      if (nurEine) continue;
      raus.push({ datei, name, koerper });
    }
  }
  return raus;
}

describe('Abfragegrenzen in der Datenschicht', () => {
  const abfragen = sammleAbfragen();

  it('findet die Abfragen überhaupt', () => {
    // Schutz gegen einen stillschweigend wirkungslosen Test: greift das
    // Muster nicht mehr, prüfte er nichts und bliebe trotzdem grün.
    expect(abfragen.length).toBeGreaterThan(10);
  });

  it.each(sammleAbfragen().map((a) => [a.name, a] as const))(
    '%s hat eine Grenze',
    (name, abfrage) => {
      if (AUSNAHMEN[name]) {
        expect(AUSNAHMEN[name]).toBeTruthy();
        return;
      }
      const muster = STATUS_REICHT_NICHT[name]
        ? GRENZ_MUSTER.filter((m) => !/'status'/.test(m.source))
        : GRENZ_MUSTER;
      const begrenzt = muster.some((m) => m.test(abfrage.koerper));
      expect(
        begrenzt,
        `${abfrage.datei}: ${name}() fragt Firestore ohne Grenze ab.\n` +
          `Ohne Zeitraum, ohne limit() und ohne begrenzenden Gleichheitsfilter wächst diese\n` +
          `Abfrage mit dem Bestand des Betriebs — sie ist bei dreißig Datensätzen schnell und\n` +
          `nach fünf Jahren unbenutzbar. Entweder eine Grenze ergänzen oder, wenn die Menge\n` +
          `wirklich von Natur aus klein bleibt, mit Begründung in AUSNAHMEN eintragen.`,
      ).toBe(true);
    },
  );

  it('führt keine Ausnahmen für Abfragen, die es nicht mehr gibt', () => {
    // Eine Ausnahme, deren Funktion verschwunden ist, verdeckt sonst später
    // eine gleichnamige neue Abfrage.
    const namen = new Set(abfragen.map((a) => a.name));
    const verwaist = Object.keys(AUSNAHMEN).filter((n) => !namen.has(n));
    expect(verwaist).toEqual([]);
  });
});

/**
 * Der Wächter über den Wächter.
 *
 * Diese Datei erzeugt eine Prüfung je gefundener Abfrage. Findet sie keine
 * mehr — weil der Code umgezogen ist, weil ein Muster nicht mehr passt, weil
 * jemand ein Verzeichnis übersehen hat —, dann meldet sie GRÜN und bewacht
 * nichts. Genau das ist beim Umzug des ersten Moduls passiert: von 46
 * Prüfungen blieben 40, und keine einzige wurde rot.
 *
 * Die Zahl unten ist deshalb Teil der Zusage. Sie darf steigen; sinkt sie,
 * muss jemand hinsehen und sie bewusst nachziehen.
 */
const MINDESTENS = 46;

/*
  AM 19.09.2026 FIEL SIE VON 93 AUF 46, und das ist der eine Fall, in dem das
  richtig ist: der Firestore-Zweig ist abgebaut. Nachgerechnet, nicht
  angenommen — vor dem Abbau fand der Wächter 50 Abfragen in `fs/` und 47 in
  `pg/`; dazu ist `findProjectsByNumber` entfallen, weil die Serversuche sie
  überflüssig gemacht hat. 47 − 1 = 46. Jede einzelne der verschwundenen
  Abfragen ist damit benannt.

  Am 12.09.2026 sprang die Zahl von 49 auf 74 — ohne dass eine einzige
  Abfrage hinzugekommen wäre. Das Muster für die Postgres-Schicht verlangte
  eine Klammer unmittelbar hinter `abfragen`, die Aufrufe tragen aber fast
  alle eine Typangabe (`abfragen<Assignment>(…)`). Fünfundzwanzig Abfragen
  waren damit unbewacht, und der Test meldete grün.

  Die Lehre steht schon im Kopf dieser Datei und hat sich wiederholt: ein
  Wächter, der still weniger bewacht, ist schlimmer als keiner. Deshalb ist
  die Zahl Teil der Zusage — sie darf steigen, aber nie unbemerkt sinken.
*/

describe('Der Wächter bewacht noch, was er bewachen soll', () => {
  it(`findet mindestens ${MINDESTENS} Abfragen`, () => {
    expect(sammleAbfragen().length).toBeGreaterThanOrEqual(MINDESTENS);
  });

  it('findet sie über die ganze Breite der Datenschicht', () => {
    /*
      BIS ZUM 19.09. STAND HIER „in fs/ UND in pg/" — die Zahl oben wäre sonst
      auch dann erfüllt gewesen, wenn eine ganze Seite fehlte, solange die
      andere genug liefert. Mit dem Abbau von Firestore gibt es nur noch eine
      Seite, und dieselbe Gefahr besteht weiter: ein Muster, das nur noch in
      einer Datei greift, käme bei achtzehn Modulen nie auf die Zahl — aber
      ein Muster, das in zwei greift, womöglich schon.

      Geprüft wird deshalb die STREUUNG: die Abfragen müssen aus vielen
      Modulen kommen, nicht aus wenigen.
    */
    const dateien = new Set(sammleAbfragen().map((a) => a.datei));
    expect(dateien.size).toBeGreaterThanOrEqual(15);
    expect([...dateien].every((d) => d.startsWith('pg/'))).toBe(true);
  });
});
