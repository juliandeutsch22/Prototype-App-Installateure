import type { ReactNode } from 'react';
import ProduktMarke from '@/components/ProduktMarke';
import LotZeichnung from '@/components/LotZeichnung';
import RechtLinks from '@/components/RechtLinks';

/**
 * EINE GESTALT FÜR DEN GANZEN WEG IN DIE APP (D4-B12, Durchsicht 23.11.2026).
 *
 * Anmelden, zweiter Faktor, Einrichten, Wiederherstellungscodes und
 * „Willkommen“ sind Schritte EINES Wegs. Bis dahin sahen sie aus wie zwei
 * Programme: die Anmeldung mit Bühne und schmaler Karte, alles danach als
 * breite Seite mit anderem Kopf, anderer Titelgröße und linkem Knopf. Jetzt
 * bleiben Bühne und Karte stehen, und nur das Formular darin wechselt.
 *
 * HIER STEHT DAS PRODUKT UND NICHT DER BETRIEB: vor der Anmeldung ist der
 * Mandant unbekannt (siehe `LoginPage`).
 *
 * DIE BÜHNE AM SCHREIBTISCH (29.10.2026): links eine ruhige Fläche mit Marke
 * und der technischen Zeichnung der Linie, rechts das Formular. Am Handy und
 * Tablet bleibt es bei der Karte — dort zählt, dass das Formular ohne Umweg
 * oben steht.
 */
export default function AnmeldeHuelle({
  titel,
  text,
  children,
  onAbmelden,
  abmeldenFrage,
}: {
  titel: string;
  /** Was jetzt zu tun ist — keine Beschreibung der Seite. */
  text?: ReactNode;
  children: ReactNode;
  /**
   * Der Ausgang auf jeder Zwischenseite (Prüflauf L3): wer auf einem
   * gemeinsamen Gerät mit dem falschen Konto hereinkommt, steht sonst fest.
   * Er verlangt kein Passwort und keinen Code.
   */
  onAbmelden?: () => void;
  abmeldenFrage?: string;
}) {
  return (
    <div className="anmelde-seite hauptflaeche">
      <aside className="anmelde-buehne">
        <div>
          <ProduktMarke hoehe={40} className="text-accent-deep" />
          <p className="anmelde-buehne-ort">Mitarbeiter-Portal</p>
        </div>
        <LotZeichnung motiv="bau" art="buehne" />
        <div>
          <p className="anmelde-buehne-satz font-titel text-3xl font-normal">Vom Anruf bis zur Rechnung.</p>
          <p className="anmelde-buehne-fuss">Alles im Lot, auf der Baustelle und im Büro.</p>
        </div>
      </aside>
      <main className="anmelde-spalte">
        {/* Linie „Lot“: eine Fläche mit Rand, ohne Schatten. */}
        <div className="anmelde-karte">
          {/*
            V10 (13.11.2026): KEIN DUNKLES BAND MEHR ÜBER DEM FORMULAR. Vor der
            Anmeldung gibt es keine App-Navigation, also auch keine dunkle
            Trägerfläche, zu der das Band gehörte. Die Marke steht auf dem
            hellen Blatt wie auf der Bühne daneben; am Schreibtisch trägt sie
            die Bühne, hier entfällt sie dann (`.anmelde-markenband`).
          */}
          <div className="anmelde-markenband px-6 pt-6">
            <ProduktMarke hoehe={32} />
            <p className="mt-1 text-meta text-ink-muted">Mitarbeiter-Portal</p>
          </div>
          <div className="px-6 py-6">
            {/* Serifentitel wie jeder Seitentitel der App (V10), regulär. */}
            <h1 className="text-balance font-titel text-2xl font-normal text-ink-deep [hyphens:manual]">{titel}</h1>
            {text && <div className="mt-1 text-meta text-ink-muted">{text}</div>}
            <div className="mt-4">{children}</div>
          </div>
        </div>
        {onAbmelden && (
          <div className="anmelde-ausgang">
            {abmeldenFrage && <span>{abmeldenFrage}</span>}
            <button type="button" className="link inline-flex min-h-touch items-center" onClick={onAbmelden}>Abmelden</button>
          </div>
        )}
        {/* Vor der Anmeldung erreichbar — das Impressum verlangt es (§ 5 ECG). */}
        <RechtLinks className="text-xs text-ink-muted" />
      </main>
    </div>
  );
}
