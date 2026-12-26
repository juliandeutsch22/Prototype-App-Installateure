import { useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import BottomSheet from '@/components/BottomSheet';
import Button from '@/components/Button';
import Fensteraktionen from '@/components/Fensteraktionen';
import KnopfLink from '@/components/KnopfLink';
import { useToast } from '@/components/Toast';
import type { WithId } from '@/lib/db/core';
import { grundAus } from '@/lib/fehlerGrund';
import type { WorkSheet } from '@/types';
import ScheinEinzelheiten from './ScheinEinzelheiten';
import { scheinPdfAusgeben } from './scheinPdfAusgeben';

/**
 * DER HANDWERKSSCHEIN IN DER BAUSTELLENAKTE (D2-B9) — lesen und als PDF
 * weitergeben, ohne die Akte zu verlassen, wie die Rechnung daneben
 * (`AkteRechnungFenster`). Bis hierher sprang die Zeile in die Scheinliste,
 * und zurück ging es über den Verlauf. Was den Schein ändert — weiterschreiben,
 * verwerfen, stornieren —, bleibt dort: zwei Wege zu denselben Schritten
 * liefen auseinander.
 */
export default function AkteScheinFenster({ schein, onClose, onNeuLaden }: {
  schein: WithId<WorkSheet> | null;
  onClose: () => void;
  onNeuLaden: () => void;
}) {
  const { company } = useAuth();
  const toast = useToast();
  const [laeuft, setLaeuft] = useState(false);
  return (
    <BottomSheet open={!!schein} onClose={onClose} label="Handwerksschein" auchBreit titel={schein?.customerName ?? 'Handwerksschein'}>
      {schein && (
        <ScheinEinzelheiten schein={schein} onNeuLaden={onNeuLaden} aktionen={
          <Fensteraktionen fest about={`Schein ${schein.projectNumber}`}
            zweit={<Button variant="secondary" loading={laeuft} onClick={() => {
              setLaeuft(true);
              void scheinPdfAusgeben(schein, company)
                .then((m) => toast.success(m), (e: unknown) => toast.error(grundAus(e, 'Das PDF konnte nicht erzeugt werden.')))
                .finally(() => setLaeuft(false));
            }}>PDF laden</Button>}
            haupt={<KnopfLink variant="secondary" to={`/worksheets?markiert=${encodeURIComponent(schein.id)}`}>In den Scheinen öffnen</KnopfLink>} />
        } />
      )}
    </BottomSheet>
  );
}
