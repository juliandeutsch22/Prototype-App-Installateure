import jsPDF from 'jspdf';
import { firmenZeilen, logoZeichnen } from '@/lib/pdfBriefkopf';
import autoTable from 'jspdf-autotable';
import type { AppUser, Company, TimeEntry } from '@/types';
import {
  dezemberHalbtage, gezaehlteWegzeit, istGanztagsGutschrift, tageGewicht, tagesAnteil, tagessollStunden, tageZahl, zeitkontoMin,
  zeitausgleichMin,
} from '@/lib/time';
import { freigestelltMin } from '@shared/arbeitszeit';
import { istArztbesuchTag } from '@shared/freistellungGrund';
import { BRAND_RGB, fmtDate, hours, nameMitNummer, stundenSpalte, type ExportZeitfelder } from './export';
import { angabenText } from '@/lib/zeitfelder';
import { FLAECHE, GRAU, TINTE } from '@/lib/belegLayout';
import { zuschlagszeit, hatZuschlaege } from './zuschlaege';
import { ueberstundenNachTagesgrenze } from './ueberstunden';
import { nachtArbeitMin, nachtzeitText, nachtzeitVon, ueberstundenRegelVon, type Nachtzeit } from '@/lib/lohnregeln';

/** „N", „ND" oder „N+ND" — leer, wenn kein Kennzeichen gesetzt ist. */
/** Die Spalte „Status" ist schmal; die Kürzel erklärt der Summenblock. */
const KUERZEL: Partial<Record<TimeEntry['status'], string>> = {
  Zeitausgleich: 'ZA',
  Berufsschule: 'BS',
  Dienstverhinderung: 'SU',
  Pflegefreistellung: 'PF',
  Unbezahlt: 'UB',
};

function zuschlagKuerzel(e: TimeEntry, nacht: Nachtzeit): string {
  const teile: string[] = [];
  // Runde 3, M4: „N“, wo Nachtstunden gezählt werden — nicht nur, wo ein Haken stand.
  if (nachtArbeitMin(e, nacht) > 0) teile.push('N');
  if (e.isEmergency) teile.push('ND');
  return teile.join('+');
}

/**
 * Der PDF-Stundennachweis, bewusst in einem EIGENEN Modul.
 *
 * jsPDF und autotable wiegen zusammen mehrere hundert Kilobyte. Sie lagen im
 * Hauptpaket, also lud sie jeder Monteur beim ersten Aufruf mit — obwohl nur
 * Buchhaltung und Geschaeftsfuehrung je einen Nachweis erzeugen, und die
 * sitzen im Buero am Kabel, nicht im Keller am Funkloch. Getrennt kann der
 * Aufrufer das Modul erst dann nachladen, wenn wirklich jemand auf
 * "Bericht fuer Zeitraum" drueckt.
 */

/**
 * Stundennachweis als PDF (Legacy:8244-8382). Anders als das CSV enthält der
 * Nachweis bewusst KEIN Soll und keinen Saldo — er belegt die geleisteten
 * Stunden eines Zeitraums für die Lohnverrechnung und die Ablage.
 *
 * NICHT FÜR KUNDEN (Z8, F12): er zeigt jede Buchung der Person, mit
 * Krankenstand, Arztbesuch und den Baustellen anderer Kunden. Für den Kunden
 * gibt es den Stundennachweis der Baustelle (`baustellenNachweisPdf.ts`).
 */
