import { todayStr } from '@/lib/time';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { AppUser, Company, KontoUmstellung, UrlaubHinweis, UrlaubsanspruchAnpassung } from '@/types';
import { kunstadresse } from '@shared/benutzername';

/**
 * Die Benutzerakte.
 *
 * WAS SIE ABLÖST. Wer ein Zeitkonto korrigieren wollte, klickte in der Liste
 * auf „Bearbeiten", wurde nach ganz oben in das Anlege-Formular gescrollt und
 * musste dort erst noch „Zeitkonto-Einstellungen anzeigen" aufklappen — genau
 * die Felder, deretwegen er gekommen war. Passwort-Mail und Sperren lagen in
 * einem Zeilenmenü.
 *
 * VIER ZUSICHERUNGEN DIESER DATEI STAMMEN AUS `UserMgmtView.test.tsx` und
 * sind mit der Sache hierher gewandert: bestehende Werte übernehmen statt das
 * Formular leer zu starten, das Profil ändern statt einen zweiten Zugang
 * anzulegen, das eigene Konto nicht sperren können, und einen Administrator
 * nur durch einen Administrator ändern lassen.
 */

function person(p: Partial<AppUser> & { uid: string }): AppUser {
  return {
    id: p.uid, companyId: 'perl', name: 'Max Mustermann', email: 'max@perl.at',
    role: 'Mitarbeiter', active: true, weeklyTargetHours: 40,
    yearlyVacationDays: 25, workDays: [1, 2, 3, 4, 5],
    appStartDate: '2026-01-01', initialOvertime: 0,
    ...p,
  } as AppUser;
}

let gefunden: AppUser | null = person({ uid: 'u2', name: 'Erna Beispiel', email: 'erna@perl.at' });
let ladefehler = false;

const profilAendern = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const passwortMail = vi.fn(async () => undefined);

/** Das Geburtsdatum (05.10.2026) hat eine eigene Prüfung (`ArbeitszeitGrenzenKarten.test.tsx`). */
let geburtsdatum: string | null = null;
vi.mock('@/lib/db/arbeitszeitGrenzen', () => ({
  getGeburtsdatum: vi.fn(async () => geburtsdatum),
  setGeburtsdatum: vi.fn(async () => undefined),
}));
vi.mock('@/lib/db/users', () => ({
  getUserByUid: async () => {
    if (ladefehler) throw new Error('kaputt');
    return gefunden;
  },
  updateUserProfile: (...a: unknown[]) => profilAendern(...a),
  listKontoUmstellungen: async () => protokoll,
  zweiterFaktorVon: async () => hatFaktor,
  zweitenFaktorZuruecksetzen: (uid: string, grund: string) => zuruecksetzen(uid, grund),
  listPasswortAnfragen: async (_c: string, uid?: string) => bitten.filter((b) => !uid || b.userId === uid),
  passwortAnfrageVerwerfen: (id: string) => verwerfen(id),
}));
let bitten: Array<{ id: string; userId: string; angefragtAm: number }> = [];
const verwerfen = vi.fn<(id: string) => Promise<void>>(async () => undefined);
let hatFaktor = false;
const zuruecksetzen = vi.fn<(uid: string, grund: string) => Promise<void>>(async () => undefined);

vi.mock('@/lib/auth/provisionUser', () => ({
  resendPasswordReset: (...a: unknown[]) => passwortMail(...(a as [])),
  generatePassword: () => 'Messing-3319-Bogen',
}));

const vergeben = vi.fn<(a0: string, a1: string) => Promise<void>>(async () => undefined);
let protokoll: KontoUmstellung[] = [];
const umstellen = vi.fn<(uid: string, ziel: Record<string, string>) => Promise<{ anmeldung: string; startpasswort?: string }>>(
  async () => ({ anmeldung: 'neu@perl.at' }),
);
vi.mock('@/lib/auth/sitzung', () => ({
  passwortVergeben: (uid: string, pw: string) => vergeben(uid, pw),
  kontoUmstellen: (uid: string, ziel: Record<string, string>) => umstellen(uid, ziel),
}));

/** Ohne Angabe wie bisher: fester 1. Jänner. */
let firma: Partial<Company> | undefined;
let anpassungen: UrlaubsanspruchAnpassung[] = [];
/** Hinweise vor der Verjährung (Z-12). */
let urlaubHinweise: UrlaubHinweis[] = [];
const hinweisNachtragen = vi.fn<(d: Record<string, unknown>) => Promise<boolean>>(async () => true);
const hinweisEntfernen = vi.fn<(id: string, grund: string) => Promise<void>>(async () => undefined);
const anpassen = vi.fn<(d: Record<string, unknown>) => Promise<string>>(async () => 'neu');
const entfernen = vi.fn<(id: string, grund: string) => Promise<void>>(async () => undefined);
/* Die Einsätze für „Noch zu tun“ (D4-C3) — ab Werk keine. */
const einsaetze = vi.fn<(c: string, uid: string, von: string, bis: string) => Promise<unknown[]>>(async () => []);
vi.mock('@/lib/db/assignments', () => ({
  listAssignmentsForUserInRange: (c: string, uid: string, von: string, bis: string) => einsaetze(c, uid, von, bis),
}));
/* Die genehmigten Urlaube für die Umrechnung bei neuen Arbeitstagen (Z-10). */
let urlaube: Array<Record<string, unknown>> = [];
vi.mock('@/lib/db/vacations', () => ({
  listZaehlendeVacations: async () => urlaube,
  mitGebuchtenTeilen: async (l: unknown[]) => l,
}));
vi.mock('@/lib/db/urlaubsanspruch', () => ({
  listAnpassungen: async () => anpassungen,
  anspruchAnpassen: (d: Record<string, unknown>) => anpassen(d),
  anpassungEntfernen: (id: string, grund: string) => entfernen(id, grund),
  listUrlaubHinweise: async () => urlaubHinweise,
  urlaubHinweisNachtragen: (d: Record<string, unknown>) => hinweisNachtragen(d),
  urlaubHinweisEntfernen: (id: string, grund: string) => hinweisEntfernen(id, grund),
}));

/* Arbeitszeit und Anspruch ab einem Tag (Durchsicht 15.11.2026, Z3). */
const azAendern = vi.fn<(d: Record<string, unknown>) => Promise<void>>(async () => undefined);
const uaAendern = vi.fn<(uid: string, jahr: number, tage: number) => Promise<void>>(async () => undefined);
vi.mock('@/lib/db/zeitkonto', () => ({
  arbeitszeitAendern: (d: Record<string, unknown>) => azAendern(d),
  arbeitszeitAenderungEntfernen: vi.fn(async () => undefined),
  urlaubsanspruchAendern: (uid: string, jahr: number, tage: number) => uaAendern(uid, jahr, tage),
  urlaubsanspruchAenderungEntfernen: vi.fn(async () => undefined),
  austrittFolgen: (uid: string, tag: string) => folgenLaden(uid, tag),
  zeitsitzungBeendenFuer: (uid: string) => sitzungBeenden(uid),
  zeitkontoFrueher: async (uid: string) => [{ userId: uid, austritt: '2026-06-30', saldoH: 8.5 }],
  fruehererDienstBerichtigen: (d: Record<string, unknown>) => dienstBerichtigen(d),
}));
const dienstBerichtigen = vi.fn(async (d: Record<string, unknown>) => { void d; });
/* Was nach dem Austritt noch offen ist (Z2) — ab Werk nichts. */
const KEINE_FOLGEN = { buchungen: [], urlaub: [], krank: [], freistellungen: [], korrekturen: 0, einsaetze: { anzahl: 0, von: null, bis: null }, sitzung: null };
let folgen: Record<string, unknown> = KEINE_FOLGEN;
const folgenLaden = vi.fn(async (uid: string, tag: string) => { void uid; void tag; return folgen; });
const sitzungBeenden = vi.fn(async (uid: string) => { void uid; });

let angemeldet = {
  uid: 'gf1', companyId: 'perl', name: 'Chefin', role: 'Geschäftsführung' as AppUser['role'],
};
/** Gesetzt, wenn der Senklot-Support den Betrieb mitbearbeitet. */
let einblick: { stufe: string } | null = null;
vi.mock('@/app/AuthContext', () => ({ useAuth: () => ({ user: angemeldet, einblick, company: firma }) }));

const { default: BenutzerakteView } = await import('@/features/users/BenutzerakteView');

function zeige(uid = 'u2') {
  return render(
    <MemoryRouter initialEntries={[`/user-mgmt/${uid}`]}>
      <ToastProvider>
        <Routes>
          <Route path="/user-mgmt/:uid" element={<BenutzerakteView />} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>,
  );
}

/** Die Karte „Arbeitszeit und Anspruch ab einem Tag“ öffnen, Formular „Arbeitszeit ändern“. */
async function arbeitszeitAendern() {
  await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
  await userEvent.click(screen.getByRole('button', { name: 'Arbeitszeit ändern' }));
}

async function bearbeite() {
  await userEvent.click(await screen.findByRole('button', { name: 'Bearbeiten' }));
}

/** Der Wert zu einer Beschriftung in den Stammdaten. */
function angabe(wort: string) {
  const dt = screen.getAllByText(wort).find((e) => e.tagName === 'DT' && !e.closest('[hidden]'))!;
  return dt.nextElementSibling as HTMLElement;
}

