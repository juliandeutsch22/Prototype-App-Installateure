/**
 * Netzzugriffe, die stillstehen, beenden — statt endlos zu warten.
 *
 * DER GEMELDETE FEHLER (01.11.2026): „Teilweise lädt die App sehr lange bzw.
 * gar nicht mehr — scheinbar willkürlich beim Wechseln der Seiten." Ursache:
 * kein Netzzugriff der App hatte eine Zeitgrenze. Bleibt eine Anfrage auf
 * einer halb toten Verbindung hängen (Telefon kommt aus dem Hintergrund,
 * WLAN wechselt auf Mobilfunk), wartet sie, bis der Browser aufgibt — am
 * Telefon Minuten oder nie. Und sie wartet nicht allein:
 *
 *   - Vor JEDER Abfrage holt supabase-js die Sitzung; ist das Token fast
 *     abgelaufen, erneuert es zuerst. Alle Abfragen warten auf DIESELBE
 *     Erneuerung (`refreshingDeferred`). Steht sie still, steht jede Seite
 *     still, die man danach öffnet.
 *   - Eine Seite, deren Abfrage noch läuft, bekommt beim nächsten Besuch
 *     dieselbe hängende Abfrage zurück (TanStack Query, Live-Listen).
 *
 * WAS HIER GILT — STILLSTAND, NICHT DAUER. Abgebrochen wird nicht nach einer
 * festen Gesamtzeit, sondern wenn nichts mehr kommt: keine Antwort binnen
 * der Frist, oder mitten in der Antwort keine Daten mehr binnen der Frist.
 * Eine große Liste darf so lange laden, wie Daten fließen — das skaliert mit
 * dem Betrieb, eine Gesamtfrist nicht.
 *
 * WAS NIE ABGEBROCHEN WIRD: alles, was schreiben kann (POST, PATCH, PUT,
 * DELETE, Edge Functions, Hochladen). Ein abgebrochener Schreibvorgang ist
 * auf dem Server womöglich schon geschehen; ein zweiter Versuch legte ihn
 * doppelt an. Lesende Datenbankfunktionen gehen zwar per POST, schreiben
 * aber nicht — nur die in `LESENDE_FUNKTIONEN`, und eine Prüfung gegen die
 * Datenbank (`tests/supabase/netzFrist.test.ts`) hält fest, dass jede davon
 * dort als `stable` steht, also gar nicht schreiben KANN. Das Ausgangsfach
 * bricht seine eigenen Vorgänge dagegen selbst ab (`sync/supabaseSender.ts`):
 * jeder davon ist wiederholbar gebaut, ein zweiter Versuch legt nichts doppelt an.
 *
 * DER ABBRUCH ALS NETZFEHLER. Ein Stillstand endet als `TypeError` „Failed to
 * fetch …“, wie ein abgerissenes Netz. Das hat drei Folgen, alle gewollt:
 * postgrest-js wiederholt einen lesenden Abruf über eine frische Verbindung
 * (bis zu dreimal), auth-js wiederholt die Erneuerung des Tokens und behält
 * die Sitzung, und `grundAus` zeigt „Keine Verbindung zum Server“. Bricht
 * dagegen der Aufrufer selbst ab, bleibt es sein `AbortError`.
 */

/** Die Fristen je Art des Zugriffs, in Millisekunden. */
export const FRISTEN = {
  /**
   * Die Erneuerung des Tokens: klein, und der zweite Versuch muss noch
   * innerhalb des Wiederverwendungsfensters des Anmeldedienstes kommen
   * (`refresh_token_reuse_interval`, 10 s): 8 s plus 0,2 s Pause.
   */
  erneuern: { bisAntwort: 8_000, stillstand: 8_000 },
  /** Anmelden mit Passwort oder Code: wer tippt, wartet gern etwas länger. */
  anmelden: { bisAntwort: 30_000, stillstand: 15_000 },
  /** Lesen beim Anmeldedienst (das eigene Konto). */
  authLesen: { bisAntwort: 15_000, stillstand: 15_000 },
  /**
   * DEN RÜCKSETZLINK ANFORDERN (02.11.2026: „lädt nur ewig“). Der
   * Anmeldedienst antwortet erst, wenn der Mailversand die Mail angenommen
   * hat; hängt der Versand (SMTP des Projekts), hing der Knopf ohne Ende.
   * Ein POST, und doch mit Frist: er ändert keine Daten, nur eine Mail geht
   * hinaus. Bricht die App ab, kommt sie im schlimmsten Fall trotzdem an —
   * und ein zweiter Versuch schickt eine zweite, die den ersten Link
   * ersetzt. 30 s lassen einem langsamen Versand reichlich Zeit.
   */
  zuruecksetzen: { bisAntwort: 30_000, stillstand: 15_000 },
  /**
   * Lesen aus Datenbank und Dateiablage. PostgREST antwortet erst, wenn die
   * Abfrage fertig ist; die Datenbank bricht eine Abfrage nach ihrer eigenen
   * Grenze ab (`statement_timeout`, im gehosteten Projekt 8 s für angemeldete
   * Konten). 25 s bis zur Antwort lassen also jeder echten Abfrage Luft und
   * fangen nur die tote Verbindung.
   */
  lesen: { bisAntwort: 25_000, stillstand: 15_000 },
} as const;

