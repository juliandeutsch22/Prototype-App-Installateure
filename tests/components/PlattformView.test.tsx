import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';

/**
 * Die einzige Seite des globalen Administrators.
 *
 * WAS HIER GEPRÜFT WIRD, IST NICHT DIE SICHERHEIT. Die steht in
 * `tests/supabase/plattformBetriebe.test.ts` und den weiteren
 * Plattform-/Supportprüfungen gegen die echte Datenbank. Hier geht es um die Seite: sagt sie,
 * was sie kann, führt sie den Anlagevorgang zu Ende, und zeigt sie den
 * Rücksetzlink — den einzigen Weg, wie der erste Administrator hineinkommt.
 */

const anlegen = vi.fn();
/** Die Liste der Betriebe (M43) — ohne Inhalte. */
let betriebe: unknown[] = [];
vi.mock('@/lib/db/plattform', () => ({
  betriebAnlegen: (daten: unknown) => anlegen(daten),
  betriebAnlegenMitAnmeldung: (daten: unknown) => anlegen(daten),
  plattformBetriebe: vi.fn(async () => betriebe),
}));

// Der zentrale Basiszinssatz hat eine eigene Prüfung (`BasiszinsZentral.test.tsx`).
vi.mock('@/lib/db/basiszins', () => ({
  listBasiszinssaetze: vi.fn(async () => []),
  basiszinssatzSetzen: vi.fn(async () => undefined),
  basiszinssatzEntfernen: vi.fn(async () => undefined),
}));

const plattformFehler = vi.fn();
vi.mock('@/lib/db/fehlerprotokoll', () => ({
  plattformFehler: (...a: unknown[]) => plattformFehler(...a),
}));

const abmelden = vi.fn();
vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ signOut: abmelden }),
}));

const { default: PlattformView } = await import('@/features/plattform/PlattformView');

function zeige(anfang: 'neu' | 'liste' | 'fehler' | 'notzugang' = 'neu') {
  const ansicht = render(<ToastProvider><PlattformView /></ToastProvider>);
  if (anfang === 'neu') fireEvent.click(screen.getByRole('button', { name: 'Betrieb anlegen' }));
  // Die Leiste; den Bereich gibt es seit E48 auch unten als Reiter (gleicher Name für die Vorlesehilfe).
  if (anfang === 'fehler') fireEvent.click(within(screen.getByRole('navigation', { name: 'Bereiche der Plattform' })).getByRole('button', { name: 'Fehlerprotokoll' }));
  if (anfang === 'notzugang') {
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Bereiche der Plattform' })).getByRole('button', { name: 'Supportzugänge' }));
    fireEvent.click(screen.getByRole('button', { name: 'Notzugang öffnen' }));
  }
  return ansicht;
}

async function ausfuellen(nutzer: ReturnType<typeof userEvent.setup>) {
  await nutzer.type(screen.getByLabelText(/Name des Betriebs/), 'Perl Installationen');
  // Die Kennung kommt als Vorschlag aus dem Namen (G21) — hier von Hand.
  await nutzer.clear(screen.getByLabelText('Kennung'));
  await nutzer.type(screen.getByLabelText('Kennung'), 'perl');
  await nutzer.type(screen.getByLabelText(/Erster Administrator/), 'Petra Perl');
  await nutzer.type(screen.getByLabelText(/Dessen E-Mail/), 'petra@perl.at');
}

beforeEach(() => {
  betriebe = [];
  plattformFehler.mockReset();
  plattformFehler.mockResolvedValue([]);
  anlegen.mockReset();
  anlegen.mockResolvedValue({
    companyId: 'perl', ersterAdminUid: 'neu1', passwortLink: 'https://x.invalid/pw',
  });
  abmelden.mockClear();
});

