import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { forwardRef, useImperativeHandle } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { AnnahmeAntwort, AnnahmeAnfrage, AnnahmeStand } from '@/lib/db/angebotAnnahme';

/**
 * DIE SEITE DES ANNAHME-LINKS (M02a, A06) — für den Kunden, ohne Anmeldung.
 *
 * Alle Zustände: wird geladen; Angebot; angenommen (Bestätigung); bereits
 * angenommen; abgelehnt; nicht (mehr) gültig (eine Meldung für unbekannt,
 * abgelaufen, widerrufen — und für einen falsch geformten Schlüssel, der gar
 * nicht erst hinausgeht); zu viele Aufrufe; Fehler mit „Erneut versuchen“.
 * Dazu: Pflichtangaben vor dem Senden, das PDF aus dem Stand, nichts im
 * Speicher des Browsers.
 *
 * SEIT „ANNAHME PER LINK RECHTSSICHER“ (D2-C13, K-4, K-8, N-A-1): der Knopf
 * heißt „Zahlungspflichtig annehmen“ (§ 8 Abs 2 FAGG); Angaben, Positionen,
 * Rechtstexte und Zusammenfassung stehen vor ihm; Verbraucher geben E-Mail
 * und „gelesen“ an; „Nicht mehr beauftragt“ und „Vertrag widerrufen“.
 * Gegenprobe (gesehen): mit der Seite von vorher sind die neuen Fälle rot —
 * das Annahme-Blatt stand vor den Positionen, der Knopf hieß „Verbindlich
 * annehmen“, und Rechtstexte, Rücknahme und Widerruf gab es nicht.
 */

const SCHLUESSEL = 'K'.repeat(43);
const BILD = 'data:image/png;base64,iVBORw0KGgo=';

/* Das Unterschriftsfeld zeichnet auf ein Canvas — in jsdom gibt es keins (wie `WorkSheetView.test.tsx`). */
vi.mock('@/components/SignaturePad', () => ({
  default: forwardRef<{ bildLesen: () => string | null }, { titel: string; onChange: (gesetzt: boolean) => void }>(
    function Feld({ titel, onChange }, ref) {
      useImperativeHandle(ref, () => ({ bildLesen: () => BILD }));
      return <button type="button" onClick={() => onChange(true)}>{titel} zeichnen</button>;
    },
  ),
}));

const anfrage = vi.fn<(a: AnnahmeAnfrage) => Promise<AnnahmeAntwort>>();
vi.mock('@/lib/db/angebotAnnahme', () => ({
  annahmeAnfrage: (a: AnnahmeAnfrage) => anfrage(a),
}));
const pdf = vi.fn<(o: unknown) => Promise<void>>(async () => undefined);
vi.mock('@/features/quotes/angebotPdf', () => ({ downloadAngebotPdf: (o: unknown) => pdf(o) }));

const STAND: AnnahmeStand = {
  angebot: {
    id: '', companyId: '', status: 'Versendet', kalkulierteStunden: 0,
    quoteNumber: 'AN-2026-0042', quoteDate: '2026-11-02', validUntil: '2026-12-02',
    customerName: 'Familie Huber', address: 'Gartenweg 3, 2340 Mödling', notes: 'Therme im Keller.',
    vatRate: 0.2, discount: null, discountAmount: 0, subtotalNetto: 2700, totalNetto: 2700, totalVat: 540, totalBrutto: 3240,
    positions: [
      { label: 'Gastherme', qty: 1, unit: 'Stk', unitPrice: 2400, netto: 2400 },
      { label: 'Montage', qty: 4, unit: 'h', unitPrice: 75, netto: 300 },
    ],
  },
  kunde: { name: 'Familie Huber', address: 'Hauptstraße 1, 2340 Mödling' },
  aussteller: { name: 'Perl Installationen GmbH', addressLine: 'Werkstraße 1, 1100 Wien', contactLine: 'office@perl.at' },
  // Ein Stand ohne Rechtstexte (`fassung: 1`) — wie jeder Link vor dem Paket „Annahme per Link rechtssicher“.
  recht: null,
};

const OFFEN: AnnahmeAntwort = { zustand: 'offen', gueltigBis: '2026-12-02', stand: STAND, pruefsumme: 'f'.repeat(64) };

const { default: AngebotAnnahmeSeite } = await import('@/features/angebotAnnahme/AngebotAnnahmeSeite');

