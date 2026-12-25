import { useEffect, useState } from 'react';
import ConfirmDialog from '@/components/ConfirmDialog';
import { CheckboxField, InputField } from '@/components/Field';
import { useToast } from '@/components/Toast';
import { ruecklassFaelligStellen } from '@/lib/db/invoices';
import { cent, euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import type { Invoice } from '@/types';
import { offenerRuecklass, ruecklassFaelligAm } from './zahlstand';

/** Deckungsrücklässe, die fällig werden sollen: nach einer Schlussrechnung alle, sonst der einer Teilrechnung. */
export interface RuecklassFaellig {
  teile: (Invoice & { id: string })[];
  /** Vorgeschlagener Tag — der Fälligkeitstag der Schlussrechnung. */
  tag: string;
  /** Die eben ausgestellte Schlussrechnung; ohne sie kommt der Aufruf von der Teilrechnung selbst. */
  schluss?: string;
}

/**
 * DEN DECKUNGSRÜCKLASS MIT DER SCHLUSSRECHNUNG FÄLLIG STELLEN (Durchsicht
 * 23.11.2026, G-3 mit K-2).
 *
 * Der Kunde behält ihn, bis abgerechnet ist; mit der Schlussrechnung löst ihn
 * der Haftrücklass ab. Auf den Teilrechnungen stand dafür ein geschätzter Tag,
 * und zu dem mahnte die App. Der Beleg bleibt, wie er ist — daneben steht,
 * seit wann der Rücklass fällig ist.
 */
export default function RuecklassFaelligDialog({ fall, onClose }: { fall: RuecklassFaellig | null; onClose: () => void }) {
  const toast = useToast();
  const [gewaehlt, setGewaehlt] = useState<string[]>([]);
  const [tag, setTag] = useState('');
  useEffect(() => {
    if (!fall) return;
    setGewaehlt(fall.teile.map((t) => t.id));
    setTag(fall.tag);
  }, [fall]);

  const teile = fall?.teile ?? [];
  const summe = cent(teile.filter((t) => gewaehlt.includes(t.id)).reduce((s, t) => s + offenerRuecklass(t), 0));
  // Ein geleerter Tag nimmt ein früheres Fälligstellen zurück — nur an der Teilrechnung selbst.
  const zuruecknehmen = !fall?.schluss && !tag && !!teile[0]?.ruecklassFaelligGestellt;

  return (
    <ConfirmDialog
      open={!!fall}
      title={fall?.schluss ? 'Deckungsrücklässe fällig stellen?' : 'Deckungsrücklass fällig stellen'}
      message={fall?.schluss
        ? `Mit der Schlussrechnung ${fall.schluss} ist abgerechnet. Was der Kunde von den Teilrechnungen einbehalten hat, wird damit fällig.`
        : teile[0] && `Offen sind ${euro(offenerRuecklass(teile[0]))}, laut Rechnung ${teile[0].invoiceNumber} fällig am ${datumAT(teile[0].ruecklassBis ?? '')}.`}
      confirmLabel={zuruecknehmen ? 'Zurücknehmen' : 'Fällig stellen'}
      confirmTone="primary"
      gesperrt={gewaehlt.length === 0}
      onCancel={onClose}
      onConfirm={async () => {
        if (!tag && !zuruecknehmen) throw new Error('Bitte den Tag angeben, an dem der Rücklass fällig wird.');
        await ruecklassFaelligStellen(gewaehlt, tag || null);
        toast.success(zuruecknehmen
          ? 'Es gilt wieder der Tag auf der Rechnung'
          : `${euro(summe)} Deckungsrücklass am ${datumAT(tag)} fällig`);
        onClose();
      }}
    >
      <div className="space-y-3">
        {teile.length > 1 && teile.map((t) => (
          <CheckboxField
            key={t.id}
            id={`deckung-${t.id}`}
            label={`${t.invoiceNumber}: ${euro(offenerRuecklass(t))}, bisher fällig am ${datumAT(ruecklassFaelligAm(t) ?? '')}`}
            checked={gewaehlt.includes(t.id)}
            onChange={(e) => setGewaehlt((alt) => (e.target.checked ? [...alt, t.id] : alt.filter((x) => x !== t.id)))}
          />
        ))}
        {fall?.schluss && teile.length === 1 && (
          <p className="text-fliess text-ink">
            {`${teile[0].invoiceNumber}: ${euro(offenerRuecklass(teile[0]))}, bisher fällig am ${datumAT(ruecklassFaelligAm(teile[0]) ?? '')}`}
          </p>
        )}
        <InputField id="deckung-tag" label="Fällig am" type="date" value={tag} onChange={(e) => setTag(e.target.value)} />
        {!fall?.schluss && teile[0]?.ruecklassFaelligGestellt && (
          <p className="text-meta text-ink-muted">Ohne Tag gilt wieder der Tag auf der Rechnung.</p>
        )}
      </div>
    </ConfirmDialog>
  );
}
