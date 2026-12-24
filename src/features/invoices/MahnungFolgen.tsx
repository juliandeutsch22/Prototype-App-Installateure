import { useEffect, useMemo, useState } from 'react';
import type { WithId } from '@/lib/db/core';
import type { Invoice } from '@/types';
import Abschnitt from '@/components/Abschnitt';
import Angaben, { Nummer } from '@/components/Angaben';
import Button from '@/components/Button';
import { ListRow } from '@/components/ListRow';
import { mahnkostenOffen, type MahnkostenOffen } from '@/lib/db/invoices';
import { euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import { GekuerzteListe } from './RechnungsListe';

/*
  MAHNKOSTEN, DIE OFFEN BLEIBEN, wenn nur die Rechnung selbst bezahlt wurde
  (Paket 24, G-8). Eigene Datei neben `Mahnen.tsx`: das Mahnen selbst ist
  unverändert. Die Rückfragen dazu stehen in `MahnFolgeFenster.tsx`.
*/

/**
 * Die beglichenen Rechnungen mit offenen Mahnkosten. `anlass` wechselt, sobald
 * sich an einer Rechnung des Betriebs etwas ändert — auch an einer, die für
 * die geladene Liste zu alt ist. `null`: die erste Antwort steht noch aus.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function useMahnkostenOffen(companyId: string | undefined, anlass: unknown) {
  const [zeilen, setZeilen] = useState<MahnkostenOffen[] | null>(null);
  const [fehler, setFehler] = useState(false);
  useEffect(() => {
    if (!companyId) return;
    let weg = false;
    mahnkostenOffen(companyId)
      .then((z) => {
        if (weg) return;
        setZeilen(z);
        setFehler(false);
      })
      .catch(() => { if (!weg) setFehler(true); });
    return () => { weg = true; };
  }, [companyId, anlass]);
  const jeRechnung = useMemo(() => new Map((zeilen ?? []).map((z) => [z.rechnung.id, z.offen])), [zeilen]);
  return { zeilen: zeilen ?? [], jeRechnung, fehler, fertig: zeilen !== null || fehler };
}

/** Der Abschnitt unter dem Mahnlauf: das Geld ist da, nur die Mahnkosten nicht. Gemahnt wird darauf nicht. */
export function MahnkostenAbschnitt({
  zeilen,
  oeffnen,
  zahlung,
  verzichten,
}: {
  zeilen: MahnkostenOffen[];
  oeffnen: (inv: WithId<Invoice>) => void;
  zahlung: (inv: WithId<Invoice>, offen: number) => void;
  verzichten?: (inv: WithId<Invoice>, offen: number) => void;
}) {
  if (zeilen.length === 0) return null;
  return (
    <Abschnitt titel="Rechnung bezahlt, Mahnkosten offen" anzahl={zeilen.length}>
      <GekuerzteListe
        eintraege={zeilen}
        zeile={({ rechnung, offen }) => {
          // Wie im Mahnlauf: der Kopf genügt, den Beleg holt das Fenster.
          const inv = rechnung as WithId<Invoice>;
          return (
            <ListRow
              key={inv.id}
              title={inv.customerName}
              subtitle={
                <Angaben teile={[
                  <Nummer>{inv.invoiceNumber}</Nummer>,
                  <Nummer>{euro(offen)}</Nummer>,
                  inv.gemahntAm && `gemahnt am ${datumAT(inv.gemahntAm)}`,
                ]} />
              }
              onOeffnen={() => oeffnen(inv)}
            >
              <Button variant="secondary" onClick={() => zahlung(inv, offen)}>Zahlung eintragen</Button>
              {verzichten && <Button variant="secondary" onClick={() => verzichten(inv, offen)}>Verzichten …</Button>}
            </ListRow>
          );
        }}
      />
    </Abschnitt>
  );
}
