import { discountLabel } from '@/features/invoices/totals';
import { euro } from '@/lib/betrag';
import type { Quote } from '@/types';
import PositionenTabelle from './PositionenTabelle';
import '@/styles/ansicht-angebotsformular.css';

type Stand = Parameters<typeof PositionenTabelle>[0]['q'];

/**
 * DIE RECHTE ZONE AM SCHREIBTISCH (D2-I4, Durchsicht 23.11.2026): dieselbe
 * Tabelle, die auf der Angebotsseite und beim Kunden steht. Vorher war diese
 * Hälfte des Blatts leer, und ein Tippfehler im Preis fiel erst am fertigen
 * Angebot auf.
 */
export default function AngebotVorschau({ q }: { q: Stand }) {
  return (
    <aside className="angebot-vorschau" aria-label="So sieht es der Kunde">
      <h3 className="section-label">So sieht es der Kunde</h3>
      {q.positions.length === 0
        ? <p className="mt-2 text-meta text-ink-muted">Jede Position mit Bezeichnung und Menge steht hier so, wie sie auf dem Angebot steht.</p>
        : <PositionenTabelle q={q} />}
    </aside>
  );
}

/** Die Summen bis Schreibtischbreite, Zeile für Zeile wie auf dem Angebot (D2-P7). Brutto folgt in `AngebotBrutto`. */
export function AngebotSummen({ q }: { q: Pick<Quote, 'discount' | 'discountAmount' | 'subtotalNetto' | 'totalNetto' | 'vatRate' | 'totalVat'> }) {
  const zeile = (wort: string, wert: string) => <div><dt>{wort}</dt><dd>{wert}</dd></div>;
  return (
    <dl className="angebot-summen">
      {(q.discountAmount ?? 0) > 0 && q.discount && <>
        {zeile('Zwischensumme', euro(q.subtotalNetto))}
        {zeile(discountLabel(q.discount), `- ${euro(q.discountAmount ?? 0)}`)}
      </>}
      {zeile('Netto', euro(q.totalNetto))}
      {zeile(`USt. ${Math.round(q.vatRate * 100)}%`, euro(q.totalVat))}
    </dl>
  );
}

/**
 * DIE BRUTTOSUMME KLEBT ÜBER DEM FUSS (D2-I4): wer an der achten Position
 * tippt, sieht am Handy, was herauskommt, und am Ende steht sie an ihrem
 * Platz unter USt — eine Zeile, nicht zwei. Solange noch nichts zu rechnen
 * ist, klebt sie nicht: „€ 0,00“ nähme nur Platz weg.
 */
export function AngebotBrutto({ betrag }: { betrag: number }) {
  return <p className="angebot-brutto" data-klebt={betrag > 0 ? '' : undefined}><span>Brutto</span><b>{euro(betrag)}</b></p>;
}
