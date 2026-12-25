import { useState } from 'react';
import type { AppUser, Assignment } from '@/types';
import type { WithId } from '@/lib/db/core';
import BottomSheet from '@/components/BottomSheet';
import Button from '@/components/Button';
import Fensteraktionen from '@/components/Fensteraktionen';
import EinsatzAngaben from './EinsatzAngaben';
import { InputField, SelectField } from '@/components/Field';
import { tagLang } from './wochenTermine';
import Schalter from '@/components/Schalter';
import Hinweiszeile from '@/components/Hinweiszeile';
import { ABGESCHLOSSEN_KURZ } from './folgetage';

/**
 * „VERSCHIEBEN“ (E88): derselbe Schritt wie das Ziehen, ohne Ziehen — für
 * Tastatur, Vorlesehilfe, Handy und jeden, der lieber wählt als zieht. Tag
 * und Person stehen auf dem jetzigen Stand; „Kopieren statt verschieben“
 * lässt den Einsatz stehen und legt denselben am Ziel an.
 *
 * Geprüft wird auf dem Server (`einsatz_umplanen`); was nicht geht, steht
 * hier im Fenster, und es bleibt offen.
 */
export default function VerschiebenFenster({
  einsaetze,
  kopierenNach,
  titel,
  personen,
  abgeschlossen = false,
  onUmplanen,
  onClose,
}: {
  /** Der Einsatz — oder mehrere derselben Baustelle am selben Tag: dann wählt man, wessen. */
  einsaetze: WithId<Assignment>[];
  /** Mit „Kopieren“ und diesem Tag vorbelegt (⋯ im Fenster „Einsatz bearbeiten“). */
  kopierenNach?: string;
  titel: string;
  /** Wer einplanbar ist. */
  personen: AppUser[];
  /** Ist die Baustelle abgeschlossen? Dann steht es da (N-P-5); verschieben geht trotzdem. */
  abgeschlossen?: boolean;
  onUmplanen: (einsatz: WithId<Assignment>, nachTag: string, nachPerson: string, kopieren: boolean) => Promise<string | null>;
  onClose: () => void;
}) {
  const [welcher, setWelcher] = useState(einsaetze[0].id);
  const einsatz = einsaetze.find((a) => a.id === welcher) ?? einsaetze[0];
  const [tag, setTag] = useState(kopierenNach ?? einsatz.date);
  const [person, setPerson] = useState(einsatz.userId);
  const [kopieren, setKopieren] = useState(!!kopierenNach);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const gleich = !kopieren && tag === einsatz.date && person === einsatz.userId;
  const nameVon = (a: Assignment) => personen.find((u) => u.uid === a.userId)?.name ?? a.userName ?? 'Mitarbeiter';
  const wer = nameVon(einsatz);

  async function absenden() {
    if (!tag || gleich) return;
    setLaeuft(true);
    setFehler(null);
    const grund = await onUmplanen(einsatz, tag, person, kopieren);
    setLaeuft(false);
    if (grund) setFehler(grund);
    else onClose();
  }

  return (
    <BottomSheet open onClose={onClose} label="Einsatz verschieben" titel="Einsatz verschieben" auchBreit>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void absenden(); }}>
        <EinsatzAngaben baustelle={titel} person={wer} tag={tagLang(einsatz.date)} />
        {einsaetze.length > 1 && (
          <SelectField
            id="verschieben-wessen" label="Einsatz von" value={einsatz.id}
            onChange={(e) => {
              const naechster = einsaetze.find((a) => a.id === e.target.value);
              // Das Ziel folgt der Auswahl, solange niemand eine andere Person gewählt hat.
              if (naechster && person === einsatz.userId) setPerson(naechster.userId);
              setWelcher(e.target.value);
            }}
          >
            {einsaetze.map((a) => <option key={a.id} value={a.id}>{nameVon(a)}</option>)}
          </SelectField>
        )}
        <InputField id="verschieben-tag" label="Tag" type="date" required pflicht value={tag} onChange={(e) => setTag(e.target.value)} />
        <SelectField id="verschieben-person" label="Person" value={person} onChange={(e) => setPerson(e.target.value)}>
          {/* Wer nicht mehr einplanbar ist, steht trotzdem da, solange er der Ausgangspunkt ist. */}
          {!personen.some((u) => u.uid === einsatz.userId) && <option value={einsatz.userId}>{wer}</option>}
          {personen.map((u) => (
            <option key={u.uid} value={u.uid}>{u.name}</option>
          ))}
        </SelectField>
        <Schalter id="verschieben-kopieren" label="Kopieren statt verschieben" an={kopieren} onChange={(wert) => setKopieren(wert)} />
        {abgeschlossen && <Hinweiszeile><p>{ABGESCHLOSSEN_KURZ}. Einplanen geht trotzdem.</p></Hinweiszeile>}
        {fehler && <p role="alert" className="text-meta text-danger">{fehler}</p>}
        <Fensteraktionen
          fest
          about="diesen Einsatz"
          zweit={<Button type="button" variant="secondary" onClick={onClose}>Abbrechen</Button>}
          haupt={<Button type="submit" loading={laeuft} disabled={!tag || gleich}>{kopieren ? 'Kopieren' : 'Verschieben'}</Button>}
        />
      </form>
    </BottomSheet>
  );
}
