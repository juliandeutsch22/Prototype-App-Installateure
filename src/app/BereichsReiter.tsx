import { Link } from 'react-router-dom';
import { Zaehler } from '@/components/Badge';
import { useReiterImBild } from '@/components/reiterImBild';
import type { OffenePosten } from '@/lib/db/offenePosten';
import { hinweisWort, hinweisZahl, type BereichsReiterEintrag } from './navigation';

/**
 * DIE REITER EINES BEREICHS (Linie V11, 24.12.2026) — die Seiten, die unter
 * „Aufträge“, „Geld“ oder „Lager“ zusammengehören. Sie stehen unter dem
 * Seitentitel, in derselben Gestalt wie die Reiter der Einstellungen
 * (`Unterreiter`): Text auf der Titelflucht, ein Strich unter dem gewählten.
 *
 * Links und keine Knöpfe: jeder Reiter ist eine eigene Seite mit eigener
 * Adresse, der Zurück-Knopf führt zurück.
 */
export default function BereichsReiter({ name, reiter, aktiv, posten }: {
  name: string;
  reiter: BereichsReiterEintrag[];
  aktiv: BereichsReiterEintrag;
  posten?: OffenePosten;
}) {
  const leiste = useReiterImBild<HTMLElement>(aktiv.to);
  return (
    <nav ref={leiste} className="reiterleiste bereichs-reiter" aria-label={name}>
      {reiter.map((r) => {
        const an = r === aktiv;
        const zahl = r.item ? hinweisZahl(r.item, posten) : 0;
        return (
          <Link key={r.to} to={r.to} className={`lot-reiter ${an ? 'bereichs-reiter-an' : ''}`} aria-current={an ? 'page' : undefined}>
            {r.label}
            {r.item?.hinweis && <Zaehler anzahl={zahl} was={hinweisWort(r.item.hinweis, zahl)} auf="ruhig" />}
          </Link>
        );
      })}
    </nav>
  );
}