export type Zugriffsart = keyof typeof FRISTEN;

/**
 * Datenbankfunktionen, die nur lesen — und deshalb wie ein GET behandelt
 * werden. Jede steht in der Datenbank als `stable`; die Prüfung gegen die
 * Datenbank verlangt außerdem, dass jede `stable`-Funktion, die die App
 * aufruft, hier steht, damit keine neue still ohne Frist bleibt.
 */
/** Edge Functions, die nur lesen — geprüft in `tests/unit/netzFristEdge.test.ts` (kein schreibender Aufruf im Quelltext). */
export const LESENDE_EDGE_FUNCTIONS: ReadonlySet<string> = new Set(['startseite-forderungen']);

export const LESENDE_FUNKTIONEN: ReadonlySet<string> = new Set([
  // Paket 25: bei welchen beim Abholen die Menge des Artikels zu fragen ist.
  'anforderung_abholen_fragen',
  'anforderungen_laufend',
  'angebot_links_neu_angenommen',
  'angebot_links_stand',
  'angebot_widerrufe_offen',
  // A-16 (Durchsicht 23.11.2026): offene Angebote zum Nachfassen.
  'angebote_offen_stand',
  // N-P-3 (Durchsicht 23.11.2026): fragt nur, ob die Sitzung angemeldet ist.
  'angemeldet_pruefen',
  'annahme_agb_datei',
  'arbeitszeit_vorlauf',
  'artikel_vergleich',
  'artikel_verwendung',
  'arztbesuch_vorschlag',
  'ausgegebenes_material',
  'ausgegebenes_material_gesamt',
  'austritt_folgen',
  'auszug_teil',
  'baustelle_abschluss_lage',
  // A-10 (Durchsicht 23.11.2026): der vereinbarte Umfang ohne Preise.
  'baustelle_leistungsumfang',
  'baustelle_materialstand',
  'baustelle_ruecktrittsfrist',
  'baustelle_verwendung',
  // Paket 29: das Auswahlfeld (zugeteilte und zuletzt gebuchte zuerst).
  'baustellen_auswahl',
  'baustellen_budget_lage',
  'baustellen_einsatzlage',
  'baustellen_liste',
  'baustellen_ohne_einsatz',
  // Paket 29: „Noch einzuplanen“ der Woche.
  'baustellen_ohne_einsatz_zeitraum',
  'baustellen_stunden',
  'befehl_stand',
  // M-9 (Paket 25): die Bestellungen beim Großhändler.
  'bestellung_laden',
  'bestellungen_liste',
  'bestellvorschlaege',
  // E-B16 (Paket 25): was im Fahrzeug fehlt.
  'bestueckung_lage',
  'buchungstage_je_person',
  'einsatz_tage',
  // E-B11 (Paket 25): die Zähllisten des eigenen Fahrzeugs.
  'fahrzeug_zaehllisten',
  'fehlerprotokoll_plattform',
  'inventur_laden',
  'inventur_listen',
  'inventur_vorschau',
  'katalog_nach_namen',
  'katalog_nummern_suche',
  'katalog_suchen',
  'kennzeichen_aus_buchungen',
  'kollegen',
  'kontoauszug_fruehere',
  'kontoauszug_schon_verbucht',
  'kunden_zusammenfuehren_vorschau',
  'lager_frei',
  'lager_knapp',
  'lager_liste',
  'lieferant_vorschlag',
  'lieferant_vorschlag_grund',
  'liegenschaften_suche',
  'mahnkosten_offen',
  'materialdeckung',
  // P-8 (Durchsicht 23.11.2026): bis wohin die eigenen Einsätze am Gerät liegen.
  'mein_naechster_arbeitstag',
  'mein_zustand',
  'mein_zweiter_faktor',
  // P-2 (Durchsicht 23.11.2026): die eigene Abwesenheit, ohne Schalter, bis 400 Tage.
  'meine_abwesenheit',
  'monatsbilanzen_alle',
  'nachricht_meldung_erreicht_jemanden',
  'nachricht_meldungen',
  'nachricht_meldungen_offen',
  'nachrichten_baustelle_stand',
  'nachrichten_kanal',
  'nachrichten_postfach',
  'nachrichten_selbstexport',
  'nachrichten_ungelesen',
  'nachrichten_verlauf',
  'naechste_kundennummer',
  'naechste_nummern',
  'naechste_nummern_vorschau',
  'notzugang_meldungen',
  'offene_lieferantenartikel',
  'offene_posten',
  'person_auskunft',
  'plattform_betrieb_protokoll',
  'plattform_betriebe',
  'plattform_geloeschte_betriebe',
  'plattform_leitung_mit_zweitem_faktor',
  'plattform_leitungskonten',
  'preisspruenge',
  'preisverlauf',
  'rechnungen_des_kunden',
  'rechnungen_des_kunden_offen',
  'rechnungen_des_kunden_zahl',
  'rechtstexte_aktuell',
  'retoure_rahmen',
  // G-10 (Paket 24): Rückgaben auf schon verrechnete Ware.
  'rueckgaben_nach_rechnung',
  'ruest_angefordert',
  // E-F5: welche Baustellen auf eine Sammelrechnung können, und die Sammelrechnungen einer Baustelle.
  'sammelrechnung_auswahl',
  'sammelrechnungen_der_baustellen',
  'schein_einkaufspreise',
  'schein_loeschbar',
  // M-6 (Paket 25): offene Verbrauchsentscheidungen.
  'schein_verbrauch_offen',
  'schein_verbrauch_vorschlag',
  'schein_verrechnung',
  'scheine_neu',
  'scheine_ohne_buchung',
  'scheine_unverrechnet',
  'scheine_unverrechnet_baustellen',
  'scheine_unverrechnet_stand',
  'scheine_verrechnet',
  'schlussrechnungen_ohne_abzug',
  // Paket 29: Zahlen der Startseite über alle Baustellen; eigene letzte Artikel.
  'startseite_baustellen',
  'startseite_budget',
  'suche_auftragseingaenge',
  'suche_customers',
  'suche_invoices',
  'suche_material_orders',
  'suche_projects',
  'suche_quotes',
  'suche_wartungen',
  'suche_work_sheets',
  'support_bereiche',
  'unverrechnete_stunden',
  'urlaub_teile',
  'urlaubstage_je_person',
  'verarbeiter_aenderungen',
  // M-5 (Paket 25): die Vorschau zu „Verkaufspreise nachziehen“.
  'verkaufspreise_abweichend',
  'wartung_erledigt_vorschlaege',
  'wartungen_faellig_stand',
  'wochenplan_abwesend',
  'zeit_abschluss_aenderungen',
  'zeit_monat_stand',
  'zeitkonto_frueher',
  'zeitkonto_monate',
  'zeitkonto_monatsende',
  'zeitkonto_salden',
  'zuletzt_angefordert',
  'zwei_faktor_ohne_faktor',
  'zweiter_faktor_von',
]);

