import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * EINE KLASSE, EIN ORT (Paket 17). Alle Stile der App gelten überall: heißt
 * ein neuer Baustein wie einer in einer anderen Datei, verstellt er ihn, ohne
 * dass jemand die andere Seite ansieht. So gesehen: die Angaben im Fenster
 * „Einsatz verschieben“ hießen zuerst wie die Kopfzeile der Einsatzkarte auf
 * „Heute“ (`.einsatz-angaben`) und stellten deren Angaben untereinander.
 *
 * Verglichen wird, was die Form festlegt: eine Regel nur aus Klassennamen,
 * die `display` setzt. Verfeinerungen (`.a .b`, `.a:hover`) sind frei.
 */
const GEWOLLT: Record<string, string> = {
  'mo-wt': 'der Monat am Tablet (V11) zeigt den langen Wochentag; seine Regeln stehen bei denen von V11',
  'mo-wt-kurz': 'dieselbe Stelle: neben dem langen steht dort kein kurzer Wochentag',
  'ue-filter': 'die Zeiten-Übersicht ordnet ihre Steuerung ab 760 px in eine Zeile (V11), die Gruppen lösen sich dafür auf',
  'ue-steuerung': 'dieselbe Stelle',
  'ue-steuerung-rechts': 'dieselbe Stelle',
  'navi-gruppe': 'die Planlinie gestaltet die Gruppenzeile der Leiste neu',
};

function doppelte(dateien: Record<string, string>): string[] {
  const wo = new Map<string, Set<string>>();
  for (const [datei, inhalt] of Object.entries(dateien)) {
    const ohneKommentar = inhalt.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of ohneKommentar.matchAll(/(?<=^|[{};])\s*(\.[\w-]+(?:\s*,\s*\.[\w-]+)*)\s*\{([^{}]*)\}/g)) {
      if (!/\bdisplay\s*:/.test(m[2])) continue;
      for (const k of m[1].matchAll(/\.([\w-]+)/g)) wo.set(k[1], (wo.get(k[1]) ?? new Set()).add(datei));
    }
  }
  return [...wo].filter(([, d]) => d.size > 1).map(([k]) => k).sort();
}

describe('Eine Klasse legt ihre Form in einer Datei fest', () => {
  const dateien = Object.fromEntries(
    ['src/index.css', ...readdirSync('src/styles').filter((d) => d.endsWith('.css')).map((d) => `src/styles/${d}`)]
      .map((d) => [d, readFileSync(d, 'utf8')]),
  );

  it('keine Klasse kommt aus zwei Dateien — außer den genannten', () => {
    expect(doppelte(dateien).filter((k) => !(k in GEWOLLT))).toEqual([]);
  });

  it('Gegenprobe: derselbe Name in einer zweiten Datei fällt auf, eine Verfeinerung nicht', () => {
    const mehr = (regel: string) => doppelte({ ...dateien, 'neu.css': regel });
    expect(mehr('.einsatz-angaben { display: flex; flex-direction: column; }')).toContain('einsatz-angaben');
    expect(mehr('.fenster .einsatz-angaben { display: flex; }')).not.toContain('einsatz-angaben');
  });
});
