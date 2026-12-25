import type { ComponentProps } from 'react';
import AnmeldeHuelle from './AnmeldeHuelle';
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
      // „Abmelden“ gibt es hier nicht: die Codes sind genau einmal zu sehen, wer hier geht, hat sie verloren.
      <AnmeldeHuelle titel="Zwei-Faktor-Anmeldung eingerichtet">
        <WiederherstellungsCodes codes={codes} onWeiter={onCodesFertig} />
      </AnmeldeHuelle>
    );
  }
  return seite.bedarf === 'keiner' ? null : <ZweiFaktorSeite {...seite} />;
}
