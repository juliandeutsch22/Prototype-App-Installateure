/**
 * Kunden aus einer CSV-Datei lesen — der Probelauf vor der Übernahme.
 *
 * WOHER DIE DATEIEN KOMMEN. Aus dem Altprogramm des Betriebs, aus Outlook oder
 * aus einer Excel-Liste, die über Jahre gewachsen ist. Das heisst: Strichpunkt
 * statt Komma (Excel in Österreich), Windows-1252 statt UTF-8, Spaltennamen
 * nach Laune („Firma", „Name 1", „PLZ", „Ort", „Tel.", „Handy"), und Felder mit
 * Zeilenumbruch in Anführungszeichen.
 *
 * WAS DIESER TEIL NICHT TUT: stillschweigend reparieren. Eine Zeile ohne
 * Namen, eine E-Mail-Adresse ohne @, eine UID in falscher Form, derselbe Kunde
 * zweimal in der Datei — jede davon steht im Probelauf mit Zeile und Grund und
 * wird nicht übernommen. Wer die Datei korrigiert und neu einliest, bekommt
 * sie. Eine erfundene Korrektur fiele erst auf, wenn die Rechnung an die
 * falsche Adresse geht.
 */
import type { NewCustomer } from '@/lib/db/customers';
import { konditionenFehler, type KundenKonditionen } from '@/lib/kundenKonditionen';
import { uidFehler } from '@/lib/uid';
import { leseZahl } from '@/lib/zahl';

/** Schutz vor einer falschen Datei; ein größerer Kundenstamm kommt in mehreren Dateien, die Meldung sagt es. */
export const HOECHSTENS = 5000;

type Feld =
  | 'firma' | 'name' | 'vorname' | 'nachname' | 'ansprechpartner'
  | 'adresse' | 'strasse' | 'hausnummer' | 'plz' | 'ort' | 'land'
  | 'telefon' | 'email' | 'uid' | 'notiz' | 'kundennummer' | 'kundenart'
  | KonditionsFeld;

/** Zahlungsziel, Skonto und Nachlass (G-11) heißen in der Datei wie am Kunden. */
type KonditionsFeld = keyof KundenKonditionen;

/**
 * Welche Spaltennamen was bedeuten — verglichen ohne Gross-/Kleinschreibung,
 * Satzzeichen und Leerraum, „ß" als „ss".
 */
const NAMEN: Record<Feld, string[]> = {
  firma: ['firma', 'firmenname', 'unternehmen', 'firmierung'],
  name: ['name', 'name1', 'kunde', 'kundenname', 'bezeichnung', 'kundenbezeichnung'],
  vorname: ['vorname'],
  nachname: ['nachname', 'familienname', 'zuname'],
  ansprechpartner: ['ansprechpartner', 'ansprechperson', 'kontakt', 'kontaktperson', 'name2'],
  adresse: ['adresse', 'anschrift', 'rechnungsadresse'],
  strasse: ['strasse', 'str', 'strasseundhausnummer', 'strassehausnummer'],
  hausnummer: ['hausnummer', 'hausnr'],
  plz: ['plz', 'postleitzahl'],
  ort: ['ort', 'stadt', 'gemeinde', 'wohnort'],
  land: ['land', 'staat'],
  telefon: ['telefon', 'tel', 'telefonnummer', 'telefon1', 'telefon2', 'mobil', 'handy', 'mobiltelefon', 'phone'],
  email: ['email', 'mail', 'emailadresse'],
  uid: ['uid', 'uidnr', 'uidnummer', 'ustid', 'ustidnr', 'umsatzsteuerid'],
  notiz: ['notiz', 'notizen', 'bemerkung', 'bemerkungen', 'anmerkung', 'info'],
  kundennummer: ['kundennummer', 'kundennr', 'kdnr'],
  // A12: die Kundenart entscheidet über Zinsen und Mahnspesen — ohne sie stand jeder Import unter „prüfen“.
  kundenart: ['kundenart', 'kundentyp', 'kundengruppe'],
  zahlungszielTage: ['zahlungsziel', 'zahlungszieltage', 'zahlungszielintagen', 'zahlungsfrist', 'zahlungsfristtage', 'nettotage', 'tagenetto', 'ziel', 'zieltage'],
  skontoProzent: ['skonto', 'skontoprozent', 'skontoinprozent', 'skontosatz', 'skonto1', 'skontoprozent1'],
  skontoTage: ['skontotage', 'skontofrist', 'skontofristtage', 'skontofristintagen', 'skontotage1', 'tageskonto'],
  nachlassProzent: ['nachlass', 'nachlassprozent', 'nachlassinprozent', 'rabatt', 'rabattprozent', 'rabattinprozent', 'rabattsatz', 'kundenrabatt'],
  nachlassBezeichnung: ['nachlassbezeichnung', 'rabattbezeichnung', 'nachlasstext', 'rabatttext'],
};

