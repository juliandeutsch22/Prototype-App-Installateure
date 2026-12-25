import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';
import KontenrahmenView from '@/features/settings/KontenrahmenView';

/**
 * Der Kontenrahmen des Betriebs.
 *
 * WARUM HIER ÜBERHAUPT ETWAS ZU PRÜFEN IST. Auf den ersten Blick ist das ein
 * Formular mit fünf Feldern. Was daran hängt, ist der Buchungsstapel: eine
 * Zahl, die hier falsch oder leer steht, bucht später auf ein falsches Konto
 * oder verhindert den Export ganz. Beides soll passieren, wenn es passieren
 * MUSS — und dann sichtbar.
 */

let gespeichert: Array<Record<string, unknown>> = [];
let geladen: Array<Record<string, unknown>> = [];
const anlegen = vi.fn();
const aendern = vi.fn();
const loeschen = vi.fn();

vi.mock('@/lib/db/konten', () => ({
  buchungskonten: vi.fn(async () => geladen),
  kontoAnlegen: (...a: unknown[]) => {
    gespeichert.push({ art: 'anlegen', ...(a[1] as Record<string, unknown>) });
    return anlegen(...a);
  },
  kontoAendern: (...a: unknown[]) => {
    gespeichert.push({ art: 'aendern', id: a[0], ...(a[1] as Record<string, unknown>) });
    return aendern(...a);
  },
  kontoLoeschen: (...a: unknown[]) => {
    gespeichert.push({ art: 'loeschen', id: a[0] });
    return loeschen(...a);
  },
}));

const authWert = {
  user: { uid: 'g1', companyId: 'perl', name: 'Chefin', role: 'Geschäftsführung' as const },
  company: { id: 'perl', name: 'Perl Installationen' } as { id: string; name: string; rates?: { buchhaltung?: unknown } },
  reloadCompany: vi.fn(async () => undefined),
};
const buchhaltung = vi.fn<(b: unknown) => Promise<void>>(async () => undefined);
vi.mock('@/lib/db/company', () => ({ buchhaltungSpeichern: (b: unknown) => buchhaltung(b) }));
vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));

function zeige() {
  return render(
    <ToastProvider>
      <KontenrahmenView />
    </ToastProvider>,
  );
}

const speichern = () => screen.getByRole('button', { name: 'Kontenrahmen speichern' });

beforeEach(() => {
  gespeichert = [];
  geladen = [];
  buchhaltung.mockClear();
  authWert.company.rates = undefined;
  anlegen.mockReset().mockResolvedValue('neu');
  aendern.mockReset().mockResolvedValue(undefined);
  loeschen.mockReset().mockResolvedValue(undefined);
});

describe('Was hinterlegt ist, steht in den Feldern', () => {
  it('zeigt den Steuersatz in Prozent und nicht als Anteil', async () => {
    // In der Datenbank steht 0.2, im Kontenplan der Kanzlei steht „20 %".
    // Wer hier 0,2 liest, tippt 20 hinein und hat ab dann 2000 %.
    geladen = [
      { id: 'a', companyId: 'perl', zweck: 'erloes', ustSatz: 0.2, konto: '4000', steuercode: 'M20' },
      { id: 'b', companyId: 'perl', zweck: 'debitoren', ustSatz: null, konto: '2000' },
    ];
    zeige();
    expect(((await screen.findByLabelText('Satz')) as HTMLInputElement).value).toBe('20');
    expect((screen.getByLabelText('Erlöskonto') as HTMLInputElement).value).toBe('4000');
    expect(
      (screen.getByLabelText('Forderungen (Debitorensammelkonto)') as HTMLInputElement).value,
    ).toBe('2000');
  });

  it('setzt den Vorschlag ein, speichert ihn aber nicht von selbst', async () => {
    /*
      EIN VORSCHLAG IST KEINE VORBELEGUNG. Stünde der Einheitskontenrahmen von
      Anfang an in den Feldern, sähe er aus wie eine Auskunft — und wer ihn
      stehen lässt, bucht ein Jahr lang auf Konten, die er nie geprüft hat.
    */
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Vorschlag einsetzen' }));

    expect((screen.getByLabelText('Forderungen (Debitorensammelkonto)') as HTMLInputElement).value).toBe('2000');
    expect((screen.getAllByLabelText('Erlöskonto')[0] as HTMLInputElement).value).toBe('4000');
    expect(gespeichert).toEqual([]);
  });

  // Testbericht 30.09.2026, M26 — ein Vorschlag ist keine Freigabe der Kanzlei.
  it('sagt nach dem Einsetzen, dass der Vorschlag mit der Kanzlei abzustimmen ist (M26)', async () => {
    zeige();
    const knopf = await screen.findByRole('button', { name: 'Vorschlag einsetzen' });
    // Vorher steht der Hinweis nicht da — er gehört zum eingesetzten Vorschlag.
    expect(screen.queryByText(/Vorschlag – mit der Kanzlei abstimmen/)).toBeNull();

    await userEvent.click(knopf);
    expect(screen.getByText('Vorschlag – mit der Kanzlei abstimmen.')).toBeInTheDocument();
    expect(screen.getByText(/Vor dem ersten Buchungsstapel bitte abgleichen/)).toBeInTheDocument();
  });
});

