import { describe, it, expect } from 'vitest';
import {
  MUSTER_BELEHRUNG, MUSTER_FASSUNG, MUSTER_FORMULAR, belehrungVeraltet, brauchtGelesen, gelesenText, kurzbeschreibung, mailFehler, mailInhalt, mitTelefon, rechtFehler,
  rechtLesen, rechtstexteBloecke, textFuellen, unternehmerAngabe, verlangenText, widerrufFehler, zusammenfassung,
  type MailDaten, type Recht,
} from '@shared/annahmeRecht';
import { textPdf, umbrechen } from '@shared/textPdf';
import { mimeNachricht } from '@shared/smtp';
import { textAngebotLink } from '@shared/notifyLogic';
import { bestaetigungText, linkZustandText, rechtText } from '@/features/quotes/annahmeLink';
import type { AngebotLink } from '@/lib/db/angebotLinks';

/**
 * ANNAHME PER LINK RECHTSSICHER (K-4, K-8) — die gemeinsamen Regeln, das
 * Text-PDF der Bestätigung und die Wörter fürs Büro.
 *
 * Gegenprobe (gesehen): ohne `shared/annahmeRecht.ts` und `shared/textPdf.ts`
 * lässt sich diese Datei nicht laden — rot; ohne die Ergänzungen in
 * `annahmeLink.ts` kennt das Büro die Zustände `zurueckgenommen` und
 * `vertrag_widerrufen` nicht (leerer Text). „Bleibt gleich“: eine Mail ohne
 * weitere Anhänge ist Zeichen für Zeichen dieselbe wie bisher.
 */

const RECHT: Recht = {
  verbraucher: true,
  agb: { text: 'AGB der Firma.' },
  belehrung: textFuellen(MUSTER_BELEHRUNG, 'Perl GmbH, Gasse 1, 1010 Wien'),
  formular: textFuellen(MUSTER_FORMULAR, 'Perl GmbH, Gasse 1, 1010 Wien'),
  musterFassung: 'Muster nach Anhang I FAGG',
  belehrungEigen: false,
};

const ANGEBOT = {
  quoteNumber: 'AN-2026-0042', quoteDate: '2026-11-02', validUntil: '2026-12-02', customerName: 'Familie Huber',
  vatRate: 0.2, subtotalNetto: 2700, totalNetto: 2700, totalVat: 540, totalBrutto: 3240, discountAmount: 0,
  positions: [
    { art: 'titel', label: 'Heizung' },
    { label: 'Gastherme (Brennwert)', qty: 1, unit: 'Stk', unitPrice: 2400, netto: 2400 },
    { label: 'Montage', qty: 4, unit: 'h', unitPrice: 75, netto: 300 },
    { label: 'Entsorgung Altgerät', qty: 1, unit: 'psch', unitPrice: 0, netto: 0 },
  ],
};

const DATEN: MailDaten = {
  art: 'annahme', firma: 'Perl GmbH', aussteller: { name: 'Perl GmbH', addressLine: 'Gasse 1, 1010 Wien', contactLine: 'Tel. 01 2' },
  angebot: ANGEBOT, recht: RECHT, kunde: { name: 'Familie Huber', address: 'Weg 3, 2340 Mödling' }, name: 'Maria Huber',
  angenommenAm: '2026-11-06T13:05:00Z', pruefsumme: 'f'.repeat(64), verlangt: false, fristEnde: '2026-11-20',
};

const latin1 = (b: Uint8Array) => Array.from(b, (x) => String.fromCharCode(x)).join('');

