import { useEffect, useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import { ladeLauf } from '@/lib/db/laeufe';
import { pushBeurteilen, type Lauf } from '@shared/laufStatus';
import Hinweiszeile from '@/components/Hinweiszeile';
import InfoHint from '@/components/InfoHint';
import { WeitereAngaben } from '@/components/LotBausteine';

/**
 * Ob die Push-Meldungen ankommen.
 *
 * WARUM DAS EINE EIGENE ZEILE IST UND NICHT `LaufStatus` MIT EINER DRITTEN
 * ART. Die beiden Nachtläufe MÜSSEN laufen; bleiben sie aus, ist genau das
 * der Fehler, und `beurteile` meldet nach fünfzig Stunden „überfällig".
 *
 * Push läuft, WENN etwas passiert. Bestellt drei Tage niemand Material, geht
 * zu Recht keine Meldung hinaus. Dieselbe Frist darübergelegt, stünde am
 * ruhigen Wochenende eine Warnung über etwas, das gar nichts zu tun hatte —
 * und eine Warnung, die grundlos erscheint, wird nach zwei Wochen nicht mehr
 * gelesen. Auch dann nicht, wenn sie einmal recht hat.
 *
 * DER FALL, DER WEHTUT, ist ohnehin ein anderer: nicht die einzelne verlorene
 * Meldung, sondern der systematische Ausfall — ein Schlüssel stimmt nicht
 * mehr, die Adresse zeigt ins Leere, die Function ist nicht ausgeliefert.
 * Dann geht KEINE Meldung mehr hinaus, und niemand merkt es, denn eine
 * Push-Meldung, die nicht kommt, sieht aus wie eine, die es nicht zu senden
 * gab. `app.push_nachsehen()` zählt das stündlich mit.
 */
export default function PushStatus() {
  const { user } = useAuth();
  const [lauf, setLauf] = useState<Lauf<'push'> | undefined>();
  const [geladen, setGeladen] = useState(false);

  // An der Kennung, nicht am `user`-Objekt — wie in `LaufStatus`, und aus
  // demselben Grund: sonst lädt der Effekt in einer Schleife.
  const companyId = user?.companyId;

  useEffect(() => {
    if (!companyId) return;
    let weg = false;
    void ladeLauf(companyId, 'push').then((l) => {
      if (weg) return;
      setLauf(l);
      setGeladen(true);
    });
    return () => {
      weg = true;
    };
  }, [companyId]);

  if (!geladen) return null;

  const u = pushBeurteilen(lauf);
  const gestoert = u.stand === 'ueberfaellig';
  return (
    /*
      ZUGEKLAPPT BEI DEM GERÄT, UM DAS ES GEHT (D4-T16): ein eigenes Blatt für
      einen Satz, der fast immer „in Ordnung“ sagt, war vor allem Weg. Geht
      etwas nicht hinaus, steht die Warnung offen da — verstecken hieße, sie
      gerade dann zu verschweigen, wenn sie recht hat.
    */
    <WeitereAngaben titel="Prüfen, ob Meldungen ankommen" offen={gestoert}>
      {gestoert ? (
        // `status`, nicht `alert` — dieselbe Überlegung wie in `LaufStatus`: wer hier steht, sieht ohnehin hin.
        <Hinweiszeile stufe="warn" role="status">
          <p>{u.text}</p>
        </Hinweiszeile>
      ) : (
        /* Noch nichts angefallen ist ein Leersatz (15 px, E97), „alles durchgegangen“ ein Zustand (13 px). */
        <p className={`${u.stand === 'unbekannt' ? 'text-fliess' : 'text-meta'} text-ink-muted`}>{u.text}</p>
      )}
      <InfoHint about="Prüfen, ob Meldungen ankommen">
        Stündlich nachgesehen: von den Meldungen, die angestoßen wurden, wie viele haben den Versand nicht verlassen. Keine
        Frist — Push läuft, wenn es etwas zu melden gibt, und ein ruhiger Tag ist kein Befund.
      </InfoHint>
    </WeitereAngaben>
  );
}
