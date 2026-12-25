/** Die Bestellung beim Großhändler als Beleg (M-9) — nur die Weiche; die Arbeit steht in `pg/bestellungen.ts`. */
import * as pg from './pg/bestellungen';

export type {
  BestellErgebnis, Bestellung, BestellungKurz, BestellungZeile, Lieferort, NeueBestellung,
} from './pg/bestellungen';

export const bestellungAnlegen = pg.bestellungAnlegen;
export const bestellungTerminSetzen = pg.bestellungTerminSetzen;
export const bestellungenListe = pg.bestellungenListe;
export const bestellungLaden = pg.bestellungLaden;
export const bestellNummern = pg.bestellNummern;
export const letzteLageranschrift = pg.letzteLageranschrift;
