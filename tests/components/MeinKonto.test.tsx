import { describe, it, expect, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * „Mein Konto" (Analyse 03.10.2026, Paket 2): wer hierherkommt, will meistens
 * die Meldungen auf dem Telefon einschalten. Deshalb steht das Gerät oben,
 * das Passwort — zweimal im Jahr gebraucht — hinter einem Knopf, aber weiter
 * auf der einzigen Unterseite, die jede Rolle sieht.
 */
const PROFIL = {
  uid: 'm1',
  email: 'max@perl.at',
  name: 'Max Mustermann',
  role: 'Mitarbeiter',
  companyId: 'perl',
  docId: 'm1',
};

const signOut = vi.fn<(ueberall?: boolean) => Promise<void>>(async () => undefined);
let einblick: object | null = null;
// Der Stand des Versands (`PushStatus`) — `undefined`: es wurde noch nichts angestoßen.
let pushLauf: unknown;
vi.mock('@/lib/db/laeufe', () => ({ ladeLauf: async () => pushLauf }));
vi.mock('@/app/AuthContext', () => ({ useAuth: () => ({ user: PROFIL, signOut, einblick }) }));
vi.mock('@/components/Toast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/lib/db/prefs', () => ({
  getPrefs: () => Promise.resolve(null),
  savePrefs: vi.fn(),
  PREFS_DEFAULTS: {},
}));
vi.mock('@/lib/push', () => ({
  getPushState: () => Promise.resolve('aus'),
  enablePush: vi.fn(),
  disablePush: vi.fn(),
}));
vi.mock('@/lib/auth/sitzung', () => ({
  passwortSetzen: vi.fn(async () => undefined),
  // Runde 3, H1: ein Monteur bekommt die Zwei-Faktor-Karte nicht angeboten.
  zweiterFaktorStand: vi.fn(async () => ({ angeboten: false })),
}));

const { default: NotificationSettings } = await import('@/features/settings/NotificationSettings');

describe('Mein Konto', () => {
  it('zeigt zuerst das Gerät, dann die Auswahl, zuletzt das Passwort', async () => {
    render(<NotificationSettings />);
    await screen.findByText('Dieses Gerät bekommt noch keine Meldungen.');
    // Karten mit Hinweis tragen den „i"-Knopf in der Überschrift — deshalb über den Anfang.
    const ueberschriften = screen.getAllByRole('heading').map((h) => h.textContent ?? '');
    const stelle = (anfang: string) => ueberschriften.findIndex((t) => t.startsWith(anfang));
    const geraet = stelle('Dieses Gerät');
    const auswahl = stelle('Wovon möchtest du erfahren?');
    const passwort = stelle('Konto');
    expect(geraet).toBeGreaterThanOrEqual(0);
    expect(auswahl).toBeGreaterThan(geraet);
    expect(passwort).toBeGreaterThan(auswahl);
  });

  /*
    PAKET 20 (D4-I9, D4-T16, D1-T18). Gegenprobe: am Stand davor waren es drei
    Blätter mit je einem Knopf, der Versand hatte ein eigenes, und die
    Darstellung hieß „Darstellung und Bewegung“ — alle drei Fälle rot.
  */
  async function alsLeitung(pruefen: () => Promise<void> | void) {
    const vorher = PROFIL.role;
    PROFIL.role = 'Geschäftsführung';
    try {
      render(<NotificationSettings />);
      await screen.findByText('Dieses Gerät bekommt noch keine Meldungen.');
      await pruefen();
    } finally {
      PROFIL.role = vorher;
      pushLauf = undefined;
    }
  }

  it('ein Blatt „Konto“ mit einer Zeile je Aktion statt dreier Blätter mit je einem Knopf', () => alsLeitung(() => {
    // Die Zwei-Faktor-Anmeldung bleibt ein eigenes Blatt.
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.childNodes[0].textContent)).toEqual(['Dieses Gerät', 'Wovon möchtest du erfahren?', 'Darstellung', 'Zwei-Faktor-Anmeldung', 'Konto']);
    const blatt = screen.getByRole('heading', { name: 'Konto' }).closest('section')!;
    expect(within(blatt).getAllByRole('listitem')).toHaveLength(3);
    // Jede Aktion ist noch da und heißt für Vorleser, was sie tut.
    for (const name of ['Passwort ändern', 'Auf allen Geräten abmelden', 'Meine Nachrichten exportieren']) {
      expect(within(blatt).getByRole('button', { name })).toBeInTheDocument();
    }
  }));

  it('der Versand steht zugeklappt unter „Dieses Gerät“ — bei einer Störung offen', async () => {
    await alsLeitung(async () => {
      const klappe = (await screen.findByText('Prüfen, ob Meldungen ankommen')).closest('details')!;
      expect(klappe.closest('section')).toHaveTextContent(/^Dieses Gerät/);
      expect(klappe).not.toHaveAttribute('open');
    });
    cleanup();
    pushLauf = { zuletztVersuch: '2026-11-23T06:00:00Z', erfolg: false, kennzahl: 3, meldung: null };
    await alsLeitung(async () => {
      const klappe = (await screen.findByText('Prüfen, ob Meldungen ankommen')).closest('details')!;
      expect(klappe).toHaveAttribute('open');
      expect(within(klappe).getByRole('status')).toBeInTheDocument();
    });
  });

  it('bleibt gleich: der Monteur sieht den Versand nicht und in der Ortszeile keinen Bereich, den er nicht kennt', async () => {
    const { container } = render(<NotificationSettings />);
    await screen.findByText('Dieses Gerät bekommt noch keine Meldungen.');
    expect(screen.queryByText('Prüfen, ob Meldungen ankommen')).toBeNull();
    expect(container.querySelector('.seitenkopf')).not.toHaveTextContent('Einstellungen');
  });

  it('die Leitung schon: „Einstellungen“ über „Mein Konto“', () => alsLeitung(() => {
    expect(document.querySelector('.seitenkopf')).toHaveTextContent('Einstellungen');
  }));

  it('sagt beim Abholbereit, dass auch ein Storno der Bestellung kommt (M11)', async () => {
    // Keine eigene Einstellung: der Monteur soll wissen, woran er sie abschaltet.
    render(<NotificationSettings />);
    await userEvent.click(await screen.findByRole('button', { name: 'Was bedeutet Abholbereit?' }));
    expect(await screen.findByText(/Bestellung beim Großhändler storniert/)).toBeInTheDocument();
  });

  it('öffnet das Passwort-Formular erst auf Knopfdruck', async () => {
    const nutzer = userEvent.setup();
    render(<NotificationSettings />);
    await screen.findByText('Dieses Gerät bekommt noch keine Meldungen.');
    expect(screen.queryByLabelText(/Aktuelles Passwort/)).not.toBeInTheDocument();

    await nutzer.click(screen.getByRole('button', { name: 'Passwort ändern' }));
    expect(screen.getByRole('heading', { name: /^Passwort ändern/ })).toBeInTheDocument();
    expect(screen.getByLabelText(/Aktuelles Passwort/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Neues Passwort/)).toBeInTheDocument();
    // Der Öffnen-Knopf ist weg; übrig bleibt nur der des Formulars.
    expect(screen.getAllByRole('button', { name: 'Passwort ändern' })).toHaveLength(1);
  });

  /*
    Testbericht Runde 6, 8.4: „Abmelden“ im Menü meldet nur dieses Gerät ab;
    für das verlorene Telefon gibt es hier das Abmelden auf allen Geräten.
  */
  it('meldet auf Knopfdruck auf allen Geräten ab', async () => {
    const nutzer = userEvent.setup();
    signOut.mockClear();
    render(<NotificationSettings />);
    await screen.findByText('Dieses Gerät bekommt noch keine Meldungen.');
    await nutzer.click(screen.getByRole('button', { name: 'Auf allen Geräten abmelden' }));
    expect(signOut).toHaveBeenCalledWith(true);
  });

  it('nicht im Einblick des Supports — dort ist es das Plattformkonto', async () => {
    einblick = { companyId: 'perl', stufe: 'ansehen' };
    try {
      render(<NotificationSettings />);
      await screen.findByText('Dieses Gerät bekommt noch keine Meldungen.');
      expect(screen.queryByRole('button', { name: 'Auf allen Geräten abmelden' })).not.toBeInTheDocument();
    } finally {
      einblick = null;
    }
  });
});
