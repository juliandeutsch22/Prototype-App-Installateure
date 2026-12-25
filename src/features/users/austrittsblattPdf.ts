import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { Company } from '@/types';
import { BRAND_RGB, fmtDate } from '@/features/accounting/export';
import { GRAU, TINTE } from '@/lib/belegLayout';
import { firmenZeilen, logoZeichnen } from '@/lib/pdfBriefkopf';
import type { Blattabschnitt } from './austrittsblatt';

/** Der Inhalt kommt von hier mit: beides braucht nur, wer ein Blatt erzeugt — zusammen eine Datei. */
export { austrittsblattInhalt } from './austrittsblatt';

/** Das Austrittsblatt als PDF. Eigenes Modul wie `hoursPdf.ts`: jsPDF lädt erst, wer ein Blatt erzeugt. */
export function austrittsblattPdf(company: Company, abschnitte: readonly Blattabschnitt[], heute: string): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const margin = 15;
  const rightX = 195;

  doc.setFontSize(18).setFont('helvetica', 'bold').setTextColor(...BRAND_RGB);
  doc.text(company.name || 'Firma', margin, 20);
  doc.setFontSize(9).setFont('helvetica', 'normal').setTextColor(...GRAU);
  doc.text(`Austrittsblatt für die Lohnverrechnung, erstellt am ${fmtDate(heute)}`, margin, 27);
  const logoH = logoZeichnen(doc, company, rightX, 14);
  firmenZeilen(company).forEach((z, i) => doc.text(z, rightX, 20 + logoH + i * 5, { align: 'right' }));
  doc.setDrawColor(...BRAND_RGB).setLineWidth(0.5).line(margin, 30 + logoH, rightX, 30 + logoH);

  let y = 36 + logoH;
  for (const a of abschnitte) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      theme: 'plain',
      // Überschrift und erste Zeile bleiben beisammen, auch am Seitenende.
      head: [[{ content: a.titel, colSpan: 2 }]],
      body: a.zeilen,
      foot: a.hinweis ? [[{ content: a.hinweis, colSpan: 2 }]] : undefined,
      showFoot: 'lastPage',
      styles: { fontSize: 10, cellPadding: { top: 1.2, bottom: 1.2, left: 0, right: 3 }, textColor: TINTE },
      headStyles: { fontSize: 11, fontStyle: 'bold', textColor: BRAND_RGB },
      footStyles: { fontSize: 9, fontStyle: 'normal', textColor: GRAU },
      columnStyles: { 0: { cellWidth: 75 }, 1: { cellWidth: 'auto' } },
    });
    y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  }
  return doc;
}