function zeige(hash = `#${SCHLUESSEL}`) {
  window.history.replaceState(null, '', `/angebot/annehmen${hash}`);
  return render(
    <MemoryRouter>
      <AngebotAnnahmeSeite />
    </MemoryRouter>,
  );
}

let gespeichert: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  anfrage.mockReset();
  pdf.mockClear();
  gespeichert = vi.spyOn(Storage.prototype, 'setItem');
});
afterEach(() => {
  // Nichts im Speicher des Browsers — weder Schlüssel noch Name noch Unterschrift.
  expect(gespeichert).not.toHaveBeenCalled();
  gespeichert.mockRestore();
});

describe('Die Seite des Annahme-Links', () => {
  it('lädt mit dem Schlüssel aus dem Fragment und zeigt das Angebot', async () => {
    let fertig: (a: AnnahmeAntwort) => void = () => undefined;
    anfrage.mockImplementationOnce(() => new Promise((r) => { fertig = r; }));
    zeige();
    expect(screen.getByText('Das Angebot wird geladen …')).toBeInTheDocument();
    expect(anfrage).toHaveBeenCalledWith({ aktion: 'abruf', schluessel: SCHLUESSEL });
    fertig(OFFEN);
    expect(await screen.findByRole('heading', { name: 'Positionen (2)' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Angebot' })).toBeInTheDocument();
    // Von wem: der Betrieb im Briefkopf und unter „Von“.
    expect(screen.getAllByText('Perl Installationen GmbH').length).toBeGreaterThan(0);
    expect(screen.getByText('AN-2026-0042')).toBeInTheDocument();
    const positionen = screen.getByRole('heading', { name: 'Positionen (2)' }).closest('section')!;
    expect(within(positionen).getByText('Gastherme')).toBeInTheDocument();
    expect(within(positionen).getByText('Brutto').nextSibling).toHaveTextContent(/3.240,00/);
    expect(screen.getByText('Therme im Keller.')).toBeInTheDocument();
    expect(screen.getByText('Gartenweg 3, 2340 Mödling')).toBeInTheDocument();
    expect(screen.getByText('f'.repeat(64))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Zahlungspflichtig annehmen' })).toBeInTheDocument();
  });

  /*
    V11 (24.12.2026): Summe und nächster Schritt in einem Blatt zuoberst.
    Gegenprobe: davor lagen Summe und „Zur Annahme ↓“ im Seitenkopf, „Als PDF“
    schwebte am Handy über dem Angebot — das Blatt gab es nicht.
  */
  it('zeigt Summe, Gültigkeit und nächsten Schritt im ersten Blatt — gefüllt ist nur „Zahlungspflichtig annehmen“', async () => {
    anfrage.mockResolvedValueOnce(OFFEN);
    zeige();
    const weg = await screen.findByRole('button', { name: 'Zur Annahme ↓' });
    const blatt = weg.closest('section')!;
    expect(blatt).toBe(document.querySelector('main section'));
    expect(within(blatt).getByText('Brutto').nextSibling).toHaveTextContent(/3.240,00/);
    expect(within(blatt).getByText('Netto').nextSibling).toHaveTextContent(/2.700,00/);
    expect(within(blatt).getByText('Angebot gültig bis')).toBeInTheDocument();
    expect(within(blatt).getByRole('button', { name: 'PDF laden' })).toBeInTheDocument();
    const gefuellt = screen.getAllByRole('button').filter((b) => /(^|\s)bg-(petrol|brand|accent-deep)(\s|$)/.test(b.className)).map((b) => b.textContent);
    expect(gefuellt).toEqual(['Zahlungspflichtig annehmen']);
  });

  it('„gültig bis“ steht einmal da, die Bedingungen vor den Rechtstexten und der Erklärung (D2-T17, A-8)', async () => {
    anfrage.mockResolvedValueOnce({ ...OFFEN, stand: { ...OFFEN.stand, angebot: { ...OFFEN.stand.angebot, bedingungen: '30 % Anzahlung bei Auftrag.' } } });
    zeige();
    const titel = await screen.findByRole('heading', { name: 'Bedingungen' });
    expect(screen.getAllByText(/gültig bis/i)).toHaveLength(1);
    const danach = (el: Element) => !!(titel.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(titel.closest('section')).toHaveTextContent('30 % Anzahlung bei Auftrag.');
    expect(danach(screen.getByText('Therme im Keller.'))).toBe(false);
    expect(danach(screen.getByRole('button', { name: 'Zahlungspflichtig annehmen' }))).toBe(true);
  });

  it('bleibt gleich: ohne Bedingungen keine Karte; ein technischer Fehlertext kommt nicht zum Kunden', async () => {
    const nutzer = userEvent.setup();
    anfrage.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    zeige();
    expect(await screen.findByText(/Das Angebot ließ sich nicht laden\. Keine Verbindung zum Server/)).toBeInTheDocument();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
    anfrage.mockResolvedValueOnce(OFFEN);
    await nutzer.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await screen.findByRole('heading', { name: 'Anmerkungen' });
    expect(screen.queryByRole('heading', { name: 'Bedingungen' })).toBeNull();
  });

  it('nimmt erst mit Name, Bestätigung und Unterschrift an — dann die Bestätigung mit Datum', async () => {
    const nutzer = userEvent.setup();
    anfrage.mockResolvedValueOnce(OFFEN);
    zeige();
    const knopf = await screen.findByRole('button', { name: 'Zahlungspflichtig annehmen' });
    await nutzer.click(knopf);
    expect(await screen.findByText(/Bitte Ihren Namen angeben/)).toBeInTheDocument();
    await nutzer.type(screen.getByLabelText(/Ihr Name/), '  Maria Huber ');
    await nutzer.click(knopf);
    expect(await screen.findByText(/Bitte bestätigen/)).toBeInTheDocument();
    await nutzer.click(screen.getByLabelText('Ich nehme dieses Angebot verbindlich an.'));
    await nutzer.click(knopf);
    expect(await screen.findByText('Bitte im Feld unterschreiben.')).toBeInTheDocument();
    expect(anfrage).toHaveBeenCalledTimes(1);

    anfrage.mockResolvedValueOnce({ ...OFFEN, zustand: 'angenommen', entschiedenAm: '2026-11-06T13:05:00Z', name: 'Maria Huber', neu: true });
    await nutzer.click(screen.getByRole('button', { name: 'Ihre Unterschrift zeichnen' }));
    await nutzer.click(knopf);
    await waitFor(() => expect(anfrage).toHaveBeenLastCalledWith({
      aktion: 'annehmen', schluessel: SCHLUESSEL, name: 'Maria Huber', bestaetigt: true, unterschrift: BILD,
    }));
    expect(await screen.findByText(/Vielen Dank\. Sie haben das Angebot am 06\.11\.2026, 14:05 verbindlich angenommen \(Maria Huber\)\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Zahlungspflichtig annehmen' })).toBeNull();
    // Das PDF bleibt.
    expect(screen.getByRole('button', { name: 'PDF laden' })).toBeInTheDocument();
  });

  it('ein zweiter Aufruf zeigt „Bereits angenommen am …“ — ohne Formular', async () => {
    anfrage.mockResolvedValueOnce({ ...OFFEN, zustand: 'angenommen', entschiedenAm: '2026-11-05T08:00:00Z', name: 'Maria Huber' });
    zeige();
    expect(await screen.findByText('Bereits angenommen am 05.11.2026, 09:00 von Maria Huber.')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Ihr Name/)).toBeNull();
  });

  it('ablehnen mit Name und freiwilligem Grund', async () => {
    const nutzer = userEvent.setup();
    anfrage.mockResolvedValueOnce(OFFEN);
    zeige();
    await nutzer.click(await screen.findByRole('button', { name: 'Ablehnen …' }));
    expect(screen.queryByLabelText('Ich nehme dieses Angebot verbindlich an.')).toBeNull();
    await nutzer.type(screen.getByLabelText(/Ihr Name/), 'Maria Huber');
    await nutzer.type(screen.getByLabelText('Grund (freiwillig)'), 'Zu teuer');
    anfrage.mockResolvedValueOnce({ ...OFFEN, zustand: 'abgelehnt', entschiedenAm: '2026-11-06T13:05:00Z', name: 'Maria Huber', neu: true });
    await nutzer.click(screen.getByRole('button', { name: 'Angebot ablehnen' }));
    await waitFor(() => expect(anfrage).toHaveBeenLastCalledWith({ aktion: 'ablehnen', schluessel: SCHLUESSEL, name: 'Maria Huber', grund: 'Zu teuer' }));
    expect(await screen.findByText(/Sie haben das Angebot am 06\.11\.2026, 14:05 abgelehnt/)).toBeInTheDocument();
  });

  it('nicht (mehr) gültig: eine Meldung — ein falsch geformter Schlüssel geht gar nicht erst hinaus', async () => {
    zeige('#zu-kurz');
    expect(await screen.findByRole('heading', { level: 1, name: 'Link nicht gültig' })).toBeInTheDocument();
    expect(anfrage).not.toHaveBeenCalled();
  });

  /*
    A4 (Durchsicht 15.11.2026): der Link einer überholten Fassung. Vorher
    stand dort das alte Angebot zum Unterschreiben — jetzt sagt die Seite,
    dass es eine neuere gibt, ohne den überholten Inhalt und ohne Formular.
  */
  it('überholte Fassung: „Es gibt eine neuere Fassung“, ohne Inhalt und ohne Annehmen', async () => {
    anfrage.mockResolvedValueOnce({ zustand: 'neuere_fassung', firma: 'Perl Installationen', angebot: 'AN-2026-0008' });
    zeige();
    expect(await screen.findByRole('heading', { level: 1, name: 'Es gibt eine neuere Fassung' })).toBeInTheDocument();
    expect(screen.getByText(/Zu diesem Angebot \(AN-2026-0008\) hat Perl Installationen inzwischen eine neuere Fassung erstellt/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /annehmen/i })).toBeNull();
    expect(screen.queryByText('Link nicht gültig')).toBeNull();
  });

  it('dieselbe Meldung, wenn der Server den Link nicht kennt', async () => {
    anfrage.mockResolvedValueOnce({ zustand: 'ungueltig' });
    zeige();
    expect(await screen.findByText(/Dieser Link ist nicht \(mehr\) gültig/)).toBeInTheDocument();
  });

  it('zu viele Aufrufe und ein Fehler: mit „Erneut versuchen“', async () => {
    const nutzer = userEvent.setup();
    anfrage.mockResolvedValueOnce({ zustand: 'zu_viele', grund: 'Dieser Link wurde in der letzten Stunde zu oft aufgerufen.' });
    const r = zeige();
    expect(await screen.findByText(/zu oft aufgerufen/)).toBeInTheDocument();
    r.unmount();

    anfrage.mockRejectedValueOnce(new Error('Der Dienst ist gerade nicht erreichbar.'));
    zeige();
    expect(await screen.findByText(/Das Angebot ließ sich nicht laden/)).toBeInTheDocument();
    anfrage.mockResolvedValueOnce(OFFEN);
    await nutzer.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByRole('button', { name: 'Zahlungspflichtig annehmen' })).toBeInTheDocument();
  });

  it('meldet der Server einen Fehler der Angaben, steht er am Formular — die Seite bleibt', async () => {
    const nutzer = userEvent.setup();
    anfrage.mockResolvedValueOnce(OFFEN);
    zeige();
    await nutzer.type(await screen.findByLabelText(/Ihr Name/), 'Maria Huber');
    await nutzer.click(screen.getByLabelText('Ich nehme dieses Angebot verbindlich an.'));
    await nutzer.click(screen.getByRole('button', { name: 'Ihre Unterschrift zeichnen' }));
    anfrage.mockResolvedValueOnce({ zustand: 'fehler', grund: 'Bitte im Feld unterschreiben.' });
    await nutzer.click(screen.getByRole('button', { name: 'Zahlungspflichtig annehmen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Bitte im Feld unterschreiben.');
    expect(screen.getByRole('button', { name: 'Zahlungspflichtig annehmen' })).toBeInTheDocument();
  });

  it('lesen vor unterschreiben: Angaben, Positionen und Zusammenfassung stehen vor dem Knopf (D2-C13, K-8)', async () => {
    anfrage.mockResolvedValueOnce(OFFEN);
    zeige();
    const knopf = await screen.findByRole('button', { name: 'Zahlungspflichtig annehmen' });
    const vorher = (el: Element) => !!(el.compareDocumentPosition(knopf) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(vorher(screen.getByRole('heading', { name: 'Positionen (2)' }))).toBe(true);
    expect(vorher(screen.getByText('Angaben'))).toBe(true);
    expect(vorher(screen.getByText('Therme im Keller.'))).toBe(true);
    const zusammen = screen.getByRole('group', { name: 'Zusammenfassung' });
    expect(zusammen).toHaveTextContent('Angebot AN-2026-0042 vom 02.11.2026 — Gastherme, Montage — Gesamtpreis € 3.240,00 inkl. 20 % USt');
    expect(vorher(zusammen)).toBe(true);
    // Der Weg nach unten — ohne das Fragment anzufassen (es ist der Schlüssel).
    expect(screen.getByRole('button', { name: 'Zur Annahme ↓' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Verbindlich annehmen' })).toBeNull();
  });

  it('„PDF laden“ erzeugt das Angebot aus dem Stand — mit den Firmendaten des Versands', async () => {
    const nutzer = userEvent.setup();
    anfrage.mockResolvedValueOnce(OFFEN);
    zeige();
    await nutzer.click(await screen.findByRole('button', { name: 'PDF laden' }));
    await waitFor(() => expect(pdf).toHaveBeenCalledTimes(1));
    expect(pdf.mock.calls[0][0]).toMatchObject({
      company: { name: 'Perl Installationen GmbH', addressLine: 'Werkstraße 1, 1100 Wien' },
      // A-5: der Empfänger aus dem Schnappschuss, als Stand am Angebot.
      quote: { quoteNumber: 'AN-2026-0042', totalBrutto: 3240, empfaengerStand: { name: 'Familie Huber', address: 'Hauptstraße 1, 2340 Mödling' } },
    });
  });
});

const RECHT_VERBRAUCHER = {
  verbraucher: true,
  agb: { text: 'Es gelten die AGB der Perl Installationen GmbH.' },
  belehrung: 'Widerrufsbelehrung\n\nSie haben das Recht, binnen vierzehn Tagen …',
  formular: 'Muster-Widerrufsformular\n\n– An Perl Installationen GmbH:',
  musterFassung: 'Muster nach Anhang I FAGG',
  belehrungEigen: false,
};
const OFFEN_VERBRAUCHER: AnnahmeAntwort = { ...OFFEN, stand: { ...STAND, recht: RECHT_VERBRAUCHER } };

describe('Rechtstexte für Verbraucher (K-4)', () => {
  it('AGB, Belehrung und Formular stehen vor der Erklärung — aufklappbar, als PDF zu speichern', async () => {
    anfrage.mockResolvedValueOnce(OFFEN_VERBRAUCHER);
    zeige();
    const knopf = await screen.findByRole('button', { name: 'Zahlungspflichtig annehmen' });
    const texte = screen.getByText('Rechtstexte').closest('section')!;
    expect(within(texte).getByText('Geschäftsbedingungen von Perl Installationen GmbH')).toBeInTheDocument();
    expect(within(texte).getByText('Belehrung über das Rücktrittsrecht')).toBeInTheDocument();
    expect(within(texte).getByText('Muster-Widerrufsformular', { selector: '.kurz-name' })).toBeInTheDocument();
    expect(within(texte).getByRole('button', { name: 'Rechtstexte als PDF laden' })).toBeInTheDocument();
    expect(texte.compareDocumentPosition(knopf) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('ohne „gelesen“ oder ohne E-Mail geht nichts hinaus — dann mit E-Mail, „gelesen“ und dem freiwilligen Verlangen', async () => {
    const nutzer = userEvent.setup();
    anfrage.mockResolvedValueOnce(OFFEN_VERBRAUCHER);
    zeige();
    const knopf = await screen.findByRole('button', { name: 'Zahlungspflichtig annehmen' });
    await nutzer.type(screen.getByLabelText(/Ihr Name/), 'Maria Huber');
    await nutzer.click(screen.getByLabelText('Ich nehme dieses Angebot verbindlich an.'));
    await nutzer.click(screen.getByRole('button', { name: 'Ihre Unterschrift zeichnen' }));
    await nutzer.click(knopf);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Geschäftsbedingungen und die Belehrung über das Rücktrittsrecht gelesen/);
    await nutzer.click(screen.getByLabelText('Ich habe die Geschäftsbedingungen und die Belehrung über das Rücktrittsrecht gelesen.'));
    await nutzer.click(knopf);
    expect(await screen.findByRole('alert')).toHaveTextContent(/E-Mail-Adresse/);
    expect(anfrage).toHaveBeenCalledTimes(1);
    // Das Verlangen nach § 10 ist nicht vorgewählt und nennt den Betrieb.
    const verlangen = screen.getByLabelText(/Ich verlange ausdrücklich, dass Perl Installationen GmbH vor Ablauf der Rücktrittsfrist/);
    expect(verlangen).not.toBeChecked();
    await nutzer.click(verlangen);
    await nutzer.type(screen.getByLabelText(/Ihre E-Mail-Adresse/), 'maria@example.at');
    anfrage.mockResolvedValueOnce({
      ...OFFEN_VERBRAUCHER, zustand: 'angenommen', entschiedenAm: '2026-11-06T13:05:00Z', name: 'Maria Huber', neu: true,
      email: 'maria@example.at', bestaetigung: 'versendet', widerrufBis: '2026-11-20',
    });
    await nutzer.click(knopf);
    await waitFor(() => expect(anfrage).toHaveBeenLastCalledWith({
      aktion: 'annehmen', schluessel: SCHLUESSEL, name: 'Maria Huber', bestaetigt: true, unterschrift: BILD,
      email: 'maria@example.at', gelesen: true, verlangt: true,
    }));
    expect(await screen.findByText('Die Bestätigung mit den Rechtstexten wurde an maria@example.at gesendet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Vertrag widerrufen' })).toBeInTheDocument();
  });

  it('Unternehmer: AGB und „gelesen“, aber keine Belehrung, keine E-Mail, kein Verlangen', async () => {
    anfrage.mockResolvedValueOnce({ ...OFFEN, stand: { ...STAND, recht: { ...RECHT_VERBRAUCHER, verbraucher: false, belehrung: null, formular: null } } });
    zeige();
    await screen.findByRole('button', { name: 'Zahlungspflichtig annehmen' });
    expect(screen.getByLabelText('Ich habe die Geschäftsbedingungen gelesen.')).toBeInTheDocument();
    expect(screen.queryByText('Belehrung über das Rücktrittsrecht')).toBeNull();
    expect(screen.queryByLabelText(/Ihre E-Mail-Adresse/)).toBeNull();
    expect(screen.queryByLabelText(/Ich verlange ausdrücklich/)).toBeNull();
  });

  it('bleibt gleich: ein Stand ohne Rechtstexte zeigt weder Rechtstexte noch Kästchen dazu', async () => {
    anfrage.mockResolvedValueOnce(OFFEN);
    zeige();
    await screen.findByRole('button', { name: 'Zahlungspflichtig annehmen' });
    expect(screen.queryByText('Rechtstexte')).toBeNull();
    expect(screen.queryByLabelText(/gelesen/)).toBeNull();
    expect(screen.queryByLabelText(/Ihre E-Mail-Adresse/)).toBeNull();
  });
});

describe('Rücktrittsfunktion und Zustände nach der Annahme (§ 13a FAGG, K-8, N-A-1)', () => {
  const ANGENOMMEN: AnnahmeAntwort = {
    ...OFFEN_VERBRAUCHER, zustand: 'angenommen', entschiedenAm: '2026-11-06T13:05:00Z', name: 'Maria Huber',
    email: 'maria@example.at', widerrufBis: '2026-11-20',
  };

  it('„Vertrag widerrufen“, dann Name, Angebot, E-Mail, dann „Widerruf bestätigen“ und „Widerrufen am …“', async () => {
    const nutzer = userEvent.setup();
    anfrage.mockResolvedValueOnce(ANGENOMMEN);
    zeige();
    expect(await screen.findByText(/Sie können den Vertrag bis 20\.11\.2026 ohne Angabe von Gründen widerrufen/)).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Vertrag widerrufen' }));
    const form = screen.getByRole('form', { name: 'Vertrag widerrufen' });
    expect(within(form).getByLabelText('Angebot')).toHaveValue('AN-2026-0042');
    expect(within(form).getByLabelText(/Ihr Name/)).toHaveValue('Maria Huber');
    expect(within(form).getByLabelText(/Ihre E-Mail-Adresse/)).toHaveValue('maria@example.at');
    anfrage.mockResolvedValueOnce({
      ...ANGENOMMEN, zustand: 'vertrag_widerrufen', widerrufBis: undefined, widerrufenAm: '2026-11-08T09:30:00Z',
      widerrufName: 'Maria Huber', widerrufEmail: 'maria@example.at', widerrufBestaetigung: 'versendet', neu: true,
    });
    await nutzer.click(within(form).getByRole('button', { name: 'Widerruf bestätigen' }));
    await waitFor(() => expect(anfrage).toHaveBeenLastCalledWith({
      aktion: 'widerrufen', schluessel: SCHLUESSEL, name: 'Maria Huber', email: 'maria@example.at',
    }));
    expect(await screen.findByText('Sie haben den Vertrag am 08.11.2026, 10:30 widerrufen. Die Eingangsbestätigung wurde an maria@example.at gesendet.'))
      .toBeInTheDocument();
    expect(screen.getAllByText('Widerrufen').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Vertrag widerrufen' })).toBeNull();
  });

  /*
    „GESENDET“ NUR, WAS GESENDET IST (Prüfung 24.12.2026, § 13a FAGG). Ohne
    Mailversand gibt es keinen Versandstand; nach dem Neuladen stand trotzdem
    „wurde gesendet“. Gegenprobe (gesehen): am alten Stand rot.
  */
  it.each([
    [undefined, /Eingangsbestätigung an maria@example\.at ließ sich nicht sofort senden/, /Die Bestätigung an maria@example\.at ließ sich nicht sofort senden/],
    ['gescheitert', /Eingangsbestätigung an maria@example\.at ließ sich nicht sofort senden/, /Die Bestätigung an maria@example\.at ließ sich nicht sofort senden/],
    ['laeuft', /Eingangsbestätigung wird an maria@example\.at gesendet/, /Die Bestätigung mit den Rechtstexten wird an maria@example\.at gesendet/],
    ['versendet', /Eingangsbestätigung wurde an maria@example\.at gesendet/, /Die Bestätigung mit den Rechtstexten wurde an maria@example\.at gesendet/],
  ] as const)('Versandstand %s: Widerruf und Annahme sagen, was ist', async (stand, widerruf, annahme) => {
    anfrage.mockResolvedValueOnce({
      ...ANGENOMMEN, zustand: 'vertrag_widerrufen', widerrufBis: undefined, widerrufenAm: '2026-11-08T09:30:00Z',
      widerrufName: 'Maria Huber', widerrufEmail: 'maria@example.at', ...(stand ? { widerrufBestaetigung: stand } : {}),
    });
    const { unmount } = zeige();
    expect(await screen.findByText(widerruf)).toBeInTheDocument();
    unmount();
    anfrage.mockResolvedValueOnce({ ...ANGENOMMEN, ...(stand ? { bestaetigung: stand } : {}) });
    zeige();
    expect(await screen.findByText(annahme)).toBeInTheDocument();
  });

  it('ohne Frist (Unternehmer, abgelaufen, alter Link) kein „Vertrag widerrufen“', async () => {
    anfrage.mockResolvedValueOnce({ ...ANGENOMMEN, widerrufBis: undefined });
    zeige();
    expect(await screen.findByText(/Bereits angenommen am/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Vertrag widerrufen' })).toBeNull();
  });

  it('nach der Rücknahme: „Nicht mehr beauftragt“ mit beiden Daten und dem Ansprechpartner — ohne den internen Grund', async () => {
    anfrage.mockResolvedValueOnce({
      ...ANGENOMMEN, widerrufBis: undefined, zustand: 'zurueckgenommen', zurueckgenommenAm: '2026-11-09T10:00:00Z',
      // Ein Feld, das der Server nie schickt — die Seite zeigt so etwas auch dann nicht.
      ...({ annahme_zurueckgenommen_grund: 'Interner Grund XYZ' } as object),
    } as AnnahmeAntwort);
    zeige();
    expect((await screen.findAllByText('Nicht mehr beauftragt')).length).toBeGreaterThan(0);
    expect(screen.getByText(
      'Sie haben dieses Angebot am 06.11.2026 angenommen. Perl Installationen GmbH führt es seit 09.11.2026 nicht mehr als Auftrag. '
      + 'Ihr Nachweis der Annahme (Name, Unterschrift, Zeitpunkt) bleibt bei Perl Installationen GmbH gespeichert. '
      + 'Fragen dazu beantwortet Perl Installationen GmbH: office@perl.at.',
    )).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Interner Grund XYZ');
    expect(screen.queryByText(/verbindlich angenommen/)).toBeNull();
  });
});
