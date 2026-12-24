import { useAuth } from '@/app/AuthContext';
import Icon from './Icon';
import Button from './Button';

/**
 * Das Band, das der SUPPORT sieht, solange er in einem fremden Betrieb ist.
 *
 * NICHT ZU VERWECHSELN MIT `Supportband`: das sieht der Betrieb und sagt ihm,
 * dass jemand hineinsieht. Dieses hier sieht der Support und sagt ihm, WO er
 * ist — und bei der Stufe „mitarbeiten", dass er echte Daten eines fremden
 * Betriebs ändert.
 *
 * WARUM ES NICHT DEZENT IST. Der Support arbeitet abwechselnd in seiner
 * eigenen Oberfläche und in der eines Kunden; die sehen gleich aus, weil es
 * dieselbe ist. Genau daraus entsteht der Fehler, der weh tut: eine Rechnung
 * im falschen Betrieb stornieren. Das Band ist die einzige Stelle, an der der
 * Unterschied sichtbar wird, und deshalb steht es ganz oben, in voller
 * Breite, mit dem Namen des Betriebs in Fettschrift.
 */
export default function Supportsitzung() {
  const { einblick, einblickBeenden } = useAuth();
  if (!einblick) return null;

  const schreibt = einblick.stufe === 'mitarbeiten';

  return (
    <div
      role="status"
      className={[
        // V10: neutrale Fläche mit Linie darunter; Farbe nur in Text und Zeichen.
        'flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-line px-4 py-2 text-center text-meta',
        // Rot heisst hier: du änderst fremde Daten. Die Lesestufe bekommt den
        // ruhigeren Ton — sonst stumpft die Warnung ab, die im Ernstfall
        // zählt.
        schreibt
          ? 'bg-danger-bg font-semibold text-danger'
          : 'bg-warning-bg font-normal text-warning',
      ].join(' ')}
    >
      {/* Zeichen und Satz als ein Stück: am Handy stand das Zeichen sonst allein in der ersten Zeile. */}
      <span className="inline-flex min-w-0 items-center gap-3">
        <Icon name="warnung" size={16} className="shrink-0" />
        <span>
          {schreibt ? 'MITARBEITEN' : 'Einblick'} in{' '}
          <strong>{einblick.name}</strong>
          {schreibt
            ? ' — deine Änderungen treffen echte Daten dieses Betriebs.'
            : ' — nur lesend. Änderungen weist die Datenbank ab.'}
          {/*
            EHRLICH ÜBER DIE GRENZE (Prüflauf 25.09.2026, P3-14; offene Punkte
            B2). Die Oberfläche zeigt dem Support die Knöpfe eines
            Administrators. Einsatz, Rüstliste, Angebot, Nummern, Kunden- und
            Katalogübernahme gehen seit dem 29.09.2026 auch über den Server
            (`app.arbeitsbetrieb`). Was Zeitbuchungen, Urlaube oder Scheinfotos
            berührt, bleibt dem Support verschlossen, und die Datensicherung
            nimmt nur der Betrieb selbst mit — diese Knöpfe scheitern. Das soll
            hier stehen, bevor jemand es am Telefon ausprobiert.
          */}
          {schreibt &&
            ' Rechnungen und Stornos, Scheine, Auftragseingänge, Einsätze umplanen, Baustellennummer ändern, Urlaub, Krankmeldungen, Betriebsurlaub und Datensicherung gehen im Einblick nicht.'}
        </span>
      </span>
      <Button variant="secondary" onClick={einblickBeenden}>
        Einblick beenden
      </Button>
    </div>
  );
}
