import { useState } from 'react';
import type { Company, UrlaubHinweis } from '@/types';
import Button from '@/components/Button';
import Hinweiszeile from '@/components/Hinweiszeile';
import { useToast } from '@/components/Toast';
import { urlaubHinweiseGelesen } from '@/lib/db/urlaubsanspruch';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import { tageWort, todayStr } from '@/lib/time';
import { erinnerung, hinweisText, ungelesen } from './urlaubHinweise';

function GelesenKnopf({ ids, onGelesen }: { ids: string[]; onGelesen: () => unknown }) {
  const toast = useToast();
  const [speichert, setSpeichert] = useState(false);

  async function gelesen() {
    setSpeichert(true);
    try {
      await urlaubHinweiseGelesen(ids);
      await onGelesen();
    } catch (e) {
      toast.error(grundAus(e, '„Gelesen“ konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  return <Button variant="secondary" className="mt-2" loading={speichert} onClick={() => void gelesen()}>Gelesen</Button>;
}

/**
 * DER HINWEIS VOR DER VERJÄHRUNG (Z-12), auf der Startseite und im Urlaub:
 * solange die Person ihn nicht bestätigt hat. „Gelesen“ hält den Zeitpunkt
 * fest — er ist der Nachweis des Betriebs.
 */
export default function UrlaubHinweise({ hinweise, company, onGelesen }: {
  hinweise: readonly UrlaubHinweis[];
  company: Company | null | undefined;
  onGelesen: () => unknown;
}) {
  const heute = todayStr();
  const neu = ungelesen(hinweise, heute);
  const bitte = erinnerung(hinweise, company, heute);
  if (neu.length === 0 && !bitte) return null;

  return (
    <>
      {neu.length > 0 && (
        // Ganz offen: der Wortlaut ist der Hinweis selbst. Hinter „Anzeigen“ hätte ihn vielleicht niemand gelesen.
        <Hinweiszeile offenWeil="Der Wortlaut ist der gesetzliche Hinweis; nur gelesen zählt er.">
          {neu.map((j) => (
            <p key={j.hinweis.id} className="mt-2 first:mt-0"><b>Urlaub aus {j.hinweis.urlaubsjahr}:</b> {hinweisText(j, company?.name)}</p>
          ))}
          <GelesenKnopf ids={neu.map((j) => j.hinweis.id)} onGelesen={onGelesen} />
        </Hinweiszeile>
      )}
      {bitte && (
        <Hinweiszeile>
          <p><b>Bitte Resturlaub bis {datumAT(bitte.bis)} verbrauchen.</b> Aus früheren Jahren {bitte.tage === 1 ? 'ist' : 'sind'} noch {tageWort(bitte.tage)} offen.</p>
        </Hinweiszeile>
      )}
    </>
  );
}
