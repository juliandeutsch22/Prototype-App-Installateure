/**
 * ANNAHME PER LINK RECHTSSICHER (Durchsicht 23.11.2026, A-9, D2-C13, N-A-1;
 * Kanzleirecherche K-4, K-8) — die Texte und Regeln für die Kundenseite, die
 * Edge Function `angebot-annahme` und die Einstellungen.
 *
 * WAS HIER STEHT:
 * - die Muster aus Anhang I FAGG (Teil A Belehrung, Variante Dienstleistung,
 *   Frist ab Vertragsabschluss, mit dem Absatz zum anteiligen Betrag; Teil B
 *   Formular) mit dem Platzhalter `{unternehmer}`;
 * - wie der Platzhalter aus den Firmendaten des Versands gefüllt wird — die
 *   Datenbank füllt ihn genauso (`app.annahme_unternehmer`), weil der
 *   gefüllte Text im Schnappschuss steht und von der Prüfsumme gedeckt ist;
 *   `tests/supabase/annahmeRecht.test.ts` misst beide gegeneinander;
 * - was der Kunde vor der Annahme ankreuzen und angeben muss;
 * - Text und PDF der Bestätigung (§ 7 Abs 3 FAGG) und der Eingangsbestätigung
 *   eines Widerrufs (§ 13a FAGG) — gebaut aus dem Schnappschuss, nicht aus
 *   dem, was ein Browser schickt.
 *
 * DER WORTLAUT DER MUSTER ist der des Anhang I in der Fassung BGBl. I Nr.
 * 59/2026 (VerbRÄG 2026): nach § 20 FAGG gilt er für Verträge, die nach dem
 * 30.09.2026 geschlossen werden. Satz für Satz gegen das RIS gehalten am
 * 24.12.2026. Erfunden ist kein Satz: Senklot setzt nur die
 * Gestaltungshinweise des Musters um (Dienstleistung, Widerrufsfunktion nach
 * § 13a auf der Seite des Angebots, anteiliger Betrag).
 */
import { ADRESSE_FORM } from './belegMail';
import type { PdfBlock } from './textPdf';

export const PLATZHALTER_UNTERNEHMER = '{unternehmer}';

/** Herkunft der Muster — steht mit dem Text im Schnappschuss. */
export const MUSTER_FASSUNG = 'Muster nach Anhang I FAGG in der Fassung BGBl. I Nr. 59/2026 (Verträge ab 1.10.2026)';
/**
 * Der Pflichtsatz zur Widerrufsfunktion (Gestaltungshinweis 3) — an ihm ist
 * zu erkennen, ob eine Belehrung schon auf der geltenden Fassung beruht. Bis
 * 30.09.2026 gab es ihn nicht. Dieselbe Regel wie `app.belehrung_veraltet`.
 */
export const PFLICHTSATZ_ONLINE = 'Sie können Ihr Widerrufsrecht auch online unter';

/** Fehlt der Belehrung der Pflichtsatz zur Widerrufsfunktion? Umbrüche und mehrfache Leerzeichen zählen nicht. */
export function belehrungVeraltet(text: string): boolean {
  return !text.replace(/\s+/g, ' ').includes(PFLICHTSATZ_ONLINE);
}

