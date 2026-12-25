import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/*
  EIN BAUSTEIN, ÜBERALL GLEICH (E72, 09.11.2026). Der Auftraggeber: Knöpfe
  „sehen aus wie schlecht platzierter Text … wichtig ist, dass diese global
  einheitlich überarbeitet werden“, und „die Abstände sind nicht einheitlich“.
  Hier stehen die zentralen Regeln, die jede Stelle der App erben — geprüft
  am Stil und am Quelltext, damit keine Einzelstelle sie wieder unterläuft.
*/
const stil = (datei: string) => readFileSync(join('src/styles', datei), 'utf8');
const INDEX = readFileSync('src/index.css', 'utf8');
const LOT = stil('lot.css');
const AKTEN = stil('lot-akten.css');
const BLATT = stil('lot-blatt.css');
const PLATTFORM = stil('lot-plattform.css');

/** Die Zeile mit der Regel für genau diesen Selektor. */
function regel(quelle: string, selektor: string): string {
  const zeile = quelle.split('\n').find((z) => z.trim().startsWith(`${selektor} {`));
  expect(zeile, `Regel für ${selektor}`).toBeDefined();
  return zeile!;
}

function tsxDateien(ordner: string): string[] {
  return readdirSync(ordner).flatMap((name) => {
    const pfad = join(ordner, name);
    if (statSync(pfad).isDirectory()) return tsxDateien(pfad);
    return pfad.endsWith('.tsx') ? [pfad] : [];
  });
}

