import Button from '@/components/Button';
import { FormGrid, InputField } from '@/components/Field';
import Icon from '@/components/Icon';
import IconButton from '@/components/IconButton';
import WachsendesTextfeld from '@/components/WachsendesTextfeld';
import { euro } from '@/lib/betrag';
import { cent, discountLabel, type InvoicePosition } from './totals';
import type { BaustelleAngabe, nachlassJe } from './sammelrechnung';

/*
  DER BLOCK EINER BAUSTELLE IN DER VORSCHAU (E-F5): oben, wo und wann sie
  geleistet wurde, unten ihre Summe — wie auf dem Beleg.
*/

/** Die Zeile der Baustelle: Bezeichnung und Leistungszeitraum. Die erste ist die der Rechnung und bleibt. */
export function BaustellenAnfang({ zeile, angabe, erste, laeuft, onAendern, onEntfernen }: {
  zeile: InvoicePosition;
  angabe: BaustelleAngabe;
  erste: boolean;
  /** Es wird gerade zusammengestellt — das Ergebnis brächte eine entfernte zurück. */
  laeuft: boolean;
  onAendern: (patch: Partial<InvoicePosition>) => void;
  onEntfernen: () => void;
}) {
  const nr = angabe.projectNumber;
  return (
    <tr className="pos-zeile-text pos-baustelle">
      <td colSpan={5}>
        <WachsendesTextfeld aria-label={`Baustelle ${nr}: Bezeichnung`} className="position-titel" value={zeile.label} onWert={(label) => onAendern({ label })} />
        <FormGrid>
          <InputField id={`leistung-von-${nr}`} label="Leistung von" type="date" value={angabe.von}
            onChange={(e) => onAendern({ baustelle: { ...angabe, von: e.target.value } })} />
          <InputField id={`leistung-bis-${nr}`} label="Leistung bis" type="date" value={angabe.bis}
            onChange={(e) => onAendern({ baustelle: { ...angabe, bis: e.target.value } })} />
        </FormGrid>
      </td>
      <td className="pos-weg">
        {!erste && (
          <IconButton label={`Baustelle ${nr} von der Rechnung nehmen`} tone="danger" disabled={laeuft} onClick={onEntfernen}>
            <Icon name="papierkorb" size={22} />
          </IconButton>
        )}
      </td>
    </tr>
  );
}

/** Der Schluss des Blocks: eine Zeile dazu, der Nachlass, die Summe. */
export function BaustellenEnde({ angabe, summe, nachlass, onNeu }: {
  angabe: BaustelleAngabe;
  summe: number;
  nachlass: ReturnType<typeof nachlassJe>[number];
  onNeu: (label?: string, qty?: number, unit?: string) => void;
}) {
  return (
    <tr className="pos-zeile-text pos-baustelle-ende" data-ende={angabe.projectNumber}>
      <td colSpan={5}>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" groesse="klein" aria-label={`Position zur Baustelle ${angabe.projectNumber} hinzufügen`} onClick={() => onNeu()}>
              Position hinzufügen
            </Button>
            <Button variant="ghost" groesse="klein" aria-label={`Anfahrt zur Baustelle ${angabe.projectNumber} hinzufügen`} onClick={() => onNeu('Anfahrt', 1, 'Pauschale')}>
              Anfahrt
            </Button>
          </div>
          <dl className="ml-auto text-right">
            {nachlass.rabatt && nachlass.betrag > 0 && (
              <div className="flex justify-end gap-3 text-danger">
                <dt>{discountLabel(nachlass.rabatt)}</dt>
                <dd className="pos-summe">−{euro(nachlass.betrag)}</dd>
              </div>
            )}
            <div className="flex justify-end gap-3">
              <dt>Summe Baustelle {angabe.projectNumber}</dt>
              <dd className="pos-summe">{euro(cent(summe - nachlass.betrag))}</dd>
            </div>
          </dl>
        </div>
      </td>
      <td className="pos-weg" />
    </tr>
  );
}
