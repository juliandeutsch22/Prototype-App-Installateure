import { FormGrid, InputField } from '@/components/Field';
import { ZahlWertFeld } from '@/components/ZahlFeld';
import type { KundenKonditionen } from '@/lib/kundenKonditionen';

/** Eine ganze Zahl oder leer — Tage. */
const ganz = (text: string) => (text.trim() === '' ? null : Math.floor(Number(text) || 0));

/**
 * Zahlungsziel, Skonto und Nachlass eines Kunden (G-11) — beim Anlegen und in
 * der Kundenakte dieselben Felder. Jedes bleibt leer möglich: dann gilt, was
 * unter Einstellungen für den Betrieb steht.
 */
export default function KonditionenFelder({
  idPrefix, wert, onChange,
}: {
  idPrefix: string;
  wert: KundenKonditionen;
  onChange: (neu: KundenKonditionen) => void;
}) {
  return (
    <>
      <p className="text-meta text-ink-muted">
        Vorgabe für neue Rechnungen und Angebote an diesen Kunden. Leer heißt: wie im Betrieb eingestellt.
      </p>
      <FormGrid>
        <InputField
          id={`${idPrefix}-ziel`} label="Zahlungsziel" einheit="Tage" type="number" tastatur="ganz" min="0" max="365"
          placeholder="wie der Betrieb"
          value={wert.zahlungszielTage == null ? '' : String(wert.zahlungszielTage)}
          onChange={(e) => onChange({ zahlungszielTage: ganz(e.target.value) })}
        />
        <ZahlWertFeld
          id={`${idPrefix}-skonto`} label="Skonto" einheit="%" placeholder="0 = kein Skonto"
          wert={wert.skontoProzent ?? null}
          onWert={(n) => onChange({ skontoProzent: n })}
        />
        <InputField
          id={`${idPrefix}-skonto-tage`} label="Skontofrist" einheit="Tage" type="number" tastatur="ganz" min="1" max="365"
          value={wert.skontoTage == null ? '' : String(wert.skontoTage)}
          onChange={(e) => onChange({ skontoTage: ganz(e.target.value) })}
        />
        <ZahlWertFeld
          id={`${idPrefix}-nachlass`} label="Nachlass" einheit="%" placeholder="leer = keiner"
          wert={wert.nachlassProzent ?? null}
          onWert={(n) => onChange({ nachlassProzent: n })}
        />
      </FormGrid>
      <InputField
        id={`${idPrefix}-nachlass-name`} label="Nachlass — Bezeichnung" placeholder="z. B. Stammkundenrabatt" maxLength={80}
        value={wert.nachlassBezeichnung ?? ''}
        onChange={(e) => onChange({ nachlassBezeichnung: e.target.value || null })}
      />
    </>
  );
}