export function generateHoursPdf(opts: {
  company: Company;
  user: AppUser;
  entries: TimeEntry[];
  /** Buchungen derselben Woche vor `from` — nur für die 51. Wochenstunde (KV). */
  vorlauf?: TimeEntry[];
  from: string;
  to: string;
  /**
   * Die freien Zeitfelder (M06b). Im Hochformat ist neben acht Spalten kein
   * Platz für eine je Feld; sie stehen deshalb als „Name: Wert“ unter dem
   * Kommentar derselben Zeile — die CSV führt sie als eigene Spalten.
   */
  zeitfelder?: ExportZeitfelder;
}): jsPDF {
  const { company, user, entries, from, to, vorlauf = [], zeitfelder } = opts;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const margin = 15;
  const rightX = 195;

  doc.setFontSize(18).setFont('helvetica', 'bold');
  doc.setTextColor(...BRAND_RGB);
  doc.text(company.name || 'Firma', margin, 20);

  doc.setFontSize(9).setFont('helvetica', 'normal');
  doc.setTextColor(...GRAU);
  doc.text('Zeiterfassung & Stundenübersicht', margin, 27);

  /*
    Hier steht die Anschrift RECHTS OBEN — genau dort, wo das Logo hin will.
    Sie rutscht deshalb um die Logohöhe nach unten, und die Trennlinie mit
    ihr. Ohne Logo sind das 0 mm: dann steht alles, wo es immer stand.
  */
  const logoH = logoZeichnen(doc, company, rightX, 14);
  firmenZeilen(company).forEach((z, i) =>
    doc.text(z, rightX, 20 + logoH + i * 5, { align: 'right' }),
  );

  doc.setDrawColor(...BRAND_RGB).setLineWidth(0.5);
  doc.line(margin, 30 + logoH, rightX, 30 + logoH);

  const meta: [string, string][] = [
    ['Mitarbeiter:', nameMitNummer(user)],
    ['Zeitraum:', `${fmtDate(from)} – ${fmtDate(to)}`],
    ['Erstellt am:', new Date().toLocaleDateString('de-AT', {
      day: '2-digit', month: '2-digit', year: 'numeric',
    })],
  ];
  doc.setFontSize(11).setTextColor(...TINTE);
  meta.forEach(([label, value], i) => {
    // Um dieselbe Logohöhe nach unten wie die Trennlinie darüber — sonst
    // schöbe sich der Kopf in die Angaben.
    const y = 38 + logoH + i * 7;
    doc.setFont('helvetica', 'bold').text(label, margin, y);
    doc.setFont('helvetica', 'normal').text(value, 55, y);
  });

  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  let totalMin = 0;
  // Die Spalte „Dauer“ geht auf die Gesamtstunden darunter auf (Z8).
  const dauer = stundenSpalte(sorted.map((e) => zeitkontoMin(e)));
  const body = sorted.map((e, i) => {
    const wm = zeitkontoMin(e);
    totalMin += wm;
    return [
      fmtDate(e.date),
      // Die Spalte ist schmal; „ZA“ und „BS“ erklärt die Summenzeile darunter.
      // Der Arztbesuch ist rechtlich Sonderurlaub, auf dem Nachweis aber eigens erkennbar (E35).
      istArztbesuchTag(e) ? 'AB' : KUERZEL[e.status] ?? e.status,
      e.projectNumber || '–',
      e.customerName || '–',
      e.startTime && e.endTime ? `${e.startTime}–${e.endTime}` : '–',
      wm > 0 ? `${dauer[i]} h` : '–',
      // Kurz, weil die Spalte schmal ist; die Legende steht im Summenblock.
      zuschlagKuerzel(e, nachtzeitVon(company)),
      [e.comment || '', ...(zeitfelder ? angabenText(zeitfelder.definitionen, zeitfelder.werte.get(e.id)) : [])]
        .filter(Boolean).join('\n'),
    ];
  });

  autoTable(doc, {
    startY: 60 + logoH,
    head: [['Datum', 'Status', 'Projekt', 'Kunde/Baustelle', 'Zeit', 'Dauer', 'Zuschlag', 'Kommentar']],
    body,
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: BRAND_RGB, textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: FLAECHE },
    columnStyles: {
      0: { cellWidth: 22 },
      1: { cellWidth: 20 },
      2: { cellWidth: 22 },
      3: { cellWidth: 32 },
      4: { cellWidth: 22 },
      5: { cellWidth: 16 },
      6: { cellWidth: 16 },
      7: { cellWidth: 'auto' },
    },
    didDrawPage: () => {
      doc.setFontSize(8).setTextColor(...GRAU);
      doc.text(`Seite ${doc.getCurrentPageInfo().pageNumber}`, rightX, 290, { align: 'right' });
    },
  });

  // Summenblock. Steht zu wenig Platz zur Verfügung, kommt eine neue Seite —
  // im Legacy lief der Block sonst über den Seitenrand hinaus.
  let y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;
  if (y > 265) {
    doc.addPage();
    y = 25;
  }
  doc.setDrawColor(...BRAND_RGB).setLineWidth(0.3);
  doc.line(margin, y, rightX, y);

  doc.setFontSize(10).setFont('helvetica', 'bold').setTextColor(...TINTE);
  // Zählt die Wegzeit mit (Z-14), ist die Dauer länger als Von–Bis: der Nachweis sagt, um wie viel.
  const wegMin = sorted.reduce((s, e) => s + gezaehlteWegzeit(e), 0);
  doc.text(`Gesamtstunden: ${hours(totalMin)} h${wegMin ? `, davon Wegzeit: ${hours(wegMin)} h` : ''}`, margin, y + 6);

  const halbeTage = dezemberHalbtage(company);
  const krank = sorted.filter((e) => e.status === 'Krank').length;
  // Urlaub in dem, was er verbraucht: der 24. und 31.12. je einen halben Tag.
  const urlaub = tageGewicht(
    sorted.filter((e) => e.status === 'Urlaub').map((e) => e.date),
    halbeTage,
  );
  // Das Soll DIESES Tages — mit eigenem Tagessoll je Wochentag (M5) ein anderes.
  const zaMin = sorted.reduce(
    (s, e) => s + zeitausgleichMin(e, tagessollStunden(user, e.date) * tagesAnteil(e.date, halbeTage)),
    0,
  );
  const schule = sorted.filter((e) => e.status === 'Berufsschule').length;
  // Sonderurlaub (Plan 10.3): ganztags in Tagen, stundenweise in Stunden.
  const ganz = (status: TimeEntry['status']) =>
    sorted.filter((e) => e.status === status && istGanztagsGutschrift(e)).length;
  const sonder = ganz('Dienstverhinderung');
  const pflege = ganz('Pflegefreistellung');
  const unbezahlt = ganz('Unbezahlt');
  const freiMin = sorted.reduce((s, e) => s + freigestelltMin(e), 0);
  const arztMin = sorted.filter(istArztbesuchTag).reduce((s, e) => s + freigestelltMin(e), 0);
  doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...GRAU);
  const abwesend = [
    krank ? `Krankenstandstage: ${krank}` : '',
    urlaub ? `Urlaubstage: ${tageZahl(urlaub)}` : '',
    zaMin ? `Zeitausgleich (ZA): ${hours(zaMin)} h` : '',
    schule ? `Berufsschule (BS): ${schule} Tage` : '',
    sonder ? `Sonderurlaub (SU): ${sonder} Tage` : '',
    pflege ? `Pflegefreistellung (PF): ${pflege} Tage` : '',
    freiMin ? `Stundenweise freigestellt: ${hours(freiMin)} h${arztMin ? `, davon Arztbesuch (AB) ${hours(arztMin)} h` : ''}` : '',
    unbezahlt ? `Unbezahlter Urlaub (UB): ${unbezahlt} Tage` : '',
  ].filter(Boolean);
  if (abwesend.length) doc.text(abwesend.join('    '), margin, y + 12);

  /*
    ZUSCHLAGSSTUNDEN, und nur wenn es welche gibt.

    Der Nachweis ging bisher an der Frage vorbei, obwohl die Rechnung aus
    denselben Kennzeichen Positionen mit Aufschlag bildet. Wer den Nachweis
    vorlegt, um Nacht- oder Notdienststunden geltend zu machen, hatte damit
    ein Blatt in der Hand, auf dem sie nicht vorkommen.

    Auf einem Nachweis mit null Zuschlagsstunden bliebe die Zeile dagegen
    Zierrat — anders als in der CSV, die die Lohnverrechnung maschinell
    liest und wo eine fehlende Spalte etwas anderes bedeutet als eine leere.
  */
  const nacht = nachtzeitVon(company);
  const z = zuschlagszeit(sorted, halbeTage, nacht);
  /*
    ÜBERSTUNDEN NUR BEIM MODELL „TAGESGRENZE“ (Paket 2c) — und nur, wenn es
    welche gibt, wie bei den Zuschlägen. Stunden, kein Geld.
  */
  // Je Tag und Woche mit der Arbeitszeit, die damals galt (Z3a).
  const ue = ueberstundenNachTagesgrenze(user, sorted, ueberstundenRegelVon(company), halbeTage, vorlauf, nacht);
  if (ue.fuenfzigMin > 0 || ue.hundertMin > 0 || (ue.mehrarbeitTeilzeitMin ?? 0) > 0) {
    // Nachtstunden, die Überstunden sind, tragen nach dem KV keine Nachtzulage — der Nachweis sagt, wie viele.
    const nachtAlsUe = ue.nachtAlsUeberstundeMin ? ` · davon Nacht als Überstunde: ${hours(ue.nachtAlsUeberstundeMin)} h` : '';
    // Mehrarbeit in Teilzeit ist keine Überstunde (§ 19d AZG) und steht deshalb eigens.
    const mehrarbeit = ue.mehrarbeitTeilzeitMin ? ` · Mehrarbeit Teilzeit: ${hours(ue.mehrarbeitTeilzeitMin)} h` : '';
    doc.text(
      `Überstunden — 50 %: ${hours(ue.fuenfzigMin)} h · 100 %: ${hours(ue.hundertMin)} h${nachtAlsUe}${mehrarbeit}`,
      margin,
      y + (abwesend.length ? 18 : 12) + (hatZuschlaege(z) ? 6 : 0),
    );
  }
  if (hatZuschlaege(z)) {
    const teile = [`Nacht (${nachtzeitText(nacht, ' bis ')}): ${hours(z.nachtMin)} h`, `Notdienst: ${hours(z.notdienstMin)} h`];
    // Nacht und Notdienst schliessen einander nicht aus — ohne diesen
    // Zusatz addierte der Leser die beiden Zahlen und zählte doppelt.
    if (z.beidesMin > 0) teile.push(`davon beides: ${hours(z.beidesMin)} h`);
    if (z.dezemberMin > 0) teile.push(`24./31.12. ab 12 Uhr: ${hours(z.dezemberMin)} h`);
    doc.text(
      `Zuschlagsstunden (N = Nacht, ND = Notdienst) — ${teile.join(' · ')}`,
      margin,
      y + (abwesend.length ? 18 : 12),
    );
  }

  return doc;
}

