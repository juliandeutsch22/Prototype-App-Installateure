import { Link } from 'react-router-dom';
import { WeitereAngaben } from '@/components/LotBausteine';
import { menge } from '@/lib/menge';
import type { Leistungsumfang } from '@/lib/db/projects';

/** Zugeklappt, weil ein Umfang auch vierzig Zeilen hat; die Zahl sagt vorher, wie viel darin steht. */
export default function VereinbarterUmfang({ umfang, mitVerweis = false }: {
  umfang: Leistungsumfang[];
  /** Für Rollen, die das Angebot öffnen dürfen. */
  mitVerweis?: boolean;
}) {
  const anzahl = umfang.reduce((n, u) => n + u.positionen.filter((p) => p.art === 'position').length, 0);
  if (anzahl === 0) return null;
  return (
    <WeitereAngaben titel="Vereinbarter Umfang" zusatz={anzahl === 1 ? '1 Position laut Angebot' : `${anzahl} Positionen laut Angebot`}>
      {umfang.map((u) => (
        <div key={u.angebot} className="mt-3 first:mt-0">
          <p className="section-label">
            {u.nachtrag ? 'Nachtrag' : 'Angebot'}{' '}
            {mitVerweis ? <Link to={`/quotes/${u.angebot}`} className="link-still">{u.nummer}</Link> : u.nummer}
          </p>
          <ul className="mt-1 divide-y divide-line">
            {u.positionen.map((p, i) => p.art === 'titel'
              ? <li key={i} className="py-2 text-fliess font-semibold text-ink-deep">{p.label}</li>
              : (
                <li key={i} className="flex items-baseline justify-between gap-4 py-2 text-fliess text-ink">
                  <span className="min-w-0 whitespace-pre-line break-words">{p.label}</span>
                  <span className="nr shrink-0">{menge(p.menge, p.einheit)}</span>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </WeitereAngaben>
  );
}
