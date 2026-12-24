import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToastProvider } from '@/components/Toast';
import type { AppUser, TimeEntry } from '@/types';

/**
 * Die Karte „Arbeitszeitgrenzen“ in der Mitarbeiterübersicht und das
 * Geburtsdatum in der Benutzerakte (Stand-Datei 11.1, Punkt 4).
 */

let buchungen: Array<Partial<TimeEntry> & { id: string }> = [];
let geburtsdaten = new Map<string, string>();
let begruendungen: Array<{ id: string; userId: string; art: string; bezug: string; text: string; vonName: string | null; am: string }> = [];
const setBegruendung = vi.fn(async (_c: string, b: { userId: string; art: string; bezug: string; text: string }) => {
  begruendungen = [{ id: 'b1', ...b, vonName: 'Berta Büro', am: '2026-10-08T10:00:00Z' }];
});
const setGeburtsdatum = vi.fn(async () => undefined);
let gespeichertesDatum: string | null = null;

const listEntriesInRange = vi.fn(async () => buchungen);
/** Der Vorlauf für den Durchschnitt der 17 Wochen — ausser im eigenen Test leer. */
let vorlauf: Array<Partial<TimeEntry> & { id: string }> = [];
const arbeitszeitVorlauf = vi.fn<(c: string, von: string, bis: string) => Promise<typeof vorlauf>>(async () => vorlauf);
vi.mock('@/lib/db/timeEntries', () => ({
  listEntriesInRange: () => listEntriesInRange(),
  arbeitszeitVorlauf: (c: string, von: string, bis: string) => arbeitszeitVorlauf(c, von, bis),
}));
vi.mock('@/lib/db/arbeitszeitGrenzen', () => ({
  listGeburtsdaten: vi.fn(async () => geburtsdaten),
  listBegruendungen: vi.fn(async () => begruendungen),
  setBegruendung: (c: string, b: { userId: string; art: string; bezug: string; text: string }) => setBegruendung(c, b),
  removeBegruendung: vi.fn(async () => undefined),
  getGeburtsdatum: vi.fn(async () => gespeichertesDatum),
  setGeburtsdatum: (...a: unknown[]) => setGeburtsdatum(...(a as [])),
}));

const { default: ArbeitszeitGrenzenKarte } = await import('@/features/accounting/ArbeitszeitGrenzenKarte');
const { default: GeburtsdatumZeile } = await import('@/features/users/GeburtsdatumZeile');

const ANNA = { uid: 'u1', name: 'Anna Monteurin', role: 'Mitarbeiter', weeklyTargetHours: 40 } as AppUser;

const zeige = () => render(
  <ToastProvider>
    <ArbeitszeitGrenzenKarte companyId="perl" personen={[ANNA]} jahr={2026} monat={9} />
  </ToastProvider>,
);

/*
  HEUTE IST DER 31.10.2026. Seit Runde 3 (M1) meldet die Karte keine Tage in
  der Zukunft; die Fälle hier liegen im Oktober und müssen deshalb hinter
  „heute“ liegen — sonst hinge das Ergebnis am Tag, an dem der Test läuft.
*/
afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 9, 31, 12, 0, 0));
  listEntriesInRange.mockClear();
  arbeitszeitVorlauf.mockClear();
  vorlauf = [];
  buchungen = [];
  geburtsdaten = new Map();
  begruendungen = [];
  setBegruendung.mockClear();
  setGeburtsdatum.mockClear();
  gespeichertesDatum = null;
});

