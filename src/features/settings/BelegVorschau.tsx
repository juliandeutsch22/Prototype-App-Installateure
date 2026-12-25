import type { ReactNode } from 'react';
import type { Company } from '@/types';
import { firmenZeilen, istZeichenbar } from '@/lib/pdfBriefkopf';
import { fussSpalten, GRAU, LINIE, TINTE, type Rgb } from '@/lib/belegLayout';

/**
 * KOPF UND FUSS EINES BELEGS, LIVE AUS DEN FELDERN (D4-I4, D4-C6): man sieht,
 * was man ändert, bevor ein Beleg hinausgeht.
 *
 * Zeilen, Reihenfolge und Farben kommen aus `belegLayout.ts` und
 * `pdfBriefkopf.ts`, denselben Funktionen, die das PDF zeichnen — eine eigene
 * Fassung zeigte früher oder später etwas anderes als der Beleg. Größer als
 * auf dem Papier, damit man es am Telefon lesen kann.
 *
 * Papier bleibt weiß, auch in der dunklen Darstellung.
 */
const farbe = (f: Rgb) => `rgb(${f.join(' ')})`;

function Papier({ titel, children, testid }: { titel: string; children: ReactNode; testid: string }) {
  return (
    <figure className="beleg-vorschau" data-testid={testid}>
      <figcaption className="text-meta text-ink-muted">{titel}</figcaption>
      <div className="beleg-papier bg-white" style={{ color: farbe(GRAU) }}>{children}</div>
    </figure>
  );
}

export function BriefkopfVorschau({ betrieb }: { betrieb: Pick<Company, 'name' | 'addressLine' | 'contactLine' | 'logoUrl'> }) {
  return (
    <Papier titel="Oben auf jedem Beleg" testid="vorschau-briefkopf">
      <div className="beleg-kopf" style={{ borderColor: farbe(LINIE) }}>
        <div className="min-w-0">
          <p className="beleg-name" style={{ color: farbe(TINTE) }}>{betrieb.name || 'Firma'}</p>
          {firmenZeilen(betrieb).map((z) => <p key={z}>{z}</p>)}
        </div>
        {istZeichenbar(betrieb.logoUrl) && <img src={betrieb.logoUrl} alt="" className="beleg-logo" />}
      </div>
    </Papier>
  );
}

export function FussVorschau({ betrieb }: { betrieb: Company }) {
  return (
    <Papier titel="Unten auf jedem Beleg" testid="vorschau-fuss">
      <div className="beleg-fuss" style={{ borderColor: farbe(LINIE) }}>
        {fussSpalten(betrieb).filter((s) => s.length > 0).map((s) => (
          <div key={s[0]} className="min-w-0">{s.map((z) => <p key={z}>{z}</p>)}</div>
        ))}
      </div>
    </Papier>
  );
}
