import { type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import Icon from './Icon';

/**
 * DIE ZEICHEN DER LINIE V11, DIE EINEN STAND ZEIGEN (24.12.2026): Messlatte
 * und Weg. Das Senkblei heißt überall dasselbe — „hier stehst du“. Für eine
 * Folge von oben nach unten: `LotVerlauf`. Gestaltung: `styles/lot-bereiche.css`.
 *
 * Keines trägt eine Aussage allein: Stand und Grenze stehen als Text daneben
 * oder, wo dafür kein Platz ist, im Namen für die Vorlesehilfe.
 */

/** Wie weit eine Menge gegen ihre Grenze ist. Für die bemaßte Form mit Beschriftung: `Masslinie`. */
export function Messlatte({ ist, soll, name, lot = false, stufe }: {
  ist: number;
  soll: number;
  /** Der ganze Satz („178 von 240 Stunden“). `null`, wenn er daneben als Text steht. */
  name: string | null;
  /** Das Blei am Stand — einmal je Seite, an der Hauptsache. */
  lot?: boolean;
  /** Rot auch unter der Grenze, wo wenig der Engpass ist (Lager). Über der Grenze ist sie es immer. */
  stufe?: 'rot';
}) {
  if (!(soll > 0)) return null;
  const anteil = `${Math.round(Math.min(1, Math.max(0, ist / soll)) * 1000) / 10}%`;
  return (
    <span
      className="messlatte"
      data-stufe={ist > soll ? 'rot' : stufe}
      data-lot={lot || undefined}
      {...(name ? { role: 'img', 'aria-label': name } : { 'aria-hidden': true })}
    >
      <span className="messlatte-grund" />
      <span className="messlatte-strecke" style={{ width: anteil }} />
      {lot && <span className="messlatte-blei" style={{ left: anteil }} />}
    </span>
  );
}

export type WegStand = 'erledigt' | 'jetzt' | 'offen';

export interface WegSchritt {
  name: string;
  stand: WegStand;
  /** Unter dem Namen: „seit 21. Sept.“, „1 von 3“. */
  zusatz?: ReactNode;
  /** Wohin der Schritt führt — nur, wo es dort etwas zu sehen gibt. */
  to?: string;
}

const WEG_WORT: Record<WegStand, string> = { erledigt: 'erledigt', jetzt: 'jetzt', offen: 'noch offen' };

/** Der Weg eines Auftrags, waagrecht: Angebot, Baustelle, Rechnung, Bezahlt. */
export function Weg({ name, schritte }: { name: string; schritte: WegSchritt[] }) {
  return (
    <ol className="weg" aria-label={name}>
      {schritte.map((s, i) => (
        <li key={s.name} className="weg-schritt" data-stand={s.stand} aria-current={s.stand === 'jetzt' ? 'step' : undefined}>
          <span
            className="weg-spur"
            aria-hidden="true"
            data-links={i === 0 ? undefined : s.stand === 'offen' ? 'offen' : 'gegangen'}
            data-rechts={i === schritte.length - 1 ? undefined : schritte[i + 1].stand === 'offen' ? 'offen' : 'gegangen'}
          >
            <span className="weg-zeichen">{s.stand === 'erledigt' && <Icon name="haken" size={14} />}</span>
          </span>
          {s.to ? <Link to={s.to} className="weg-name">{s.name}</Link> : <span className="weg-name">{s.name}</span>}
          <span className="sr-only">{`, ${WEG_WORT[s.stand]}`}</span>
          {s.zusatz && <span className="weg-zusatz">{s.zusatz}</span>}
        </li>
      ))}
    </ol>
  );
}
