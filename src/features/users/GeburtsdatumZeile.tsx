import { useEffect, useState } from 'react';
import { grundAus } from '@/lib/fehlerGrund';
import Button from '@/components/Button';
import AktenBearbeiten from '@/components/AktenBearbeiten';
import { List, ListRow } from '@/components/ListRow';
import { InputField } from '@/components/Field';
import { useToast } from '@/components/Toast';
import { getGeburtsdatum, setGeburtsdatum } from '@/lib/db/arbeitszeitGrenzen';
import { istJugendlich } from '@/features/accounting/arbeitszeitGrenzen';
import { todayStr } from '@/lib/time';

/**
 * Das Geburtsdatum — nur für die Schutzregeln für Jugendliche (KJBG).
 *
 * EIGENES FENSTER MIT EIGENEM SPEICHERN, nicht im Formular der Stammdaten: es
 * liegt in einer eigenen Tabelle, die nur die Person selbst sowie Büro und
 * Leitung lesen, und ein gemeinsames Speichern müsste zwei Tabellen auf
 * einmal schreiben.
 *
 * EINE ZEILE IM BLATT „BESCHÄFTIGUNG“ (D4-I11, Paket 19): vorher ein eigenes
 * Blatt für einen Knopf. Die Zeile sagt nur, ob eines hinterlegt ist — das
 * Datum selbst steht erst im Fenster (Jugendschutz, nicht für den Blick über
 * die Schulter).
 */
export default function GeburtsdatumZeile({
  companyId,
  uid,
  onStand,
}: {
  companyId: string;
  uid: string;
  /**
   * Meldet das gespeicherte Datum — geladen und nach jedem Speichern. Die
   * Akte fragt damit vor dem Speichern nach, wenn die Person unter 18 ist und
   * das Soll darüber liegt (Runde 3, M2).
   */
  onStand?: (datum: string | null) => void;
}) {
  const toast = useToast();
  const [gespeichert, setGespeichert] = useState<string | null | 'fehler' | undefined>(undefined);
  const [versuch, setVersuch] = useState(0);
  const [wert, setWert] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const [bearbeitet, setBearbeitet] = useState(false);

  useEffect(() => {
    let weg = false;
    getGeburtsdatum(companyId, uid)
      .then((d) => {
        if (weg) return;
        setGespeichert(d);
        setWert(d ?? '');
        onStand?.(d);
      })
      .catch(() => { if (!weg) setGespeichert('fehler'); });
    return () => { weg = true; };
    // Nur beim Laden der Person melden — nicht, weil die Akte neu zeichnet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, uid, versuch]);

  if (gespeichert === undefined) return null;
  const geaendert = gespeichert !== 'fehler' && wert !== (gespeichert ?? '');

  async function speichern() {
    setLaeuft(true);
    const vorher = gespeichert && gespeichert !== 'fehler' ? gespeichert : null;
    try {
      await setGeburtsdatum(companyId, uid, wert || null);
      setGespeichert(wert || null);
      setBearbeitet(false);
      onStand?.(wert || null);
      /*
        RÜCKGÄNGIG NACH DEM ENTFERNEN (F15, Nacharbeit): derselbe Weg wie das
        Eintragen, mit dem Tag, der eben dastand. Zulässig (Datenschutz): wer
        es entfernt hat, nimmt seinen eigenen Schritt zurück, solange die
        Meldung steht; mit dem Datum wurde nichts anderes gelöscht.
      */
      if (!wert && vorher) {
        toast.success('Geburtsdatum entfernt', {
          label: 'Rückgängig',
          onClick: () => void setGeburtsdatum(companyId, uid, vorher).then(() => {
            setGespeichert(vorher);
            setWert(vorher);
            onStand?.(vorher);
            toast.success('Geburtsdatum wieder eingetragen');
          }, (e) => toast.error(grundAus(e, 'Rückgängig ging nicht.'))),
        });
      } else toast.success(wert ? 'Geburtsdatum gespeichert' : 'Geburtsdatum entfernt');
    } catch (e) {
      toast.error(grundAus(e, 'Das Geburtsdatum konnte nicht gespeichert werden.'));
    } finally {
      setLaeuft(false);
    }
  }

  /*
    NICHT GELADEN IST NICHT „NICHT HINTERLEGT“: das stand bis Paket 19 auch
    nach einem gescheiterten Laden da — wer dann „berichtigte“, überschrieb
    ein Datum, das er nie gesehen hatte.
  */
  if (gespeichert === 'fehler') {
    return (
      <List>
        <ListRow title="Geburtsdatum" subtitle="Konnte nicht geladen werden.">
          <Button variant="ghost" onClick={() => setVersuch((v) => v + 1)}>Erneut laden</Button>
        </ListRow>
      </List>
    );
  }

  return (
    <>
      <List>
        <ListRow
          title={<>Geburtsdatum<span className="sr-only"> bearbeiten</span></>}
          subtitle={gespeichert && istJugendlich(gespeichert, todayStr()) ? 'Unter 18 — es gelten die Grenzen des KJBG.' : undefined}
          pfeil
          onOeffnen={() => setBearbeitet(true)}
        >
          <span className="text-meta text-ink-muted">{gespeichert ? 'hinterlegt' : 'nicht hinterlegt'}</span>
        </ListRow>
      </List>
      <AktenBearbeiten offen={bearbeitet} titel="Geburtsdatum bearbeiten" geaendert={geaendert} speichert={laeuft}
        onSchliessen={() => setBearbeitet(false)} onVerwerfen={() => setWert(gespeichert ?? '')}>
        <div className="flex flex-wrap items-end gap-3">
          <InputField
            id="geburtsdatum"
            label="Geburtsdatum"
            type="date"
            value={wert}
            onChange={(e) => setWert(e.target.value)}
          />
          {geaendert && (
            <Button variant="secondary" disabled={laeuft} onClick={() => void speichern()}>
              Speichern
            </Button>
          )}
        </div>
      </AktenBearbeiten>
    </>
  );
}