describe('Speichern', () => {
  it('legt neue Konten an und rechnet den Satz in einen Anteil um', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Vorschlag einsetzen' }));
    await userEvent.click(speichern());

    await waitFor(() => expect(gespeichert.length).toBeGreaterThan(0));
    expect(gespeichert).toContainEqual({
      art: 'anlegen', zweck: 'erloes', ustSatz: 0.2, konto: '4000', steuercode: 'M20',
    });
    expect(gespeichert).toContainEqual({
      art: 'anlegen', zweck: 'debitoren', ustSatz: null, konto: '2000', steuercode: null,
    });
  });

  it('ändert ein vorhandenes Konto, statt ein zweites anzulegen', async () => {
    geladen = [
      { id: 'a', companyId: 'perl', zweck: 'erloes', ustSatz: 0.2, konto: '4000', steuercode: 'M20' },
    ];
    zeige();
    const feld = (await screen.findByLabelText('Erlöskonto')) as HTMLInputElement;
    await userEvent.clear(feld);
    await userEvent.type(feld, '4020');
    await userEvent.click(speichern());

    await waitFor(() => expect(gespeichert.length).toBeGreaterThan(0));
    expect(gespeichert).toEqual([
      { art: 'aendern', id: 'a', zweck: 'erloes', ustSatz: 0.2, konto: '4020', steuercode: 'M20' },
    ]);
  });

  it('löscht ein geleertes Konto, statt ein leeres zu speichern', async () => {
    /*
      Sonst stünde im Kontenrahmen ein Zweck mit leerer Kontonummer — und der
      Export meldete ihn als vorhanden, statt ihn anzumahnen. Eine Lücke, die
      sich als Angabe ausgibt, ist schlimmer als eine offene.
    */
    geladen = [
      { id: 'a', companyId: 'perl', zweck: 'debitoren', ustSatz: null, konto: '2000' },
    ];
    zeige();
    await userEvent.clear(await screen.findByLabelText('Forderungen (Debitorensammelkonto)'));
    await userEvent.click(speichern());

    await waitFor(() => expect(gespeichert.length).toBeGreaterThan(0));
    expect(gespeichert).toEqual([{ art: 'loeschen', id: 'a' }]);
  });

  it('löscht eine entfernte Zeile auch wirklich', async () => {
    geladen = [
      { id: 'a', companyId: 'perl', zweck: 'erloes', ustSatz: 0.1, konto: '4010', steuercode: 'M10' },
    ];
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: /10 % entfernen/ }));
    await userEvent.click(speichern());

    await waitFor(() => expect(gespeichert.length).toBeGreaterThan(0));
    expect(gespeichert).toEqual([{ art: 'loeschen', id: 'a' }]);
  });
});