/**
 * DIE KUNDENART AUS DER DATEI (Durchsicht 15.11.2026, A12). Vorher übernahm
 * der Import keine: 800 eingelesene Kunden standen alle unter „Kundenart
 * prüfen“ und mussten einzeln geöffnet werden, bevor Rechnung und Mahnung
 * gingen. Ein Wert, der keiner der beiden ist, wird nicht geraten — die Zeile
 * steht dann im Probelauf.
 */
const ARTEN: Record<string, 'privat' | 'unternehmen'> = {
  privat: 'privat', privatkunde: 'privat', privatperson: 'privat', verbraucher: 'privat', konsument: 'privat', b2c: 'privat',
  unternehmen: 'unternehmen', firma: 'unternehmen', firmenkunde: 'unternehmen', gewerbe: 'unternehmen',
  geschaeftskunde: 'unternehmen', geschäftskunde: 'unternehmen', unternehmer: 'unternehmen', b2b: 'unternehmen',
};
export function leseKundenart(wert: string | undefined): 'privat' | 'unternehmen' | null | 'unbekannt' {
  if (!wert?.trim()) return null;
  return ARTEN[spaltenSchluessel(wert)] ?? 'unbekannt';
}

/** Einheiten, die in der Zelle neben der Zahl stehen dürfen: „30 Tage“, „3 %“. */
const EINHEIT = { tage: /(\d)\s*(?:tagen?|tg\.?|d)$/i, prozent: /(\d)\s*(?:%|prozent)$/i };

/**
 * ZAHLUNGSZIEL, SKONTO UND NACHLASS AUS DER DATEI (G-11). Gelesen wie im
 * Formular: Komma oder Punkt, dieselben Grenzen, dieselben Sätze bei einem
 * Fehler. Eine leere Zelle heißt „wie der Betrieb“.
 *
 * EINE NULL, DIE NICHTS SAGT, IST KEIN FEHLER: Altprogramme schreiben „0“, wo
 * nichts vereinbart ist. Ein Nachlass von 0 ist keiner, und eine Skontofrist
 * von 0 ohne Satz ebenso. Ein Skonto von 0 % bleibt dagegen stehen — das
 * heißt am Kunden „bekommt keinen“.
 */
function leseKonditionen(eins: (feld: KonditionsFeld) => string | undefined): KundenKonditionen | string {
  let fehler: string | null = null;
  const zahl = (feld: KonditionsFeld, name: string, einheit: RegExp, stellen?: number): number | null => {
    const g = leseZahl(eins(feld)?.replace(einheit, '$1'), { stellen });
    if (g.fehler) fehler ??= `${name}: ${g.fehler}`;
    return g.wert;
  };
  const skonto = zahl('skontoProzent', 'Skonto', EINHEIT.prozent, 2);
  const frist = zahl('skontoTage', 'Skontofrist', EINHEIT.tage);
  const k: KundenKonditionen = {
    zahlungszielTage: zahl('zahlungszielTage', 'Zahlungsziel', EINHEIT.tage),
    skontoProzent: skonto,
    skontoTage: frist === 0 && !skonto ? null : frist,
    nachlassProzent: zahl('nachlassProzent', 'Nachlass', EINHEIT.prozent, 2) || null,
    nachlassBezeichnung: eins('nachlassBezeichnung') ?? null,
  };
  if ((k.nachlassBezeichnung?.length ?? 0) > 80) fehler ??= 'Die Bezeichnung des Nachlasses hat höchstens 80 Zeichen.';
  fehler ??= konditionenFehler(k);
  if (fehler) return fehler;
  // Nur, was die Datei nennt: ein Kunde ohne Angabe bleibt „wie der Betrieb“.
  return Object.fromEntries(Object.entries(k).filter(([, v]) => v !== null));
}

const FELD_VON = new Map<string, Feld>(
  (Object.entries(NAMEN) as [Feld, string[]][]).flatMap(([feld, namen]) =>
    namen.map((n) => [n, feld] as [string, Feld]),
  ),
);

export function spaltenSchluessel(kopf: string): string {
  return kopf.toLowerCase().replace(/ß/g, 'ss').replace(/[^a-z0-9äöü]/g, '');
}

