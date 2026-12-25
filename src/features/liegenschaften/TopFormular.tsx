import { useState, type FormEvent } from 'react';
import { topAendern, topAnlegen } from '@/lib/db/liegenschaften';
import type { LiegenschaftTop } from '@/types';
import Button from '@/components/Button';
import { FormGrid, InputField, Pflichthinweis, TextareaField } from '@/components/Field';
import Fensteraktionen from '@/components/Fensteraktionen';
import FormularFenster from '@/components/FormularFenster';
import { ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';
import { grundAus } from '@/lib/fehlerGrund';
import { useFensterEntwurf, versuchFuer, type Versuch } from '@/lib/formularEntwurf';
import Schalter from '@/components/Schalter';

/**
 * EIN TOP ANLEGEN ODER ÄNDERN (M02c): Bezeichnung (Pflicht, eindeutig je
 * Liegenschaft — der Server weist ein zweites „Top 5“ ab), Stockwerk bzw.
 * Lage frei, Notiz; beim Ändern „aktiv“.
 */
export default function TopFormular({
  companyId,
  liegenschaftId,
  top,
  offen,
  onGespeichert,
  onSchliessen,
  onBeteiligter,
  onLoeschen,
}: {
  offen: boolean;
  companyId: string;
  liegenschaftId: string;
  top?: LiegenschaftTop;
  onGespeichert: () => void;
  onSchliessen: () => void;
  /** An diesem Top jemanden eintragen. */
  onBeteiligter: () => void;
  onLoeschen: () => void;
}) {
  const toast = useToast();
  const { wert: f, setzen: setF, geaendert, verwerfen } = useFensterEntwurf(`neues-top-${liegenschaftId}`, {
    bezeichnung: top?.bezeichnung ?? '',
    lage: top?.lage ?? '',
    notiz: top?.notiz ?? '',
    aktiv: top?.aktiv !== false,
    /** Trifft beim zweiten Versuch den Eintrag des ersten (siehe `anlegen`) — gehört zum Entwurf. */
    versuch: undefined as Versuch | undefined,
  }, !top);
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  async function speichern(e: FormEvent) {
    e.preventDefault();
    if (!f.bezeichnung.trim()) {
      setFehler('Bitte eine Bezeichnung angeben, etwa „Top 5“.');
      return;
    }
    setFehler(null);
    setSpeichert(true);
    const { versuch: bisher, ...daten } = f;
    try {
      if (top) {
        await topAendern(top.id, daten);
        toast.success(`${f.bezeichnung.trim()} gespeichert`);
      } else {
        const versuch = versuchFuer(bisher, f.bezeichnung.trim());
        setF({ ...f, versuch });
        await topAnlegen(companyId, liegenschaftId, daten, versuch.kennung);
        verwerfen();
        toast.success(`${f.bezeichnung.trim()} angelegt`);
      }
      onSchliessen();
      onGespeichert();
    } catch (err) {
      setFehler(grundAus(err, 'Das Top konnte nicht gespeichert werden.', {
        doppelt: `„${f.bezeichnung.trim()}“ gibt es in dieser Liegenschaft schon.`,
      }));
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <FormularFenster open={offen} titel={top ? `${top.bezeichnung} ändern` : 'Top anlegen'} art={top ? 'bearbeiten' : 'neu'}
      geaendert={geaendert} speichert={speichert} onSchliessen={onSchliessen} onVerwerfen={() => { verwerfen(); setFehler(null); }}>
    {(abbrechen) => (
    <form onSubmit={(e) => void speichern(e)} className="formular flex flex-col gap-4"
      aria-label={top ? 'Top ändern' : 'Top anlegen'} noValidate>
      <FormGrid>
        <InputField id="top-bezeichnung" label="Bezeichnung" pflicht maxLength={80} placeholder="z. B. Top 5"
          value={f.bezeichnung} onChange={(e) => setF({ ...f, bezeichnung: e.target.value })} />
        <InputField id="top-lage" label="Stockwerk bzw. Lage" maxLength={120} placeholder="z. B. 2. OG links"
          value={f.lage} onChange={(e) => setF({ ...f, lage: e.target.value })} />
      </FormGrid>
      <TextareaField id="top-notiz" label="Notiz" rows={2} maxLength={2000}
        value={f.notiz} onChange={(e) => setF({ ...f, notiz: e.target.value })} />
      {top && (
        <Schalter id="top-aktiv" label="Aktiv (inaktive stehen nicht mehr zur Wahl)"
          an={f.aktiv} onChange={(wert) => setF({ ...f, aktiv: wert })} />
      )}
      {top && (
        <Button type="button" variant="secondary" className="self-start" onClick={onBeteiligter}>Beteiligten an diesem Top eintragen</Button>
      )}
      <Pflichthinweis />
      {fehler && <ErrorState message={fehler} />}
      <Fensteraktionen fest about={`Top ${top?.bezeichnung ?? 'anlegen'}`}
        // U4: das Unumkehrbare im ⋯, die Rückfrage folgt.
        weitere={top ? [{ label: 'Top löschen …', danger: true, onSelect: onLoeschen }] : []}
        zweit={<Button type="button" variant="secondary" onClick={abbrechen} disabled={speichert}>Abbrechen</Button>}
        haupt={<Button type="submit" loading={speichert}>{top ? 'Speichern' : 'Top anlegen'}</Button>} />
    </form>
    )}
    </FormularFenster>
  );
}
