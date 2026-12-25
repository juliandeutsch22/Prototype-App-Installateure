import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProjectSummary from '@/features/accounting/ProjectSummary';
import type { Project, TimeEntry } from '@/types';
import { groupProjectHours } from '@/lib/monatsauswertung';

/** Die Fachminuten je Baustelle, wie `fachMinutenJeBaustelle` sie aus `baustellen_stunden` bildet. */
const fachAus = (alle: TimeEntry[]) => new Map(groupProjectHours(alle).map((g) => [g.projectNumber, g.fachMin]));

/**
 * Was in der Projektauswertung an einem Eintrag DRANSTEHT.
 *
 * AUS DEM BETRIEB GEMELDET: „Notdienst wurde bei der zweiten Erfassung
 * angehakt, aber das scheint beim Eintrag in der Projektauswertung nicht auf."
 *
 * Der Haken war korrekt gespeichert — gezeigt wurde er nur in der eigenen
 * Zeitübersicht. Hier hängt er an Geld: ein Notdiensteinsatz trägt +100 % auf
 * den Stundensatz. Wer die Stunde ohne diesen Hinweis liest, schreibt sie ohne
 * den Zuschlag in die Rechnung, und auffallen würde es niemandem — die Zahl
 * ist ja plausibel.
 */

const projekt: Project = {
  companyId: 'perl',
  projectNumber: 'B-2026-0001',
  customerName: 'Max Musterkunde',
  address: 'Teststraße 1',
  status: 'Aktiv',
  estimatedHours: 40,
} as Project;

const eintrag = (over: Partial<TimeEntry>): TimeEntry =>
  ({
    companyId: 'perl',
    date: '2026-09-03',
    status: 'Anwesend',
    startTime: '07:00',
    endTime: '16:00',
    breakDuration: 30,
    userId: 'u1',
    userName: 'Max Mustermann',
    projectNumber: 'B-2026-0001',
    customerName: 'Max Musterkunde',
    ...over,
  }) as TimeEntry;

async function aufklappen() {
  const nutzer = userEvent.setup();
  await nutzer.click(screen.getByRole('button', { name: /Max Musterkunde/ }));
}

/**
 * DAS BUDGET GEHÖRT DER GANZEN BAUSTELLE, NICHT DEM MONAT.
 *
 * AUFGEFALLEN AUS DEM BETRIEB: das Dashboard meldete für eine Baustelle
 * „39,5 von 40 h · 99 %", dieselbe Baustelle stand in der Projektauswertung
 * bei „22,5 h / 40 h · 56 %". Der Unterschied waren die Stunden des
 * Vormonats: die Auswertung verglich EINEN MONAT mit einem Budget, das für
 * den ganzen Auftrag kalkuliert ist.
 *
 * Das ist keine Ungenauigkeit, sondern eine Falschaussage in der teuersten
 * Richtung: wer hier nachsieht, hält eine ausgereizte Baustelle für halb
 * offen und plant weiter.
 */
describe('Projektauswertung — Budget gegen die GANZE Baustelle', () => {
  /** 8 h am 1. August — der Monat, den die Auswertung NICHT zeigt. */
  const august = eintrag({
    id: 'aug',
    date: '2026-08-03',
    startTime: '07:00',
    endTime: '15:00',
    breakDuration: 0,
  } as Partial<TimeEntry>);

  /** 8,5 h im September — der gewählte Monat. */
  const september = eintrag({ id: 'sep' } as Partial<TimeEntry>);

  it('rechnet den Prozentsatz aus ALLEN Stunden, nicht nur denen des Monats', () => {
    render(
      <ProjectSummary
        entries={[september]}
        gesamtFach={fachAus([august, september])}
        projects={[{ ...projekt, estimatedHours: 20 }]}
        label="September 2026"
      />,
    );

    // 8 + 8,5 = 16,5 von 20 h → 83 %. Aus dem Monat allein wären es 43 %.
    expect(screen.getByText('83 %')).toBeInTheDocument();
    expect(screen.queryByText('43 %')).not.toBeInTheDocument();
  });

  it('nennt beide Zahlen — den Monat rechts oben, die ganze Baustelle an der Linie, kein Satz dazwischen (D4-T11, D4-P10)', () => {
    render(
      <ProjectSummary
        entries={[september]}
        gesamtFach={fachAus([august, september])}
        projects={[{ ...projekt, estimatedHours: 20 }]}
        label="September 2026"
      />,
    );

    const kopf = screen.getByRole('button', { name: /Max Musterkunde/ });
    const linie = within(kopf).getByRole('img', { name: '16:30 Std von 20:00 Std Budget, 83 %' });
    expect(linie).toHaveTextContent('gesamt 16:30 Std 83 %');
    expect(linie).toHaveTextContent('Budget 20:00 Std');
    // Der Monat steht genau einmal, und nicht an der Linie.
    expect(linie).not.toHaveTextContent('08:30');
    expect(within(kopf).getAllByText('08:30 Std')).toHaveLength(1);
    expect(kopf.textContent).not.toContain('September 2026');
    expect(kopf.textContent).not.toContain('·');
  });

  it('zeigt GAR KEINEN Balken, wenn die Gesamtstunden fehlen', () => {
    /*
      `null` heißt „nicht geladen" und ist nicht dasselbe wie „keine". Auf die
      Monatszahl zurückzufallen wäre genau die Falschaussage, um die es hier
      geht — nur diesmal ohne dass jemand sie bemerken könnte.
    */
    render(
      <ProjectSummary
        entries={[september]}
        gesamtFach={null}
        projects={[{ ...projekt, estimatedHours: 20 }]}
        label="September 2026"
      />,
    );

    expect(screen.queryByText(/%$/)).not.toBeInTheDocument();
    expect(screen.getByText(/Gesamtstunden der Baustelle konnten nicht geladen werden/))
      .toBeInTheDocument();
  });
});

