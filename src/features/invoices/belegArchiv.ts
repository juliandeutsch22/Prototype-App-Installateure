import type { Company, Customer, Invoice, Mahnung, Nummernschema, Quote, WorkSheet } from '@/types';
import type { GemahnteRechnung } from '@/lib/db/invoices';
import { csvZelle } from '@/lib/csvZelle';
// Über den gemeinsamen Baustein des Exports: einzeln geholt, würde daraus ein weiterer (Grenze 260 je Bau).
import { buildInvoiceCsv, invoiceCsvFilename, korrekturenImZeitraum } from './exportDateien';
import { druckAngaben } from './nachdruck';
import { mitAussteller, type AusstellerAngaben } from '@/lib/aussteller';
import { gueltigeMahnungen } from './mahnung';
import { korrekturDateiname, stornoDateiname } from './stornoPdf';
import { stornoBelegTag } from './stornoBelegTag';
import { ZipSchreiber } from '@/lib/zip';
import { datumAT } from '@/lib/datum';
import { todayStr } from '@/lib/time';
import { alleBaustellen } from './sammelrechnung';

/**
 * Das Belegarchiv: alle Rechnungen und Stornorechnungen eines Zeitraums als
 * PDF, dazu das Rechnungsausgangsbuch als CSV — in einer ZIP-Datei
 * (Stand-Datei 11.1, Punkt 6). Seit 10.10.2026 auch die Angebote und die
 * unterschriebenen Handwerksscheine als PDF und die Mahnungen.
 *
 * MAHNUNGEN ALS PDF AUS IHREM GESPEICHERTEN INHALT (seit 10.10.2026): jede
 * Mahnung hält fest, was auf ihr stand (`mahnungen.inhalt`); gedruckt wird
 * genau das, nicht ein Stand von heute. Mahnungen von davor kennt die App nur
 * als letzte Stufe an der Rechnung — sie stehen weiter in „Mahnungen.csv“
 * (eine Zeile je Rechnung), und „Hinweise.txt“ nennt sie.
 *
 * WOZU. Rechnungen sind sieben Jahre aufzubewahren (§ 132 BAO), auch wenn
 * der Betrieb Senklot nicht mehr nutzt. Statt eines Kontos „nur lesen“ nach
 * der Kündigung nimmt er die Belege so mit, wie der Kunde sie bekam — lesbar
 * ohne Senklot.
 *
 * ES ENTSTEHT NICHTS NEUES. Jedes PDF wird aus dem gespeicherten Dokument
 * gedruckt (`druckAngaben`, dieselbe Stelle wie „PDF erneut laden“). Eine
 * stornierte Rechnung ohne ausgestellte Stornorechnung bekommt hier keine:
 * deren Nummer vergibt nur das Ausstellen, nicht ein Export. Was fehlt, steht
 * in „Hinweise.txt“, nicht verschwiegen.
 */

export interface ArchivErgebnis {
  blob: Blob;
  rechnungen: number;
  stornos: number;
  /** Rechnungskorrekturen, Aufhebungen eingeschlossen (G-10). */
  korrekturen: number;
  angebote: number;
  scheine: number;
  mahnungen: number;
  /** Was im Archiv fehlt oder auffällt — auch in „Hinweise.txt“. */
  hinweise: string[];
}

