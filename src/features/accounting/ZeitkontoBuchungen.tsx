import { useEffect, useState } from 'react';
import type { ZeitkontoBuchung } from '@/types';
import Angaben, { Nummer } from '@/components/Angaben';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import { InputField, SelectField } from '@/components/Field';
import { TeilFehler } from '@/components/States';
import { LoeschenKnopf } from '@/components/Symbolknoepfe';
import { useToast } from '@/components/Toast';
import ZahlFeld from '@/components/ZahlFeld';
import { zeitkontoBuchungEintragen, zeitkontoBuchungEntfernen } from '@/lib/db/zeitkonto';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import { fmtMin, todayStr } from '@/lib/time';
import { leseZahl, zahlAlsText } from '@/lib/zahl';
import { ART_NAME, mitVorzeichen } from './kontoBuchungen';

/** Die Liste im Fenster der Person. Ohne Buchung steht nichts da — der Handgriff liegt im ⋯. */
export function BuchungsListe({ liste, onNeu, onGeaendert, darfAendern }: {
  liste: ZeitkontoBuchung[] | null | 'fehler';
  onNeu: () => void;
  onGeaendert: () => void;
  darfAendern: boolean;
}) {
  const toast = useToast();
  const [weg, setWeg] = useState<ZeitkontoBuchung | null>(null);
  const [grund, setGrund] = useState('');
  if (liste === 'fehler') return <TeilFehler was="Die Liste der Auszahlungen" onRetry={onGeaendert} />;
  if (!liste?.length) return null;
  return (
    <section aria-label="Auszahlungen und Berichtigungen">
      <div className="pf-nachweis-kopf">
        <h3 className="pf-abschnitt">Auszahlungen und Berichtigungen</h3>
        {darfAendern && <button type="button" className="link-still" onClick={onNeu}>Eintragen</button>}
      </div>
      <ul className="pf-liste">
        {liste.map((b) => (
          <li key={b.id} className="pf-zeile">
            <span className="pf-zeile-text">
              <span className="pf-zeile-titel">{ART_NAME[b.art]} am {datumAT(b.tag)}</span>
              <span className="pf-zeile-info"><Angaben teile={[b.vermerk, b.vonName && `von ${b.vonName}`]} /></span>
            </span>
            <span className="pf-zeile-wert"><Nummer>{mitVorzeichen(b.minuten)}</Nummer></span>
            {darfAendern && (
              <span className="pf-aktionen">
                <LoeschenKnopf label={`Buchung vom ${datumAT(b.tag)} entfernen`} onClick={() => { setGrund(''); setWeg(b); }} />
              </span>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={weg !== null}
        title="Buchung entfernen?"
        confirmLabel="Entfernen"
        message={weg && `${ART_NAME[weg.art]} am ${datumAT(weg.tag)}, ${mitVorzeichen(weg.minuten)} — der Gesamtsaldo rechnet danach ohne sie.`}
        gesperrt={grund.trim().length < 3}
        onCancel={() => setWeg(null)}
        onConfirm={async () => {
          try {
            await zeitkontoBuchungEntfernen(weg!.id, grund.trim());
          } catch (e) {
            throw new Error(grundAus(e, 'Die Buchung konnte nicht entfernt werden.'));
          }
          setWeg(null);
          toast.success('Buchung entfernt');
          onGeaendert();
        }}
      >
        <InputField id="zkb-grund" label="Grund" pflicht value={grund} maxLength={500} onChange={(e) => setGrund(e.target.value)} />
      </ConfirmDialog>
    </section>
  );
}

/**
 * AUSZAHLUNG EINTRAGEN (Z-3): was die Lohnverrechnung auszahlt, geht hier vom
 * Zeitkonto ab. Vorher blieb es für immer im Gesamtsaldo stehen, und dieselben
 * Stunden ließen sich als Zeitausgleich ein zweites Mal nehmen.
 */
export function BuchungEintragen({ offen, uid, name, saldoH, vorgabeTag, ab, bis, ueberstundenMin, onCancel, onFertig }: {
  offen: boolean;
  uid: string;
  name: string;
  /** Der Gesamtsaldo, für „danach“. */
  saldoH: number | null | undefined;
  /** Der letzte Tag des angezeigten Monats, solange er bebuchbar ist; sonst heute. */
  vorgabeTag: string;
  ab: string;
  /** Nur in einem früheren Dienstverhältnis: der Tag vor dem nächsten Beginn. */
  bis?: string;
  /** Im Überstundenmodell „Tagesgrenze“: die Überstunden des Monats, die noch nicht gebucht sind. */
  ueberstundenMin?: number;
  onCancel: () => void;
  onFertig: () => void;
}) {
  const toast = useToast();
  const [id, setId] = useState('');
  const [art, setArt] = useState<ZeitkontoBuchung['art']>('ausbezahlt');
  const [stunden, setStunden] = useState('');
  const [tag, setTag] = useState('');
  const [vermerk, setVermerk] = useState('');
  useEffect(() => {
    if (!offen) return;
    setId(crypto.randomUUID());
    setArt('ausbezahlt');
    setStunden('');
    setTag(vorgabeTag);
    setVermerk('');
  }, [offen, vorgabeTag]);

  const gelesen = leseZahl(stunden, { negativ: art === 'berichtigt' });
  const minuten = gelesen.wert === null || gelesen.fehler ? 0 : Math.round(gelesen.wert * 60) * (art === 'ausbezahlt' ? -1 : 1);
  const heute = todayStr();
  const bisTag = bis && bis < heute ? bis : heute;
  const tagFalsch = !!tag && (tag < ab || tag > bisTag);

  return (
    <ConfirmDialog
      open={offen}
      title={`Zeitkonto von ${name}`}
      confirmLabel="Eintragen"
      confirmTone="primary"
      mitEnter
      gesperrt={minuten === 0 || !tag || tagFalsch || (art === 'berichtigt' && vermerk.trim().length < 3)}
      onCancel={onCancel}
      onConfirm={async () => {
        try {
          await zeitkontoBuchungEintragen({ id, userId: uid, tag, minuten, art, vermerk: vermerk.trim() || undefined });
        } catch (e) {
          throw new Error(grundAus(e, 'Die Buchung konnte nicht gespeichert werden.'));
        }
        toast.success(art === 'ausbezahlt' ? 'Auszahlung eingetragen' : 'Berichtigung eingetragen');
        onFertig();
      }}
    >
      <div className="flex flex-col gap-3">
        <SelectField id="zkb-art" label="Was" value={art} onChange={(e) => setArt(e.target.value as ZeitkontoBuchung['art'])}>
          <option value="ausbezahlt">Überstunden ausbezahlt</option>
          <option value="berichtigt">Zeitkonto berichtigen</option>
        </SelectField>
        <ZahlFeld
          id="zkb-stunden" pflicht negativ={art === 'berichtigt'} value={stunden} onChange={setStunden}
          label={art === 'ausbezahlt' ? 'Ausbezahlte Stunden' : 'Stunden (mit Minus: abziehen)'}
        />
        {art === 'ausbezahlt' && !!ueberstundenMin && ueberstundenMin > 0 && !stunden.trim() && (
          <Button variant="ghost" onClick={() => setStunden(zahlAlsText(Math.round((ueberstundenMin / 60) * 100) / 100))}>
            Überstunden des Monats: {fmtMin(ueberstundenMin)} übernehmen
          </Button>
        )}
        <InputField id="zkb-tag" label="Tag" type="date" pflicht value={tag} min={ab} max={bisTag} onChange={(e) => setTag(e.target.value)} />
        {tagFalsch && (
          <p role="alert" className="text-meta text-danger">
            {tag < ab ? `Das Zeitkonto beginnt am ${datumAT(ab)}.` : `Spätestens ${datumAT(bisTag)}.`}
          </p>
        )}
        <InputField
          id="zkb-vermerk" label={art === 'berichtigt' ? 'Grund' : 'Vermerk'} pflicht={art === 'berichtigt'} maxLength={500}
          placeholder={art === 'ausbezahlt' ? 'etwa: mit dem Dezemberlohn' : undefined}
          value={vermerk} onChange={(e) => setVermerk(e.target.value)}
        />
        {minuten !== 0 && typeof saldoH === 'number' && (
          <p className="text-meta text-ink-muted" data-testid="zkb-danach">
            Gesamtsaldo {mitVorzeichen(Math.round(saldoH * 60))}, danach{' '}
            <span className="text-ink"><Nummer>{mitVorzeichen(Math.round(saldoH * 60) + minuten)}</Nummer></span>
          </p>
        )}
      </div>
    </ConfirmDialog>
  );
}