describe('Projektauswertung — Marker am Eintrag', () => {
  it('zeigt den Notdienst', async () => {
    render(
      <ProjectSummary
        entries={[eintrag({ id: 'a', isEmergency: true } as Partial<TimeEntry>)]}
        projects={[projekt]}
        gesamtFach={fachAus([])}
        label="September 2026"
      />,
    );
    await aufklappen();

    expect(screen.getByText('Notdienst')).toBeInTheDocument();
  });

  it('zeigt die Nachtarbeit', async () => {
    // Derselbe Grund: Nachtarbeit trägt ebenfalls einen Zuschlag.
    render(
      <ProjectSummary
        // Seit Runde 3, M4 aus Von und Bis: 20:00–23:30 liegt zum Teil in der Nachtzeit.
        entries={[eintrag({ id: 'a', startTime: '20:00', endTime: '23:30', breakDuration: 0 } as Partial<TimeEntry>)]}
        projects={[projekt]}
        gesamtFach={fachAus([])}
        label="September 2026"
      />,
    );
    await aufklappen();

    expect(screen.getByText('Nacht')).toBeInTheDocument();
  });

  it('zeigt weiterhin den Helfer', async () => {
    // Der einzige Marker, den es hier vorher gab — er darf nicht verlorengehen.
    render(
      <ProjectSummary
        entries={[eintrag({ id: 'a', isHelper: true } as Partial<TimeEntry>)]}
        projects={[projekt]}
        gesamtFach={fachAus([])}
        label="September 2026"
      />,
    );
    await aufklappen();

    expect(screen.getAllByText('Helfer').length).toBeGreaterThan(0);
  });

  it('hängt an einen gewöhnlichen Eintrag GAR NICHTS', async () => {
    // Ein Marker, der immer dasteht, ist keiner.
    render(
      <ProjectSummary
        entries={[eintrag({ id: 'a' } as Partial<TimeEntry>)]}
        projects={[projekt]}
        gesamtFach={fachAus([])}
        label="September 2026"
      />,
    );
    await aufklappen();

    expect(screen.queryByText('Notdienst')).not.toBeInTheDocument();
    expect(screen.queryByText('Nacht')).not.toBeInTheDocument();
    expect(screen.queryByText('Helfer')).not.toBeInTheDocument();
  });
});

/**
 * WIE LAUT DIE ANSICHT IST.
 *
 * Aus dem Betrieb: „beim Aufklappen ist der blaue Kopfbereich mit den ganzen
 * anderen Farben der Badges zu bunt — das sollte wie bei den Mitarbeitern
 * aussehen." In der Mitarbeiterübersicht war derselbe blaue Block schon
 * zurückgenommen; hier war er stehengeblieben.
 *
 * Ohne diesen Test kommt beides beim nächsten Umbau still zurück: eine Farbe
 * mehr sieht in einer einzelnen Zeile immer gut aus. Auffallen tut es erst
 * bei zwanzig.
 */
