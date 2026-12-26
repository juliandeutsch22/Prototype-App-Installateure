import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Project } from '@/types';
import type { BaustellenStunden } from '@/lib/db/timeEntries';

/**
 * Die Übersicht einer einzelnen Baustelle.
 *
 * SIE BEANTWORTET EINE ANDERE FRAGE als die Projektauswertung unter der
 * Mitarbeiterübersicht. Dort steht ein Monat über alle Baustellen; hier steht
 * EINE Baustelle über ihre ganze Laufzeit. Der Unterschied ist keine
 * Feinheit: genau daran ist die Projektauswertung schon einmal
 * auseinandergelaufen — sie verglich Monatsstunden mit einem Budget, das für
 * den ganzen Auftrag kalkuliert war, und meldete eine ausgereizte Baustelle
 * als halb offen.
 *
 * SEIT RUNDE 5 (M1) KOMMEN SUMMEN, KEINE BUCHUNGEN: die Projektleitung liest
 * die Buchungen anderer nicht. Was zählt (nur „Anwesend“, die ganze Laufzeit,
 * beide Schreibweisen der Nummer) entscheidet `baustellen_stunden` — geprüft
 * in `tests/supabase/baustellenStunden.test.ts`. Hier: was die Akte daraus macht.
 */

const projekt = (over: Partial<Project> = {}): Project =>
  ({
    companyId: 'perl',
    projectNumber: 'B-2026-0001',
    customerName: 'Max Musterkunde',
    status: 'Aktiv',
    estimatedHours: 40,
    ...over,
  }) as Project;

const summe = (over: Partial<BaustellenStunden>): BaustellenStunden => ({
  projectNumber: 'B-2026-0001',
  userId: 'u1',
  userName: 'Max Mustermann',
  art: 'fach',
  minuten: 480,
  zuletzt: '2026-09-03',
  ...over,
});

let bestand: BaustellenStunden[] = [];
let faellt = false;
const stundenDerBaustellen = vi.fn<(nummern: string[]) => Promise<BaustellenStunden[]>>(async () => {
  if (faellt) throw new Error('Netz weg');
  return bestand;
});
vi.mock('@/lib/db/timeEntries', () => ({
  stundenDerBaustellen: (n: string[]) => stundenDerBaustellen(n),
}));

const { default: BaustellenUebersicht } = await import(
  '@/features/projects/BaustellenUebersicht'
);

const zeige = (p: Project = projekt()) =>
  render(<BaustellenUebersicht companyId="perl" projekt={p} />);

/**
 * Die Summenzeile als Ganzes.
 *
 * Auf einer Ein-Personen-Baustelle steht dieselbe Stundenzahl zweimal auf dem
 * Schirm — einmal als Summe, einmal beim Mitarbeiter. Ein Test, der nur nach
 * „16:00 Std" sucht, findet beide und sagt nicht, welche er meint.
 */
async function summenzeile() {
  await screen.findByText(/h Budget|Arbeitszeit/);
  const p = document.querySelector('p.baustelle-summe');
  if (!p) throw new Error('Summenzeile nicht gefunden');
  return p.textContent ?? '';
}

beforeEach(() => {
  bestand = [];
  faellt = false;
  stundenDerBaustellen.mockClear();
});

it('Aktenkontext 04 · erklärt das Fachzeitbudget kompakt als Maßlinie mit dem unveränderten Prozentwert (Planlinie B2)', async () => {
  bestand = [summe({ minuten: 480 })];
  render(<BaustellenUebersicht companyId="perl" projekt={projekt()} kompakt />);
  const grafik = await screen.findByRole('img', { name: '08:00 Std gebucht von 40 h Budget (20 %), 32,0 h verbleibend' });
  expect(grafik).toHaveClass('masslinie');
  expect(grafik).not.toHaveClass('masslinie-achtung');
  expect(screen.getByText('Budget 40 h, 32,0 h verbleibend')).toBeInTheDocument();
});