it('Aktenkontext 04 · hält das Anmeldekonto neben der Arbeitszeit und zeigt Startwerte ausdrücklich als Einstellungen', async () => {
  zeige();
  const kontext = await screen.findByRole('complementary', { name: 'Kontext der Akte' });
  expect(within(kontext).getByText('erna@perl.at')).toBeVisible();
  await userEvent.click(screen.getByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
  expect(kontext).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Zeitkonto-Einstellungen' })).toBeVisible();
  expect(profilAendern).not.toHaveBeenCalled();
});

beforeEach(() => {
  gefunden = person({ uid: 'u2', name: 'Erna Beispiel', email: 'erna@perl.at' });
  geburtsdatum = null;
  ladefehler = false;
  angemeldet = { uid: 'gf1', companyId: 'perl', name: 'Chefin', role: 'Geschäftsführung' };
  profilAendern.mockClear();
  azAendern.mockClear();
  uaAendern.mockClear();
  einsaetze.mockReset().mockResolvedValue([]);
  folgen = KEINE_FOLGEN;
  folgenLaden.mockClear();
  sitzungBeenden.mockClear();
  passwortMail.mockClear();
  vergeben.mockReset().mockResolvedValue(undefined);
  urlaubHinweise = [];
  firma = undefined;
  anpassungen = [];
  anpassen.mockClear();
  entfernen.mockClear();
  hatFaktor = false;
  zuruecksetzen.mockReset().mockResolvedValue(undefined);
  bitten = [];
  verwerfen.mockReset().mockResolvedValue(undefined);
});

describe('Die Stammdaten in der Akte', () => {
  it('übernimmt die bestehenden Werte, statt leer zu starten', async () => {
    /*
      AUS DER LISTENPRÜFUNG ÜBERNOMMEN. Startete das Formular leer,
      überschriebe eine Namenskorrektur die Wochenstunden mit der Vorgabe —
      und der Saldo wäre ab dem nächsten Monat falsch, ohne dass jemand
      etwas angefasst hätte.
    */
    gefunden = person({
      uid: 'u2', name: 'Erna Beispiel', email: 'erna@perl.at',
      role: 'Buchhaltung', weeklyTargetHours: 20, yearlyVacationDays: 30,
    });
    zeige();
    await bearbeite();

    expect(await screen.findByRole('textbox', { name: /^Name/ })).toHaveValue('Erna Beispiel');
    expect(screen.getByRole('combobox', { name: /Rolle/ })).toHaveValue('Buchhaltung');
  });

  it('zeigt die Zeitkonto-Felder, ohne dass jemand sie aufklappen muss', async () => {
    // Im Anlege-Formular sind sie zu Recht eingeklappt: dort stimmen die
    // Vorgaben meistens. Hier sind sie der Grund, warum jemand kommt.
    zeige();
    await bearbeite();
    await screen.findByRole('textbox', { name: /^Name/ });
    expect(
      screen.queryByRole('button', { name: /Zeitkonto-Einstellungen anzeigen/ }),
    ).not.toBeInTheDocument();
    // Ohne eigenes Eintrittsdatum ist es ein Neueintritt: das Feld heisst wie in der Anlage (M6).
    expect(screen.getByRole('textbox', { name: /Urlaub im ersten Jahr/ })).toBeInTheDocument();
  });

  it('zeigt Eintritt und Saldo-Start getrennt und benennt den Urlaub wie die Anlage (M6)', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', eintritt: '2015-03-01', appStartDate: '2026-10-01' });
    zeige();
    await bearbeite();
    await screen.findByRole('textbox', { name: /^Name/ });
    expect(screen.getByLabelText(/Eintrittsdatum/)).toHaveValue('2015-03-01');
    expect(screen.getByLabelText(/Saldo-Startdatum/)).toHaveValue('2026-10-01');
    expect(screen.getByRole('textbox', { name: /Resturlaub beim Umstieg/ })).toBeInTheDocument();
  });

  it('speichert keinen Eintritt nach dem Saldo-Start (M6)', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', eintritt: '2026-01-01', appStartDate: '2026-01-01' });
    zeige();
    await bearbeite();
    const eintritt = await screen.findByLabelText(/Eintrittsdatum/);
    await userEvent.clear(eintritt);
    await userEvent.type(eintritt, '2026-02-01');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(profilAendern).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Eintrittsdatum liegt nach dem Saldo-Start/);
  });

  it('trägt das Austrittsdatum ein — auch während der Kündigungsfrist, das Konto bleibt aktiv (E87)', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', eintritt: '2026-01-01', appStartDate: '2026-01-01' });
    zeige();
    await bearbeite();
    const feld = await screen.findByLabelText(/^Austrittsdatum/);
    expect(feld).toHaveValue('');
    await userEvent.type(feld, '2026-12-31');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toMatchObject({ austritt: '2026-12-31', active: true });
  });

  it('Gegenprobe: ein Austritt vor dem Eintritt wird nicht gespeichert', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', eintritt: '2026-01-01', appStartDate: '2026-01-01' });
    zeige();
    await bearbeite();
    await userEvent.type(await screen.findByLabelText(/^Austrittsdatum/), '2025-12-31');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(profilAendern).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Austritt liegt vor dem Eintritt/);
  });

  /*
    E-F6 (Paket 21): das Formular füllte einen leeren Eintritt und Saldo-Start
    mit „heute“ und schrieb beides mit, auch wenn nur der Name geändert wurde.
    GEGENPROBE (gesehen): mit `todayStr()` bzw. ohne `alsAenderung` rot.
  */
  it('E-F6: nur der Name geändert — leerer Eintritt und Saldo-Start bleiben leer und gehen nicht mit', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', appStartDate: undefined });
    zeige();
    await bearbeite();
    expect(await screen.findByLabelText(/Eintrittsdatum/)).toHaveValue('');
    expect(screen.getByLabelText(/Saldo-Startdatum/)).toHaveValue('');
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), ' neu');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toMatchObject({ name: 'Erna Beispiel neu' });
    expect(profilAendern.mock.calls[0][1]).not.toHaveProperty('eintritt');
    expect(profilAendern.mock.calls[0][1]).not.toHaveProperty('appStartDate');
  });

  it('E-F6: ein aus dem Saldo-Start abgeleiteter Eintritt wird nicht zur Angabe', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', appStartDate: '2026-03-01' });
    zeige();
    await bearbeite();
    expect(await screen.findByLabelText(/Eintrittsdatum/)).toHaveValue('2026-03-01');
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), ' neu');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).not.toHaveProperty('eintritt');
  });

  it('bleibt gleich: ein geänderter Eintritt und Saldo-Start werden gespeichert', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', appStartDate: undefined });
    zeige();
    await bearbeite();
    const start = await screen.findByLabelText(/Saldo-Startdatum/);
    const eintritt = screen.getByLabelText(/Eintrittsdatum/);
    await userEvent.clear(start);
    await userEvent.type(start, '2026-03-01');
    await userEvent.clear(eintritt);
    await userEvent.type(eintritt, '2020-05-04');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toMatchObject({ eintritt: '2020-05-04', appStartDate: '2026-03-01' });
  });

  // N-Z-4. GEGENPROBE: mit dem festen Satz im `catch` rot.
  it('N-Z-4: weist die Datenbank das Speichern ab, steht ihr Grund da', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', appStartDate: '2026-10-05', eintritt: '2020-01-01' });
    const grund = 'Mit diesem Saldo-Start käme der Betriebsurlaub ab 10.08.2026 ins Zeitkonto, und dieser Monat ist abgeschlossen.';
    profilAendern.mockRejectedValueOnce(new Error(grund));
    zeige();
    await bearbeite();
    const start = await screen.findByLabelText(/Saldo-Startdatum/);
    await userEvent.clear(start);
    await userEvent.type(start, '2026-08-01');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText(grund)).toBeInTheDocument();
  });

  // Z-13. GEGENPROBE (gesehen): ohne das Feld in `alsProfil` rot.
  it('Personalnummer: wird gespeichert, und eine schon vergebene wird beim Namen genannt', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel' });
    profilAendern.mockRejectedValueOnce(new Error('duplicate key value violates unique constraint "users_personalnummer_je_betrieb"'));
    zeige();
    await bearbeite();
    await userEvent.type(await screen.findByLabelText('Personalnummer'), ' 0017 ');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Die Personalnummer 0017 hat schon jemand anderer im Betrieb.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenLastCalledWith('u2', expect.objectContaining({ personalnummer: '0017' })));
  });

  it('zeigt die Speicherleiste erst bei einer echten Änderung', async () => {
    zeige();
    await bearbeite();
    await screen.findByRole('textbox', { name: /^Name/ });
    expect(screen.queryByText('Nicht gespeicherte Änderungen')).not.toBeInTheDocument();

    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), '!');
    expect(await screen.findByText('Nicht gespeicherte Änderungen')).toBeInTheDocument();
  });

  it('ändert das Profil, statt einen zweiten Zugang anzulegen', async () => {
    // AUS DER LISTENPRÜFUNG ÜBERNOMMEN.
    zeige();
    await bearbeite();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][0]).toBe('u2');
  });

  it('macht aus einer eingetippten Null keine Vorgabe von vierzig', async () => {
    /*
      `Number(x) || 40` sieht harmlos aus und ist es nicht. Wer null
      Wochenstunden einträgt (geringfügig, ruhendes Dienstverhältnis, die
      Chefin selbst), bekäme stillschweigend vierzig — und jeder Monat
      produzierte danach rund 170 Minusstunden, die auf dem Lohnzettel
      stehen.
    */
    zeige();
    await arbeitszeitAendern();
    const feld = await screen.findByRole('textbox', { name: /Wochenstunden/ });
    await userEvent.clear(feld);
    await userEvent.type(feld, '0');
    await userEvent.click(screen.getByRole('button', { name: 'Arbeitszeit speichern' }));

    await waitFor(() => expect(azAendern).toHaveBeenCalled());
    expect(azAendern.mock.calls[0][0]).toMatchObject({ wochenstunden: 0 });
  });

  it('macht aus einem leeren Resturlaub `null` und nicht 0', async () => {
    // „Nicht angegeben" heisst voller Jahresanspruch. Auf 0 gerundet hiesse
    // es „dieses Jahr keinen Tag mehr" und schickte jeden Antrag ins Minus.
    gefunden = person({
      uid: 'u2', name: 'Erna Beispiel', initialVacationDays: 7, eintritt: '2015-03-01',
    });
    zeige();
    await bearbeite();
    await userEvent.clear(await screen.findByRole('textbox', { name: /Resturlaub beim Umstieg/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toMatchObject({ initialVacationDays: null });
  });

  // Testbericht Runde 5, G7 — „5.96“ stand mit Punkt neben „8,5“.
  it('zeigt Dezimalzahlen mit Komma, ohne die Akte als geändert zu melden (G7)', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', initialVacationDays: 5.96, weeklyTargetHours: 38.5 });
    zeige();
    await bearbeite();
    expect(await screen.findByRole('textbox', { name: /Urlaub im ersten Jahr|Resturlaub beim Umstieg/ })).toHaveValue('5,96');
    // Unverändert heißt unverändert: das Komma allein macht die Akte nicht „geändert“.
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    await arbeitszeitAendern();
    expect(await screen.findByRole('textbox', { name: /Wochenstunden/ })).toHaveValue('38,5');
  });

  // Testbericht 30.09.2026, G9 — das leere Feld sagt, was es bedeutet.
  it('sagt im leeren Urlaubsfeld „leer = voller Anspruch“ (G9)', async () => {
    zeige();
    await bearbeite();
    const feld = await screen.findByRole('textbox', { name: /Urlaub im ersten Jahr/ });
    expect(feld).toHaveValue('');
    expect(feld).toHaveAttribute('placeholder', 'leer = voller Anspruch');
  });

  it('speichert nicht ohne Namen', async () => {
    zeige();
    await bearbeite();
    await userEvent.clear(await screen.findByRole('textbox', { name: /^Name/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    expect(profilAendern).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Ohne Namen/);
  });

  it('lässt die E-Mail-Adresse nicht ändern — sie ist das Anmeldekonto', async () => {
    zeige();
    await bearbeite();
    expect(await screen.findByRole('textbox', { name: /E-Mail/ })).toBeDisabled();
  });
});

describe('Die Einstufung (Testbericht 4.1)', () => {
  it('legt einen Lehrling mit Lehrbeginn und Lehrzeit an und zeigt das Lehrjahr', async () => {
    zeige();
    await bearbeite();
    await userEvent.selectOptions(await screen.findByLabelText('Einstufung'), 'lehrling');
    // Die Lehrzeit ist mit dem Üblichen vorbelegt, der Lehrbeginn nicht.
    expect(screen.getByLabelText('Lehrzeit')).toHaveValue('36');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(profilAendern).not.toHaveBeenCalled();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Lehrbeginn/);

    await userEvent.type(screen.getByLabelText(/^Lehrbeginn/), '2025-09-01');
    expect(screen.getByLabelText(/^Lehrbeginn/)).toHaveAccessibleDescription(/^Heute im \d\. Lehrjahr, Lehrzeit bis 31\.08\.2028$/);
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toEqual(
      expect.objectContaining({ einstufung: 'lehrling', lehrbeginn: '2025-09-01', lehrzeitMonate: 36 }),
    );
  });

  it('ohne Lehrling fallen Lehrbeginn und Lehrzeit weg', async () => {
    gefunden = person({
      uid: 'u2', name: 'Erna Beispiel', einstufung: 'lehrling', lehrbeginn: '2023-09-01', lehrzeitMonate: 36,
    });
    zeige();
    await bearbeite();
    await userEvent.selectOptions(await screen.findByLabelText('Einstufung'), 'facharbeiter');
    expect(screen.queryByLabelText(/^Lehrbeginn/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toEqual(
      expect.objectContaining({ einstufung: 'facharbeiter', lehrbeginn: null, lehrzeitMonate: null }),
    );
  });

  // Entscheidung 03.10.2026 — Lehrlingsstunden im Projekt-Budget je Person.
  it('bietet beim Lehrling den Schalter „Stunden zählen ins Projekt-Budget“ und speichert ihn', async () => {
    gefunden = person({
      uid: 'u2', name: 'Erna Beispiel', einstufung: 'lehrling', lehrbeginn: '2023-09-01', lehrzeitMonate: 36,
    });
    zeige();
    await bearbeite();
    const schalter = await screen.findByRole('switch', { name: 'Stunden zählen ins Projekt-Budget' });
    expect(schalter).toBeChecked(); // ab Werk wie bisher
    await userEvent.click(schalter);
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toEqual(expect.objectContaining({ stundenInsBudget: false }));
  });

  it('Gegenprobe: ohne Lehre kein Schalter, und gespeichert wird wieder „zählt“', async () => {
    gefunden = person({
      uid: 'u2', name: 'Erna Beispiel', einstufung: 'lehrling', lehrbeginn: '2023-09-01', lehrzeitMonate: 36,
      stundenInsBudget: false,
    });
    zeige();
    await bearbeite();
    await userEvent.selectOptions(await screen.findByLabelText('Einstufung'), 'facharbeiter');
    expect(screen.queryByRole('switch', { name: 'Stunden zählen ins Projekt-Budget' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toEqual(expect.objectContaining({ stundenInsBudget: true }));
  });

  // Runde 3, M13: eine Umstufung gilt ab ihrem Tag — die Akte sagt es, bevor gespeichert wird.
  it('sagt bei einer Umstufung, dass frühere Stunden den bisherigen Satz behalten', async () => {
    gefunden = person({
      uid: 'u2', name: 'Erna Beispiel', einstufung: 'lehrling', lehrbeginn: '2023-09-01', lehrzeitMonate: 36,
    });
    zeige();
    await bearbeite();
    await userEvent.selectOptions(await screen.findByLabelText('Einstufung'), 'facharbeiter');
    expect(screen.getByText(/Umstufung von Lehrling auf Facharbeiter: gilt ab heute/)).toBeInTheDocument();
    expect(screen.getByText(/bleiben beim Satz Lehrling\./)).toBeInTheDocument();
    expect(screen.queryByText(/für neue und für noch nicht verrechnete Stunden/)).toBeNull();
  });

  it('Gegenprobe: die erste Einstufung ist keine Umstufung', async () => {
    zeige();
    await bearbeite();
    await userEvent.selectOptions(await screen.findByLabelText('Einstufung'), 'helfer');
    expect(screen.queryByText(/Umstufung von/)).toBeNull();
  });

  it('nennt frühere Stufen mit ihrem letzten Tag', async () => {
    gefunden = person({
      uid: 'u2', name: 'Erna Beispiel', einstufung: 'facharbeiter',
      einstufungVerlauf: [{ einstufung: 'lehrling', lehrbeginn: '2023-09-01', lehrzeit_monate: 36, bis: '2026-10-06' }],
    });
    zeige();
    await bearbeite();
    expect(await screen.findByText(/Frühere Einstufung: Lehrling bis 05\.10\.2026\./)).toBeInTheDocument();
  });

  it('zeigt „nicht festgelegt“, solange keine Einstufung gesetzt ist', async () => {
    zeige();
    await bearbeite();
    await screen.findByRole('textbox', { name: /^Name/ });
    expect(screen.getByLabelText('Einstufung')).toHaveValue('');
    expect(screen.getAllByText(/zählt wie Facharbeiter/).length).toBeGreaterThan(0);
  });
});

describe('Wen die Akte nicht ändern lässt', () => {
  it('zeigt einem Geschäftsführer einen Administrator nur zum Lesen', async () => {
    /*
      AUS DER LISTENPRÜFUNG ÜBERNOMMEN — und erweitert. Dort hiess es „nur
      durch Administrator", ohne einen Weg zur Person; ANSEHEN darf die
      Geschäftsführung sie. Ändern nicht: sonst könnte sie den letzten
      Superuser deaktivieren, und niemand käme mehr an die Rollenvergabe.
    */
    gefunden = person({ uid: 'ad1', name: 'Root Person', role: 'Administrator' });
    zeige('ad1');

    expect(await screen.findByText(/nur von einem Administrator/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /^Name/ })).not.toBeInTheDocument();
    // Gelesen werden darf sie trotzdem — sonst wäre die Zeile eine Sackgasse.
    expect(angabe('Rolle')).toHaveTextContent('Administrator');
    expect(screen.queryByRole('button', { name: /Passwort-Mail/ })).not.toBeInTheDocument();
  });

  it('lässt einen Administrator einen Administrator sehr wohl ändern', async () => {
    // Die Gegenprobe: wäre die Sperre zu streng, käme niemand mehr an die
    // Rollenvergabe — und alle Prüfungen darüber wären trotzdem grün.
    gefunden = person({ uid: 'ad1', name: 'Root Person', role: 'Administrator' });
    angemeldet = { uid: 'ad9', companyId: 'perl', name: 'Admin', role: 'Administrator' };
    zeige('ad1');
    await bearbeite();

    expect(await screen.findByRole('textbox', { name: /^Name/ })).toHaveValue('Root Person');
  });

  it('bietet die Rolle Administrator einer Geschäftsführung nicht zur Wahl an', async () => {
    // Sonst könnte sie sich selbst zum Superuser machen. Dieselbe Grenze
    // steht im Zeilenschutz — hier wird sie nur sichtbar gemacht.
    zeige();
    await bearbeite();
    const rolle = await screen.findByRole('combobox', { name: /Rolle/ });
    expect(within(rolle).queryByRole('option', { name: 'Administrator' })).not.toBeInTheDocument();
  });

  it('bietet sie einem Administrator schon an', async () => {
    // Die Gegenprobe: wäre die Rolle nie wählbar, liesse sich kein zweiter
    // Administrator mehr ernennen, und die Prüfung darüber bliebe grün.
    angemeldet = { uid: 'ad9', companyId: 'perl', name: 'Admin', role: 'Administrator' };
    zeige();
    await bearbeite();
    const rolle = await screen.findByRole('combobox', { name: /Rolle/ });
    expect(within(rolle).getByRole('option', { name: 'Administrator' })).toBeInTheDocument();
  });
});

describe('Der Zugang', () => {
  it('sendet die Passwort-Mail an die Adresse dieser Person', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Passwort-Mail senden' }));
    await waitFor(() => expect(passwortMail).toHaveBeenCalledWith('erna@perl.at'));
  });

  it('schreibt erst nach der Rückfrage, und schreibt NUR den Status und den letzten Arbeitstag', async () => {
    /*
      AUS DER LISTENPRÜFUNG ÜBERNOMMEN. Der Knopf muss „Deaktivieren"
      heissen: ohne gesetztes `confirmLabel` nimmt der Dialog seine Vorgabe
      „Löschen" — in einer Ansicht, die per Entscheidung NIE etwas löscht,
      weil sonst Zeiteinträge verwaisen.
    */
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Konto deaktivieren' }));
    expect(profilAendern).not.toHaveBeenCalled();

    const dialog = await screen.findByRole('dialog', {});
    // Seit E87 fragt der Dialog den letzten Arbeitstag — vorgeschlagen ist heute.
    expect(within(dialog).getByLabelText('Letzter Arbeitstag')).toHaveValue(todayStr());
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deaktivieren' }));

    await waitFor(() => expect(profilAendern).toHaveBeenCalledWith('u2', { active: false, austritt: todayStr() }));
  });

  it('der letzte Arbeitstag vor dem Eintritt sperrt das Deaktivieren; leer geht ohne Austritt (E87)', async () => {
    gefunden = person({ uid: 'u4', name: 'Kündigung', eintritt: '2025-03-01', appStartDate: '2025-03-01' });
    zeige('u4');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Konto deaktivieren' }));
    const dialog = await screen.findByRole('dialog', {});
    const feld = within(dialog).getByLabelText('Letzter Arbeitstag');
    await userEvent.clear(feld);
    await userEvent.type(feld, '2025-02-28');
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/vor dem Eintritt/);
    expect(within(dialog).getByRole('button', { name: 'Deaktivieren' })).toBeDisabled();
    await userEvent.clear(feld);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deaktivieren' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalledWith('u4', { active: false, austritt: null }));
  });

  it('dreht die Richtung bei einem bereits deaktivierten Konto um', async () => {
    gefunden = person({ uid: 'u3', name: 'Ausgeschieden', active: false });
    zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));

    await userEvent.click(await screen.findByRole('button', { name: 'Konto aktivieren' }));
    const dialog = await screen.findByRole('dialog', {});
    await userEvent.click(within(dialog).getByRole('button', { name: 'Aktivieren' }));

    // Mit dem Aktivieren fällt der Austritt weg — sonst endete das Zeitkonto weiter am alten Tag (E87).
    await waitFor(() => expect(profilAendern).toHaveBeenCalledWith('u3', { active: true, austritt: null }));
  });

  it('nennt ein deaktiviertes Konto „deaktiviert“, nicht „inaktiv“ (Runde 3, G5)', async () => {
    gefunden = person({ uid: 'u3', name: 'Ausgeschieden', active: false });
    zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await screen.findByRole('button', { name: 'Konto aktivieren' });
    expect(screen.getAllByText('Deaktiviert').length).toBeGreaterThan(0);
    expect(screen.queryByText(/inaktiv/i)).not.toBeInTheDocument();
  });

  it('bietet keine Deaktivierung des EIGENEN Kontos an', async () => {
    /*
      AUS DER LISTENPRÜFUNG ÜBERNOMMEN. Wer sich selbst sperrt, kommt nicht
      mehr herein, um es rückgängig zu machen — und bei nur einer
      Geschäftsführung ist der Betrieb draussen.
    */
    gefunden = person({ uid: 'gf1', name: 'Chefin', role: 'Geschäftsführung' });
    zeige('gf1');
    await bearbeite();

    /*
      GEWARTET WIRD AUF DAS FORMULAR, NICHT AUF DEN SATZ. Der Hinweis steht im
      Zugangsbereich und ist da, sobald die Person geladen ist; das Formular
      entsteht einen Rendergang später, weil der Entwurf aus einem Effekt
      kommt. Auf dem langsameren CI-Läufer fiel die Prüfung des Statusfeldes
      genau in diese Lücke — sie fand die Nur-Lese-Ansicht vor. Dieselbe
      Reihenfolge wie in den Prüfungen weiter oben.
    */
    expect(await screen.findByRole('textbox', { name: /^Name/ })).toBeInTheDocument();
    expect(screen.getByText(/eigene Konto lässt sich nicht sperren/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Konto deaktivieren/ })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /Status/ })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    await userEvent.click(screen.getByRole('tab', { name: 'Zugang und Rechte' }));
    expect(screen.getByRole('button', { name: 'Passwort-Mail senden' })).toBeInTheDocument();
  });

  it('lässt die EIGENE Rolle nicht ändern — das macht eine zweite Leitung (Prüfbefund 09.11.2026)', async () => {
    /*
      Wer sich selbst zum Monteur macht, hat danach kein Recht mehr, es
      zurückzustellen; bei nur einer Geschäftsführung ist der Betrieb
      draussen. Die Datenbank zieht dieselbe Grenze
      (`tests/supabase/eigeneRolle.test.ts`); hier wird sie sichtbar.
    */
    gefunden = person({ uid: 'gf1', name: 'Chefin', role: 'Geschäftsführung' });
    zeige('gf1');
    await bearbeite();

    expect(await screen.findByRole('textbox', { name: /^Name/ })).toBeInTheDocument();
    const rolle = screen.getByRole('combobox', { name: /Rolle/ });
    expect(rolle).toBeDisabled();
    expect(rolle).toHaveAttribute('title', 'Die eigene Rolle ändert eine zweite Leitung.');
    expect(screen.getByText(/die eigene Rolle ändert eine zweite Leitung/)).toBeInTheDocument();

    // Der Rest der eigenen Akte bleibt bearbeitbar — und gespeichert wird die Rolle, wie sie ist.
    const name = screen.getByRole('textbox', { name: /^Name/ });
    await userEvent.clear(name);
    await userEvent.type(name, 'Chefin Neu');
    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toMatchObject({ name: 'Chefin Neu', role: 'Geschäftsführung' });
  });

  describe('im Einblick des Supports (N-S-4)', () => {
    const vorher = angemeldet;
    beforeEach(() => {
      einblick = { stufe: 'mitarbeiten' };
      angemeldet = { uid: 'plattform', companyId: 'perl', name: 'Senklot Support', role: 'Administrator' };
    });
    afterEach(() => { einblick = null; angemeldet = vorher; });

    it('steht „Administrator“ nicht zur Wahl, die übrigen Rollen schon', async () => {
      gefunden = person({ uid: 'u2', role: 'Mitarbeiter' });
      zeige();
      await bearbeite();
      const rolle = await screen.findByRole('combobox', { name: /Rolle/ });
      expect(rolle).toBeEnabled();
      const wahl = within(rolle).getAllByRole('option').map((o) => o.textContent);
      expect(wahl).not.toContain('Administrator');
      expect(wahl).toContain('Geschäftsführung');
    });

    it('bleibt die Rolle eines Administrators, wie sie ist', async () => {
      gefunden = person({ uid: 'u2', role: 'Administrator' });
      zeige();
      await bearbeite();
      const rolle = await screen.findByRole('combobox', { name: /Rolle/ });
      expect(rolle).toBeDisabled();
      expect(rolle).toHaveValue('Administrator');
    });
  });

  it('bleibt gleich: ein Administrator des Betriebs vergibt die Rolle weiter', async () => {
    const vorher = angemeldet;
    angemeldet = { ...vorher, uid: 'ad1', role: 'Administrator' };
    try {
      gefunden = person({ uid: 'u2', role: 'Mitarbeiter' });
      zeige();
      await bearbeite();
      expect(within(await screen.findByRole('combobox', { name: /Rolle/ })).getByRole('option', { name: 'Administrator' })).toBeInTheDocument();
    } finally { angemeldet = vorher; }
  });

  it('Gegenprobe: die Rolle einer anderen Person bleibt wählbar', async () => {
    gefunden = person({ uid: 'gf2', name: 'Zweite Leitung', role: 'Geschäftsführung' });
    zeige('gf2');
    await bearbeite();

    const rolle = await screen.findByRole('combobox', { name: /Rolle/ });
    expect(rolle).toBeEnabled();
    expect(rolle).not.toHaveAttribute('title');
    await userEvent.selectOptions(rolle, 'Verwaltung');
    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toMatchObject({ role: 'Verwaltung' });
  });
});