/** Welche Frist gilt für diesen Zugriff — oder keine (`null`)? */
export function zugriffsart(adresse: string, methode: string): Zugriffsart | null {
  let url: URL;
  try {
    url = new URL(adresse);
  } catch {
    return null;
  }
  const pfad = url.pathname;
  const m = methode.toUpperCase();
  if (pfad.endsWith('/auth/v1/token')) {
    return url.searchParams.get('grant_type') === 'refresh_token' ? 'erneuern' : 'anmelden';
  }
  const lesend = m === 'GET' || m === 'HEAD';
  if (pfad.endsWith('/auth/v1/recover') && m === 'POST') return 'zuruecksetzen';
  if (pfad.includes('/auth/v1/')) return lesend ? 'authLesen' : null;
  if (pfad.includes('/rest/v1/rpc/')) {
    const name = pfad.slice(pfad.indexOf('/rest/v1/rpc/') + '/rest/v1/rpc/'.length);
    return lesend || (m === 'POST' && LESENDE_FUNKTIONEN.has(name)) ? 'lesen' : null;
  }
  /*
    SIGNIERTE ADRESSEN UND DATEILISTEN gehen per POST, schreiben aber keine
    Datei: der Speicher rechnet eine Adresse aus bzw. liest ein Verzeichnis.
    Ohne Frist hing so jede Seite, die ein Bild oder einen Beleg zeigt, auf
    einer toten Verbindung wie vor dem 01.11.2026. Das Hochladen
    (`/storage/v1/object/<eimer>/…`) bleibt ohne Frist.
  */
  if (m === 'POST' && (pfad.includes('/storage/v1/object/sign/') || pfad.includes('/storage/v1/object/list/'))) {
    return 'lesen';
  }
  if (pfad.includes('/rest/v1/') || pfad.includes('/storage/v1/')) return lesend ? 'lesen' : null;
  /*
    EINE EDGE FUNCTION, DIE NUR LIEST (Durchsicht 15.11.2026): die Startseite
    holt ihre offenen Forderungen über `startseite-forderungen` statt über die
    Datenbank direkt. Die Function liest nur (mit dem Token der Person) und
    darf deshalb wie jede lesende Abfrage abbrechen — sonst hinge die
    Startseite auf einer toten Verbindung, wo sie bisher eine Frist hatte.
  */
  if (pfad.includes('/functions/v1/') && m === 'POST') {
    const name = pfad.slice(pfad.indexOf('/functions/v1/') + '/functions/v1/'.length);
    return LESENDE_EDGE_FUNCTIONS.has(name) ? 'lesen' : null;
  }
  return null;
}

