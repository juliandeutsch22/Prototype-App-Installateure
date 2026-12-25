/**
 * Erzeugt fuer jedes Modul in `src/lib/db/` ein Gegenstueck mit denselben
 * Exporten, das Beispieldaten liefert statt eine Datenbank zu fragen.
 *
 * ERZEUGT UND NICHT EINGECHECKT: Bekommt die Datenschicht eine Funktion dazu,
 * fehlt sie sonst im Stub — und die Vorschau bricht mit „does not provide an
 * export named …", und zwar erst beim Oeffnen der betroffenen Ansicht.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, cpSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const hier = dirname(fileURLToPath(import.meta.url));
const wurzel = join(hier, '..', '..');
// Ein anderes Ziel nur für die Prüfung (vorschauErsatz.test.ts) — die laufende Vorschau bleibt unberührt.
const ziel = process.env.VORSCHAU_ZIEL ?? join(hier, 'db');
mkdirSync(ziel, { recursive: true });

/** Welche Beispieldaten ein Modul zurueckgeben soll. `*` gilt fuer alles Uebrige. */
const DATEN = {
  plattform: {
    plattformBetriebe: 'D.plattformBetriebe', geloeschteBetriebe: 'D.plattformGeloescht',
    betriebProtokoll: 'D.plattformProtokoll', leitungskontenImNotzugang: 'D.plattformKonten', leitungMitZweitemFaktor: 'D.plattformKonten',
    betriebAnlegenMitAnmeldung: "{ companyId: 'vorschau-neu', passwortLink: 'https://beispiel.invalid/nur-entwurf', hinweis: 'Vorschau: Es wurde kein Betrieb angelegt.' }",
    betriebUebergabe: "{ zeilen: 180, dateien: 12, datenLink: 'https://beispiel.invalid/daten', datenLinks: ['https://beispiel.invalid/teil-1', 'https://beispiel.invalid/teil-2'], dateienLink: 'https://beispiel.invalid/dateien', gueltigBis: '2026-10-29T10:00:00Z' }",
    notzugangPasswort: "'DEMO-KEIN-PASSWORT'",
  },
  // Die Freigaben des Betriebs: leer, mit `?fall=supportband` eine offene (Paket 8). Als NOOP lief das Band ins Leere.
  support: { offeneFreigaben: 'D.plattformFreigaben', freigaben: 'D.supportFreigaben' },
  fehlerprotokoll: { plattformFehler: 'D.plattformFehler' },
  basiszins: { listBasiszinssaetze: '[]' },
  // Rechtstexte (E45): die öffentlichen Seiten und der Hinweis in der App brauchen eine Antwort, die Plattform eine leere Liste.
  rechtstexte: { rechtstexteAktuell: 'D.rechtstexte', rechtstextVerlauf: '[]', verarbeiterAenderungen: '[]' },
  // `getUserByUid` steht in FEST: die Akte einer fremden Person zeigte sonst immer die eigene (N-D-2).
  users: { listUsers: 'D.benutzer' },
  // Buchungstage je Person (Start, „Die Mannschaft“): eine Liste; als NOOP stand „Nicht geladen“ (14.11.2026).
  // Die eigenen Buchungen sind im gewachsenen Bestand weiter die der Beispiele (L11): die Attrappe kennt die Person nicht.
  timeEntries: { '*': 'D.zeiten', listOwnEntriesSince: 'D.zeitenEigene', listOwnEntriesInRange: 'D.zeitenEigene', subscribeOwnEntriesInRange: 'D.zeitenEigene', arbeitszeitVorlauf: '[]', listUrlaubstage: '[]', beobachteUrlaubstage: '[]', stundenDerBaustellen: '[]', buchungstage: '[]',
    // E98: unverrechnete Regie-Stunden, damit „Nicht verrechnete Leistung“ neben dem Mahnlauf zu sehen ist.
    unverrechneteStunden: 'D.unverrechnet' },
  // Auftragseingang: eine Seite und die Zählung — als NOOP stand dort nur ein Ladefehler (14.11.2026).
  // Seit Paket 8 mit Beispielen: Liste, Akte und Zählung stehen in FEST (je Stand, je Kennung).
  auftragseingaenge: { listEingaengeDesKunden: '[]' },
  // Der Materialstand der Akte (E84) ist ein Objekt: als NOOP stand „das Material konnte nicht geladen werden“ (N-D-2).
  projects: { '*': 'D.baustellen', baustelleMaterialstand: '{ angefordert: 3, abholbereit: 1, abgeholt: 2, zurueck: 1, zuletzt: D.HEUTE, scheineMitMaterial: 1, positionen: 4 }' },
  customers: {
    listCustomers: 'D.kunden', listCustomersByIds: 'D.kunden', searchCustomers: 'D.kunden',
    kundenNachNamen: 'D.kunden',
    listProjectsForCustomer: 'D.baustellen', listUnlinkedProjectsByName: '[]',
    listUidPruefungen: 'D.uidPruefungen',
    // Die Segmente „Ohne Kundenart“ und „Anschrift prüfen“ (K4, 13.10.2026): ohne Liste stürzte die Ansicht ab.
    kundenOhneKundenart: 'D.kunden.filter((k) => !k.kundenart)',
    kundenAdressePruefen: 'D.kunden.filter((k) => k.adressePruefen)',
    // Die Zahlen an den Segmenten zählt der Server — als NOOP fehlten sie in der Vorschau (N-D-2).
    kundenZuPruefenAnzahl: '{ adressePruefen: D.kunden.filter((k) => k.adressePruefen).length, ohneKundenart: D.kunden.filter((k) => !k.kundenart).length }',
  },
  company: { getCompany: 'D.firma', auszug: 'D.firma' },
  // Änderungsprotokoll der Zeitbuchungen: zwei Einträge, damit „ausblenden“ zu sehen ist (14.11.2026).
  zeitbuchungVerlauf: { listVerlaufZeitraum: 'D.zeitVerlauf', listVerlaufEintrag: 'D.zeitVerlauf' },
  // Verlauf einer Akte (M01b): eine leere Seite — als NOOP stürzte die Akte beim Aufklappen ab (E97, 17.11.2026).
  objektVerlauf: { listObjektVerlauf: '{ zeilen: [], weiter: null }' },
  // Bestellvorschläge über der Einkaufsliste: eine Liste — als NOOP stürzte „Einkauf“ ab (14.11.2026).
  // Die Materialbereitschaft der Einsatzplanung (Paket 8): als NOOP stand dort ein Ladefehler, den es in der App nicht gibt.
  materialdeckung: { bestellvorschlaege: '[]', materialdeckung: '{ heute: D.HEUTE, listen: [], lagerartikel: new Map(), zulauf: new Map(), fuer: null }' },
  // Firmendaten eines Belegs (Ausstellerstand): die heutigen — als NOOP brach jedes Beleg-PDF mit „konnte nicht erzeugt werden“ ab (14.11.2026).
  aussteller: { belegFirma: 'D.firma', ausstellerStaende: 'new Map()' },
  materialOrders: {
    '*': 'D.bestellungen',
    // Löschen mit Gegenbuchung (09.11.2026): ohne Antwort stand „gibt es so nicht mehr“ und ein gesperrter Knopf.
    anforderungLoeschenPruefen: "{ art: 'moeglich', gegenbuchung: [], erwartet: [] }",
    anforderungLoeschen: "{ art: 'geloescht', gegenbuchung: [] }",
    // Abgeholtes am Schein (E89): eine Liste; als NOOP stürzte das Scheinformular ab (13.11.2026).
    eigeneAbgeholt: '[]',
    // Die Nachkalkulation rechnet mit dem ausgegebenen Material je Baustelle (eine Map) — als NOOP stand ein Ladefehler.
    ausgegebenesMaterialGesamt: 'new Map()',
    // „Rechnung stellen“ fragt, was das Lager für die Baustelle ausgegeben hat (D3-C0). Als NOOP: „Die Positionen konnten nicht geladen werden.“
    ausgegebenesMaterial: 'D.ausgaben',
    // Die offenen Anforderungen samt den zwei Zeilen der Einkaufsliste (D3-C0) — sonst blieb „Einkauf“ leer.
    subscribeOffeneAnforderungen: '[...D.bestellungen, ...D.einkaufszeilen]',
    // Nur Rückgaben: mit `*` zählte der Reiter „Retouren“ jede Anforderung (Paket 16).
    subscribeWartendeRetouren: "D.bestellungen.filter((o) => o.transactionType === 'return')",
  },
  /*
    Die Nummernsuche (M03a) liefert eine Map je Artikel; als Liste geraten
    brach das Lager beim Tippen ab (`treffer.keys`, 09.11.2026).
  */
  // Lagerbewegungen sind keine Artikel: mit `*` stand „undefined NaN Stk“ im Artikelfenster (13.11.2026).
  materials: { '*': 'D.materialien', nummernTreffer: 'new Map()', listLagerbewegungen: 'D.lagerbewegungen', alleLagerbewegungen: 'D.lagerbewegungen', katalogNachIds: 'D.materialien', katalogNachNamen: 'D.materialien' },
  // Kennzeichen-Vorschläge der Fahrzeuge: eine Liste; als NOOP brach /settings/fahrzeuge ab (13.11.2026).
  lagerorte: {
    kennzeichenAusBuchungen: '[]',
    // „Mein Fahrzeug“ (Paket 8): ein Fahrzeuglager mit Bestand — als NOOP blieb die Karte stumm.
    listLagerorte: 'D.lagerorte', listFahrzeuge: 'D.fahrzeuge', bestandAmOrt: 'D.fahrzeugBestand', bestandDesArtikels: 'D.fahrzeugBestand',
  },
  // Die Zähllisten der Inventur (F14): eine leere Liste — der Reiter „Inventur“ zeigt dann „Keine offene Zählliste“.
  // Die Zählliste selbst (Paket 8): als Liste geraten, stürzte `/lager/inventur/:id` ab („reading 'zustand'“).
  inventur: { inventurListen: 'D.inventurListen', inventurLaden: 'D.zaehlliste', inventurVorschau: 'D.inventurVorschau' },
  /*
    LIEGENSCHAFTEN (Paket 8): eine Seite, die Akte, ihre Tops und Beteiligten.
    Als Liste geraten, stürzte die Akte ab („reading 'replace'“ im Seitenkopf).
  */
  liegenschaften: {
    listLiegenschaften: '{ zeilen: D.liegenschaften, weiter: null }', listLiegenschaftenByIds: 'D.liegenschaften',
    listTops: 'D.tops', listBeteiligte: 'D.beteiligte',
    listBaustellenDerLiegenschaft: 'D.baustellen', zaehleBaustellenDerLiegenschaft: 'D.baustellen.length',
    listWartungenDerLiegenschaft: 'D.wartungen', zaehleWartungenDerLiegenschaft: 'D.wartungen.length',
  },
  /*
    EINKAUF (D3-C0): die Einkaufsliste fragt Katalog, Nummern und Vorschlag
    als Map bzw. Kennung. Als NOOP stand „genannt is not iterable“.
  */
  einkauf: {
    listGrosshaendler: 'D.grosshaendler',
    katalogFuer: 'new Map(D.materialien.map((m) => [m.id, { articleNumber: m.articleNumber, unit: m.unit }]))',
    lieferantenNummern: 'new Map()',
    lieferantVorschlag: "D.grosshaendler[0]?.id ?? null",
    lieferantVorschlagGrund: 'null',
  },
  lieferantenartikel: { lieferantenNummern: 'new Map()', artikelVergleich: 'D.artikelVergleich', offeneLieferantenartikel: '{ gesamt: D.offeneLieferantenartikel.length, zeilen: D.offeneLieferantenartikel }' },
  // Der Abgleich des Kontoauszugs (D3-C0): Köpfe als Liste, schon Verbuchtes als Map.
  kontoauszug: { rechnungsKoepfeNachNummer: '[]', rechnungsKoepfeMitGuthaben: '[]', kontoauszugSchonVerbucht: 'new Map()', kontoauszugFruehere: '[]' },
  /*
    Der Arbeitstag (B7, 15.11.2026): ein gesendeter Schritt gilt als vorgemerkt —
    sonst holte die Karte gleich danach den leeren Stand und stand wieder auf
    „bereit“. So lässt sich Start, Pause und Stopp in der Vorschau zeigen
    (mit `?module=zeiterfassung.timer`).
  */
  zeitsitzungen: { timerSenden: "'queued'" },
  // Korrekturanträge (M06): eine Liste; als NOOP blieb die Zeiterfassung mit einer Fehlerseite stehen (09.11.2026).
  zeitkorrekturen: { zeitkorrekturenLaden: '[]', zeitkorrekturLaden: 'null', korrekturBuchungLaden: 'null' },
  // Die Annahmeseite des Kunden (Paket 8): je `?annahme=…` ein Stand; als NOOP blieb sie beim Laden stehen.
  angebotAnnahme: { annahmeAnfrage: 'D.annahmeAntwort()' },
  // Der Stand des Baustellen-Threads (E64) ist ein Objekt; als NOOP stürzte die Baustellenakte ab (09.11.2026).
  nachrichten: {
    baustelleStand: '{ kanal: null, anzahl: 0, zuletzt: null, ungelesen: 0, folgt: false }',
    // „Nachricht“ am Einsatz öffnet das Gespräch der Baustelle (N-D-2): als NOOP führte er nach `/nachrichten/undefined`.
    kanalBaustelle: "'k-bau'",
    // Ein Posteingang und ein Gespräch zum Ansehen (09.11.2026); vorher stand dort nur „konnte nicht geladen werden“.
    postfach: '{ zeilen: D.postfach, weiter: null }',
    kanalKopf: 'D.chatKopf',
    verlauf: '{ nachrichten: D.chatVerlauf, weiter: null }',
    wartendeNachrichten: '[]',
    ungeleseneZahl: '2',
    hatGespraeche: 'true',
    meldungenOffen: '0',
    anhangAdressen: 'new Map()',
  },
  // „Zeitraum zusammenstellen“ fragt die Schlussrechnungen ohne Abzug mit; ohne Liste brach die Seite ab (K4, 17.10.2026).
  // Mahnungen sind keine Rechnungen: mit `*` standen drei Zeilen „Mahnung vom “ ohne Datum im Fenster (14.11.2026).
  // Mahnkosten, Rückgaben nach der Rechnung und ältere Nummern (Paket 24) sind Listen: als NOOP stürzte das Rechnungsfenster ab („reading 'length'“, 25.12.2026).
  invoices: {
    '*': 'D.rechnungen', schlussrechnungenOhneAbzug: '[]', listMahnungenZurRechnung: '[]', listMahnungenZuRechnungen: 'new Map()', listMahnungenInRange: '[]',
    mahnkostenOffen: '[]', rueckgabenNachRechnung: '[]', rechnungsnummernVorZeitraum: '[]',
    // Rechnungskorrekturen (G-10): mit `*` stünden dort Rechnungen als Korrekturen im Fenster.
    listRechnungskorrekturen: '[]',
  },
  // Übergaben an die Kanzlei (G-9): noch keine — als NOOP stünde im Export ein Ladefehler, den es in der App nicht gibt.
  exportUebergaben: { exportStandLaden: '{ uebergaben: [], nachtraege: [] }', zahlungsstapelMitTag: 'null' },
  /*
    Der Papierkorb (M01d) zählt und listet eigens: mit `*` wäre jede Zahl eine
    Liste, und die Seite stünde ohne Inhalt da. Leer, wie in einem Betrieb,
    der noch nichts verworfen hat.
  */
  workSheets: {
    '*': 'D.scheine', getWorkSheet: 'D.scheine[0]',
    // Mit `?fall=papierkorb` liegt ein verworfener Schein darin (Paket 8).
    listVerworfeneScheine: 'D.verworfeneScheine', listAbgelaufeneScheine: '[]', zaehleVerworfeneScheine: 'D.verworfeneScheine.length',
    // Vorgemerkte Scheine ohne Netz (§46): leer; als NOOP stürzte die Scheinliste ab (09.11.2026).
    wartendeScheine: '[]',
    // „Neu eingegangen“ (V9): eine Liste; als NOOP stand in der Scheinliste ein Ladefehler.
    scheineNeu: '[]',
    // „Stunden ohne Buchung“ (P-9): ein Schein mit einer Zeile, die niemand gebucht hat — im leeren Bestand keiner (die Seite stürzte dort ab).
    scheineOhneBuchung: "!D.scheine[0] ? { anzahl: 0, minuten: 0, zuJung: 0, seite: [] } : { anzahl: 1, minuten: 240, zuJung: 1, seite: [{ id: D.scheine[0].id, projectNumber: D.scheine[0].projectNumber, customerName: D.scheine[0].customerName, datum: D.scheine[0].datum, tage: 12, zeilen: [{ name: 'Franz Gruber', minuten: 240, art: 'keine' }] }] }",
  },
  // Mit `?fall=abwesenheiten` (Paket 19) wartet Sonderurlaub und Arztbesuch; sonst leer.
  freistellungen: {
    listOffeneFreistellungen: 'D.freistellungen', listFreistellungenVon: 'D.freistellungen', listEigeneFreistellungen: 'D.freistellungen',
    listBestaetigteFreistellungenAb: "D.freistellungen.slice(0, 1).map((f) => ({ ...f, id: 'frb', status: 'Bestätigt', nachweisGeprueftVonName: 'Michaela Wagner', nachweisGeprueftAm: Date.now() }))",
    arztbesuchVorschlag: "{ termin: 120, soll: 480, gearbeitet: 375, vorschlag: 105, arbeitstag: true, ueberschneidung: [] }",
  },
  abwesenheiten: {
    listEigeneKrankmeldungen: 'D.krankmeldungen', listKrankmeldungenAb: 'D.krankmeldungen',
    listBetriebsurlaubeAb: 'D.betriebsurlaube', listBetriebsurlaubeImZeitraum: 'D.betriebsurlaube',
  },
  vacations: {
    listOwnVacations: 'D.urlaube',
    listZaehlendeVacations: 'D.urlaube.filter((v) => v.status === "Genehmigt" || v.status === "Beantragt")',
    listOpenVacations: 'D.urlaube.filter((v) => v.status === "Beantragt")',
    listApprovedVacationsInRange: 'D.urlaube',
    // „Genehmigt, noch nicht vorbei“ (Z1): was heute noch läuft oder kommt.
    listGenehmigtNochNichtVorbei: 'D.urlaube.filter((v) => v.status === "Genehmigt" && v.bis >= D.HEUTE)',
    listAbwesendInRange: 'D.abwesend',
    // Die eigene Abwesenheit in „Mein Einsatzplan“ (P-2): eine Liste — als NOOP stand dort ein Ladefehler (29.11.2026).
    meineAbwesenheit: 'D.abwesend',
  },
  /*
    Das Klärfach (K-6, 29.11.2026): die offenen Fälle sind eine Liste, der eigene
    Fall eines Scheins ist leer — als NOOP stürzte die Scheinliste beim Lesen
    ab („reading 'map'“, gefunden von `tests/links/leistung.spec.ts`).
  */
  scheinKlaerfach: { offeneKlaerfaelle: '[]', eigenerKlaerfall: 'null' },
  // Annahme per Link (K-4): die Rücktrittsfristen einer Baustelle sind eine Liste, der Kopf der AGB-Datei ist leer.
  angebotLinks: {
    baustelleRuecktrittsfrist: '[]', annahmeAgbKopf: 'null',
    // „Angebote nachfassen“ (A-16): das versendete Beispielangebot, abgelaufen — als NOOP fehlte das Thema auf der Startseite.
    angeboteOffenStand: "{ abgelaufen: { anzahl: 1, zeilen: D.angebote.slice(0, 1).map((q) => ({ id: q.id, nummer: q.quoteNumber, kunde: q.customerName, seit: q.validUntil })) }, bald: { anzahl: 0, zeilen: [] }, entwurf: { anzahl: 0, zeilen: [] } }",
  },
  // Runde 4: Termine im Wochenplan, Monat und Tag planen.
  termine: { listTermineImZeitraum: 'D.termine', listTermineDerBaustelle: 'D.termine', listTermineDesKunden: 'D.termine' },
  // Die Einsätze einer Baustelle sind geteilt (V10, 13.11.2026): als NOOP stürzte die Baustellenakte ab.
  // L9: die Markierungen im Kalender kommen als Zählung je Tag (Map), nicht als Liste.
  assignments: { '*': 'D.einsaetze', meinNaechsterArbeitstag: 'null', einsaetzeDerBaustelle: '{ kommend: [], vorher: [] }', beobachteEinsatzTage: 'new Map<string, number>()' },
  einsatzMaterial: { '*': 'D.ruestlisten', getEinsatzMaterial: 'D.ruestlisten[0]' },
  quotes: {
    '*': 'D.angebote', getQuote: 'D.angebote[0]', acceptQuote: "'B-2026-0042'",
    listVerworfeneAngebote: 'D.verworfeneAngebote', zaehleVerworfeneAngebote: 'D.verworfeneAngebote.length', deleteAbgelaufeneAngebote: '0',
    /*
      A6 (Welle 2): die Liste „Offen“ zählt aus der Datenbank. Mit `*` kam die
      Liste selbst als Zahl zurück — der Leerzustand „Dein erstes Angebot.“
      erschien nie (Linkprüfung `premium.spec.ts`).
    */
    zaehleQuotes: 'D.angebote.length',
    zaehleOffeneQuotes: "D.angebote.filter((q) => q.status === 'Entwurf' || q.status === 'Versendet').length",
  },
  // Die Ausführungen sind keine Anlagen: mit `*` bekam der Verlauf Anlagen ohne `am` und brach ab (K4, 13.10.2026).
  /*
    Fällige Wartungen der Startseite (15.11.2026): je Abschnitt Zahl,
    überfällig und die ersten — als Liste geraten, stürzte die Startseite ab.
  */
  wartungen: {
    // „Rechnung stellen“ fragt die Wartungen der Baustelle (D3-C0): eine Liste.
    '*': 'D.wartungen', wartungEinplanen: "'B-2026-0042'", listAusfuehrungen: '[]', wartungErledigtVorschlaege: '[]', wartungenDerBaustelle: '[]',
    wartungenFaelligStand: "((h) => { const f = D.wartungen.filter((w) => w.aktiv !== false && w.faelligAm); const teil = (xs) => ({ anzahl: xs.length, ueberfaellig: xs.filter((w) => w.faelligAm < h).length, zeilen: [...xs].sort((a, b) => a.faelligAm.localeCompare(b.faelligAm)).slice(0, 3) }); return { ohne: teil(f.filter((w) => !w.offeneBaustelle)), eingeplant: teil(f.filter((w) => w.offeneBaustelle)) }; })(new Date().toISOString().slice(0, 10))",
  },
  offenePosten: { ladeOffenePosten: 'D.offenePosten' },
  laeufe: { ladeLauf: 'null' },
  monatsbilanzen: { bilanzMarker: 'null' },
  // Monatsabschluss (Z6): eine leere Liste — als NOOP blieben Zeiterfassung und Mitarbeiterübersicht weiß (15.11.2026).
  // Der Saldo der Zeiterfassung (N-D-2, D1-T4): ohne ihn stand „Dein Stammdatenblatt konnte nicht geladen werden“.
  // Der Gesamtsaldo je Person (Durchsicht 23.11.2026, Paket 19): als NOOP stand in jeder Zeile der Mitarbeiterübersicht „—“ und darunter „konnte nicht geladen werden“.
  zeitkonto: { listMonatsabschluesse: '[]', zeitkontoSalden: 'new Map(D.benutzer.map((u: { uid: string }, i: number) => [u.uid, { saldoH: [12.5, -7.75, 0, 134.25, -0.5, 24][i % 6], hasConfig: true, daysWithoutEntry: 0 }]))', zeitkontoSaldo: '{ saldoH: 12.5, hasConfig: true, daysWithoutEntry: 0 }',
    /*
      PAKET 21: was Monatsabschluss, Lohn-Datei, Austritt und Einstellungen
      lesen. Als NOOP stand dort „konnte nicht geladen werden“, oder die Seite
      stürzte beim Lesen von `undefined` ab.
    */
    zeitkontoMonate: '[]', zeitkontoFrueher: '[]', listZeitkontoBuchungen: '[]', monatStand: '[]', abschlussAenderungen: '[]',
    zeitkontoMonatsende: 'new Map(D.benutzer.map((u: { uid: string }) => [u.uid, { saldoH: 12.5, ausbezahltMin: 0 }]))',
    austrittFolgen: '{ buchungen: [], urlaub: [], krank: [], freistellungen: [], korrekturen: 0, einsaetze: { anzahl: 0, von: null, bis: null }, sitzung: null }',
    wegzeitUmstellen: '{ buchungen: 12, personen: 4 }',
  },
  // Ohne Hinweise; das Umstellen des Urlaubsjahres sagt vorher seine Folge (Paket 21).
  urlaubsanspruch: { listUrlaubHinweise: '[]', anspruchAnpassen: "'vorschau-neu'", urlaubHinweisNachtragen: 'true', urlaubsjahrUmstellen: "'umgestellt'" },
  // Freie Zeitfelder: ein leerer Feldsatz statt `undefined` (React Query verweigert `undefined`).
  zeitfelder: { feldsatzLaden: '{ fassung: null, definitionen: [] }' },
  // Vorgemerkte Buchungen ohne Netz (Z4): keine — als NOOP stürzte „Noch nicht gesendet“ ab (15.11.2026).
  wartendeZeiten: { wartendeZeitbuchungen: '[]' },
};

