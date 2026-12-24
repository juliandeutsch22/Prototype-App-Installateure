import type { Schritt } from './schritte';

/**
 * WAS DEM GESPERRTEN KNOPF „UNTERSCHREIBEN UND ABSCHLIESSEN“ FEHLT (D1-C4,
 * Durchsicht 23.11.2026).
 *
 * Bis dahin stand er grau da, und vier seiner acht Sperren nannte niemand: am
 * Handy sah man nur einen Knopf, der nichts tut. DIESE LISTE IST DIE SPERRE —
 * der Knopf hängt an ihr, nicht an einer zweiten Bedingung daneben; so kann
 * keine Sperre ohne Grund dazukommen. Jeder Grund kennt sein Feld, ein Tipp
 * führt hin. Was nur Warten braucht, steht allein da und hat kein Ziel.
 */
export interface Fehlendes {
  was: string;
  schritt: Schritt;
  /** Kennung des Felds, zu dem der Tipp führt. */
  ziel: string;
}

export interface Sperre {
  /** Es lädt noch etwas — dann steht nur das da. */
  wartet: string | null;
  fehlt: Fehlendes[];
}

export function abschlussSperre(s: {
  baustelleDa: boolean;
  entwurfLaedt: boolean;
  fotoLaeuft: boolean;
  /** Eingetippt, aber nicht übernommen: „07:00–15:30“ bzw. der Name der freien Zeile in Anführungszeichen. */
  offeneZeit: string | null;
  offenesMaterial: string | null;
  ohneMenge: { id: string; name: string }[];
  monteurGesetzt: boolean;
  kundeGesetzt: boolean;
  kundeName: string;
}): Sperre {
  const wartet = !s.baustelleDa
    ? 'Die Stammdaten der Baustelle werden noch geladen.'
    : s.entwurfLaedt
      ? 'Der Entwurf wird noch geladen.'
      : s.fotoLaeuft
        ? 'Ein Foto wird noch verarbeitet.'
        : null;
  // In der Reihenfolge des Scheins: der Tipp führt zum ersten.
  const fehlt: Fehlendes[] = [];
  if (s.offeneZeit) fehlt.push({ was: `Zeit ${s.offeneZeit} übernehmen`, schritt: 1, ziel: 'lz-hinzufuegen' });
  if (s.ohneMenge.length > 0) {
    fehlt.push({ was: `Menge bei ${s.ohneMenge.map((m) => `„${m.name}“`).join(', ')}`, schritt: 2, ziel: `wsmenge-${s.ohneMenge[0].id}` });
  }
  if (s.offenesMaterial) fehlt.push({ was: `${s.offenesMaterial} hinzufügen`, schritt: 2, ziel: 'wsmfrei' });
  if (!s.monteurGesetzt) fehlt.push({ was: 'Unterschrift Monteur', schritt: 4, ziel: 'schein-monteur' });
  if (s.kundeName.trim().length < 2) fehlt.push({ was: 'Name des Kunden', schritt: 4, ziel: 'wskname' });
  if (!s.kundeGesetzt) fehlt.push({ was: 'Unterschrift Kunde', schritt: 4, ziel: 'schein-kunde' });
  return { wartet, fehlt };
}
