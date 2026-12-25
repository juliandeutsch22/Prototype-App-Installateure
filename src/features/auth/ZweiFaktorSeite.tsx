import { useState, type FormEvent } from 'react';
import { codeEinloesen, codePruefen, type ZweiterFaktorBedarf } from '@/lib/auth/sitzung';
import Button from '@/components/Button';
import { InputField } from '@/components/Field';
import { ErrorState } from '@/components/States';
import { WeitereAngaben } from '@/components/LotBausteine';
import AnmeldeHuelle from './AnmeldeHuelle';
import ZweiFaktorEinrichten from './ZweiFaktorEinrichten';
import { grundAus } from '@/lib/fehlerGrund';

/**
 * NACH DEM PASSWORT DER ZWEITE FAKTOR (Runde 3, H1) — vor der App, vor der
 * Plattformseite, vor allem. Ohne ihn liefert die Datenbank diesem Konto
 * nichts; die Seite sagt, was zu tun ist.
 */
export default function ZweiFaktorSeite({
  bedarf,
  onCodes,
  onAbmelden,
}: {
  bedarf: Exclude<ZweiterFaktorBedarf, 'keiner'>;
  onCodes: (codes: string[]) => void;
  onAbmelden: () => void;
}) {
  const [code, setCode] = useState('');
  const [mitWiederherstellung, setMitWiederherstellung] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function pruefen(e: FormEvent) {
    e.preventDefault();
    setLaeuft(true);
    setFehler(null);
    try {
      if (mitWiederherstellung) await codeEinloesen(code);
      else await codePruefen(code);
      setCode('');
    } catch (err) {
      setFehler(grundAus(err, 'Der Code ließ sich nicht prüfen.'));
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <AnmeldeHuelle
      titel="Zwei-Faktor-Anmeldung"
      text={
        bedarf === 'einrichten'
          ? 'Für dieses Konto ist ein zweiter Faktor Pflicht. Richte ihn jetzt ein — danach geht es weiter.'
          : mitWiederherstellung
            ? 'Gib einen deiner Wiederherstellungscodes ein. Er gilt einmal; danach richtest du den zweiten Faktor neu ein.'
            : 'Gib den sechsstelligen Code aus deiner Authenticator-App ein.'
      }
      onAbmelden={onAbmelden}
    >
      {bedarf === 'einrichten' ? (
        <ZweiFaktorEinrichten onCodes={onCodes} />
      ) : (
        <form onSubmit={pruefen}>
          <div className="space-y-3">
            <InputField
              id="zf-code"
              label={mitWiederherstellung ? 'Wiederherstellungscode' : 'Code aus der App'}
              inputMode={mitWiederherstellung ? 'text' : 'numeric'}
              autoComplete="one-time-code"
              autoCapitalize="characters"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
              pflicht
            />
            {fehler && <ErrorState message={fehler} />}
          </div>
          <div className="fuss-aktionen">
            <Button type="submit" loading={laeuft} disabled={!code.trim()}>
              {mitWiederherstellung ? 'Code einlösen' : 'Anmelden'}
            </Button>
          </div>
          <button
            type="button"
            className="anmelde-nebenweg"
            onClick={() => {
              setMitWiederherstellung((w) => !w);
              setCode('');
              setFehler(null);
            }}
          >
            {mitWiederherstellung ? 'Doch mit dem Code aus der App' : 'Telefon nicht zur Hand? Wiederherstellungscode verwenden'}
          </button>
        </form>
      )}
      {/* Der seltene Ausweg zugeklappt (D4-T18) — ohne Anmeldung erreichbar, denn wer ihn braucht, kommt nicht hinein. */}
      <WeitereAngaben titel="Weder Telefon noch Code?">
        <p className="text-meta text-ink-muted">
          Die Geschäftsführung oder Administration deines Betriebs setzt den zweiten Faktor in deiner Benutzerakte zurück.
          Hat der Betrieb nur eine Leitung, tut es für deren Konto der Senklot-Support über den Notzugang — mit Rückruf an
          die Nummer aus dem Firmenbuch.
        </p>
      </WeitereAngaben>
    </AnmeldeHuelle>
  );
}