describe('Der Kopf einer Baustelle bleibt ruhig', () => {
  const helferEintrag = eintrag({ id: 'h', isHelper: true } as Partial<TimeEntry>);

  it('färbt sich beim Aufklappen nicht blau ein', async () => {
    render(
      <ProjectSummary
        entries={[eintrag({ id: 'a' } as Partial<TimeEntry>)]}
        projects={[projekt]}
        gesamtFach={fachAus([])}
        label="September 2026"
      />,
    );
    const kopf = screen.getByRole('button', { name: /Max Musterkunde/ });
    await aufklappen();

    expect(kopf.getAttribute('aria-expanded')).toBe('true');
    /*
      `bg-brand` ist der blaue Block, `text-brand-fg` die zweite Farbfassung,
      die jede Zahl darin gebraucht hätte. Geprüft wird der aufgeklappte
      Zustand — zugeklappt war der Kopf nie blau.
    */
    expect(kopf.className).not.toContain('bg-brand');
    expect(kopf.className).not.toContain('text-brand-fg');
  });

  it('macht aus Helferstunden keine Pille', async () => {
    render(
      <ProjectSummary
        entries={[helferEintrag]}
        projects={[projekt]}
        gesamtFach={fachAus([])}
        label="September 2026"
      />,
    );

    /*
      Die Angabe bleibt — sie ist eine Zahl, die man braucht. Was weg ist, ist
      der gelbe Grund: Helferstunden sind auf vielen Baustellen der Normalfall,
      und als Warnfarbe neben jeder zweiten Zeile nehmen sie der einen
      Baustelle die Aufmerksamkeit, die wirklich über dem Budget liegt.
    */
    // Seit P4-10 (Prüflauf 25.09.2026) als Arbeitszeit „+08:00 Std Helfer",
    // nicht mehr „+8,0 h Helfer" — bewusst angepasst.
    const angabe = screen.getByText((_, el) => el?.textContent === '+08:30 Std Helfer' && !!el.closest('button') && el.children.length === 1);
    expect(angabe).toBeInTheDocument();
    expect(angabe.className).not.toContain('bg-warning-bg');
    expect(angabe.className).not.toContain('rounded-pill');
  });

  it('lässt „über Budget“ sehr wohl rot stehen', async () => {
    /*
      Die Ausnahme darf auffallen. 45 Stunden auf ein Budget von 40 sind der
      eine Fall, für den die Farbe da ist. Seit dem 28.09.2026 ohne Pille
      (docs/design/linie.md § 3) — rot sind Punkt und Wort.
    */
    const viele = Array.from({ length: 5 }, (_, i) =>
      eintrag({ id: `v${i}`, date: `2026-09-0${i + 1}` } as Partial<TimeEntry>),
    );
    render(
      <ProjectSummary
        entries={viele}
        projects={[projekt]}
        gesamtFach={fachAus(viele)}
        label="September 2026"
      />,
    );

    const warnung = screen.getByText('über Budget');
    expect([...warnung.classList]).toContain('stand-fehl');
    expect(warnung.className).not.toContain('rounded-pill');
  });
});

describe('Projektauswertung — die Nummer, wie sie an der Baustelle steht (Launch-Check 25.09.2026)', () => {
  it('zeigt „PR-187“, nicht den Gruppierungsschlüssel „187“', () => {
    const pr = { ...projekt, projectNumber: 'PR-187' } as Project;
    render(
      <ProjectSummary
        entries={[eintrag({ id: 'x', projectNumber: 'PR-187' } as Partial<TimeEntry>)]}
        gesamtFach={fachAus([])}
        projects={[pr]}
        label="September 2026"
      />,
    );
    expect(screen.getByText('PR-187')).toBeInTheDocument();
    expect(screen.queryByText('187')).not.toBeInTheDocument();
  });

  it('zeigt den Vorsatz auch, solange die Baustelle noch nicht geladen ist', () => {
    /**
     * Die Baustellen lädt die Auswertung erst NACH den Einträgen nach. Bis
     * dahin (und wenn die Nummer nicht gefunden wird) stand der
     * Gruppierungsschlüssel da — „187" in beiden Zeilen. Die Einträge tragen
     * die Nummer aber in voller Form, und genau die gehört hin.
     */
    render(
      <ProjectSummary
        entries={[
          eintrag({ id: 'a', projectNumber: '187' } as Partial<TimeEntry>),
          eintrag({ id: 'b', projectNumber: 'PR-187' } as Partial<TimeEntry>),
        ]}
        gesamtFach={fachAus([])}
        projects={[]}
        label="September 2026"
      />,
    );
    expect(screen.getAllByText('PR-187').length).toBeGreaterThan(0);
    expect(screen.queryByText('187')).not.toBeInTheDocument();
  });
});

/**
 * Prüflauf 25.09.2026, P4-10: in einer Karte standen „9,0 h" (Fachzeit des
 * Monats) und „09:00" (die Einträge) nebeneinander, und das Datum der
 * Einträge hatte als einziges in der App eine zweistellige Jahreszahl.
 */