/** Was sich nicht aus dem Namen ableiten laesst. */
const FEST = {
  // Die Buchung eines Nachtrags (Z-6) ist eine reine Umformung: als NOOP bekam die Maske ein Versprechen statt der Werte.
  zeitkorrekturen: "import { zeileAlsObjekt } from '../../../src/lib/db/pg/felder';\n" +
    "export const nachtragWerte = (a: { entwurf?: Record<string, unknown> }) => zeileAlsObjekt('time_entries', a.entwurf ?? {});\n",
  // Reicht die Liste durch (keine gebuchten Teile): als NOOP kam `undefined` zurück, und Urlaubsseite und Startseite stürzten ab (24.12.2026).
  vacations: 'export const mitGebuchtenTeilen = <T,>(urlaube: T) => A(urlaube);\n',
  /*
    Z6 (Welle 2): zwei reine Rechnungen über den Verlauf der Monatsabschlüsse.
    Als NOOP lieferten sie ein Versprechen statt einer Map — die
    Mitarbeiterübersicht stürzte in der Vorschau ab (Linkprüfung).
  */
  zeitkonto:
    /*
      DIE FEHLERTAFEL (`?fall=fehlertafel`, Paket 8): diese reine Rechnung
      läuft beim Zeichnen von Zeiterfassung und Mitarbeiterübersicht. Wirft
      sie, zeigt die Seite die echte Tafel der Fehlergrenze im Layout — der
      einzige Weg, sie ohne Eingriff in die App zu sehen.
    */
    "const fehlertafel = () => { if (D.FALL.has('fehlertafel')) throw new Error('Vorschau: gewollter Absturz (?fall=fehlertafel)'); };\n" +
    'export const abschlussStand = (verlauf: readonly { monat: string; am: string }[]) => {\n' +
    '  fehlertafel();\n' +
    '  const stand = new Map();\n' +
    '  for (const e of [...verlauf].sort((a, b) => (a.am < b.am ? 1 : a.am > b.am ? -1 : 0))) if (!stand.has(e.monat)) stand.set(e.monat, e);\n' +
    '  return stand;\n' +
    '};\n' +
    'export const abgeschlosseneMonate = (verlauf: readonly { monat: string; am: string; aktion: string }[], an: boolean) => {\n' +
    '  fehlertafel();\n' +
    "  return an ? new Set([...abschlussStand(verlauf).values()].filter((e) => e.aktion === 'abgeschlossen').map((e) => e.monat)) : new Set();\n" +
    '};\n',
  benutzerVorgaben:
    'export const DEFAULT_WEEKLY_HOURS = 38.5;\n' +
    'export const DEFAULT_VACATION_DAYS = 25;\n' +
    'export const DEFAULT_WORK_DAYS = [1, 2, 3, 4, 5];\n',
  meldungsvorgaben: 'export const PREFS_DEFAULTS = {} as never;\n',
  // `lagerFrei` liefert eine Map je Artikel — ein Feld hätte die Startseite als „nicht geladen“ gemeldet.
  materials: 'export const LOW_STOCK_THRESHOLD = 5;\n' +
    'export const lagerFrei = () => A(D.lagerStaende);\n' +
    /*
      SEIT 18.10.2026 holen Lager und „Material anfordern“ vom Server: eine
      Seite mit Gesamtzahl, die Zahl des Katalogs, eine Suche und ein Kanal,
      der Änderungen meldet. Als Liste oder NOOP geraten, stürzte die Seite
      ab (`zeilen` von einer Liste, ein Versprechen als Aufräumfunktion).
    */
    'export const katalogSeite = () => A({ zeilen: D.materialien, gesamt: D.materialien.length });\n' +
    'export const katalogAnzahl = () => A(D.materialien.length);\n' +
    'export const sucheKatalog = () => A(D.materialien);\n' +
    'export const katalogBeobachten = () => () => {};\n' +
    /*
      SEIT 15.11.2026 rechnet die Datenbank die Lagerliste (`lager_liste`):
      die gezeigte Seite und die Zahlen über alle. Hier dieselbe Form aus den
      Beispielartikeln — als Liste geraten, stünde das Lager leer.
    */
    'export const lagerListe = (f) => {\n' +
    '  const q = (f.begriff ?? \'\').trim().toLowerCase();\n' +
    '  const alle = D.materialien.filter((m) => m.lagerartikel !== false).map((m) => ({ ...m, reserved: D.lagerStaende.get(m.id)?.zugesagt ?? 0, geplant: 0, free: D.lagerStaende.get(m.id)?.frei ?? 0 })).filter((m) => !f.nur || f.nur.includes(m.id));\n' +
    '  const treffer = alle.filter((m) => !q || [m.name, m.category, m.articleNumber].some((v) => (v ?? \'\').toLowerCase().includes(q)));\n' +
    '  return A({ zeilen: treffer.slice(0, f.anzahl), treffer: treffer.length, imLager: alle.length, knapp: 0, knappBestand: 0, fehlt: 0, reserviert: 0, ...D.lagerZahlen, warengruppen: [] });\n' +
    '};\n' +
    'export const lagerBeobachten = () => () => {};\n',
  // Was von einem Artikel noch kommt (Dialog „Wareneingang“): als NOOP stand dort „Offene Bestellungen nicht geladen“ (Paket 16).
  einkauf: 'export const lieferungenFuerArtikel = (_firma: string, materialId: string) => A(D.lieferungenFuer(materialId));\n' +
    'export const GELIEFERT_ZURUECK_TAGE = 14;\n',
  materialOrders:
    "export const ORDER_STATUS_FLOW = ['Offen', 'In Bearbeitung', 'Abholbereit', 'Erledigt'] as const;\n" +
    /*
      „Laufend“ seit 15.11.2026 aus der Datenbank (`anforderungen_laufend`):
      je Gruppe Zahl und erste Zeilen, dazu ein Kanal, der Änderungen meldet
      (eine Aufräumfunktion, kein Versprechen).
    */
    'export const anforderungenLaufend = (f: { anzahl: Record<string, number> }) => {\n' +
    "  const offen = (D.bestellungen as Array<{ status: string; projectNumber?: string; transactionType?: string }>).filter((o) => o.transactionType !== 'return' && ['Offen', 'In Bearbeitung', 'Abholbereit'].includes(o.status));\n" +
    "  return A({ gruppen: ['Offen', 'In Bearbeitung', 'Abholbereit'].map((status) => { const z = offen.filter((o) => o.status === status); return { status, anzahl: z.length, zeilen: z.slice(0, f.anzahl[status] ?? 20) }; }),\n" +
    '    projekte: [...new Set(offen.map((o) => o.projectNumber).filter(Boolean))], zuBestellen: 0 });\n' +
    '};\n' +
    'export const anforderungenBeobachten = () => () => {};\n' +
    // „Zuletzt angefordert“ (Paket 29) über alle eigenen: je Artikel die jüngste, der Baustelle oder der letzten Tage.
    'export const zuletztAngefordert = (nr: string, tage: number, anzahl: number) => {\n' +
    "  const alle = (D.bestellungen as unknown as Array<{ transactionType?: string; materialId?: string; projectNumber?: string; quantity: number; createdAt: number }>).filter((o) => o.transactionType === 'order' && o.materialId).sort((a, b) => b.createdAt - a.createdAt);\n" +
    '  const derBaustelle = nr ? alle.filter((o) => o.projectNumber === nr) : [];\n' +
    '  const quelle = derBaustelle.length ? derBaustelle : alle.filter((o) => o.createdAt >= Date.now() - tage * 864e5);\n' +
    '  const je = [...new Map([...quelle].reverse().map((o) => [o.materialId, o])).values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, anzahl);\n' +
    '  return A({ fuerBaustelle: derBaustelle.length > 0, artikel: je.map((o) => ({ materialId: o.materialId!, menge: o.quantity, am: o.createdAt })) });\n' +
    '};\n',
  projects:
    /* Die Baustellenliste seit 15.11.2026 aus der Datenbank (`baustellen_liste`): je Gruppe Zahl und erste Zeilen. */
    'export const baustellenListe = (f: { anzahl: Record<string, number>; teilenAb?: number }) => {\n' +
    '  const alle = D.baustellen as Array<{ status?: string; projectNumber: string; projectManagers?: string[] }>;\n' +
    "  const status = [...new Set(alle.map((p) => p.status || 'Ohne Status'))];\n" +
    // Geteilt wie `baustellen_liste` — ohne Budgetstand, den es in der Vorschau nicht gibt.
    "  const g = (st: string, teil?: string) => { const z = alle.filter((p) => (p.status || 'Ohne Status') === st && (!teil || (p.projectManagers?.length ? 'plan' : 'braucht') === teil)); const k = teil ? st + ':' + teil : st; return z.length ? [{ status: st, ...(teil ? { teil } : {}), anzahl: z.length, zeilen: z.slice(0, f.anzahl[k] ?? 20) }] : []; };\n" +
    "  return A({ gruppen: status.flatMap((st) => st === 'Aktiv' && f.teilenAb != null ? [...g(st, 'braucht'), ...g(st, 'plan')] : g(st)),\n" +
    "    aktiv: alle.filter((p) => p.status === 'Aktiv').length, ende: 0, gesamt: alle.length, neuesteNummern: alle.map((p) => p.projectNumber) });\n" +
    '};\n' +
    'export const baustellenBudgetLage = () => A({ ueber: 0, nah: 0, nummern: [] });\n' +
    /*
      SEIT PAKET 29 (P-3, L-6) kommen Zahlen, Auswahl und „Noch einzuplanen“
      aus der Datenbank: hier dieselben Regeln über die Beispiele, begrenzt wie
      dort — sonst zeigte der gewachsene Bestand tausende Zeilen, die es in der
      App nicht mehr gibt.
    */
    "type P = { id: string; projectNumber: string; customerName?: string; bezeichnung?: string; status?: string; endDate?: string; projectManagers?: string[] };\n" +
    'const PROJEKTE = D.baustellen as unknown as P[];\n' +
    "export const listActiveProjects = (_c: string, max = 50) => A(PROJEKTE.filter((p) => p.status === 'Aktiv' || p.status === 'Pausiert').slice(0, max));\n" +
    'export const listProjectsByNumbers = (_c: string, nummern: string[]) => { const n = new Set(nummern); return A(PROJEKTE.filter((p) => n.has(p.projectNumber))); };\n' +
    'const TEIL = (z: P[], je: number) => ({ anzahl: z.length, zeilen: z.slice(0, je) });\n' +
    'export const startseiteBaustellen = (heute: string, je: number) => {\n' +
    "  const aktiv = PROJEKTE.filter((p) => p.status === 'Aktiv');\n" +
    "  return A({ aktiv: aktiv.length, ende: TEIL(aktiv.filter((p) => p.endDate && p.endDate < heute).sort((a, b) => a.endDate!.localeCompare(b.endDate!)), je), ohneLeitung: TEIL(aktiv.filter((p) => !p.projectManagers?.length), je) });\n" +
    '};\n' +
    'export const startseiteBudget = () => A({ ueber: 0, nah: 0, zeilen: [] });\n' +
    'export const baustellenOhneEinsatzImZeitraum = (von: string, bis: string, suche: string, anzahl: number) => {\n' +
    '  const mit = new Set((D.einsaetze as Array<{ date: string; projectNumber: string }>).filter((e) => e.date >= von && e.date <= bis).map((e) => e.projectNumber));\n' +
    "  const offen = PROJEKTE.filter((p) => p.status === 'Aktiv' && !mit.has(p.projectNumber)).sort((a, b) => (a.customerName ?? '').localeCompare(b.customerName ?? '', 'de'));\n" +
    "  const woerter = suche.toLowerCase().split(/\\s+/).filter(Boolean);\n" +
    "  const treffer = offen.filter((p) => woerter.every((w) => [p.customerName, p.projectNumber, p.bezeichnung].join(' ').toLowerCase().includes(w)));\n" +
    '  return A({ gesamt: offen.length, treffer: treffer.length, zeilen: treffer.slice(0, anzahl) });\n' +
    '};\n' +
    'export const baustellenBeobachten = () => () => {};\n' +
    /*
      Der vereinbarte Umfang (A-10), nur für die gefragten Baustellen: mit `*`
      kamen Baustellen statt Angeboten zurück, und Handwerksschein und „Meine
      Baustellen“ stürzten ab („reading 'filter'“, 25.12.2026).
    */
    'export const listLeistungsumfang = (ids: string[]) => A(D.leistungsumfang.filter((u) => ids.includes(u.projekt)));\n',
  /* Die offenen Forderungen der Startseite (Edge Function seit 15.11.2026): dieselbe Regel über die Beispielrechnungen. */
  forderungen:
    "import { forderungsStand } from '@shared/forderungen';\n" +
    "export const startseiteForderungen = (heute: string) => A(forderungsStand((D.rechnungen as never[]).filter((r: { paymentStatus?: string }) => ['Offen', 'Überfällig', 'Teilbezahlt'].includes(r.paymentStatus ?? '')), heute, undefined, 3));\n",
  quelle: 'export const nutztPostgres = () => false;\n',
  // Die Akte einer fremden Person (N-D-2): gesucht wird nach der Kennung aus der Adresse.
  users: 'export const getUserByUid = (_firma: string, uid: string) => A(D.benutzer.find((b) => b.uid === uid) ?? null);\n',
  // Eine reine Prüfung, kein Abruf: als NOOP war jede Freigabe „offen“.
  support: 'export const istOffen = (f: { widerrufenAm?: number | null; giltBis: number }, jetzt = Date.now()) => !f.widerrufenAm && f.giltBis > jetzt;\n',
  // Ein Abo gibt eine Aufräumfunktion zurück: als NOOP warnte React bei „Mein Fahrzeug“ (Paket 8).
  lagerorte: 'export const bestandBeobachten = () => () => {};\n',
  liegenschaften: 'export const getLiegenschaft = (_firma: string, id: string) => A(D.liegenschaften.find((l) => l.id === id) ?? null);\n',
  /*
    DER AUFTRAGSEINGANG (Paket 8): je Stand eine Seite, die Akte nach
    Kennung, die Zählung aus denselben Zeilen. Vorher stand die Liste leer
    und die Akte zeigte nur „nicht angegeben“.
  */
  auftragseingaenge:
    'export const listEingaenge = (_firma: string, o: { stand: string }) => A({ zeilen: D.eingaenge.filter((e) => e.stand === o.stand), weiter: null });\n' +
    'export const getEingang = (_firma: string, id: string) => A(D.eingaenge.find((e) => e.id === id) ?? null);\n' +
    'export const getEingangZu = () => A(null);\n' +
    "export const zaehleOffeneEingaenge = () => { const offen = D.eingaenge.filter((e) => e.stand === 'offen'); return A({ offen: offen.length, dringend: offen.filter((e) => e.dringlichkeit === 'dringend').length, notfall: offen.filter((e) => e.dringlichkeit === 'notfall').length }); };\n",
  monatsbilanzen: "export const monatVon = (d: string) => d.slice(0, 7);\n",
  zeitfelder: 'export const gemerkterFeldsatz = () => null;\n',
  // Ohne Wartende der Stand vom Server — gefiltert wie im Vorbild, sonst zeigte die Zeiterfassung die Buchungen aller.
  wartendeZeiten: 'export const mitWartenden = (server: Array<{ id: string; userId: string; date: string }>, _w: unknown, uid: string, imFenster: (d: string) => boolean, ohne?: string) =>\n' +
    '  server.filter((e) => e.id !== ohne && e.userId === uid && imFenster(e.date));\n',
  prefs:
    'const P = {} as never;\nexport const getPrefs = () => A(P);\nexport const subscribePrefs = SUB(P);\n',
  // Formen, die die Heuristik falsch raten wuerde (Prueflauf 25.09.2026, C11).
  workSheets: 'export const vorbereiten = () => A({ zeiten: [], material: [] });\n' +
    'export const listWorkSheetsByIds = () => A([]);\n',
  /*
    EIN SCHLÜSSEL JE MODUL: stand `invoices` zweimal da, galt nur der zweite —
    `scheineAufRechnung` fehlte, und Startseite, Scheinliste und Rechnungen
    bekamen in der Vorschau `undefined` statt einer Liste (K4, 13.10.2026).
    Die Scheinliste fragt fürs Büro, welche Scheine schon verrechnet sind.
  */
  invoices:
    'export const scheineAufRechnung = () => A([]);\n' +
    // „Nicht verrechnet“ über alle Scheine (P3): eine Liste, kein `undefined`.
    'export const scheineUnverrechnet = () => A([]);\n' +
    'export const sucheRechnungen = () => A([]);\n' +
    "export const nextInvoiceNumber = () => 'RE-2026-0234';\n" +
    'export const isInvoiceNumberTaken = () => false;\n',
  konten: 'export const buchungskonten = () => A([]);\n',
  // Ein Abo gibt eine Aufräumfunktion zurück, kein Versprechen — sonst wirft React beim Verlassen der Seite.
  nachrichten: 'export const abonniereNachrichtenStand = () => () => {};\n' +
    // Synchron, nicht als Versprechen: der Verlauf mischt die Vorgemerkten sofort ein.
    'export const vorgemerkteNachrichten = () => [];\n' +
    "export const eimerFuer = (privat: boolean) => (privat ? 'nachrichten-privat' : 'nachrichten');\n" +
    // Die sechs Reaktionen (E77) sind Werte, keine Abfragen — als Fehlerklasse (Großbuchstabe) stürzte das Gespräch ab.
    "export const REAKTIONEN = ['👍', '❤️', '😆', '😮', '😢', '🙏'] as const;\n" +
    "export const REAKTION_NAME = { '👍': 'Daumen hoch', '❤️': 'Herz', '😆': 'Lachen', '😮': 'Staunen', '😢': 'Traurig', '🙏': 'Danke' } as const;\n",
  /*
    Seit E66 lädt der Timer-Stand im Layout auf jeder Seite. `zeitsitzungenLaden`
    passt auf kein Namensmuster und bekäme `undefined` — `sitzungen.find` warf,
    und jede Seite der Vorschau blieb weiß. Ohne laufenden Arbeitstag: leer.
  */
  // E68: ohne eigene Wahl die Vorgabe der Rolle — `lade…` bekäme sonst eine Liste statt `null`.
  startseiteWahl:
    'export const ladeStartseiteWahl = () => A(null);\n',
  zeitsitzungen:
    'export const zeitsitzungenLaden = () => A([]);\n' +
    'export const letzterTimerEntwurf = () => undefined;\n' +
    'export const timerMerken = () => {};\n',
  // Die Grenzprüfung liest die Geburtsdaten als Map je Person; ein Feld liess
  // die Karte „Arbeitszeitgrenzen“ in der Vorschau mit einem Fehler stehen.
  arbeitszeitGrenzen: 'export const listGeburtsdaten = () => A(new Map<string, string>());\n' +
    // Einer Person ist eines hinterlegt: `lade…`/`get…` gäbe sonst eine leere Liste, und die Akte zeigte weder das eine noch das andere.
    "export const getGeburtsdatum = (_firma: string, uid: string) => A(uid === 'u1' ? '1990-05-04' : null);\n",
  // Das Kalender-Abo (02.10.2026): eingerichtet, damit die Karte ihren Normalfall zeigt.
  assignments:
    'export const kalenderAboStand = () => A(D.kalenderAbo);\n' +
    "export const kalenderAboAnlegen = () => A('Beispiel-Schluessel');\n",
  // Seit B1 (29.09.2026) nicht mehr am Betrieb und am Artikel.
  kosten:
    'export const kostensaetze = () => A({ fach: 46, helper: 31 });\n' +
    'export const einkaufspreise = () => A(new Map<string, number>());\n',
};

