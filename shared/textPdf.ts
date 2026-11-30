/**
 * Ein schlichtes Text-PDF — für die Bestätigung der Annahme und des Widerrufs
 * (FAGG § 7 Abs 3, § 13a; Paket „Annahme per Link rechtssicher“) und für die
 * Rechtstexte auf der Kundenseite („Als PDF speichern“, § 11 ECG).
 *
 * WARUM SELBST GESCHRIEBEN. Die Bestätigung schickt die Edge Function
 * `angebot-annahme` sofort nach der Annahme hinaus — ohne dass der Browser
 * des Kunden noch offen sein muss. Die Edge Functions laden keine Pakete
 * (`jspdf` lebt nur in der App), und ein PDF aus reinem Text braucht nur die
 * eingebauten Schriften jedes PDF-Programms (Helvetica, WinAnsi). So ist
 * dieselbe Datei in der Function und im Browser dieselbe — und prüfbar.
 *
 * GRENZEN, BEWUSST: kein Bild, keine Tabelle, nur Zeichen aus WinAnsi
 * (deutsche Umlaute, ß, €, Anführungszeichen, Gedankenstriche); was darüber
 * hinausgeht, wird „?“. Die Zeilenbreite rechnet mit den Breiten der
 * Helvetica (Adobe-Metrik), für Fettschrift mit Aufschlag — eine Zeile bricht
 * eher zu früh als über den Rand.
 *
 * Ohne Importe — die Function lädt die Kopie in `supabase/functions/_shared/`.
 */

export type PdfBlockArt = 'titel' | 'ueberschrift' | 'absatz' | 'klein' | 'abstand';

export interface PdfBlock {
  art: PdfBlockArt;
  text?: string;
}

const SEITE_B = 595.28;
const SEITE_H = 841.89;
const RAND = 56;
const NUTZBREITE = SEITE_B - 2 * RAND;

const GROESSE: Record<Exclude<PdfBlockArt, 'abstand'>, number> = { titel: 15, ueberschrift: 11.5, absatz: 10, klein: 8.5 };
const FETT: Record<Exclude<PdfBlockArt, 'abstand'>, boolean> = { titel: true, ueberschrift: true, absatz: false, klein: false };

/** Zeichen außerhalb von Latin-1, die WinAnsi an eigener Stelle führt. */
const WINANSI_SONDER: Record<string, number> = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a,
  '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97,
  '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
};

/** Helvetica, Breite je 1000 Einheiten — ASCII 32–126 nach der Adobe-Metrik. */
const ASCII_BREITE = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
  722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
  556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
  260, 334, 584,
];
const SONDER_BREITE: Record<number, number> = {
  0x80: 556, 0x82: 222, 0x84: 333, 0x85: 1000, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333, 0x95: 350, 0x96: 556,
  0x97: 1000, 0xa0: 278, 0xa7: 556, 0xb0: 400, 0xb2: 333, 0xb3: 333, 0xb7: 278, 0xc4: 667, 0xd6: 778, 0xd7: 584,
  0xdc: 722, 0xdf: 611, 0xe4: 556, 0xf6: 556, 0xfc: 556,
};

/** Ein Zeichen als Byte in WinAnsi — `?`, wenn es dort keins gibt. */
function winAnsi(z: string): number {
  if (z === ' ' || z === ' ') return 0x20;
  const c = z.codePointAt(0) ?? 0x3f;
  if (c >= 0x20 && c <= 0x7e) return c;
  if (c >= 0xa0 && c <= 0xff) return c;
  return WINANSI_SONDER[z] ?? 0x3f;
}

function breite(text: string, groesse: number, fett: boolean): number {
  let summe = 0;
  for (const z of Array.from(text)) {
    const b = winAnsi(z);
    summe += b >= 0x20 && b <= 0x7e ? ASCII_BREITE[b - 0x20] : (SONDER_BREITE[b] ?? 556);
  }
  return (summe / 1000) * groesse * (fett ? 1.1 : 1);
}