describe('Wenn es die Person nicht gibt', () => {
  it('unterscheidet „gibt es nicht“ von „konnte nicht laden“', async () => {
    gefunden = null;
    zeige();
    expect(await screen.findByText(/gibt es nicht/)).toBeInTheDocument();
  });

  it('sagt beim Ladefehler, dass geladen werden konnte — und bietet es erneut an', async () => {
    ladefehler = true;
    zeige();
    expect(await screen.findByText(/konnte nicht geladen werden/)).toBeInTheDocument();
  });
});

describe('Ein Konto mit Benutzername', () => {
  beforeEach(() => {
    gefunden = person({ uid: 'u3', name: 'Hans Helfer', email: kunstadresse('hans') });
  });

  it('zeigt den Benutzernamen, nicht die Kunstadresse', async () => {
    zeige('u3');
    await bearbeite();
    expect(await screen.findByRole('textbox', { name: /Benutzername/ })).toHaveValue('hans');
    expect(screen.queryByDisplayValue(/senklot\.invalid/)).not.toBeInTheDocument();
  });

  it('bietet keine Passwort-Mail an — es gibt kein Postfach', async () => {
    zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await screen.findByRole('button', { name: 'Neues Startpasswort vergeben' });
    expect(screen.queryByRole('button', { name: /Passwort-Mail/ })).not.toBeInTheDocument();
  });

  it('vergibt nach Rückfrage ein Startpasswort und zeigt es genau einmal', async () => {
    const nutzer = userEvent.setup();
    zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await nutzer.click(await screen.findByRole('button', { name: 'Neues Startpasswort vergeben' }));
    // Erst die Rückfrage — das alte Passwort gilt danach nicht mehr.
    expect(vergeben).not.toHaveBeenCalled();
    await nutzer.click(screen.getByRole('button', { name: 'Vergeben' }));

    await waitFor(() => expect(vergeben).toHaveBeenCalledWith('u3', 'Messing-3319-Bogen'));
    const hinweis = await screen.findByRole('alert');
    expect(within(hinweis).getByText('Messing-3319-Bogen')).toBeInTheDocument();
    expect(within(hinweis).getByText('hans')).toBeInTheDocument();

    await nutzer.click(within(hinweis).getByRole('button', { name: 'Verstanden' }));
    expect(screen.queryByText('Messing-3319-Bogen')).not.toBeInTheDocument();
  });

  it('sagt, wenn der Server ablehnt — und zeigt dann kein Passwort', async () => {
    vergeben.mockRejectedValue(new Error('Das Passwort eines Administrators vergibt nur ein Administrator.'));
    const nutzer = userEvent.setup();
    zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await nutzer.click(await screen.findByRole('button', { name: 'Neues Startpasswort vergeben' }));
    await nutzer.click(screen.getByRole('button', { name: 'Vergeben' }));

    expect(await screen.findByText(/vergibt nur ein Administrator/)).toBeInTheDocument();
    expect(screen.queryByText('Messing-3319-Bogen')).not.toBeInTheDocument();
  });

  it('beim eigenen Konto: kein Knopf, sondern der Weg zu „Mein Konto“', async () => {
    angemeldet = { ...angemeldet, uid: 'u3' };
    zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    expect(await screen.findByText(/Das eigene Passwort unter „Mein Konto“ ändern/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Neues Startpasswort vergeben' })).not.toBeInTheDocument();
  });
});

/**
 * Zwei Schalter, entschieden am 24.09.2026 (Prüflauf F11, F12, F17).
 *
 * „Darf Kunden anlegen und ändern“ gibt es nur bei Verwaltung und
 * Buchhaltung, „Führt ein Zeitkonto“ nur bei der Geschäftsführung — bei allen
 * anderen legt die Rolle fest, was gilt, und ein Haken ohne Wirkung wäre eine
 * Einstellung, die lügt.
 */
describe('Kunden pflegen und Zeitkonto', () => {
  it('bietet der Verwaltung die Kundenfreigabe an — und speichert sie', async () => {
    gefunden = person({ uid: 'u2', name: 'Vera Büro', role: 'Verwaltung' });
    zeige();
    await bearbeite();
    const haken = await screen.findByRole('switch', { name: 'Darf Kunden anlegen und ändern' });
    expect(haken).not.toBeChecked();
    expect(screen.queryByRole('switch', { name: 'Führt ein Zeitkonto' })).not.toBeInTheDocument();

    await userEvent.click(haken);
    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toMatchObject({ kundenPflegen: true, fuehrtZeitkonto: false });
  });

  // A-13. GEGENPROBE: ohne den Schalter rot.
  it.each(['Verwaltung', 'Buchhaltung'] as const)('bietet „Angebote schreiben“ an (%s) — speichert es allein und zeigt es unter den Rechten', async (role) => {
    gefunden = person({ uid: 'u2', name: 'Vera Büro', role, angeboteSchreiben: false });
    zeige();
    await bearbeite();
    const haken = await screen.findByRole('switch', { name: 'Darf Angebote schreiben und versenden' });
    expect(haken).not.toBeChecked();
    await userEvent.click(haken);
    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toMatchObject({ angeboteSchreiben: true, kundenPflegen: false });
  });

  it('bietet sie dem Monteur nicht an', async () => {
    gefunden = person({ uid: 'u2', role: 'Mitarbeiter' });
    zeige();
    await bearbeite();
    await screen.findByRole('textbox', { name: /^Name/ });
    expect(screen.queryByRole('switch', { name: 'Darf Kunden anlegen und ändern' })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Darf Angebote schreiben und versenden' })).not.toBeInTheDocument();
  });

  it('lässt die Geschäftsführung ihr Zeitkonto wählen', async () => {
    gefunden = person({ uid: 'u2', name: 'Gabi Chef', role: 'Geschäftsführung' });
    zeige();
    await bearbeite();
    await userEvent.click(await screen.findByRole('switch', { name: 'Führt ein Zeitkonto' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toMatchObject({ fuehrtZeitkonto: true, kundenPflegen: false });
  });

  // Grenze 11 (Paket 21). GEGENPROBE: solange `mitZeitkontoWahl` nur die Geschäftsführung kennt, rot.
  it('lässt auch beim Administrator das Zeitkonto wählen', async () => {
    gefunden = person({ uid: 'u2', name: 'Ada Admin', role: 'Administrator' });
    // Die Akte eines Administrators bearbeitet nur ein Administrator.
    angemeldet = { uid: 'ad9', companyId: 'perl', name: 'Admin', role: 'Administrator' };
    zeige();
    await bearbeite();
    const schalter = await screen.findByRole('switch', { name: 'Führt ein Zeitkonto' });
    expect(schalter).not.toBeChecked();
    await userEvent.click(schalter);
    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toMatchObject({ role: 'Administrator', fuehrtZeitkonto: true });
  });

  it('nimmt die Freigabe beim Wechsel zum Monteur mit weg', async () => {
    gefunden = person({ uid: 'u2', role: 'Verwaltung', kundenPflegen: true });
    zeige();
    await bearbeite();
    await screen.findByRole('switch', { name: 'Darf Kunden anlegen und ändern' });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /Rolle/ }), 'Mitarbeiter');
    await userEvent.click(await screen.findByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    expect(profilAendern.mock.calls[0][1]).toMatchObject({ role: 'Mitarbeiter', kundenPflegen: false });
  });
});

/**
 * Konto umstellen zwischen E-Mail und Benutzername (02.10.2026). Was die
 * Function darf, prüft `tests/supabase/kontoUmstellen.test.ts`; hier, was die
 * Maske vorher sagt, was sie schickt und was danach dasteht.
 */
describe('Konto umstellen', () => {
  beforeEach(() => {
    protokoll = [];
    umstellen.mockClear();
    passwortMail.mockClear();
    angemeldet = { ...angemeldet, uid: 'gf1' };
  });

  it('vom Benutzernamen auf die E-Mail: schickt die Adresse, danach die Passwort-Mail an sie', async () => {
    gefunden = person({ uid: 'u3', name: 'Hans Helfer', email: kunstadresse('hans') });
    const nutzer = userEvent.setup();
    zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await nutzer.click(await screen.findByRole('button', { name: 'Auf E-Mail umstellen …' }));
    expect(screen.getByText(/das Passwort bleibt/)).toBeInTheDocument();
    await nutzer.type(screen.getByRole('textbox', { name: /E-Mail/ }), 'hans@perl.at');
    await nutzer.click(screen.getByRole('button', { name: 'Umstellen' }));

    await waitFor(() => expect(umstellen).toHaveBeenCalledWith('u3', { nach: 'mail', email: 'hans@perl.at' }));
    await waitFor(() => expect(passwortMail).toHaveBeenCalledWith('neu@perl.at'));
    expect(await screen.findByText(/Passwort-Mail an neu@perl\.at gesendet/)).toBeInTheDocument();
  });

  it('Gegenprobe: eine unvollständige Adresse geht nicht hinaus', async () => {
    gefunden = person({ uid: 'u3', name: 'Hans Helfer', email: kunstadresse('hans') });
    const nutzer = userEvent.setup();
    zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await nutzer.click(await screen.findByRole('button', { name: 'Auf E-Mail umstellen …' }));
    await nutzer.type(screen.getByRole('textbox', { name: /E-Mail/ }), 'hans@perl');
    await nutzer.click(screen.getByRole('button', { name: 'Umstellen' }));
    expect(await screen.findByText(/vollständige E-Mail-Adresse/)).toBeInTheDocument();
    expect(umstellen).not.toHaveBeenCalled();
  });

  it('von der E-Mail auf den Benutzernamen: nur mit Grund, danach das Startpasswort genau einmal', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', email: 'erna@perl.at' });
    umstellen.mockImplementationOnce(async () => {
      gefunden = person({ uid: 'u2', name: 'Erna Beispiel', email: kunstadresse('erna') });
      return { anmeldung: kunstadresse('erna'), startpasswort: 'Kupfer-2741-Muffe' };
    });
    const nutzer = userEvent.setup();
    zeige('u2');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await nutzer.click(await screen.findByRole('button', { name: 'Auf Benutzername umstellen …' }));
    expect(screen.getByText(/überall abgemeldet/)).toBeInTheDocument();
    await nutzer.type(screen.getByRole('textbox', { name: /^Benutzername/ }), 'erna');
    await nutzer.click(screen.getByRole('button', { name: 'Umstellen' }));
    expect(await screen.findByText(/Bitte einen Grund angeben/)).toBeInTheDocument();
    expect(umstellen).not.toHaveBeenCalled();

    await nutzer.type(screen.getByRole('textbox', { name: /Grund/ }), 'Kein Postfach');
    await nutzer.click(screen.getByRole('button', { name: 'Umstellen' }));
    await waitFor(() => expect(umstellen).toHaveBeenCalledWith('u2', { nach: 'benutzername', benutzername: 'erna', grund: 'Kein Postfach' }));

    const hinweis = await screen.findByRole('alert');
    expect(within(hinweis).getByText('Kupfer-2741-Muffe')).toBeInTheDocument();
    expect(within(hinweis).getByText('erna')).toBeInTheDocument();
    await nutzer.click(within(hinweis).getByRole('button', { name: 'Verstanden' }));
    expect(screen.queryByText('Kupfer-2741-Muffe')).not.toBeInTheDocument();
  });

  it('sagt, wenn der Server ablehnt, und lässt die Eingabe stehen', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', email: 'erna@perl.at' });
    umstellen.mockRejectedValueOnce(new Error('Diesen Benutzernamen kann Senklot nicht vergeben — bitte einen anderen wählen.'));
    const nutzer = userEvent.setup();
    zeige('u2');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await nutzer.click(await screen.findByRole('button', { name: 'Auf Benutzername umstellen …' }));
    await nutzer.type(screen.getByRole('textbox', { name: /^Benutzername/ }), 'erna');
    await nutzer.type(screen.getByRole('textbox', { name: /Grund/ }), 'Kein Postfach');
    await nutzer.click(screen.getByRole('button', { name: 'Umstellen' }));
    expect(await screen.findByText(/kann Senklot nicht vergeben/)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /^Benutzername/ })).toHaveValue('erna');
  });

  it('das eigene Konto: auf die E-Mail ja, auf den Benutzernamen nein', async () => {
    angemeldet = { ...angemeldet, uid: 'u3' };
    gefunden = person({ uid: 'u3', name: 'Hans Helfer', email: kunstadresse('hans') });
    const erst = zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    expect(await screen.findByRole('button', { name: 'Auf E-Mail umstellen …' })).toBeInTheDocument();
    erst.unmount();

    angemeldet = { ...angemeldet, uid: 'u2' };
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', email: 'erna@perl.at' });
    zeige('u2');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await screen.findByText(/Das eigene Konto lässt sich nicht sperren/);
    expect(screen.queryByRole('button', { name: /Auf Benutzername umstellen/ })).not.toBeInTheDocument();
  });

  /*
    SELBST PRÜFEN (Arbeitsauftrag Runde 3): das eigene Konto vom Benutzernamen
    auf die E-Mail — bis zum Aufruf. Die Richtung zum Benutzernamen bleibt
    für das eigene Konto gesperrt (Prüfung darüber; in der Datenbank
    `tests/supabase/kontoUmstellen.test.ts`).
  */
  it('das eigene Konto auf die E-Mail: sagt „dein Konto“ und schickt die eigene Kennung (Selbst prüfen)', async () => {
    angemeldet = { ...angemeldet, uid: 'u3' };
    gefunden = person({ uid: 'u3', name: 'Hans Helfer', email: kunstadresse('hans') });
    const nutzer = userEvent.setup();
    zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await nutzer.click(await screen.findByRole('button', { name: 'Auf E-Mail umstellen …' }));
    expect(screen.getByText(/Danach meldet sich dein Konto mit dieser Adresse an/)).toBeInTheDocument();
    await nutzer.type(screen.getByRole('textbox', { name: /E-Mail/ }), 'hans@perl.at');
    await nutzer.click(screen.getByRole('button', { name: 'Umstellen' }));
    await waitFor(() => expect(umstellen).toHaveBeenCalledWith('u3', { nach: 'mail', email: 'hans@perl.at' }));
    await waitFor(() => expect(passwortMail).toHaveBeenCalled());
  });

  it('zeigt das Protokoll: wann, wohin, durch wen, warum', async () => {
    gefunden = person({ uid: 'u3', name: 'Hans Helfer', email: kunstadresse('hans') });
    protokoll = [{
      id: '1', userId: 'u3', nach: 'benutzername', grund: 'Kein Postfach', durch: 'gf1', durchName: 'Chefin',
      am: Date.parse('2026-10-02T09:30:00+02:00'),
    }];
    zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    expect(await screen.findByText('Anmeldung umgestellt')).toBeInTheDocument();
    const zeile = screen.getByText(/02\.10\.2026 auf Benutzername/).closest('li')!;
    expect(zeile).toHaveTextContent('02.10.2026 auf Benutzername · durch Chefin Kein Postfach');
  });
});

