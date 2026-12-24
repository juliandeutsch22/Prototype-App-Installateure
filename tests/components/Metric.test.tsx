import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Metric, { MetricRow } from '@/components/Metric';
import { SkeletonMetrics } from '@/components/States';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Die Kennzahlen einer Seite als Stand-Zeile (E22 Startseite, E23 alle Seiten).
 *
 * Bis zum 25.10.2026 standen sie als Leiste großer Kacheln über der Liste.
 * Jetzt ist es eine Reihe kleiner Einträge — dieselben Werte, Zusätze und
 * Ziele. Geprüft wird, dass dabei nichts verloren geht und dass die
 * Gestaltung nur EINMAL steht: die Startseite und alle anderen Seiten
 * zeichnen mit demselben Baustein.
 */
describe('Die Stand-Zeile', () => {
  it('ist eine Liste mit einem Eintrag je Kennzahl — keine Kachel mehr', () => {
    const { container } = render(
      <MemoryRouter>
        <MetricRow>
          <Metric label="Offen" value="€ 1,00" />
          <Metric label="Überfällig" value="€ 2,00" to="/invoices" />
        </MetricRow>
      </MemoryRouter>,
    );
    const zeile = screen.getByRole('list');
    expect([...zeile.classList]).toContain('lage-zeile');
    const eintraege = within(zeile).getAllByRole('listitem');
    expect(eintraege).toHaveLength(2);
    for (const e of eintraege) {
      expect([...e.classList]).toContain('lage-punkt');
      // Eine eigene Polsterung je Eintrag rückte seine Beschriftung gegen die Nachbarn ein.
      expect([...e.querySelectorAll('*'), e].some((el) => [...el.classList].some((c) => /^(md:|lg:)?p[xlr]-/.test(c)))).toBe(false);
    }
    expect(container.querySelector('.kennzahl, .kennzahlen, .kennzahl-wert')).toBeNull();
  });

  // Gegenprobe: ein Fragment zählte als ein Feld — Baustellen standen am Tablet 3 + 1 statt 2 × 2.
  it('zählt auch die Felder in einem Fragment', () => {
    render(
      <MetricRow>
        <Metric label="Aktiv" value={2} />
        <>
          <Metric label="Über Budget" value={0} />
          <Metric label="Ab 90 %" value={0} />
        </>
        {false}
        <Metric label="Ende überschritten" value={0} />
      </MetricRow>,
      { wrapper: MemoryRouter },
    );
    expect(screen.getByRole('list')).toHaveAttribute('data-felder', '4');
  });

  it('liest sich als ein Satz: Beschriftung, Wert, Zusatz', () => {
    render(
      <MemoryRouter>
        <MetricRow>
          <Metric label="Überfällig" value="€ 2,00" hint="seit 30 Tagen" to="/invoices" />
        </MetricRow>
      </MemoryRouter>,
    );
    // Ohne Leerzeichen zwischen den Teilen hieße der Verweis „Überfällig€ 2,00seit 30 Tagen“.
    expect(screen.getByRole('link')).toHaveTextContent(/^Überfällig € 2,00 seit 30 Tagen$/);
  });

  it('der Ladeplatzhalter ist gebaut wie der Stand selbst', () => {
    /*
      Sonst springt die Seite in dem Augenblick, in dem die Zahlen eintreffen.
      Seit E24 steht der Stand im Seitenkopf: dieselben Bausteine (Zeile,
      Eintrag, Beschriftung, Wert, Zusatz) geben dem Platzhalter in jeder
      Breite dieselbe Höhe — am Handy auch die Zeile des Zusatzes.
    */
    const { container } = render(<SkeletonMetrics count={2} />);
    const platz = container.firstElementChild!;
    expect(platz).toHaveAttribute('role', 'status');
    const zeile = platz.querySelector('.lage-zeile')!;
    expect(zeile).not.toBeNull();
    const punkte = zeile.querySelectorAll('.lage-punkt');
    expect(punkte).toHaveLength(2);
    for (const p of punkte) {
      expect(p.querySelector('.lage-name .skeleton')).not.toBeNull();
      expect(p.querySelector('.lage-wert .skeleton')).not.toBeNull();
      expect(p.querySelector('.lage-zusatz .skeleton')).not.toBeNull();
    }
  });

  it('der Platzhalter ohne Zusatz lässt dessen Zeile weg', () => {
    const { container } = render(<SkeletonMetrics count={1} zusatz={false} />);
    expect(container.querySelector('.lage-zusatz')).toBeNull();
    expect(container.querySelector('.lage-wert .skeleton')).not.toBeNull();
  });

  it('färbt nur „Überfällig“ rot, Achtung in der Warnfarbe, und schreibt nie fett', () => {
    render(
      <MetricRow>
        <Metric label="Offen" value="€ 1,00" tone="brand" />
        <Metric label="Überfällig" value="€ 2,00" tone="danger" />
        <Metric label="Knapp" value="3" tone="warning" />
        <Metric label="Bezahlt" value="€ 4,00" tone="success" />
      </MetricRow>,
    );
    // Seit B6 steht die Zahl in ihrem Rollrahmen (`RollZahl`); die Klassen trägt weiter der Wert selbst.
    const wert = (w: string) => screen.getByText(w).closest('.lage-wert')!;
    expect([...wert('€ 2,00').classList]).toContain('lage-wert-rot');
    expect([...wert('3').classList]).toContain('lage-wert-warn');
    for (const ruhig of ['€ 1,00', '€ 4,00']) {
      expect(wert(ruhig).className).not.toMatch(/lage-wert-(rot|warn)|text-(danger|brand|success)/);
    }
    const alle = ['€ 1,00', '€ 2,00', '3', '€ 4,00'].map((w) => `${wert(w).className} ${screen.getByText(w).className}`).join(' ');
    expect(alle).not.toMatch(/font-bold|font-extrabold|font-semibold/);
  });

  it('zeigt Beschriftung und Wert', () => {
    render(<MetricRow><Metric label="Überfällig" value="€ 12,00" hint="seit 30 Tagen" /></MetricRow>);
    expect(screen.getByText('Überfällig')).toBeInTheDocument();
    expect(screen.getByText('€ 12,00')).toBeInTheDocument();
    expect(screen.getByText('seit 30 Tagen')).toBeInTheDocument();
  });

  it('die Gestaltung steht einmal, in lot.css — die alte Kachel-Leiste ist weg', () => {
    /*
      Zwei Fassungen derselben Zeile liefen auseinander, sobald eine davon
      angepasst wird. Deshalb stehen die Regeln nur in lot.css; die Startseite
      hat keine eigenen mehr, und die Kachel-Regeln aus index.css sind fort.
    */
    const lesen = (datei: string) => readFileSync(join(process.cwd(), 'src', datei), 'utf8');
    const lot = lesen('styles/lot.css');
    expect(lot).toMatch(/\.lage-zeile \{/);
    expect(lot).toMatch(/\.lage-wert-warn \{/);
    expect(lesen('styles/lot-start.css')).not.toMatch(/\.lage-/);
    /*
      Am Schreibtisch und Tablet eine Reihe, die umbricht; am Handy zwei
      Spalten. Bis zum 25.10.2026 stand die Zeile am Schreibtisch
      untereinander, weil die Richtung des Handys geerbt wurde — deshalb ist
      die Richtung ausdrücklich. jsdom rechnet kein Layout, also steht die
      Prüfung an der Regel selbst.
    */
    expect(lot).toMatch(/\.lage-zeile \{ display: flex; flex-direction: row; flex-wrap: wrap;/);
    expect(lot).toMatch(/@media \(max-width: 759px\) \{\s*\.lage-zeile \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
    // Keine eigenen Linien mehr: der Stand steht im Seitenkopf (E24).
    expect(lot.slice(lot.indexOf('.lage-zeile {'), lot.indexOf('.lage-punkt {'))).not.toMatch(/border/);
    expect(lesen('index.css')).not.toMatch(/\.kennzahlen? \{/);
  });
});

describe('Eine Kennzahl mit Ziel', () => {
  it('ist ein Link dorthin', () => {
    render(
      <MemoryRouter>
        <Metric label="Überfällig" value="€ 800,00" to="/invoices?status=%C3%9Cberf%C3%A4llig" />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /Überfällig/ })).toHaveAttribute(
      'href',
      '/invoices?status=%C3%9Cberf%C3%A4llig',
    );
  });

  it('und ohne Ziel keiner', () => {
    render(<Metric label="Offen" value="€ 0,00" />);
    expect(screen.queryByRole('link')).toBeNull();
  });
});

/*
  Laden ohne Springen (Analyse 10.10.2026): solange die Grundlage fehlt, steht
  ein Platzhalter in der Form des späteren Werts — nicht ein Wert, der nur so
  aussieht wie einer.
*/
describe('Eine Kennzahl, die lädt', () => {
  it('zeigt Platzhalter statt Wert und Zusatz', () => {
    render(<Metric label="Offen" value="€ 0,00" hint="3 Rechnungen" bereit={false} />);
    expect(screen.getAllByRole('status')).toHaveLength(2);
    expect(screen.queryByText('€ 0,00')).toBeNull();
    expect(screen.queryByText('3 Rechnungen')).toBeNull();
  });

  it('der Platzhalter des Zusatzes hat die Form, die man ihm gibt — bricht der Zusatz um, bricht er mit', () => {
    const { container } = render(
      <Metric label="Saldo" value="+1:00" hint="58 Tage ohne Buchung" bereit={false} zusatzMuster="000 Tage ohne Buchung — unvollständig" />,
    );
    const zusatz = container.querySelector('.lage-zusatz');
    expect(zusatz?.querySelector('.skeleton-text')?.getAttribute('data-muster')).toBe('000 Tage ohne Buchung — unvollständig');
  });

  it('ohne Angabe von „bereit“ bleibt sie, wie sie war', () => {
    render(<Metric label="Offen" value="€ 0,00" hint="3 Rechnungen" />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('€ 0,00')).toBeInTheDocument();
  });
});

/*
  PLANLINIE (E30): im Schriftfeld steht Gemessenes in Mono. Ein Wort ohne
  Ziffer („Pauschal“, „Aktiv“) ist keine Messung und bleibt in der Schrift
  des Textes.
*/
describe('Kennzahl — Wort oder Zahl', () => {
  it('ein Wort ohne Ziffer trägt die Klasse für die Textschrift', () => {
    render(<MemoryRouter><Metric label="Abrechnung" value="Pauschal" /></MemoryRouter>);
    expect(screen.getByText('Pauschal')).toHaveClass('lage-wert', 'lage-wert-wort');
  });

  it('Gegenprobe: eine Zahl bleibt gemessen', () => {
    render(<MemoryRouter><Metric label="Beginn" value="07.10.2026" /><Metric label="Aktiv" value={8} /></MemoryRouter>);
    expect(screen.getByText('07.10.2026')).not.toHaveClass('lage-wert-wort');
    expect(screen.getByText('8')).not.toHaveClass('lage-wert-wort');
  });
});