/** Eine Zeile in Stücke, die in die Breite passen — an Leerzeichen, ein zu langes Wort hart. */
export function umbrechen(zeile: string, groesse: number, fett: boolean, platz = NUTZBREITE): string[] {
  const woerter = zeile.split(/ +/);
  const raus: string[] = [];
  let jetzt = '';
  for (const wort of woerter) {
    const versuch = jetzt ? `${jetzt} ${wort}` : wort;
    if (breite(versuch, groesse, fett) <= platz) {
      jetzt = versuch;
      continue;
    }
    if (jetzt) raus.push(jetzt);
    // Ein Wort breiter als die Zeile (eine Prüfsumme): Zeichen für Zeichen.
    let rest = wort;
    while (breite(rest, groesse, fett) > platz) {
      let n = rest.length;
      while (n > 1 && breite(rest.slice(0, n), groesse, fett) > platz) n -= 1;
      raus.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    jetzt = rest;
  }
  raus.push(jetzt);
  return raus;
}

interface Zeile {
  text: string;
  groesse: number;
  fett: boolean;
  /** Abstand vor der Zeile, in Punkt. */
  vor: number;
}

function zeilenAus(bloecke: readonly PdfBlock[]): Zeile[] {
  const zeilen: Zeile[] = [];
  let abstand = 0;
  for (const b of bloecke) {
    if (b.art === 'abstand') {
      abstand += 8;
      continue;
    }
    const groesse = GROESSE[b.art];
    const fett = FETT[b.art];
    const vorBlock = b.art === 'titel' ? 0 : b.art === 'ueberschrift' ? 10 : 4;
    let erste = true;
    for (const roh of (b.text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
      const teile = roh.trim() === '' ? [''] : umbrechen(roh.replace(/\t/g, ' '), groesse, fett);
      for (const t of teile) {
        zeilen.push({ text: t, groesse, fett, vor: (erste ? vorBlock + abstand : 0) });
        erste = false;
        abstand = 0;
      }
    }
  }
  return zeilen;
}

/** Text für einen PDF-String: Klammern und Rückstrich maskiert, Bytes in WinAnsi. */
function pdfString(text: string): number[] {
  const raus: number[] = [0x28];
  for (const z of Array.from(text)) {
    const b = winAnsi(z);
    if (b === 0x28 || b === 0x29 || b === 0x5c) raus.push(0x5c);
    raus.push(b);
  }
  raus.push(0x29);
  return raus;
}

const ascii = (s: string): number[] => Array.from(s, (z) => z.charCodeAt(0) & 0xff);

/** Anhängen ohne Ausbreiten (`push(...)`): lange Texte sprengten sonst die Zahl der Argumente. */
function anhaengen(ziel: number[], ...teile: number[][]): number[] {
  for (const t of teile) for (let i = 0; i < t.length; i += 1) ziel.push(t[i]);
  return ziel;
}

/**
 * Die Blöcke als PDF (A4, Helvetica). Jede Seite trägt unten „Seite n von m“
 * und, wenn angegeben, eine Fußzeile (etwa Angebotsnummer und Prüfsumme).
 */
export function textPdf(bloecke: readonly PdfBlock[], o: { fuss?: string; titel?: string } = {}): Uint8Array<ArrayBuffer> {
  const zeilen = zeilenAus(bloecke);
  const seiten: Zeile[][] = [[]];
  let y = SEITE_H - RAND;
  for (const z of zeilen) {
    const hoehe = z.groesse * 1.35 + z.vor;
    if (y - hoehe < RAND + 24 && seiten[seiten.length - 1].length > 0) {
      seiten.push([]);
      y = SEITE_H - RAND;
      // Am Seitenanfang braucht es keinen Abstand davor.
      seiten[seiten.length - 1].push({ ...z, vor: 0 });
      y -= z.groesse * 1.35;
      continue;
    }
    seiten[seiten.length - 1].push(z);
    y -= hoehe;
  }

  const inhalte: number[][] = seiten.map((seite, i) => {
    const teile: number[] = [];
    let yy = SEITE_H - RAND;
    for (const z of seite) {
      yy -= z.vor + z.groesse * 1.35;
      if (!z.text) continue;
      anhaengen(teile, ascii(`BT /${z.fett ? 'F2' : 'F1'} ${z.groesse} Tf ${RAND} ${yy.toFixed(2)} Td `), pdfString(z.text), ascii(' Tj ET\n'));
    }
    const fuss = `${o.fuss ? `${o.fuss} · ` : ''}Seite ${i + 1} von ${seiten.length}`;
    anhaengen(teile, ascii(`BT /F1 8 Tf ${RAND} ${RAND - 20} Td `), pdfString(fuss), ascii(' Tj ET\n'));
    return teile;
  });

  // Objekte: 1 Katalog, 2 Seitenbaum, 3/4 Schriften, 5 Info, dann je Seite Seite + Inhalt.
  const objekte: number[][] = [];
  const kinder = seiten.map((_, i) => `${6 + 2 * i} 0 R`).join(' ');
  objekte.push(ascii('<< /Type /Catalog /Pages 2 0 R >>'));
  objekte.push(ascii(`<< /Type /Pages /Kids [${kinder}] /Count ${seiten.length} >>`));
  objekte.push(ascii('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
  objekte.push(ascii('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'));
  objekte.push(anhaengen([], ascii('<< /Producer (Senklot) /Title '), pdfString(o.titel ?? 'Dokument'), ascii(' >>')));
  inhalte.forEach((inhalt, i) => {
    objekte.push(ascii(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${SEITE_B} ${SEITE_H}] `
      + `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + 2 * i} 0 R >>`,
    ));
    objekte.push(anhaengen([], ascii(`<< /Length ${inhalt.length} >>\nstream\n`), inhalt, ascii('\nendstream')));
  });

  // Die zweite Zeile mit Bytes über 127 sagt Programmen: Binärdatei (PDF 1.4, 7.5.2).
  const bytes: number[] = anhaengen([], ascii('%PDF-1.4\n'), [0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
  const stellen: number[] = [];
  objekte.forEach((obj, i) => {
    stellen.push(bytes.length);
    anhaengen(bytes, ascii(`${i + 1} 0 obj\n`), obj, ascii('\nendobj\n'));
  });
  const xref = bytes.length;
  anhaengen(bytes, ascii(`xref\n0 ${objekte.length + 1}\n0000000000 65535 f \n`));
  for (const s of stellen) anhaengen(bytes, ascii(`${String(s).padStart(10, '0')} 00000 n \n`));
  anhaengen(bytes, ascii(`trailer\n<< /Size ${objekte.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  return new Uint8Array(bytes);
}