describe('Urlaubsanspruch anpassen (Plan 10.3)', () => {
  it('legt eine Anpassung mit Jahr, Tagen und Grund an', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
    await nutzer.click(await screen.findByRole('button', { name: 'Anspruch anpassen' }));
    const jahr = screen.getByRole('textbox', { name: /^Urlaubsjahr/ });
    await nutzer.clear(jahr);
    await nutzer.type(jahr, '2026');
    await nutzer.type(screen.getByRole('textbox', { name: /^Tage/ }), '-6,25');
    await nutzer.type(screen.getByRole('textbox', { name: /^Grund/ }), 'Unbezahlter Urlaub 01.03.–31.05.');
    await nutzer.click(screen.getByRole('button', { name: 'Anpassung speichern' }));
    await waitFor(() => expect(anpassen).toHaveBeenCalledTimes(1));
    expect(anpassen.mock.calls[0][0]).toEqual({
      userId: 'u2', urlaubsjahr: 2026, tage: -6.25, grund: 'Unbezahlter Urlaub 01.03.–31.05.',
    });
  });

  it('speichert ohne Grund nicht', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
    await nutzer.click(await screen.findByRole('button', { name: 'Anspruch anpassen' }));
    await nutzer.type(screen.getByRole('textbox', { name: /^Tage/ }), '-2');
    await nutzer.click(screen.getByRole('button', { name: 'Anpassung speichern' }));
    expect(await screen.findByText(/Bitte einen Grund angeben/)).toBeInTheDocument();
    expect(anpassen).not.toHaveBeenCalled();
  });

  it('zeigt bestehende Anpassungen und entfernt sie nur mit Grund', async () => {
    anpassungen = [{
      id: 'a1', companyId: 'perl', userId: 'u2', urlaubsjahr: 2026, tage: -6.25,
      grund: 'Elternkarenz', angelegtVonName: 'Chefin',
    }];
    const nutzer = userEvent.setup();
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
    expect(await screen.findByText('Urlaubsjahr 2026: −6,25 Tage')).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: / entfernen$/ }));
    const dialog = screen.getByRole('dialog', {});
    await nutzer.click(within(dialog).getByRole('button', { name: 'Entfernen' }));
    expect(await within(dialog).findByText(/Bitte einen Grund angeben/)).toBeInTheDocument();
    expect(entfernen).not.toHaveBeenCalled();
    await nutzer.type(within(dialog).getByRole('textbox', { name: /Grund/ }), 'Irrtümlich eingetragen');
    await nutzer.click(within(dialog).getByRole('button', { name: 'Entfernen' }));
    await waitFor(() => expect(entfernen).toHaveBeenCalledWith('a1', 'Irrtümlich eingetragen'));
  });

  it('fehlt bei einer Person ohne Zeitkonto', async () => {
    gefunden = person({ uid: 'u2', name: 'Ada Admin', email: 'ada@perl.at', role: 'Administrator' });
    angemeldet = { uid: 'ad1', companyId: 'perl', name: 'Chef-Admin', role: 'Administrator' };
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
    await screen.findByRole('heading', { level: 1, name: 'Ada Admin' });
    expect(screen.queryByRole('button', { name: 'Anspruch anpassen' })).not.toBeInTheDocument();
  });
});

