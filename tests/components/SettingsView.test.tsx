import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';
import type { Company } from '@/types';
import type { Kostensaetze } from '@/lib/db/kosten';
import { todayStr } from '@/lib/time';

/**
 * Die Sätze des Betriebs — und die Falle, die hier stand.
 *
 * AUS DEM BETRIEB GEMELDET: „Die Nachkalkulation sagt, man muss in den
 * Einstellungen den Betrag festlegen, ich finde aber kein Feld." Das Feld war
 * da. Was fehlte, war die Wahrheit darin: es zeigte 42 und 28 — eine
 * Hausnummer, sichtbar im Formular, aber nirgends gespeichert.
 *
 * Daraus wurden zwei Fehler auf einmal:
 *
 *   1. Die Nachkalkulation meldete „Kostensätze fehlen", während daneben zwei
 *      ausgefüllte Felder standen. Wer das sieht, sucht das Feld woanders.
 *   2. Wer aus einem beliebigen anderen Grund auf Speichern drückte — etwa
 *      um das Zahlungsziel zu ändern —, schrieb die erfundene Zahl fest. Ab
 *      da beruhte jede Marge des Betriebs auf 42 €, die niemand entschieden
 *      hatte, und nichts wies mehr darauf hin.
 *
 * Der zweite ist der teurere: der erste nervt, der zweite lügt.
 */

// Die Signatur steht am Doppelgänger: der Test liest später die NUTZLAST des
// zweiten Arguments — was tatsächlich zum Betrieb geschrieben wird.
const updateCompany = vi.fn<(a0: string, a1: Record<string, unknown>) => Promise<void>>(
  async () => undefined,
);
/** Was der Zähler als Nächstes vergäbe (Launch-Check, K6). */
const naechsteNummern = vi.fn(async () => ({ rechnung: 1002, angebot: 4, baustelle: 5 }));
/*
  DAS JAHR DES SERVERS (G12) — absichtlich ein anderes als das des Geräts:
  nur so zeigt die Prüfung, woher die Vorschau ihr Jahr nimmt.
*/
const SERVERJAHR = new Date().getFullYear() + 5;
const naechsteNummernImJahr = vi.fn(async () => ({ jahr: SERVERJAHR, rechnung: 1002, angebot: 4, baustelle: 5 }));
const rechnungsvorgabenSpeichern = vi.fn<(a0: Record<string, unknown>) => Promise<void>>(
  async () => undefined,
);
vi.mock('@/lib/db/company', () => ({
  updateCompany: (id: string, daten: Record<string, unknown>) => updateCompany(id, daten),
  naechsteNummern: () => naechsteNummern(),
  naechsteNummernImJahr: () => naechsteNummernImJahr(),
  nummernschemaSetzen: (b: number, d: boolean) => nummernschemaSetzen(b, d),
  rechnungsvorgabenSpeichern: (v: Record<string, unknown>) => rechnungsvorgabenSpeichern(v),
}));
const umstellen = vi.fn<(d: Record<string, unknown>) => Promise<string>>(async () => 'umgestellt');
vi.mock('@/lib/db/urlaubsanspruch', () => ({ urlaubsjahrUmstellen: (d: Record<string, unknown>) => umstellen(d) }));
vi.mock('@/lib/db/users', () => ({ listUsers: vi.fn(async () => []) }));
const { listUsers } = await import('@/lib/db/users');
// Der zentrale Basiszinssatz (seit 05.10.2026) — hier leer, wie vor ihm.
vi.mock('@/lib/db/basiszins', () => ({ listBasiszinssaetze: vi.fn(async () => []) }));
/*
  Die Kostensätze kommen seit dem 29.09.2026 nicht mit dem Betrieb, sondern
  aus einer eigenen Tabelle, die nur die Spitze liest (offene Punkte B1).
*/
let gespeicherteKosten: Kostensaetze | null = null;
const kostensaetze = vi.fn(async () => gespeicherteKosten);
vi.mock('@/lib/db/kosten', () => ({ kostensaetze: () => kostensaetze() }));
const vorschlagen = vi.fn(async () => ({ gesetzt: 12, ohneEinkauf: 3, ohneAufschlag: 0 }));
vi.mock('@/lib/db/materials', () => ({
  verkaufspreiseVorschlagen: () => vorschlagen(),
  verkaufspreiseAbweichend: async () => ({
    gesamt: 1, vonProzent: 20, bisProzent: 20, stand: 's', feste: 0, einheitWeicht: 0,
    zeilen: [{ id: 'a', name: 'Bogen', artikelnummer: null, einheit: 'Stk', alt: 12.5, neu: 15, prozent: 20 }],
  }),
  verkaufspreiseNachziehen: vi.fn(),
}));

const nummernschemaSetzen = vi.fn<(beginn: number, durchlaufend: boolean) => Promise<number>>(async () => SERVERJAHR + 1);

let firma: Partial<Company> = { id: 'perl', name: 'Perl Installationen' };

/*
  Der angemeldete Nutzer ist EIN Objekt, nicht bei jedem Rendern ein neues.

  Die Ansicht hängt einen Effekt an `user`. Läge hier ein Objektliteral im
  Mock, bekäme sie bei jedem Rendern eine neue Identität: Effekt läuft,
  Zustand ändert sich, neu gezeichnet, Effekt läuft wieder — der Testlauf
  bleibt hängen, ohne eine einzige Zusicherung zu melden. Genau das ist beim
  Schreiben dieser Datei passiert.
*/
const NUTZER = {
  uid: 'chef',
  email: 'chefin@perl.at',
  name: 'Julian Deutsch',
  role: 'Geschäftsführung' as 'Geschäftsführung' | 'Buchhaltung',
  companyId: 'perl',
  docId: 'chef',
};
const reloadCompany = vi.fn();

vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: NUTZER, company: firma, reloadCompany }),
}));

const { default: SettingsView } = await import('@/features/settings/SettingsView');

function zeige(teil: 'saetze' | 'rechnung' | 'nummern' | 'personal' = 'saetze') {
  return render(
    <ToastProvider>
      <SettingsView teil={teil} />
    </ToastProvider>,
  );
}

const feld = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

beforeEach(() => {
  NUTZER.role = 'Geschäftsführung';
  updateCompany.mockClear();
  rechnungsvorgabenSpeichern.mockClear();
  firma = { id: 'perl', name: 'Perl Installationen' };
  gespeicherteKosten = null;
  kostensaetze.mockClear();
});

describe('Sätze je Einstufung (Testbericht 4.1)', () => {
  it('stehen ohne feste Vorgabe da und sagen, was leer heisst', async () => {
    zeige();
    expect(feld('Obermonteur').value).toBe('');
    expect(feld('Obermonteur').placeholder).toBe('leer = Facharbeitersatz');
    expect(feld('Lehrling, 1. Lehrjahr').placeholder).toBe('leer = Helfersatz');
  });

  it('speichert Verrechnungs- und Kostensatz je Stufe, eine 0 als 0', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.type(feld('Lehrling, 1. Lehrjahr'), '0');
    await nutzer.type(feld('Lehrling, 3. Lehrjahr'), '42');
    await nutzer.type(feld('Kosten Facharbeiterstunde'), '38,50');
    await nutzer.type(feld('Kosten Helferstunde'), '24');
    await nutzer.type(feld('Kosten Lehrling, 1. Lehrjahr'), '12,40');
    await nutzer.click(screen.getByRole('button', { name: 'Sätze speichern' }));

    const daten = updateCompany.mock.calls[0][1] as { rates: { stufen: unknown }; costRates: unknown };
    expect(daten.rates.stufen).toEqual({ lj1: 0, lj3: 42 });
    expect(daten.costRates).toEqual({ fach: 38.5, helper: 24, stufen: { lj1: 12.4 } });
  });

  it('liest gespeicherte Kosten je Stufe wieder ein', async () => {
    gespeicherteKosten = { fach: 40, helper: 26, stufen: { obermonteur: 45.5 } };
    zeige();
    await waitFor(() => expect(feld('Kosten Obermonteur').value).toBe('45,5'));
  });
});

