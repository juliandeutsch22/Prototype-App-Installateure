import type { PlanPerson } from './regeln';

type Einsatz = PlanPerson['einsaetze'][number];

/** Die Leiste zeigt mindestens 7 bis 17 Uhr; wer früher anfängt oder später fertig ist, zieht sie auf. */
const VON = 7;
const BIS = 17;

const stunden = (zeit: string) => Number(zeit.slice(0, 2)) + Number(zeit.slice(3, 5)) / 60;
/** Was außerhalb der Leiste läge (eine Abwesenheit ab sechs), endet an ihrem Rand. */
const inLeiste = (h: number, s: Skala) => Math.min(Math.max(h, s.von), s.bis);

export interface Skala { von: number; bis: number }

export function skala(personen: PlanPerson[]): Skala {
  const alle = personen.flatMap((p) => p.einsaetze);
  return {
    von: Math.min(VON, ...alle.flatMap((e) => (e.von ? [Math.floor(stunden(e.von))] : []))),
    bis: Math.max(BIS, ...alle.flatMap((e) => (e.bis ? [Math.ceil(stunden(e.bis))] : []))),
  };
}

/** Beschriftet wird jede zweite Stunde — auf dem Tablet stünden sonst Ziffern an Ziffern. */
export function marken({ von, bis }: Skala): number[] {
  return Array.from({ length: Math.floor((bis - von) / 2) + 1 }, (_, i) => von + i * 2);
}

/** Wo eine Stunde auf der Leiste liegt, in Prozent. */
export function lage(stunde: number, { von, bis }: Skala): number {
  return Math.round(((stunde - von) / (bis - von)) * 10000) / 100;
}

export function uhr(d: Date): number {
  return d.getHours() + d.getMinutes() / 60;
}

export interface Balken extends Einsatz {
  links: number;
  breite: number;
  /** Beginnt erst — die Fläche ist dann leer, sonst gefüllt. */
  spaeter: boolean;
}

/**
 * Die Einsätze einer Person als Balken, in Reihen: was sich überschneidet
 * (ganzer Tag neben einem Termin um zehn), liegt untereinander statt
 * übereinander. Fehlt eine Uhrzeit, reicht der Balken bis zum Rand — mehr
 * weiß der Plan nicht.
 */
export function reihen(einsaetze: Einsatz[], s: Skala, jetzt: number): Balken[][] {
  const out: { ende: number; balken: Balken[] }[] = [];
  const zeiten = einsaetze
    .map((e) => ({ e, von: e.von ? inLeiste(stunden(e.von), s) : s.von, bis: e.bis ? inLeiste(stunden(e.bis), s) : s.bis }))
    .sort((a, b) => a.von - b.von || b.bis - a.bis);
  for (const { e, von, bis } of zeiten) {
    const ende = Math.max(bis, von);
    const balken = { ...e, links: lage(von, s), breite: lage(ende, s) - lage(von, s), spaeter: !!e.von && von > jetzt };
    const reihe = out.find((r) => r.ende <= von);
    if (reihe) {
      reihe.balken.push(balken);
      reihe.ende = ende;
    } else out.push({ ende, balken: [balken] });
  }
  return out.map((r) => r.balken);
}