describe('Was gar nicht erst gespeichert wird', () => {
  it('weist zwei Erlöskonten für denselben Steuersatz ab', async () => {
    /*
      Das ist keine Auswahl, sondern eine offene Frage beim nächsten Export —
      und die Datenbank weist es ohnehin ab. Sie hier erst beim Speichern
      auflaufen zu lassen, hiesse, den Fehler mit einer Datenbankmeldung zu
      beantworten.
    */
    geladen = [
      { id: 'a', companyId: 'perl', zweck: 'erloes', ustSatz: 0.2, konto: '4000', steuercode: 'M20' },
    ];
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Steuersatz hinzufügen' }));
    const felder = screen.getAllByLabelText('Satz');
    await userEvent.type(felder[1], '20');
    await userEvent.type(screen.getAllByLabelText('Erlöskonto')[1], '4021');

    expect(await screen.findByText(/denselben Steuersatz/)).toBeInTheDocument();
    expect(speichern()).toBeDisabled();
  });

  it('weist einen Satz ab, der keiner ist', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Steuersatz hinzufügen' }));
    await userEvent.type(screen.getByLabelText('Satz'), 'zwanzig');
    await userEvent.type(screen.getByLabelText('Erlöskonto'), '4000');

    expect(await screen.findByText(/kein Steuersatz zwischen 0 und 100/)).toBeInTheDocument();
    expect(speichern()).toBeDisabled();
  });

  // Paket 20 (E-N): der Kreis steht im Kopf, die neue Zeile unten — der Cursor zeigt sie.
  it('der Kreis setzt den Cursor in die neue Zeile', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Steuersatz hinzufügen' }));
    expect(screen.getByLabelText('Satz')).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Anzahlungskonto hinzufügen' }));
    expect(screen.getByLabelText('Steuersatz')).toHaveFocus();
  });

  it('stört sich nicht an einer leeren Zeile, die noch niemand ausgefüllt hat', async () => {
    // Wer auf „Steuersatz hinzufügen“ tippt, hat noch nichts falsch gemacht.
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Steuersatz hinzufügen' }));
    expect(speichern()).toBeEnabled();
  });
});

// Testbericht 30.09.2026, H7 vorgebaut — Bank- und Skontokonto für den Zahlungsstapel.
describe('Bank und Skonto', () => {
  it('legt Bank- und Skontokonto an, wenn sie eingetragen sind', async () => {
    zeige();
    await userEvent.type(await screen.findByLabelText('Bankkonto'), '2810');
    await userEvent.type(screen.getByLabelText('Gewährte Skonti (Erlösschmälerung)'), '4420');
    await userEvent.click(speichern());
    await waitFor(() => expect(gespeichert.length).toBe(2));
    expect(gespeichert).toContainEqual({ art: 'anlegen', zweck: 'bank', ustSatz: null, konto: '2810', steuercode: null });
    expect(gespeichert).toContainEqual({ art: 'anlegen', zweck: 'skonto', ustSatz: null, konto: '4420', steuercode: null });
  });

  it('Gegenprobe: leer bleibt leer — kein Konto ohne Nummer', async () => {
    zeige();
    await userEvent.type(await screen.findByLabelText('Forderungen (Debitorensammelkonto)'), '2000');
    await userEvent.click(speichern());
    await waitFor(() => expect(gespeichert.length).toBe(1));
    expect(gespeichert.some((g) => g.zweck === 'bank' || g.zweck === 'skonto')).toBe(false);
  });
});

