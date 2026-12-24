import { useEffect, useState } from 'react';
import type { WithId } from '@/lib/db/core';
import type { Invoice, Mahnung } from '@/types';
import ConfirmDialog from '@/components/ConfirmDialog';
import { InputField } from '@/components/Field';
import { useToast } from '@/components/Toast';
import { mahnkostenVerzichtAufheben, mahnkostenVerzichten, mahnungZuruecknehmen } from '@/lib/db/invoices';
import { euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import { TEXTE, type Mahnstufe } from './mahnung';

export type MahnFolge =
  | { art: 'zuruecknehmen'; inv: WithId<Invoice>; mahnung: Mahnung }
  | { art: 'verzichten'; inv: WithId<Invoice>; offen: number }
  | { art: 'aufheben'; inv: WithId<Invoice> };

/** Die Rückfragen dazu — der Grund ist Pflicht, die Datenbank verlangt ihn ebenso; der Dialog bleibt bei einem Fehler offen. */
export default function MahnFolgeFenster({ folge: offen, onClose }: { folge: MahnFolge | null; onClose: () => void }) {
  const toast = useToast();
  const [grund, setGrund] = useState('');
  // Beim Schließen läuft der Dialog noch aus — bis dahin behält er seinen Text.
  const [zuletzt, setZuletzt] = useState<MahnFolge | null>(null);
  useEffect(() => {
    if (!offen) return;
    setGrund('');
    setZuletzt(offen);
  }, [offen]);
  const folge = offen ?? zuletzt;
  const nummer = folge?.inv.invoiceNumber ?? '';
  const schreiben = folge?.art === 'zuruecknehmen' ? TEXTE[folge.mahnung.stufe as Mahnstufe]?.titel ?? 'Mahnung' : '';

  async function ausfuehren() {
    if (!offen || !folge) return;
    const text = grund.trim();
    if (folge.art !== 'aufheben' && !text) throw new Error('Bitte einen Grund angeben — er steht an der Rechnung.');
    if (folge.art === 'zuruecknehmen') {
      await mahnungZuruecknehmen(folge.mahnung.id, text);
      toast.success(`${schreiben} zurückgenommen`);
    } else if (folge.art === 'verzichten') {
      await mahnkostenVerzichten(folge.inv.id, text);
      toast.success(`Auf Mahnkosten verzichtet: ${euro(folge.offen)}`);
    } else {
      await mahnkostenVerzichtAufheben(folge.inv.id);
      toast.success('Verzicht aufgehoben');
    }
    onClose();
  }

  return (
    <ConfirmDialog
      open={!!offen}
      title={
        folge?.art === 'verzichten' ? 'Auf Mahnkosten verzichten?'
          : folge?.art === 'aufheben' ? 'Verzicht aufheben?'
            : `${schreiben} zurücknehmen?`
      }
      message={
        folge?.art === 'verzichten'
          ? `${euro(folge.offen)} Mahnspesen und Zinsen zu ${nummer} fordert der Betrieb dann nicht mehr. Es wird keine Zahlung gebucht.`
          : folge?.art === 'aufheben'
            ? `Die Mahnkosten zu ${nummer} stehen dann wieder als offen da.`
            : folge
              ? `${nummer} geht auf den Stand vor dem ${datumAT(folge.mahnung.datum)} zurück: Stufe, Frist und Mahnspesen. Das Schreiben bleibt als zurückgenommen an der Rechnung stehen.`
              : undefined
      }
      confirmLabel={folge?.art === 'verzichten' ? 'Verzichten' : folge?.art === 'aufheben' ? 'Verzicht aufheben' : 'Zurücknehmen'}
      confirmTone="primary"
      mitEnter
      onCancel={onClose}
      onConfirm={ausfuehren}
    >
      {folge && folge.art !== 'aufheben' && (
        <InputField
          id="mahnfolge-grund" label="Grund" required pflicht maxLength={500} value={grund}
          onChange={(e) => setGrund(e.target.value)}
          placeholder={folge.art === 'verzichten' ? 'z. B. Stammkunde' : 'z. B. Zahlung war schon da'}
        />
      )}
    </ConfirmDialog>
  );
}
