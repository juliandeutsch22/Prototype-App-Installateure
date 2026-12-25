import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import Auskunft from '@/components/Auskunft';
import Button from '@/components/Button';
import KnopfLink from '@/components/KnopfLink';
import Suchfenster from './Suchfenster';

/**
 * EINE ADRESSE, DIE ES NICHT GIBT (D4-C13, Durchsicht 23.11.2026). Bis dahin
 * führte sie still auf die Startseite: wer einem alten Link aus einer Mail
 * folgte, stand auf „Heute“ und wusste nicht, ob er sich vertippt hat oder
 * die Seite verschwunden ist. Jetzt steht es da, mit den zwei Wegen, die
 * weiterhelfen — die Startseite und die Suche über alles.
 *
 * Die alten Adressen der App (`/order`, `/stock`, `/notifications` …) landen
 * nicht hier, sie leiten weiter wie bisher.
 */
export default function UnbekannteSeite() {
  const { pathname } = useLocation();
  const [suche, setSuche] = useState(false);
  return (
    <>
      <Auskunft
        titel="Diese Seite gibt es nicht (mehr)"
        text={<>Unter <span className="font-mono break-all">{pathname}</span> steht nichts. Der Link ist vielleicht alt oder unvollständig.</>}
        wege={(
          <>
            <Button variant="secondary" onClick={() => setSuche(true)}>Suchen</Button>
            <KnopfLink to="/">Zur Startseite</KnopfLink>
          </>
        )}
      />
      <Suchfenster offen={suche} onSchliessen={() => setSuche(false)} />
    </>
  );
}