describe('Texte und Regeln', () => {
  it('Zusammenfassung unmittelbar vor der Erklärung: Nummer, Datum, erste Positionen, Gesamtpreis mit Steuersatz', () => {
    expect(kurzbeschreibung(ANGEBOT)).toBe('Gastherme (Brennwert), Montage und 1 weitere Position');
    expect(zusammenfassung(ANGEBOT).replace(/\u00a0/g, ' ')).toBe(
      'Angebot AN-2026-0042 vom 02.11.2026 — Gastherme (Brennwert), Montage und 1 weitere Position — Gesamtpreis € 3.240,00 inkl. 20 % USt');
  });

  it('„gelesen“ nur, was es gibt; E-Mail Pflicht für Verbraucher; ohne Rechtstexte fehlt nie etwas', () => {
    expect(gelesenText(RECHT)).toBe('Ich habe die Geschäftsbedingungen und die Belehrung über das Rücktrittsrecht gelesen.');
    expect(gelesenText({ ...RECHT, agb: null })).toBe('Ich habe die Belehrung über das Rücktrittsrecht gelesen.');
    const unternehmer = { ...RECHT, verbraucher: false, belehrung: null, formular: null };
    expect(gelesenText(unternehmer)).toBe('Ich habe die Geschäftsbedingungen gelesen.');
    expect(brauchtGelesen({ ...unternehmer, agb: null })).toBe(false);
    expect(rechtFehler(RECHT, { email: '', gelesen: false })).toMatch(/gelesen/);
    expect(rechtFehler(RECHT, { email: '', gelesen: true })).toMatch(/E-Mail-Adresse angeben/);
    expect(rechtFehler(RECHT, { email: 'x@', gelesen: true })).toMatch(/keine gültige/);
    expect(rechtFehler(RECHT, { email: 'maria@example.at', gelesen: true })).toBeNull();
    expect(rechtFehler(unternehmer, { email: '', gelesen: true })).toBeNull();
    expect(rechtFehler(null, { email: '', gelesen: false })).toBeNull();
    expect(mailFehler(' a@b.at ')).toBeNull();
    expect(widerrufFehler({ name: 'M', email: 'a@b.at' })).toMatch(/Namen/);
    expect(widerrufFehler({ name: 'Maria', email: '' })).toMatch(/Eingangsbestätigung/);
  });

  it('das Verlangen nach § 10 nennt den Betrieb und die Folgen', () => {
    expect(verlangenText('Perl GmbH')).toBe(
      'Ich verlange ausdrücklich, dass Perl GmbH vor Ablauf der Rücktrittsfrist mit den Arbeiten beginnt. Mir ist bekannt, dass '
      + 'ich bei einem Rücktritt einen anteiligen Betrag für die bis dahin erbrachten Leistungen zahle und mein Rücktrittsrecht bei '
      + 'vollständiger Vertragserfüllung verliere.');
  });

  it('{unternehmer}: Name, Anschrift, Kontakt, Antwortadresse nur, wenn sie dort fehlt', () => {
    expect(unternehmerAngabe({ name: 'A', addressLine: 'G 1', contactLine: 'a@a.at' }, 'A@A.at')).toBe('A, G 1, a@a.at');
    expect(unternehmerAngabe({ name: 'B', strasse: 'W 2', plz: '2340', ort: 'Mödling' }, 'b@b.at')).toBe('B, W 2, 2340 Mödling, E-Mail: b@b.at');
    expect(MUSTER_BELEHRUNG).toContain('{unternehmer}');
    expect(textFuellen(MUSTER_FORMULAR, 'X')).toContain('– An X:');
  });

  /*
    DER WORTLAUT SELBST (24.12.2026): Anhang I FAGG in der Fassung BGBl. I
    Nr. 59/2026, abgeschrieben aus dem RIS — hier ein zweites Mal, damit eine
    versehentliche Änderung am Muster auffällt. Gegenprobe (gesehen): am
    alten Wortlaut (Telefax, Satz über das Formular auf der Webseite) rot.
  */
  it('das Muster ist der Wortlaut ab 1.10.2026', () => {
    expect(MUSTER_BELEHRUNG).toContain(
      'mittels einer eindeutigen Erklärung (z. B. mit der Post versandter Brief oder E-Mail) über Ihren Entschluss, diesen Vertrag zu widerrufen, informieren.');
    expect(MUSTER_BELEHRUNG).toContain(
      'Sie können Ihr Widerrufsrecht auch online unter „Vertrag widerrufen“ auf der Seite dieses Angebots ausüben. Wenn Sie diese '
      + 'Online-Funktion nutzen, übermitteln wir Ihnen auf einem dauerhaften Datenträger (z. B. durch eine E-Mail) unverzüglich eine '
      + 'Eingangsbestätigung mit Informationen zum Inhalt der Widerrufserklärung sowie dem Datum und der Uhrzeit ihres Eingangs.');
    expect(MUSTER_BELEHRUNG).not.toMatch(/Telefax|auf unserer Webseite/);
    expect(MUSTER_FASSUNG).toContain('BGBl. I Nr. 59/2026');
  });

  it('eine Belehrung ohne den Pflichtsatz gilt als veraltet — Umbrüche ändern daran nichts', () => {
    expect(belehrungVeraltet(MUSTER_BELEHRUNG)).toBe(false);
    expect(belehrungVeraltet(`${MUSTER_BELEHRUNG}\n\nErgänzung.`)).toBe(false);
    expect(belehrungVeraltet(MUSTER_BELEHRUNG.replace('Widerrufsrecht auch online', 'Widerrufsrecht\n auch  online'))).toBe(false);
    expect(belehrungVeraltet('Sie können das Muster-Widerrufsformular auch auf unserer Webseite ausfüllen.')).toBe(true);
  });

  it('eine Telefonnummer in der Kontaktzeile wird erkannt, eine Adresse allein nicht', () => {
    for (const k of ['02622 12345 · office@betrieb.at', '+43 (0)1 234 56 78', 'Tel. 01/2345-67']) expect(mitTelefon(k), k).toBe(true);
    for (const k of ['office@betrieb.at', 'www.betrieb24.at', '', null, undefined]) expect(mitTelefon(k), String(k)).toBe(false);
  });

  it('ein alter Stand hat keine Rechtstexte; ein neuer liest sich ganz', () => {
    expect(rechtLesen(undefined)).toBeNull();
    expect(rechtLesen({ verbraucher: true, agb: { pdf: { sha256: 'a'.repeat(64), name: 'AGB.pdf', bytes: 9 } }, belehrung: 'B' }))
      .toMatchObject({ verbraucher: true, agb: { pdf: { name: 'AGB.pdf' } }, belehrung: 'B', formular: null });
  });
});

