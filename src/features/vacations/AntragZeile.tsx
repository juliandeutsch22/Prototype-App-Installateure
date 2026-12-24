import type { ReactNode } from 'react';
import type { Vacation } from '@/types';
import Angaben, { Nummer } from '@/components/Angaben';
import { fmtDauer } from '@/lib/time';
import { tageText } from './abwesenheitText';

/**
 * DIE ANGABEN EINES ANTRAGS IN DER ZEILE (Paket 19 der Durchsicht vom
 * 23.11.2026: D4-P8, D1-P12). Vorher liefen Zeitraum, Dauer und Anmerkung in
 * einer Punktkette („05.10.2026 – 16.10.2026 · 10 Tage“), und die Zahl, nach
 * der man sucht, stand in jeder Zeile an einer anderen Stelle. Jetzt steht sie
 * am rechten Rand, in allen Anträgen untereinander; die Art bleibt als Wort —
 * Urlaub verbraucht Urlaubstage, Zeitausgleich zählt Stunden.
 */

const istZa = (v: Pick<Vacation, 'art'>) => v.art === 'Zeitausgleich';

/** Was der Antrag kostet: Urlaub in Tagen, Zeitausgleich in Stunden (ältere Anträge tragen nur die Tage). */
export function AntragWert({ v }: { v: Pick<Vacation, 'art' | 'tage' | 'zaStunden'> }) {
  return <Nummer>{istZa(v) && v.zaStunden != null ? fmtDauer(Math.round(Number(v.zaStunden) * 60)) : tageText(Number(v.tage))}</Nummer>;
}

/**
 * Die Art des Antrags, unter einem Namen mit dem Zeitraum davor (`zeitraum`,
 * dann kurz „ZA“: rechts steht in derselben Zeile schon der Wert). Beim
 * ganztägigen Zeitausgleich stehen die Tage dabei, weil rechts die Stunden stehen.
 */
export function AntragArt({ v, zeitraum }: { v: Pick<Vacation, 'art' | 'tage' | 'zaVon' | 'zaBis' | 'zaStunden'>; zeitraum?: string }) {
  if (!istZa(v)) return <Angaben teile={[zeitraum, 'Urlaub']} />;
  const wort = zeitraum ? 'ZA' : 'Zeitausgleich';
  return (
    <Angaben teile={[
      zeitraum,
      !v.zaVon && v.zaStunden != null ? `${wort}, ${tageText(Number(v.tage))}`.replace(/ /g, '\u00a0') : wort,
      v.zaVon && v.zaBis && <Nummer>{v.zaVon.slice(0, 5)}–{v.zaBis.slice(0, 5)}</Nummer>,
    ]} />
  );
}

/** Zeitraum und Art links, der Wert rechts — die Zeile unter dem Namen. */
export function AntragMass({ children, wert }: { children: ReactNode; wert?: ReactNode }) {
  return (
    <span className="antrag-mass">
      <span className="min-w-0">{children}</span>
      {wert && <span className="antrag-mass-wert">{wert}</span>}
    </span>
  );
}

/** Der Zeitraum als Titel der eigenen Anträge — Gemessenes in Mono, das schmal umbrechen darf. */
export function AntragZeitraum({ children }: { children: string }) {
  return <span className="antrag-datum">{children}</span>;
}

/**
 * Die Knöpfe einer Zeile mit `AntragStand`. Eine Gruppe für sich, damit am
 * Handy der Stand rechts oben bleibt und nur die Knöpfe unter den Text rücken.
 */
export function AntragKnoepfe({ children }: { children: ReactNode }) {
  return (
    <span className="antrag-knoepfe [&>button]:min-h-[2.75rem] [&>button]:px-3 [&>button]:text-meta">{children}</span>
  );
}

/** Wert über dem Stand, am rechten Rand der eigenen Anträge. */
export function AntragStand({ wert, children }: { wert?: ReactNode; children: ReactNode }) {
  return (
    <span className="antrag-stand">
      {wert}
      {children}
    </span>
  );
}
