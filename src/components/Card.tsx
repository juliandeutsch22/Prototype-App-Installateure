import { useId, useState, type ReactNode, type SyntheticEvent } from 'react';
import Icon from './Icon';
import { InfoButton, InfoPanel } from './InfoHint';
import { useSeitenHilfe } from './SeitenHilfe';

interface CardProps {
  children: ReactNode;
  className?: string;
  title?: string;
  /**
   * WIE VIELE ES SIND — ruhig hinter dem Titel, in der Schrift des Gemessenen
   * (vorgelesen „Zu erledigen (10)“): eine Form für jeden Kartenkopf (E-F1). Rechts im
   * Kopf stehen Verweis, „i“ und der Neu-Knopf, dort konkurrierte sie mit
   * ihnen. `null`, solange geladen wird: „0“ hieße, es gäbe nichts.
   */
  anzahl?: number | null;
  action?: ReactNode; // optionale Aktion rechts neben dem Titel
  /**
   * Stehende Erklärung zur ganzen Karte — erscheint als „i" neben dem Titel
   * und klappt darunter auf. Für Regeln, die immer gelten („nur unbenutztes
   * Material wird gutgeschrieben"), nicht für Rückmeldungen zum aktuellen
   * Zustand: die müssen ohne Tipp zu sehen sein.
   */
  hint?: ReactNode;
  footer?: ReactNode;
  /** Sprungziel, etwa für „Zu meinen Einträgen". */
  id?: string;
  /**
   * Inhalt ohne Seitenrand: für Karten, die aus Zeilen (`List`) und
   * Abschnitten bestehen. Die Zeilen tragen ihren Rand dann selbst und ihre
   * Trennlinien reichen von Kante zu Kante (Designlinie „Fassung 3").
   */
  buendig?: boolean;
  /**
   * AUFKLAPPBAR (E98, 18.11.2026): der Titel wird zum Knopf, der Inhalt
   * steht nur da, solange `offen`. `kurz` bleibt auch zugeklappt stehen —
   * eine Zeile mit dem Wichtigsten, damit die Karte nicht stumm wird. Der
   * Titel bleibt Text (für die Seitenhilfe); `offen` führt die Seite.
   */
  klappe?: { offen: boolean; onUmschalten: () => void; kurz?: ReactNode };
  /** Jemand tippt etwas ein oder an — für Formulare, die beim Drehen stehen bleiben (`useFormularPlatz`). */
  onEingabe?: (e: SyntheticEvent<HTMLElement>) => void;
}

/**
 * Die Karte — EINE Ebene (Designlinie „Fassung 3", docs/design/linie.md § 7).
 *
 * Der Kopf ist weiss wie der Körper und hat keinen Rand nach unten. Er war
 * eine Spur kühler getönt, damit er auch bei kurzem Titel als Kopf zu lesen
 * ist; seit die Linie Gruppen INNERHALB der Karte mit getönten
 * Abschnittszeilen (`Abschnitt`) gliedert, gehört die Tönung dorthin — ein
 * getönter Kopf sähe aus wie der erste Abschnitt.
 *
 * Kein farbiger Balken, keine leuchtende Oberkante, kein Schatten beim
 * Überfahren: Karten sind hier keine Schaltflächen, und was überall steht,
 * hebt nichts mehr hervor.
 */