/** Der Fehler eines stillstehenden Zugriffs — für die Bibliotheken ein Netzfehler. */
export class Stillstand extends TypeError {
  constructor(sekunden: number) {
    super(`Failed to fetch — die Verbindung stand ${sekunden} s still`);
  }
}

/**
 * `fetch` mit Stillstandsfrist für die Zugriffe, die `zugriffsart` kennt;
 * alle anderen gehen unverändert durch.
 */
export function fetchMitFrist(basis: typeof fetch = (...a) => fetch(...a)): typeof fetch {
  return async (eingabe, init) => {
    const adresse = typeof eingabe === 'string' ? eingabe : eingabe instanceof URL ? eingabe.href : eingabe.url;
    const methode = init?.method ?? (eingabe instanceof Request ? eingabe.method : 'GET');
    const art = zugriffsart(adresse, methode);
    if (!art) return basis(eingabe, init);
    const { bisAntwort, stillstand } = FRISTEN[art];

    const steuer = new AbortController();
    const fremd = init?.signal ?? (eingabe instanceof Request ? eingabe.signal : undefined);
    let stand = false;
    // Bricht der Aufrufer ab, ist das SEIN Abbruch — mit seinem Grund, ohne Wiederholung.
    const weiterreichen = () => steuer.abort(fremd?.reason);
    if (fremd?.aborted) steuer.abort(fremd.reason);
    else fremd?.addEventListener('abort', weiterreichen, { once: true });
    let uhr: ReturnType<typeof setTimeout> | undefined;
    const wecken = (ms: number, dann?: () => void) => {
      clearTimeout(uhr);
      uhr = setTimeout(() => {
        stand = true;
        steuer.abort();
        dann?.();
      }, ms);
    };
    const aufraeumen = () => {
      clearTimeout(uhr);
      fremd?.removeEventListener('abort', weiterreichen);
    };

    wecken(bisAntwort);
    let antwort: Response;
    try {
      antwort = await basis(eingabe, { ...init, signal: steuer.signal });
    } catch (e) {
      aufraeumen();
      throw stand ? new Stillstand(Math.round(bisAntwort / 1000)) : e;
    }
    clearTimeout(uhr);
    if (!antwort.body) {
      aufraeumen();
      return antwort;
    }

    /*
      DER RUMPF MIT WÄCHTER: jedes Stück Daten stellt die Uhr neu. Eine
      Antwort, die fließt, läuft beliebig lange; eine, die mittendrin
      stehen bleibt, endet nach `stillstand` mit demselben Netzfehler.
    */
    const leser = antwort.body.getReader();
    let zu = false;
    const rumpf = new ReadableStream<Uint8Array>({
      pull(ziel) {
        return new Promise<void>((fertig) => {
          wecken(stillstand, () => {
            if (zu) return;
            zu = true;
            leser.cancel().catch(() => undefined);
            ziel.error(new Stillstand(Math.round(stillstand / 1000)));
            fertig();
          });
          leser.read().then(
            ({ done, value }) => {
              clearTimeout(uhr);
              if (zu) return fertig();
              if (done) {
                zu = true;
                aufraeumen();
                ziel.close();
              } else {
                ziel.enqueue(value);
              }
              fertig();
            },
            (fehler: unknown) => {
              clearTimeout(uhr);
              if (!zu) {
                zu = true;
                aufraeumen();
                ziel.error(stand ? new Stillstand(Math.round(stillstand / 1000)) : fehler);
              }
              fertig();
            },
          );
        });
      },
      cancel(grund) {
        zu = true;
        aufraeumen();
        return leser.cancel(grund);
      },
    });
    return new Response(rumpf, { status: antwort.status, statusText: antwort.statusText, headers: antwort.headers });
  };
}