/*
  DURCHSICHT 09.11.2026: es gab EIN Anzahlungskonto für alle Anzahlungen.
  Eine Anzahlung mit Übergang der Steuerschuld oder mit 0 % bekam dessen
  Steuercode M20 — Umsatzsteuer, die niemand schuldet. Jetzt eines je
  Steuersatz und eines für Bauleistungen mit Übergang der Steuerschuld.
*/
describe('Erhaltene Anzahlungen je Steuerbehandlung', () => {
  it('zeigt das bisherige Anzahlungskonto ohne Satz unter 20 % — und speichert es mit dem Satz', async () => {
    geladen = [{ id: 'z', companyId: 'perl', zweck: 'anzahlung', ustSatz: null, konto: '3500', steuercode: 'M20' }];
    zeige();
    expect(((await screen.findByLabelText('Steuersatz')) as HTMLInputElement).value).toBe('20');
    expect((screen.getByLabelText('Anzahlungskonto') as HTMLInputElement).value).toBe('3500');
    // Gespeichert wird mit der nächsten Änderung (Speicherleiste, U1) — hier am Steuercode des Kontos.
    const code = screen.getAllByLabelText(/Steuercode/).find((e) => (e as HTMLInputElement).value === 'M20') as HTMLInputElement;
    await userEvent.clear(code);
    await userEvent.type(code, 'M20');
    await userEvent.type(code, ' ');
    await userEvent.click(speichern());
    await waitFor(() => expect(gespeichert.length).toBe(1));
    expect(gespeichert).toEqual([
      { art: 'aendern', id: 'z', zweck: 'anzahlung', ustSatz: 0.2, konto: '3500', steuercode: 'M20' },
    ]);
  });

  it('legt das Konto für Bauleistungen und eines je Satz an', async () => {
    zeige();
    await userEvent.type(
      await screen.findByLabelText('Anzahlungen auf Bauleistungen mit Übergang der Steuerschuld'), '3505',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Anzahlungskonto hinzufügen' }));
    await userEvent.type(screen.getByLabelText('Steuersatz'), '0');
    await userEvent.type(screen.getByLabelText('Anzahlungskonto'), '3509');
    await userEvent.click(speichern());
    await waitFor(() => expect(gespeichert.length).toBe(2));
    expect(gespeichert).toContainEqual({ art: 'anlegen', zweck: 'anzahlung_rc', ustSatz: null, konto: '3505', steuercode: null });
    expect(gespeichert).toContainEqual({ art: 'anlegen', zweck: 'anzahlung', ustSatz: 0, konto: '3509', steuercode: null });
  });

  it('der Vorschlag setzt Anzahlungskonten je Steuerbehandlung ein', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Vorschlag einsetzen' }));
    expect((screen.getByLabelText('Anzahlungen auf Bauleistungen mit Übergang der Steuerschuld') as HTMLInputElement).value).toBe('3505');
    expect(screen.getAllByLabelText('Anzahlungskonto').map((e) => (e as HTMLInputElement).value)).toEqual(['3500', '3509']);
    expect(screen.getAllByLabelText('Steuersatz').map((e) => (e as HTMLInputElement).value)).toEqual(['20', '0']);
  });

  it('weist zwei Anzahlungskonten für denselben Steuersatz ab', async () => {
    geladen = [{ id: 'z', companyId: 'perl', zweck: 'anzahlung', ustSatz: 0.2, konto: '3500', steuercode: 'M20' }];
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Anzahlungskonto hinzufügen' }));
    await userEvent.type(screen.getAllByLabelText('Steuersatz')[1], '20');
    await userEvent.type(screen.getAllByLabelText('Anzahlungskonto')[1], '3520');
    expect(await screen.findByText(/Zwei Anzahlungskonten für denselben Steuersatz/)).toBeInTheDocument();
    expect(speichern()).toBeDisabled();
  });
});