const KOPF = `import * as D from '../daten';
/* JEDER AUFRUF WIRD GEZÄHLT (L11): \`window.__datenaufrufe\` sagt der
   Leistungsprüfung (tests/links/leistung.spec.ts), wie viele Abfragen und Abos
   eine Seite stellt — und ob es mit dem Bestand mehr werden. Der Name kommt
   aus dem Aufrufstapel; er dient nur der Meldung. */
const ZAEHLEN = (art) => {
  const g = globalThis as unknown as { __datenaufrufe?: Record<string, number> };
  const z = (g.__datenaufrufe ??= {});
  const zeile = (new Error().stack ?? '').split('\\n')[3] ?? '';
  const name = /at (?:Object\\.)?([\\w$]+)/.exec(zeile)?.[1] ?? '?';
  z.gesamt = (z.gesamt ?? 0) + 1;
  z[art] = (z[art] ?? 0) + 1;
  z[art + ':' + name] = (z[art + ':' + name] ?? 0) + 1;
};
const A = <T,>(v: T) => (ZAEHLEN('abfrage'), Promise.resolve(v));
const NOOP = () => (ZAEHLEN('schreiben'), Promise.resolve(undefined as never));
/* Der Daten-Rueckruf ist in jeder Abo-Signatur dieses Projekts das ERSTE
   Funktionsargument (danach kommt onError). Damit sind die Stubs unabhaengig
   davon, an welcher Stelle er steht. */
const SUB = (daten) => (...args) => {
  ZAEHLEN('abo');
  const cb = args.find((a) => typeof a === 'function');
  setTimeout(() => cb?.(daten), 0);
  return () => {};
};
void A; void NOOP; void SUB; void D;
`;

