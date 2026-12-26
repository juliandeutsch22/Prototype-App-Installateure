import Button from '@/components/Button';
import { InputField } from '@/components/Field';
import Icon from '@/components/Icon';
import IconButton from '@/components/IconButton';
import InfoHint from '@/components/InfoHint';
import type { SammelBaustelle } from '@/lib/db/invoices';

/** Welche Baustellen zur gewählten auf dieselbe Rechnung kommen (E-F5) — unter der Baustelle, vor dem Zusammenstellen. */
export default function WeitereBaustellen({ liste, fest, bis, laedt, laeuft, onWaehlen, onEntfernen, onBis }: {
  liste: readonly SammelBaustelle[];
  /** Beim Ersatz einer Rechnung: nichts dazunehmen, kein Stichtag. */
  fest: boolean;
  bis: string;
  laedt: boolean;
  /** Während zusammengestellt wird, bleibt die Auswahl stehen: das Ergebnis brächte eine weggelassene zurück. */
  laeuft: boolean;
  onWaehlen: () => void;
  onEntfernen: (projectNumber: string) => void;
  onBis: (tag: string) => void;
}) {
  if (liste.length === 0) {
    return (
      <div>
        <Button variant="ghost" loading={laedt} onClick={onWaehlen}>Weitere Baustellen auf dieselbe Rechnung</Button>
        <InfoHint about="die Sammelrechnung">
          Jede Baustelle steht auf der Rechnung mit ihrem Leistungszeitraum, ihren Positionen und ihrer Summe; bezahlt, gemahnt
          und storniert wird die Rechnung als eine. Zur Auswahl stehen die Baustellen desselben Empfängers mit offener Leistung;
          die Suche findet auch die übrigen.
        </InfoHint>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div>
        <span className="teil-titel">Weitere Baustellen auf dieser Rechnung</span>
        <ul className="divide-y divide-line">
          {liste.map((b) => (
            <li key={b.projectNumber} className="flex min-h-touch items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="nr">{b.projectNumber}</span>
                {[b.bezeichnung, b.customerName].filter(Boolean).map((t) => ` · ${t}`).join('')}
              </span>
              <IconButton label={`Baustelle ${b.projectNumber} weglassen`} tone="danger" disabled={laeuft} onClick={() => onEntfernen(b.projectNumber)}>
                <Icon name="papierkorb" size={22} />
              </IconButton>
            </li>
          ))}
        </ul>
      </div>
      {!fest && (
        <>
          <Button variant="secondary" loading={laedt} onClick={onWaehlen}>Auswahl ändern</Button>
          <InputField
            id="sammel-bis" label="Nur Leistungen bis (Stichtag, freiwillig)" type="date" value={bis} onChange={(e) => onBis(e.target.value)}
            hint="Gilt für alle Baustellen nach Aufwand. Leer: alles, was offen ist."
          />
        </>
      )}
    </div>
  );
}