export default function Card({
  children,
  className = '',
  title,
  anzahl,
  action,
  hint,
  footer,
  id,
  buendig = false,
  klappe,
  onEingabe,
}: CardProps) {
  const [hinweisOffen, setHinweisOffen] = useState(false);
  const hinweisId = useId();
  const koerperId = useId();
  /* Auf einer Seite wandert die Erklärung in „Hilfe zu dieser Seite“ (Regel 11). */
  const inSeitenhilfe = useSeitenHilfe(title ?? '', title ? hint : undefined);
  /*
    EIN TITEL, KEIN ABSCHNITT (Rangfolge der Überschriften, 25.12.2026): die
    Zahl steht ruhig daneben, nie in Klammern; vorgelesen bleibt der Satz.
    Die Gruppe darunter (`Abschnitt`) ist kleiner und leiser gesetzt — trugen
    beide dasselbe Zeichen, sagte es keine Stufe mehr.
    Die Hilfe kennt die Karte ohne Zahl: die gehört zum Stand.
  */
  const kopfText = <>{title}{anzahl != null && <><span className="karte-anzahl" aria-hidden="true">{anzahl}</span><span className="sr-only">{` (${anzahl})`}</span></>}</>;
  const eigenesI = !!hint && !inSeitenhilfe;

  /*
    DER KÖRPER: gepolstert (`karte-koerper`), oder bündig für Zeilen. Ohne
    Kopf fehlt oben der Abstand, den sonst der Kopf mitbringt — deshalb dort
    `pt-4`. Eine bündige Karte mit Kopf bekommt die Trennlinie unter dem
    Kopf, weil ihre erste Zeile keine eigene trägt.
  */
  const koerper = buendig
    ? `karte-buendig ${title ? 'border-t border-line' : ''}`
    : `karte-koerper px-4 ${title ? '' : 'pt-4'}`;

  return (
    // `karte` schneidet die Ecken ab, ohne einen Rollbereich aufzumachen
    // (index.css) — sonst klebte die Aktionsleiste eines Formulars nicht.
    <section id={id} className={`panel karte ${className}`} onInput={onEingabe} onClick={onEingabe}>
      {title && (
        <header className="karte-kopf flex-wrap">
          {/* Titel links, Aktion rechts in EINER Zeile — auch am Telefon,
              wo ein kurzer Link („Mein Einsatzplan ›") sonst allein unter dem
              Titel stand. Ist die Aktion zu breit (mehrere Knöpfe), bricht
              sie in die nächste Zeile um, statt den Titel zu überlagern. Ein
              Link als Kartenaktion bekommt dieselbe Tasthöhe wie ein Knopf:
              20 px Text sind mit dem Daumen kaum zu treffen (Prüflauf
              24.09.2026, D6). */}
          <div className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 [&>a]:inline-flex [&>a]:min-h-touch [&>a]:items-center">
            {/* Das „i" gehört zum Titel, nicht zu den Aktionen — deshalb
                steht es in derselben Zeile links. */}
            <h2 className={klappe ? 'titel-karte karte-klappe' : 'titel-karte'}>
              {klappe ? (
                /*
                  Nach dem Muster der WAI-ARIA-Akkordeons: der Knopf IN der
                  Überschrift, nicht um sie herum. Er nimmt die ganze Breite
                  neben der Aktion — die Zeile ist antippbar, nicht nur das
                  Wort; das Zeichen rechts zeigt, in welche Richtung sie geht.
                */
                <button
                  type="button"
                  className="karte-klappe-knopf"
                  aria-expanded={klappe.offen}
                  aria-controls={koerperId}
                  onClick={klappe.onUmschalten}
                >
                  <span className="min-w-0">{kopfText}</span>
                  <Icon name="chevron" size={16} className={`shrink-0 text-ink-placeholder transition-transform ${klappe.offen ? 'rotate-180' : ''}`} />
                </button>
              ) : <span className="min-w-0">{kopfText}</span>}
              {eigenesI && (
                <InfoButton
                  about={title}
                  offen={hinweisOffen}
                  onToggle={() => setHinweisOffen((o) => !o)}
                  controls={hinweisId}
                />
              )}
            </h2>
            {action}
          </div>
          {/* Der Text steht UNTER der Kopfzeile, nicht darin: die Kopfzeile
              ist mobil eine Spalte, und in einer Spalten-Flexbox bedeutet
              „volle Basis" volle Höhe statt voller Breite. */}
          {eigenesI && hinweisOffen && (
            <InfoPanel id={hinweisId} className="mt-1 w-full">
              {hint}
            </InfoPanel>
          )}
        </header>
      )}
      {/* Zugeklappt steht nur `kurz` da; die Kennung trägt der Körper, weil die Kinder einer bündigen Karte direkt in ihm stehen müssen (Rand des Blatts, index.css). */}
      <div id={klappe ? koerperId : undefined} className={koerper}>
        {klappe ? <>{klappe.kurz}{klappe.offen && children}</> : children}
      </div>
      {footer && <footer className="karte-fuss">{footer}</footer>}
    </section>
  );
}