describe('Die Plattformseite', () => {
  it('sagt gleich zu Beginn, was dieses Konto NICHT kann', async () => {
    /*
      Ein Konto, das nach „Administrator" klingt und in nichts hineinsieht,
      ist erklärungsbedürftig — sonst sucht der Betreiber die fehlenden Reiter
      und hält die Seite für kaputt.
    */
    zeige();
    await userEvent.click(screen.getByRole('button', { name: 'Hilfe zu dieser Seite' }));
    expect(await screen.findByText(/sieht in keinen hinein/)).toBeInTheDocument();
  });

  /*
    D4-C8: der Knopf ist immer zu drücken; was fehlt, steht am ersten offenen
    Feld, mit dem Fokus dort. Vorher war er gesperrt, und ein Satz darüber sagte
    nicht, welches Feld gemeint ist. Angelegt wird mit einer unbrauchbaren
    Eingabe weiterhin nichts.
  */
  it('legt mit unbrauchbarer Eingabe nicht an — der Fehler steht am ersten offenen Feld', async () => {
    const nutzer = userEvent.setup();
    zeige();
    const knopf = screen.getByRole('button', { name: 'Betrieb anlegen' });
    expect(knopf).toBeEnabled();
    // Vor dem ersten Drücken keine Rüge (Prüflauf, D19) und kein Satz, der das Formular erklärt.
    expect(screen.queryByText(/Alle Felder ausfüllen/)).toBeNull();
    expect(screen.queryByText(/braucht einen Namen/)).toBeNull();
    expect(screen.getByLabelText(/Name des Betriebs/)).not.toHaveAttribute('placeholder');

    await nutzer.click(knopf);
    const name = screen.getByLabelText(/Name des Betriebs/);
    expect(name).toHaveFocus();
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Der Betrieb braucht einen Namen.');
    // Nur EINE Meldung, nicht vier übereinander.
    expect(screen.getAllByRole('alert')).toHaveLength(1);

    // Behoben ist behoben: die Meldung geht, ohne dass man noch einmal drückt.
    await nutzer.type(name, 'Perl Installationen');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(name).not.toHaveAttribute('aria-invalid');

    await nutzer.clear(screen.getByLabelText('Kennung'));
    await nutzer.type(screen.getByLabelText('Kennung'), 'Perl GmbH');
    await nutzer.click(knopf);
    expect(screen.getByLabelText('Kennung')).toHaveFocus();
    expect(screen.getByLabelText('Kennung')).toHaveAccessibleDescription(/Kleinbuchstaben, Ziffern und Bindestrichen/);

    // Der Reihe nach, wie die Felder stehen: zuerst der Name des Administrators, dann dessen E-Mail.
    await nutzer.clear(screen.getByLabelText('Kennung'));
    await nutzer.type(screen.getByLabelText('Kennung'), 'perl');
    await nutzer.click(knopf);
    expect(screen.getByLabelText(/Erster Administrator/)).toHaveFocus();
    await nutzer.type(screen.getByLabelText(/Erster Administrator/), 'Petra Perl');
    await nutzer.click(knopf);
    expect(screen.getByLabelText(/Dessen E-Mail/)).toHaveFocus();
    expect(anlegen).not.toHaveBeenCalled();
    // Fünf Eingaben und fünf Versuche: auf einem vollen Rechner mehr als die üblichen 5 s.
  }, 30_000);

  // D4-B9: der Rückweg steht wie in den Akten über dem Titel, auf jeder Teilseite genau einmal.
  it('führt über die Dachzeile zurück, nicht über einen Knopf unter dem Kopf', async () => {
    const nutzer = userEvent.setup();
    zeige();
    const zurueck = screen.getByRole('button', { name: 'Zu den Betrieben' });
    expect(zurueck.closest('.seitenkopf-ort')).not.toBeNull();
    await nutzer.click(zurueck);
    expect(screen.getByRole('heading', { level: 1, name: 'Betriebe' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Zu den Betrieben' })).toBeNull();
  });

  it('legt an und zeigt den Rücksetzlink', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await ausfuellen(nutzer);
    await nutzer.click(screen.getByRole('button', { name: 'Betrieb anlegen' }));

    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][0]).toMatchObject({
      companyId: 'perl',
      adminEmail: 'petra@perl.at',
    });

    // Der Link ist der einzige Weg des ersten Administrators hinein — er wird
    // nicht versendet, also muss er hier stehen.
    expect(await screen.findByRole('link', { name: 'https://x.invalid/pw' })).toBeInTheDocument();
    expect(screen.getByText(/nur jetzt hier/)).toBeInTheDocument();
  });

  it('leert das Formular danach, damit kein Betrieb doppelt entsteht', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await ausfuellen(nutzer);
    await nutzer.click(screen.getByRole('button', { name: 'Betrieb anlegen' }));

    await screen.findByText(/nur jetzt hier/);
    expect((screen.getByLabelText('Kennung') as HTMLInputElement).value).toBe('');
  });

  it('reicht die Absage der Function durch, statt sie zu ersetzen', async () => {
    /*
      Sie sagt, WARUM abgelehnt wurde — vergebene Kennung, schon vorhandene
      Adresse —, und genau das braucht der Nächste, der es noch einmal
      versucht. Ein allgemeines „hat nicht geklappt" schickt ihn ins Raten.
    */
    anlegen.mockRejectedValue(new Error('Die Kennung „perl“ ist vergeben.'));
    const nutzer = userEvent.setup();
    zeige();
    await ausfuellen(nutzer);
    await nutzer.click(screen.getByRole('button', { name: 'Betrieb anlegen' }));

    expect(await screen.findByText(/ist vergeben/)).toBeInTheDocument();
    // Und die Eingabe bleibt stehen: sonst tippt man alles noch einmal.
    expect((screen.getByLabelText(/Name des Betriebs/) as HTMLInputElement).value).toBe(
      'Perl Installationen',
    );
  });

  it('zeigt Erstzugänge nur aus DIESER Sitzung', async () => {
    // Das Verzeichnis enthält Metadaten; geheime Erstzugänge dürfen nur
    // aus Antworten auf Anlagevorgänge dieser Sitzung erscheinen.
    zeige();
    expect(screen.queryByText(/In dieser Sitzung angelegt/)).not.toBeInTheDocument();
  });
});