/** Teil A — Muster-Widerrufsbelehrung, Variante Dienstleistung (Gestaltungshinweise 1, 2, 3, 6). */
export const MUSTER_BELEHRUNG = [
  'Widerrufsbelehrung',
  '',
  'Widerrufsrecht',
  '',
  'Sie haben das Recht, binnen vierzehn Tagen ohne Angabe von Gründen diesen Vertrag zu widerrufen.',
  '',
  'Die Widerrufsfrist beträgt vierzehn Tage ab dem Tag des Vertragsabschlusses.',
  '',
  'Um Ihr Widerrufsrecht auszuüben, müssen Sie uns ({unternehmer}) mittels einer eindeutigen Erklärung (z. B. mit der Post versandter Brief oder E-Mail) über Ihren Entschluss, diesen Vertrag zu widerrufen, informieren. Sie können dafür das beigefügte Muster-Widerrufsformular verwenden, das jedoch nicht vorgeschrieben ist. Sie können Ihr Widerrufsrecht auch online unter „Vertrag widerrufen“ auf der Seite dieses Angebots ausüben. Wenn Sie diese Online-Funktion nutzen, übermitteln wir Ihnen auf einem dauerhaften Datenträger (z. B. durch eine E-Mail) unverzüglich eine Eingangsbestätigung mit Informationen zum Inhalt der Widerrufserklärung sowie dem Datum und der Uhrzeit ihres Eingangs.',
  '',
  'Zur Wahrung der Widerrufsfrist reicht es aus, dass Sie die Mitteilung über die Ausübung des Widerrufsrechts vor Ablauf der Widerrufsfrist absenden.',
  '',
  'Folgen des Widerrufs',
  '',
  'Wenn Sie diesen Vertrag widerrufen, haben wir Ihnen alle Zahlungen, die wir von Ihnen erhalten haben, einschließlich der Lieferkosten (mit Ausnahme der zusätzlichen Kosten, die sich daraus ergeben, dass Sie eine andere Art der Lieferung als die von uns angebotene, günstigste Standardlieferung gewählt haben), unverzüglich und spätestens binnen vierzehn Tagen ab dem Tag zurückzuzahlen, an dem die Mitteilung über Ihren Widerruf dieses Vertrags bei uns eingegangen ist. Für diese Rückzahlung verwenden wir dasselbe Zahlungsmittel, das Sie bei der ursprünglichen Transaktion eingesetzt haben, es sei denn, mit Ihnen wurde ausdrücklich etwas anderes vereinbart; in keinem Fall werden Ihnen wegen dieser Rückzahlung Entgelte berechnet.',
  '',
  'Haben Sie verlangt, dass die Dienstleistungen während der Widerrufsfrist beginnen soll, so haben Sie uns einen angemessenen Betrag zu zahlen, der dem Anteil der bis zu dem Zeitpunkt, zu dem Sie uns von der Ausübung des Widerrufsrechts hinsichtlich dieses Vertrags unterrichten, bereits erbrachten Dienstleistungen im Vergleich zum Gesamtumfang der im Vertrag vorgesehenen Dienstleistungen entspricht.',
].join('\n');

/** Teil B — Muster-Widerrufsformular. */
export const MUSTER_FORMULAR = [
  'Muster-Widerrufsformular',
  '',
  '(Wenn Sie den Vertrag widerrufen wollen, dann füllen Sie bitte dieses Formular aus und senden Sie es zurück)',
  '',
  '– An {unternehmer}:',
  '',
  '– Hiermit widerrufe(n) ich/wir (*) den von mir/uns (*) abgeschlossenen Vertrag über den Kauf der folgenden Waren (*)/die Erbringung der folgenden Dienstleistung (*)',
  '',
  '– Bestellt am (*)/erhalten am (*)',
  '',
  '– Name des/der Verbraucher(s)',
  '',
  '– Anschrift des/der Verbraucher(s)',
  '',
  '– Unterschrift des/der Verbraucher(s) (nur bei Mitteilung auf Papier)',
  '',
  '– Datum',
  '',
  '(*) Unzutreffendes streichen.',
].join('\n');

/** Grenzen der Einstellungen — dieselben Zahlen stehen als Prüfung an `companies` und in `annahme_agb_speichern`. */
export const AGB_TEXT_MAX = 60_000;
export const BELEHRUNG_MAX = 20_000;
export const AGB_PDF_MAX_BYTES = 2 * 1024 * 1024;
export const AGB_NAME_MAX = 120;

/** Die Firmendaten, aus denen `{unternehmer}` entsteht — wie sie im Stand des Versands stehen. */
export interface UnternehmerAngaben {
  name?: string | null;
  addressLine?: string | null;
  strasse?: string | null;
  plz?: string | null;
  ort?: string | null;
  contactLine?: string | null;
}

/**
 * „Ihren Namen, Ihre Anschrift, Ihre Telefonnummer und Ihre E-Mail-Adresse“
 * (Gestaltungshinweis 2): Name, Anschrift, die Kontaktzeile
 * des Briefkopfs — und die Antwortadresse für Belege, wenn sie dort nicht
 * schon steht. Dieselbe Regel wie `app.annahme_unternehmer`.
 */
