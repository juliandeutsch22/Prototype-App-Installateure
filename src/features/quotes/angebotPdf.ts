import type jsPDF from 'jspdf';
import type { Company, Customer, Quote } from '@/types';
import {
  belegFestlegen,
  briefkopf,
  empfaenger,
  fusszeilen,
  GRAU,
  kopfdaten,
  nachTabelle,
  platzFuer,
  positionsTabelle,
  RAND,
  RECHTS,
  TABELLE_AB,
  TINTE,
  titel,
} from '@/lib/belegLayout';
import { summenZeilen } from '@/features/invoices/summenZeilen';
import { angebotTexte } from './angebotTexte';

/**
 * Das Angebot als Beleg — im selben Layout wie die Rechnung.
 *
 * GEMELDET: „ein erstelltes Angebot kann man nicht als PDF herunterladen oder
 * überhaupt ansehen im Nachhinein". Das Angebot entstand, bekam eine Nummer
 * und einen Status — und liess sich weder dem Kunden schicken noch später
 * nachlesen. „Versendet" markierte einen Versand, den die App gar nicht
 * ermöglichte.
 *
 * WAS NICHT DRAUFSTEHT: die kalkulierten Stunden. Sie sind die Messlatte der
 * Budget-Ampel und damit eine interne Zahl; der Kunde bekommt Positionen und
 * Preise.
 *
 * jsPDF wird erst beim Erzeugen geladen, wie bei Mahnung und Schein.
 */

