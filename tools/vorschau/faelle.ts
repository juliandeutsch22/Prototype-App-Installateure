/*
 * ZUSTÄNDE DER VORSCHAU ÜBER DIE ADRESSE (Durchsicht 23.11.2026, Paket 8).
 *
 * Die Beispieldaten zeigen den Normalfall. Mehrere Bildschirme, die die
 * Stufe C umbaut, entstehen aber nur in einem bestimmten Zustand — abgemeldet,
 * zweiter Faktor offen, Startpasswort, Supporteinblick, keine Verbindung … —
 * und waren in der Vorschau nie zu sehen. Hier wird jeder dieser Zustände
 * einzeln eingeschaltet, ohne die Beispielfirma für alle anderen Aufnahmen zu
 * ändern:
 *
 *   ?fall=startpasswort,offline   Zustände (Liste in `FAELLE`)
 *   ?firma=rechnungsarten          Ein/Aus-Felder des Betriebs auf „an“
 *   ?annahme=abgelehnt            Stand der Annahmeseite (`ANNAHME_STAENDE`)
 *
 * Was ein Fall genau bewirkt, steht in `tools/vorschau/README.md`; geprüft
 * wird jeder in `tests/unit/vorschauErsatz.test.ts`.
 */

/** Jeder bekannte Fall. Ein unbekannter Name fällt im Test auf, nicht stumm in der Vorschau. */
export const FAELLE = [
  'abgemeldet',
  'faktor-pruefen',
  'faktor-einrichten',
  'startpasswort',
  'einblick',
  'supportband',
  'offline',
  'live-weg',
  'neue-fassung',
  'fehlertafel',
  'papierkorb',
  'rechnungenLesen',
  'abwesenheiten',
  'gleicher-kunde',
  'material',
] as const;
export type Fall = (typeof FAELLE)[number];

export const ANNAHME_STAENDE = ['offen', 'angenommen', 'abgelehnt', 'neuere_fassung', 'ungueltig', 'zu_viele', 'fehler'] as const;
export type AnnahmeStandVorschau = (typeof ANNAHME_STAENDE)[number];

/* Auch ohne Browser lesbar: `tests/links/*.spec.ts` und die Einheitsprüfungen laden `daten.ts` in Node. */
const parameter = typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search);
const liste = (name: string) => (parameter.get(name) ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export const FALL: ReadonlySet<string> = new Set(liste('fall'));
export const fall = (f: Fall): boolean => FALL.has(f);

/** Ein/Aus-Felder des Betriebs, die die Adresse einschaltet (`?firma=rechnungsarten,zeitMonatsabschluss`). */
export const FIRMA_AN: readonly string[] = liste('firma');

export const ANNAHME: AnnahmeStandVorschau = (ANNAHME_STAENDE as readonly string[]).includes(parameter.get('annahme') ?? '')
  ? (parameter.get('annahme') as AnnahmeStandVorschau)
  : 'offen';

/** `?bestand=leer`: ein Betrieb am ersten Tag — nur das eigene Konto, keine Kunden, Baustellen, Belege. */
export const LEER = parameter.get('bestand') === 'leer';