it('Planlinie B2 · über dem Budget läuft die Maßlinie rot über die Marke, mit der Überschreitung als Zahl', async () => {
  bestand = [summe({ minuten: 45 * 60 })];
  render(<BaustellenUebersicht companyId="perl" projekt={projekt()} kompakt />);
  const grafik = await screen.findByRole('img', { name: '45:00 Std gebucht von 40 h Budget (113 %), 5,0 h über Budget' });
  expect(grafik.querySelector('.masslinie-marke-rot')).not.toBeNull();
  expect(screen.getByText('+5,0 h über Budget')).toBeInTheDocument();
  expect(screen.queryByText(/verbleibend/)).toBeNull();
});

/*
  E99 — DAS BUDGET STEHT IN DER AKTE NUR NOCH HIER. Vorher zeigte die Akte
  es als Angabe UND in der Maßlinie, sobald gebucht war; ohne Buchung nur als
  Angabe. Gegenprobe: vor E99 stand kompakt ohne Buchung nur der Satz „noch
  keine Stunde“ — ohne Budget, und beim Ladefehler fehlte es ganz.
*/
describe('kompakt: das Budget genau einmal (E99)', () => {
  it('ohne Buchung mit Budget: die Maßlinie bei 0 h, ohne „Stunden nach Person“', async () => {
    bestand = [];
    render(<BaustellenUebersicht companyId="perl" projekt={projekt()} kompakt />);
    expect(await screen.findByRole('img', { name: '00:00 Std gebucht von 40 h Budget (0 %), 40,0 h verbleibend' })).toHaveClass('masslinie');
    // Ohne Buchung wäre „40,0 h verbleibend“ nur das Budget noch einmal.
    expect(screen.getByText('Budget 40 h')).toBeInTheDocument();
    expect(screen.queryByText(/verbleibend/)).toBeNull();
    expect(screen.queryByText('Stunden nach Person')).toBeNull();
  });

  it('ohne Buchung und ohne Budget: ein Satz, der beides sagt', async () => {
    bestand = [];
    render(<BaustellenUebersicht companyId="perl" projekt={projekt({ estimatedHours: undefined })} kompakt />);
    expect(await screen.findByText('Noch keine Stunde gebucht, kein Stundenbudget hinterlegt.')).toBeInTheDocument();
  });

  it('laden die Stunden nicht, bleibt das Budget lesbar', async () => {
    faellt = true;
    render(<BaustellenUebersicht companyId="perl" projekt={projekt()} kompakt />);
    expect(await screen.findByText(/konnte(n)? nicht geladen werden/)).toBeInTheDocument();
    expect(document.querySelector('p.baustelle-summe')).toHaveTextContent('Stundenbudget 40 h');
  });

  it('gleich geblieben: die ausführliche Fassung sagt ohne Buchung weiter „noch keine Stunde“', async () => {
    bestand = [];
    zeige();
    expect(await screen.findByText('Auf diese Baustelle ist noch keine Stunde gebucht.')).toBeInTheDocument();
  });
});