/** Wie in der Kundenliste: Gross-/Kleinschreibung und Leerraum zählen nicht. */
export function namensSchluessel(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * CSV in Zeilen und Zellen — mit Anführungszeichen, verdoppelten
 * Anführungszeichen und Zeilenumbrüchen innerhalb eines Feldes.
 *
 * Das Trennzeichen wird an der KOPFZEILE abgelesen: das häufigste von
 * Strichpunkt, Komma und Tabulator ausserhalb von Anführungszeichen. Excel in
 * Österreich speichert mit Strichpunkt, fast alles andere mit Komma.
 */
export function liesCsv(text: string): string[][] {
  const t = text.replace(/^\uFEFF/, '');
  const trenner = erkenneTrenner(t);
  const zeilen: string[][] = [];
  let zeile: string[] = [];
  let feld = '';
  let inAnf = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inAnf) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          feld += '"';
          i += 1;
        } else {
          inAnf = false;
        }
      } else {
        feld += c;
      }
      continue;
    }
    if (c === '"' && feld === '') {
      inAnf = true;
    } else if (c === trenner) {
      zeile.push(feld);
      feld = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i += 1;
      zeile.push(feld);
      zeilen.push(zeile);
      zeile = [];
      feld = '';
    } else {
      feld += c;
    }
  }
  if (feld !== '' || zeile.length > 0) {
    zeile.push(feld);
    zeilen.push(zeile);
  }
  return zeilen;
}

function erkenneTrenner(text: string): string {
  let kopf = '';
  let inAnf = false;
  for (const c of text) {
    if (c === '"') inAnf = !inAnf;
    if (!inAnf && (c === '\n' || c === '\r')) break;
    if (!inAnf) kopf += c;
  }
  const zahl = (z: string) => kopf.split(z).length - 1;
  const kandidaten: [string, number][] = [[';', zahl(';')], [',', zahl(',')], ['\t', zahl('\t')]];
  kandidaten.sort((a, b) => b[1] - a[1]);
  return kandidaten[0][1] > 0 ? kandidaten[0][0] : ';';
}

export interface ProbeFehler {
  zeile: number;
  grund: string;
  inhalt: string;
}

export interface KundenProbelauf {
  /** Welche Spalte wofür genommen wird — in der Reihenfolge der Datei. */
  erkannt: { spalte: string; feld: Feld }[];
  /** Spalten, mit denen nichts geschieht. Sie stehen da, damit niemand glaubt, sie seien übernommen. */
  ignoriert: string[];
  kunden: { zeile: number; kunde: NewCustomer }[];
  fehler: ProbeFehler[];
}

const EMAIL = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;
const INLAND = new Set(['österreich', 'oesterreich', 'austria', 'at', 'aut', 'a']);

const verbinde = (teile: (string | undefined)[], mit = ' ') =>
  teile.map((x) => x?.trim() ?? '').filter(Boolean).join(mit);

/**
 * Aus den Zeilen einer Datei den Probelauf machen.
 *
 * Die erste Zeile ist die Kopfzeile. Ohne eine Spalte, aus der ein Name
 * entsteht (Firma, Name, Nachname), gibt es nichts zu übernehmen — dann
 * scheitert der ganze Lauf mit dieser Auskunft, statt fünfhundert Zeilen
 * „ohne Namen" zu melden.
 */
