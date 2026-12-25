import { getAustrianHolidayName, localDateStr, todayStr } from '@/lib/time';
import Icon from './Icon';
import IconButton from './IconButton';

const MONTHS = [
  'Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];

const DOW = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

/**
 * DER KOPF EINES KALENDERS (D1-B7, Durchsicht 23.11.2026): ‹ Zeitraum ›, und
 * rechts zurück zu heute, sobald man woanders ist — derselbe über dem Monat
 * und über der Team-Woche. Vorher saßen die Pfeile im Monat an den Rändern des
 * Blatts und in der Team-Woche am Titel, und zurück zu heute führte nur dort.
 */
export function KalenderKopf({ titel, klein, zurueck, vor, onBlaettern, heute, onHeute }: {
  titel: string;
  klein?: string;
  /** Namen der Pfeile für die Vorlesehilfe. */
  zurueck: string;
  vor: string;
  onBlaettern: (delta: number) => void;
  /** Name des Wegs zurück — nur mit `onHeute`. */
  heute?: string;
  /** Fehlt, solange der heutige Zeitraum dasteht. */
  onHeute?: () => void;
}) {
  return (
    <div className="planung-woche">
      <IconButton label={zurueck} onClick={() => onBlaettern(-1)}>
        <Icon name="zurueck" size={22} />
      </IconButton>
      <div className="planung-titelblock">
        <h2 className="planung-titel">{titel}</h2>
        {klein && <p className="planung-kw">{klein}</p>}
      </div>
      <IconButton label={vor} onClick={() => onBlaettern(1)}>
        <Icon name="weiter" size={22} />
      </IconButton>
      {onHeute && (
        <IconButton rund="kontur" className="planung-heute" label={heute ?? 'Zurück zu heute'} onClick={onHeute}>
          <Icon name="heute" size={20} />
        </IconButton>
      )}
    </div>
  );
}

interface MonthCalendarProps {
  year: number;
  month: number; // 0-basiert
  /** Ausgewählter Tag 'YYYY-MM-DD' oder null. */
  selected: string | null;
  onSelect: (iso: string) => void;
  /** Monat blättern; delta ist -1 oder +1. */
  onShiftMonth: (delta: number) => void;
  /**
   * Zahl je Tag — im Planungsfall die Anzahl belegter Baustellen. Ein Tag
   * ohne Eintrag steht nicht in der Map.
   */
  marks?: Map<string, number>;
  /**
   * Was die Zahl bedeutet, für die Vorlesehilfe — als Funktion, damit
   * „1 Baustelle geplant" nicht als „1 Baustellen geplant" vorgelesen wird.
   */
  markLabel?: (n: number) => string;
  /**
   * Ohne eigenen Rahmen — wenn der Kalender schon in einer Karte steht
   * (Urlaub im Monat, 17 H). Eine Karte in der Karte wäre ein Kasten zu viel.
   */
  ohneRahmen?: boolean;
  /**
   * EINGEKLAPPT ZUR WOCHE DES GEWÄHLTEN TAGES (D1-C6) — am Handy, damit unter
   * dem Kalender gleich steht, was an dem Tag ist. Geblättert wird dann
   * wochenweise; „Ganzer Monat“ klappt ihn wieder auf.
   */
  woche?: { onBlaettern: (delta: number) => void; onGanzerMonat: () => void };
}

/**
 * Monatskalender — die Planungsansicht des Prototyps.
 *
 * Ein Datumsfeld beantwortet die Frage „welcher Tag?", aber nicht die
 * eigentliche Frage der Planung: „wo ist noch nichts eingeteilt?". Erst das
 * Raster zeigt Lücken und Häufungen auf einen Blick — und genau dafür sitzt
 * jemand vor der Einsatzplanung.
 *
 * Jeder Tag ist ein echter Button: mit der Tastatur erreichbar, mit
 * vollständigem Datum beschriftet. Feiertage tragen zusätzlich zur Färbung
 * ihren Namen, denn Farbe allein ist kein Signal.
 */
export default function MonthCalendar({
  year,
  month,
  selected,
  onSelect,
  onShiftMonth,
  marks,
  markLabel = (n) => `${n} ${n === 1 ? 'Eintrag' : 'Einträge'}`,
  ohneRahmen = false,
  woche,
}: MonthCalendarProps) {
  const today = todayStr();
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  // Montag ist die erste Spalte — getDay() liefert Sonntag als 0.
  const lead = (first.getDay() + 6) % 7;
  const cells: (string | null)[] = Array(lead).fill(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(localDateStr(new Date(year, month, d)));
  while (cells.length % 7 !== 0) cells.push(null);
  // Die Woche zeigt sieben Tage, auch über den Monatswechsel hinweg.
  const eineWoche = woche && selected ? selected : null;
  if (eineWoche) {
    const tag = new Date(`${eineWoche}T00:00:00`);
    const montag = tag.getDate() - ((tag.getDay() + 6) % 7);
    cells.splice(0, cells.length, ...Array.from({ length: 7 }, (_, i) => localDateStr(new Date(tag.getFullYear(), tag.getMonth(), montag + i))));
  }
  const heuteDa = eineWoche ? cells.includes(today) : today.startsWith(`${year}-${String(month + 1).padStart(2, '0')}`);

  return (
    /*
      `monatskalender`: frei auf der Seite ein Blatt des Rasters (E33,
      `lot-blatt.css`, seit V10 mit dem Radius der Blätter). Die Kästchen
      schneidet die Hülle (`overflow-hidden`) — sie runden nicht selbst mit.
    */
    <div className={ohneRahmen ? 'border-b border-line' : 'panel monatskalender rounded-lg overflow-hidden'}>
      {/*
        IN GANZEN ZELLEN (E76, 10.11.2026): Kopf 48 px, Wochentage 24 px, jede
        Woche 72 px — zusammen immer ein Vielfaches der Rasterzelle, bei vier,
        fünf oder sechs Wochen. Mit 61 + 33 + 58 px je Woche rundete der
        Taktgeber das Blatt mit einem leeren Streifen unter der letzten Woche
        auf („unten eine Lücke, kein schöner Abschluss“).
      */}
      <div className="flex h-12 items-center border-b border-line px-1">
        <KalenderKopf
          titel={`${MONTHS[month]} ${year}`}
          zurueck={eineWoche ? 'Vorherige Woche' : 'Vorheriger Monat'}
          vor={eineWoche ? 'Nächste Woche' : 'Nächster Monat'}
          onBlaettern={eineWoche ? woche!.onBlaettern : onShiftMonth}
          onHeute={heuteDa ? undefined : () => onSelect(today)}
        />
      </div>

      <div className="grid h-6 grid-cols-7 border-b border-line bg-surface-2">
        {DOW.map((d, i) => (
          <div
            key={d}
            /*
              Das Wochenende tritt über die Schriftstärke zurück, nicht über
              blassere Schrift: die lag mit 2,8 : 1 unter dem lesbaren
              Kontrast (axe, Stand 18, K2).
            */
            className={`text-center text-xs leading-[1.4375rem] text-ink-muted ${i > 4 ? 'font-normal' : 'font-semibold'}`}
          >
            {d}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7">
        {cells.map((iso, i) => {
          if (!iso)
            return <div key={`pad-${i}`} className="h-[4.5rem] bg-surface-2" />;

          const day = Number(iso.slice(8));
          const dow = new Date(`${iso}T00:00:00`).getDay();
          const weekend = dow === 0 || dow === 6;
          const holiday = getAustrianHolidayName(new Date(`${iso}T00:00:00`));
          const count = marks?.get(iso) ?? 0;
          const isToday = iso === today;
          const isSelected = iso === selected;
          const past = iso < today;

          return (
            <button
              key={iso}
              type="button"
              onClick={() => onSelect(iso)}
              aria-pressed={isSelected}
              aria-current={isToday ? 'date' : undefined}
              title={holiday ?? undefined}
              aria-label={
                `${new Date(`${iso}T00:00:00`).toLocaleDateString('de-AT', {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                })}` +
                (holiday ? `, ${holiday}` : '') +
                (count > 0 ? `, ${markLabel(count)}` : '')
              }
              /*
                `py-2` statt `pt-2`: die Zahl der Einsaetze sass vorher hart
                auf der unteren Kante des Kaestchens. Sie hatte dort auch
                keinen Platz — 8 + 24 + 4 + 18 Pixel sind mehr als die 52, die
                das Kaestchen hoch war, der Punkt wurde also nach unten
                herausgedrueckt. Gemeldet aus dem Betrieb, mit Bildschirmfoto.
                Oben seit der Planlinie 12 statt 8 Pixel: dort haengt am
                heutigen Tag das Lot, und sein Senkblei soll ueber der Zahl
                enden, nicht in ihrem Kreis.
              */
              /*
                Die letzte Woche und die Spalte Sonntag ohne eigene Linie: dort
                liegt die Kante des Blatts (oder der Karte), sonst stünde sie
                doppelt (E76).
              */
              className={`relative flex h-[4.5rem] flex-col items-center gap-0.5 border-line pb-2 pt-3 transition-colors ${i % 7 === 6 ? '' : 'border-r'} ${i >= cells.length - 7 ? '' : 'border-b'} ${
                isSelected
                  ? // Gewählt: Auswahlfläche mit feiner Kontur (V10).
                    'bg-[var(--auswahl)] ring-1 ring-inset ring-[var(--auswahl-kontur)]'
                  : holiday
                    ? // Feiertag ist kein Warnzustand (V10): eine eigene
                      // ruhige Fläche und eine feine Linie oben, der Name steht
                      // im `title` und für die Vorlesehilfe.
                      'bg-surface-3 shadow-[inset_0_2px_0_0_var(--border-strong)] hover:bg-surface-2'
                    : weekend
                      ? 'bg-surface-2 hover:bg-surface-3'
                      : 'hover:bg-surface-2'
              }`}
            >
              {/*
                HEUTE TRÄGT DAS LOT (Planlinie, B4) über der Zahl statt eines
                getönten Kreises — dasselbe Zeichen wie in der Einsatzplanung.
                Es fällt in den oberen Rand des Kästchens, die Ziffern
                bleiben frei.
              */}
              {isToday && <span className="tag-lot" aria-hidden="true" />}
              <span
                className={`flex h-6 w-6 items-center justify-center rounded-full tabular-nums text-xs ${
                  isSelected
                    ? // Auf der Auswahlfläche die Zahl im Akzent, ohne
                      // gefüllten Kreis — die Fläche sagt schon „gewählt“.
                      'font-semibold text-accent-deep'
                    : isToday
                      ? 'font-semibold text-accent-deep'
                      : // Vergangene Tage ohne Planung treten zurück — grau und
                        // dünn, aber lesbar (blass lag er bei 2,4 : 1, K2); wo
                        // etwas geplant war, bleibt der Tag kräftig.
                        past && count === 0
                        ? 'text-ink-muted'
                        : 'font-semibold text-ink'
                }`}
              >
                {day}
              </span>
              {count > 0 && (
                /*
                  DIE ANZAHL IST KEIN ZWEITER KREIS (Nachtest 01.10.2026, U13):
                  am gewählten Tag standen zwei gleiche „1“ übereinander — Tag
                  und Zahl der Einsätze. Die Anzahl ist ein eckiges, umrandetes
                  Abzeichen; der Tag bleibt der Kreis.
                */
                <span
                  className={`inline-flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-zeichen border px-1 text-xs font-semibold leading-none ${
                    past ? 'border-line bg-surface text-ink-muted' : 'border-accent-deep bg-surface text-accent-deep'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {eineWoche && (
        <button
          type="button"
          className="flex h-12 w-full items-center justify-center gap-2 border-t border-line text-fliess text-accent-deep"
          onClick={(e) => {
            const kalender = e.currentTarget.parentElement;
            woche!.onGanzerMonat();
            // Der Knopf verschwindet mit dem Aufklappen — weiter geht es am gewählten Tag.
            requestAnimationFrame(() => kalender?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true }));
          }}
        >
          Ganzer Monat
          <Icon name="chevron" size={16} />
        </button>
      )}
    </div>
  );
}

/**
 * DIE LEGENDE ZEIGT DIE ZEICHEN DES KALENDERS (E76, 10.11.2026). In
 * Einsatzplanung und „Mein Einsatzplan“ stand sie zweimal abgeschrieben und
 * zeigte für die Anzahl einen runden Punkt — im Kalender steht seit U13 ein
 * eckiges Abzeichen mit der Zahl; der Feiertag war grau statt getönt. Jetzt
 * eine Legende, mit denselben Klassen wie die Kästchen oben.
 */
export function KalenderLegende({ anzahl }: { anzahl: string }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-xs text-ink-muted">
      <span className="flex items-center gap-2">
        <span
          className="inline-flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-zeichen border border-accent-deep bg-surface px-1 text-xs font-semibold leading-none text-accent-deep"
          aria-hidden="true"
        >
          2
        </span>
        {anzahl}
      </span>
      <span className="flex items-center gap-2">
        {/* Dasselbe Lot wie über dem heutigen Tag im Kalender (Planlinie, B4). */}
        <span className="lot-legende" aria-hidden="true">
          <span className="tag-lot" />
        </span>
        Heute
      </span>
      <span className="flex items-center gap-2">
        <span className="inline-block h-2.5 w-5 border border-line bg-surface-3 shadow-[inset_0_2px_0_0_var(--border-strong)]" aria-hidden="true" />
        Feiertag (AT)
      </span>
    </div>
  );
}
