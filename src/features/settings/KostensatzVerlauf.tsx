import { plusTage } from '@shared/freistellungGrund';
import Angaben, { Nummer } from '@/components/Angaben';
import ConfirmDialog from '@/components/ConfirmDialog';
import { FormGrid, InputField, SelectField } from '@/components/Field';
import { List, ListRow } from '@/components/ListRow';
import { LoeschenKnopf } from '@/components/Symbolknoepfe';
import { euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import type { Kostensaetze } from '@/lib/db/kosten';
import { kostensaetzeAm, STUFEN, satzName, type KostenAenderung } from '@/lib/einstufung';
import { seitWann, type KostenGilt } from './kostenGilt';

const satzText = (k: Pick<KostenAenderung, 'fach' | 'helper'>) => `${euro(k.fach)} und ${euro(k.helper)}`;

/**
 * GILT AB (G-15, Durchsicht 23.11.2026) — erscheint erst, wenn an
 * hinterlegten Kostensätzen etwas geändert ist. Bis hierher galt jede
 * Änderung rückwirkend: nach der Lohnerhöhung im Jänner stand auch eine im
 * Vorjahr abgeschlossene Baustelle mit einem anderen Deckungsbeitrag da.
 */
export function KostenGiltAb({ kosten, gilt, onGilt, heute }: {
  kosten: Kostensaetze;
  gilt: KostenGilt;
  onGilt: (g: KostenGilt) => void;
  heute: string;
}) {
  const seit = seitWann(kosten, heute);
  const naechste = gilt.ab ? (kosten.aenderungen ?? []).find((a) => a.ab > gilt.ab) : undefined;
  return (
    <div className="mt-3">
      <FormGrid>
        <SelectField id="kosten-gilt" label="Die Änderung" value={gilt.art} onChange={(e) => onGilt({ ...gilt, art: e.target.value as KostenGilt['art'] })}>
          <option value="ab">gilt ab einem Tag</option>
          <option value="berichtigen">{seit ? `berichtigt den Satz ab ${datumAT(seit)}` : 'berichtigt den Satz von Anfang an'}</option>
        </SelectField>
        {gilt.art === 'ab' && (
          <InputField id="kosten-ab" type="date" label="Gilt ab" pflicht value={gilt.ab} onChange={(e) => onGilt({ ...gilt, ab: e.target.value })} />
        )}
      </FormGrid>
      <p className="mt-1 text-meta text-ink-muted" aria-live="polite">
        {gilt.art === 'berichtigen'
          ? `Die Nachkalkulation rechnet alle Stunden ${seit ? `ab ${datumAT(seit)}` : 'von Anfang an'} neu.`
          : gilt.ab && `Stunden bis ${datumAT(plusTage(gilt.ab, -1))} rechnen wie bisher${naechste ? `, ab ${datumAT(naechste.ab)} gilt der dort eingetragene Satz` : ''}.`}
      </p>
    </div>
  );
}

/** Die Sätze der Reihe nach — nur, wenn es mehr als einen gibt. */
export default function KostensatzVerlauf({ kosten, heute, onZuruecknehmen }: {
  kosten: Kostensaetze;
  heute: string;
  onZuruecknehmen: (a: KostenAenderung) => void;
}) {
  const aenderungen = kosten.aenderungen ?? [];
  if (aenderungen.length === 0) return null;
  const gilt = kostensaetzeAm(kosten, heute);
  const zeilen: { ab: string | null; satz: Kostensaetze | KostenAenderung }[] = [{ ab: null, satz: kosten }, ...aenderungen.map((a) => ({ ab: a.ab, satz: a }))];
  return (
    <div className="mt-4">
      <h3 className="teil-titel">Verlauf</h3>
      <List>
        {zeilen.map(({ ab, satz }, i) => {
          const bis = zeilen[i + 1]?.ab;
          return (
            <ListRow
              key={ab ?? 'anfang'}
              title={<Angaben teile={[
                <Nummer key="f">Facharbeiter {euro(satz.fach)}</Nummer>,
                <Nummer key="h">Helfer {euro(satz.helper)}</Nummer>,
                ...STUFEN.filter((s) => satz.stufen?.[s] != null).map((s) => <Nummer key={s}>{satzName(s)} {euro(satz.stufen![s]!)}</Nummer>),
              ]} />}
              subtitle={<Angaben teile={[
                `${ab ? `ab ${datumAT(ab)}` : 'von Anfang an'}${bis ? ` bis ${datumAT(plusTage(bis, -1))}` : ''}`,
                satz === gilt ? 'gilt jetzt' : ab && ab > heute && 'kommt noch',
              ]} />}
            >
              {ab && <LoeschenKnopf label={`Kostensätze ab ${datumAT(ab)} zurücknehmen`} onClick={() => onZuruecknehmen(satz as KostenAenderung)} />}
            </ListRow>
          );
        })}
      </List>
    </div>
  );
}

/** Die Rückfrage dazu — die Ansicht stellt sie außerhalb ihres Formulars hin, sonst speicherte ein Knopf darin die Sätze. */
export function KostensatzZuruecknehmen({ kosten, aenderung, onAbbrechen, onZuruecknehmen }: {
  kosten: Kostensaetze | null;
  aenderung: KostenAenderung | null;
  onAbbrechen: () => void;
  onZuruecknehmen: (a: KostenAenderung) => Promise<void>;
}) {
  return (
    <ConfirmDialog
      open={aenderung !== null}
      title="Änderung zurücknehmen?"
      message={aenderung && kosten
        ? `Ab dem ${datumAT(aenderung.ab)} gelten dann wieder die Sätze davor: ${satzText(kostensaetzeAm(kosten, plusTage(aenderung.ab, -1)))} für Facharbeiter und Helfer.`
        : undefined}
      confirmLabel="Zurücknehmen"
      onCancel={onAbbrechen}
      onConfirm={async () => { if (aenderung) await onZuruecknehmen(aenderung); }}
    />
  );
}