describe('Fehler aus den Betrieben', () => {
  it('zeigt Abstürze mit dem Betrieb und Meldungen mit ihrem Absender', async () => {
    plattformFehler.mockResolvedValue([
      { id: '1', companyId: 'perl', betrieb: 'Perl Installationen', art: 'absturz', nachricht: 'x is undefined', stapel: null, pfad: '/time', fassung: 'a1', geraet: null, beschreibung: null, createdAt: Date.UTC(2026, 8, 24, 7) },
      { id: '2', companyId: 'mayr', betrieb: 'Mayr Bad', art: 'absturz', nachricht: 'x is undefined', stapel: null, pfad: '/time', fassung: 'a1', geraet: null, beschreibung: null, createdAt: Date.UTC(2026, 8, 24, 8) },
      { id: '3', companyId: 'perl', betrieb: 'Perl Installationen', art: 'meldung', nachricht: null, stapel: null, pfad: '/invoices', fassung: 'a1', geraet: null, beschreibung: 'Rechnung druckt nicht', createdAt: Date.UTC(2026, 8, 24, 9), wer: 'Eva Büro · eva@perl.at' },
    ]);
    zeige('fehler');
    expect(await screen.findByText('Rechnung druckt nicht')).toBeInTheDocument();
    expect(screen.getByText(/Eva Büro · eva@perl\.at/)).toBeInTheDocument();
    expect(screen.getByText(/2 betroffen/)).toBeInTheDocument();
    expect(plattformFehler).toHaveBeenCalledWith(14);
  });

  it('sagt es, wenn das Protokoll nicht geladen werden kann', async () => {
    plattformFehler.mockRejectedValue(new Error('Netz weg'));
    zeige('fehler');
    expect(await screen.findByText(/Netz weg/)).toBeInTheDocument();
  });
});