export function pruefeKunden(zeilen: string[][]): KundenProbelauf {
  const [kopf, ...daten] = zeilen;
  if (!kopf || kopf.every((z) => z.trim() === '')) {
    throw new Error('Die Datei ist leer.');
  }

  const erkannt: KundenProbelauf['erkannt'] = [];
  const ignoriert: string[] = [];
  const spalten: (Feld | null)[] = kopf.map((k) => {
    const feld = FELD_VON.get(spaltenSchluessel(k)) ?? null;
    if (feld) erkannt.push({ spalte: k.trim(), feld });
    else if (k.trim()) ignoriert.push(k.trim());
    return feld;
  });
  if (!spalten.some((f) => f === 'firma' || f === 'name' || f === 'nachname')) {
    throw new Error(
      'In der ersten Zeile steht keine Spalte für den Namen — erwartet wird etwa „Name“, „Firma“ oder „Nachname“.',
    );
  }

  const befuellt = daten.filter((z) => z.some((x) => x.trim() !== '')).length;
  if (befuellt > HOECHSTENS) {
    throw new Error(`Die Datei hat ${befuellt} Zeilen — höchstens ${HOECHSTENS} auf einmal. Bitte auf mehrere Dateien aufteilen.`);
  }

  const kunden: KundenProbelauf['kunden'] = [];
  const fehler: ProbeFehler[] = [];
  const gesehen = new Map<string, number>();

  daten.forEach((werte, i) => {
    // Zeile 1 ist die Kopfzeile — so zählt auch Excel.
    const nr = i + 2;
    if (werte.every((x) => x.trim() === '')) return;

    const alle = (feld: Feld) =>
      spalten.flatMap((f, j) => (f === feld && werte[j]?.trim() ? [werte[j].trim()] : []));
    const eins = (feld: Feld) => alle(feld)[0];
    const inhalt = werte.map((x) => x.trim()).filter(Boolean).join(' · ').slice(0, 200);
    const falsch = (grund: string) => fehler.push({ zeile: nr, grund, inhalt });

    const firma = eins('firma');
    const vorname = eins('vorname');
    const nachname = eins('nachname');
    const nameSpalte = eins('name');
    let name: string;
    let person: string | undefined;
    if (firma) {
      name = firma;
      person = verbinde([vorname, nachname ?? nameSpalte]) || undefined;
    } else if (nachname || (vorname && nameSpalte)) {
      name = verbinde([vorname, nachname ?? nameSpalte]);
    } else {
      name = nameSpalte ?? '';
    }
    if (!name) {
      falsch('Kein Name');
      return;
    }

    const email = eins('email');
    if (email && !EMAIL.test(email)) {
      falsch(`E-Mail-Adresse „${email}“ ist ungültig`);
      return;
    }
    const uidRoh = eins('uid');
    const uid = uidRoh?.replace(/\s/g, '').toUpperCase();
    const uidFalsch = uid ? uidFehler(uid) : null;
    if (uidFalsch) {
      falsch(`„${uidRoh}“: ${uidFalsch}`);
      return;
    }

    const schluessel = namensSchluessel(name);
    const erste = gesehen.get(schluessel);
    if (erste !== undefined) {
      falsch(`„${name}“ steht schon in Zeile ${erste}`);
      return;
    }
    gesehen.set(schluessel, nr);

    const land = eins('land');
    const adresse =
      eins('adresse') ??
      (verbinde(
        [
          verbinde([eins('strasse'), eins('hausnummer')]),
          verbinde([eins('plz'), eins('ort')]),
          land && !INLAND.has(land.toLowerCase()) ? land : undefined,
        ],
        ', ',
      ) || undefined);
    /*
      A12: die Kundennummer in ihr Feld (seit M12 gibt es eins), nicht als
      Satz in die Notiz. Ist sie im Betrieb schon vergeben, legt die
      Datenbank sie in die Notiz — eine doppelte Nummer bräche den Import.
    */
    const kundennummer = eins('kundennummer');
    const notiz = verbinde(alle('notiz'), '\n');
    const artRoh = eins('kundenart');
    const art = leseKundenart(artRoh);
    if (art === 'unbekannt') {
      falsch(`Kundenart „${artRoh}“ ist weder privat noch Unternehmen`);
      return;
    }
    const konditionen = leseKonditionen(eins);
    if (typeof konditionen === 'string') {
      falsch(konditionen);
      return;
    }

    kunden.push({
      zeile: nr,
      kunde: {
        name,
        address: adresse ?? '',
        contactName: eins('ansprechpartner') ?? person ?? '',
        contactPhone: [...new Set(alle('telefon'))].join(' / '),
        email: email ?? '',
        vatId: uid ?? '',
        notes: notiz,
        active: true,
        // Mit UID ist es ein Unternehmen; sonst gilt, was die Datei sagt, oder es bleibt offen (die Übernahme kann es für alle setzen).
        kundenart: art ?? (uid ? 'unternehmen' : null),
        ...(kundennummer ? { kundennummer } : {}),
        // Die Anschrift auch in ihren Teilen — die Prüfung der Anschrift (M12) liest sie von dort.
        ...(eins('strasse') ? { strasse: verbinde([eins('strasse'), eins('hausnummer')]) } : {}),
        ...(eins('plz') ? { plz: eins('plz') } : {}),
        ...(eins('ort') ? { ort: eins('ort') } : {}),
        ...(land ? { land } : {}),
        ...konditionen,
      },
    });
  });

  return { erkannt, ignoriert, kunden, fehler };
}

/** Die Vorlage zum Herunterladen — mit Strichpunkt, wie Excel in Österreich sie öffnet. */
export const VORLAGE =
  'Firma;Vorname;Nachname;Straße;PLZ;Ort;Telefon;E-Mail;UID;Kundenart;Kundennummer;Zahlungsziel (Tage);Skonto (%);Skontofrist (Tage);Nachlass (%);Nachlass-Bezeichnung;Notiz\r\n' +
  'Muster Bau GmbH;Anna;Muster;Hauptstraße 1;1010;Wien;+43 1 234567;office@muster.at;ATU12345678;Unternehmen;10001;30;3;14;5;Stammkundenrabatt;\r\n' +
  ';Franz;Huber;Dorfweg 3;3100;St. Pölten;0664 1234567;;;Privat;10002;;;;;;Schlüssel beim Nachbarn\r\n';
