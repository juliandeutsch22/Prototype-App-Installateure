import { useState, type FormEvent } from 'react';
import { liegenschaftAendern, liegenschaftAnlegen, type LiegenschaftEingabe } from '@/lib/db/liegenschaften';
import type { Liegenschaft } from '@/types';
import AdressteileFelder from '@/components/AdressteileFelder';
import Button from '@/components/Button';
import { InputField, Pflichthinweis, TextareaField } from '@/components/Field';
import Fensteraktionen from '@/components/Fensteraktionen';
import FormularFenster from '@/components/FormularFenster';
import { ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';
import { grundAus } from '@/lib/fehlerGrund';
import { useFensterEntwurf, versuchFuer, type Versuch } from '@/lib/formularEntwurf';
import { liegenschaftFehler } from './liegenschaftText';
import Schalter from '@/components/Schalter';

/**
 * EINE LIEGENSCHAFT ANLEGEN ODER ÄNDERN (M02c): Bezeichnung (Pflicht), die
 * Anschrift in Teilen wie beim Kunden, Notiz; beim Ändern dazu „aktiv“ — eine
 * Liegenschaft mit Baustellen wird nicht gelöscht, sondern inaktiv gesetzt.
 */
export default function LiegenschaftFormular({
  companyId,
  liegenschaft,
  offen,
  onGespeichert,
  onSchliessen,
}: {
  companyId: string;
  offen: boolean;
  /** Zum Ändern; ohne sie wird angelegt. */
  liegenschaft?: Liegenschaft;
  onGespeichert: (id: string) => void;
  onSchliessen: () => void;
}) {
  const toast = useToast();
  const { wert: f, setzen: setF, geaendert, verwerfen } = useFensterEntwurf('neue-liegenschaft', {
    bezeichnung: liegenschaft?.bezeichnung ?? '',
    strasse: liegenschaft?.strasse ?? '',
    plz: liegenschaft?.plz ?? '',
    ort: liegenschaft?.ort ?? '',
    land: liegenschaft?.land ?? 'AT',
    notiz: liegenschaft?.notiz ?? '',
    aktiv: liegenschaft?.aktiv !== false,
    /** Trifft beim zweiten Versuch den Eintrag des ersten (siehe `anlegen`) — gehört zum Entwurf. */
    versuch: undefined as Versuch | undefined,
  }, !liegenschaft);
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  async function speichern(e: FormEvent) {
    e.preventDefault();
    const falsch = liegenschaftFehler(f);
    setFehler(falsch);
    if (falsch) return;
    const { versuch: bisher, ...daten }: LiegenschaftEingabe & { versuch?: Versuch } = f;
    setSpeichert(true);
    try {
      if (liegenschaft) {
        await liegenschaftAendern(liegenschaft.id, daten);
        onSchliessen();
        toast.success('Liegenschaft gespeichert');
        onGespeichert(liegenschaft.id);
      } else {
        const versuch = versuchFuer(bisher, f.bezeichnung.trim());
        setF({ ...f, versuch });
        const id = await liegenschaftAnlegen(companyId, daten, versuch.kennung);
        verwerfen();
        onSchliessen();
        toast.success('Liegenschaft angelegt');
        onGespeichert(id);
      }
    } catch (err) {
      setFehler(grundAus(err, 'Die Liegenschaft konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <FormularFenster open={offen} titel={liegenschaft ? 'Liegenschaft bearbeiten' : 'Neue Liegenschaft'} art={liegenschaft ? 'bearbeiten' : 'neu'}
      geaendert={geaendert} speichert={speichert} onSchliessen={onSchliessen} onVerwerfen={() => { verwerfen(); setFehler(null); }}>
    {(abbrechen) => (
    <form onSubmit={(e) => void speichern(e)} className="formular flex flex-col gap-4"
      aria-label={liegenschaft ? 'Liegenschaft ändern' : 'Liegenschaft anlegen'} noValidate>
      <InputField id="liegenschaft-bezeichnung" label="Bezeichnung" pflicht maxLength={200}
        placeholder="z. B. Wohnhausanlage Hauptstraße 12"
        value={f.bezeichnung} onChange={(e) => setF({ ...f, bezeichnung: e.target.value })} />
      <AdressteileFelder idPrefix="liegenschaft" wert={f} onChange={(a) => setF({ ...f, strasse: a.strasse ?? '', plz: a.plz ?? '', ort: a.ort ?? '', land: a.land || 'AT' })} />
      <TextareaField id="liegenschaft-notiz" label="Notiz" rows={3} maxLength={4000}
        placeholder="z. B. Schlüssel beim Hausbesorger, Heizraum im Keller"
        value={f.notiz} onChange={(e) => setF({ ...f, notiz: e.target.value })} />
      {liegenschaft && (
        <Schalter id="liegenschaft-aktiv" label="Aktiv (inaktive stehen nicht mehr zur Wahl)"
          an={f.aktiv} onChange={(wert) => setF({ ...f, aktiv: wert })} />
      )}
      <Pflichthinweis />
      {fehler && <ErrorState message={fehler} />}
      <Fensteraktionen fest about={liegenschaft ? `Liegenschaft ${liegenschaft.bezeichnung}` : 'Neue Liegenschaft'}
        zweit={<Button type="button" variant="secondary" onClick={abbrechen} disabled={speichert}>Abbrechen</Button>}
        haupt={<Button type="submit" loading={speichert}>{liegenschaft ? 'Speichern' : 'Liegenschaft anlegen'}</Button>} />
    </form>
    )}
    </FormularFenster>
  );
}