export function unternehmerAngabe(a: UnternehmerAngaben, mail?: string | null): string {
  const t = (s?: string | null) => (s ?? '').trim();
  const anschrift = t(a.addressLine) || [t(a.strasse), [t(a.plz), t(a.ort)].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const kontakt = t(a.contactLine);
  const adresse = t(mail);
  const mitMail = adresse && !kontakt.toLowerCase().includes(adresse.toLowerCase()) ? `E-Mail: ${adresse}` : '';
  return [t(a.name), anschrift, kontakt, mitMail].filter(Boolean).join(', ');
}

/**
 * Steht in der Kontaktzeile eine Telefonnummer? Das Muster verlangt sie seit
 * 1.10.2026 ohne „soweit verfügbar“. Die Zeile ist freier Text; gesucht ist
 * deshalb nur eine Ziffernfolge von mindestens sechs Stellen, wie immer sie
 * gegliedert ist.
 */
export function mitTelefon(kontakt?: string | null): boolean {
  return /\d(?:[\s/().-]*\d){5,}/.test(kontakt ?? '');
}

/** `{unternehmer}` einsetzen — jede Stelle. */
export function textFuellen(vorlage: string, unternehmer: string): string {
  return vorlage.split(PLATZHALTER_UNTERNEHMER).join(unternehmer);
}

/** Die AGB-Datei, wie sie im Schnappschuss steht — der Inhalt selbst liegt in `annahme_agb_dateien`. */
export interface AgbDatei {
  sha256: string;
  name: string;
  bytes: number;
}

/** Was der Schnappschuss (ab `fassung: 2`) an Rechtstexten trägt. */
export interface Recht {
  /** Kundenart „privat“, oder ohne Angabe und ohne UID — wie `istUnternehmerKunde` (Verzugszinsen). */
  verbraucher: boolean;
  agb: { text?: string; pdf?: AgbDatei } | null;
  /** Gefüllt, nur bei Verbrauchern. */
  belehrung: string | null;
  formular: string | null;
  /** Leer auch bei einem ergänzten Text, der noch auf einer alten Fassung des Musters beruht. */
  musterFassung: string | null;
  /** Hat der Betrieb die Belehrung ergänzt (statt des Musters)? */
  belehrungEigen: boolean;
}

/** Den Teil `recht` lesen — `null` bei einem alten Schnappschuss (`fassung: 1`): der zeigt sich wie bisher. */
export function rechtLesen(roh: unknown): Recht | null {
  if (!roh || typeof roh !== 'object') return null;
  const r = roh as Record<string, unknown>;
  const text = (w: unknown) => (typeof w === 'string' && w.trim() !== '' ? w : null);
  const agbRoh = r.agb as Record<string, unknown> | null | undefined;
  let agb: Recht['agb'] = null;
  if (agbRoh && typeof agbRoh === 'object') {
    const pdfRoh = agbRoh.pdf as Record<string, unknown> | null | undefined;
    const pdf = pdfRoh && typeof pdfRoh.sha256 === 'string'
      ? { sha256: pdfRoh.sha256, name: String(pdfRoh.name ?? 'AGB.pdf'), bytes: Number(pdfRoh.bytes ?? 0) }
      : undefined;
    const t = text(agbRoh.text);
    if (t || pdf) agb = { ...(t ? { text: t } : {}), ...(pdf ? { pdf } : {}) };
  }
  return {
    verbraucher: r.verbraucher === true,
    agb,
    belehrung: text(r.belehrung),
    formular: text(r.formular),
    musterFassung: text(r.musterFassung),
    belehrungEigen: r.belehrungEigen === true,
  };
}

/** Gibt es einen Rechtstext, dessen Lesen der Kunde bestätigt? */
export function brauchtGelesen(r: Recht | null): boolean {
  return !!r && (!!r.agb || (r.verbraucher && !!r.belehrung));
}

/** Der Text des Kästchens „gelesen“ — nur, was es auf dieser Seite gibt (K-4 Nr. 2). */
export function gelesenText(r: Recht): string {
  const belehrung = r.verbraucher && !!r.belehrung;
  if (r.agb && belehrung) return 'Ich habe die Geschäftsbedingungen und die Belehrung über das Rücktrittsrecht gelesen.';
  if (r.agb) return 'Ich habe die Geschäftsbedingungen gelesen.';
  return 'Ich habe die Belehrung über das Rücktrittsrecht gelesen.';
}

/** Das Verlangen nach § 10 FAGG — freiwillig, nicht vorgewählt (K-4 Nr. 3). */
export function verlangenText(firma: string): string {
  return `Ich verlange ausdrücklich, dass ${firma || 'der Betrieb'} vor Ablauf der Rücktrittsfrist mit den Arbeiten beginnt. `
    + 'Mir ist bekannt, dass ich bei einem Rücktritt einen anteiligen Betrag für die bis dahin erbrachten Leistungen zahle '
    + 'und mein Rücktrittsrecht bei vollständiger Vertragserfüllung verliere.';
}

/** Dieselbe Form wie beim Belegversand (`ADRESSE_FORM`, `app.mailadresse_gueltig`). */
export function mailFehler(adresse: string): string | null {
  const a = adresse.trim();
  if (!a) return 'Bitte Ihre E-Mail-Adresse angeben — dorthin geht die Bestätigung.';
  if (a.length > 254 || !ADRESSE_FORM.test(a)) return `„${a}“ ist keine gültige E-Mail-Adresse.`;
  return null;
}

export interface RechtEingabe {
  email: string;
  gelesen: boolean;
}

/**
 * Was an den Angaben zu den Rechtstexten fehlt — `null`, wenn die Annahme so
 * hinaus darf. Ohne `recht` (alter Schnappschuss) fehlt nie etwas.
 */
export function rechtFehler(r: Recht | null, e: RechtEingabe): string | null {
  if (!r) return null;
  if (brauchtGelesen(r) && e.gelesen !== true) {
    return r.agb && !(r.verbraucher && r.belehrung)
      ? 'Bitte bestätigen, dass Sie die Geschäftsbedingungen gelesen haben.'
      : r.agb
        ? 'Bitte bestätigen, dass Sie die Geschäftsbedingungen und die Belehrung über das Rücktrittsrecht gelesen haben.'
        : 'Bitte bestätigen, dass Sie die Belehrung über das Rücktrittsrecht gelesen haben.';
  }
  if (r.verbraucher) return mailFehler(e.email);
  if (e.email.trim()) return mailFehler(e.email);
  return null;
}

export interface WiderrufEingabe {
  name: string;
  email: string;
}

/** Was am Widerruf fehlt (§ 13a: Name, Vertrag, Kommunikationsmittel für die Bestätigung). */
export function widerrufFehler(e: WiderrufEingabe): string | null {
  const name = Array.from(e.name.trim()).length;
  if (name < 2 || name > 120) return 'Bitte Ihren Namen angeben (2 bis 120 Zeichen).';
  const f = mailFehler(e.email);
  return f ? f.replace('dorthin geht die Bestätigung', 'dorthin geht die Eingangsbestätigung') : null;
}

// ---------------------------------------------------------------------------
// Angebot in Worten — für die Zusammenfassung vor der Erklärung, Mail und PDF
// ---------------------------------------------------------------------------

/** Die Teile des Angebots aus dem Schnappschuss, die Mail und PDF brauchen. */
export interface AngebotKurz {
  quoteNumber: string;
  quoteDate?: string;
  validUntil?: string;
  customerName?: string;
  address?: string;
  notes?: string;
  /** A-8: fehlt bei Angeboten ohne Bedingungen und bei Links von vorher. */
  bedingungen?: string | null;
  vatRate?: number;
  discountAmount?: number;
  subtotalNetto?: number;
  totalNetto?: number;
  totalVat?: number;
  totalBrutto?: number;
  positions?: Array<{ art?: string; label?: string; qty?: number; unit?: string; unitPrice?: number; netto?: number; rabattProzent?: number | null }>;
}

const zahl = (w: unknown) => (typeof w === 'number' && Number.isFinite(w) ? w : Number(w ?? 0) || 0);

export function betragText(w: unknown): string {
  return new Intl.NumberFormat('de-AT', { style: 'currency', currency: 'EUR' }).format(zahl(w));
}

function mengeText(w: unknown): string {
  return new Intl.NumberFormat('de-AT', { maximumFractionDigits: 3 }).format(zahl(w));
}

/** `JJJJ-MM-TT` → `TT.MM.JJJJ`; ohne Datum leer. */
export function datumText(iso?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

/** Tag und Uhrzeit in Wien — der Nachweis braucht die Uhrzeit. */
export function zeitpunktText(iso?: string | null): string {
  const t = Date.parse(iso ?? '');
  if (Number.isNaN(t)) return '';
  return new Date(t).toLocaleString('de-AT', {
    timeZone: 'Europe/Vienna', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

/**
 * Kurzbeschreibung = die ersten Positionen (K-8 Nr. 5: „Titel/erste
 * Positionen“). Ein Angebot trägt keinen eigenen Titel; die ersten zwei
 * Bezeichnungen sagen, worum es geht, der Rest steht als Zahl.
 */
export function kurzbeschreibung(a: AngebotKurz): string {
  const posten = (a.positions ?? []).filter((p) => (p.art ?? 'position') === 'position' && (p.label ?? '').trim());
  const erste = posten.slice(0, 2).map((p) => (p.label ?? '').trim());
  const rest = posten.length - erste.length;
  return `${erste.join(', ')}${rest > 0 ? ` und ${rest} weitere Position${rest === 1 ? '' : 'en'}` : ''}`;
}

/** Der Steuersatz in Prozent, wie er im Angebot steht (0,2 → „20“). */
export function steuersatzText(vatRate: unknown): string {
  return new Intl.NumberFormat('de-AT', { maximumFractionDigits: 2 }).format(zahl(vatRate) * 100);
}

/** „Sie nehmen an: …“ — unmittelbar vor der Erklärung (§ 8 Abs 1 FAGG, K-8 Nr. 5). */
export function zusammenfassung(a: AngebotKurz): string {
  const kurz = kurzbeschreibung(a);
  return `Angebot ${a.quoteNumber}${a.quoteDate ? ` vom ${datumText(a.quoteDate)}` : ''}${kurz ? ` — ${kurz}` : ''} — `
    + `Gesamtpreis ${betragText(a.totalBrutto)} inkl. ${steuersatzText(a.vatRate)} % USt`;
}

function positionenBloecke(a: AngebotKurz): PdfBlock[] {
  const raus: PdfBlock[] = [];
  for (const p of a.positions ?? []) {
    const art = p.art ?? 'position';
    if (art === 'titel') {
      raus.push({ art: 'ueberschrift', text: p.label ?? '' });
    } else if (art === 'text') {
      raus.push({ art: 'absatz', text: p.label ?? '' });
    } else {
      const rabatt = p.rabattProzent ? ` abzügl. ${mengeText(p.rabattProzent)} % Rabatt` : '';
      raus.push({
        art: 'absatz',
        text: `${p.label ?? ''}\n    ${mengeText(p.qty)} ${p.unit ?? ''} × ${betragText(p.unitPrice)}${rabatt} = ${betragText(p.netto)} netto`,
      });
    }
  }
  return raus;
}

function summenText(a: AngebotKurz): string {
  return [
    zahl(a.discountAmount) > 0 ? `Zwischensumme netto: ${betragText(a.subtotalNetto)}\nNachlass: −${betragText(a.discountAmount)}` : '',
    `Summe netto: ${betragText(a.totalNetto)}`,
    `zuzüglich ${steuersatzText(a.vatRate)} % USt: ${betragText(a.totalVat)}`,
    `Gesamtpreis brutto: ${betragText(a.totalBrutto)}`,
  ].filter(Boolean).join('\n');
}

/** Die Rechtstexte als Blöcke — für „Als PDF speichern“ auf der Seite und für den Anhang der Bestätigung. */
export function rechtstexteBloecke(r: Recht, firma: string): PdfBlock[] {
  const raus: PdfBlock[] = [];
  if (r.agb?.text) raus.push({ art: 'ueberschrift', text: `Geschäftsbedingungen von ${firma}` }, { art: 'absatz', text: r.agb.text });
  if (r.agb?.pdf) {
    raus.push({ art: 'ueberschrift', text: `Geschäftsbedingungen von ${firma} (PDF)` },
      { art: 'absatz', text: `Die Geschäftsbedingungen stehen in der Datei „${r.agb.pdf.name}“ (SHA-256 ${r.agb.pdf.sha256}).` });
  }
  if (r.verbraucher && r.belehrung) raus.push({ art: 'ueberschrift', text: 'Belehrung über das Rücktrittsrecht' }, { art: 'absatz', text: r.belehrung });
  if (r.verbraucher && r.formular) raus.push({ art: 'ueberschrift', text: 'Muster-Widerrufsformular' }, { art: 'absatz', text: r.formular });
  if (r.verbraucher && r.musterFassung) raus.push({ art: 'klein', text: r.belehrungEigen ? `${r.musterFassung}, vom Betrieb ergänzt` : r.musterFassung });
  return raus;
}

// ---------------------------------------------------------------------------
// Bestätigung der Annahme (§ 7 Abs 3 FAGG) und Eingangsbestätigung (§ 13a)
// ---------------------------------------------------------------------------

/** Was die Datenbank für die Mail herausgibt (`annahme_mail_daten`). */
export interface MailDaten {
  art: 'annahme' | 'widerruf';
  firma: string;
  aussteller: UnternehmerAngaben;
  angebot: AngebotKurz;
  recht: Recht;
  kunde: { name?: string | null; address?: string | null } | null;
  name: string;
  angenommenAm: string;
  pruefsumme: string;
  verlangt: boolean | null;
  /** Letzter Tag der Rücktrittsfrist (`JJJJ-MM-TT`). */
  fristEnde: string | null;
  widerrufName?: string | null;
  widerrufAm?: string | null;
}

export interface MailInhalt {
  betreff: string;
  text: string;
  dateiname: string;
  pdf: PdfBlock[];
  fuss: string;
}

const dateiTeil = (nummer: string) => nummer.replace(/[^A-Za-z0-9._-]/g, '_');

function kopfBloecke(d: MailDaten): PdfBlock[] {
  return [
    { art: 'absatz', text: [d.firma, unternehmerAngabe({ ...d.aussteller, name: '' })].filter(Boolean).join('\n') },
    { art: 'abstand' },
  ];
}

export function mailInhalt(d: MailDaten): MailInhalt {
  const a = d.angebot;
  const nummer = a.quoteNumber;
  const vom = a.quoteDate ? ` vom ${datumText(a.quoteDate)}` : '';
  const fuss = `Angebot ${nummer} · Prüfsumme ${d.pruefsumme.slice(0, 16)}…`;
  if (d.art === 'widerruf') {
    const text = [
      'Guten Tag,',
      '',
      'wir bestätigen den Eingang Ihres Widerrufs.',
      '',
      `Angebot: ${nummer}${vom}`,
      `Widerrufen von: ${d.widerrufName ?? ''}`,
      `Eingegangen am: ${zeitpunktText(d.widerrufAm)}`,
      `Angenommen hatten Sie am: ${zeitpunktText(d.angenommenAm)} (${d.name})`,
      '',
      'Diese Bestätigung liegt auch als PDF bei. Bei Fragen antworten Sie einfach auf diese Mail.',
      '',
      'Mit freundlichen Grüßen',
      d.firma,
    ].join('\n');
    return {
      betreff: `Eingangsbestätigung: Widerruf zu Angebot ${nummer} — ${d.firma}`.slice(0, 200),
      text,
      dateiname: `Widerruf_${dateiTeil(nummer)}.pdf`,
      fuss,
      pdf: [
        ...kopfBloecke(d),
        { art: 'titel', text: `Eingangsbestätigung: Widerruf zu Angebot ${nummer}` },
        { art: 'absatz', text: text.split('\n').slice(2, 8).join('\n') },
        { art: 'klein', text: `Prüfsumme des angenommenen Stands (SHA-256): ${d.pruefsumme}` },
      ],
    };
  }

  const verlangt = d.verlangt === true
    ? ['', 'Ihr Verlangen nach § 10 FAGG:', verlangenText(d.firma)]
    : [];
  const frist = d.recht.verbraucher && d.fristEnde
    ? ['', `Sie können den Vertrag bis ${datumText(d.fristEnde)} widerrufen — auch über die Funktion „Vertrag widerrufen“ auf der Seite, auf der Sie angenommen haben.`]
    : [];
  const anhang = [
    'Angebot mit Nachweis der Annahme',
    d.recht.agb ? 'Geschäftsbedingungen' : '',
    d.recht.verbraucher && d.recht.belehrung ? 'Belehrung über das Rücktrittsrecht und Muster-Widerrufsformular' : '',
  ].filter(Boolean).join(', ');
  const text = [
    'Guten Tag,',
    '',
    `wir bestätigen Ihre Annahme unseres Angebots ${nummer}.`,
    '',
    'Nachweis der Annahme',
    `Angebot: ${nummer}${vom}`,
    `Angenommen von: ${d.name}`,
    `Zeitpunkt: ${zeitpunktText(d.angenommenAm)}`,
    `Prüfsumme des angenommenen Stands (SHA-256): ${d.pruefsumme}`,
    '',
    `Sie haben angenommen: ${zusammenfassung(a)}`,
    ...verlangt,
    ...frist,
    '',
    `Im Anhang (PDF): ${anhang}.${d.recht.agb?.pdf ? ` Dazu die Geschäftsbedingungen als eigene Datei („${d.recht.agb.pdf.name}“).` : ''}`,
    '',
    'Bei Fragen antworten Sie einfach auf diese Mail.',
    '',
    'Mit freundlichen Grüßen',
    d.firma,
  ].join('\n');

  const kunde = d.kunde?.name || a.customerName;
  const pdf: PdfBlock[] = [
    ...kopfBloecke(d),
    { art: 'titel', text: `Angebot ${nummer} — Bestätigung der Annahme` },
    {
      art: 'absatz',
      text: [
        kunde ? `Für: ${kunde}${d.kunde?.address ? `, ${d.kunde.address}` : ''}` : '',
        a.address?.trim() && a.address.trim() !== (d.kunde?.address ?? '').trim() ? `Ort der Leistung: ${a.address}` : '',
        a.quoteDate ? `Angebotsdatum: ${datumText(a.quoteDate)}` : '',
        a.validUntil ? `Gültig bis: ${datumText(a.validUntil)}` : '',
      ].filter(Boolean).join('\n'),
    },
    { art: 'ueberschrift', text: 'Positionen' },
    ...positionenBloecke(a),
    { art: 'abstand' },
    { art: 'absatz', text: summenText(a) },
    ...(a.notes?.trim() ? [{ art: 'ueberschrift' as const, text: 'Anmerkungen' }, { art: 'absatz' as const, text: a.notes }] : []),
    ...(a.bedingungen?.trim() ? [{ art: 'ueberschrift' as const, text: 'Bedingungen' }, { art: 'absatz' as const, text: a.bedingungen }] : []),
    { art: 'ueberschrift', text: 'Nachweis der Annahme' },
    {
      art: 'absatz',
      text: [
        `Angenommen von: ${d.name}`,
        `Zeitpunkt: ${zeitpunktText(d.angenommenAm)}`,
        `Sie haben angenommen: ${zusammenfassung(a)}`,
        ...(d.verlangt === true ? ['', `Verlangen nach § 10 FAGG: ${verlangenText(d.firma)}`] : []),
      ].join('\n'),
    },
    { art: 'klein', text: `Prüfsumme des angenommenen Stands (SHA-256): ${d.pruefsumme}` },
    ...rechtstexteBloecke(d.recht, d.firma),
  ];
  return {
    betreff: `Bestätigung Ihrer Annahme: Angebot ${nummer} — ${d.firma}`.slice(0, 200),
    text,
    dateiname: `Annahme_${dateiTeil(nummer)}.pdf`,
    fuss,
    pdf,
  };
}
