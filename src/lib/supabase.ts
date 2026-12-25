/**
 * Der Supabase-Client.
 *
 * Gegenstück zu `src/lib/firebase.ts`. Solange der Umzug läuft, stehen beide
 * nebeneinander: die Ansichten sprechen weiter mit der Datenschicht, und die
 * Datenschicht sucht sich modulweise aus, wohin sie greift.
 *
 * ERST BEIM ERSTEN GEBRAUCH, nicht beim Import. Ein Modul, das schon beim
 * Laden nach Zugangsdaten verlangt, reisst jeden Test mit, der auch nur einen
 * Typ aus seiner Nachbarschaft braucht — und zwingt dazu, überall Umgebungs-
 * variablen zu setzen, wo gar keine Verbindung aufgebaut wird.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { fetchMitFrist } from './netzFrist';
import { abweisungMelden } from './abweisung';
import { schreibenMelden } from './db/schreibt';

let gemerkt: SupabaseClient | null = null;

/**
 * OB DIE SITZUNG DEN BROWSER ÜBERLEBT — die Entsprechung zu Firebases
 * `browserLocalPersistence` gegen `browserSessionPersistence`.
 *
 * Auf einem geteilten Baustellen-Tablet soll sie mit dem Browser enden; auf
 * dem eigenen Telefon nicht. Supabase kennt diese Wahl nicht beim Anmelden,
 * sondern nur beim Erzeugen des Clients — deshalb entscheidet hier ein
 * Adapter bei JEDEM Zugriff neu, wohin geschrieben wird.
 *
 * Der Merker selbst liegt im `localStorage`, denn er muss den Neustart
 * überleben: sonst läge die Sitzung im `sessionStorage` und der Adapter
 * suchte sie beim nächsten Start im `localStorage`.
 */
const MERKER = 'senklot.sitzungMerken';

export function merkenSetzen(merken: boolean): void {
  try {
    localStorage.setItem(MERKER, merken ? 'ja' : 'nein');
  } catch {
    /* privates Fenster: dann eben die Vorgabe */
  }
}

function zielSpeicher(): Storage {
  try {
    return localStorage.getItem(MERKER) === 'nein' ? sessionStorage : localStorage;
  } catch {
    /*
      Blockierte Website-Daten. `sessionStorage` ist hier die sichere Seite:
      schlimmstenfalls muss man sich nach dem Schliessen neu anmelden — die
      andere Richtung hiesse, eine Sitzung dort zu lassen, wo sie nicht
      hingehört.
    */
    return sessionStorage;
  }
}

/**
 * OHNE NETZ GILT DIE ABGELEGTE SITZUNG WEITER (P-8, 24.12.2026).
 *
 * Das Zugangstoken läuft nach einer Stunde ab. Öffnete ein Monteur die App
 * danach im Keller neu, versuchte supabase-js 25 Sekunden lang zu erneuern und
 * meldete dann „niemand angemeldet“ — die Anmeldemaske, an der ohne Netz
 * nichts geht. Abfragen gingen danach ohne Anmeldung hinaus und kamen leer
 * zurück, sobald der Empfang wieder da war.
 *
 * Solange der Dienst nicht erreichbar ist, bekommt supabase-js die Sitzung
 * deshalb mit einem späteren Ablauf vorgelegt. Abgelegt wird das nie, und es
 * öffnet nichts: der Server prüft das Token selbst. Weist er die Sitzung ab,
 * räumt supabase-js sie wie bisher weg.
 */
const PAUSE_MS = 60_000; // so lange wiederholt supabase-js einen gescheiterten Versuch ohnehin nicht
let zuletztGescheitert = -Infinity;
let zuletztGeantwortet = -Infinity;

function ablaufAufschieben(schluessel: string, roh: string | null): string | null {
  const jetzt = Date.now();
  // `onLine === false` allein genügt nicht: manche Rechner melden es fälschlich. Hat der Server gerade geantwortet, stimmt es nicht.
  const ohneNetz = jetzt - zuletztGescheitert < PAUSE_MS
    || (navigator.onLine === false && jetzt - zuletztGeantwortet > PAUSE_MS);
  if (!roh || !ohneNetz || !schluessel.endsWith('-auth-token')) return roh;
  const sitzung = JSON.parse(roh) as { expires_at?: number };
  const spaeter = Math.floor(jetzt / 1000) + 180; // knapp über der Schwelle, ab der supabase-js erneuert; bei jedem Lesen neu
  return (sitzung.expires_at ?? spaeter) < spaeter ? JSON.stringify({ ...sitzung, expires_at: spaeter }) : roh;
}

/** `fetch`, das sich merkt, ob der Server antwortet — für `ablaufAufschieben`. */
function erreichbarkeitMerken(basis: typeof fetch): typeof fetch {
  return async (eingabe, init) => {
    try {
      const antwort = await basis(eingabe, init);
      zuletztGeantwortet = Date.now();
      return antwort;
    } catch (e) {
      if (String(eingabe).includes('grant_type=refresh_token')) zuletztGescheitert = Date.now();
      throw e;
    }
  };
}