describe('Text-PDF', () => {
  it('ein gültiges PDF: Kopf, Verweistabelle an der richtigen Stelle, Umlaute in WinAnsi, Klammern maskiert', () => {
    const pdf = textPdf([{ art: 'titel', text: 'Bestätigung (Annahme)' }, { art: 'absatz', text: 'Grüße — € 3.240,00 „gut“' }], { fuss: 'AN-1' });
    const text = latin1(pdf);
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    const stelle = Number(/startxref\n(\d+)\n/.exec(text)![1]);
    expect(text.slice(stelle, stelle + 4)).toBe('xref');
    // Jeder Eintrag der Tabelle zeigt auf „n 0 obj“.
    const eintraege = [...text.slice(stelle).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
    eintraege.forEach((s, i) => expect(text.slice(s, s + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    expect(text).toContain('(Best\xe4tigung \\(Annahme\\)) Tj');
    expect(text).toContain('Gr\xfc\xdfe \x97 \x80 3.240,00 \x84gut\x93');
    expect(text).toContain('(AN-1 \xb7 Seite 1 von 1) Tj');
  });

  it('lange Texte brechen um und laufen über Seiten — auch 60.000 Zeichen AGB', () => {
    const lang = textPdf([{ art: 'absatz', text: 'Wort '.repeat(12_000) }]);
    const seiten = Number(/\/Count (\d+)/.exec(latin1(lang))![1]);
    expect(seiten).toBeGreaterThan(5);
    expect(latin1(lang)).toContain(`Seite ${seiten} von ${seiten}`);
    for (const zeile of umbrechen('a'.repeat(400), 10, false)) expect(zeile.length).toBeLessThan(400);
  });
});

describe('Bestätigung und Eingangsbestätigung', () => {
  it('Bestätigung: Nachweis mit Prüfsumme, Zusammenfassung, Frist — das Verlangen nur, wenn es gestellt ist', () => {
    const m = mailInhalt(DATEN);
    expect(m.betreff).toBe('Bestätigung Ihrer Annahme: Angebot AN-2026-0042 — Perl GmbH');
    expect(m.dateiname).toBe('Annahme_AN-2026-0042.pdf');
    expect(m.text).toContain('Angenommen von: Maria Huber');
    expect(m.text).toContain('Zeitpunkt: 06.11.2026, 14:05');
    expect(m.text).toContain(`Prüfsumme des angenommenen Stands (SHA-256): ${'f'.repeat(64)}`);
    expect(m.text).toContain('Sie können den Vertrag bis 20.11.2026 widerrufen');
    expect(m.text).not.toContain('§ 10 FAGG');
    const inhalt = JSON.stringify(m.pdf);
    expect(inhalt).toContain('Belehrung über das Rücktrittsrecht');
    expect(inhalt).toContain('Muster-Widerrufsformular');
    expect(inhalt).toContain('AGB der Firma.');
    expect(inhalt).toContain('Gastherme (Brennwert)');
    // A-8: angenommen sind auch die Bedingungen — sie stehen im Anhang; ohne sie kein Abschnitt.
    expect(m.pdf).not.toContainEqual({ art: 'ueberschrift', text: 'Bedingungen' });
    const mitBedingungen = mailInhalt({ ...DATEN, angebot: { ...DATEN.angebot, bedingungen: '30 % Anzahlung.' } }).pdf;
    expect(mitBedingungen).toContainEqual({ art: 'ueberschrift', text: 'Bedingungen' });
    expect(mitBedingungen).toContainEqual({ art: 'absatz', text: '30 % Anzahlung.' });
    expect(mailInhalt({ ...DATEN, verlangt: true }).text).toContain('Ihr Verlangen nach § 10 FAGG:');
  });

  it('Eingangsbestätigung des Widerrufs: wer, wann, welches Angebot', () => {
    const m = mailInhalt({ ...DATEN, art: 'widerruf', widerrufName: 'Maria Huber', widerrufAm: '2026-11-08T09:30:00Z' });
    expect(m.betreff).toBe('Eingangsbestätigung: Widerruf zu Angebot AN-2026-0042 — Perl GmbH');
    expect(m.text).toContain('Eingegangen am: 08.11.2026, 10:30');
    expect(m.dateiname).toBe('Widerruf_AN-2026-0042.pdf');
  });

  it('die Rechtstexte für „Als PDF speichern“ — für Unternehmer nur die AGB', () => {
    expect(rechtstexteBloecke({ ...RECHT, verbraucher: false }, 'Perl GmbH').map((b) => b.text?.slice(0, 20)))
      .toEqual(['Geschäftsbedingungen', 'AGB der Firma.']);
  });

  it('bleibt gleich: ohne weitere Anhänge dieselbe Mail wie bisher — mit ihnen ein Teil mehr', () => {
    const grund = {
      von: { adresse: 'a@b.at', name: 'Perl' }, an: ['c@d.at'], betreff: 'B', text: 'T', datum: new Date('2026-11-06T10:00:00Z'),
      kennung: 'abc', anhang: { name: 'A.pdf', mime: 'application/pdf', inhalt: new Uint8Array([37, 80, 68, 70]) },
    };
    expect(mimeNachricht({ ...grund, weitere: [] })).toBe(mimeNachricht(grund));
    const mit = mimeNachricht({ ...grund, weitere: [{ name: 'AGB 2026.pdf', mime: 'application/pdf', inhalt: new Uint8Array([1]) }] });
    expect(mit.match(/Content-Disposition: attachment/g)).toHaveLength(2);
    expect(mit).toContain('filename="AGB_2026.pdf"');
  });

  it('Push: der Widerruf ist eine eigene Meldung', () => {
    const m = textAngebotLink({ angebot: 'q', nummer: 'AN-1', entscheidung: 'widerrufen', name: 'Maria' }, 'l1');
    expect(m).toMatchObject({ title: 'Angebot AN-1 widerrufen', tag: 'angebot-link-l1-widerruf' });
    expect(textAngebotLink({ angebot: 'q', nummer: 'AN-1', entscheidung: 'angenommen' }, 'l1').tag).toBe('angebot-link-l1');
  });
});

describe('Die Wörter fürs Büro', () => {
  const basis = {
    id: 'l', quoteId: 'q', abrechnung: 'Pauschal', praefix: '', gueltigBis: '2026-12-01', schnappschussHash: 'h', erzeugtAm: 0,
    geoeffnetAnzahl: 1, angenommenAm: Date.parse('2026-11-06T13:05:00Z'), angenommenName: 'Maria Huber',
  } as AngebotLink;

  it('zurückgenommen und widerrufen in Worten', () => {
    expect(linkZustandText({ ...basis, zustand: 'zurueckgenommen', zurueckgenommenAm: '2026-11-09T10:00:00Z' }))
      .toBe('Angenommen von Maria Huber am 06.11.2026, 14:05, seit 09.11.2026 zurückgenommen — der Kunde liest „Nicht mehr beauftragt“');
    expect(linkZustandText({ ...basis, zustand: 'vertrag_widerrufen', vertragWiderrufenAm: Date.parse('2026-11-08T09:30:00Z'), widerrufName: 'Maria Huber', widerrufEmail: 'm@e.at' }))
      .toBe('Vom Kunden widerrufen am 08.11.2026, 10:30 (Maria Huber, m@e.at) — über „Vertrag widerrufen“ (§ 13a FAGG)');
  });

  it('was der Kunde zu den Rechtstexten angab, und ob die Bestätigung hinausging', () => {
    expect(rechtText({ ...basis, zustand: 'angenommen', fassung: 2, verbraucher: true, mitAgb: false, rechtstexteGelesen: true, vorzeitigVerlangt: false, fristEnde: '2026-11-20' }))
      .toBe('Verbraucher, Belehrung gelesen, kein Beginn vor Fristende verlangt, Rücktrittsfrist bis 20.11.2026');
    expect(rechtText({ ...basis, zustand: 'angenommen', fassung: 1 })).toBe('');
    expect(bestaetigungText({ zustand: 'versendet', am: '2026-11-06T13:06:00Z' }, 'm@e.at', 'Bestätigung'))
      .toBe('Bestätigung an m@e.at versendet am 06.11.2026, 14:06');
    expect(bestaetigungText({ zustand: 'gescheitert', fehler: '550' }, 'm@e.at', 'Bestätigung')).toBe('Bestätigung an m@e.at: nicht hinausgegangen (550)');
    expect(bestaetigungText(null, null, 'Bestätigung')).toBe('Bestätigung: keine E-Mail-Adresse — bitte selbst senden');
  });
});
