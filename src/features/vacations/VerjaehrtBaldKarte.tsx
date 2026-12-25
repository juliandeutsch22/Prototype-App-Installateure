import { useEffect, useRef, useState } from 'react';
import type { AppUser, UrlaubHinweis } from '@/types';
import Angaben from '@/components/Angaben';
import Card from '@/components/Card';
import { List, ListRow } from '@/components/ListRow';
import { TeilFehler } from '@/components/States';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import { listUrlaubHinweise } from '@/lib/db/urlaubsanspruch';
import { datumAT } from '@/lib/datum';
import { tageWort, todayStr } from '@/lib/time';
import { baldVerjaehrt } from './urlaubHinweise';

/**
 * WESSEN URLAUB BALD VERJÄHRT (Z-12), für alle, die über Urlaub entscheiden:
 * jetzt lässt er sich noch unterbringen. Ohne solchen Urlaub steht keine
 * Karte da — das ist der Normalfall.
 */
export default function VerjaehrtBaldKarte({ companyId, belegschaft, hin }: {
  companyId: string;
  belegschaft: AppUser[];
  /** Von der Startseite gekommen: die Karte ins Bild holen. */
  hin: boolean;
}) {
  const [hinweise, setHinweise] = useState<UrlaubHinweis[] | 'fehler'>([]);
  const [versuch, setVersuch] = useState(0);
  useBeiAktualisieren(() => setVersuch((v) => v + 1));
  const huelle = useRef<HTMLDivElement>(null);
  const geholt = useRef(false);

  useEffect(() => {
    let weg = false;
    listUrlaubHinweise(companyId)
      .then((h) => { if (!weg) setHinweise(h); })
      .catch(() => { if (!weg) setHinweise('fehler'); });
    return () => { weg = true; };
  }, [companyId, versuch]);

  const liste = hinweise === 'fehler' ? [] : baldVerjaehrt(hinweise, belegschaft.filter((u) => u.active !== false), todayStr());
  const da = liste.length > 0;
  useEffect(() => {
    if (!hin || !da || geholt.current) return;
    geholt.current = true;
    huelle.current?.scrollIntoView?.({ block: 'start' });
  }, [hin, da]);

  if (hinweise === 'fehler') return <TeilFehler was="Der Urlaub, der bald verjährt," onRetry={() => setVersuch((v) => v + 1)} />;
  if (!da) return null;
  return (
    <div ref={huelle} className="sprung-ziel">
      <Card
        title="Urlaub, der bald verjährt"
        anzahl={liste.length}
        hint="Offener Urlaub verjährt zwei Jahre nach Ende seines Urlaubsjahres (§ 4 Abs 5 UrlG), aber nur, wenn die Person rechtzeitig aufgefordert und darauf hingewiesen wurde. Das übernimmt Senklot zu Beginn jedes Urlaubsjahres und noch einmal vor der Frist. Hier steht, wessen Urlaub in dieser Frist liegt."
        buendig
      >
        <List>
          {liste.map((b) => (
            <ListRow
              key={b.id}
              title={b.name}
              subtitle={<Angaben teile={[`${tageWort(b.offen)} aus ${b.urlaubsjahr}`, `bis ${datumAT(b.verjaehrtAm)}`, b.gelesen ? 'Hinweis gelesen' : 'Hinweis nicht gelesen']} />}
            />
          ))}
        </List>
      </Card>
    </div>
  );
}