const quelle = join(wurzel, 'src', 'lib', 'db');
let n = 0;
/* Auch `pg/`: einzelne Ansichten importieren `@/lib/db/pg/...` direkt (etwa
   das Ausgangsfach im Layout). Der Rueckruf-Kopf importiert `../daten`; fuer
   den Unterordner wird der Pfad angepasst. */
const ORDNER = ['', 'pg'];
for (const unter of ORDNER) {
  const von = join(quelle, unter);
  if (!existsSync(von)) continue;
  mkdirSync(join(ziel, unter), { recursive: true });
  for (const datei of readdirSync(von).filter((f) => f.endsWith('.ts'))) {
  const name = basename(datei, '.ts');
  const text = readFileSync(join(von, datei), 'utf8');

  const namen = [
    ...text.matchAll(/export (?:async )?function ([A-Za-z0-9_]+)/g),
    ...text.matchAll(/export const ([A-Za-z0-9_]+)/g),
  ].map((m) => m[1]);
  const klassen = [...text.matchAll(/export class ([A-Za-z0-9_]+)/g)].map((m) => m[1]);
  // `export { a, b } from '…'` — aber nicht `export type { … }`.
  const weiter = [];
  for (const m of text.matchAll(/export\s*\{([^}]*)\}\s*from/g)) {
    if (/export\s+type\s*\{/.test(text.slice(Math.max(0, m.index - 8), m.index + m[0].length))) continue;
    for (const teil of m[1].split(',')) {
      const t = teil.trim().split(' as ').pop().trim();
      if (/^[A-Za-z0-9_]+$/.test(t)) weiter.push(t);
    }
  }

  const fest = FEST[name] ?? '';
  const schon = new Set([...fest.matchAll(/export const ([A-Za-z0-9_]+)/g)].map((m) => m[1]));
  const daten = DATEN[name] ?? {};
  let rumpf = fest;

  for (const k of new Set(klassen)) {
    rumpf += `export class ${k} extends Error {}\n`;
    schon.add(k);
  }
  for (const x of new Set([...namen, ...weiter])) {
    if (schon.has(x)) continue;
    const wert = daten[x] ?? daten['*'] ?? '[]';
    // Auch `beobachte…` (L5, L9) ist ein Abo: es gibt eine Aufräumfunktion zurück, kein Versprechen.
    if (x.startsWith('subscribe') || x.startsWith('beobachte')) rumpf += `export const ${x} = SUB(${wert});\n`;
    // Was in DATEN ausdrücklich steht, gilt auch ohne passenden Namensanfang (etwa `stundenDerBaustellen`).
    else if (Object.hasOwn(daten, x) || /^(list|get|find|search|lade|auszug|eintraege|bilanz)/.test(x))
      rumpf += `export const ${x} = () => A(${wert});\n`;
    else if (x[0] === x[0].toUpperCase()) rumpf += `export class ${x} extends Error {}\n`;
    else rumpf += `export const ${x} = NOOP;\n`;
  }
  const kopf = unter ? KOPF.replace("'../daten'", "'../../daten'") : KOPF;
  writeFileSync(join(ziel, unter, `${name}.ts`), kopf + rumpf);
  n++;
  }
}
/* Handgeschriebene Stubs unter `fest/` legen sich ueber die erzeugten: dort
   liegt, was sich aus dem Namen nicht ableiten laesst (Ausgangsfach,
   Katalogimport). */
const fest = join(hier, 'fest');
if (existsSync(fest)) cpSync(fest, ziel, { recursive: true });
console.log(`Vorschau: ${n} Ersatzmodule erzeugt.`);