describe('Arbeitszeitgrenzen in der Mitarbeiterübersicht', () => {
  it('ohne Fall ein Satz statt einer Liste', async () => {
    buchungen = [{ id: 'z1', userId: 'u1', date: '2026-10-06', status: 'Anwesend', startTime: '07:00', endTime: '15:30', breakDuration: 30 }];
    zeige();
    expect(await screen.findByText('Im Oktober 2026 wurde keine Grenze überschritten.')).toBeInTheDocument();
  });

  it('nennt den Fall und nimmt eine Begründung auf', async () => {
    const nutzer = userEvent.setup();
    buchungen = [
      { id: 'z1', userId: 'u1', date: '2026-10-06', status: 'Anwesend', startTime: '14:00', endTime: '23:00', breakDuration: 30 },
      { id: 'z2', userId: 'u1', date: '2026-10-07', status: 'Anwesend', startTime: '07:00', endTime: '15:00', breakDuration: 30 },
    ];
    zeige();
    expect(await screen.findByText(/Ruhezeit vor dem 07\.10\.: 8:00 Std\. — mindestens 11 Std\./)).toBeInTheDocument();
    expect(screen.getByText(/Arbeitszeitgrenzen · 1 ohne Begründung/)).toBeInTheDocument();

    await nutzer.click(screen.getByRole('button', { name: 'Begründen' }));
    await nutzer.type(screen.getByLabelText('Begründung'), 'Notdienst, Rohrbruch');
    await nutzer.click(screen.getByRole('button', { name: 'Begründung speichern' }));

    await waitFor(() => expect(setBegruendung).toHaveBeenCalledWith('perl', {
      userId: 'u1', art: 'ruhezeit', bezug: '2026-10-07', text: 'Notdienst, Rohrbruch',
    }));
    expect(await screen.findByText('Notdienst, Rohrbruch')).toBeInTheDocument();
    expect(screen.getByText(/Arbeitszeitgrenzen · alle begründet/)).toBeInTheDocument();
  });

  it('mit Geburtsdatum unter 18 gelten die Grenzen des KJBG', async () => {
    buchungen = [{ id: 'z1', userId: 'u1', date: '2026-10-06', status: 'Anwesend', startTime: '07:00', endTime: '16:30', breakDuration: 30 }];
    geburtsdaten = new Map([['u1', '2010-01-01']]);
    zeige();
    expect(await screen.findByText(/9:00 Std\. am 06\.10\. — höchstens 8 Std\./)).toBeInTheDocument();
    expect(screen.getByText(/Anna Monteurin · unter 18/)).toBeInTheDocument();
  });

  /*
    In Häppchen zu zehn Personen geprüft (Ladezeit, 19.10.2026): auch die
    Personen hinter dem ersten Häppchen kommen dran, in ihrer Reihenfolge.
  */
  it('prüft alle Personen, auch hinter den ersten zehn', async () => {
    const personen = Array.from({ length: 12 }, (_, i) => ({ ...ANNA, uid: `p${i + 1}`, name: `Person ${String(i + 1).padStart(2, '0')}` }));
    buchungen = ['p1', 'p11', 'p12'].map((uid, i) => (
      { id: `z${i}`, userId: uid, date: '2026-10-06', status: 'Anwesend', startTime: '05:00', endTime: '19:00', breakDuration: 30 }
    ));
    render(
      <ToastProvider>
        <ArbeitszeitGrenzenKarte companyId="perl" personen={personen} jahr={2026} monat={9} />
      </ToastProvider>,
    );
    expect(await screen.findByText(/Person 12/)).toBeInTheDocument();
    expect(screen.getByText(/Person 01/)).toBeInTheDocument();
    expect(screen.getByText(/Person 11/)).toBeInTheDocument();
    expect(screen.queryByText(/Person 02/)).toBeNull();
  });

  it('Gegenprobe: dieselbe Buchung ohne Geburtsdatum ist kein Fall', async () => {
    buchungen = [{ id: 'z1', userId: 'u1', date: '2026-10-06', status: 'Anwesend', startTime: '07:00', endTime: '16:30', breakDuration: 30 }];
    zeige();
    expect(await screen.findByText(/keine Grenze überschritten/)).toBeInTheDocument();
  });
  /*
    DER DURCHSCHNITT BRAUCHT DIE 16 WOCHEN VOR DEM MONAT. Die erste Woche des
    Oktobers beginnt am 28.09.; ihr Zeitraum reicht zurück bis zum 08.06.
    Sechzehn Wochen zu 52 Std. davor ergeben für sie 832 / 17 = 48:56 Std.
  */
  it('der Schnitt der 17 Wochen rechnet mit dem Vorlauf vor dem Monat', async () => {
    for (let w = 0; w < 16; w += 1) {
      for (let i = 0; i < 5; i += 1) {
        const d = new Date(Date.UTC(2026, 5, 8 + 7 * w + i)).toISOString().slice(0, 10);
        vorlauf.push({ id: `v${w}-${i}`, userId: 'u1', date: d, status: 'Anwesend', hours: 10.4 });
      }
    }
    zeige();
    expect(await screen.findByText(/Schnitt der 17 Wochen bis KW 40: 48:56 Std\. — höchstens 48 Std\./)).toBeInTheDocument();
    expect(arbeitszeitVorlauf).toHaveBeenCalledWith('perl', '2026-06-08', '2026-09-23');
  });

  it('mit dem Zeitraum des Betriebs (26 Wochen) reicht der Vorlauf weiter zurück', async () => {
    render(
      <ToastProvider>
        <ArbeitszeitGrenzenKarte companyId="perl" personen={[ANNA]} jahr={2026} monat={9} durchrechnungWochen={26} />
      </ToastProvider>,
    );
    expect(await screen.findByText(/keine Grenze überschritten/)).toBeInTheDocument();
    // 25 Wochen vor dem 28.09.: der 06.04.
    expect(arbeitszeitVorlauf).toHaveBeenCalledWith('perl', '2026-04-06', '2026-09-23');
  });

  it('Gegenprobe: ohne Vorlauf zählen dieselben Wochen nicht', async () => {
    zeige();
    expect(await screen.findByText(/keine Grenze überschritten/)).toBeInTheDocument();
  });
});