describe('Baustellenübersicht', () => {
  it('zeigt die Summe gegen das Budget und fragt nach genau dieser Baustelle', async () => {
    bestand = [summe({ minuten: 960 })];
    zeige();
    expect(await summenzeile()).toContain('16:00 Std');
    expect(await summenzeile()).toContain('von 40 h Budget');
    expect(screen.getByText('40 %')).toBeInTheDocument();
    expect(stundenDerBaustellen).toHaveBeenCalledWith(['B-2026-0001']);
  });

  /*
    Helferstunden werden verrechnet, sind für die Kalkulation aber
    kostenneutral. Zählten sie hier mit, käme dieselbe Baustelle an zwei
    Stellen der App auf zwei verschiedene Prozentwerte.
  */
  it('lässt Helferstunden nicht gegen das Budget laufen', async () => {
    bestand = [summe({}), summe({ art: 'helfer' })];
    zeige();
    const zeile = await summenzeile();
    expect(zeile).toContain('08:00 Std');
    expect(zeile).toContain('+08:00 Std Helfer');
    // 8 von 40, nicht 16 von 40.
    expect(screen.getByText('20 %')).toBeInTheDocument();
  });

  // Entscheidung 03.10.2026 — Lehrlingsstunden ohne Budget als eigene Summe.
  it('führt Lehrlingsstunden ohne Budget eigens an — nicht als Helfer, nicht gegen das Budget', async () => {
    bestand = [summe({}), summe({ userId: 'l1', userName: 'Lena Lehrling', art: 'lehrling' })];
    zeige();
    const zeile = await summenzeile();
    expect(zeile).toContain('+08:00 Std Lehrling, nicht im Budget');
    expect(zeile).not.toContain('Helfer');
    expect(screen.getByText('20 %')).toBeInTheDocument();
  });

  /*
    RUNDE 6, G18: „45:00 Std Fachzeit von 16 h Budget“ enthielt 16 h Lehrling.
    Lehrlingsstunden zählen ab Werk ins Budget — die Beschriftung nennt sie jetzt.
  */
  it('nennt Lehrlingsstunden im Budget, statt sie „Fachzeit“ zu nennen (G18)', async () => {
    bestand = [
      summe({ minuten: 29 * 60 }),
      summe({ userId: 'l1', userName: 'Lena Lehrling', minuten: 16 * 60, lehrlingImBudget: 16 * 60 }),
    ];
    zeige(projekt({ estimatedHours: 16 }));
    const zeile = await summenzeile();
    expect(zeile).toBe('45:00 Std von 16 h Budget (davon 16:00 Std Lehrling)');
    expect(screen.queryByText(/Fachzeit/)).toBeNull();
    // Die Person: ihr Anteil als Lehrling, nicht als Fachzeit.
    expect(screen.getByText('16:00 Std (davon 16:00 Std Lehrling)')).toBeInTheDocument();
    // Gemessen wird wie bisher alles, was ins Budget zählt: 45 von 16 h.
    expect(screen.getByText('281 %')).toBeInTheDocument();
  });

  it('ohne Lehrling bleibt die Summe ohne Zusatz — auch kompakt nicht „Fachzeit“ (G18)', async () => {
    bestand = [summe({ minuten: 960 })];
    render(<BaustellenUebersicht companyId="perl" projekt={projekt()} kompakt />);
    expect(await screen.findByText('16:00 Std gebucht')).toBeInTheDocument();
    expect(screen.queryByText(/Fachzeit|Lehrling/)).toBeNull();
  });

  it('kompakt mit Lehrling und ohne Budget (G18)', async () => {
    bestand = [summe({ minuten: 600, lehrlingImBudget: 120 })];
    render(<BaustellenUebersicht companyId="perl" projekt={projekt({ estimatedHours: undefined })} kompakt />);
    expect(await summenzeile()).toBe('10:00 Std Arbeitszeit (davon 02:00 Std Lehrling), kein Stundenbudget hinterlegt');
  });

  it('nennt die Mitarbeiter, größter Beitrag zuerst', async () => {
    bestand = [
      summe({ userId: 'u1', userName: 'Wenig Arbeiter', minuten: 120 }),
      summe({ userId: 'u2', userName: 'Viel Arbeiter' }),
    ];
    zeige();
    await screen.findByText('Viel Arbeiter');
    const namen = screen
      .getAllByText(/Arbeiter$/)
      .map((el) => el.textContent);
    expect(namen).toEqual(['Viel Arbeiter', 'Wenig Arbeiter']);
  });

  it('sagt ohne Budget, dass es keinen Stand gibt — statt einen zu erfinden', async () => {
    bestand = [summe({})];
    zeige(projekt({ estimatedHours: undefined }));
    expect(await screen.findByText(/Kein Stundenbudget hinterlegt/)).toBeInTheDocument();
    expect(screen.queryByText(/%$/)).not.toBeInTheDocument();
  });

  it('unterscheidet „noch keine Stunde“ von einem Fehler', async () => {
    zeige();
    expect(
      await screen.findByText('Auf diese Baustelle ist noch keine Stunde gebucht.'),
    ).toBeInTheDocument();
  });

  it('meldet einen Ladefehler, statt eine leere Baustelle zu behaupten', async () => {
    /*
      DER TEURE FALL. „Keine Stunden geladen" und „keine Stunden gebucht"
      sehen im Code gleich aus und heissen das Gegenteil: das eine ist eine
      Störung, das andere eine Aussage über die Baustelle. Wer die Störung
      als Aussage liest, hält eine volle Baustelle für unberührt.
    */
    faellt = true;
    zeige();
    expect(await screen.findByText(/konnte nicht geladen werden|nicht geladen/i)).toBeInTheDocument();
    expect(
      screen.queryByText('Auf diese Baustelle ist noch keine Stunde gebucht.'),
    ).not.toBeInTheDocument();
  });

  it('zeigt, wann zuletzt gebucht wurde', async () => {
    // Der jüngste Tag über alle Personen und Arten.
    bestand = [
      summe({ zuletzt: '2026-06-02' }),
      summe({ userId: 'u2', art: 'helfer', zuletzt: '2026-09-03' }),
    ];
    zeige();
    expect(await screen.findByText('Zuletzt gebucht am 03.09.2026.')).toBeInTheDocument();
  });

  it('fasst eine Person mit zwei Arten in einer Zeile zusammen', async () => {
    // Derselbe Monteur einmal als Fach-, einmal als Helferzeit gebucht.
    bestand = [summe({}), summe({ art: 'helfer', minuten: 120 })];
    zeige();
    await screen.findByText('Max Mustermann');
    expect(screen.getAllByText('Max Mustermann')).toHaveLength(1);
  });
});