describe('Handlungen sehen aus wie Knöpfe', () => {
  // E74 (10.11.2026): das ✕ ohne Rahmen statt des gerahmten Worts (E72). Gegenprobe: die Regel aus E72 ist rot.
  it('„Schließen“ im Fenster ist das ✕: schlicht, 48 px, kein unterstrichenes Wort', () => {
    const r = regel(LOT, '.fenster-schliessen');
    expect(r).toContain('border: 0');
    expect(r).toContain('width: 3rem; height: 3rem;');
    expect(r).not.toContain('border: 1px solid');
    expect(r).not.toContain('text-decoration: underline');
  });

  it('die Sammelleiste ist ein Blatt mit Haupt- und Zweitknopf, ohne feste Farben', () => {
    const leiste = regel(LOT, '.sammelleiste');
    expect(leiste).toContain('border: 1px solid var(--border-strong)');
    expect(leiste).toContain('background: var(--surface)');
    expect(leiste).not.toMatch(/#[0-9a-f]{3,6}|border-radius/i);
    expect(regel(LOT, '.sammel-knopf')).toContain('background: var(--brand)');
    const text = regel(LOT, '.sammel-text');
    expect(text).toContain('border: 1px solid var(--border-strong)');
    expect(text).not.toContain('text-decoration: underline');
  });

  it('der nächste Schritt in einer Arbeitszeile ist ein Zweitknopf, keine eigene Petrol-Gestalt', () => {
    const r = regel(LOT, '.arbeitszeile-schritt');
    expect(r).toContain('border: 1px solid var(--border-strong)');
    expect(r).toContain('color: var(--text)');
    expect(r).not.toContain('var(--petrol)');
  });

  it('die Knöpfe der Plattform behalten ihr Polster', () => {
    expect(PLATTFORM).not.toMatch(/button \{[^}]*padding-inline: 0/);
  });
});

describe('Aufklapper haben eine Gestalt', () => {
  // Die Kurzzeile der Akten (`kurz-kopf`) ist eine Zeile mit Name, Wert und eigenem „›“ — kein Aufklapper-Kopf.
  it('jedes <summary> trägt den einheitlichen Kopf mit Pfeil', () => {
    const ohne = tsxDateien('src').flatMap((pfad) =>
      [...readFileSync(pfad, 'utf8').matchAll(/<summary(?![^>]*(weiteres-kopf|kurz-kopf))[^>]*>/g)].map((m) => `${pfad}: ${m[0]}`));
    expect(ohne).toEqual([]);
  });

  it('der Pfeil dreht sich an jedem offenen Aufklapper, nicht nur an `.weiteres`', () => {
    expect(LOT).toContain("details[open] > .weiteres-kopf::after, .weiteres-knopf[aria-expanded='true']::after {");
  });
});

describe('Abstände im Takt', () => {
  it('der Formularfuß am Handy: feste Anteile 2 : 3 — gleiche Breite in jedem Zustand, Luft um „Abbrechen“', () => {
    const r = regel(INDEX, '.aktionsleiste-knoepfe');
    expect(r).toContain('grid-template-columns: minmax(0, 2fr) minmax(0, 3fr)');
    // Eine Spalte nach Inhalt ließ den Speichern-Knopf zwischen „Verwerfen“ und Platzhalter springen.
    expect(r).not.toContain('auto');
  });

  it('das Suchfenster liegt am Handy an der Stelle der Kopfinsel (D1-C8), die Nummer daneben bricht nicht', () => {
    expect(LOT).toMatch(/@media \(max-width: 759px\) \{\s*\.suchfenster \{ top: max\(0\.5rem, var\(--sicher-oben\)\); left: 0\.5rem; right: 0\.5rem;/);
    // Bleibt gleich: ab dem Tablet das Fenster in der Mitte.
    expect(regel(LOT, '.suchfenster')).toContain('top: 12vh; left: 1rem; right: 1rem; margin: 0 auto;');
    expect(regel(LOT, '.such-nebeninfo')).toContain('white-space: nowrap');
  });

  it('die Gruppenköpfe im Mehr-Blatt klein und leise mit Linie — ohne Versalien (E103)', () => {
    const r = regel(LOT, '.mehr-gruppe');
    expect(r).toContain('font-size: var(--groesse-klein);');
    expect(r).toContain('color: var(--text-muted);');
    expect(r).not.toMatch(/uppercase|letter-spacing/);
    expect(LOT).toContain(".mehr-gruppe::after { content: ''; flex: 1; height: 1px; background: var(--border); }");
  });

  // E101: „überall dieselbe Form“. Gegenprobe: an sechs Stellen stand noch die Raute.
  it('das Senkblei hat überall dieselbe Form', () => {
    for (const datei of readdirSync('src/styles').filter((d) => d.endsWith('.css'))) {
      expect(readFileSync(`src/styles/${datei}`, 'utf8'), datei).not.toMatch(/polygon\(50% 0, 100% 40%/);
    }
  });

  it('der Untertext einer Blattzeile ohne Zusatzabstand — zwei Textzeilen ergeben genau 72 px', () => {
    expect(BLATT).toMatch(/\.zeile-meta \{ line-height: 1\.5rem; margin-top: 0; \}/);
  });

  it('Zeilen in Fenstern stehen auf der Flucht des Fensters', () => {
    expect(INDEX).toContain(':is(.fenster-inhalt, .blatt-inhalt) .zeile { padding-inline: 0; }');
  });

  it('Blätter einer Akte liegen eine Zelle auseinander (24 px, nicht 32 → 48)', () => {
    expect(regel(AKTEN, '.akten-spalte')).toContain('gap: 1.5rem');
  });

  it('Felder einer Bearbeiten-Gruppe stoßen nicht aneinander', () => {
    const r = regel(AKTEN, '.akten-editor-gruppe');
    expect(r).toContain('display: grid');
    expect(r).toContain('gap: 1rem');
  });

  // Seit E76 einen Pixel innen: klebend lag die Leiste über der linken Linie des Blatts.
  it('der Formularfuß im Blatt reicht von der Linie links bis zur Kante rechts und steht auf der 24-px-Flucht', () => {
    // V10: innerhalb der echten Kontur, links und rechts gleich.
    expect(BLATT).toMatch(/> \.karte-koerper \.aktionsleiste \{ margin: 1\.5rem var\(--blatt-rand-minus\) -24px; padding: 12px var\(--blatt-rand\); \}/);
  });
});
