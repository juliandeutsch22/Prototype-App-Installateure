import { InputField } from '@/components/Field';
import { menge as fmtMenge } from '@/lib/menge';
import { artikelMengeFehler } from './teilmengeWahl';

/**
 * DIE MENGE IN DER EINHEIT DES ARTIKELS (M-4, N-M-1; Abholen: Paket 25): für
 * eine Zeile, die anders bestellt oder angefordert ist, als der Artikel zählt
 * („2 Pkg“, Artikel in Stk). Die Datenbank bucht genau diese Zahl — die der
 * Zeile wäre keine Menge des Artikels.
 *
 * `packung`: wie viele eine Packung laut Katalog sind. Damit steht ein
 * Vorschlag im Feld; woher er kommt, steht darunter — die Packung am Artikel
 * muss nicht die dieses Händlers sein.
 */
export default function ArtikelMengeFeld({
  id, label, satz, einheit, packung, wert, onChange,
}: {
  id: string;
  label: string;
  /** „Bestellt: 2 Pkg“ — davor, dass der Artikel anders zählt. */
  satz: string;
  einheit: string;
  packung?: number | null;
  wert: string;
  onChange: (wert: string) => void;
}) {
  const fehler = wert.trim() ? artikelMengeFehler(wert, einheit) : null;
  return (
    <div>
      <InputField
        id={id}
        label={label}
        pflicht
        inputMode="decimal"
        value={wert}
        aria-invalid={fehler ? true : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      <p className="mt-1 text-meta text-ink-muted">
        {satz}{packung ? ` Vorgeschlagen mit ${fmtMenge(packung)} ${einheit} je Packung laut Katalog — bitte prüfen.` : ''}
      </p>
      {fehler && <p className="mt-1 text-meta text-danger" role="alert">{fehler}</p>}
    </div>
  );
}