describe('Jugendschutz in der Akte (Runde 3, M2)', () => {
  /*
    „Ein Tagessoll von 8,5 Std. für eine unter 18-Jährige wird in der Akte
    ohne Hinweis gespeichert.“ Jetzt fragt die Akte nach — und speichert auf
    Wunsch trotzdem.
  */
  /* Das Wochensoll ändert sich seit Z3 in der Karte „ab einem Tag“ — die Rückfrage ging mit. */
  async function wochenstunden(wert: string) {
    await arbeitszeitAendern();
    const feld = await screen.findByRole('textbox', { name: /Wochenstunden/ });
    await userEvent.clear(feld);
    await userEvent.type(feld, wert);
    await userEvent.click(screen.getByRole('button', { name: 'Arbeitszeit speichern' }));
  }

  it('unter 18 und 42 Wochenstunden: Rückfrage, gespeichert erst nach „Trotzdem speichern“', async () => {
    geburtsdatum = '2010-03-15';
    zeige();
    expect(await screen.findByText(/Unter 18 — es gelten die Grenzen des KJBG/)).toBeInTheDocument();
    await wochenstunden('42');

    const dialog = await screen.findByRole('dialog', { name: /ist unter 18/ });
    expect(dialog).toHaveTextContent('Erna Beispiel ist unter 18');
    expect(dialog).toHaveTextContent('Wochensoll 42 Std. — für Jugendliche höchstens 40 Std. in der Woche');
    expect(azAendern).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Trotzdem speichern' }));
    await waitFor(() => expect(azAendern).toHaveBeenCalledTimes(1));
    expect(azAendern.mock.calls[0][0]).toMatchObject({ wochenstunden: 42 });
  });

  it('„Abbrechen“ speichert nicht', async () => {
    geburtsdatum = '2010-03-15';
    zeige();
    expect(await screen.findByText(/Unter 18/)).toBeInTheDocument();
    await wochenstunden('42');
    await userEvent.click(within(await screen.findByRole('dialog', { name: /ist unter 18/ })).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog', { name: /ist unter 18/ })).not.toBeInTheDocument();
    expect(azAendern).not.toHaveBeenCalled();
  });

  it('Gegenprobe: ab 18 keine Rückfrage', async () => {
    geburtsdatum = '1990-01-01';
    zeige();
    expect(await screen.findByText('hinterlegt')).toBeInTheDocument();
    await wochenstunden('42');
    await waitFor(() => expect(azAendern).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog', { name: /ist unter 18/ })).not.toBeInTheDocument();
  });

  it('Gegenprobe: ohne Geburtsdatum keine Rückfrage', async () => {
    zeige();
    expect(await screen.findByRole('button', { name: 'Geburtsdatum bearbeiten', hidden: true })).toBeInTheDocument();
    await wochenstunden('42');
    await waitFor(() => expect(azAendern).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog', { name: /ist unter 18/ })).not.toBeInTheDocument();
  });

  it('Gegenprobe: unter 18 mit 40 Wochenstunden keine Rückfrage', async () => {
    geburtsdatum = '2010-03-15';
    zeige();
    await bearbeite();
    expect(await screen.findByText(/Unter 18/)).toBeInTheDocument();
    await userEvent.clear(await screen.findByRole('textbox', { name: /^Name/ }));
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), 'Erna B.');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog', { name: /ist unter 18/ })).not.toBeInTheDocument();
  });
});

describe('Lehrbeginn vor dem Eintritt (Runde 3, G18)', () => {
  it('ein Hinweis, keine Sperre', async () => {
    gefunden = person({
      uid: 'u2', name: 'Erna Beispiel', einstufung: 'lehrling', lehrbeginn: '2024-09-01', lehrzeitMonate: 36,
      eintritt: '2026-01-01',
    });
    zeige();
    await bearbeite();
    expect(await screen.findByText(/Der Lehrbeginn liegt vor dem Eintritt \(01\.01\.2026\)\. Wird Lehrzeit angerechnet\?/)).toBeInTheDocument();
    await userEvent.clear(screen.getByRole('textbox', { name: /^Name/ }));
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), 'Erna B.');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalledTimes(1));
  });

  it('Gegenprobe: Lehrbeginn am Eintritt — kein Hinweis', async () => {
    gefunden = person({
      uid: 'u2', name: 'Erna Beispiel', einstufung: 'lehrling', lehrbeginn: '2026-01-01', lehrzeitMonate: 36,
      eintritt: '2026-01-01',
    });
    zeige();
    await bearbeite();
    expect(await screen.findByLabelText(/^Lehrbeginn/)).toHaveValue('2026-01-01');
    expect(screen.queryByText(/Der Lehrbeginn liegt vor dem Eintritt/)).not.toBeInTheDocument();
  });
});

describe('Zusammenfassung zuerst und Sprungleiste (Linie „Lot“)', () => {
  it('zeigt gespeicherte Profil- und Zeitkontowerte ohne ein offenes Formular', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', email: 'erna@perl.at', role: 'Buchhaltung', weeklyTargetHours: 20, yearlyVacationDays: 30, workDays: [1, 2] });
    zeige();
    await screen.findByRole('heading', { name: 'Erna Beispiel' });
    expect(within(screen.getByRole('heading', { name: 'Erna Beispiel' }).closest('.seitenkopf')!).getByText('Buchhaltung')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /^Name/ })).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
    const abschnitt = within(screen.getByRole('tabpanel'));
    expect(abschnitt.getByText('20 Std').closest('.zeile-titel')).toHaveTextContent('20 Std Mo, Di');
    expect(abschnitt.getByText('30 Tage')).toBeInTheDocument();
  });
  it('zeigt keinen Überblick, wo die Akte nur zu lesen ist — die Angaben sind dort schon die Zusammenfassung', async () => {
    gefunden = person({ uid: 'ad1', name: 'Root Person', role: 'Administrator' });
    zeige('ad1');
    await screen.findByText(/nur von einem Administrator/);
    expect(screen.queryByRole('heading', { name: 'Überblick' })).not.toBeInTheDocument();
  });

  it('ordnet die zulässigen Teile den Bereichen zu', async () => {
    zeige();
    const leiste = await screen.findByRole('tablist');
    expect(within(leiste).getAllByRole('tab').map((a) => a.textContent)).toEqual(['Profil', 'Arbeitszeit und Urlaub', 'Zugang und Rechte']);
    for (const id of ['akte-stammdaten', 'akte-zugang', 'akte-urlaub', 'akte-datenschutz']) expect(document.getElementById(id)).not.toBeNull();
  });});