/** Der Adapter, den supabase-js für die Sitzung benutzt. */
const sitzungsSpeicher = {
  getItem: (schluessel: string) => {
    try { return ablaufAufschieben(schluessel, zielSpeicher().getItem(schluessel)); } catch { return null; }
  },
  setItem: (schluessel: string, wert: string) => {
    try { zielSpeicher().setItem(schluessel, wert); } catch { /* egal */ }
  },
  removeItem: (schluessel: string) => {
    try { zielSpeicher().removeItem(schluessel); } catch { /* egal */ }
  },
};

/**
 * Liegt auf diesem Gerät eine Sitzung? Ohne Netz und ohne den Client zu
 * bauen — für Vorgriffe beim Start, die ohne Anmeldung nur Daten kosteten.
 * Den Schlüssel bildet supabase-js als `sb-<Projekt>-auth-token`.
 */
export function sitzungVermutlich(): boolean {
  try {
    const s = zielSpeicher();
    for (let i = 0; i < s.length; i += 1) {
      const k = s.key(i);
      if (k?.startsWith('sb-') && k.endsWith('-auth-token')) return true;
    }
  } catch {
    /* Blockierte Website-Daten: dann eben kein Vorgriff. */
  }
  return false;
}

export function supabaseClient(): SupabaseClient {
  if (gemerkt) return gemerkt;

  const url = import.meta.env.VITE_SUPABASE_URL;
  const schluessel = import.meta.env.VITE_SUPABASE_ANON_KEY;

  if (!url || !schluessel) {
    // Sichtbarer Fehler statt stillem Abbruch: eine App, die sich ohne
    // Zugangsdaten startet und erst beim ersten Speichern scheitert, kostet
    // mehr Zeit als eine, die gleich sagt, was fehlt.
    throw new Error(
      'VITE_SUPABASE_URL und VITE_SUPABASE_ANON_KEY fehlen — siehe docs/DEPLOYMENT.md',
    );
  }

  gemerkt = createClient(url, schluessel, {
    /*
      JEDER ZUGRIFF ÜBER DIESES FETCH — Datenbank, Dateiablage, Anmeldedienst.
      Lesen und die Erneuerung der Sitzung enden bei Stillstand, statt die
      App endlos warten zu lassen; Schreiben bleibt unberührt (`netzFrist.ts`).
    */
    // Abgewiesene Antworten der Datenbank stoßen die Frage „lebt die Sitzung noch?“ an (S-6, `abweisung.ts`).
    // Geglückte schreibende Funktionsaufrufe lassen die Live-Listen abgleichen (L-7, `db/schreibt.ts`).
    global: { fetch: erreichbarkeitMerken(schreibenMelden(abweisungMelden(fetchMitFrist()))) },
    auth: {
      // Die Sitzung überlebt den Neustart der App — wie bei Firebase Auth.
      // WO sie liegt, entscheidet `sitzungsSpeicher` bei jedem Zugriff neu.
      persistSession: true,
      autoRefreshToken: true,
      storage: sitzungsSpeicher,
      /*
        DIE SITZUNG AUS DER ADRESSZEILE HOLEN. Der Link, mit dem jemand sein
        Passwort setzt, trägt das Token im Fragment. Ohne das hier landete er
        auf der Anmeldemaske und könnte nichts setzen.
      */
      detectSessionInUrl: true,
    },
  });
  return gemerkt;
}

/**
 * EIN ZWEITER CLIENT, DER NICHTS MERKT — nur, um ein Passwort zu prüfen.
 *
 * Mit dem Haupt-Client angemeldet, ersetzte die Prüfung die laufende Sitzung
 * und löste überall „angemeldet" aus. Dieser hier legt nichts ab, frischt
 * nichts auf und liest keine Adresse — er lebt für eine Anfrage.
 */
export function pruefClient(): SupabaseClient {
  return createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY, {
    global: { fetch: fetchMitFrist() },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'senklot.passwortpruefung',
    },
  });
}

/**
 * EIN CLIENT MIT EINEM FESTEN TOKEN — für genau eine Frage über eine Sitzung,
 * die der Haupt-Client gerade verwirft (S-6, Durchsicht 23.11.2026).
 *
 * Stellt der Anmeldedienst fest, dass die Sitzung beendet ist, räumt
 * supabase-js sie sofort weg; danach ginge jede Abfrage ohne Anmeldung
 * hinaus. Die Datenbank prüft aber nur das Token selbst, nicht die Sitzung
 * dahinter — mit dem eben noch gültigen Token sagt `mein_zustand`, ob das
 * Konto deaktiviert wurde. Ohne eigene Anmeldung (`accessToken`), ohne
 * Speicher.
 */
export function clientMitToken(token: string): SupabaseClient {
  return createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY, {
    global: { fetch: fetchMitFrist() },
    accessToken: async () => token,
  });
}
