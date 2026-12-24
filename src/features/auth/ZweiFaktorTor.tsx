import type { ComponentProps } from 'react';
import MarkenBand from '@/components/MarkenBand';
import ZweiFaktorSeite from './ZweiFaktorSeite';
import { WiederherstellungsCodes } from './ZweiFaktorEinrichten';

/**
 * ALLES ZUM ZWEITEN FAKTOR VOR DER APP, in einem Baustein, den nur lädt, wer
 * ihn braucht (V11: der gemeinsame Baustein war an seiner Grenze).
 *
 * Die Codes stehen absichtlich hier und nicht als eigener Baustein: man sieht
 * sie genau einmal, direkt nach dem Einrichten. Dann ist dieser Baustein
 * schon da — ein Funkloch in diesem Augenblick kostet sie nicht.
 */
export default function ZweiFaktorTor({
  codes,
  onCodesFertig,
  ...seite
}: { codes: string[] | null; onCodesFertig: () => void } & (ComponentProps<typeof ZweiFaktorSeite> | { bedarf: 'keiner'; onCodes: (codes: string[]) => void; onAbmelden: () => void })) {
  if (codes) {
    return (
      // Derselbe Rahmen wie die Zwei-Faktor-Seite davor: Raster und Blatt gehören zur App (V11).
      <div className="hauptflaeche recht-flaeche"><main className="inhalt konto-tor"><div className="space-y-6">
        <MarkenBand />
        <h1 className="font-titel text-2xl font-normal text-ink-deep">Zwei-Faktor-Anmeldung eingerichtet</h1>
        <WiederherstellungsCodes codes={codes} onWeiter={onCodesFertig} />
      </div></main></div>
    );
  }
  return seite.bedarf === 'keiner' ? null : <ZweiFaktorSeite {...seite} />;
}
