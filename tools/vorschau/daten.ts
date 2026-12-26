import { gewachsenerBetrieb } from '../testbestand/gewachsenerBetrieb';
import { todayStr } from '@/lib/time';
import { ANNAHME, FALL, FIRMA_AN, LEER } from './faelle';
// Die erzeugten Attrappen lesen die Fälle über `D` (z. B. `?fall=fehlertafel` in `zeitkonto`).
export { FALL };
/*
 * Beispieldaten fuer die Vorschau.
 *
 * DIE NAMEN SIND ABSICHTLICH LANG. „Wohnungseigentümergemeinschaft
 * Hauptstraße 112–118" ist kein ausgedachter Extremfall, sondern die Sorte
 * Kundenname, die dieser Betrieb wirklich hat — und genau daran zeigen sich
 * Umbrueche. Wer hier „Meier GmbH" einsetzt, misst nichts mehr.
 */
/*
 * HEUTE NACH DERSELBEN UHR WIE DIE APP (25.12.2026). Vorher war es der Tag nach
 * Weltzeit: von Mitternacht bis ein Uhr (im Sommer bis zwei) lagen Einsätze und
 * Buchungen noch auf gestern, die App zeigte heute — und die Linkprüfung der CI
 * war rot, sobald sie in dieser Stunde lief.
 */
export const HEUTE = todayStr();

/*
  GEWACHSENER BETRIEB (L11): mit \`?bestand=gewachsen\` kommen zu den
  Beispieldaten 50 Personen, 2.000 Kunden, 4.000 Baustellen usw. aus
  \`tools/testbestand/gewachsenerBetrieb.ts\` dazu — für Messungen, ob eine
  Seite mit dem Bestand mehr fragt oder mehr zeichnet. Buchungen nur ab dem
  Vormonat: die Attrappen filtern nicht nach Person oder Zeitraum, jede
  Buchungsliste bekäme sonst alle zehn Jahre aller Personen.
*/
const GEWACHSEN =
  typeof location !== 'undefined' && new URLSearchParams(location.search).get('bestand') === 'gewachsen'
    ? gewachsenerBetrieb({
        zeitenAb: (() => {
          const d = new Date(`${HEUTE.slice(0, 8)}01T00:00:00Z`);
          d.setUTCMonth(d.getUTCMonth() - 1);
          return d.toISOString().slice(0, 10);
        })(),
      })
    : null;
/** Die Beispiele, im gewachsenen Bestand um dessen Zeilen ergänzt (die Beispiele zuerst: Links wie `/customers/k1` bleiben gültig). */
const mit = <T,>(klein: T[], gross: unknown[] | undefined): T[] => (gross ? [...klein, ...(gross as T[])] : klein);
/*
  LEERER BESTAND (`?bestand=leer`, Paket 8): ein Betrieb am ersten Tag. Die
  Listen bleiben leer, bis auf das eigene Konto (`behalte`) — ohne das gäbe
  es niemanden, der angemeldet ist. Der „erste Eindruck“ (Einrichtungsstand,
  Leersätze) war in der Vorschau sonst nie zu sehen.
*/
const alsLeer = <T,>(liste: T[], behalte = 0): T[] => (LEER ? liste.slice(0, behalte) : liste);