describe('Aktenlinie 03 · Benutzer', () => {
  it('trennt Profil, Kontoeinstellungen und Zugang und öffnet das vollständige Formular bewusst', async () => {
    zeige();
    await screen.findByRole('heading', { name: 'Erna Beispiel' });
    expect(screen.queryByLabelText(/^Name/)).toBeNull();
    expect(screen.getAllByRole('tab').map((x) => x.textContent)).toEqual(['Profil', 'Arbeitszeit und Urlaub', 'Zugang und Rechte']);
    await userEvent.click(screen.getByRole('tab', { name: 'Zugang und Rechte' }));
    expect(screen.getByRole('button', { name: 'Passwort-Mail senden' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Bearbeiten' }));
    expect(await screen.findByRole('dialog', { name: 'Benutzer bearbeiten' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Erna Beispiel');
    // Wochenstunden ändern sich ab einem Tag, nicht im Formular der Akte (Z3).
    expect(screen.queryByLabelText(/Wochenstunden/)).toBeNull();
    expect(screen.getByText(/ändern sich ab einem Tag/)).toBeInTheDocument();
  });
  it('gibt der Geschäftsführung durch den Umbau keine Bearbeitung eines Administrators frei', async () => {
    gefunden = person({ uid: 'a1', name: 'Admin', role: 'Administrator' });
    zeige('a1');
    await screen.findByRole('heading', { name: 'Admin' });
    expect(screen.queryByRole('button', { name: 'Bearbeiten' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Zugang und Rechte' })).toBeNull();
  });
});

it('Aktenlinie 03 · schützt den eigenen Geburtsdatumsentwurf und verwendet den gespeicherten Stand für KJBG', async () => {
  const { setGeburtsdatum } = await import('@/lib/db/arbeitszeitGrenzen');
  vi.mocked(setGeburtsdatum).mockClear();
  geburtsdatum = '1990-01-01';
  zeige();
  expect(await screen.findByText('hinterlegt')).toBeInTheDocument();
  expect(screen.queryByLabelText('Geburtsdatum')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Geburtsdatum bearbeiten' }));
  const fenster = screen.getByRole('dialog', { name: 'Geburtsdatum bearbeiten' });
  const feld = within(fenster).getByLabelText('Geburtsdatum');
  await userEvent.clear(feld);
  await userEvent.type(feld, '2010-03-15');
  await userEvent.keyboard('{Escape}');
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Ungespeicherte Änderungen verwerfen?' })).getByRole('button', { name: 'Abbrechen' }));
  expect(feld).toHaveValue('2010-03-15');
  expect(setGeburtsdatum).not.toHaveBeenCalled();
  await userEvent.click(within(fenster).getByRole('button', { name: 'Speichern' }));
  expect(setGeburtsdatum).toHaveBeenCalledWith('perl', 'u2', '2010-03-15');
  // Der neue Stand steht als „unter 18“ da, das Datum selbst nicht (D4-I11).
  expect(await screen.findByText(/^Unter 18/)).toBeInTheDocument();
  expect(screen.queryByText(/15\.03\.2010/)).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(profilAendern).not.toHaveBeenCalled();
  await arbeitszeitAendern();
  const wochenstunden = screen.getByRole('textbox', { name: /Wochenstunden/ });
  await userEvent.clear(wochenstunden);
  await userEvent.type(wochenstunden, '42');
  await userEvent.click(screen.getByRole('button', { name: 'Arbeitszeit speichern' }));
  expect(screen.getByRole('dialog', { name: /ist unter 18/ })).toBeInTheDocument();
  expect(azAendern).not.toHaveBeenCalled();
});

describe('Arbeitszeit und Anspruch ab einem Tag (Durchsicht 15.11.2026, Z3)', () => {
  it('belegt das Formular mit den bestehenden Werten vor und speichert sie mit „gilt ab“', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', weeklyTargetHours: 20, workDays: [1, 2, 3], yearlyVacationDays: 30 });
    zeige();
    await arbeitszeitAendern();
    expect(await screen.findByRole('textbox', { name: /Wochenstunden/ })).toHaveValue('20');
    const ab = screen.getByLabelText(/Gilt ab/);
    await userEvent.clear(ab);
    await userEvent.type(ab, '2026-12-01');
    const feld = screen.getByRole('textbox', { name: /Wochenstunden/ });
    await userEvent.clear(feld);
    await userEvent.type(feld, '15');
    await userEvent.click(screen.getByRole('button', { name: 'Arbeitszeit speichern' }));
    await waitFor(() => expect(azAendern).toHaveBeenCalledTimes(1));
    expect(azAendern.mock.calls[0][0]).toMatchObject({ userId: 'u2', ab: '2026-12-01', wochenstunden: 15, arbeitstage: [1, 2, 3] });
  });

  /*
    Z-10 (Durchsicht 23.11.2026): der Vorschlag beim Wechsel der Arbeitstage.
    GEGENPROBE: ohne `onUmrechnen(ab)` in der Karte öffnet sich nichts.
  */
  describe('Umrechnung des Urlaubs bei anderer Zahl der Arbeitstage', () => {
    const MO_FR = [1, 2, 3, 4, 5];
    const zeileAb = (ab: string, arbeitstage: number[]) => ({ ab, wochenstunden: arbeitstage.length * 8, arbeitstage, tagessoll: null });
    const teilzeit = (over: Partial<AppUser> = {}) => person({
      uid: 'u2', name: 'Erna Beispiel', appStartDate: '2026-01-01', yearlyVacationDays: 25, workDays: MO_FR,
      arbeitszeitVerlauf: [zeileAb('2026-01-01', MO_FR), zeileAb('2026-07-01', [1, 2, 3])], ...over,
    } as Partial<AppUser> & { uid: string });
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.setSystemTime(new Date(2026, 5, 15, 10));
      urlaube = [{ id: 'v1', userId: 'u2', status: 'Genehmigt', art: 'Urlaub', von: '2026-02-02', bis: '2026-02-13', tage: 10 }];
      anpassen.mockClear(); uaAendern.mockClear();
    });
    afterEach(() => { vi.useRealTimers(); urlaube = []; anpassungen = []; });

    it('öffnet sich nach dem Speichern, rechnet vor und trägt erst mit „Übernehmen“ ein', async () => {
      gefunden = person({ uid: 'u2', name: 'Erna Beispiel', appStartDate: '2026-01-01', workDays: MO_FR, weeklyTargetHours: 40 });
      azAendern.mockImplementationOnce(async () => { gefunden = teilzeit(); });
      zeige();
      await arbeitszeitAendern();
      const ab = screen.getByLabelText(/Gilt ab/);
      await userEvent.clear(ab);
      await userEvent.type(ab, '2026-07-01');
      await userEvent.click(screen.getByRole('checkbox', { name: 'Do' }));
      await userEvent.click(screen.getByRole('checkbox', { name: 'Fr' }));
      await userEvent.click(screen.getByRole('button', { name: 'Arbeitszeit speichern' }));
      const dialog = await screen.findByRole('dialog', { name: 'Urlaub auf 3 Arbeitstage umrechnen?' });
      // 25 − 10 = 15 offen; das halbe Jahr danach mit 15 statt 25 Tagen: 5 weniger.
      expect(await within(dialog).findByTestId('uu-danach')).toHaveTextContent('Offen am 01.07.2026: 15 Tage, danach 10 Tage.');
      expect(anpassen).not.toHaveBeenCalled();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Übernehmen' }));
      await waitFor(() => expect(uaAendern).toHaveBeenCalledWith('u2', 2027, 15));
      expect(anpassen.mock.calls).toEqual([[{ userId: 'u2', urlaubsjahr: 2026, tage: -5, grund: 'Umrechnung ab 01.07.2026: 3 statt 5 Arbeitstage' }]]);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('bleibt gleich: „Abbrechen“ ändert nichts; an der Zeile lässt er sich wieder öffnen', async () => {
      gefunden = teilzeit();
      zeige();
      await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Urlaub umrechnen' }));
      const dialog = await screen.findByRole('dialog', { name: /umrechnen/ });
      await within(dialog).findByTestId('uu-danach');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(anpassen).not.toHaveBeenCalled();
      expect(uaAendern).not.toHaveBeenCalled();
    });

    it('rechnet nicht zweimal um — auch nicht nach einem Abbruch auf halbem Weg', async () => {
      gefunden = teilzeit({ urlaubsanspruchVerlauf: [{ jahr: 2026, tage: 25 }, { jahr: 2027, tage: 15 }] } as Partial<AppUser>);
      zeige();
      await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
      await userEvent.click(screen.getByRole('button', { name: 'Urlaub umrechnen' }));
      let dialog = await screen.findByRole('dialog', { name: /umrechnen/ });
      expect(await within(dialog).findByLabelText(/^Urlaubsjahr 2026/)).toHaveValue('-5');
      expect(within(dialog).queryByLabelText(/pro Jahr/)).toBeNull();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
      anpassungen = [{ id: 'a', companyId: 'c', userId: 'u2', urlaubsjahr: 2026, tage: -5, grund: 'Umrechnung ab 01.07.2026: 3 statt 5 Arbeitstage' }] as never;
      await userEvent.click(screen.getByRole('button', { name: 'Urlaub umrechnen' }));
      dialog = await screen.findByRole('dialog', { name: /umrechnen/ });
      expect(await within(dialog).findByText('Der Urlaub ist schon umgerechnet.')).toBeInTheDocument();
      expect(within(dialog).queryByRole('button', { name: 'Übernehmen' })).toBeNull();
    });

    it('im Einblick des Supports nicht: er liest weder Urlaube noch Hinweise, der offene Urlaub wäre falsch', async () => {
      gefunden = teilzeit();
      einblick = { stufe: 'mitarbeiten' };
      try {
        zeige();
        await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
        expect(await screen.findByRole('button', { name: 'Arbeitszeit ändern' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Urlaub umrechnen' })).toBeNull();
      } finally { einblick = null; }
    });

    it('bleibt gleich: andere Stunden an gleich vielen Tagen — kein Vorschlag', async () => {
      gefunden = teilzeit({ arbeitszeitVerlauf: [zeileAb('2026-01-01', MO_FR), { ...zeileAb('2026-07-01', MO_FR), wochenstunden: 30 }] } as Partial<AppUser>);
      zeige();
      await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
      expect(screen.queryByRole('button', { name: 'Urlaub umrechnen' })).toBeNull();
    });
  });

  it('der Urlaubsanspruch gilt ab einem Urlaubsjahr — vorbelegt mit dem bisherigen', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', yearlyVacationDays: 25 });
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
    await userEvent.click(screen.getByRole('button', { name: 'Urlaubsanspruch ändern' }));
    const tage = screen.getByRole('textbox', { name: /Urlaubstage pro Jahr/ });
    expect(tage).toHaveValue('25');
    await userEvent.clear(tage);
    await userEvent.type(tage, '30');
    await userEvent.click(screen.getByRole('button', { name: 'Anspruch speichern' }));
    await waitFor(() => expect(uaAendern).toHaveBeenCalledTimes(1));
    // Vorgabe: das nächste Urlaubsjahr — das laufende bleibt, wie es ist.
    expect(uaAendern.mock.calls[0]).toEqual(['u2', new Date().getFullYear() + 1, 30]);
  });

  it('das Speichern der Akte schickt keine Arbeitszeit mit — sie würde sonst rückwirkend gelten', async () => {
    zeige();
    await bearbeite();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalled());
    const gesendet = profilAendern.mock.calls[0][1] as Record<string, unknown>;
    for (const feld of ['weeklyTargetHours', 'workDays', 'tagessoll', 'yearlyVacationDays']) expect(gesendet).not.toHaveProperty(feld);
  });

  it('zeigt den Verlauf: was wann gilt, und was noch kommt', async () => {
    gefunden = person({
      uid: 'u2', name: 'Erna Beispiel', weeklyTargetHours: 40, workDays: [1, 2, 3, 4, 5],
      arbeitszeitVerlauf: [
        { ab: '2025-01-01', wochenstunden: 40, arbeitstage: [1, 2, 3, 4, 5], tagessoll: null },
        { ab: '2099-12-01', wochenstunden: 30, arbeitstage: [1, 2, 3, 4], tagessoll: null },
      ],
    });
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
    const zeile = (woche: string) => screen.getByText(woche).closest('li')!;
    expect(zeile('30 Std')).toHaveTextContent('30 Std Mo, Di, Mi, Do');
    expect(zeile('30 Std')).toHaveTextContent('ab 01.12.2099 · kommt noch');
    expect(zeile('40 Std')).toHaveTextContent('von Anfang an bis 30.11.2099 · gilt jetzt');
  });
});

/*
  K7 (Durchsicht 15.11.2026): eine zweite Leitung setzt den zweiten Faktor
  eines Kollegen zurück — mit Grund. GEGENPROBE (Erwartung): ohne
  `ZweiterFaktorZuruecksetzen` in der Akte gibt es den Knopf nicht — die
  ersten beiden Fälle sind rot; „ohne Faktor“, „eigenes Konto“ und
  „Verwaltung“ sind in beiden Fassungen grün.
*/
describe('Den zweiten Faktor zurücksetzen', () => {
  it('mit Grund — erst dann geht es an die Datenbank', async () => {
    hatFaktor = true;
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Zweiten Faktor zurücksetzen …' }));
    await userEvent.click(screen.getByRole('button', { name: 'Zurücksetzen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Bitte einen Grund angeben');
    expect(zuruecksetzen).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText(/Grund/), 'Telefon verloren');
    await userEvent.click(screen.getByRole('button', { name: 'Zurücksetzen' }));
    await waitFor(() => expect(zuruecksetzen).toHaveBeenCalledWith('u2', 'Telefon verloren'));
  });

  it('zeigt die Absage der Datenbank, wie sie kommt', async () => {
    hatFaktor = true;
    zuruecksetzen.mockRejectedValue(new Error('Den zweiten Faktor eines Administrators setzt nur ein Administrator zurück'));
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Zweiten Faktor zurücksetzen …' }));
    await userEvent.type(screen.getByLabelText(/Grund/), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'Zurücksetzen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('nur ein Administrator');
  });

  it('ohne Faktor kein Knopf', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await screen.findByRole('button', { name: 'Passwort-Mail senden' });
    expect(screen.queryByRole('button', { name: 'Zweiten Faktor zurücksetzen …' })).not.toBeInTheDocument();
  });

  it('nicht beim eigenen Konto', async () => {
    hatFaktor = true;
    gefunden = person({ uid: 'gf1', name: 'Chefin', email: 'chefin@perl.at', role: 'Geschäftsführung' });
    zeige('gf1');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await screen.findByText(/Das eigene Konto lässt sich nicht sperren/);
    expect(screen.queryByRole('button', { name: 'Zweiten Faktor zurücksetzen …' })).not.toBeInTheDocument();
  });

  it('nicht für die Verwaltung — nur die Spitze setzt zurück', async () => {
    hatFaktor = true;
    angemeldet = { uid: 'v1', companyId: 'perl', name: 'Vera', role: 'Verwaltung' };
    zeige();
    await screen.findAllByText('Erna Beispiel');
    expect(screen.queryByRole('button', { name: 'Zweiten Faktor zurücksetzen …' })).not.toBeInTheDocument();
  });
});

/*
  V14 (Durchsicht 15.11.2026): die Bitte um ein neues Passwort aus der
  Anmeldemaske steht in der Akte. GEGENPROBE (Erwartung): ohne
  `PasswortBitte` sind die ersten beiden Fälle rot; „keine Bitte“ grün.
*/
describe('Die Bitte um ein neues Passwort', () => {
  it('steht im Zugang — mit dem Weg, sie zu erledigen', async () => {
    bitten = [{ id: 'b1', userId: 'u2', angefragtAm: Date.now() }];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    expect(await screen.findByText('Erna Beispiel bittet um ein neues Passwort')).toBeInTheDocument();
  });

  it('lässt sich verwerfen', async () => {
    bitten = [{ id: 'b1', userId: 'u2', angefragtAm: Date.now() }];
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Bitte verwerfen' }));
    await waitFor(() => expect(verwerfen).toHaveBeenCalledWith('b1'));
    await waitFor(() => expect(screen.queryByText(/bittet um ein neues Passwort/)).toBeNull());
  });

  it('ohne Bitte steht nichts da', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await screen.findByRole('button', { name: 'Passwort-Mail senden' });
    expect(screen.queryByText(/bittet um ein neues Passwort/)).toBeNull();
  });
});

describe('Austritt in einem Zug und Wiedereintritt (Durchsicht 15.11.2026, Z2)', () => {
  const offen = {
    ...KEINE_FOLGEN,
    buchungen: [{ status: 'Urlaub', anzahl: 4, von: '2026-06-16', bis: '2026-06-19' }],
    urlaub: [{ id: 'v1', art: 'Urlaub', status: 'Beantragt', von: '2026-08-03', bis: '2026-08-07' }],
    einsaetze: { anzahl: 2, von: '2026-06-15', bis: '2026-06-16' },
    sitzung: { id: 's1', stand: 'laeuft', seit: '2026-06-12T05:00:00.000Z' },
  };

  it('beim Deaktivieren steht, was nach dem letzten Arbeitstag noch offen ist', async () => {
    folgen = offen;
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Konto deaktivieren' }));
    const dialog = await screen.findByRole('dialog', {});
    expect(await within(dialog).findByText('4 × Urlaub gebucht')).toBeInTheDocument();
    expect(within(dialog).getByText(/zählt nicht mehr im Saldo/)).toBeInTheDocument();
    expect(within(dialog).getByText('Urlaub beantragt, nicht entschieden')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Umplanen' })).toHaveAttribute('href', '/assignments?datum=2026-06-15');
    expect(within(dialog).getByText('Zeitsitzung läuft noch')).toBeInTheDocument();
    // Vor dem Speichern gehört die Sitzung noch der Person.
    expect(within(dialog).queryByRole('button', { name: 'Sitzung beenden' })).toBeNull();
    expect(folgenLaden).toHaveBeenCalledWith('u2', todayStr());
  });

  it('nach dem Austritt nennt die Akte es weiter — und das Büro beendet die Sitzung', async () => {
    folgen = offen;
    gefunden = person({ uid: 'u3', name: 'Ausgeschieden', active: false, appStartDate: '2025-01-01', austritt: '2026-06-12' });
    zeige('u3');
    await userEvent.click(await screen.findByRole('button', { name: 'Sitzung beenden' }));
    await waitFor(() => expect(sitzungBeenden).toHaveBeenCalledWith('u3'));
  });

  it('Wiedereintritt nach dem Austritt beginnt neu: Eintritt, Saldo-Start und Startwerte am Tag der Rückkehr', async () => {
    gefunden = person({ uid: 'u3', name: 'Ausgeschieden', active: false, appStartDate: '2025-01-01', austritt: '2026-06-30' });
    zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Konto aktivieren' }));
    const dialog = await screen.findByRole('dialog', {});
    expect(dialog).toHaveTextContent(/beginnt neu/);
    /*
      Z-5 (Paket 21): der Wiedereintritt ist ein zweites Dienstverhältnis, die
      Monate davor bleiben. Vorher warnte der Dialog, sie rechneten danach
      ohne Soll. GEGENPROBE (gesehen): vorher rot.
    */
    expect(dialog).not.toHaveTextContent(/rechnen danach ohne Soll/);
    expect(dialog).toHaveTextContent(/bleibt mit seinen Monaten, Stundennachweisen und Lohn-Dateien, wie es ist/);
    const tag = within(dialog).getByLabelText(/Wiedereintritt/);
    await userEvent.clear(tag);
    await userEvent.type(tag, '2026-06-30');
    expect(within(dialog).getByRole('button', { name: 'Aktivieren' })).toBeDisabled();
    await userEvent.clear(tag);
    await userEvent.type(tag, '2026-10-01');
    // Im selben Urlaubsjahr ist der Urlaub Pflicht: leer hieße der volle Anspruch ein zweites Mal.
    expect(within(dialog).getByRole('button', { name: 'Aktivieren' })).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('button', { name: /Anteilig .* 6,3 Tage übernehmen/ }));
    expect(within(dialog).getByLabelText(/Urlaub im ersten Jahr/)).toHaveValue('6,3');
    await userEvent.clear(within(dialog).getByLabelText(/Urlaub im ersten Jahr/));
    await userEvent.type(within(dialog).getByLabelText(/Urlaub im ersten Jahr/), '6,25');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Aktivieren' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalledWith('u3', {
      active: true, austritt: null, eintritt: '2026-10-01', appStartDate: '2026-10-01', initialOvertime: 0, initialVacationDays: 6.25,
    }));
  });

  it('das Austrittsblatt steht bei „Nach dem Austritt“ — nicht ohne Zeitkonto und nicht im Einblick des Supports (E-B13)', async () => {
    const wer = { uid: 'u3', name: 'Ausgeschieden', active: false, appStartDate: '2025-01-01', austritt: '2026-06-12' };
    const knopf = () => screen.queryByRole('button', { name: 'Austrittsblatt (PDF)' });
    firma = { ...firma, id: 'perl', name: 'Perl Installationen' } as typeof firma;
    gefunden = person(wer);
    const erste = zeige('u3');
    await screen.findByRole('heading', { name: 'Nach dem Austritt' });
    expect(knopf()).not.toBeNull();
    erste.unmount();

    gefunden = person({ ...wer, role: 'Geschäftsführung' });
    const zweite = zeige('u3');
    await screen.findByRole('heading', { name: 'Nach dem Austritt' });
    expect(knopf()).toBeNull();
    zweite.unmount();

    gefunden = person(wer);
    einblick = { stufe: 'bearbeiten' };
    zeige('u3');
    await screen.findByRole('heading', { name: 'Nach dem Austritt' });
    expect(knopf()).toBeNull();
    einblick = null;
  });

  it('frühere Dienstverhältnisse stehen in der Akte — mit dem Stand am Austritt, berichtigen darf nur die Spitze', async () => {
    gefunden = person({
      uid: 'u3', name: 'Zurück', appStartDate: '2026-10-01', eintritt: '2026-10-01',
      fruehereDienste: [{ eintritt: '2025-03-03', start: '2026-02-02', austritt: '2026-06-30', startSaldo: 12, startUrlaub: 7, am: null }],
    });
    zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
    const blatt = within((await screen.findByRole('heading', { name: 'Frühere Dienstverhältnisse' })).closest('section')!);
    expect(blatt.getByText('03.03.2025 – 30.06.2026')).toBeInTheDocument();
    expect(await blatt.findByText('08:30')).toBeInTheDocument();
    await userEvent.click(blatt.getByRole('button', { name: 'Dienstverhältnis bis 30.06.2026 berichtigen' }));
    const dialog = within(await screen.findByRole('dialog', {}));
    const saldo = dialog.getByLabelText(/Start-Saldo/);
    await userEvent.clear(saldo);
    await userEvent.type(saldo, '10');
    await userEvent.click(dialog.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(dienstBerichtigen).toHaveBeenCalledWith({
      userId: 'u3', austritt: '2026-06-30', neuerAustritt: '2026-06-30', startSaldo: 10, startUrlaub: 7,
    }));
  });

  it('bleibt gleich: ein Austritt, der noch vor uns liegt, wird beim Aktivieren nur entfernt', async () => {
    gefunden = person({ uid: 'u3', name: 'Kündigungsfrist', active: false, appStartDate: '2025-01-01', austritt: '2099-12-31' });
    zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Konto aktivieren' }));
    const dialog = await screen.findByRole('dialog', {});
    expect(within(dialog).queryByLabelText(/Wiedereintritt/)).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Aktivieren' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalledWith('u3', { active: true, austritt: null }));
  });
});

/*
  PAKET 19 DER DURCHSICHT VOM 23.11.2026 (D4-A7, D4-C3, D4-I11, D4-T8).
  GEGENPROBE (gesehen): am Stand davor sind alle Fälle rot, die nicht mit
  „bleibt gleich“ beginnen.
*/
describe('Akte: jede Angabe einmal (D4-T8)', () => {
  it('Wochenstunden, Arbeitstage und Urlaubstage stehen nur im Blatt „ab einem Tag“', async () => {
    // Fester Tag und zehn genommene Tage: der offene Urlaub ist eine andere Angabe und soll hier nicht zufällig gleich groß sein.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 9, 5, 10));
    urlaube = [{ id: 'v1', userId: 'u2', status: 'Genehmigt', art: 'Urlaub', von: '2026-02-02', bis: '2026-02-13', tage: 10 }];
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', weeklyTargetHours: 38.5 });
    zeige();
    await screen.findByRole('heading', { name: 'Beschäftigung' });
    await screen.findByText('Aus 2026: 15 Tage');
    // Alle Bereiche sind montiert — gezählt wird in der ganzen Akte.
    expect(document.body.textContent!.match(/38,5/g)).toHaveLength(1);
    expect(document.body.textContent!.match(/Mo, Di, Mi, Do, Fr/g)).toHaveLength(1);
    expect(document.body.textContent!.match(/25 Tage(?!n)/g)).toHaveLength(1);
    expect(screen.getByText('38,5 Std').closest('section')).toHaveTextContent('Arbeitszeit und Anspruch ab einem Tag');
    vi.useRealTimers();
    urlaube = [];
  });

  it('bleibt gleich: Zeitkonto und Startwerte stehen in den Zeitkonto-Einstellungen, ein leerer Resturlaub heißt voller Anspruch', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', appStartDate: '2026-03-01', eintritt: '2015-01-01', initialOvertime: -12.5 });
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
    expect(angabe('Zeitkonto')).toHaveTextContent('wird geführt');
    expect(angabe('Saldo-Startdatum')).toHaveTextContent('01.03.2026');
    expect(angabe('Start-Saldo (Stunden)')).toHaveTextContent('-12,5');
    expect(angabe('Resturlaub beim Umstieg')).toHaveTextContent('nicht angegeben — voller Jahresanspruch');
  });

  it('bleibt gleich: der Weg zur Mitarbeiterübersicht steht in der Kontextspalte', async () => {
    zeige();
    const kontext = within(await screen.findByRole('complementary', { name: 'Kontext der Akte' }));
    expect(kontext.getByRole('link', { name: /Mitarbeiterübersicht öffnen/ })).toHaveAttribute('href', '/accounting');
  });

  it('sagt bei mehreren Arbeitszeiten, welche gilt — die letzte bis heute', async () => {
    gefunden = person({
      uid: 'u2', name: 'Erna Beispiel',
      arbeitszeitVerlauf: [
        { ab: '2020-01-01', wochenstunden: 40, arbeitstage: [1, 2, 3, 4, 5], tagessoll: null },
        { ab: '2021-01-01', wochenstunden: 25, arbeitstage: [1, 2, 3], tagessoll: { 1: 8.5, 2: 8.5, 3: 8 } },
        { ab: '2099-01-01', wochenstunden: 30, arbeitstage: [1, 2, 3, 4], tagessoll: null },
      ],
      urlaubsanspruchVerlauf: [{ jahr: 2020, tage: 25 }, { jahr: 2021, tage: 30 }, { jahr: 2099, tage: 28 }],
    } as Partial<AppUser> & { uid: string });
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
    expect(screen.getAllByText(/gilt jetzt/)).toHaveLength(2);
    expect(screen.getByText('25 Std').closest('li')).toHaveTextContent('25 Std Mo, Di, Mi Mo 8,5 Di 8,5 Mi 8ab 01.01.2021 bis 31.12.2098 · gilt jetzt');
    expect(screen.getByText('30 Tage').closest('li')).toHaveTextContent('ab dem Urlaubsjahr 2021 · gilt jetzt');
  });
});

describe('Akte: das Geburtsdatum als Zeile (D4-I11)', () => {
  it('eine Zeile im Blatt „Beschäftigung“, das Datum erst im Fenster', async () => {
    geburtsdatum = '1990-01-01';
    zeige();
    const zeile = (await screen.findByText('hinterlegt')).closest('li')!;
    expect(zeile.closest('section')).toHaveTextContent('Beschäftigung');
    expect(document.body.textContent).not.toMatch(/1990/);
    expect(screen.queryByRole('heading', { name: 'Geburtsdatum' })).toBeNull();
    await userEvent.click(within(zeile).getByRole('button', { name: 'Geburtsdatum bearbeiten' }));
    expect(screen.getByLabelText('Geburtsdatum')).toHaveValue('1990-01-01');
  });

  it('nicht geladen heißt nicht „nicht hinterlegt“ — und lässt sich erneut laden', async () => {
    const { getGeburtsdatum } = await import('@/lib/db/arbeitszeitGrenzen');
    vi.mocked(getGeburtsdatum).mockRejectedValueOnce(new Error('Failed to fetch'));
    geburtsdatum = '1990-01-01';
    zeige();
    await userEvent.click(await screen.findByRole('button', { name: 'Erneut laden' }));
    expect(await screen.findByText('hinterlegt')).toBeInTheDocument();
  });

  it('bleibt gleich: wer die Akte nicht ändern darf, sieht keine Zeile zum Geburtsdatum', async () => {
    gefunden = person({ uid: 'a1', name: 'Admin', role: 'Administrator' });
    zeige('a1');
    await screen.findByText(/nur von einem Administrator/);
    expect(screen.queryByText(/Geburtsdatum/)).toBeNull();
  });
});

describe('Akte: Zusätze stehen unter dem Feld (D4-A7)', () => {
  it('Eintritt, Saldo-Start und Austritt heißen kurz und tragen den Zusatz als Beschreibung', async () => {
    zeige();
    await bearbeite();
    for (const [name, zusatz] of [
      ['Eintrittsdatum', 'im Betrieb seit'], ['Saldo-Startdatum', 'ab hier rechnet das Zeitkonto'], ['Austrittsdatum', 'letzter Arbeitstag'],
    ]) expect(await screen.findByLabelText(name)).toHaveAccessibleDescription(zusatz);
  });

  /*
    DAS MINUS AM IPHONE: beide Felder lasen schon immer ein Minus
    (`leseZahl(…, { negativ: true })`), boten aber die Tastatur ohne eines an.
  */
  it('Wiedereintritt: Start-Saldo und Urlaub lassen ein Minus zu — an der Tastatur und beim Speichern', async () => {
    gefunden = person({ uid: 'u3', name: 'Ausgeschieden', active: false, appStartDate: '2025-01-01', austritt: '2026-06-30' });
    zeige('u3');
    await userEvent.click(await screen.findByRole('tab', { name: 'Zugang und Rechte' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Konto aktivieren' }));
    const dialog = within(await screen.findByRole('dialog', {}));
    const saldo = dialog.getByLabelText(/Start-Saldo/);
    expect(saldo).toHaveAttribute('inputmode', 'text');
    expect(dialog.getByLabelText(/Urlaub im ersten Jahr/)).toHaveAttribute('inputmode', 'text');
    await userEvent.type(dialog.getByLabelText(/Urlaub im ersten Jahr/), '-2');
    await userEvent.clear(saldo);
    await userEvent.type(saldo, '-12,5');
    await userEvent.tab();
    // Das Feld wies das Minus beim Verlassen selbst zurück, obwohl die Akte es annimmt.
    expect(dialog.queryByRole('alert')).toBeNull();
    await userEvent.click(dialog.getByRole('button', { name: 'Aktivieren' }));
    await waitFor(() => expect(profilAendern).toHaveBeenCalledWith('u3', expect.objectContaining({ initialOvertime: -12.5, initialVacationDays: -2 })));
  });

  it('Anspruch anpassen: das Feld „weniger mit Minus“ zeigt am iPhone eine Tastatur mit Minus', async () => {
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Anspruch anpassen' }));
    expect(screen.getByLabelText(/weniger mit Minus/)).toHaveAttribute('inputmode', 'text');
  });
});

describe('Neue Akte: „Noch zu tun“ (D4-C3)', () => {
  const vorTagen = (n: number) => Date.now() - n * 86_400_000;
  const blatt = () => screen.getByRole('heading', { name: 'Noch zu tun' }).closest('section')!;

  it('nennt Arbeitszeit und Einsatz, solange beides offen ist, und führt hin', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', createdAt: vorTagen(2) });
    zeige();
    await screen.findByText('Einsatz planen');
    expect(within(blatt()).getAllByRole('listitem')).toHaveLength(2);
    expect(within(blatt()).getByRole('link', { name: 'Einsatz planen' })).toHaveAttribute('href', '/assignments');
    await userEvent.click(within(blatt()).getByRole('link', { name: 'Arbeitszeit prüfen' }));
    expect(screen.getByRole('tab', { name: 'Arbeitszeit und Urlaub' })).toHaveAttribute('aria-selected', 'true');
  });

  it('verschwindet, wenn beides erledigt ist — eine gespeicherte Arbeitszeit genügt, auch dieselbe', async () => {
    einsaetze.mockResolvedValue([{ id: 'e1' }]);
    gefunden = person({
      uid: 'u2', name: 'Erna Beispiel', createdAt: vorTagen(2),
      arbeitszeitVerlauf: [{ ab: '2026-01-01', wochenstunden: 40, arbeitstage: [1, 2, 3, 4, 5], tagessoll: null }],
    });
    zeige();
    await waitFor(() => expect(einsaetze).toHaveBeenCalled());
    await screen.findByRole('heading', { name: 'Beschäftigung' });
    expect(screen.queryByRole('heading', { name: 'Noch zu tun' })).toBeNull();
  });

  it('behauptet nichts, wenn die Einsätze nicht geladen sind', async () => {
    einsaetze.mockRejectedValue(new Error('Failed to fetch'));
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', weeklyTargetHours: 38.5, createdAt: vorTagen(2) });
    zeige();
    await waitFor(() => expect(einsaetze).toHaveBeenCalled());
    await screen.findByRole('heading', { name: 'Beschäftigung' });
    expect(screen.queryByText('Einsatz planen')).toBeNull();
  });

  it('fragt bei der Buchhaltung nach keinem Einsatz', async () => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', role: 'Buchhaltung', createdAt: vorTagen(2) });
    zeige();
    await screen.findByRole('heading', { name: 'Noch zu tun' });
    expect(within(blatt()).getAllByRole('listitem')).toHaveLength(1);
    expect(einsaetze).not.toHaveBeenCalled();
  });

  it.each([
    ['wer länger da ist', { createdAt: Date.now() - 40 * 86_400_000 }],
    ['ohne bekannten Anlagetag', {}],
    ['ein deaktiviertes Konto', { createdAt: Date.now() - 86_400_000, active: false }],
  ])('bleibt gleich: %s bekommt kein Blatt und lädt nichts nach', async (_, mehr) => {
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', ...mehr });
    zeige();
    await screen.findByRole('heading', { name: 'Beschäftigung' });
    expect(screen.queryByRole('heading', { name: 'Noch zu tun' })).toBeNull();
    expect(einsaetze).not.toHaveBeenCalled();
  });
});

/*
  Z-11/Z-12 (Durchsicht 23.11.2026). GEGENPROBE: ohne die Hinweise in
  `urlaubsGrundlage` stünden die Tage aus 2024 trotz Hinweis noch offen.
*/
describe('Offener Urlaub, Hinweise und Urlaubsjahr je Person', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 9, 5, 10));
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', appStartDate: '2024-01-01', eintritt: '2020-05-18' });
    urlaube = [];
    hinweisNachtragen.mockClear(); hinweisEntfernen.mockClear(); anpassen.mockClear();
  });
  afterEach(() => { vi.useRealTimers(); });
  const oeffne = async () => {
    zeige();
    await userEvent.click(await screen.findByRole('tab', { name: 'Arbeitszeit und Urlaub' }));
    return (await screen.findByRole('heading', { name: /Offener Urlaub und Hinweise/ })).closest('section')!;
  };
  const hinweis = (teil: Partial<UrlaubHinweis> = {}): UrlaubHinweis => ({
    id: 'h1', companyId: 'perl', userId: 'u2', urlaubsjahr: 2024, anlass: 'vorlauf', tage: 25, offen: 25,
    verjaehrtAm: '2026-12-31', erteiltAm: '2026-09-24', rechtzeitig: true, gelesenAm: null, ...teil,
  });

  it('nennt je Jahrgang Tage, Verjährung und Hinweise', async () => {
    urlaubHinweise = [hinweis({ gelesenAm: Date.parse('2026-09-25T08:00:00+02:00') })];
    const karte = await oeffne();
    expect(await within(karte).findByText('Aus 2024: 25 Tage')).toBeInTheDocument();
    expect(karte).toHaveTextContent('verjährt mit Ablauf des 31.12.2026');
    expect(karte).toHaveTextContent('Hinweis am 24.09.2026 von Senklot erteilt, gelesen am 25.09.2026');
    expect(karte).toHaveTextContent('Aus 2025: 25 Tage');
    expect(karte).toHaveTextContent('noch kein Hinweis');
  });

  it('ein Hinweis, der zu spät kam: kein Ablauf, der Urlaub bleibt', async () => {
    urlaubHinweise = [hinweis({ rechtzeitig: false, erteiltAm: '2026-10-05' })];
    const karte = await oeffne();
    expect(await within(karte).findByText('Aus 2024: 25 Tage')).toBeInTheDocument();
    expect(karte).toHaveTextContent('verjährt nicht, der Hinweis kam zu spät');
    expect(karte).not.toHaveTextContent('mit Ablauf des 31.12.2026');
  });

  it('nach der Frist: ohne Hinweis bleiben die Tage, mit Hinweis sind sie weg', async () => {
    vi.setSystemTime(new Date(2027, 0, 4, 10));
    const karte = await oeffne();
    expect(await within(karte).findByText('Aus 2024: 25 Tage')).toBeInTheDocument();
    expect(karte).toHaveTextContent('nicht verjährt, weil kein rechtzeitiger Hinweis festgehalten ist');
    cleanup();
    urlaubHinweise = [hinweis()];
    const mit = await oeffne();
    expect(await within(mit).findByText('Aus 2025: 25 Tage')).toBeInTheDocument();
    expect(within(mit).queryByText(/Aus 2024/)).toBeNull();
  });

  it('trägt einen Brief nach und sagt, wenn er zu spät kam', async () => {
    hinweisNachtragen.mockResolvedValueOnce(false);
    const karte = await oeffne();
    await userEvent.click(await within(karte).findByRole('button', { name: 'Hinweis eintragen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Hinweis eintragen' });
    fireEvent.change(within(dialog).getByLabelText(/Erhalten am/), { target: { value: '2026-10-02' } });
    await userEvent.type(within(dialog).getByLabelText('Vermerk'), 'Brief');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Eintragen' }));
    await waitFor(() => expect(hinweisNachtragen).toHaveBeenCalledWith(
      { id: expect.any(String), userId: 'u2', urlaubsjahr: 2024, erteiltAm: '2026-10-02', vermerk: 'Brief' }));
    expect(await screen.findByText(/kam zu spät für die Frist/)).toBeInTheDocument();
  });

  it('entfernt nur Nachgetragenes, und nur mit Grund', async () => {
    urlaubHinweise = [hinweis(), hinweis({ id: 'h2', anlass: 'ausserhalb', erteiltAm: '2026-08-03' })];
    const karte = await oeffne();
    const knoepfe = await within(karte).findAllByRole('button', { name: /Nachgetragenen Hinweis/ });
    expect(knoepfe).toHaveLength(1);
    await userEvent.click(knoepfe[0]);
    const dialog = await screen.findByRole('dialog', { name: /entfernen\?/ });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Entfernen' }));
    expect(await within(dialog).findByText(/mindestens drei Zeichen/)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText(/Grund/), 'Falsche Person');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Entfernen' }));
    await waitFor(() => expect(hinweisEntfernen).toHaveBeenCalledWith('h2', 'Falsche Person'));
  });

  it('beim Arbeitsjahr zählt der Jahrestag; fehlt der Eintritt, steht es da', async () => {
    firma = { id: 'perl', name: 'Perl', urlaubsjahrVerlauf: [{ ab: null, art: 'arbeitsjahr' }] };
    expect(await oeffne()).toHaveTextContent('Laufendes Urlaubsjahr: 18.05.2026 bis 17.05.2027');
    cleanup();
    gefunden = person({ uid: 'u2', name: 'Erna Beispiel', appStartDate: '2024-01-01' });
    const ohne = await oeffne();
    expect(ohne).toHaveTextContent('Laufendes Urlaubsjahr: 01.01.2026 bis 31.12.2026');
    expect(ohne).toHaveTextContent('Der Eintritt fehlt');
  });

  it('schlägt nach der Umstellung auf einen festen Tag die Anpassung vor, trägt aber nichts von selbst ein', async () => {
    firma = {
      id: 'perl', name: 'Perl', urlaubJahresbeginn: '01-01', urlaubsjahrGrundlage: 'betriebsvereinbarung',
      urlaubsjahrVerlauf: [{ ab: null, art: 'arbeitsjahr' }, { ab: '2026-10-01', art: 'fest', tag: '01-01' }],
    };
    await oeffne();
    await userEvent.click(await screen.findByRole('button', { name: 'Vorschlag ansehen' }));
    // 18.05.–31.12.2026: 228 von 365 Tagen = 15,62 statt 25.
    expect(screen.getByLabelText(/Tage/)).toHaveValue('-9,38');
    expect(anpassen).not.toHaveBeenCalled();
  });
});