/*
  TESTBERICHT 30.09.2026, M43 und G21 — die Liste der Betriebe und die
  Kennung aus dem Namen.
*/
describe('Die Plattformseite — Betriebe und Kennung (M43, G21)', () => {
  it('schlägt die Kennung aus dem Namen vor — bis jemand sie selbst tippt', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.type(screen.getByLabelText(/Name des Betriebs/), 'Müller & Söhne');
    expect(screen.getByLabelText('Kennung')).toHaveValue('mueller-soehne');
    await nutzer.clear(screen.getByLabelText('Kennung'));
    await nutzer.type(screen.getByLabelText('Kennung'), 'mueller');
    await nutzer.type(screen.getByLabelText(/Name des Betriebs/), ' GmbH');
    expect(screen.getByLabelText('Kennung')).toHaveValue('mueller');
  });

  it('listet die Betriebe mit Leitungskonten und wählt daraus den Notzugang', async () => {
    const nutzer = userEvent.setup();
    betriebe = [
      { kennung: 'perl', name: 'Perl Installationen', angelegtAm: '2026-09-01T08:00:00Z', leitungskonten: 1, leitungMitMail: 0, notzugangBis: null },
    ];
    zeige('liste');
    // D4-T17: in der Zeile nur, was abweicht; Anlegedatum und Konten stehen im Fenster.
    expect(await screen.findByText('keine Leitung mit E-Mail')).toBeInTheDocument();
    expect(screen.queryByText(/angelegt am|1 Leitungskonto/)).toBeNull();
    await nutzer.click(screen.getByRole('button', { name: 'Perl Installationen für den Notzugang wählen' }));
    expect(screen.getByLabelText('Betrieb')).toHaveValue('perl');
  });

  it('Gegenprobe: ohne Liste bleibt das Kennungsfeld für den Notzugang', async () => {
    zeige('notzugang');
    expect(await screen.findByText('Noch kein Betrieb angelegt.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Kennung des Betriebs/)).toBeInTheDocument();
  });
});

/*
  TESTBERICHT 30.09.2026, P1 — der erste Administrator mit Benutzername:
  Warnung vor dem Anlegen, Startpasswort einmal danach.
*/
describe('Die Plattformseite — erster Administrator mit Benutzername (P1)', () => {
  it('warnt, schickt den Benutzernamen und zeigt das Startpasswort einmal', async () => {
    const nutzer = userEvent.setup();
    anlegen.mockResolvedValue({ companyId: 'perl', ersterAdminUid: 'u1', passwortLink: '', startpasswort: 'Kx7mPq2wRt9aBc', benutzername: 'petra.perl' });
    zeige();
    await nutzer.type(screen.getByLabelText(/Name des Betriebs/), 'Perl Installationen');
    await nutzer.type(screen.getByLabelText(/Erster Administrator/), 'Petra Perl');
    await nutzer.selectOptions(screen.getByLabelText('Anmeldung mit'), 'benutzername');
    expect(screen.getByText(/nur über den Senklot-Support/)).toBeInTheDocument();
    await nutzer.type(screen.getByLabelText(/^Benutzername/), 'petra.perl');
    await nutzer.click(screen.getByRole('button', { name: 'Betrieb anlegen' }));

    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][0]).toMatchObject({ anmeldung: 'benutzername', adminBenutzername: 'petra.perl' });
    expect(await screen.findByText('Kx7mPq2wRt9aBc')).toBeInTheDocument();
    expect(screen.getByText(/Das Startpasswort steht nur jetzt hier/)).toBeInTheDocument();
  });

  it('Gegenprobe: mit einem unbrauchbaren Benutzernamen wird nichts angelegt', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.type(screen.getByLabelText(/Name des Betriebs/), 'Perl Installationen');
    await nutzer.type(screen.getByLabelText(/Erster Administrator/), 'Petra Perl');
    await nutzer.selectOptions(screen.getByLabelText('Anmeldung mit'), 'benutzername');
    await nutzer.type(screen.getByLabelText(/^Benutzername/), 'Petra Perl');
    await nutzer.click(screen.getByRole('button', { name: 'Betrieb anlegen' }));
    expect(screen.getByLabelText(/^Benutzername/)).toHaveFocus();
    expect(screen.getByLabelText(/^Benutzername/)).toHaveAttribute('aria-invalid', 'true');
    expect(anlegen).not.toHaveBeenCalled();
  });
});

describe('Betriebe verwalten im Seitenfenster (Linie „Lot“)', () => {
  it('öffnet „Verwalten“ über die ganze Zeile und schliesst mit Esc', async () => {
    const nutzer = userEvent.setup();
    betriebe = [
      { kennung: 'perl', name: 'Perl Installationen', angelegtAm: '2026-09-01T08:00:00Z', leitungskonten: 1, leitungMitMail: 1, notzugangBis: null },
    ];
    zeige('liste');
    // Vorher klappte die Maske zwischen den Zeilen auf; jetzt ein Fenster.
    await nutzer.click(await screen.findByRole('button', { name: /^Perl Installationen \(perl\)$/ }));
    const fenster = await screen.findByRole('dialog', { name: 'Perl Installationen verwalten' });
    expect(within(fenster).getByLabelText(/Grund \(steht im Protokoll\)/)).toBeInTheDocument();
    expect(within(fenster).getByText(/1 Leitungskonto, 1 mit E-Mail/)).toBeInTheDocument();
    expect(within(fenster).getByText(/angelegt am 01\.09\.2026/)).toBeInTheDocument();
    await nutzer.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // Der eigene Knopf „Verwalten“ bleibt als Weg dorthin.
    await nutzer.click(screen.getByRole('button', { name: 'Perl Installationen verwalten' }));
    expect(await screen.findByRole('dialog', { name: 'Perl Installationen verwalten' })).toBeInTheDocument();
  });
});