/*
  TAGE RELATIV ZUR LAUFENDEN WOCHE (Runde 4). Wochenplan, Monat und
  Mitarbeiterübersicht zeigen den laufenden Zeitraum; feste Daten stünden
  nach ein paar Wochen ausserhalb und die Vorschau wäre leer. `tag(0)` ist
  der Montag dieser Woche, `tag(-7)` der Montag davor.
*/
const MONTAG = (() => {
  const d = new Date(`${HEUTE}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d;
})();
export const tag = (n: number) => {
  const d = new Date(MONTAG);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Die Werktage des laufenden Monats vor heute — für Buchungen mit Lücken. */
const WERKTAGE_BIS_GESTERN = (() => {
  const erster = new Date(`${HEUTE.slice(0, 8)}01T00:00:00Z`);
  const tage: string[] = [];
  for (const d = new Date(erster); d.toISOString().slice(0, 10) < HEUTE; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) tage.push(d.toISOString().slice(0, 10));
  }
  return tage;
})();

const firmaBeispiel = {
  id: 'perl', name: 'Perl Installationen GmbH',
  addressLine: 'Musterstrasse 1 · 2700 Wiener Neustadt',
  contactLine: 'Tel 02622 12345 · office@perl.at · www.perl.at',
  iban: 'AT12 3456 7890 1234 5678', bic: 'GIBAATWWXXX', bankName: 'Erste Bank',
  vatId: 'ATU12345678', companyRegister: 'FN 123456a',
  rates: { fach: 78, helper: 52, vatRate: 0.2, anfahrt: 45, nacht: 0.5, notdienst: 1 },
  modules: {}, urlaubUebertrag: 'verjaehrung', kalenderAboErlaubt: true,
  // Runde 4: die Team-Woche der Monteure ist in der Vorschau zu sehen.
  wochenplanFuerAlle: true,
};
/*
  Der Betrieb am ersten Tag (`?bestand=leer`) hat nur seinen Namen und die
  Sätze, die die Datenbank beim Anlegen setzt; Anschrift, Bank und UID trägt
  er erst ein. Mit `?firma=rechnungsarten,zeitMonatsabschluss` stehen
  Ein/Aus-Felder des Betriebs auf „an“ — Rechnungsarten und Monatsabschluss
  sind ab Werk aus und waren deshalb in der Vorschau nie zu sehen.
*/
export const firma = {
  ...(LEER ? { id: firmaBeispiel.id, name: firmaBeispiel.name, rates: firmaBeispiel.rates, modules: {} } : firmaBeispiel),
  ...Object.fromEntries(FIRMA_AN.map((f) => [f, true])),
};

export const benutzer = alsLeer(mit([
  { id: 'u1', companyId: 'perl', uid: 'u1', name: 'Max Mustermann', email: 'max.mustermann@perl.at', role: 'Mitarbeiter', active: true, weeklyTargetHours: 40, yearlyVacationDays: 25, initialVacationDays: 25, appStartDate: '2026-01-08', workDays: [1, 2, 3, 4, 5] },
  { id: 'u2', companyId: 'perl', uid: 'u2', name: 'Anton Berger-Steinmetz', email: 'anton.berger@perl.at', role: 'Mitarbeiter', active: true, weeklyTargetHours: 38.5, yearlyVacationDays: 25, appStartDate: '2025-03-01', workDays: [1, 2, 3, 4, 5] },
  { id: 'u3', companyId: 'perl', uid: 'u3', name: 'Michaela Wagner', email: 'm.wagner@perl.at', role: 'Buchhaltung', active: true, weeklyTargetHours: 30, yearlyVacationDays: 25, appStartDate: '2024-09-01', workDays: [1, 2, 3, 4] },
  { id: 'u4', companyId: 'perl', uid: 'u4', name: 'Franz Hinterleitner', email: 'f.hinterleitner@perl.at', role: 'Projektleiter', active: true, weeklyTargetHours: 38.5, yearlyVacationDays: 25, appStartDate: '2023-05-17', workDays: [1, 2, 3, 4, 5] },
  // Runde 4: genug Leute für Raster, Gruppen und Lücken.
  { id: 'u5', companyId: 'perl', uid: 'u5', name: 'Lena Pichler', email: 'l.pichler@perl.at', role: 'Mitarbeiter', einstufung: 'lehrling', lehrbeginn: '2025-09-01', lehrzeitMonate: 36, active: true, weeklyTargetHours: 40, yearlyVacationDays: 25, appStartDate: '2025-09-01', workDays: [1, 2, 3, 4, 5] },
  { id: 'u6', companyId: 'perl', uid: 'u6', name: 'Stefan Gruber', email: 's.gruber@perl.at', role: 'Mitarbeiter', einstufung: 'obermonteur', active: true, weeklyTargetHours: 38.5, yearlyVacationDays: 25, appStartDate: '2022-02-01', workDays: [1, 2, 3, 4, 5] },
  { id: 'u7', companyId: 'perl', uid: 'u7', name: 'Jürgen Fasching', email: 'j.fasching@perl.at', role: 'Mitarbeiter', einstufung: 'helfer', active: true, weeklyTargetHours: 38.5, yearlyVacationDays: 25, appStartDate: '2024-04-02', workDays: [1, 2, 3, 4, 5], createdAt: Date.now() - 3 * 86_400_000 },
], GEWACHSEN?.benutzer), 1);

export const kunden = alsLeer(mit([
  { id: 'k1', companyId: 'perl', name: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118', address: 'Hauptstraße 112–118, 2700 Wiener Neustadt', contactName: 'Hausverwaltung Mayrhofer', contactPhone: '0664 1234567', email: 'office@hv-mayrhofer.at', vatId: 'ATU87654321', active: true },
  { id: 'k2', companyId: 'perl', name: 'Gemeinde Neudorf bei Wiener Neustadt', address: 'Rathausplatz 1, 2620 Neunkirchen', contactPhone: '+43 2635 12345', active: true },
  { id: 'k3', companyId: 'perl', name: 'Familie Huber', address: 'Ringstraße 3', contactPhone: '0699 9876543', active: true },
], GEWACHSEN?.kunden));

export const baustellen = alsLeer(mit([
  { id: 'p1', companyId: 'perl', projectNumber: 'B-2026-0147', customerId: 'k1', customerName: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118', address: 'Hauptstraße 112–118, 2700 Wiener Neustadt', status: 'Aktiv', billingMode: 'Regie', estimatedHours: 240, contactName: 'Hausverwaltung Mayrhofer', contactPhone: '0664 1234567', description: 'Heizungstausch inkl. Verteiler und hydraulischem Abgleich', startDate: '2026-08-03', assignedEmployees: ['u1', 'u2'], projectManagers: ['u4'] },
  { id: 'p2', companyId: 'perl', projectNumber: 'B-2026-0148', customerId: 'k2', customerName: 'Gemeinde Neudorf bei Wiener Neustadt', address: 'Rathausplatz 1, 2620 Neunkirchen', status: 'Aktiv', billingMode: 'Pauschal', estimatedHours: 80, contactPhone: '+43 2635 12345',
    /* Zwei Baustellen eines Kunden im selben Ort (`?fall=gleicher-kunde`, Paket 17): daran zeigt sich, ob die Kacheln der Woche zu unterscheiden sind. */
    ...(FALL.has('gleicher-kunde') ? { customerId: 'k1', customerName: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118', address: 'Gartengasse 4, 2700 Wiener Neustadt' } : {}) },
  { id: 'p3', companyId: 'perl', projectNumber: 'B-2026-0149', customerId: 'k3', customerName: 'Familie Huber', address: 'Ringstraße 3', status: 'Pausiert', estimatedHours: 40 },
], GEWACHSEN?.baustellen));

export const zeiten = alsLeer(mit([
  { id: 't1', companyId: 'perl', date: HEUTE, status: 'Anwesend', startTime: '07:00', endTime: '16:30', breakDuration: 30, travelTime: 45, projectNumber: 'B-2026-0147', customerName: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118', userId: 'u1', userName: 'Max Mustermann', comment: 'Verteiler gesetzt, Steigleitungen gespült', isNightWork: true, isEmergency: true, vehiclePlate: 'WN-123XY' },
  { id: 't2', companyId: 'perl', date: '2026-09-17', status: 'Anwesend', startTime: '07:30', endTime: '17:00', breakDuration: 45, projectNumber: 'B-2026-0148', customerName: 'Gemeinde Neudorf bei Wiener Neustadt', userId: 'u1', userName: 'Max Mustermann', helperName: 'Anton Berger-Steinmetz' },
  { id: 't3', companyId: 'perl', date: '2026-09-16', status: 'Krank', userId: 'u1', userName: 'Max Mustermann' },
  { id: 't4', companyId: 'perl', date: '2026-09-15', status: 'Urlaub', userId: 'u1', userName: 'Max Mustermann' },
  /*
    RUNDE 4: der laufende Monat bis gestern — vollständig bei Stefan, mit
    Lücken bei Anton und Jürgen, mit Berufsschule und zwei Buchungen an einem
    Tag bei Lena, mit Krank und Zeitausgleich bei Stefan.
  */
  ...WERKTAGE_BIS_GESTERN.flatMap((d, i) => {
    const b = (id: string, uid: string, name: string, x: Record<string, unknown>) => ({ id: `${id}-${d}`, companyId: 'perl', date: d, userId: uid, userName: name, ...x });
    const arbeit = { status: 'Anwesend', startTime: '07:00', endTime: '15:30', breakDuration: 30, projectNumber: 'B-2026-0147', customerName: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118' };
    const liste = [
      i === 2 ? b('s', 'u6', 'Stefan Gruber', { status: 'Krank' }) : i === 4 ? b('s', 'u6', 'Stefan Gruber', { status: 'Zeitausgleich' }) : b('s', 'u6', 'Stefan Gruber', arbeit),
      i % 5 === 0 ? b('l', 'u5', 'Lena Pichler', { status: 'Berufsschule' }) : b('l', 'u5', 'Lena Pichler', { ...arbeit, startTime: '07:00', endTime: '11:30', breakDuration: 0 }),
    ];
    if (i % 5 !== 0) liste.push(b('l2', 'u5', 'Lena Pichler', { ...arbeit, startTime: '12:00', endTime: i === 1 ? '17:30' : '15:30', breakDuration: 0, projectNumber: 'B-2026-0148', customerName: 'Gemeinde Neudorf bei Wiener Neustadt' }));
    if (i !== 1 && i !== 3) liste.push(b('a', 'u2', 'Anton Berger-Steinmetz', { ...arbeit, endTime: '16:00' }));
    if (i < 2) liste.push(b('j', 'u7', 'Jürgen Fasching', arbeit));
    return liste;
  }),
], GEWACHSEN?.zeiten));
/** Die Buchungen der angemeldeten Person: im gewachsenen Bestand ohne dessen Zeilen — die gehören anderen. */
export const zeitenEigene = GEWACHSEN ? zeiten.filter((z) => z.companyId !== GEWACHSEN.companyId) : zeiten;

/*
  MATERIAL IM BÜRO IN JEDEM STAND (`?fall=material`, Paket 16): eine
  Anforderung je Herkunft und Zustand — beim Großhändler mit 46 Zeichen
  Namen bestellt und überfällig, heute erwartet, noch zu bestellen, storniert,
  aus dem Lager bereitgestellt, seit Tagen abholbereit, erledigt. Erst daran
  zeigt sich, ob ein langer Stempel in der Zeile bleibt.
*/
const VOR_TAGEN = (n: number) => Date.now() - n * 86_400_000;
/** Der Tag `n` Tage nach heute — `tag()` rechnet ab Montag, ein Liefertermin aber ab heute. */
const abHeute = (n: number) => new Date(Date.parse(`${HEUTE}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const ANFORDERUNGEN_JE_STAND = [
  { id: 'o11', companyId: 'perl', materialId: 'm2', materialName: 'Thermostatventil Heimeier Eclipse DN15', quantity: 10, einheit: 'Stk', status: 'In Bearbeitung', transactionType: 'order', beschaffung: 'einkauf', supplierId: 'g2', bestelltAm: VOR_TAGEN(6), liefertermin: abHeute(-2), userId: 'u2', userName: 'Anton Berger-Steinmetz', erfasstVon: 'u2', erfasstVonName: 'Anton Berger-Steinmetz', projectNumber: 'B-2026-0147', gebrauchtBis: abHeute(1), createdAt: VOR_TAGEN(7) },
  { id: 'o12', companyId: 'perl', materialId: 'm1', materialName: 'Kupferrohr 22 mm, Stange 5 m, hart', quantity: 6, einheit: 'Stk', status: 'In Bearbeitung', transactionType: 'order', beschaffung: 'einkauf', supplierId: 'g2', bestelltAm: VOR_TAGEN(2), liefertermin: HEUTE, userId: 'u7', userName: 'Jürgen Fasching', erfasstVon: 'u3', erfasstVonName: 'Michaela Wagner', projectNumber: 'B-2026-0148', createdAt: VOR_TAGEN(3) },
  { id: 'o13', companyId: 'perl', materialId: null, materialName: 'Pressfitting Kupfer 22 mm, Bogen 90°', quantity: 20, einheit: 'Stk', status: 'In Bearbeitung', transactionType: 'order', beschaffung: 'einkauf', supplierId: null, bestellungStorniertAm: VOR_TAGEN(1), bestellungStornoGrund: 'nicht lieferbar', userId: 'u2', userName: 'Anton Berger-Steinmetz', projectNumber: 'B-2026-0147', createdAt: VOR_TAGEN(5) },
  { id: 'o14', companyId: 'perl', materialId: 'm2', materialName: 'Thermostatventil Heimeier Eclipse DN15', quantity: 4, einheit: 'Stk', status: 'Abholbereit', transactionType: 'order', beschaffung: 'lager', processed: true, abholbereitSeit: VOR_TAGEN(5), userId: 'u1', userName: 'Max Mustermann', projectNumber: 'B-2026-0148', createdAt: VOR_TAGEN(8) },
  { id: 'o15', companyId: 'perl', materialId: 'm3', materialName: 'Dichtungsmaterial Sortiment', quantity: 1, einheit: 'Pkg', status: 'Erledigt', transactionType: 'order', beschaffung: 'lager', processed: true, abholbereitSeit: VOR_TAGEN(3), erledigtAm: VOR_TAGEN(2), userId: 'u1', userName: 'Max Mustermann', projectNumber: 'B-2026-0147', createdAt: VOR_TAGEN(4) },
  { id: 'o16', companyId: 'perl', materialId: 'm2', materialName: 'Thermostatventil Heimeier Eclipse DN15', quantity: 2, einheit: 'Stk', status: 'Erledigt', transactionType: 'order', beschaffung: 'einkauf', supplierId: 'g2', bestelltAm: VOR_TAGEN(12), geliefertAm: VOR_TAGEN(9), lieferschein: 'LS-48213', erledigtAm: VOR_TAGEN(8), userId: 'u2', userName: 'Anton Berger-Steinmetz', projectNumber: 'B-2026-0148', createdAt: VOR_TAGEN(14) },
];

export const bestellungen = alsLeer([
  { id: 'o1', companyId: 'perl', materialId: 'm1', materialName: 'Kupferrohr 22 mm, Stange 5 m, hart', quantity: 12, einheit: 'Stk', status: 'Offen', transactionType: 'order', userId: 'u2', userName: 'Anton Berger-Steinmetz', projectNumber: 'B-2026-0147', isUrgent: true, note: 'Zufahrt nur bis 10 Uhr', gebrauchtBis: tag(4), createdAt: Date.now() - 3600000 },
  { id: 'o2', companyId: 'perl', materialId: 'm2', materialName: 'Thermostatventil Heimeier Eclipse DN15', quantity: 24, einheit: 'Stk', status: 'In Bearbeitung', transactionType: 'order', userId: 'u1', userName: 'Max Mustermann', projectNumber: 'B-2026-0148', createdAt: Date.now() - 86400000 },
  { id: 'o3', companyId: 'perl', materialId: 'm3', materialName: 'Dichtungsmaterial Sortiment', quantity: 3, einheit: 'Pkg', status: 'Abholbereit', transactionType: 'return', condition: 'unbenutzt', userId: 'u2', userName: 'Anton Berger-Steinmetz', createdAt: Date.now() - 172800000 },
  ...(FALL.has('material') ? ANFORDERUNGEN_JE_STAND : []),
]);

export const materialien = alsLeer([
  { id: 'm1', companyId: 'perl', name: 'Kupferrohr 22 mm, Stange 5 m, hart', category: 'Rohrleitungen', stock: 4, mindestmenge: 10, articleNumber: 'CU-22-5H', unit: 'Stk', verkaufspreis: 38.9, einkaufspreis: 24.1 },
  { id: 'm2', companyId: 'perl', name: 'Thermostatventil Heimeier Eclipse DN15', category: 'Armaturen', stock: 120, articleNumber: 'HEI-ECL-15', unit: 'Stk', verkaufspreis: 42.5, einkaufspreis: 27.8 },
  { id: 'm3', companyId: 'perl', name: 'Dichtungsmaterial Sortiment', category: 'Kleinmaterial', stock: 0, articleNumber: 'DICHT-SORT', unit: 'Pkg', verkaufspreis: 12.4, einkaufspreis: 6.2 },
  ...(FALL.has('material') ? [
    { id: 'm4', companyId: 'perl', name: 'Umwälzpumpe Hocheffizienz 25-60, Baulänge 180 mm, mit Isolierschale', category: 'Pumpen und Regelung', stock: 1240.5, mindestmenge: 1000, articleNumber: '4048482753621-DN25-60-180', unit: 'Stk', verkaufspreis: 312.5, einkaufspreis: 198.4 },
    { id: 'm5', companyId: 'perl', name: 'Pressfitting Kupfer 22 mm, Bogen 90°', category: 'Fittings', stock: 0, articleNumber: '0093-22', unit: 'Stk', verkaufspreis: null, einkaufspreis: null, lagerartikel: false },
    { id: 'm6', companyId: 'perl', name: 'Eckventil 1/2 Zoll verchromt', category: 'Armaturen', stock: 3, articleNumber: 'EV-12-CR', unit: 'Stk', verkaufspreis: 9.8, einkaufspreis: 5.1, ausgelaufen: true },
  ] : []),
]);

/** Was von einem Artikel noch kommt und zuletzt kam (Dialog „Wareneingang“, M12): die bestellten Zeilen aus `?fall=material`. */
export const lieferungenFuer = (materialId: string) => {
  const zeilen = bestellungen.filter((o) => o.materialId === materialId && 'bestelltAm' in o) as (typeof ANFORDERUNGEN_JE_STAND)[number][];
  return { anforderungen: zeilen.filter((o) => !o.geliefertAm), posten: [], geliefert: zeilen.filter((o) => o.geliefertAm) };
};

/** Was je Artikel frei ist (`lager_frei`, `lager_liste`): im Fall „material“ ist ein Teil zugesagt. */
export const lagerStaende = new Map(materialien.map((m) => {
  const zugesagt = FALL.has('material') ? Math.min(m.stock, m.id === 'm2' ? 14 : m.id === 'm1' ? 4 : 0) : 0;
  return [m.id, { bestand: m.stock, zugesagt, geplant: 0, frei: m.stock - zugesagt }];
}));
/** Die Zahlen über dem Lager: im Fall „material“ mit Knappem und Reserviertem, sonst null. */
export const lagerZahlen = FALL.has('material') ? { knapp: 2, knappBestand: 2, fehlt: 0, reserviert: 18, reserviertArtikel: 2 } : {};

/** Das Bewegungsprotokoll eines Artikels im Lagerfenster — mit Eingang, Entnahme und Rückgabe (25.12.2026). */
export const lagerbewegungen = alsLeer([
  { id: 'lb5', companyId: 'perl', materialId: 'm1', art: 'entnahme', menge: -6, bestandNachher: 4, bezug: 'Baustelle B-2026-0147', grund: 'Rüstliste, eingeladen', erfasstVonName: 'Max Mustermann', createdAt: Date.now() - 86400000 },
  { id: 'lb4', companyId: 'perl', materialId: 'm1', art: 'eingang', menge: 8, bestandNachher: 10, lieferant: 'Holter', lieferschein: 'LS-48213', erfasstVonName: 'Michaela Wagner', createdAt: Date.now() - 3 * 86400000 },
  { id: 'lb3', companyId: 'perl', materialId: 'm1', art: 'inventur', menge: -1, bestandNachher: 2, grund: 'Monatszählung', erfasstVonName: 'Franz Hinterleitner', createdAt: Date.now() - 9 * 86400000 },
  { id: 'lb2', companyId: 'perl', materialId: 'm1', art: 'retoure', menge: 1, bestandNachher: 3, bezug: 'Baustelle B-2026-0148', erfasstVonName: 'Anton Berger-Steinmetz', createdAt: Date.now() - 12 * 86400000 },
  { id: 'lb1', companyId: 'perl', materialId: 'm1', art: 'anfangsbestand', menge: 2, bestandNachher: 2, erfasstVonName: 'Michaela Wagner', createdAt: Date.now() - 40 * 86400000 },
]);

export const rechnungen = alsLeer(mit([
  { id: 'r1', companyId: 'perl', invoiceNumber: '2026-0231', projectNumber: 'B-2026-0147', customerName: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118', invoiceDate: '2026-08-14', dueDate: '2026-09-13', totalNetto: 18420.5, totalVat: 3684.1, totalBrutto: 22104.6, paymentStatus: 'Überfällig', mahnstufe: 1, gemahntAm: '2026-09-15', mahnfrist: '2026-09-29', vatRate: 0.2, address: 'Hauptstraße 112–118, 2700 Wiener Neustadt', positions: [{ label: 'Heizungstausch inkl. Verteiler', qty: 1, unit: 'pausch', unitPrice: 18420.5, netto: 18420.5 }] },
  { id: 'r2', companyId: 'perl', invoiceNumber: '2026-0232', projectNumber: 'B-2026-0148', customerName: 'Gemeinde Neudorf bei Wiener Neustadt', invoiceDate: '2026-09-01', dueDate: '2026-10-01', totalNetto: 6240, totalVat: 1248, totalBrutto: 7488, paymentStatus: 'Offen', vatRate: 0.2 },
  { id: 'r3', companyId: 'perl', invoiceNumber: '2026-0230', projectNumber: 'B-2026-0149', customerName: 'Familie Huber', invoiceDate: '2026-07-20', dueDate: '2026-08-19', totalNetto: 1180, totalVat: 236, totalBrutto: 1416, paymentStatus: 'Bezahlt', vatRate: 0.2 },
], GEWACHSEN?.rechnungen));

/* Änderungsprotokoll der Zeitbuchungen (E50): angelegt von der Person selbst, geändert vom Büro. */
export const zeitVerlauf = alsLeer([
  { id: 'zv2', eintragId: 't1', userId: 'u1', datum: HEUTE, art: 'geaendert', vonUid: 'u4', vonName: 'Michaela Wagner', am: Date.now() - 3_600_000,
    aenderungen: { end_time: { alt: '15:30:00', neu: '16:30:00' } } },
  { id: 'zv1', eintragId: 't1', userId: 'u1', datum: HEUTE, art: 'angelegt', vonUid: 'u1', vonName: 'Max Mustermann', am: Date.now() - 7_200_000,
    aenderungen: { date: HEUTE, status: 'Anwesend', start_time: '07:00:00', end_time: '15:30:00', break_duration: 30, notes: 'Verteiler gesetzt' } },
]);

export const scheine = alsLeer([
  { id: 's1', companyId: 'perl', projectNumber: 'B-2026-0147', customerName: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118', address: 'Hauptstraße 112–118, 2700 Wiener Neustadt', datum: HEUTE, status: 'Entwurf', abrechnung: 'Regie', zeiten: [{ datum: HEUTE, mitarbeiter: 'Max Mustermann', von: '07:00', bis: '16:00', pauseMin: 30, minuten: 510, taetigkeit: 'Verteiler gesetzt' }], material: [{ name: 'Kupferrohr 22 mm, Stange 5 m, hart', menge: 6, einheit: 'Stk' }], erstelltVonUid: 'u1', erstelltVonName: 'Max Mustermann', createdAt: Date.now() - 7200000 },
  { id: 's2', companyId: 'perl', projectNumber: 'B-2026-0148', customerName: 'Gemeinde Neudorf bei Wiener Neustadt', datum: '2026-09-16', status: 'Unterschrieben', abrechnung: 'Pauschal', zeiten: [], material: [], erstelltVonUid: 'u1', erstelltVonName: 'Max Mustermann', unterschriebenAm: Date.now() - 172800000, createdAt: Date.now() - 180000000 },
]);

export const urlaube = alsLeer([
  { id: 'v1', companyId: 'perl', userId: 'u2', userName: 'Anton Berger-Steinmetz', von: '2026-10-05', bis: '2026-10-16', tage: 10, status: 'Beantragt', notiz: 'Herbsturlaub mit der Familie', createdAt: Date.now() - 86400000 },
  { id: 'v2', companyId: 'perl', userId: 'u1', userName: 'Max Mustermann', von: '2026-09-15', bis: '2026-09-15', tage: 1, status: 'Genehmigt', entschiedenVonName: 'Franz Hinterleitner', createdAt: Date.now() - 900000000 },
  /* Alles, was in den Anträgen vorkommen kann (`?fall=abwesenheiten`, Paket 19): Zeitausgleich in Tagen und Stunden, lange Namen und Anmerkungen. */
  ...(FALL.has('abwesenheiten') ? [
    { id: 'v3', companyId: 'perl', userId: 'u5', userName: 'Maximilian Hinterholzer-Schwarzenegger', von: tag(14), bis: tag(15), tage: 2, art: 'Zeitausgleich', zaStunden: 16, zaSaldo: 22.5, status: 'Beantragt', notiz: 'Überstunden von der Baustelle Hauptstraße abbauen', createdAt: Date.now() - 2 * 86400000 },
    { id: 'v4', companyId: 'perl', userId: 'u6', userName: 'Stefan Gruber', von: tag(9), bis: tag(9), tage: 1, art: 'Zeitausgleich', zaStunden: 4, zaVon: '13:00', zaBis: '17:00', zaSaldo: 1, status: 'Beantragt', createdAt: Date.now() - 86400000 },
    { id: 'v5', companyId: 'perl', userId: 'u5', userName: 'Maximilian Hinterholzer-Schwarzenegger', von: tag(0), bis: tag(11), tage: 9, status: 'Genehmigt', entschiedenVonName: 'Michaela Wagner', genehmigtVonName: 'Michaela Wagner', genehmigtAm: Date.now() - 9 * 86400000, createdAt: Date.now() - 12 * 86400000 },
  ] : []),
]);

/** Sonderurlaub, Arztbesuch und unbezahlter Urlaub, die auf eine Entscheidung warten (`?fall=abwesenheiten`); sonst leer. */
export const freistellungen = FALL.has('abwesenheiten') ? alsLeer([
  { id: 'fr1', companyId: 'perl', userId: 'u5', userName: 'Maximilian Hinterholzer-Schwarzenegger', art: 'dienstverhinderung', anlass: 'hochzeit', von: tag(16), bis: tag(18), notiz: 'Standesamt in Wiener Neustadt', status: 'Beantragt', createdAt: Date.now() - 86400000 },
  { id: 'fr2', companyId: 'perl', userId: 'u2', userName: 'Anton Berger-Steinmetz', art: 'dienstverhinderung', anlass: 'arztbesuch', von: tag(8), bis: tag(8), zeitVon: '08:00', zeitBis: '10:00', status: 'Beantragt', createdAt: Date.now() - 86400000 },
  { id: 'fr3', companyId: 'perl', userId: 'u6', userName: 'Stefan Gruber', art: 'unbezahlt', von: tag(21), bis: tag(34), status: 'Beantragt', createdAt: Date.now() - 86400000 },
]) : [];

export const krankmeldungen = FALL.has('abwesenheiten') ? alsLeer([
  { id: 'k1', companyId: 'perl', userId: 'u5', userName: 'Maximilian Hinterholzer-Schwarzenegger', von: tag(0), bis: tag(11), notiz: 'Bestätigung liegt im Büro', gemeldetVonName: 'Michaela Wagner', createdAt: Date.now() - 86400000 },
  { id: 'k2', companyId: 'perl', userId: 'u7', userName: 'Jürgen Fasching', von: tag(-14), bis: tag(-13), gemeldetVonName: 'Jürgen Fasching', createdAt: Date.now() - 15 * 86400000 },
]) : [];

export const betriebsurlaube = FALL.has('abwesenheiten') ? alsLeer([
  { id: 'b1', companyId: 'perl', von: tag(28), bis: tag(39), bezeichnung: 'Betriebsurlaub zum Jahreswechsel', urlaubAbbuchen: true, ausgenommen: ['u6', 'u7'], angelegtVonName: 'Michaela Wagner', createdAt: Date.now() - 86400000 },
]) : [];

export const einsaetze = alsLeer([
  { id: 'a1', companyId: 'perl', date: HEUTE, projectNumber: 'B-2026-0147', userId: 'u1', userName: 'Max Mustermann', comment: 'Verteiler, Vormittag' },
  { id: 'a2', companyId: 'perl', date: HEUTE, projectNumber: 'B-2026-0148', userId: 'u2', userName: 'Anton Berger-Steinmetz', asHelper: true },
  /*
    RUNDE 4: eine Woche mit Mehrtageseinsätzen (Balken im Monat), zwei
    Einsätzen an einem Tag (Stefan am Mittwoch), einem Notdienst am Samstag
    und einem Eingeteilten, der krank ist (Jürgen am Donnerstag).
  */
  ...[0, 1, 2].map((n) => ({ id: `r4-s${n}`, companyId: 'perl', date: tag(n), projectNumber: 'B-2026-0147', userId: 'u6', userName: 'Stefan Gruber', zeitVon: '07:00', zeitBis: '15:30', comment: 'Steigleitung Stiege 2' })),
  { id: 'r4-s2b', companyId: 'perl', date: tag(2), projectNumber: 'B-2026-0148', userId: 'u6', userName: 'Stefan Gruber', zeitVon: '16:00', zeitBis: '18:00' },
  ...[0, 1, 2, 3].map((n) => ({ id: `r4-l${n}`, companyId: 'perl', date: tag(n), projectNumber: 'B-2026-0148', userId: 'u5', userName: 'Lena Pichler', asHelper: true })),
  ...[1, 2, 3].map((n) => ({ id: `r4-j${n}`, companyId: 'perl', date: tag(n), projectNumber: 'B-2026-0147', userId: 'u7', userName: 'Jürgen Fasching', asHelper: true })),
  { id: 'r4-not', companyId: 'perl', date: tag(5), projectNumber: 'B-2026-0148', userId: 'u1', userName: 'Max Mustermann', zeitVon: '08:00', zeitBis: '12:00', comment: 'Notdienst Rohrbruch' },
  ...[7, 8, 9, 10].map((n) => ({ id: `r4-n${n}`, companyId: 'perl', date: tag(n), projectNumber: 'B-2026-0147', userId: 'u6', userName: 'Stefan Gruber', zeitVon: '07:00', zeitBis: '15:30' })),
]);

/** Wer abwesend ist (`wochenplan_abwesend`): Jürgen krank am Donnerstag, Anton im Urlaub ab nächster Woche. */
export const abwesend = alsLeer([
  { userId: 'u7', von: tag(3), bis: tag(3), grund: 'Krank', zeiten: null },
  { userId: 'u2', von: tag(7), bis: tag(11), grund: 'Urlaub', zeiten: null },
  { userId: 'u5', von: tag(4), bis: tag(4), grund: 'Berufsschule', zeiten: null },
]);

/*
  TERMINE (Runde 4): eine Lieferung an einer Baustelle mit Einsatz, eine
  Lieferung, bei der niemand dort ist, eine Besichtigung nur am Kunden und
  eine Abnahme mit der Projektleitung (nicht im Raster).
*/
export const termine = alsLeer([
  { id: 'tm1', companyId: 'perl', art: 'Lieferung', datum: tag(1), zeitVon: '08:00', zeitBis: '10:00', projectNumber: 'B-2026-0147', teilnehmer: ['u6'], ortName: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118', ortAdresse: 'Hauptstraße 112–118, 2700 Wiener Neustadt', notiz: 'Heizkörper, 2 Paletten' },
  { id: 'tm2', companyId: 'perl', art: 'Lieferung', datum: tag(4), zeitVon: '07:00', zeitBis: '09:00', projectNumber: 'B-2026-0149', teilnehmer: [], ortName: 'Familie Huber', ortAdresse: 'Ringstraße 3' },
  { id: 'tm3', companyId: 'perl', art: 'Besichtigung', datum: tag(2), zeitVon: '14:00', zeitBis: '15:00', customerId: 'k3', teilnehmer: ['u1'], ortName: 'Familie Huber', ortAdresse: 'Ringstraße 3' },
  { id: 'tm4', companyId: 'perl', art: 'Abnahme', datum: tag(3), zeitVon: null, zeitBis: null, projectNumber: 'B-2026-0148', teilnehmer: ['u4'], ortName: 'Gemeinde Neudorf bei Wiener Neustadt', ortAdresse: 'Rathausplatz 1, 2620 Neunkirchen' },
]);

/** Eine Rüstliste für den Einsatz von heute — halb eingeladen, damit beide Zustände zu sehen sind. */
export const ruestlisten = alsLeer([
  {
    id: 'r1', companyId: 'perl', date: HEUTE, projectNumber: 'B-2026-0147', uids: ['u1'],
    positionen: [
      { id: 'p1', materialId: 'm1', name: 'Kupferrohr 22 mm, Stange 5 m, hart', menge: 6, einheit: 'Stk' },
      { id: 'p2', name: 'Leihgerät Rohrkamera', menge: 1 },
    ],
    geladen: { p1: { von: 'Max Mustermann', am: Date.now() - 3600000 } },
  },
]);

/** Der vereinbarte Umfang (A-10), wie ihn die Datenbank herausgibt: ohne Preise. */
export const leistungsumfang = alsLeer([
  { projekt: 'p1', angebot: 'q0', nummer: 'A-2026-0061', nachtrag: false, positionen: [
    { art: 'titel' as const, label: 'Heizraum', menge: 0, einheit: '', arbeitszeit: false },
    { art: 'position' as const, label: 'Heizkreisverteiler 6-fach mit Pumpengruppen liefern und montieren', menge: 1, einheit: 'Stk', arbeitszeit: false },
    { art: 'position' as const, label: 'Kupferrohr 22 mm samt Dämmung', menge: 48, einheit: 'm', arbeitszeit: false },
    { art: 'position' as const, label: 'Montagearbeiten', menge: 160, einheit: 'h', arbeitszeit: true },
  ] },
  { projekt: 'p1', angebot: 'q9', nummer: 'A-2026-0079', nachtrag: true, positionen: [
    { art: 'position' as const, label: 'Hydraulischer Abgleich', menge: 1, einheit: 'pausch', arbeitszeit: false },
  ] },
]);

export const angebote = alsLeer(mit([
  { id: 'q1', companyId: 'perl', quoteNumber: 'A-2026-0088', customerId: 'k1', customerName: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118', address: 'Hauptstraße 112–118, 2700 Wiener Neustadt', quoteDate: '2026-09-01', validUntil: '2026-10-01', status: 'Versendet', positions: [{ label: 'Heizungstausch inkl. Verteiler und hydraulischem Abgleich', qty: 1, unit: 'pausch', unitPrice: 18400, netto: 18400 }], subtotalNetto: 18400, totalNetto: 18400, totalVat: 3680, totalBrutto: 22080, vatRate: 0.2, kalkulierteStunden: 240 },
  { id: 'q2', companyId: 'perl', quoteNumber: 'A-2026-0089', customerId: 'k3', customerName: 'Familie Huber', quoteDate: '2026-09-10', validUntil: '2026-10-10', status: 'Entwurf', positions: [], subtotalNetto: 0, totalNetto: 0, totalVat: 0, totalBrutto: 0, vatRate: 0.2, kalkulierteStunden: 0 },
], GEWACHSEN?.angebote));

export const wartungen = alsLeer(mit([
  { id: 'w1', companyId: 'perl', customerId: 'k1', customerName: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118', anlage: 'Gasbrennwertkessel Vaillant ecoTEC plus VC 206', address: 'Hauptstraße 112–118, 2700 Wiener Neustadt', intervallMonate: 12, zuletztAm: '2025-09-20', faelligAm: '2026-09-20', aktiv: true, hinweis: 'Schlüssel bei der Hausverwaltung abholen' },
  { id: 'w2', companyId: 'perl', customerId: 'k2', customerName: 'Gemeinde Neudorf bei Wiener Neustadt', anlage: 'Wärmepumpe', intervallMonate: 24, faelligAm: '2027-03-01', aktiv: true },
], GEWACHSEN?.wartungen));

/** Eine VIES-Abfrage zum ersten Kunden (UID ATU87654321). */
export const uidPruefungen = alsLeer([
  {
    id: '1', customerId: 'k1', uid: 'ATU87654321', gueltig: true,
    name: 'WOHNUNGSEIGENTÜMERGEMEINSCHAFT HAUPTSTRASSE 112-118', adresse: 'Hauptstraße 112\nAT-2700 Wiener Neustadt',
    abfrageId: 'WAPIAAAAZ8Cq1x2b', eigeneUid: 'ATU12345678',
    abgefragtAm: Date.parse('2026-10-02T08:15:00Z'), durch: 'u3', durchName: 'Erna Buchhalter',
    am: Date.parse('2026-10-02T08:15:01Z'),
  },
]);

/** Das eigene Kalender-Abo — eingerichtet, zuletzt vor einer Stunde abgeholt. */
export const kalenderAbo = { angelegtAm: Date.parse('2026-10-01T06:00:00Z'), zuletztAbgerufen: Date.parse('2026-10-02T20:15:00Z') };

export * from './plattform-daten';

/**
 * Rechtstexte (E45) — wie `rechtstexte_aktuell()` sie liefert, gekürzt auf
 * je zwei Abschnitte: genug, um die Seiten und ihren Rahmen anzusehen.
 */
const rechtFassung = <T,>(inhalt: T) => ({ nummer: 1, inhalt, veroeffentlichtAm: '2026-10-05T10:00:00+00:00', geprueft: false, hinweisen: false, neueVerarbeiter: [] as string[] });
export const rechtstexte = {
  betreiber: rechtFassung({ name: 'Beispiel Software GmbH', anschrift: 'Beispielgasse 1\n1010 Wien', email: 'office@beispiel.invalid', telefon: '', uid: '', firmenbuch: '', gewerbe: '' }),
  impressum: rechtFassung({ abschnitte: [
    { titel: 'Medieninhaber und Diensteanbieter', text: '{Name}\n{Anschrift}\n\nE-Mail: {E-Mail}\nTelefon: {Telefon}' },
    { titel: 'Grundlegende Richtung', text: 'Senklot ist eine Arbeitsanwendung für Installationsbetriebe. Die Inhalte, die ein Betrieb darin führt, verantwortet dieser Betrieb.' },
  ] }),
  datenschutz: rechtFassung({
    abschnitte: [
      { titel: 'Wer verantwortlich ist', text: '**Verantwortlich** für die Daten ist der Betrieb, der die App einsetzt. Der Betreiber: {Name}, {Anschrift}, {E-Mail}.' },
      { titel: 'Wer die Daten technisch verarbeitet', text: 'Der Betreiber setzt diese Unterauftragsverarbeiter ein:\n\n{Unterauftragsverarbeiter}' },
    ],
    verarbeiter: [
      { wer: 'Beispiel Datenbank Inc.', wofuer: 'Datenbank, Anmeldung und Dateispeicher', wo: 'EU' },
      { wer: 'Beispiel Auslieferung Ltd.', wofuer: 'Auslieferung der App an den Browser', wo: 'weltweit' },
    ],
  }),
};

/*
  NACHRICHTEN (E64/E65) — ein Posteingang mit den drei Arten und ein
  Gespräch mit Tageswechsel, Gruppen, eigener und fremder Nachricht, einer
  Erwähnung und einem Anhang. Ohne sie zeigte die Vorschau nur „konnte nicht
  geladen werden“, und der Messenger ließ sich nicht ansehen (09.11.2026).
*/
export const postfach = alsLeer([
  { kanal: 'k-direkt', art: 'direkt', titel: 'Max Mustermann', projectId: null, zuletzt: '2026-11-09T13:42:00+01:00', letzteText: 'Passt, ich bring die Pressbacken mit.', letzteVon: 'Max Mustermann', letzteEigene: false, ungelesen: 2, stumm: false, geschlossen: false },
  { kanal: 'k-bau', art: 'baustelle', titel: 'B-2026-0147 · Hauptstraße 112–118', projectId: 'p1', zuletzt: '2026-11-09T11:05:00+01:00', letzteText: 'Steigleitung Stiege 2 ist gedruckt.', letzteVon: 'Lena Pichler', letzteEigene: false, ungelesen: 0, stumm: false, geschlossen: false },
  { kanal: 'k-runde', art: 'runde', titel: 'Notdienst Wochenende', projectId: null, zuletzt: '2026-11-08T18:20:00+01:00', letzteText: 'Ich übernehme Samstag.', letzteVon: null, letzteEigene: true, ungelesen: 0, stumm: true, geschlossen: false },
]);
export const chatKopf = {
  kanal: 'k-direkt', art: 'direkt', titel: 'Max Mustermann', name: null, projectId: null,
  teilnehmer: [{ uid: 'u1', name: 'Max Mustermann', aktiv: true, ich: false }, { uid: 'ich', name: 'Ich', aktiv: true, ich: true }],
  folgt: true, stumm: false, ungelesen: 0, sperre: null,
};
const chat = (id: string, eigene: boolean, gesendetAm: string, text: string, anhaenge: unknown[] = [], reaktionen: unknown[] = []) => ({
  id, vonUid: eigene ? 'ich' : 'u1', vonName: eigene ? 'Ich' : 'Max Mustermann', eigene, text, gesendetAm,
  bearbeitetAm: null, geloeschtAm: null, erwaehnt: [], anhaenge, uebernommen: false, gemeldet: false, reaktionen,
});
/* Reaktionen zum Ansehen (E77): eine eigene, eine fremde. */
// Die Vorschau meldet sich als u1 an — die eigene Reaktion trägt diese Kennung, damit dort „Du“ steht.
const ICH = { uid: 'u1', name: 'Ich' };
const MAX = { uid: 'max', name: 'Max Mustermann' };
/* Jüngste zuerst, wie `nachrichten_verlauf` sie liefert. */
export const chatVerlauf = alsLeer([
  chat('n6', false, '2026-11-09T13:42:00+01:00', 'Passt, ich bring die Pressbacken mit.'),
  chat('n5', false, '2026-11-09T13:41:00+01:00', 'Bin um halb zwei dort.', [], [{ zeichen: '👍', anzahl: 1, meine: true, personen: [ICH] }]),
  chat('n4', true, '2026-11-09T13:30:00+01:00', 'Kannst du heute Nachmittag noch bei Familie Huber vorbeischauen? Der Heizkörper im Bad wird nicht warm.'),
  chat('n3', true, '2026-11-08T17:05:00+01:00', 'Danke dir, schönes Wochenende!'),
  chat('n2', false, '2026-11-08T16:58:00+01:00', 'Fotos vom Verteiler hängen dran.', [{ id: 'a1', eimer: 'nachrichten-privat', pfad: 'x/verteiler.pdf', name: 'Verteiler_Stiege2.pdf', bytes: 482133, inhaltsart: 'application/pdf' }]),
  chat('n1', false, '2026-11-08T16:57:00+01:00', 'Verteiler ist fertig montiert und gespült.', [], [{ zeichen: '👍', anzahl: 1, meine: true, personen: [ICH] }, { zeichen: '🙏', anzahl: 1, meine: false, personen: [MAX] }]),
]);

/* ======================================================================
   BILDSCHIRME, DIE DIE VORSCHAU BIS ZUR DURCHSICHT VOM 23.11.2026 NICHT
   ZEIGTE (Paket 8, D3-C0, N-D-2). Ohne diese Daten stand dort ein Ladefehler
   oder die Fehlertafel — und niemand sah die Seite vor dem Betrieb.
   ====================================================================== */

/* Auftragseingang (M02b): zwei offene, ein übernommener, ein abgelehnter. */
export const eingaenge = alsLeer([
  { id: 'e1', companyId: 'perl', nummer: 'E-2026-0031', stand: 'offen', quelle: 'hausverwaltung', auftraggeberNummer: 'HV-4471/26', customerId: 'k1', kundeName: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118', ort: 'Hauptstraße 112–118, Stiege 2, Top 7, 2700 Wiener Neustadt', ansprechpartnerName: 'Andrea Leitner', ansprechpartnerTelefon: '0664 7654321', anliegen: 'Heizkörper im Bad wird nicht warm. Thermostatkopf wurde schon getauscht, keine Besserung.', dringlichkeit: 'dringend', dringlichkeitRang: 1, wunschtermin: tag(10), eingegangenAm: Date.now() - 3 * 3_600_000, erfasstVonUid: 'u3', erfasstVonName: 'Michaela Wagner', liegenschaftId: 'l1', topId: 'top7', liegenschaftBezeichnung: 'Wohnhausanlage Hauptstraße 112–118', topBezeichnung: 'Top 7' },
  { id: 'e2', companyId: 'perl', nummer: 'E-2026-0032', stand: 'offen', quelle: 'telefon', neukundeName: 'Ing. Peter Hofstätter', neukundeStrasse: 'Lindengasse 14', neukundePlz: '2700', neukundeOrt: 'Wiener Neustadt', neukundeTelefon: '0676 1122334', neukundeEmail: 'p.hofstaetter@beispiel.invalid', anliegen: 'Angebot für den Tausch der Gastherme gegen eine Wärmepumpe im Einfamilienhaus.', dringlichkeit: 'normal', dringlichkeitRang: 2, eingegangenAm: Date.now() - 26 * 3_600_000, erfasstVonUid: 'u4', erfasstVonName: 'Franz Hinterleitner' },
  { id: 'e3', companyId: 'perl', nummer: 'E-2026-0029', stand: 'uebernommen', quelle: 'email', customerId: 'k2', kundeName: 'Gemeinde Neudorf bei Wiener Neustadt', anliegen: 'Wartung der Heizung im Gemeindeamt vor der Heizperiode.', dringlichkeit: 'normal', dringlichkeitRang: 2, eingegangenAm: Date.now() - 9 * 86_400_000, projectId: 'p2', uebernommenAm: Date.now() - 8 * 86_400_000, uebernommenVonName: 'Franz Hinterleitner' },
  { id: 'e4', companyId: 'perl', nummer: 'E-2026-0030', stand: 'abgelehnt', quelle: 'persoenlich', neukundeName: 'Familie Grabner', anliegen: 'Badsanierung in Graz', dringlichkeit: 'normal', dringlichkeitRang: 2, eingegangenAm: Date.now() - 6 * 86_400_000, abgelehntGrund: 'Außerhalb unseres Einsatzgebiets', abgelehntAm: Date.now() - 5 * 86_400_000, abgelehntVonName: 'Franz Hinterleitner' },
]);

/* Liegenschaft mit Tops und Beteiligten (M02c) — die Akte stürzte ohne sie ab. */
export const liegenschaften = alsLeer([
  { id: 'l1', companyId: 'perl', bezeichnung: 'Wohnhausanlage Hauptstraße 112–118', strasse: 'Hauptstraße 112–118', plz: '2700', ort: 'Wiener Neustadt', land: 'AT', anschrift: 'Hauptstraße 112–118, 2700 Wiener Neustadt', notiz: 'Heizraum im Keller, Schlüssel bei der Hausverwaltung.', aktiv: true },
  { id: 'l2', companyId: 'perl', bezeichnung: 'Gemeindeamt Neudorf', strasse: 'Rathausplatz 1', plz: '2620', ort: 'Neunkirchen', land: 'AT', anschrift: 'Rathausplatz 1, 2620 Neunkirchen', aktiv: true },
]);
export const tops = alsLeer([
  { id: 'top1', companyId: 'perl', liegenschaftId: 'l1', bezeichnung: 'Top 1', lage: 'EG links', aktiv: true },
  { id: 'top7', companyId: 'perl', liegenschaftId: 'l1', bezeichnung: 'Top 7', lage: '2. OG rechts', notiz: 'Hund im Haushalt', aktiv: true },
]);
export const beteiligte = alsLeer([
  { id: 'bt1', companyId: 'perl', liegenschaftId: 'l1', rolle: 'eigentuemer', customerId: 'k1' },
  { id: 'bt2', companyId: 'perl', liegenschaftId: 'l1', rolle: 'hausverwaltung', name: 'Hausverwaltung Mayrhofer', telefon: '0664 1234567', email: 'office@hv-mayrhofer.at' },
  { id: 'bt3', companyId: 'perl', liegenschaftId: 'l1', topId: 'top7', rolle: 'nutzer', name: 'Andrea Leitner', telefon: '0664 7654321', gueltigAb: '2024-03-01' },
]);

/* Eine offene Zählliste der Inventur (F14) — die Zählliste stürzte ohne sie ab. */
export const zaehlliste = {
  id: 'i1', ort: '', ortName: 'Hauptlager', bezeichnung: 'Jahresinventur 2026', stichtag: null, zustand: 'offen',
  angelegtAm: Date.now() - 2 * 3_600_000, angelegtVonName: 'Franz Hinterleitner', gebuchtAm: null, gebuchtVonName: null,
  imHauptlager: true, auswahl: { umfang: 'lagerartikel' }, grund: null,
  zeilen: materialien.map((m, i) => ({
    id: `iz${i + 1}`, materialId: m.id, name: m.name, artikelnummer: m.articleNumber, einheit: m.unit, warengruppe: m.category,
    gezaehlt: i === 0 ? 3 : null, gezaehltAm: i === 0 ? Date.now() - 1_800_000 : null, gezaehltVonName: i === 0 ? 'Anton Berger-Steinmetz' : null,
    ergebnis: null, soll: null, abweichung: null, bestandVorher: null, bestandNachher: null, grund: null,
  })),
};
/** Der Reiter „Inventur“: im Fall „material“ eine offene, eine abgegebene und eine gebuchte Liste. */
export const inventurListen = FALL.has('material') ? [
  { ...zaehlliste, artikel: 3, gezaehlt: 1, abweichend: null },
  { ...zaehlliste, id: 'i2', ort: 'lo1', ortName: 'Fahrzeug WN-123XY', bezeichnung: null, imHauptlager: false, vorgezaehltAm: Date.now() - 3_600_000, angelegtVonName: 'Max Mustermann', artikel: 2, gezaehlt: 2, abweichend: null },
  { ...zaehlliste, id: 'i3', bezeichnung: 'Monatszählung November', zustand: 'gebucht', angelegtAm: Date.now() - 30 * 86_400_000, gebuchtAm: Date.now() - 29 * 86_400_000, gebuchtVonName: 'Franz Hinterleitner', artikel: 48, gezaehlt: 46, abweichend: 3 },
] : [];
export const inventurVorschau = {
  stichtag: null, stand: 'vorschau',
  zeilen: zaehlliste.zeilen.map((z) => ({
    zeile: z.id, material: z.materialId, name: z.name, artikelnummer: z.artikelnummer, einheit: z.einheit,
    gezaehlt: z.gezaehlt, zeitpunkt: z.gezaehltAm, soll: z.gezaehlt === null ? null : 4, abweichung: z.gezaehlt === null ? null : -1,
    jetzt: 4, danach: z.gezaehlt ?? 4, ueberholt: false, konflikt: null,
  })),
};

/* Einkauf (D3-C0): ein Großhändler, zwei Zeilen auf der Einkaufsliste — eine zugeordnet, eine noch ohne Großhändler. */
export const grosshaendler = alsLeer([
  { id: 'g1', companyId: 'perl', name: 'Haustechnik-Großhandel Ostregion GmbH, Filiale Wiener Neustadt', customerNumber: 'KD-88123', contactLine: 'Herr Bauer · 02622 55 66 77', bestellEmail: 'bestellung@beispiel.invalid', active: true },
  ...(FALL.has('material') ? [
    // 46 Zeichen: so lang sind Firmennamen wirklich (Vorgabe der Gegenprüfung zu D3-10).
    { id: 'g2', companyId: 'perl', name: 'Sanitär- und Heizungsgroßhandel Ostregion GmbH', customerNumber: '4711', contactLine: null, bestellEmail: null, active: true },
  ] : []),
]);

/* Lieferantenartikel (M03a): der Preisvergleich eines Artikels und zwei offene Zuordnungen. */
export const artikelVergleich = {
  heute: HEUTE, fristTage: 365, basisGrund: null,
  zeilen: FALL.has('material') ? [
    { lieferantenartikelId: 'la1', supplierId: 'g1', lieferant: 'Haustechnik-Großhandel Ostregion GmbH, Filiale Wiener Neustadt', lieferantenNr: 'HO-22-5H', bezeichnung: 'CU-Rohr 22x1 hart 5m', einheit: 'Stk', preiseinheit: 1, ean: null, zuordnung: 'automatisch', zuPruefen: false, bestaetigtVon: null, bestaetigtAm: null, ausgelaufen: false, listenpreis: 40, rabattProzent: 39.75, einkaufspreis: 24.1, rabattgruppe: '10', stand: abHeute(-20), verifiziertDurch: 'automatisch', vergleichbar: true, grund: null, veraltet: false, guenstigster: false },
    { lieferantenartikelId: 'la2', supplierId: 'g2', lieferant: 'Sanitär- und Heizungsgroßhandel Ostregion GmbH', lieferantenNr: '0022-5000', bezeichnung: 'Kupferrohr hart 22 mm', einheit: 'Stk', preiseinheit: 1, ean: null, zuordnung: 'bestaetigt', zuPruefen: false, bestaetigtVon: 'Michaela Wagner', bestaetigtAm: new Date(VOR_TAGEN(20)).toISOString(), ausgelaufen: false, listenpreis: null, rabattProzent: null, einkaufspreis: 22.85, rabattgruppe: null, stand: abHeute(-20), verifiziertDurch: 'bestaetigt', vergleichbar: true, grund: null, veraltet: false, guenstigster: true },
  ] : [],
};
export const offeneLieferantenartikel = FALL.has('material') ? [
  { id: 'ol1', supplierId: 'g2', lieferant: 'Sanitär- und Heizungsgroßhandel Ostregion GmbH', lieferantenNr: '0093-22-90', bezeichnung: 'Pressbogen Kupfer 22 mm 90 Grad i/i', einheit: 'Stk', ean: null, zuordnung: null, bestaetigtVon: null, bestaetigtAm: null, vorschlaege: [{ materialId: 'm5', name: 'Pressfitting Kupfer 22 mm, Bogen 90°', articleNumber: '0093-22', grund: 'nummer' }] },
  { id: 'ol2', supplierId: 'g2', lieferant: 'Sanitär- und Heizungsgroßhandel Ostregion GmbH', lieferantenNr: '1188-4', bezeichnung: 'Rohrschelle 22 mm mit Gummieinlage', einheit: 'Pkg', ean: null, zuordnung: 'geloest', bestaetigtVon: 'Michaela Wagner', bestaetigtAm: new Date(VOR_TAGEN(4)).toISOString(), vorschlaege: [] },
] : [];
export const einkaufszeilen = alsLeer([
  { id: 'o4', companyId: 'perl', materialId: 'm2', materialName: 'Thermostatventil Heimeier Eclipse DN15', quantity: 10, einheit: 'Stk', status: 'In Bearbeitung', transactionType: 'order', beschaffung: 'einkauf', supplierId: 'g1', userId: 'u6', userName: 'Stefan Gruber', projectNumber: 'B-2026-0147', createdAt: Date.now() - 2 * 86_400_000 },
  { id: 'o5', companyId: 'perl', materialId: null, materialName: 'Pressfitting Kupfer 22 mm, Bogen 90°', quantity: 20, status: 'In Bearbeitung', transactionType: 'order', beschaffung: 'einkauf', supplierId: null, userId: 'u2', userName: 'Anton Berger-Steinmetz', projectNumber: 'B-2026-0148', note: 'Nicht im Katalog', createdAt: Date.now() - 86_400_000 },
]);

/* Was das Lager für die Baustelle ausgegeben hat (Rechnung stellen, D3-C0). */
export const ausgaben = alsLeer([
  { art: 'anforderung', belegId: 'o-alt', datum: tag(-3), materialId: 'm1', name: 'Kupferrohr 22 mm, Stange 5 m, hart', einheit: 'Stk', menge: 6 },
  { art: 'retoure', belegId: 'o-ret', datum: tag(-1), materialId: 'm1', name: 'Kupferrohr 22 mm, Stange 5 m, hart', einheit: 'Stk', menge: -1 },
]);

/* „Mein Fahrzeug“ (M04a): ein Fahrzeug mit Max als Standardfahrer und sein Bestand. Das Modul „Fahrzeuglager“ ist ab Werk an; vorher fehlten nur die Daten. */
export const fahrzeuge = alsLeer([
  { id: 'f1', companyId: 'perl', kennzeichen: 'WN-123XY', bezeichnung: 'VW Crafter, Kastenwagen', standardfahrerUid: 'u1', aktiv: true },
]);
export const lagerorte = alsLeer([
  { id: 'lo1', companyId: 'perl', art: 'fahrzeug', bezeichnung: 'WN-123XY', fahrzeugId: 'f1', aktiv: true },
]);
export const fahrzeugBestand = alsLeer([
  { lagerortId: 'lo1', materialId: 'm1', companyId: 'perl', menge: 4, revision: 1 },
  { lagerortId: 'lo1', materialId: 'm2', companyId: 'perl', menge: 6, revision: 1 },
]);

/* Zahlen, die vorher fest in den Attrappen standen — im leeren Bestand null. `mahnungen` wie „Zu mahnen“: 0231 und 0232 sind überfällig. */
export const offenePosten = LEER ? { urlaub: 0, anforderungen: 0, mahnungen: 0, nachrichten: 0, eingaenge: 0 } : { urlaub: 3, anforderungen: 2, mahnungen: 2, nachrichten: 2, eingaenge: 2 };
export const unverrechnet = alsLeer([{ projectNumber: 'B-2026-0147', kunde: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118', minuten: 1622, aeltester: '2026-09-15', juengster: '2026-11-12' }]);

/* Papierkorb mit Inhalt (`?fall=papierkorb`, M01d): je ein verworfener Schein und ein verworfenes Angebot. */
export const verworfeneScheine = FALL.has('papierkorb') ? [{ ...scheine[0], id: 's-v1', verworfenAm: Date.now() - 5 * 86_400_000 }] : [];
export const verworfeneAngebote = FALL.has('papierkorb') ? [{ ...angebote[1], id: 'q-v1', verworfenAm: Date.now() - 12 * 86_400_000 }] : [];

/* Supportzugang des Betriebs (`?fall=supportband`): eine offene Freigabe — dann steht das Band über jeder Seite. */
export const supportFreigaben = FALL.has('supportband')
  ? [{ id: 'sf1', companyId: 'perl', grund: 'Rückfrage zur Mahnung an die Hausverwaltung', notzugang: false, stufe: 'ansehen', giltBis: Date.now() + 20 * 3_600_000, createdAt: Date.now() - 4 * 3_600_000 }]
  : [];

/*
  ANNAHMESEITE DES KUNDEN (M02a) in jedem Stand (`?annahme=…`). Die Seite
  liest den Schlüssel aus der Adresse (`#…`, 43 Zeichen); ohne ihn zeigt sie
  „Link nicht gültig“ — so bleibt der bisherige Zustand der Vorschau erhalten.
*/
export const ANNAHME_SCHLUESSEL = 'VORSCHAU-kein-echter-Link-nur-zum-Ansehen-0';
export function annahmeAntwort() {
  const q = angebote[0];
  const stand = {
    angebot: { ...q, notes: 'Arbeiten nach Absprache mit der Hausverwaltung, Zufahrt über den Hof.' },
    kunde: { name: q.customerName, address: q.address, vatId: 'ATU87654321' },
    aussteller: {
      name: firmaBeispiel.name, addressLine: firmaBeispiel.addressLine, contactLine: firmaBeispiel.contactLine,
      iban: firmaBeispiel.iban, bic: firmaBeispiel.bic, bankName: firmaBeispiel.bankName, vatId: firmaBeispiel.vatId,
      companyRegister: firmaBeispiel.companyRegister,
    },
  };
  const entschieden = { entschiedenAm: new Date(Date.now() - 86_400_000).toISOString(), name: 'Andrea Leitner' };
  switch (ANNAHME) {
    case 'angenommen': return { zustand: 'angenommen', gueltigBis: q.validUntil, stand, pruefsumme: 'vorschau', ...entschieden };
    case 'abgelehnt': return { zustand: 'abgelehnt', gueltigBis: q.validUntil, stand, pruefsumme: 'vorschau', ...entschieden };
    case 'neuere_fassung': return { zustand: 'neuere_fassung', firma: firmaBeispiel.name, angebot: q.quoteNumber };
    case 'ungueltig': return { zustand: 'ungueltig' };
    case 'zu_viele': return { zustand: 'zu_viele', grund: 'Zu viele Versuche. Bitte in einer Stunde erneut versuchen.' };
    case 'fehler': return { zustand: 'fehler', grund: 'Die Angaben sind unvollständig.' };
    default: return { zustand: 'offen', gueltigBis: q.validUntil, stand, pruefsumme: 'vorschau' };
  }
}

/* Der Katalogimport (`fest/pg/datanorm.ts`): Rabattsätze, Protokoll, Preissprünge — nur im Fall „material“. */
export const katalogLauf = FALL.has('material') ? {
  saetze: [{ id: 'rs1', companyId: 'perl', supplierId: 'g2', gruppe: '10', prozent: 39.75 }],
  laeufe: [
    { id: 'lauf-o', companyId: 'perl', supplierId: 'g2', dateiname: 'DATANORM_2026_4_Quartal_Ostregion.001', zeichensatz: 'cp850', status: 'offen', bericht: { artikel: 41200, uebernommen: 12400 }, createdAt: VOR_TAGEN(1) },
    { id: 'lauf-u', companyId: 'perl', supplierId: 'g1', dateiname: 'katalog.001', zeichensatz: 'windows-1252', status: 'uebernommen', bericht: { uebernahme: { angelegt: 1200, geaendert: 38400, ausgelaufen: 85, loeschungOhneArtikel: 0, preise: 39600, ohneRabattsatz: 0, offenZuzuordnen: 1, preisspruenge: 2, schwelle: 20 } }, createdAt: VOR_TAGEN(60), abgeschlossenAm: VOR_TAGEN(60) },
    { id: 'lauf-v', companyId: 'perl', supplierId: 'g1', dateiname: 'falsche-datei.csv', zeichensatz: 'utf-8', status: 'verworfen', bericht: {}, createdAt: VOR_TAGEN(61), abgeschlossenAm: VOR_TAGEN(61) },
  ],
  spruenge: {
    gesamt: 2, schwelle: 20,
    zeilen: [
      { lieferantenartikelId: 'la2', materialId: 'm1', lieferantenNr: '0022-5000', bezeichnung: 'Kupferrohr hart 22 mm', artikel: 'Kupferrohr 22 mm, Stange 5 m, hart', art: 'einkauf', alt: 18.2, neu: 24.1, prozent: 32.4, seit: abHeute(-200) },
      { lieferantenartikelId: 'la9', materialId: null, lieferantenNr: '1188-4', bezeichnung: 'Rohrschelle 22 mm mit Gummieinlage', artikel: null, art: 'liste', alt: 4.2, neu: 2.9, prozent: -31, seit: abHeute(-90) },
    ],
  },
} : null;