/*
  DURCHSICHT 23.11.2026, G-4 (Kanzleirecherche K-1 a): Bar, Karte und
  „Sonstiges“ haben je ein eigenes Geldkonto im Zahlungsstapel. Gegenprobe:
  ohne die Felder gibt es die Beschriftungen nicht, und gespeichert wird
  nichts davon.
*/
describe('Geldkonten für Bar, Karte und „Sonstiges“', () => {
  const KASSA = 'Kassa (Barzahlungen)';
  const KARTE = 'Verrechnungskonto Kartenzahlungen';
  const SONSTIGE = 'Verrechnungskonto sonstige Zahlungseingänge (Scheck, Gegenverrechnung)';

  it('legt die drei Konten an, wenn sie eingetragen sind', async () => {
    zeige();
    await userEvent.type(await screen.findByLabelText(KASSA), '2700');
    await userEvent.type(screen.getByLabelText(KARTE), '2790');
    await userEvent.type(screen.getByLabelText(SONSTIGE), '2795');
    await userEvent.click(speichern());
    await waitFor(() => expect(gespeichert.length).toBe(3));
    expect(gespeichert).toContainEqual({ art: 'anlegen', zweck: 'kassa', ustSatz: null, konto: '2700', steuercode: null });
    expect(gespeichert).toContainEqual({ art: 'anlegen', zweck: 'karte', ustSatz: null, konto: '2790', steuercode: null });
    expect(gespeichert).toContainEqual({
      art: 'anlegen', zweck: 'zahlung_sonstige', ustSatz: null, konto: '2795', steuercode: null,
    });
  });

  it('zeigt hinterlegte Konten in ihren Feldern', async () => {
    geladen = [
      { id: 'k', companyId: 'perl', zweck: 'kassa', ustSatz: null, konto: '2700' },
      { id: 'c', companyId: 'perl', zweck: 'karte', ustSatz: null, konto: '2791' },
      { id: 's', companyId: 'perl', zweck: 'zahlung_sonstige', ustSatz: null, konto: '2796' },
    ];
    zeige();
    expect(((await screen.findByLabelText(KASSA)) as HTMLInputElement).value).toBe('2700');
    expect((screen.getByLabelText(KARTE) as HTMLInputElement).value).toBe('2791');
    expect((screen.getByLabelText(SONSTIGE) as HTMLInputElement).value).toBe('2796');
  });

  it('der Vorschlag setzt Kassa 2700 und Karte 2790 ein — für „Sonstiges“ keinen', async () => {
    /*
      KEIN VORSCHLAG FÜR „SONSTIGES“: kein Konto des Einheitskontenrahmens
      passt für Scheck und Gegenverrechnung zugleich (K-1). Ein Vorschlag sähe
      aus wie eine Auskunft.
    */
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Vorschlag einsetzen' }));
    expect((screen.getByLabelText(KASSA) as HTMLInputElement).value).toBe('2700');
    expect((screen.getByLabelText(KARTE) as HTMLInputElement).value).toBe('2790');
    expect((screen.getByLabelText(SONSTIGE) as HTMLInputElement).value).toBe('');
    expect(gespeichert).toEqual([]);
  });

  it('Gleichbleiben: der Vorschlag lässt ein schon eingetragenes Konto für „Sonstiges“ stehen', async () => {
    geladen = [{ id: 's', companyId: 'perl', zweck: 'zahlung_sonstige', ustSatz: null, konto: '2796' }];
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Vorschlag einsetzen' }));
    expect((screen.getByLabelText(SONSTIGE) as HTMLInputElement).value).toBe('2796');
  });
});

// Durchsicht 09.11.2026: bezahlte Mahnspesen und Verzugszinsen haben ein eigenes Konto im Zahlungsstapel.
describe('Mahnspesen und Verzugszinsen', () => {
  it('legt das Konto an, wenn es eingetragen ist', async () => {
    zeige();
    await userEvent.type(await screen.findByLabelText('Mahnspesen und Verzugszinsen (Ertrag)'), '4881');
    await userEvent.click(speichern());
    await waitFor(() => expect(gespeichert.length).toBe(1));
    expect(gespeichert).toEqual([{ art: 'anlegen', zweck: 'mahnkosten', ustSatz: null, konto: '4881', steuercode: null }]);
  });
});

/*
  PRÜFUNG 24.12.2026: kam nur die Antwort nicht an, stand das Konto schon — und
  jeder weitere Versuch endete mit „duplicate key value …“. Dieselbe Kennung
  trifft die Zeile vom ersten Versuch.
*/
describe('Speichern noch einmal versuchen', () => {
  const bank = async () => {
    zeige();
    await userEvent.type(await screen.findByLabelText('Mahnspesen und Verzugszinsen (Ertrag)'), '4881');
  };
  it('trägt dieselbe Kennung und nennt das fehlende Netz verständlich', async () => {
    anlegen.mockClear();
    anlegen.mockRejectedValueOnce(new Error('Failed to fetch'));
    await bank();
    await userEvent.click(speichern());
    expect(await screen.findByText(/Keine Verbindung zum Server/)).toBeInTheDocument();
    await userEvent.click(speichern());
    await waitFor(() => expect(anlegen).toHaveBeenCalledTimes(2));
    const [eins, zwei] = anlegen.mock.calls.map((c: unknown[]) => c[3]);
    expect(eins).toMatch(/^[0-9a-f-]{36}$/);
    expect(zwei).toBe(eins);
  });
  it('hat inzwischen jemand anderer das Konto angelegt, steht das da — kein „duplicate key“', async () => {
    anlegen.mockRejectedValueOnce(new Error('duplicate key value violates unique constraint "buchungskonten_je_zweck"'));
    await bank();
    await userEvent.click(speichern());
    expect(await screen.findByText(/inzwischen schon ein Konto hinterlegt/)).toBeInTheDocument();
    expect(screen.queryByText(/duplicate key/)).toBeNull();
  });
});

