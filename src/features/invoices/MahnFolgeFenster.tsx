import { useEffect, useState } from 'react';
import type { WithId } from '@/lib/db/core';
import type { Invoice, Mahnung } from '@/types';
import ConfirmDialog from '@/components/ConfirmDialog';
import { InputField } from '@/components/Field';
import { useToast } from '@/components/Toast';
import {
  mahnkostenVerzichtAufheben, mahnkostenVerzichten, mahnungZuruecknehmen, rueckgabeKlaeren, rueckgabeWiederOeffnen,
  type RueckgabeNachRechnung,
} from '@/lib/db/invoices';
import { euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import { menge } from '@/lib/menge';
import { TEXTE, type Mahnstufe } from './mahnung';

export type MahnFolge =
  | { art: 'zuruecknehmen'; inv: WithId<Invoice>; mahnung: Mahnung }
  | { art: 'verzichten'; inv: WithId<Invoice>; offen: number }
  | { art: 'aufheben'; inv: WithId<Invoice> }
  // Keine Mahnung, aber dieselbe Rückfrage mit Pflichttext — ein eigenes Fenster wäre eine Kopie davon (G-10).
  | { art: 'rueckgabe'; inv: WithId<Invoice>; rueckgabe: RueckgabeNachRechnung };

/** Titel, Text und Knopf je Rückfrage; `feld` fehlt, wo nichts anzugeben ist. */
function worte(f: MahnFolge): { titel: string; text: string; knopf: string; feld?: { name: string; beispiel: string } } {
  const nummer = f.inv.invoiceNumber;
  switch (f.art) {
    case 'verzichten':
      return {
        titel: 'Auf Mahnkosten verzichten?',
        text: `${euro(f.offen)} Mahnspesen und Zinsen zu ${nummer} fordert der Betrieb dann nicht mehr. Es wird keine Zahlung gebucht.`,
        knopf: 'Verzichten',
        feld: { name: 'Grund', beispiel: 'z. B. Stammkunde' },
      };
    case 'aufheben':
      return {
        titel: 'Verzicht aufheben?',
        text: `Die Mahnkosten zu ${nummer} stehen dann wieder als offen da.`,
        knopf: 'Verzicht aufheben',
      };
    case 'rueckgabe': {
      const ware = `${menge(f.rueckgabe.menge, f.rueckgabe.einheit)} ${f.rueckgabe.artikel}`;
      return f.rueckgabe.geklaertAm
        ? {
            titel: 'Rückgabe wieder öffnen?',
            text: `${ware} zu ${nummer}: Der Vermerk „${f.rueckgabe.vermerk ?? ''}“ entfällt. Solange die Ware zu viel verrechnet ist, steht sie wieder auf der Startseite.`,
            knopf: 'Wieder öffnen',
          }
        : {
            titel: 'Rückgabe geklärt?',
            text: `${ware} zu ${nummer} steht dann nicht mehr auf der Startseite. An der Rechnung und am Zahlstand ändert der Vermerk nichts.`,
            knopf: 'Als geklärt vermerken',
            feld: { name: 'Wie geklärt', beispiel: 'z. B. mit der nächsten Rechnung vereinbart' },
          };
    }
    case 'zuruecknehmen':
      return {
        titel: `${schreibenVon(f.mahnung)} zurücknehmen?`,
        text: `${nummer} geht auf den Stand vor dem ${datumAT(f.mahnung.datum)} zurück: Stufe, Frist und Mahnspesen. Das Schreiben bleibt als zurückgenommen an der Rechnung stehen.`,
        knopf: 'Zurücknehmen',
        feld: { name: 'Grund', beispiel: 'z. B. Zahlung war schon da' },
      };
  }
}

const schreibenVon = (m: Mahnung) => TEXTE[m.stufe as Mahnstufe]?.titel ?? 'Mahnung';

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
  const wort = folge ? worte(folge) : null;

  async function ausfuehren() {
    if (!offen || !folge) return;
    const text = grund.trim();
    if (wort?.feld && !text) {
      throw new Error(folge.art === 'rueckgabe'
        ? 'Bitte angeben, wie es geklärt wurde — es steht an der Rechnung.'
        : 'Bitte einen Grund angeben — er steht an der Rechnung.');
    }
    if (folge.art === 'zuruecknehmen') {
      await mahnungZuruecknehmen(folge.mahnung.id, text);
      toast.success(`${schreibenVon(folge.mahnung)} zurückgenommen`);
    } else if (folge.art === 'verzichten') {
      await mahnkostenVerzichten(folge.inv.id, text);
      toast.success(`Auf Mahnkosten verzichtet: ${euro(folge.offen)}`);
    } else if (folge.art === 'rueckgabe') {
      if (folge.rueckgabe.geklaertAm) await rueckgabeWiederOeffnen(folge.rueckgabe.id);
      else await rueckgabeKlaeren(folge.rueckgabe.id, text);
      toast.success(folge.rueckgabe.geklaertAm ? 'Rückgabe wieder offen' : 'Rückgabe als geklärt vermerkt');
    } else {
      await mahnkostenVerzichtAufheben(folge.inv.id);
      toast.success('Verzicht aufgehoben');
    }
    onClose();
  }

  return (
    <ConfirmDialog
      open={!!offen}
      title={wort?.titel ?? ''}
      message={wort?.text}
      confirmLabel={wort?.knopf}
      confirmTone="primary"
      mitEnter
      onCancel={onClose}
      onConfirm={ausfuehren}
    >
      {wort?.feld && (
        <InputField
          id="mahnfolge-grund" label={wort.feld.name} required pflicht maxLength={500} value={grund}
          onChange={(e) => setGrund(e.target.value)}
          placeholder={wort.feld.beispiel}
        />
      )}
    </ConfirmDialog>
  );
}
