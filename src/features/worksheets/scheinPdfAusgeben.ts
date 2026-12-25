import { belegFirma } from '@/lib/db/aussteller';
import type { WithId } from '@/lib/db/core';
import { getWorkSheet } from '@/lib/db/workSheets';
import type { Company, WorkSheet } from '@/types';
import { unterschriftOhneBild } from './scheinVollstaendig';
import { buildWorkSheetPdf, shareOrDownloadPdf } from './worksheetPdf';

/** Den Schein als PDF teilen (Telefon) oder speichern (Rechner); zurück kommt der Satz der Meldung. */
export async function scheinPdfAusgeben(liste: WithId<WorkSheet>, company: Company | null): Promise<string> {
  // Die Liste kennt die Unterschriften ohne Bild — fürs PDF den ganzen Schein.
  const s = unterschriftOhneBild(liste) ? await getWorkSheet(liste.id) : liste;
  if (!s) throw new Error('Schein nicht gefunden');
  // Der ganze Firmensatz, nicht nur der Name: der Beleg soll sagen, an wen der
  // Kunde sich wenden muss — so, wie er bei der Unterschrift dastand (seit 24.10.2026).
  const firma = company ? await belegFirma(company, s.ausstellerStand) : null;
  const blob = await buildWorkSheetPdf(s, {
    name: firma?.name ?? 'Installateur',
    addressLine: firma?.addressLine,
    contactLine: firma?.contactLine,
    logoUrl: firma?.logoUrl,
  });
  const art = await shareOrDownloadPdf(blob, `Handwerksschein_${s.projectNumber}_${s.datum}.pdf`);
  return art === 'geteilt' ? 'Schein geteilt' : 'PDF gespeichert';
}
