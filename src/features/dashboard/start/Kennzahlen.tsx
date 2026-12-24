import type { ReactNode } from 'react';
import Metric, { MetricRow } from '@/components/Metric';
import { Messlatte } from '@/components/Lotwege';

export interface Kennzahl {
  key: string;
  label: string;
  wert: ReactNode;
  zusatz?: string;
  /** Wo die Grenze der Zahl bekannt ist (Überfälliges gegen alles Offene): der Anteil als Messlatte. */
  latte?: { ist: number; soll: number };
  to: string;
  ton?: 'danger';
  /**
   * Nichts zu tun: keine offene Rechnung, kein unverrechneter Schein, keine
   * Anforderung. Solche Zahlen fallen aus der Zeile — „Überfällig € 0,00“ sagt
   * nichts, was das Fehlen der Angabe nicht auch sagt. Zustände wie Resturlaub,
   * Saldo oder aktive Baustellen tragen das Feld nie: dort ist auch die Null
   * eine Auskunft.
   */
  leer?: boolean;
}

/** Das Blatt um den Stand und seinen Platzhalter — eine `.karte`, damit der Takt es wie die Nachbarn auf Linien setzt. */
export function StandBlatt({ children }: { children: ReactNode }) {
  return <div className="panel karte start-stand"><div className="schriftfeld schriftfeld-blatt">{children}</div></div>;
}

/**
 * DER STAND IST DER BLICK NEBENBEI (E22, seit V11 neben der Arbeit): die
 * Startseite ist zum Handeln da, deshalb steht er am Schreibtisch in der
 * rechten Spalte und auf schmalen Breiten nach dem, was jemanden braucht —
 * vorher im Seitenkopf darüber.
 *
 * Gezeichnet wird mit demselben Baustein wie auf allen anderen Seiten
 * (`MetricRow`, E23); hier kommt nur dazu, dass leere Zahlen ausfallen.
 * Gerechnet wird nach wie vor in `aufbau.ts`.
 */
export default function Kennzahlen({ werte }: { werte: Kennzahl[] }) {
  const liste = werte.filter((k) => !k.leer).slice(0, 4);
  if (liste.length === 0) return null;
  return (
    <StandBlatt><MetricRow label="Stand">
      {liste.map((k) => (
        <Metric key={k.key} label={k.label} value={k.wert} to={k.to} tone={k.ton}
          hint={k.latte ? <>{k.zusatz}<Messlatte {...k.latte} name={null} stufe="rot" /></> : k.zusatz}
        />
      ))}
    </MetricRow></StandBlatt>
  );
}
