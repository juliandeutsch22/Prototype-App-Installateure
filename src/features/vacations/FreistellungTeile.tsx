import { kalendertage, laengerAlsEinMonat } from '@shared/freistellung';
import InfoHint from '@/components/InfoHint';
import Schalter from '@/components/Schalter';
import { InputField } from '@/components/Field';
import type { Kuerzungszeile } from './freistellungKuerzung';

/*
  DIE ENTSCHEIDUNGEN BEIM BESTÄTIGEN — dieselben, ob ein Antrag wartet
  (`FreistellungenBestaetigen`) oder das Büro für jemanden einträgt
  (`FreistellungEintragen`, Z-9).
*/

/** Unbezahlter Urlaub: der Vorschlag zur Kürzung des Jahresanspruchs, änderbar und abwählbar. */
export function KuerzungTeil({ id, von, bis, zeilen, onZeilen }: {
  id: string;
  von: string;
  bis: string;
  zeilen: Kuerzungszeile[];
  onZeilen: (zeilen: Kuerzungszeile[]) => void;
}) {
  const aendern = (i: number, neu: Partial<Kuerzungszeile>) => onZeilen(zeilen.map((x, j) => (j === i ? { ...x, ...neu } : x)));
  return (
    <span className="flex flex-col gap-2 border-t border-line pt-2">
      <span className="flex flex-wrap items-center gap-2">
        Wegen des unbezahlten Urlaubs von {kalendertage(von, bis)} Tagen verringert sich der Jahresanspruch
        {zeilen.length > 1 ? ' — je Urlaubsjahr:' : ` um ${zeilen[0].tage} Tage.`}
        <InfoHint about="Kürzung des Urlaubsanspruchs">
          Jahresanspruch × Kalendertage unbezahlt ÷ Tage des Urlaubsjahres. Die Zahl ist ein Vorschlag:
          änderbar oder abwählbar, übernommen wird sie mit dem Bestätigen.
          {laengerAlsEinMonat(von, bis)
            ? ' Mehr als ein Monat: die Pflichtversicherung über den Betrieb endet, die Lohnverrechnung meldet ab.'
            : ''}
        </InfoHint>
      </span>
      {zeilen.map((z, i) => (
        <span key={z.urlaubsjahr} className="flex flex-wrap items-end gap-3">
          <Schalter
            id={`kz-an-${id}-${z.urlaubsjahr}`}
            label={`Urlaubsjahr ${z.urlaubsjahr} kürzen`}
            an={z.an}
            onChange={(wert) => aendern(i, { an: wert })}
          />
          <InputField
            id={`kz-tage-${id}-${z.urlaubsjahr}`}
            label="um Tage"
            tastatur="komma"
            value={z.tage}
            disabled={!z.an}
            onChange={(e) => aendern(i, { tage: e.target.value })}
          />
        </span>
      ))}
    </span>
  );
}

/** Tage über dem Kontingent des Anlasses (Runde 3, G17): als Urlaub oder mit Grund als Sonderurlaub. */
export function UeberKontingentWahl({ id, ueber, wahl, onWahl, grund, onGrund, urlaubEntscheiden }: {
  id: string;
  ueber: number;
  wahl: 'urlaub' | 'sonderurlaub' | undefined;
  onWahl: (wahl: 'urlaub' | 'sonderurlaub') => void;
  grund: string;
  onGrund: (grund: string) => void;
  /** Als Urlaub buchen darf nur, wer über Urlaub entscheidet. */
  urlaubEntscheiden: boolean;
}) {
  return (
    <span
      role="radiogroup"
      aria-labelledby={`ueber-titel-${id}`}
      className="flex flex-col gap-1 border-t border-line pt-2"
    >
      <span id={`ueber-titel-${id}`} className="flex flex-wrap items-center gap-2 text-ink">
        {ueber === 1 ? '1 Arbeitstag liegt' : `${ueber} Arbeitstage liegen`} über dem Kontingent. Wie bestätigen?
        <InfoHint about="Tage über dem Kontingent">
          Als Urlaub: die letzten Tage des Antrags werden als genehmigter Urlaub gebucht und zählen
          gegen den Resturlaub. Das darf nur, wer über Urlaub entscheidet. Als Sonderurlaub: alle Tage
          bleiben bezahlte Dienstverhinderung — mit einem Grund, der am Antrag stehen bleibt.
        </InfoHint>
      </span>
      <label className="flex min-h-touch items-start gap-3 py-1">
        <input
          type="radio"
          name={`ueber-${id}`}
          className="mt-1 h-5 w-5 shrink-0 accent-[color:var(--accent-deep)]"
          checked={wahl === 'urlaub'}
          disabled={!urlaubEntscheiden}
          onChange={() => onWahl('urlaub')}
        />
        <span className="text-fliess">
          Tage darüber als Urlaub buchen
          {!urlaubEntscheiden && (
            <span className="block text-ink-muted">Nur, wer über Urlaub entscheidet.</span>
          )}
        </span>
      </label>
      <label className="flex min-h-touch items-start gap-3 py-1">
        <input
          type="radio"
          name={`ueber-${id}`}
          className="mt-1 h-5 w-5 shrink-0 accent-[color:var(--accent-deep)]"
          checked={wahl === 'sonderurlaub'}
          onChange={() => onWahl('sonderurlaub')}
        />
        <span className="text-fliess">Als Sonderurlaub bestätigen (mit Grund)</span>
      </label>
      {wahl === 'sonderurlaub' && (
        <InputField
          id={`ueber-grund-${id}`}
          label="Grund für die Tage darüber"
          pflicht
          value={grund}
          onChange={(e) => onGrund(e.target.value)}
        />
      )}
    </span>
  );
}
