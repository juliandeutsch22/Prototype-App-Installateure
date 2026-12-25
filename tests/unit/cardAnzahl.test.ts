import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { tsxDateien } from './bedienregelnQuelle';

/*
  DIE ZAHL EINES BLATTS STEHT LEISE NEBEN DEM TITEL. Als „Titel (3)“ geschrieben
  bliebe sie Teil des Titels, und die Seitenhilfe bekäme mit jeder Zahl einen
  neuen Abschnitt.
*/
const zahlImTitel = (q: string) => [...q.matchAll(/<Card\b[^>]*?\btitle=\{[^}]*`[^`]*\(\$\{(?:[^`{}])*\}\)`/g)].map((m) => m[0].slice(0, 80));

describe('Karten', () => {
  it('nennen ihre Zahl als `anzahl`, nicht im Titel', () => {
    expect(tsxDateien().flatMap((d) => zahlImTitel(readFileSync(d, 'utf8')).map((t) => `${d}: ${t}`))).toEqual([]);
  });

  it('Gegenprobe: ein Titel mit Klammerzahl fällt auf, auch mit Bedingung', () => {
    expect(zahlImTitel('<Card title={`Fotos (${n})`}>')).toHaveLength(1);
    expect(zahlImTitel("<Card buendig title={bereit ? `Tops (${tops.length})` : 'Tops'}>")).toHaveLength(1);
    expect(zahlImTitel('<Card title="Fotos" anzahl={n}>')).toEqual([]);
  });
});