function fmtDatum(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso ?? '–';
  return new Date(`${iso}T00:00:00`).toLocaleDateString('de-AT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export interface AngebotPdfOptionen {
  company: Company;
  quote: Quote;
  /**
   * Der Kunde aus den Stammdaten — für die Anschrift eines Entwurfs. Fehlt er
   * (gelöscht, nicht geladen), steht der Name aus dem Angebot da und als
   * Anschrift der Ort der Leistung.
   */
  kunde?: Pick<Customer, 'name' | 'address' | 'vatId'> | null;
}

/**
 * AN WEN DAS ANGEBOT GEHT (Durchsicht 23.11.2026, A-5). Der Entwurf zeigt den
 * Kunden von heute; ab dem Versand gilt der festgehaltene Stand. Vorher
 * wanderte jede Änderung an der Kundenakte rückwirkend auf Angebote, die
 * längst beim Kunden lagen.
 *
 * Angebote von vor dem Stand: Der Name am Angebot war seit jeher fest, also
 * gilt er; Anschrift und UID von damals hat niemand festgehalten — da bleibt
 * nur die heutige.
 */
function empfaengerVon(q: Quote, kunde: AngebotPdfOptionen['kunde']) {
  if (q.status === 'Entwurf' || q.status === 'Verworfen') {
    return { name: kunde?.name || q.customerName, adresse: kunde?.address, uid: kunde?.vatId };
  }
  const stand = q.empfaengerStand;
  if (stand) return { name: stand.name || q.customerName, adresse: stand.address ?? undefined, uid: stand.vatId ?? undefined };
  return { name: q.customerName || kunde?.name, adresse: kunde?.address, uid: kunde?.vatId };
}

/** Zeile für Zeile, auf der nächsten Seite weiter, wo eine nicht reicht. Gibt die Stelle nach der letzten zurück. */
function zeilenSetzen(doc: jsPDF, zeilen: string[], y: number): number {
  for (const z of zeilen) {
    y = platzFuer(doc, y, 2);
    doc.text(z, RAND, y);
    y += 5;
  }
  return y;
}

/** Ein Text mit Überschrift; zusammen auf einer Seite, solange er auf eine passt. */
function abschnitt(doc: jsPDF, wort: string, text: string | undefined | null, y: number): number {
  if (!text?.trim()) return y;
  const zeilen = doc.splitTextToSize(text.trim(), RECHTS - RAND) as string[];
  y = platzFuer(doc, y, Math.min(zeilen.length * 5 + 7, 200));
  doc.setFont('helvetica', 'bold').text(wort, RAND, y);
  doc.setFont('helvetica', 'normal');
  return zeilenSetzen(doc, zeilen, y + 6) + 5;
}

export async function buildAngebotPdf(o: AngebotPdfOptionen) {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const { company, quote: q } = o;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  belegFestlegen(doc, { betrieb: company.id, art: 'angebot', nummer: q.quoteNumber, datum: q.quoteDate });

  /*
    DIE ANSCHRIFT DES KUNDEN, NICHT DER ORT DER LEISTUNG. Das Angebot geht an
    den, der beauftragt — gearbeitet wird oft woanders (die Wohnung der
    Mutter, das Zinshaus). Der Ort der Leistung steht deshalb eigens unter dem
    Titel.
  */
  const an = empfaengerVon(q, o.kunde);
  const anschrift = an.adresse?.trim() || q.address;
  briefkopf(doc, company);
  empfaenger(doc, company, { name: an.name, adresse: anschrift, uid: an.uid });
  kopfdaten(doc, [
    ['Angebotsnummer', q.quoteNumber],
    ['Angebotsdatum', fmtDatum(q.quoteDate)],
    ['Gültig bis', fmtDatum(q.validUntil)],
  ]);
  titel(doc, 'Angebot');

  let y = TABELLE_AB - 3;
  if (q.address?.trim() && q.address.trim() !== anschrift?.trim()) {
    doc.setFontSize(9).setTextColor(...GRAU);
    doc.text(`Ort der Leistung: ${q.address.trim()}`, RAND, y);
    y += 6;
  }
  const texte = angebotTexte(company, q);
  const breite = RECHTS - RAND;
  doc.setFontSize(10).setTextColor(...TINTE);
  y = zeilenSetzen(doc, doc.splitTextToSize(texte.einleitung, breite) as string[], y + 3) - 8;

  positionsTabelle(doc, autoTable, {
    positions: q.positions,
    fuss: summenZeilen({
      assembled: {
        discount: q.discount ?? null,
        discountAmount: q.discountAmount ?? 0,
        subtotalNetto: q.subtotalNetto,
        totalNetto: q.totalNetto,
        totalVat: q.totalVat,
        totalBrutto: q.totalBrutto,
      },
      vatRate: q.vatRate,
      rc: false,
      abzuege: [],
      forderung: q.totalBrutto,
    }),
    startY: y + 7,
  });

  y = nachTabelle(doc);
  doc.setFontSize(9.5).setFont('helvetica', 'normal').setTextColor(...TINTE);

  y = abschnitt(doc, 'Anmerkungen', q.notes, y);
  // A-8: was der Kunde mit annimmt — Zahlung, Ausführung, Verweis auf die AGB.
  y = abschnitt(doc, 'Bedingungen', q.bedingungen, y);

  const schluss = doc.splitTextToSize(texte.schluss, breite) as string[];
  y = platzFuer(doc, y, schluss.length * 5);
  zeilenSetzen(doc, schluss, y);

  fusszeilen(doc, company);
  return doc;
}

/** Ein sprechender Dateiname — nicht „download.pdf" im Ordner des Kunden. */
export function angebotDateiname(q: Pick<Quote, 'quoteNumber'>): string {
  return `Angebot_${q.quoteNumber}.pdf`;
}

/** Dasselbe PDF als Datei für den Mailversand (F16) — kein zweiter Weg zum Beleg. */
export async function angebotPdfBlob(o: AngebotPdfOptionen): Promise<Blob> {
  return (await buildAngebotPdf(o)).output('blob');
}

/** Erzeugen und herunterladen. */
export async function downloadAngebotPdf(o: AngebotPdfOptionen): Promise<void> {
  (await buildAngebotPdf(o)).save(angebotDateiname(o.quote));
}