describe('Geburtsdatum in der Benutzerakte', () => {
  it('speichert erst, wenn es geändert wurde, und sagt, wenn die Person unter 18 ist', async () => {
    const nutzer = userEvent.setup();
    gespeichertesDatum = '2010-01-01';
    render(<ToastProvider><GeburtsdatumZeile companyId="perl" uid="u1" /></ToastProvider>);
    expect(await screen.findByText(/Unter 18 — es gelten die Grenzen des KJBG/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Speichern' })).not.toBeInTheDocument();

    // Das Datum steht erst im Fenster, in der Zeile nur „hinterlegt“ (D4-I11).
    expect(screen.getByText('hinterlegt')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/2010/);
    await nutzer.click(screen.getByRole('button', { name: 'Geburtsdatum bearbeiten' }));
    const feld = screen.getByLabelText('Geburtsdatum');
    await nutzer.clear(feld);
    await nutzer.type(feld, '2000-02-03');
    await nutzer.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(setGeburtsdatum).toHaveBeenCalledWith('perl', 'u1', '2000-02-03'));
  });

  /*
    F15 (Nacharbeit): nach dem Entfernen steht „Rückgängig“ — derselbe Weg
    wie das Eintragen, mit dem Tag, der eben dastand. Gegenprobe: ohne die
    Änderung hat die Meldung keinen Knopf.
  */
  it('entfernt — „Rückgängig“ trägt dasselbe Datum wieder ein', async () => {
    const nutzer = userEvent.setup();
    gespeichertesDatum = '2010-01-01';
    render(<ToastProvider><GeburtsdatumZeile companyId="perl" uid="u1" /></ToastProvider>);
    await nutzer.click(await screen.findByRole('button', { name: 'Geburtsdatum bearbeiten' }));
    const feld = screen.getByLabelText('Geburtsdatum');
    await nutzer.clear(feld);
    await nutzer.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(setGeburtsdatum).toHaveBeenCalledWith('perl', 'u1', null));
    await nutzer.click(await screen.findByRole('button', { name: 'Rückgängig' }));
    await waitFor(() => expect(setGeburtsdatum).toHaveBeenLastCalledWith('perl', 'u1', '2010-01-01'));
    expect(await screen.findByText('Geburtsdatum wieder eingetragen')).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Geburtsdatum bearbeiten' }));
    expect(screen.getByLabelText('Geburtsdatum')).toHaveValue('2010-01-01');
  });
});