/*
  DURCHSICHT 23.11.2026, G-13 (K-1 d): wie der Betrieb seine Bücher führt.
  Gegenprobe: vorher gibt es die Karte nicht.
*/
describe('Buchhaltung und Umsatzsteuer', () => {
  const auswahl = () => screen.getByLabelText('Art der Buchhaltung');
  const speichernKnopf = () => screen.getByRole('button', { name: 'Buchhaltung speichern' });
  const heuer = new Date().getFullYear();

  it('steht ohne Angabe auf der doppelten Buchhaltung und verlangt nichts', async () => {
    zeige();
    await screen.findByLabelText('Art der Buchhaltung');
    expect(auswahl()).toHaveValue('soll');
    expect(screen.queryByLabelText('Gilt ab 1. Jänner')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Buchhaltung speichern' })).toBeNull();
  });

  it('ein Wechsel gilt ab heuer, speichert nur die Art — keine Konten — und lässt sich verwerfen', async () => {
    zeige();
    await userEvent.selectOptions(await screen.findByLabelText('Art der Buchhaltung'), 'einnahmen');
    expect(screen.getByLabelText('Gilt ab 1. Jänner')).toHaveValue(String(heuer));
    await userEvent.click(screen.getByRole('button', { name: 'Verwerfen' }));
    expect(auswahl()).toHaveValue('soll');
    await userEvent.selectOptions(auswahl(), 'einnahmen');
    await userEvent.click(speichernKnopf());
    await waitFor(() => expect(buchhaltung).toHaveBeenCalledWith([{ ab: heuer, art: 'einnahmen' }]));
    expect(gespeichert).toEqual([]);
  });

  it('was davor galt, bleibt stehen; dasselbe mit anderem Jahr rückt den Eintrag', async () => {
    authWert.company.rates = { buchhaltung: [{ ab: heuer - 3, art: 'einnahmen' }] };
    const { unmount } = zeige();
    expect(await screen.findByLabelText('Art der Buchhaltung')).toHaveValue('einnahmen');
    await userEvent.selectOptions(auswahl(), 'soll');
    expect(screen.getByText(/Davor: Einnahmen-Ausgaben-Rechnung\./)).toBeInTheDocument();
    await userEvent.click(speichernKnopf());
    await waitFor(() => expect(buchhaltung).toHaveBeenLastCalledWith([{ ab: heuer - 3, art: 'einnahmen' }, { ab: heuer, art: 'soll' }]));
    unmount();

    zeige();
    const jahr = await screen.findByLabelText('Gilt ab 1. Jänner');
    await userEvent.clear(jahr);
    await userEvent.type(jahr, String(heuer - 1));
    await userEvent.click(speichernKnopf());
    await waitFor(() => expect(buchhaltung).toHaveBeenLastCalledWith([{ ab: heuer - 1, art: 'einnahmen' }]));
  });

  it('ein Jahr, das keines ist, wird nicht gespeichert', async () => {
    zeige();
    await userEvent.selectOptions(await screen.findByLabelText('Art der Buchhaltung'), 'ist');
    const jahr = screen.getByLabelText('Gilt ab 1. Jänner');
    await userEvent.clear(jahr);
    await userEvent.type(jahr, '27');
    await userEvent.click(speichernKnopf());
    expect(await screen.findByText(/Das Jahr hat vier Stellen/)).toBeInTheDocument();
    expect(buchhaltung).not.toHaveBeenCalled();
  });
});
