import { describe, it, expect } from 'vitest';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { inMehrzahl } from '@/components/mehrzahl';

/**
 * „Die Abwesenheiten konnte nicht geladen werden“ stand bis 26.12.2026 an gut
 * einem Dutzend Stellen: Die Ansichten merken sich nur den Text, und die
 * Mehrzahl ging an der Aufrufstelle verloren. Hier steht jeder Text mit „die“,
 * „deine“, „weitere“ oder „offene“, der in den Satz von `TeilFehler` kommt.
 * Ein neuer fällt auf, bis jemand ihn einordnet — ob „die …“ Einzahl oder
 * Mehrzahl ist, sieht kein Muster allein.
 */
const EINZAHL = [
  'Die Belegschaft',
  'Die Liste der Auszahlungen',
  'Die Liste der früheren Ausführungen',
  'Die Liste „Heute im Dienst“',
  'Die Materialbereitschaft',
  'die Anschrift des Kunden (für das PDF)',
];
const MEHRZAHL = [
  'Deine Einstellungen',
  'Die Abwesenheiten',
  'Die Anpassungen des Urlaubsanspruchs',
  'Die Baustellen',
  'Die Baustellendaten',
  'Die Gesamtstunden der Baustellen',
  'Die Handwerksscheine',
  'Die Hinweise vor der Verjährung von Urlaub',
  'Die Kennzeichen aus Buchungen',
  'Die Kunden',
  'Die Markierungen im Kalender',
  'Die Pläne',
  'Die Termine',
  'Die Wartungen dieser Baustelle',
  'Die kommenden Einsätze',
  'Die Änderungen nach dem Monatsabschluss',
  'Offene Anträge und Arbeitstage',
  'die Angebote',
  'die Annahme-Links',
  'die Baustellen',
  'die Beteiligten',
  'die Eingänge',
  'die Einsätze',
  'die Handwerksscheine',
  'die Liegenschaften',
  'die Nachrichten',
  'die Rechnungen',
  'die Stunden dieser Baustelle',
  'die Termine',
  'die Tops',
  'die Wartungen',
];

function texte(): string[] {
  const funde = new Set<string>();
  const dateien = execSync('git ls-files -co --exclude-standard src', { encoding: 'utf8' }).split('\n');
  for (const datei of dateien.filter((f) => /\.tsx?$/.test(f) && !f.includes('/muster/'))) {
    const text = readFileSync(datei, 'utf8');
    for (const m of text.matchAll(/<TeilFehler\s+was="([^"]+)"/g)) funde.add(m[1]);
    // Der Text wandert über einen Zustand hierher: gesetzt, benannt oder gleich an Ort und Stelle.
    for (const m of text.matchAll(/setNebenFehler\('([^']+)'\)/g)) funde.add(m[1]);
    // Beim Zusammenstellen einer Rechnung meldet der ausgelagerte Teil (E-F5), die Ansicht setzt.
    for (const m of text.matchAll(/\bmelde\('([^']+)'\)/g)) funde.add(m[1]);
    for (const m of text.matchAll(/type NebenTeil = ([^;]+);/g)) for (const t of m[1].matchAll(/'([^']+)'/g)) funde.add(t[1]);
    for (const m of text.matchAll(/<TeilFehler was=\{[^}]*\?\? '([^']+)'\}/g)) funde.add(m[1]);
  }
  return [...funde].filter((t) => /^(die|deine|weitere|offene) /i.test(t)).sort();
}

describe('Die Texte von TeilFehler', () => {
  it('jeder „die …“-Text der App ist eingeordnet und wird richtig gebeugt', () => {
    expect(texte()).toEqual([...EINZAHL, ...MEHRZAHL].sort());
    expect(EINZAHL.filter(inMehrzahl)).toEqual([]);
    expect(MEHRZAHL.filter((t) => !inMehrzahl(t))).toEqual([]);
  });

  it('Der, Das und Fragesätze bleiben Einzahl', () => {
    for (const t of ['Der Kontenrahmen', 'das Material', 'Dein Stammdatenblatt', 'Was schon ausbezahlt ist,', '„Noch einzuplanen“']) {
      expect(inMehrzahl(t), t).toBe(false);
    }
  });
});