/** Keine Zeichen, die ein Dateisystem als Ordner oder Laufwerk liest. */
function dateiname(s: string): string {
  return s.replace(/[\\/:*?"<>|]/g, '-').trim() || 'ohne-Nummer';
}

const pause = () => new Promise<void>((r) => setTimeout(r, 0));

/** So viele ganze Scheine (mit Unterschriftsbildern) werden auf einmal geholt. */
export const SCHEIN_BLOCK = 25;

export const MAHNUNGEN_CSV = 'Mahnungen.csv';

const STUFE = ['', 'Zahlungserinnerung', 'Mahnung', 'Letzte Mahnung'];

/** Die gespeicherte letzte Mahnung je Rechnung — eine Zeile je Rechnung. */
export function mahnungenCsv(gemahnt: GemahnteRechnung[]): string {
  const betrag = (n: number | undefined) => (n == null ? '' : n.toFixed(2).replace('.', ','));
  const kopf = ['Rechnung', 'Kunde', 'Baustelle', 'Rechnungsbetrag brutto', 'Letzte Stufe', 'Gemahnt am', 'Neue Frist', 'Ausgewiesene Spesen', 'Zahlstand'];
  const zeilen = gemahnt.map((g) => [
    g.invoiceNumber,
    g.customerName,
    alleBaustellen(g),
    betrag(g.totalBrutto),
    STUFE[g.mahnstufe ?? 0] ?? String(g.mahnstufe),
    g.gemahntAm ? datumAT(g.gemahntAm) : '',
    g.mahnfrist ? datumAT(g.mahnfrist) : '',
    betrag(g.mahnspesen),
    g.paymentStatus,
  ]);
  return [kopf, ...zeilen].map((z) => z.map(csvZelle).join(';')).join('\r\n');
}

/**
 * Der Tag des ersten Belegs — für „Alle Belege“ (Runde 3, G11). Vorher stand
 * dort der 01.01.2000, in den Hinweisen und im Dateinamen; ein Betrieb, der
 * 2026 begonnen hat, las von Belegen aus 26 Jahren. Ohne Beleg: `bis`.
 */
export function ersterBelegTag(rechnungen: Invoice[], bis: string, weitere: string[] = []): string {
  let erster = bis;
  // Angebote und Scheine (seit 10.10.2026) — ein Angebot kann vor der ersten Rechnung liegen.
  for (const t of weitere) if (t && t < erster) erster = t;
  for (const r of rechnungen) {
    if (r.invoiceDate && r.invoiceDate < erster) erster = r.invoiceDate;
    const s = r.paymentStatus === 'Storniert' ? stornoBelegTag(r) : null;
    if (s && s < erster) erster = s;
    for (const k of r.korrekturen ?? []) if (k.datum < erster) erster = k.datum;
  }
  return erster;
}

/** Die Bytes eines Blobs — über `FileReader`, den jeder Browser kennt, auch ältere Safari. */
function bytes(blob: Blob): Promise<Uint8Array> {
  return new Promise((fertig, fehler) => {
    const leser = new FileReader();
    leser.onload = () => fertig(new Uint8Array(leser.result as ArrayBuffer));
    leser.onerror = () => fehler(leser.error);
    leser.readAsArrayBuffer(blob);
  });
}

export async function belegArchiv(o: {
  company: Company;
  rechnungen: Invoice[];
  kunden: Customer[];
  von: string;
  bis: string;
  /** Die Angebote des Zeitraums (nach Angebotsdatum); Entwürfe gehen nicht ins Archiv. */
  angebote?: Quote[];
  /** Unterschriebene und stornierte Scheine des Zeitraums — ohne Bilder genügt. */
  scheine?: Pick<WorkSheet, 'id' | 'datum' | 'projectNumber' | 'status' | 'ausstellerStand'>[];
  /** Holt ganze Scheine samt Unterschriftsbildern, in kleinen Blöcken. */
  scheineVoll?: (ids: string[]) => Promise<WorkSheet[]>;
  /** Rechnungen mit ihrer letzten Mahnung im Zeitraum. */
  gemahnt?: GemahnteRechnung[];
  /** Die gespeicherten Mahnungen des Zeitraums (nach ihrem Tag). */
  mahnungen?: Mahnung[];
  /** Die Rechnungsnummern desselben Jahres vor dem Zeitraum — für die Lückenprüfung (G8). */
  nummernVorher?: string[];
  /** Das Nummernschema des Betriebs (G-12). */
  nummernschema?: readonly Nummernschema[];
  /** Für die Anzeige „120 von 800“ — die Erzeugung dauert bei vielen Belegen. */
  fortschritt?: (fertig: number, gesamt: number) => void;
  /**
   * Holt die Firmendaten zum Zeitpunkt der Ausstellung (`aussteller_staende`,
   * seit 24.10.2026). Ohne sie stünden im Archiv Belege mit den heutigen
   * Firmendaten — andere als die, die beim Kunden liegen.
   */
  staende?: (ids: string[]) => Promise<Map<string, AusstellerAngaben>>;
}): Promise<ArchivErgebnis> {
  const { company, von, bis } = o;
  const [
    { generateInvoicePdf }, { buildStornoPdf, buildKorrekturPdf }, { buildAngebotPdf, angebotDateiname }, { buildWorkSheetPdf },
    { mahnungPdfAusInhalt, mahnungDateiname, istMahnungInhalt },
  ] = await Promise.all([
    import('./pdf'),
    import('./stornoPdf'),
    import('@/features/quotes/angebotPdf'),
    import('@/features/worksheets/worksheetPdf'),
    import('./mahnungPdf'),
  ]);

  const imZeitraum = o.rechnungen
    .filter((i) => i.invoiceDate >= von && i.invoiceDate <= bis)
    .sort((a, b) => a.invoiceNumber.localeCompare(b.invoiceNumber, 'de'));
  /*
    DIE STORNORECHNUNG GEHÖRT IN DEN ZEITRAUM IHRES STORNOS — wie die
    Gegenzeile im Journal und wie `listInvoicesInRange` sie findet. Nach dem
    Tag ihrer Ausstellung sortiert, fiele eine spät ausgestellte in keinen
    Zeitraum, der sie auch lädt.
  */
  // Runde 3, M7: dasselbe Belegdatum wie Liste, PDF, Ausgangsbuch und BMD-Stapel.
  const stornoTagVon = (i: Invoice) => stornoBelegTag(i);
  const storniert = o.rechnungen
    .filter((i) => i.paymentStatus === 'Storniert')
    .filter((i) => {
      const t = stornoTagVon(i);
      return t != null && t >= von && t <= bis;
    })
    .sort((a, b) => a.invoiceNumber.localeCompare(b.invoiceNumber, 'de'));

  const korrekturen = korrekturenImZeitraum(o.rechnungen, von, bis)
    .sort((a, b) => a.k.nummer.localeCompare(b.k.nummer, 'de'));

  const angebote = (o.angebote ?? [])
    // Ein verworfener Entwurf (M01d) ist so wenig ein Beleg wie ein Entwurf — er
    // kommt weder ins Archiv noch in den Hinweis; die Liste lässt ihn schon weg.
    .filter((q) => q.status !== 'Verworfen' && q.quoteDate >= von && q.quoteDate <= bis)
    .sort((a, b) => a.quoteNumber.localeCompare(b.quoteNumber, 'de'));
  const entwuerfe = angebote.filter((q) => q.status === 'Entwurf').length;
  const versandt = angebote.filter((q) => q.status !== 'Entwurf');
  const scheine = (o.scheine ?? [])
    .filter((w) => (w.status === 'Unterschrieben' || w.status === 'Storniert') && w.datum >= von && w.datum <= bis)
    .sort((a, b) => a.datum.localeCompare(b.datum) || a.id.localeCompare(b.id));

  const mahnungen = (o.mahnungen ?? [])
    .filter((m) => m.datum >= von && m.datum <= bis)
    .sort((a, b) => a.datum.localeCompare(b.datum) || (a.angelegtAm ?? 0) - (b.angelegtAm ?? 0));

  /*
    DIE STÄNDE EINMAL FÜR ALLE. Hunderte Belege haben meist eine Handvoll
    Stände; je Beleg zu fragen hiesse hunderte Abfragen. Fehlt einer, bricht
    das Archiv ab: ein Beleg mit den heutigen statt den damaligen
    Firmendaten wäre ein anderer Beleg, und niemand sähe es ihm an.
  */
  const standIds = [...new Set([
    ...imZeitraum.map((i) => i.ausstellerStand),
    ...storniert.map((i) => (i.stornoNummer ? i.stornoAusstellerStand : undefined)),
    ...korrekturen.map(({ k }) => k.ausstellerStand),
    ...versandt.map((q) => q.ausstellerStand),
    ...(o.scheineVoll ? scheine.map((w) => w.ausstellerStand) : []),
    ...mahnungen.map((m) => m.ausstellerStand),
  ].filter((id): id is string => !!id))];
  if (standIds.length > 0 && !o.staende) {
    throw new Error('Die Firmendaten der Belege lassen sich nicht laden.');
  }
  const staende = standIds.length > 0 && o.staende ? await o.staende(standIds) : new Map<string, AusstellerAngaben>();
  const firmaVon = (stand?: string | null): Company => {
    if (!stand) return company;
    const angaben = staende.get(stand);
    if (!angaben) throw new Error('Die Firmendaten eines Belegs konnten nicht geladen werden — bitte noch einmal versuchen.');
    return mitAussteller(company, angaben);
  };

  /*
    JEDE DATEI GLEICH INS ARCHIV (A13, 24.10.2026), nicht erst gesammelt:
    so liegt nie mehr als ein PDF im Speicher der Seite, auch über viele
    Jahre und Tausende Scheine.
  */
  const zip = new ZipSchreiber();
  const hinweise: string[] = [];
  const gesamt = imZeitraum.length + storniert.length + korrekturen.length + versandt.length + (o.scheineVoll ? scheine.length : 0)
    + mahnungen.length;
  let fertig = 0;
  const weiter = async () => {
    fertig += 1;
    o.fortschritt?.(fertig, gesamt);
    // Die Seite bleibt bedienbar und die Anzeige läuft mit.
    if (fertig % 5 === 0) await pause();
  };

  let rechnungen = 0;
  for (const inv of imZeitraum) {
    if (inv.positions?.length) {
      const doc = generateInvoicePdf(druckAngaben(firmaVon(inv.ausstellerStand), inv));
      zip.hinzufuegen(`Rechnungen/${dateiname(inv.invoiceNumber)}.pdf`, new Uint8Array(doc.output('arraybuffer')));
      rechnungen += 1;
    } else {
      hinweise.push(`${inv.invoiceNumber}: keine Positionen gespeichert, daher kein PDF. Die Zeile steht im Rechnungsausgangsbuch.`);
    }
    await weiter();
  }

  let stornos = 0;
  for (const inv of storniert) {
    if (inv.stornoNummer) {
      const blob = await buildStornoPdf({
        company: firmaVon(inv.stornoAusstellerStand), invoice: inv, nummer: inv.stornoNummer,
      });
      zip.hinzufuegen(`Stornorechnungen/${dateiname(stornoDateiname(inv.stornoNummer))}`, await bytes(blob));
      stornos += 1;
    } else {
      hinweise.push(`${inv.invoiceNumber}: storniert, aber keine Stornorechnung ausgestellt. Der Storno steht im Rechnungsausgangsbuch.`);
    }
    await weiter();
  }

  for (const { i, k } of korrekturen) {
    const blob = await buildKorrekturPdf({
      company: firmaVon(k.ausstellerStand), invoice: i, korrektur: k, aufgehoben: i.korrekturen?.find((x) => x.id === k.hebtAuf),
    });
    zip.hinzufuegen(`Rechnungskorrekturen/${dateiname(korrekturDateiname(k.nummer))}`, await bytes(blob));
    await weiter();
  }

  const kundeVon = new Map(o.kunden.map((k) => [k.id, k]));
  let angeboteZahl = 0;
  for (const q of versandt) {
    const doc = await buildAngebotPdf({
      company: firmaVon(q.ausstellerStand), quote: q, kunde: q.customerId ? kundeVon.get(q.customerId) ?? null : null,
    });
    zip.hinzufuegen(`Angebote/${dateiname(angebotDateiname(q).replace(/\.pdf$/, ''))}.pdf`, new Uint8Array(doc.output('arraybuffer')));
    angeboteZahl += 1;
    await weiter();
  }
  if (entwuerfe > 0) {
    hinweise.push(`${entwuerfe} ${entwuerfe === 1 ? 'Angebot ist ein Entwurf' : 'Angebote sind Entwürfe'} und nie hinausgegangen — nicht im Archiv.`);
  }

  /*
    DIE SCHEINE BLOCKWEISE. Erst die Liste ohne Bilder, dann je 25 ganze
    Scheine: ein Archiv über Jahre hielte sonst Tausende Unterschriftsbilder
    gleichzeitig im Speicher, bevor das erste PDF entsteht.
  */
  let scheineZahl = 0;
  if (o.scheineVoll) {
    for (let i = 0; i < scheine.length; i += SCHEIN_BLOCK) {
      const block = scheine.slice(i, i + SCHEIN_BLOCK);
      const voll = new Map((await o.scheineVoll(block.map((w) => w.id))).map((w) => [w.id, w]));
      for (const kopf of block) {
        const w = voll.get(kopf.id);
        if (!w) {
          hinweise.push(`Schein vom ${datumAT(kopf.datum)} (Baustelle ${kopf.projectNumber}): nicht mehr lesbar, daher kein PDF.`);
        } else {
          const firma = firmaVon(w.ausstellerStand ?? kopf.ausstellerStand);
          const blob = await buildWorkSheetPdf(w, {
            name: firma.name, addressLine: firma.addressLine, contactLine: firma.contactLine, logoUrl: firma.logoUrl,
          });
          zip.hinzufuegen(`Handwerksscheine/${dateiname(`${w.projectNumber}_${w.datum}_${w.id.slice(0, 8)}`)}.pdf`, await bytes(blob));
          scheineZahl += 1;
        }
        await weiter();
      }
    }
  }

  let mahnungenZahl = 0;
  const vergeben = new Set<string>();
  for (const m of mahnungen) {
    if (!istMahnungInhalt(m.inhalt)) {
      hinweise.push(`Mahnung vom ${datumAT(m.datum)} (Stufe ${m.stufe}): Inhalt nicht lesbar, daher kein PDF.`);
    } else {
      const grund = dateiname(`${mahnungDateiname({ invoiceNumber: m.inhalt.rechnung.nummer }, m.inhalt.stufe).replace(/\.pdf$/, '')}_${m.datum}`);
      // Dieselbe Stufe zweimal am selben Tag: beide Schreiben gingen hinaus, beide gehören hinein.
      const eindeutig = vergeben.has(grund) ? `${grund}_${m.id.slice(0, 8)}` : grund;
      // Zurückgenommen (G-7): das Schreiben ging womöglich hinaus und gehört dazu — am Namen erkennbar, damit es niemand für gültig hält.
      const name = m.zurueckgenommenAm ? `${eindeutig}_zurueckgenommen` : eindeutig;
      if (m.zurueckgenommenAm) {
        hinweise.push(`${m.inhalt.rechnung.nummer}: ${STUFE[m.stufe] ?? 'Mahnung'} vom ${datumAT(m.datum)} wurde zurückgenommen (${m.zurueckgenommenGrund ?? 'ohne Grund'}).`);
      }
      vergeben.add(eindeutig);
      const blob = await mahnungPdfAusInhalt(firmaVon(m.ausstellerStand), m.inhalt);
      zip.hinzufuegen(`Mahnungen/${name}.pdf`, await bytes(blob));
      mahnungenZahl += 1;
    }
    await weiter();
  }

  const gemahnt = (o.gemahnt ?? [])
    .filter((g) => (g.mahnstufe ?? 0) > 0 && g.gemahntAm && g.gemahntAm >= von && g.gemahntAm <= bis)
    .sort((a, b) => (a.gemahntAm ?? '').localeCompare(b.gemahntAm ?? '') || a.invoiceNumber.localeCompare(b.invoiceNumber, 'de'));
  if (gemahnt.length > 0) {
    zip.hinzufuegen(MAHNUNGEN_CSV, new TextEncoder().encode(`\uFEFF${mahnungenCsv(gemahnt)}`));
  }
  /*
    MAHNUNGEN VON VOR DEM 10.10.2026 haben kein gespeichertes Schreiben.
    Erkannt an der letzten Stufe der Rechnung, zu der keine Mahnung mit
    derselben Stufe am selben Tag gespeichert ist.
  */
  const gespeichert = new Set(gueltigeMahnungen(o.mahnungen ?? []).map((m) => `${m.invoiceId}|${m.stufe}|${m.datum}`));
  for (const g of gemahnt) {
    if (!gespeichert.has(`${g.id}|${g.mahnstufe}|${g.gemahntAm}`)) {
      hinweise.push(`${g.invoiceNumber}: ${STUFE[g.mahnstufe ?? 0] ?? 'Mahnung'} vom ${datumAT(g.gemahntAm!)} entstand, bevor Senklot Mahnungen einzeln speicherte — kein PDF, nur die Zeile in ${MAHNUNGEN_CSV}.`);
    }
  }

  const journal = buildInvoiceCsv(o.rechnungen, o.kunden, von, bis, o.nummernVorher ?? [], o.nummernschema);
  if (journal.luecken.length) {
    hinweise.unshift(`Fehlende Nummern im Nummernkreis: ${journal.luecken.join(', ')}.`);
  }
  // Mit BOM wie beim Herunterladen im Bereich Rechnungen — sonst zeigt Excel Umlaute falsch.
  zip.hinzufuegen(invoiceCsvFilename(von, bis), new TextEncoder().encode(`\uFEFF${journal.csv}`));

  const text = [
    `Belegarchiv ${company.name}`,
    `Zeitraum: ${datumAT(von)} bis ${datumAT(bis)}`,
    `Erstellt: ${datumAT(todayStr())}`,
    '',
    `Rechnungen als PDF: ${rechnungen}`,
    `Stornorechnungen als PDF: ${stornos}`,
    // Nur, wo es welche gibt: das Archiv eines Betriebs ohne Korrekturen bleibt Byte für Byte gleich (`belegReferenz.test.ts`).
    ...(korrekturen.length > 0 ? [`Rechnungskorrekturen als PDF: ${korrekturen.length}`] : []),
    `Rechnungsausgangsbuch: ${invoiceCsvFilename(von, bis)}`,
    `Angebote als PDF: ${angeboteZahl}`,
    `Handwerksscheine als PDF (unterschrieben oder storniert): ${scheineZahl}`,
    `Mahnungen als PDF: ${mahnungenZahl}`,
    `Übersicht der letzten Mahnstufe je Rechnung: ${gemahnt.length ? MAHNUNGEN_CSV : 'keine'}`,
    '',
    'Jede Mahnung ab dem 10.10.2026 ist so gedruckt, wie sie hinausging;',
    // Seit 24.10.2026 trägt jeder Beleg den Firmenstand seiner Ausstellung (`aussteller_staende`).
    'Briefkopf und Bankverbindung tragen den Stand vom Tag ihrer Ausstellung',
    '(bei Mahnungen vor dem 24.10.2026 die heutigen Betriebsdaten).',
    'Von älteren Mahnungen ist nur die letzte Stufe je Rechnung gespeichert —',
    'sie stehen in der Übersicht, ohne Schreiben.',
    'Alle übrigen Daten enthält die Datei aus „Alle Daten herunterladen“',
    '(Datensicherung).',
    '',
    hinweise.length ? 'Hinweise:' : 'Hinweise: keine.',
    ...hinweise.map((h) => `- ${h}`),
    '',
  ].join('\r\n');
  zip.hinzufuegen('Hinweise.txt', new TextEncoder().encode(`\uFEFF${text}`));

  return {
    blob: zip.fertig(), rechnungen, stornos, korrekturen: korrekturen.length,
    angebote: angeboteZahl, scheine: scheineZahl, mahnungen: mahnungenZahl, hinweise,
  };
}
