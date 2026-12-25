import Button from '@/components/Button';
import { FormGrid, InputField, SelectField } from '@/components/Field';
import ZahlFeld from '@/components/ZahlFeld';
import { discountLabel } from '@/features/invoices/totals';
import { euro } from '@/lib/betrag';
import { gleicherRabatt } from '@/lib/kundenKonditionen';
import { prozent } from '@/lib/menge';
import type { InvoiceDiscount } from '@/types';
import { nachlassAus, nachlassEingabe, type NachlassEingabe } from './gesamtnachlass';

/**
 * NACHLASS AUF DIE ANGEBOTSSUMME (A-7, Durchsicht 23.11.2026).
 *
 * Bis hierher gab es ihn nur aus der Kundenakte oder aus einem Vorbild, und
 * er ließ sich nur weglassen: „3 % bei Annahme bis Freitag“ musste in jede
 * Position einzeln. Jetzt in Prozent oder als Betrag, mit der Bezeichnung,
 * die auf dem Angebot steht — wie der Rabatt der Rechnung.
 *
 * Zugeklappt, solange es keinen gibt: die meisten Angebote haben keinen.
 */
export default function Gesamtnachlass({ wert, onWert, vorgabe, abzug }: {
  wert: NachlassEingabe | null;
  onWert: (neu: NachlassEingabe | null) => void;
  /** Der Nachlass aus der Kundenakte. */
  vorgabe: InvoiceDiscount | null;
  /** Was er vom Netto abzieht. */
  abzug: number;
}) {
  const rabatt = nachlassAus(wert);
  const lautKunde = !!vorgabe && gleicherRabatt(rabatt, vorgabe);
  const ausKunde = vorgabe && !lautKunde && (
    <Button variant="ghost" onClick={() => onWert(nachlassEingabe(vorgabe))}>
      Nachlass laut Kunde abziehen ({prozent(vorgabe.value)})
    </Button>
  );

  if (!wert) {
    return (
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          variant="ghost"
          onClick={(e) => {
            const formular = e.currentTarget.closest<HTMLElement>('.angebot-formular');
            onWert({ mode: 'percent', value: '', label: '' });
            // Der Knopf weicht den Feldern: weiter geht es im Betrag.
            window.setTimeout(() => formular?.querySelector<HTMLInputElement>('#anqnachlass')?.focus());
          }}
        >
          Nachlass hinzufügen
        </Button>
        {ausKunde}
      </div>
    );
  }
  return (
    <div role="group" aria-label="Nachlass auf die Summe" className="mt-4 space-y-4 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h3 className="section-label">Nachlass auf die Summe</h3>
        <span className="text-meta text-ink-muted">
          {/* So steht er auf dem Angebot. */}
          {rabatt && <>{discountLabel(rabatt)}{lautKunde && ' laut Kunde'}: − {euro(abzug)}</>}
        </span>
      </div>
      <FormGrid>
        <SelectField
          id="anqnachlassart"
          label="Nachlass in"
          value={wert.mode}
          onChange={(e) => onWert({ ...wert, mode: e.target.value as NachlassEingabe['mode'] })}
        >
          <option value="percent">Prozent</option>
          <option value="amount">Euro</option>
        </SelectField>
        <ZahlFeld
          id="anqnachlass"
          label="Nachlass"
          einheit={wert.mode === 'percent' ? '%' : '€'}
          value={wert.value}
          onChange={(text) => onWert({ ...wert, value: text })}
        />
      </FormGrid>
      <InputField
        id="anqnachlassname"
        label="Bezeichnung auf dem Angebot"
        placeholder="z. B. Nachlass bei Annahme bis Freitag"
        value={wert.label}
        onChange={(e) => onWert({ ...wert, label: e.target.value })}
      />
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" onClick={() => onWert(null)}>Rabatt weglassen</Button>
        {ausKunde}
      </div>
    </div>
  );
}