describe('Projektauswertung — Lehrlinge im Budget (Runde 6, G18)', () => {
  it('nennt den Anteil der Lehrlinge, die ins Budget zählen, statt alles „Fachzeit“ zu nennen', async () => {
    const lehrling = eintrag({ id: 'l', userId: 'u3', userName: 'Lena Lehrling', insBudget: true } as Partial<TimeEntry>);
    render(
      <ProjectSummary
        entries={[eintrag({ id: 'a' } as Partial<TimeEntry>), lehrling]}
        gesamtFach={fachAus([eintrag({ id: 'a' } as Partial<TimeEntry>), lehrling])}
        projects={[projekt]}
        label="September 2026"
      />,
    );
    await aufklappen();
    expect(screen.getByText('Budgetstunden in September 2026: 17:00 Std (davon 08:30 Std Lehrling)')).toBeInTheDocument();
    expect(screen.queryByText(/Fachzeit in/)).toBeNull();
  });
});

describe('Projektauswertung — Zeiten und Datum wie überall', () => {
  it('schreibt Arbeitszeit UND Budget als HH:MM Std (Runde 3, G7)', async () => {
    render(
      <ProjectSummary
        entries={[
          eintrag({ id: 'a' } as Partial<TimeEntry>),
          eintrag({ id: 'h', userId: 'u2', userName: 'Erna Helfer', isHelper: true } as Partial<TimeEntry>),
        ]}
        gesamtFach={fachAus([eintrag({ id: 'a' } as Partial<TimeEntry>)])}
        projects={[projekt]}
        label="September 2026"
      />,
    );
    // 07:00–16:00 mit 30 min Pause: 08:30 — im Kopf und im Satz zum Budget.
    expect(screen.getAllByText('08:30 Std').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: /\+08:30 Std Helfer/ })).toBeInTheDocument();
    // Runde 3, G7: auch die Gegenüberstellung mit dem Budget in Std:Min —
    // vorher stand „10:45 Std“ neben „10,8 h“ in einer Zeile.
    expect(screen.getByRole('img', { name: '08:30 Std von 40:00 Std Budget, 21 %' })).toHaveTextContent('gesamt 08:30 Std');

    await aufklappen();
    expect(screen.getByText('Budgetstunden in September 2026: 08:30 Std')).toBeInTheDocument();
    // Jede Summe steht für sich; Gesamtzeit und Budget trägt die Linie im Kopf.
    expect(screen.getByText('+ 08:30 Std Helfer-Leistung (kostenneutral für das Budget)')).toBeInTheDocument();
    // Keine Dezimalstunden mehr in der Karte.
    expect(document.body.textContent).not.toMatch(/\d,\d+ h\b/);
  });

  it('schreibt den Tag wie überall in Zeilen: „Do 03.09.“, das Jahr nur, wenn es nicht das laufende ist (D1-B6)', async () => {
    // Die Uhr steht: ohne sie hinge die Prüfung am Jahr, in dem sie läuft.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-01T10:00:00') });
    try {
      render(
        <ProjectSummary
          entries={[eintrag({ id: 'a' } as Partial<TimeEntry>), eintrag({ id: 'b', date: '2025-12-30' } as Partial<TimeEntry>)]}
          gesamtFach={fachAus([])}
          projects={[projekt]}
          label="September 2026"
        />,
      );
      await aufklappen();
      expect(screen.getByText('Do 03.09.')).toBeInTheDocument();
      expect(screen.getByText('Di 30.12.2025')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * V-8 (Durchsicht 23.11.2026): die Tabelle der Buchungen war von Hand
 * gestaltet — Kopf in 15 px, Stunden in Fließschrift. Sie trägt jetzt den
 * Baustein wie jede andere. WAS SIE ZEIGT, BLEIBT: Spalten, Reihenfolge
 * (jüngster Tag oben) und Summen.
 */
describe('Projektauswertung — die Buchungen als Tabelle des Baustein-Satzes (V-8)', () => {
  const zwei = [
    eintrag({ id: 'a', comment: 'Steigleitung' } as Partial<TimeEntry>),
    eintrag({ id: 'b', date: '2026-09-07', userName: 'Erna Helfer', userId: 'u2', isHelper: true } as Partial<TimeEntry>),
  ];
  const zeige = async () => {
    const r = render(<ProjectSummary entries={zwei} gesamtFach={fachAus(zwei)} projects={[projekt]} label="September 2026" />);
    await aufklappen();
    return r.container;
  };

  it('trägt die Klasse `tabelle`; die Stunden stehen in Mono am rechten Rand', async () => {
    const c = await zeige();
    const tabelle = c.querySelector('table')!;
    expect([...tabelle.classList]).toContain('tabelle');
    expect([...tabelle.querySelectorAll('th')].map((th) => th.className)).toEqual(['', '', '', 'r']);
    expect([...tabelle.querySelectorAll('tbody tr')].map((tr) => tr.lastElementChild!.className)).toEqual(['r', 'r']);
  });

  it('bleibt gleich: vier Spalten, jüngster Tag oben, die Tätigkeit in Anführungszeichen, Marke am Namen', async () => {
    const c = await zeige();
    expect([...c.querySelectorAll('th')].map((th) => th.textContent)).toEqual(['Tag', 'Mitarbeiter', 'Tätigkeit', 'Stunden']);
    const zeilen = [...c.querySelectorAll('tbody tr')].map((tr) => [...tr.children].slice(1).map((td) => td.textContent));
    expect(zeilen).toEqual([['Erna HelferHelfer', '–', '08:30'], ['Max Mustermann', '„Steigleitung“', '08:30']]);
  });
});

/**
 * EINE FLÄCHE, LINIEN STATT KARTEN (Linie „Lot“, Regel 1). Jede Baustelle
 * war eine eigene Karte in der Karte; jetzt ist sie eine Zeile der Gruppe.
 * Aufklappen bleibt, wie es war.
 */
describe('Projektauswertung als Zeilen einer Gruppe', () => {
  it('trägt keine Karte in der Karte, jede Baustelle ist eine Zeile', async () => {
    const { container } = render(
      <ProjectSummary
        entries={[
          eintrag({ id: 'a' } as Partial<TimeEntry>),
          eintrag({ id: 'b', projectNumber: 'B-2026-0002', customerName: 'Zweite Baustelle' } as Partial<TimeEntry>),
        ]}
        gesamtFach={fachAus([])}
        projects={[projekt]}
        label="September 2026"
      />,
    );
    expect(container.querySelectorAll('.panel')).toHaveLength(1);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    await aufklappen();
    expect(screen.getByRole('button', { name: /Max Musterkunde/ })).toHaveAttribute('aria-expanded', 'true');
  });
});

/*
  PLANLINIE B2: das Stundenbudget als Maßlinie statt als Balken — mit den
  Zahlen an der Linie, und rot über die Soll-Marke hinaus, wenn es darüber
  geht.
*/
describe('Projektauswertung: Budget als Maßlinie (Planlinie B2)', () => {
  const august = eintrag({ id: 'aug', date: '2026-08-03', startTime: '07:00', endTime: '15:00', breakDuration: 0 } as Partial<TimeEntry>);
  const september = eintrag({ id: 'sep' } as Partial<TimeEntry>);

  it('bemaßt die ganze Baustelle gegen ihr Budget, mit Anteil und Budget an der Linie', () => {
    render(
      <ProjectSummary
        entries={[september]}
        gesamtFach={fachAus([august, september])}
        projects={[{ ...projekt, estimatedHours: 20 }]}
        label="September 2026"
      />,
    );
    const linie = screen.getByRole('img', { name: '16:30 Std von 20:00 Std Budget, 83 %' });
    expect(linie).toHaveClass('masslinie');
    expect(linie).toHaveTextContent('83 %');
    expect(linie).toHaveTextContent('Budget 20:00 Std');
    expect(linie).not.toHaveAttribute('data-darueber');
    expect(document.querySelector('.rounded-pill')).toBeNull();
  });

  it('über dem Budget läuft die Linie rot weiter und nennt den Überhang', () => {
    render(
      <ProjectSummary
        entries={[september]}
        gesamtFach={fachAus([august, september])}
        projects={[{ ...projekt, estimatedHours: 10 }]}
        label="September 2026"
      />,
    );
    const linie = screen.getByRole('img', { name: /^16:30 Std von 10:00 Std Budget, 165 %, 06:30 Std darüber$/ });
    expect(linie).toHaveAttribute('data-darueber', 'true');
    expect(linie).toHaveTextContent('+06:30 Std');
  });

  it('Gegenprobe: ohne Budget keine Linie', () => {
    render(
      <ProjectSummary
        entries={[september]}
        gesamtFach={fachAus([august, september])}
        projects={[{ ...projekt, estimatedHours: 0 }]}
        label="September 2026"
      />,
    );
    expect(document.querySelector('.masslinie')).toBeNull();
    expect(screen.getByText('Kein Stundenbudget hinterlegt.')).toBeInTheDocument();
  });
});