describe('Materialaufschlag (Testbericht M31)', () => {
  it('speichert Standard und Warengruppe als Teil der Sätze', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.type(feld('Standard-Aufschlag'), '25');
    await nutzer.click(screen.getByRole('button', { name: 'Warengruppe hinzufügen' }));
    await nutzer.type(feld('Warengruppe'), '1201');
    await nutzer.type(feld('Aufschlag'), '40');
    await nutzer.click(screen.getByRole('button', { name: 'Sätze speichern' }));
    const daten = updateCompany.mock.calls[0][1] as { rates: { materialaufschlag: unknown } };
    expect(daten.rates.materialaufschlag).toEqual({ standard: 25, warengruppen: { '1201': 40 } });
  });

  // Der Kreis steht im Kopf, die Zeile unten: ohne den Cursor sähe man am Handy nicht, dass etwas entstanden ist.
  it('der Kreis im Kopf legt die Zeile an und setzt den Cursor hinein; „Verwerfen“ nimmt sie wieder weg', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(screen.getByRole('button', { name: 'Warengruppe hinzufügen' }));
    expect(feld('Warengruppe')).toHaveFocus();
    await nutzer.keyboard('1201');
    await nutzer.type(feld('Aufschlag'), '40');
    await nutzer.click(screen.getByRole('button', { name: 'Verwerfen' }));
    expect(screen.queryByLabelText('Warengruppe')).toBeNull();
  });

  it('schlägt Verkaufspreise nur auf Knopfdruck vor und sagt, was offen bleibt', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(screen.getByRole('button', { name: 'Verkaufspreise vorschlagen' }));
    await waitFor(() => expect(vorschlagen).toHaveBeenCalled());
    expect((await screen.findAllByText(/12 Verkaufspreise gesetzt — offen: 3 ohne Einkaufspreis/)).length).toBeGreaterThan(0);
  });

  it('M-5: „nachziehen“ öffnet die Vorschau und speichert dabei keine Sätze', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(screen.getByRole('button', { name: 'Verkaufspreise nachziehen …' }));
    expect(await screen.findByText(/1 kalkulierter Verkaufspreis passt nicht mehr zum Einkauf \(\+20 %\)/)).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: '1 Preis nachziehen' }));
    expect(updateCompany).not.toHaveBeenCalled();
  });
});