/*
  LINIE „LOT“: über dem Budget ist ein Fehler und steht in Rot. Bis zum Umbau
  stand es in der Hausfarbe — meist dasselbe Petrol wie „im Rahmen“.
*/
describe('Die Farbe des Budgetstands', () => {
  it('steht über dem Budget in Rot', async () => {
    // 2 × 8 h auf 10 h Budget: 160 %.
    bestand = [summe({ minuten: 960 })];
    zeige(projekt({ estimatedHours: 10 }));
    const zahl = await screen.findByText('160 %');
    expect(zahl).toHaveClass('text-danger');
    expect(screen.getByRole('img', { name: '160 % des Stundenbudgets verbraucht' }).querySelector('.budget-anteil')).toHaveClass('text-danger');
  });

  it('Gegenprobe: im Rahmen weder Rot noch Hausfarbe', async () => {
    bestand = [summe({})];
    zeige();
    const zahl = await screen.findByText('20 %');
    expect(zahl).not.toHaveClass('text-danger');
    expect(screen.getByRole('img', { name: '20 % des Stundenbudgets verbraucht' }).querySelector('.budget-anteil')).toHaveClass('text-success');
    expect(screen.getByRole('img', { name: '20 % des Stundenbudgets verbraucht' }).querySelector('.budget-anteil')).not.toHaveClass('text-accent');
  });
});

it('stellt die tatsächliche Budgetüberschreitung dar, ohne den Wert bei 100 Prozent zu kappen', async () => {
  bestand = [summe({ minuten: 960 })];
  zeige(projekt({ estimatedHours: 10 }));
  expect(await screen.findByRole('img', { name: '160 % des Stundenbudgets verbraucht' })).toBeInTheDocument();
  expect(screen.getByText('160 %')).toBeInTheDocument();
});


it('Aktenlinie 03 · zeigt den Stundenstand kompakt und hält Helfer sowie Personendetails getrennt', async () => {
  bestand = [summe({ minuten: 1800 }), summe({ userId: 'u2', userName: 'Helfer', art: 'helfer', minuten: 600 })];
  render(<BaustellenUebersicht companyId="perl" projekt={projekt()} kompakt />);
  expect(await screen.findByText(/verbleibend/)).toHaveTextContent('10,0 h');
  expect(screen.queryByText('75 %')).toBeNull();
  expect(screen.getByText(/zusätzlich.*Helfer/i)).toHaveTextContent('10:00 Std');
  expect(stundenDerBaustellen).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Stunden nach Person')).toBeInTheDocument();
});

it('Aktenlinie 03 · hält die Budgetwarnung ab 80 Prozent auch ohne Ring sichtbar', async () => {
  bestand = [summe({ minuten: 1920 })];
  render(<BaustellenUebersicht companyId="perl" projekt={projekt()} kompakt />);
  expect(await screen.findByRole('img', { name: /verbleibend/ })).toHaveClass('masslinie-achtung');
  expect(screen.queryByText('75 %')).toBeNull();
});