describe('Interne Kostensätze', () => {
  it('stehen leer da, solange der Betrieb keine hinterlegt hat', async () => {
    zeige();
    expect(feld('Kosten Facharbeiterstunde').value).toBe('');
    expect(feld('Kosten Helferstunde').value).toBe('');
    // Und die Ansicht sagt es auch, statt es nur nicht zu zeigen.
    expect(screen.getByText(/Noch nicht hinterlegt/)).toBeInTheDocument();
  });

  it('schreibt keine erfundenen Kosten, wenn nur die Sätze gespeichert werden', async () => {
    /*
      DER TEURE FALL. Wer das Zahlungsziel ändert und speichert, darf damit
      nicht nebenbei festlegen, was eine Arbeitsstunde den Betrieb kostet.
    */
    const nutzer = userEvent.setup();
    zeige();
    // Gespeichert wird nach einer Änderung (Speicherleiste, U1) — hier am Stundensatz.
    await nutzer.clear(feld('Monteur / Facharbeiter'));
    await nutzer.type(feld('Monteur / Facharbeiter'), '80');
    await nutzer.click(screen.getByRole('button', { name: 'Sätze speichern' }));

    expect(updateCompany).toHaveBeenCalled();
    expect(updateCompany.mock.calls[0][1]).not.toHaveProperty('costRates');
  });

  it('schreibt sie, sobald beide eingetragen sind', async () => {
    const nutzer = userEvent.setup();
    zeige();
    // Eingeben lässt es sich, sobald feststeht, dass nichts gespeichert ist.
    await waitFor(() => expect(feld('Kosten Facharbeiterstunde')).toBeEnabled());
    await nutzer.type(feld('Kosten Facharbeiterstunde'), '38,50');
    await nutzer.type(feld('Kosten Helferstunde'), '24');
    await nutzer.click(screen.getByRole('button', { name: 'Sätze speichern' }));

    expect(updateCompany.mock.calls[0][1]).toMatchObject({
      costRates: { fach: 38.5, helper: 24 },
    });
    // Danach neu gelesen — aus der Tabelle, in die die Datenbank sie gelegt hat.
    await waitFor(() => expect(kostensaetze).toHaveBeenCalledTimes(2));
  });

  it('schreibt sie NICHT, wenn nur einer der beiden dasteht', async () => {
    /*
      Ein halbes Paar ist keine Entscheidung: ohne Helfersatz stünde die
      Helferstunde mit null Kosten da — also mit voller Marge.
    */
    const nutzer = userEvent.setup();
    zeige();
    // Eingeben lässt es sich, sobald feststeht, dass nichts gespeichert ist.
    await waitFor(() => expect(feld('Kosten Facharbeiterstunde')).toBeEnabled());
    await nutzer.type(feld('Kosten Facharbeiterstunde'), '38,50');
    await nutzer.click(screen.getByRole('button', { name: 'Sätze speichern' }));

    expect(updateCompany.mock.calls[0][1]).not.toHaveProperty('costRates');
  });

  it('zeigt hinterlegte Sätze wieder an, mit Komma', async () => {
    gespeicherteKosten = { fach: 38.5, helper: 24 };
    zeige();
    await waitFor(() => expect(feld('Kosten Facharbeiterstunde').value).toBe('38,5'));
    expect(feld('Kosten Helferstunde').value).toBe('24');
  });

  /*
    NICHT GELADEN IST NICHT „NIE HINTERLEGT“ (Paket 29, K2). Gegenprobe
    (gesehen): am Stand davor stehen leere Felder da, und das Speichern
    schickt { fach, helper } — in der Datenbank der Satz von Anfang an, also
    rückwirkend für jede Stunde.
  */
  it('sagt es, wenn die Kostensätze nicht geladen werden konnten — statt leerer Felder, und schickt keine mit', async () => {
    gespeicherteKosten = { fach: 38.5, helper: 24 };
    kostensaetze.mockRejectedValueOnce(new Error('Keine Verbindung.'));
    const nutzer = userEvent.setup();
    zeige();
    expect(await screen.findByText(/Der Stand der Kostensätze konnte nicht geladen werden/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Kosten Facharbeiterstunde')).toBeNull();
    // Die übrigen Sätze lassen sich weiter speichern.
    await nutzer.clear(feld('Monteur / Facharbeiter'));
    await nutzer.type(feld('Monteur / Facharbeiter'), '80');
    await nutzer.click(screen.getByRole('button', { name: 'Sätze speichern' }));
    expect(updateCompany.mock.calls[0][1]).not.toHaveProperty('costRates');
    // „Erneut versuchen“ bringt den gespeicherten Stand.
    await nutzer.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() => expect(feld('Kosten Facharbeiterstunde').value).toBe('38,5'));
  });

  it('solange sie laden, lässt sich nichts eintragen — danach steht der gespeicherte Satz da', async () => {
    let fertig: (k: Kostensaetze) => void = () => undefined;
    kostensaetze.mockReturnValueOnce(new Promise((r) => { fertig = r; }));
    zeige();
    expect(feld('Kosten Facharbeiterstunde')).toBeDisabled();
    fertig({ fach: 38.5, helper: 24 });
    await waitFor(() => expect(feld('Kosten Facharbeiterstunde')).toBeEnabled());
    expect(feld('Kosten Facharbeiterstunde').value).toBe('38,5');
  });

  /*
    „GILT AB“ (G-15, Durchsicht 23.11.2026). Gegenprobe (gesehen): am Stand
    davor gibt es das Feld nicht, und die neue Zahl gilt rückwirkend für
    jede Stunde.
  */
  describe('eine Änderung gilt ab einem Tag (G-15)', () => {
    const bisher: Kostensaetze = { fach: 40, helper: 25, stufen: { obermonteur: 45 } };
    const kostenGesendet = () => (updateCompany.mock.calls[0][1] as { costRates: unknown }).costRates;
    const fachAuf = async (wert: string) => {
      const nutzer = userEvent.setup();
      await waitFor(() => expect(feld('Kosten Facharbeiterstunde').value).not.toBe(''));
      await nutzer.clear(feld('Kosten Facharbeiterstunde'));
      await nutzer.type(feld('Kosten Facharbeiterstunde'), wert);
      return nutzer;
    };

    it('der bisherige Satz bleibt stehen, der neue kommt mit seinem Tag dazu', async () => {
      gespeicherteKosten = bisher;
      zeige();
      await waitFor(() => expect(feld('Kosten Facharbeiterstunde').value).toBe('40'));
      // Ohne Änderung wird nach keinem Tag gefragt.
      expect(screen.queryByLabelText(/Gilt ab/)).toBeNull();
      const nutzer = await fachAuf('47,50');
      const ab = screen.getByLabelText(/Gilt ab/) as HTMLInputElement;
      expect(ab.value).toBe(todayStr());
      fireEvent.change(ab, { target: { value: '2027-01-01' } });
      expect(screen.getByText('Stunden bis 31.12.2026 rechnen wie bisher.')).toBeInTheDocument();
      await nutzer.click(screen.getByRole('button', { name: 'Sätze speichern' }));
      expect(kostenGesendet()).toEqual({
        fach: 40, helper: 25, stufen: { obermonteur: 45 },
        aenderungen: [{ ab: '2027-01-01', fach: 47.5, helper: 25, stufen: { obermonteur: 45 } }],
      });
    });

    it('ohne Tag wird nicht gespeichert', async () => {
      gespeicherteKosten = bisher;
      zeige();
      const nutzer = await fachAuf('47,50');
      fireEvent.change(screen.getByLabelText(/Gilt ab/), { target: { value: '' } });
      await nutzer.click(screen.getByRole('button', { name: 'Sätze speichern' }));
      expect(await screen.findByText('Bitte angeben, ab wann die neuen Kostensätze gelten.')).toBeInTheDocument();
      expect(updateCompany).not.toHaveBeenCalled();
    });

    it('berichtigen ändert den Satz von Anfang an, ohne eine Änderung anzulegen', async () => {
      gespeicherteKosten = bisher;
      zeige();
      const nutzer = await fachAuf('41');
      await nutzer.selectOptions(screen.getByLabelText('Die Änderung'), 'berichtigt den Satz von Anfang an');
      expect(screen.queryByLabelText(/Gilt ab/)).toBeNull();
      await nutzer.click(screen.getByRole('button', { name: 'Sätze speichern' }));
      expect(kostenGesendet()).toEqual({ fach: 41, helper: 25, stufen: { obermonteur: 45 } });
    });

    it('im Feld steht der Satz von heute; wer nur die Stundensätze speichert, ändert an den Kosten nichts', async () => {
      gespeicherteKosten = { ...bisher, aenderungen: [{ ab: '2020-01-01', fach: 43, helper: 27 }] };
      zeige();
      await waitFor(() => expect(feld('Kosten Facharbeiterstunde').value).toBe('43'));
      expect(feld('Kosten Obermonteur').value).toBe('');
      const nutzer = userEvent.setup();
      await nutzer.type(feld('Obermonteur'), '80');
      await nutzer.click(screen.getByRole('button', { name: 'Sätze speichern' }));
      expect(updateCompany.mock.calls[0][1]).not.toHaveProperty('costRates');
    });

    it('berichtigen trifft den Satz, der heute gilt — nicht den von Anfang an', async () => {
      gespeicherteKosten = { ...bisher, aenderungen: [{ ab: '2020-01-01', fach: 43, helper: 27 }] };
      zeige();
      const nutzer = await fachAuf('44');
      await nutzer.selectOptions(screen.getByLabelText('Die Änderung'), 'berichtigt den Satz ab 01.01.2020');
      await nutzer.click(screen.getByRole('button', { name: 'Sätze speichern' }));
      expect(kostenGesendet()).toEqual({
        fach: 40, helper: 25, stufen: { obermonteur: 45 }, aenderungen: [{ ab: '2020-01-01', fach: 44, helper: 27, stufen: {} }],
      });
    });

    it('der Verlauf nennt jeden Satz mit seiner Zeit; eine Änderung lässt sich zurücknehmen', async () => {
      gespeicherteKosten = { ...bisher, aenderungen: [{ ab: '2020-01-01', fach: 43, helper: 27 }, { ab: '2999-01-01', fach: 50, helper: 30 }] };
      zeige();
      const zeile = (text: RegExp) => screen.getByText(text).closest('li') as HTMLElement;
      await screen.findByRole('heading', { name: 'Verlauf' });
      expect(zeile(/von Anfang an bis 31\.12\.2019/)).toHaveTextContent(/Facharbeiter €\s40,00/);
      expect(within(zeile(/von Anfang an/)).queryByRole('button')).toBeNull();
      expect(zeile(/ab 01\.01\.2020 bis 31\.12\.2998/)).toHaveTextContent('gilt jetzt');
      expect(zeile(/ab 01\.01\.2999/)).toHaveTextContent('kommt noch');
      const nutzer = userEvent.setup();
      await nutzer.click(screen.getByRole('button', { name: 'Kostensätze ab 01.01.2020 zurücknehmen' }));
      const frage = screen.getByRole('dialog', { name: 'Änderung zurücknehmen?' });
      expect(frage).toHaveTextContent(/gelten dann wieder die Sätze davor: €\s40,00 und €\s25,00/);
      await nutzer.click(within(frage).getByRole('button', { name: 'Zurücknehmen' }));
      await waitFor(() => expect(updateCompany).toHaveBeenCalled());
      expect(kostenGesendet()).toEqual({ fach: 40, helper: 25, stufen: { obermonteur: 45 }, aenderungen: [{ ab: '2999-01-01', fach: 50, helper: 30 }] });
      // Rückgängig trägt genau das wieder ein.
      await nutzer.click(await screen.findByRole('button', { name: 'Rückgängig' }));
      await waitFor(() => expect(updateCompany).toHaveBeenCalledTimes(2));
      expect((updateCompany.mock.calls[1][1] as { costRates: { aenderungen: unknown[] } }).costRates.aenderungen).toHaveLength(2);
    });
  });

  it('rechnet den Deckungsbeitrag erst, wenn er etwas aussagt', async () => {
    firma = {
      ...firma,
      rates: {
        fach: 60, helper: 40, nightSurcharge: 0.5, emergencySurcharge: 1,
        vatRate: 0.2, dueDays: 14,
      },
    };
    gespeicherteKosten = { fach: 38.5, helper: 24 };
    zeige();
    expect(await screen.findByText(/Deckungsbeitrag je Facharbeiterstunde/)).toBeInTheDocument();
    expect(screen.queryByText(/Noch nicht hinterlegt/)).not.toBeInTheDocument();
    // 60 − 38,50 — mit Eurozeichen, wie jede Geldangabe (Prüflauf
    // 25.09.2026, P4-11: hier stand „21,50" ohne Einheit).
    expect(screen.getByText('21,50 €')).toBeInTheDocument();
  });
});

// Analyse 03.10.2026, Paket 2 — die Rechnungsvorgaben an EINEM Ort.
describe('Rechnungsvorgaben an einem Ort (Paket 2)', () => {
  it('stehen nicht mehr unter „Sätze und Kosten“', async () => {
    zeige('saetze');
    expect(await screen.findByText('Stundensätze')).toBeInTheDocument();
    expect(screen.queryByText('Rechnungsvorgaben')).toBeNull();
    expect(screen.queryByLabelText('Zahlungsziel')).toBeNull();
  });

  it('die Leitung pflegt sie unter „Rechnungsvorgaben“ — samt Umsatzsteuer', async () => {
    zeige('rechnung');
    expect(await screen.findByLabelText('Zahlungsziel')).toBeInTheDocument();
    expect(screen.getByLabelText('Umsatzsteuer')).toBeInTheDocument();
    // Gegenprobe: Stunden- und Kostensätze stehen hier nicht.
    expect(screen.queryByText('Stundensätze')).toBeNull();
    expect(screen.queryByText('Interne Kostensätze')).toBeNull();
  });
});

/*
  G-3: ein Rücklass über 20 % wurde beim Tippen still zu „leer“ — gespeichert
  war die Vorgabe, nicht die getippte Zahl. Gegenprobe: vorher ohne Meldung.
*/
describe('Prozentsätze außerhalb des Möglichen (G-3)', () => {
  it.each([['Haftrücklass', '25', /„25“ geht hier nicht — möglich ist mehr als 0 bis 20/], ['Skonto', '100', /mehr als 0 bis 99,99/]])(
    '%s: %s wird gemeldet und nicht still verworfen', async (name, wert, satz) => {
      const nutzer = userEvent.setup();
      zeige('rechnung');
      await nutzer.type(await screen.findByLabelText(name), wert);
      await nutzer.tab();
      expect(await screen.findByText(satz)).toBeInTheDocument();
      expect(screen.getByLabelText(name)).toHaveValue(wert);
      await nutzer.click(screen.getByRole('button', { name: 'Rechnungsvorgaben speichern' }));
      expect(await screen.findByText(new RegExp(`^${name.replace(/[()]/g, '\\$&')}: .*geht hier nicht`))).toBeInTheDocument();
      expect(updateCompany).not.toHaveBeenCalled();
    });

  it('bleibt gleich: 20 geht, leer gilt die Vorgabe', async () => {
    const nutzer = userEvent.setup();
    zeige('rechnung');
    await nutzer.type(await screen.findByLabelText('Haftrücklass'), '20');
    await nutzer.type(screen.getByLabelText('Deckungsrücklass'), '4');
    await nutzer.clear(screen.getByLabelText('Deckungsrücklass'));
    await nutzer.click(screen.getByRole('button', { name: 'Rechnungsvorgaben speichern' }));
    await waitFor(() => expect(updateCompany).toHaveBeenCalled());
    const rates = (updateCompany.mock.calls[0][1] as { rates: Record<string, unknown> }).rates;
    expect(rates.ruecklassHaft).toBe(20);
    expect(rates.ruecklassDeckung).toBeUndefined();
  });
});

describe('Anzahlungen und Teilrechnungen', () => {
  it('sind ab Werk aus — der Haken ist leer', async () => {
    /*
      Die Auswahl „Art der Rechnung" steht sonst in der Maske, in der JEDE
      Rechnung entsteht. Wer nie eine Anzahlung stellt, soll dort kein Feld
      bekommen, das er jedes Mal überliest.
    */
    // Seit Paket 2 (03.10.2026) unter „Rechnungsvorgaben“, nicht mehr unter „Sätze“.
    zeige('rechnung');
    expect(feld('Wir stellen Anzahlungs-, Teil- und Schlussrechnungen')).not.toBeChecked();
  });

  it('gehen mit dem Speichern der Rechnungsvorgaben mit — ohne die Kostensätze', async () => {
    const nutzer = userEvent.setup();
    gespeicherteKosten = { fach: 38.5, helper: 24 };
    zeige('rechnung');
    await nutzer.click(feld('Wir stellen Anzahlungs-, Teil- und Schlussrechnungen'));
    await nutzer.click(screen.getByRole('button', { name: 'Rechnungsvorgaben speichern' }));

    await waitFor(() => expect(updateCompany).toHaveBeenCalled());
    expect(updateCompany.mock.calls[0][1]).toMatchObject({ rechnungsarten: true });
    // Die Kostensätze speichert nur „Sätze und Kosten“.
    expect(Object.keys(updateCompany.mock.calls[0][1] as object)).not.toContain('costRates');
    expect(rechnungsvorgabenSpeichern).not.toHaveBeenCalled();
  });

  it('zeigen den eingeschalteten Zustand des Betriebs', async () => {
    firma = { id: 'perl', name: 'Perl Installationen', rechnungsarten: true };
    zeige('rechnung');
    expect(feld('Wir stellen Anzahlungs-, Teil- und Schlussrechnungen')).toBeChecked();
  });

  it('sagen, dass bestehende Belege unberührt bleiben', async () => {
    // Ohne diesen Satz sähe das Abdrehen aus, als würde es an ausgestellten
    // Rechnungen etwas ändern — und niemand traut sich, es zu probieren.
    // Der Satz steht seit dem Prüflauf (D10) im „i" neben dem Haken.
    const nutzer = userEvent.setup();
    zeige('rechnung');
    await nutzer.click(screen.getByRole('button', { name: /Anzahlungs- und Schlussrechnungen/ }));
    expect(screen.getByText(/Bereits ausgestellte Belege bleiben, wie sie sind/)).toBeInTheDocument();
  });
});

describe('Wochenplan für alle', () => {
  it('ist ab Werk aus', async () => {
    // Wer wo arbeitet, zeigt ein Betrieb seinen Leuten nur, wenn er es will.
    zeige('personal');
    expect(feld('Alle Mitarbeiter sehen den Wochenplan (nur lesen)')).not.toBeChecked();
  });

  it('schreibt nur den Schalter — nicht nebenbei die Sätze', async () => {
    const nutzer = userEvent.setup();
    zeige('personal');
    await nutzer.click(feld('Alle Mitarbeiter sehen den Wochenplan (nur lesen)'));
    const karte = feld('Alle Mitarbeiter sehen den Wochenplan (nur lesen)').closest('section')!;
    await nutzer.click(within(karte).getByRole('button', { name: 'Speichern' }));

    expect(updateCompany).toHaveBeenCalledTimes(1);
    // Seit 30.09.2026 schreibt die Karte auch den Schalter für die Projektleitung (M38), seit
    // 02.10.2026 den fürs Kalender-Abo — beide unverändert aus.
    expect(updateCompany.mock.calls[0]).toEqual(['perl', {
      wochenplanFuerAlle: true, projektleitungImEinsatzplan: false, leitungImEinsatzplan: false, kalenderAboErlaubt: false, pushKundenname: false,
    }]);
    expect(reloadCompany).toHaveBeenCalled();
  });

  it('die Projektleitung im Einsatzplan ist ab Werk aus und lässt sich einschalten (M38)', async () => {
    const nutzer = userEvent.setup();
    zeige('personal');
    const schalter = feld('Projektleiter sind im Einsatzplan einteilbar und sehen „Mein Einsatzplan“');
    expect(schalter).not.toBeChecked();
    await nutzer.click(schalter);
    await nutzer.click(within(schalter.closest('section')!).getByRole('button', { name: 'Speichern' }));
    expect(updateCompany.mock.calls[0]).toEqual(['perl', {
      wochenplanFuerAlle: false, projektleitungImEinsatzplan: true, leitungImEinsatzplan: false, kalenderAboErlaubt: false, pushKundenname: false,
    }]);
  });

  /*
    V12 (Durchsicht 15.11.2026, E2): Geschäftsführung und Administrator
    einplanbar — ab Werk aus, wie die Projektleitung. Gegenprobe: vorher gab
    es den Schalter nicht.
  */
  it('V12: Geschäftsführung und Administrator im Einsatzplan — ab Werk aus, einschaltbar', async () => {
    const nutzer = userEvent.setup();
    zeige('personal');
    const schalter = feld('Geschäftsführung und Administrator sind im Einsatzplan einteilbar und sehen „Mein Einsatzplan“');
    expect(schalter).not.toBeChecked();
    await nutzer.click(schalter);
    await nutzer.click(within(schalter.closest('section')!).getByRole('button', { name: 'Speichern' }));
    expect(updateCompany.mock.calls[0]).toEqual(['perl', {
      wochenplanFuerAlle: false, projektleitungImEinsatzplan: false, leitungImEinsatzplan: true, kalenderAboErlaubt: false, pushKundenname: false,
    }]);
  });

  it('das Kalender-Abo ist ab Werk aus und lässt sich einschalten (Gegenprobe: eingeschaltet geladen)', async () => {
    const nutzer = userEvent.setup();
    zeige('personal');
    const schalter = feld('Mitarbeiter dürfen ihren Einsatzplan als Kalender abonnieren');
    expect(schalter).not.toBeChecked();
    await nutzer.click(schalter);
    await nutzer.click(within(schalter.closest('section')!).getByRole('button', { name: 'Speichern' }));
    expect(updateCompany.mock.calls[0]).toEqual(['perl', {
      wochenplanFuerAlle: false, projektleitungImEinsatzplan: false, leitungImEinsatzplan: false, kalenderAboErlaubt: true, pushKundenname: false,
    }]);
  });

  it('zeigt ein eingeschaltetes Kalender-Abo des Betriebs', async () => {
    firma = { id: 'perl', name: 'Perl Installationen', kalenderAboErlaubt: true };
    zeige('personal');
    expect(feld('Mitarbeiter dürfen ihren Einsatzplan als Kalender abonnieren')).toBeChecked();
  });

  it('zeigt den eingeschalteten Zustand des Betriebs', async () => {
    firma = { id: 'perl', name: 'Perl Installationen', wochenplanFuerAlle: true };
    zeige('personal');
    expect(feld('Alle Mitarbeiter sehen den Wochenplan (nur lesen)')).toBeChecked();
  });

  /*
    K-6 (Kanzlei-Recherche 29.11.2026): der Kundenname in der Einsatzplan-
    Meldung — ab Werk aus, einschaltbar, mit dem Satz zum Sperrbildschirm.
    GEGENPROBE (gesehen): ohne den Schalter in `SettingsView` sind beide
    Fälle rot.
  */
  it('K-6: „Kundennamen in Push-Meldungen zeigen“ ist ab Werk aus und lässt sich einschalten', async () => {
    const nutzer = userEvent.setup();
    zeige('personal');
    const schalter = screen.getByRole('switch', { name: /^Kundennamen in Push-Meldungen zeigen/ });
    expect(schalter).not.toBeChecked();
    expect(schalter).toHaveAccessibleName(/Der Name steht dann auch auf dem gesperrten Bildschirm\./);
    await nutzer.click(schalter);
    await nutzer.click(within(schalter.closest('section')!).getByRole('button', { name: 'Speichern' }));
    expect(updateCompany.mock.calls[0]).toEqual(['perl', {
      wochenplanFuerAlle: false, projektleitungImEinsatzplan: false, leitungImEinsatzplan: false, kalenderAboErlaubt: false, pushKundenname: true,
    }]);
  });

  it('K-6: zeigt die eingeschaltete Einstellung des Betriebs', async () => {
    firma = { id: 'perl', name: 'Perl Installationen', pushKundenname: true };
    zeige('personal');
    expect(screen.getByRole('switch', { name: /^Kundennamen in Push-Meldungen zeigen/ })).toBeChecked();
  });
});

describe('Anspruch im Eintrittsjahr (18.10.2026)', () => {
  it('ab Werk taggenau; die Wahl wird mit dem Urlaubsjahr gespeichert', async () => {
    const nutzer = userEvent.setup();
    zeige('personal');
    const wahl = screen.getByLabelText('Anspruch im Eintrittsjahr') as HTMLSelectElement;
    expect(wahl.value).toBe('taggenau');
    await nutzer.selectOptions(wahl, 'zwoelftel');
    await nutzer.click(screen.getByRole('button', { name: 'Urlaubsjahr speichern' }));
    await waitFor(() => expect(updateCompany).toHaveBeenCalledTimes(1));
    expect(updateCompany.mock.calls[0]).toEqual(['perl', {
      urlaubUebertrag: 'verjaehrung', urlaubEintrittAliquot: 'zwoelftel', urlaubStichtag: null, urlaubHinweisVorlauf: 3,
    }]);
  });

  it('zeigt die gespeicherte Wahl', () => {
    firma = { id: 'perl', name: 'Perl Installationen', urlaubEintrittAliquot: 'zwoelftel' };
    zeige('personal');
    expect((screen.getByLabelText('Anspruch im Eintrittsjahr') as HTMLSelectElement).value).toBe('zwoelftel');
  });
});

describe('Urlaubsjahr: Arbeitsjahr je Person oder fester Tag (Z-11)', () => {
  beforeEach(() => umstellen.mockReset().mockResolvedValue('umgestellt'));
  const speichern = (n: ReturnType<typeof userEvent.setup>) => n.click(screen.getByRole('button', { name: 'Urlaubsjahr speichern' }));

  it('fragt vor dem Umstellen, was geschieht, und stellt erst mit der Bestätigung um', async () => {
    const n = userEvent.setup();
    zeige('personal');
    await n.click(screen.getByRole('radio', { name: /Arbeitsjahr je Person/ }));
    await speichern(n);
    const dialog = await screen.findByRole('dialog', { name: 'Auf das Arbeitsjahr je Person umstellen?' });
    expect(dialog).toHaveTextContent('Kein Anspruch wird gekürzt');
    expect(umstellen.mock.calls).toEqual([[expect.objectContaining({ art: 'arbeitsjahr', nurPruefen: true })]]);
    expect(updateCompany).not.toHaveBeenCalled();
    await n.click(within(dialog).getByRole('button', { name: 'Umstellen' }));
    await waitFor(() => expect(updateCompany).toHaveBeenCalledTimes(1));
    expect(umstellen).toHaveBeenLastCalledWith({ art: 'arbeitsjahr', tag: null, grundlage: null, vereinbartAm: null });
  });

  it('ein anderer Tag braucht Rechtsgrundlage und Datum; beim Kollektivvertrag genügt die Grundlage', async () => {
    const n = userEvent.setup();
    zeige('personal');
    await n.selectOptions(document.getElementById('urlaubsjahr-monat')!, '07');
    await speichern(n);
    expect(await screen.findByText('Bitte angeben, worauf der feste Tag beruht.')).toBeInTheDocument();
    await n.selectOptions(screen.getByLabelText('Beruht auf'), 'betriebsvereinbarung');
    await speichern(n);
    expect(await screen.findByText('Bitte das Datum der Vereinbarung angeben.')).toBeInTheDocument();
    expect(umstellen).not.toHaveBeenCalled();
    await n.selectOptions(screen.getByLabelText('Beruht auf'), 'kollektivvertrag');
    await speichern(n);
    await waitFor(() => expect(umstellen).toHaveBeenCalledWith({ art: 'fest', tag: '07-01', grundlage: 'kollektivvertrag', vereinbartAm: '' }));
  });

  it('bleibt gleich: wer nur den Vorlauf ändert, stellt das Urlaubsjahr nicht um', async () => {
    const n = userEvent.setup();
    firma = { id: 'perl', name: 'Perl Installationen', urlaubUebertrag: 'stichtag', urlaubStichtag: '03-31' };
    zeige('personal');
    await n.selectOptions(screen.getByLabelText('Hinweis vor der Verjährung'), '6');
    await speichern(n);
    await waitFor(() => expect(updateCompany).toHaveBeenCalledTimes(1));
    expect(updateCompany.mock.calls[0][1]).toEqual({
      urlaubUebertrag: 'stichtag', urlaubStichtag: '03-31', urlaubEintrittAliquot: 'taggenau', urlaubHinweisVorlauf: 6,
    });
    expect(umstellen).not.toHaveBeenCalled();
  });

  it('beim Arbeitsjahr nennt sie, bei wem der Eintritt fehlt', async () => {
    vi.mocked(listUsers).mockResolvedValueOnce([{ uid: 'a', name: 'Anna Berger', role: 'Mitarbeiter', active: true, appStartDate: '2026-01-01' } as never]);
    firma = { id: 'perl', name: 'Perl Installationen', urlaubsjahrVerlauf: [{ ab: null, art: 'arbeitsjahr' }] };
    zeige('personal');
    expect(await screen.findByText(/Bei einer Person fehlt/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Beruht auf')).toBeNull();
  });
});

describe('24. und 31. Dezember', () => {
  const HALB = '24. und 31. Dezember als halbe Tage rechnen (Normalarbeitszeit bis 12 Uhr)';

  it('ist ab Werk an — der Kollektivvertrag gilt, bis der Betrieb etwas anderes sagt', () => {
    zeige('personal');
    expect(feld(HALB)).toBeChecked();
  });

  it('schreibt beim Abschalten nur diesen Schalter', async () => {
    const nutzer = userEvent.setup();
    zeige('personal');
    await nutzer.click(feld(HALB));
    await nutzer.click(within(feld(HALB).closest('section')!).getByRole('button', { name: 'Speichern' }));

    expect(updateCompany).toHaveBeenCalledTimes(1);
    expect(updateCompany.mock.calls[0]).toEqual(['perl', { dezemberHalbtage: false }]);
    expect(reloadCompany).toHaveBeenCalled();
  });

  it('Gegenprobe: zeigt einen abgeschalteten Betrieb als abgeschaltet', () => {
    firma = { id: 'perl', name: 'Perl Installationen', dezemberHalbtage: false };
    zeige('personal');
    expect(feld(HALB)).not.toBeChecked();
  });
});

describe('Drei Unterseiten statt einer (Prüflauf 24.09.2026, D10)', () => {
  it('trägt jede ihre eigene Überschrift und nur ihre eigenen Karten', () => {
    const { unmount } = zeige('saetze');
    expect(screen.getByRole('heading', { level: 1, name: 'Sätze und Kosten' })).toBeInTheDocument();
    expect(screen.getByText('Stundensätze')).toBeInTheDocument();
    expect(screen.queryByText('Nummernkreise und Fuhrpark')).toBeNull();
    expect(screen.queryByText('Urlaubsjahr und Verjährung')).toBeNull();
    expect(screen.queryByText('Wochenplan und Einsatzplan')).toBeNull();
    unmount();

    const n = zeige('nummern');
    expect(screen.getByRole('heading', { level: 1, name: 'Nummernkreise' })).toBeInTheDocument();
    expect(screen.getByText('Nummernkreise und Fuhrpark')).toBeInTheDocument();
    expect(screen.queryByText('Stundensätze')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sätze speichern' })).toBeNull();
    n.unmount();

    zeige('personal');
    expect(screen.getByRole('heading', { level: 1, name: 'Personal' })).toBeInTheDocument();
    for (const t of [
      'Urlaubsjahr und Verjährung', 'Wegzeit', 'Wer Urlaub genehmigt', 'Wochenplan und Einsatzplan', '24. und 31. Dezember',
    ]) {
      expect(screen.getByText(t)).toBeInTheDocument();
    }
    // Analyse 03.10.2026, Paket 1: die erklärende Karte ist weg.
    expect(screen.queryByText('Monatsbilanzen')).toBeNull();
    expect(screen.queryByText('Nummernkreise und Fuhrpark')).toBeNull();
  });

  it('zeigt die NÄCHSTE Nummer jedes Kreises, nicht ein festes Beispiel (Launch-Check, K6)', async () => {
    // Vorher stand hier PR-2026-0001, während PR-2026-0003 schon existierte.
    zeige('nummern');
    expect(await screen.findByText(`Nächste: RE-${SERVERJAHR}-1002`)).toBeInTheDocument();
    expect(screen.getByText(`Nächste: AN-${SERVERJAHR}-0004`)).toBeInTheDocument();
    expect(screen.getByText(`Nächste: B-${SERVERJAHR}-0005`)).toBeInTheDocument();
  });

  it('nimmt das Jahr des Servers, nicht das des Geräts (Durchsicht 15.11.2026, G12)', async () => {
    // Vorher: `naechsteNummern(new Date().getFullYear())` und die Vorschau im Gerätejahr.
    zeige('nummern');
    await screen.findByText(`Nächste: RE-${SERVERJAHR}-1002`);
    const geraet = new Date().getFullYear();
    expect(screen.queryByText(`Nächste: RE-${geraet}-1002`)).toBeNull();
    expect(naechsteNummern).not.toHaveBeenCalled();
    // Auch das Beispiel für „kein Vorsatz“ zählt im Jahr des Servers.
    await userEvent.click(screen.getByRole('button', { name: /Nummernkreise und Fuhrpark/ }));
    expect(screen.getByText(new RegExp(`zählt der Kreis als ${SERVERJAHR}-1001`))).toBeInTheDocument();
  });

  it('sagt ausdrücklich „z. B.“, wenn die nächste Nummer nicht geladen werden kann', async () => {
    naechsteNummernImJahr.mockRejectedValueOnce(new Error('offline'));
    zeige('nummern');
    const jahr = new Date().getFullYear();
    expect(await screen.findByText(`z. B. RE-${jahr}-1001`)).toBeInTheDocument();
  });

  // G-12: ab wann das Schema gilt, sagt die Datenbank — die Meldung nennt es.
  it('stellt die Zählung der Rechnungsnummern um', async () => {
    const nutzer = userEvent.setup();
    zeige('nummern');
    await screen.findByText(`RE-${SERVERJAHR}-1002`);
    expect(screen.queryByRole('button', { name: 'Zählung speichern' })).toBeNull();
    await nutzer.click(screen.getByRole('switch', { name: 'Über die Jahre durchlaufend zählen' }));
    await nutzer.clear(screen.getByLabelText('Erste Nummer'));
    await nutzer.click(screen.getByRole('button', { name: 'Zählung speichern' }));
    expect(await screen.findByText('Die erste Nummer ist eine ganze Zahl ab 1.')).toBeInTheDocument();
    expect(nummernschemaSetzen).not.toHaveBeenCalled();
    await nutzer.type(screen.getByLabelText('Erste Nummer'), '1188');
    await nutzer.click(screen.getByRole('button', { name: 'Zählung speichern' }));
    expect(await screen.findByText(new RegExp(`gilt ab 1\\. Jänner ${SERVERJAHR + 1}`))).toBeInTheDocument();
    expect(nummernschemaSetzen).toHaveBeenCalledWith(1188, true);
  });

  it('eine geplante Umstellung steht mit Jahr und erster Nummer da; heuer zählt es wie bisher', async () => {
    firma.nummernschema = [{ ab: SERVERJAHR + 1, beginn: 1188, durchlaufend: true }];
    try {
      zeige('nummern');
      expect(await screen.findByText('RE-1188')).toBeInTheDocument();
      expect(screen.getByText(`RE-${SERVERJAHR}-1002`)).toBeInTheDocument();
      expect(screen.getByText(`Nächste: RE-${SERVERJAHR}-1002`)).toBeInTheDocument();
    } finally {
      delete firma.nummernschema;
    }
  });

  it('zeigt einen Fehler an der Karte, deren Speichern scheiterte', async () => {
    // Vorher stand jede Meldung unter „Sätze speichern" — auch die der
    // Genehmigenden, drei Karten weiter unten.
    updateCompany.mockRejectedValueOnce(new Error('Dafür fehlt die Berechtigung.'));
    vi.mocked(listUsers).mockResolvedValueOnce([{ uid: 'anna', name: 'Anna Berger', role: 'Mitarbeiter', active: true } as never]);
    const nutzer = userEvent.setup();
    zeige('personal');
    // Erst eine Änderung, dann erscheint die Speicherleiste der Karte (U1).
    await nutzer.click(await screen.findByRole('checkbox', { name: /Anna Berger/ }));
    await nutzer.click(screen.getByRole('button', { name: 'Genehmigende speichern' }));
    const karte = screen.getByText('Wer Urlaub genehmigt').closest('section') as HTMLElement;
    expect(await within(karte).findByText(/Dafür fehlt die Berechtigung/)).toBeInTheDocument();
    const wochenplan = screen.getByText('Wochenplan und Einsatzplan').closest('section') as HTMLElement;
    expect(within(wochenplan).queryByText(/Dafür fehlt die Berechtigung/)).toBeNull();
  });

  // Analyse 03.10.2026, Paket 1 — die Begründungen stehen hinter dem „i“.
  it('zeigt bei „Wer Urlaub genehmigt“ eine Zeile und die Begründung erst hinter dem „i“', async () => {
    const nutzer = userEvent.setup();
    zeige('personal');
    const karte = screen.getByText('Wer Urlaub genehmigt').closest('section') as HTMLElement;
    expect(within(karte).getByText(/Hier kommen weitere Personen dazu/)).toBeInTheDocument();
    expect(within(karte).queryByText(/Bleibt die Auswahl leer/)).toBeNull();
    await nutzer.click(within(karte).getByRole('button', { name: 'Was bedeutet Wer Urlaub genehmigt?' }));
    expect(within(karte).getByText(/Bleibt die Auswahl leer, entscheidet zusätzlich die/)).toBeInTheDocument();
    // Gegenprobe: die Auswahl bleibt sichtbar; „Speichern“ kommt erst mit einer Änderung (U1).
    expect(within(karte).getByText('Zusätzlich genehmigungsberechtigt')).toBeInTheDocument();
    expect(within(karte).queryByRole('button', { name: 'Genehmigende speichern' })).toBeNull();
  });
});

/*
  Testbericht 30.09.2026, H10: die Buchhaltung pflegt Zahlungsziel, Skonto,
  Mahnspesen und Basiszinssatz — auf einem eigenen Reiter, ohne Stunden- und
  Kostensätze. Gespeichert wird über die eigene Funktion der Datenbank.
*/
describe('Rechnungsvorgaben (Reiter der Buchhaltung)', () => {
  beforeEach(() => {
    NUTZER.role = 'Buchhaltung';
  });

  it('zeigt nur die Vorgaben — keine Stunden-, Zuschlags- oder Kostensätze', async () => {
    firma = { id: 'perl', name: 'Perl Installationen', rates: { dueDays: 21, skontoProzent: 2, skontoTage: 10 } as Company['rates'] };
    zeige('rechnung');
    expect(await screen.findByLabelText('Zahlungsziel')).toHaveValue(21);
    expect(screen.getByLabelText('Basiszinssatz')).toBeInTheDocument();
    expect(screen.queryByText('Stundensätze')).not.toBeInTheDocument();
    expect(screen.queryByText('Interne Kostensätze')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Umsatzsteuer')).not.toBeInTheDocument();
    // Die Kostensätze liest nur die Spitze — hier wird gar nicht erst gefragt.
    expect(kostensaetze).not.toHaveBeenCalled();
  });

  it('speichert „7.500“ in den Mahnspesen nicht, „12,5“ schon (M15)', async () => {
    const nutzer = userEvent.setup();
    zeige('rechnung');
    const spesen = await screen.findByLabelText('Mahnung · Privatkunden');
    await nutzer.type(spesen, '7.500');
    await nutzer.click(screen.getByRole('button', { name: 'Rechnungsvorgaben speichern' }));
    // Unter dem Feld und über dem Formular.
    expect(await screen.findAllByText(/nicht eindeutig/)).not.toHaveLength(0);
    expect(rechnungsvorgabenSpeichern).not.toHaveBeenCalled();

    // Gegenprobe: eindeutig geschrieben, geht es durch — als Zahl.
    await nutzer.clear(spesen);
    await nutzer.type(spesen, '12,5');
    await nutzer.click(screen.getByRole('button', { name: 'Rechnungsvorgaben speichern' }));
    await waitFor(() => expect(rechnungsvorgabenSpeichern).toHaveBeenCalled());
    expect((rechnungsvorgabenSpeichern.mock.calls[0][0] as { mahnspesenVerbraucher: number[] }).mahnspesenVerbraucher[1]).toBe(12.5);
  });

  it('speichert über die eigene Funktion und nicht über den ganzen Betrieb', async () => {
    const nutzer = userEvent.setup();
    zeige('rechnung');
    const ziel = await screen.findByLabelText('Zahlungsziel');
    await nutzer.clear(ziel);
    await nutzer.type(ziel, '30');
    await nutzer.click(screen.getByRole('button', { name: 'Rechnungsvorgaben speichern' }));
    await waitFor(() => expect(rechnungsvorgabenSpeichern).toHaveBeenCalled());
    expect(rechnungsvorgabenSpeichern.mock.calls[0][0]).toMatchObject({ dueDays: 30 });
    expect(Object.keys(rechnungsvorgabenSpeichern.mock.calls[0][0])).not.toContain('fach');
    expect(updateCompany).not.toHaveBeenCalled();
  });

  /*
    TESTBERICHT 30.09.2026, G30 — der Basiszinssatz als Verlauf. Vorher war
    nur das laufende und das nächste Halbjahr wählbar.
  */
  it('trägt einen älteren Basiszinssatz ein und übernimmt den Einzelsatz in die Liste', async () => {
    const nutzer = userEvent.setup();
    firma = {
      id: 'perl', name: 'Perl Installationen',
      rates: { dueDays: 14, basiszinssatz: 1.53, basiszinssatzAb: '2026-07-01' } as Company['rates'],
    };
    zeige('rechnung');
    expect(await screen.findByText('1,53 %')).toBeInTheDocument();
    await nutzer.selectOptions(screen.getByLabelText('Halbjahr ab'), '2025-01-01');
    await nutzer.type(screen.getByLabelText('Basiszinssatz'), '2,58');
    await nutzer.click(screen.getByRole('button', { name: 'Satz eintragen' }));
    expect(screen.getByText('2,58 %')).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Rechnungsvorgaben speichern' }));
    await waitFor(() => expect(rechnungsvorgabenSpeichern).toHaveBeenCalled());
    expect(rechnungsvorgabenSpeichern.mock.calls[0][0]).toMatchObject({
      basiszinssaetze: [{ ab: '2025-01-01', satz: 2.58 }, { ab: '2026-07-01', satz: 1.53 }],
      basiszinssatz: undefined,
      basiszinssatzAb: undefined,
    });
  });

  it('Gegenprobe: ohne Satz für das laufende Halbjahr wird gewarnt', async () => {
    firma = {
      id: 'perl', name: 'Perl Installationen',
      rates: { dueDays: 14, basiszinssaetze: [{ ab: '2020-01-01', satz: -0.88 }] } as Company['rates'],
    };
    zeige('rechnung');
    expect(await screen.findByText(/Für das laufende Halbjahr .* ist kein Satz eingetragen/)).toBeInTheDocument();
  });
});

// Testbericht 30.09.2026, G11 — Zurücksetzen fragt nach und sagt, was passiert ist.
describe('Auf Standardwerte zurücksetzen', () => {
  it('fragt erst und meldet dann „noch nicht gespeichert“', async () => {
    const nutzer = userEvent.setup();
    zeige('saetze');
    // Selten und ohne Speichern: im ⋯ des Seitenkopfs (U1).
    await nutzer.click(await screen.findByRole('button', { name: 'Weitere Aktionen für Sätze und Kosten' }));
    await nutzer.click(screen.getByRole('menuitem', { name: 'Auf Standardwerte zurücksetzen …' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/Gespeichert wird erst mit „Sätze speichern“/);
    await nutzer.click(within(dialog).getByRole('button', { name: 'Zurücksetzen' }));
    expect(await screen.findByText(/Standardwerte eingesetzt — noch nicht gespeichert/)).toBeInTheDocument();
    // Und das stimmt: der Knopf im Fenster schickt das Formular nicht ab. Gegenprobe (gesehen): vorher speicherte er die Sätze.
    expect(updateCompany).not.toHaveBeenCalled();
  });
});

describe('Sätze je Einstufung unter „Weitere Angaben“ (Linie „Lot“)', () => {
  /** Das aufklappbare <details> um ein Feld. */
  const aufklapper = (label: string) => feld(label).closest('details') as HTMLDetailsElement;

  it('klappt die Sätze je Einstufung zu, solange keiner eingetragen ist', async () => {
    firma = { id: 'perl', name: 'Perl Installationen', rates: { fach: 78, helper: 52 } as never };
    zeige('saetze');
    await screen.findByLabelText('Monteur / Facharbeiter');
    // Gegenprobe zum Umbau: vorher standen die Felder offen in der Karte.
    expect(aufklapper('Obermonteur')).not.toBeNull();
    expect(aufklapper('Obermonteur').open).toBe(false);
  });

  it('öffnet sie, sobald ein Satz je Einstufung gespeichert ist — nichts verschwindet', async () => {
    firma = {
      id: 'perl', name: 'Perl Installationen',
      rates: { fach: 78, helper: 52, stufen: { obermonteur: 85 } } as never,
    };
    zeige('saetze');
    await waitFor(() => expect(feld('Obermonteur').value).toBe('85'));
    expect(aufklapper('Obermonteur').open).toBe(true);
  });
});

/*
  P10 (Durchsicht 15.11.2026, Verdacht aus P1, hier nachgestellt): speichert
  eine Karte, lädt die Seite den Betrieb neu (`reloadCompany` setzt immer ein
  neues Objekt). Die übrigen Karten übernahmen den Betrieb per Effekt an
  `company` — und warfen dabei ungespeicherte Eingaben weg. Hier: der
  neue Betrieb hat für die anderen Karten denselben Inhalt, nur eine neue
  Identität. Gegenprobe: mit dem Effekt an `company` stehen Haken und
  Nachtzeit wieder auf dem gespeicherten Stand.
*/
describe('P10: speichert eine Karte, bleiben Eingaben der anderen stehen', () => {
  it('Wochenplan-Haken, Nachtzeit und Sonderurlaub überleben das Speichern des Dezembers', async () => {
    reloadCompany.mockImplementation(async () => { firma = { ...firma, dezemberHalbtage: false }; });
    const nutzer = userEvent.setup();
    const { rerender } = zeige('personal');
    await nutzer.click(feld('Alle Mitarbeiter sehen den Wochenplan (nur lesen)'));
    const nacht = feld('Nachtzeit von');
    fireEvent.change(nacht, { target: { value: '21:00' } });
    const arzt = feld('Für Arztbesuche eine Bestätigung verlangen');
    // Ein Schalter (E95): der Zustand steht in aria-checked.
    const arztVorher = arzt.getAttribute('aria-checked') === 'true';
    await nutzer.click(arzt);

    const dezember = feld('24. und 31. Dezember als halbe Tage rechnen (Normalarbeitszeit bis 12 Uhr)');
    await nutzer.click(dezember);
    await nutzer.click(within(dezember.closest('section')!).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(reloadCompany).toHaveBeenCalled());
    rerender(<ToastProvider><SettingsView teil="personal" /></ToastProvider>);

    expect(feld('Alle Mitarbeiter sehen den Wochenplan (nur lesen)')).toBeChecked();
    expect(feld('Nachtzeit von').value).toBe('21:00');
    expect(feld('Für Arztbesuche eine Bestätigung verlangen').getAttribute('aria-checked') === 'true').toBe(!arztVorher);
    // Bleibt gleich: die gespeicherte Karte zeigt den gespeicherten Stand.
    expect(feld('24. und 31. Dezember als halbe Tage rechnen (Normalarbeitszeit bis 12 Uhr)')).not.toBeChecked();
    reloadCompany.mockReset();
  });

  it('bleibt gleich: ändert sich der Betrieb selbst (anderswo gespeichert), übernimmt die Karte den neuen Stand', async () => {
    const { rerender } = zeige('personal');
    expect(feld('Alle Mitarbeiter sehen den Wochenplan (nur lesen)')).not.toBeChecked();
    firma = { ...firma, wochenplanFuerAlle: true };
    rerender(<ToastProvider><SettingsView teil="personal" /></ToastProvider>);
    await waitFor(() => expect(feld('Alle Mitarbeiter sehen den Wochenplan (nur lesen)')).toBeChecked());
  });
});

/*
  PAKET 20. Gegenprobe: am Stand davor heißen die Felder „Monteur /
  Facharbeiter (€/h)“, es gibt kein Raster, die Beispielrechnung ist kein
  Baustein, und die Regel der Vorsätze steht immer da.
*/
describe('Paket 20: Einheit im Feld, Raster, Regel erst beim Fehler', () => {
  it('die Einheit steht als Beigabe da, der Wert bleibt die Zahl (D3-C12)', async () => {
    const nutzer = userEvent.setup();
    firma = { id: 'perl', name: 'Perl Installationen', rates: { fach: 78 } as Company['rates'] };
    zeige();
    expect(feld('Monteur / Facharbeiter')).toHaveValue('78');
    expect(feld('Monteur / Facharbeiter')).toHaveAccessibleDescription('€/h');
    // Bleibt gleich: gespeichert wird die Zahl, getippt „79“.
    await nutzer.clear(feld('Monteur / Facharbeiter'));
    await nutzer.type(feld('Monteur / Facharbeiter'), '79');
    await nutzer.click(screen.getByRole('button', { name: 'Sätze speichern' }));
    expect((updateCompany.mock.calls[0][1] as { rates: { fach: number } }).rates.fach).toBe(79);
  });

  it('die Beispielrechnung ist die Tabelle aus dem Baustein (V-8)', () => {
    firma = { id: 'perl', name: 'Perl Installationen', rates: { fach: 80, nightSurcharge: 0.5, emergencySurcharge: 1 } as Company['rates'] };
    zeige();
    const tabelle = screen.getByRole('table', { name: 'So wird ein Monteur verrechnet' });
    expect(tabelle).toHaveClass('tabelle');
    expect([...tabelle.querySelectorAll('tr')].map((z) => z.textContent)).toEqual([
      'Regulär80,00 €/h', 'Nachtarbeit120,00 €/h', 'Notdienst160,00 €/h', 'Notdienst in der Nacht200,00 €/h',
    ]);
  });

  const mahnfelder = () => within(screen.getByRole('group', { name: 'Mahnspesen' })).getAllByRole('textbox').map((f) => f.id);

  it('die Mahnspesen stehen als Raster; beim Tabben bleiben erst alle Firmen-, dann alle Privatfelder (D3-P12)', () => {
    zeige('rechnung');
    expect(mahnfelder()).toEqual(['r-mahn-0', 'r-mahn-1', 'r-mahn-2', 'r-mahn-privat-0', 'r-mahn-privat-1', 'r-mahn-privat-2']);
    expect(screen.getByRole('textbox', { name: 'Letzte Mahnung · Firmenkunden' })).toHaveAccessibleDescription('€');
  });

  it('mit der Pauschale nach § 458 UGB verliert das Raster die Firmenspalte', async () => {
    zeige('rechnung');
    await userEvent.click(screen.getByRole('switch', { name: /Pauschale 40 €/ }));
    expect(mahnfelder()).toEqual(['r-mahn-privat-0', 'r-mahn-privat-1', 'r-mahn-privat-2']);
    expect(screen.queryByText('Firmenkunden')).toBeNull();
  });

  it('der Schalter sagt, dass er noch nicht gespeichert ist — bis man ihn zurückstellt (D4-B1)', async () => {
    zeige('rechnung');
    const s = screen.getByRole('switch', { name: /Pauschale 40 €/ });
    expect(s).not.toHaveAccessibleDescription();
    await userEvent.click(s);
    expect(s).toHaveAccessibleDescription('noch nicht gespeichert');
    await userEvent.click(s);
    expect(screen.queryByText('noch nicht gespeichert')).toBeNull();
  });

  it('die Regel der Vorsätze steht da, wenn ein getipptes Zeichen wegfällt (D3-T21)', async () => {
    const nutzer = userEvent.setup();
    zeige('nummern');
    const angebote = feld('Angebote');
    expect(screen.queryByText(/Möglich sind Großbuchstaben/)).toBeNull();
    await nutzer.clear(angebote);
    await nutzer.type(angebote, 'KÜ');
    expect(angebote).toHaveValue('K');
    expect(angebote).toHaveAccessibleDescription('Möglich sind Großbuchstaben, Ziffern und Bindestrich, höchstens 6 Zeichen.');
    await nutzer.type(angebote, 'D');
    expect(angebote).not.toHaveAccessibleDescription();
  });

  it('ein Bindestrich lässt sich tippen; am Ende fällt er beim Verlassen weg', async () => {
    const nutzer = userEvent.setup();
    zeige('nummern');
    const angebote = feld('Angebote');
    await nutzer.clear(angebote);
    await nutzer.type(angebote, 'kd-1');
    expect(angebote).toHaveValue('KD-1');
    await nutzer.clear(angebote);
    await nutzer.type(angebote, 'kd-');
    await nutzer.tab();
    expect(angebote).toHaveValue('KD');
  });
});
