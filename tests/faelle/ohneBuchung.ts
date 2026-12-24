/**
 * „STUNDEN OHNE BUCHUNG“ — die Rechnung von vor P-9 und ihre Fälle.
 *
 * Bis zur Durchsicht vom 23.11.2026 verglich der Browser die geladenen
 * Scheine mit den Buchungen; seither rechnet `scheine_ohne_buchung` in der
 * Datenbank, über alle. Die Regeln sollten sich dabei nicht ändern. Deshalb
 * steht die alte Rechnung hier weiter, unverändert, und jeder Fall trägt sein
 * Ergebnis: `tests/unit/fehlendeZeitbuchung.test.ts` hält die Rechnung daran,
 * `tests/supabase/scheineOhneBuchung.test.ts` die Datenbank.
 *
 * Die Ansicht wird mit derselben Rechnung geprüft: im Komponententest
 * antwortet sie anstelle der Datenbank (`ohneBuchungAntwort`).
 */
import { OFFEN_AB_TAGEN } from '@/features/worksheets/fehlendeZeitbuchung';
import { normProjectNumber } from '@/lib/time';
import type { FehlendeZeile, OhneBuchungStand } from '@/lib/db/pg/workSheets';
import type { TimeEntry, WorkSheet, WorkSheetZeit } from '@/types';

export type Buchung = Pick<TimeEntry, 'date' | 'status' | 'projectNumber' | 'userName'>;
type Schein = WorkSheet & { id: string };

export interface Befund {
  schein: Schein;
  zeilen: FehlendeZeile[];
  /** Nur die Minuten der Art `keine` — das ist die Zeit, die nirgends steht. */
  minutenOhneBuchung: number;
  /** Tage seit dem Leistungsdatum. */
  tage: number;
}

/** Tage zwischen zwei ISO-Tagen, in UTC — ohne Sommerzeitfallen. */
function tageZwischen(vonIso: string, bisIso: string): number {
  const von = Date.parse(`${vonIso}T00:00:00Z`);
  const bis = Date.parse(`${bisIso}T00:00:00Z`);
  if (Number.isNaN(von) || Number.isNaN(bis)) return 0;
  return Math.round((bis - von) / 86_400_000);
}

/**
 * Namen vergleichbar machen.
 *
 * Der Schein trägt den Namen als TEXT — der Monteur tippt ihn auf der
 * Baustelle ein. Der Zeiteintrag trägt ihn aus dem Benutzerkonto. „Huber
 * Franz", „huber franz" und „Huber  Franz" sind derselbe Mann, und ein
 * Vergleich Zeichen für Zeichen meldete drei fehlende Buchungen, wo keine
 * fehlt.
 *
 * WAS DAMIT NICHT GEHT: „F. Huber" bleibt ein anderer Name als „Franz
 * Huber". Das ist eine bewusste Grenze — geraten wird hier nicht. Die
 * Ansicht sagt deshalb „keine Buchung gefunden", nicht „nicht gebucht", und
 * nennt den Namen so, wie er auf dem Schein steht.
 */
function normName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Unterschriebene Scheine, deren Stunden in der Zeiterfassung fehlen.
 *
 * Der Abgleich läuft je PERSON und Tag, nicht je Schein: auf einem Schein
 * kann die Zeile des Monteurs gebucht sein und die des Kollegen nicht — und
 * genau das ist der häufige Fall.
 *
 * DIE MINUTEN WERDEN NICHT VERGLICHEN, nur ob überhaupt gebucht wurde. Sie
 * dürfen abweichen, und zwar regelmässig: der Schein bestätigt die Zeit beim
 * Kunden, der Eintrag umfasst den Arbeitstag samt Anfahrt und weiteren
 * Baustellen. Ein Wächter, der jede Abweichung meldet, schlüge ständig zu
 * Recht an — und wäre nach einer Woche weggeklickt.
 *
 * Nur `Anwesend` zählt als Buchung. Steht dort Urlaub oder Krankenstand,
 * während der Mann laut Schein beim Kunden war, ist die Arbeitszeit ebenso
 * wenig aufgezeichnet — der Widerspruch gehört gesehen, nicht überdeckt.
 */
export function scheineOhneBuchung(
  scheine: Schein[],
  eintraege: Buchung[],
  heute: string,
  abTagen = OFFEN_AB_TAGEN,
): Befund[] {
  /* Wer an welchem Tag Anwesenheit gebucht hat — und auf welche Baustellen. */
  const gebucht = new Map<string, Set<string>>();
  for (const e of eintraege) {
    if (e.status !== 'Anwesend') continue;
    if (!e.userName) continue;
    const schluessel = `${e.date}|${normName(e.userName)}`;
    const orte = gebucht.get(schluessel) ?? new Set<string>();
    orte.add(normProjectNumber(e.projectNumber ?? ''));
    gebucht.set(schluessel, orte);
  }

  const befunde: Befund[] = [];

  for (const schein of scheine) {
    if (schein.status !== 'Unterschrieben') continue;
    const tage = tageZwischen(schein.datum, heute);
    if (tage < abTagen) continue;

    /* Mehrere Spannen desselben Manns sind eine Zeile — er bucht einmal. */
    const jePerson = new Map<string, { name: string; minuten: number }>();
    for (const z of schein.zeiten ?? []) {
      if (z.minuten <= 0) continue;
      const schluessel = normName(z.mitarbeiter);
      if (!schluessel) continue;
      const bisher = jePerson.get(schluessel);
      if (bisher) bisher.minuten += z.minuten;
      else jePerson.set(schluessel, { name: z.mitarbeiter.trim(), minuten: z.minuten });
    }
    if (jePerson.size === 0) continue;

    const ort = normProjectNumber(schein.projectNumber);
    const zeilen: FehlendeZeile[] = [];
    for (const [schluessel, person] of jePerson) {
      const orte = gebucht.get(`${schein.datum}|${schluessel}`);
      if (!orte) {
        zeilen.push({ name: person.name, minuten: person.minuten, art: 'keine' });
      } else if (!orte.has(ort)) {
        zeilen.push({
          name: person.name,
          minuten: person.minuten,
          art: 'andereBaustelle',
          // Leerer Eintrag heisst „ohne Baustelle gebucht" — das ist eine
          // Aussage, kein fehlender Wert, und gehört deshalb sichtbar.
          gebuchtAuf: [...orte].map((o) => o || 'ohne Baustelle').sort(),
        });
      }
    }
    if (zeilen.length === 0) continue;

    befunde.push({
      schein,
      zeilen,
      minutenOhneBuchung: zeilen
        .filter((z) => z.art === 'keine')
        .reduce((s, z) => s + z.minuten, 0),
      tage,
    });
  }

  /*
    ÄLTESTE ZUERST — das ist die Aussage. Ein Schein von vorgestern wird noch
    gebucht, einer von vor drei Monaten nicht mehr von selbst.
  */
  return befunde.sort((a, b) => b.tage - a.tage);
}

/** Wie viele Stunden auf diesen Scheinen nirgends gebucht sind, in Minuten. */
export function minutenOhneBuchung(befunde: Befund[]): number {
  return befunde.reduce((s, b) => s + b.minutenOhneBuchung, 0);
}

/**
 * Wie viele unterschriebene Scheine mit Zeit noch zu jung für die Prüfung
 * sind (Testbericht 30.09.2026, H2).
 *
 * Der Schein des Tages wird bewusst noch nicht gemeldet (`OFFEN_AB_TAGEN`).
 * Die Karte sagte darunter aber „zu jeder Stunde gibt es eine Buchung“ — für
 * einen Schein von heute ohne jede Buchung. Die Zahl steht jetzt dabei, damit
 * „nichts offen“ nicht mehr heisst, als geprüft wurde.
 */
export function nochNichtGeprueft(
  scheine: Schein[],
  heute: string,
  abTagen = OFFEN_AB_TAGEN,
): number {
  return scheine.filter(
    (s) =>
      s.status === 'Unterschrieben' &&
      tageZwischen(s.datum, heute) < abTagen &&
      (s.zeiten ?? []).some((z) => z.minuten > 0),
  ).length;
}

/** Was `scheine_ohne_buchung` antworten müsste — mit der alten Rechnung. */
export function ohneBuchungAntwort(
  scheine: Schein[], buchungen: Buchung[], heute: string, ab = 0, anzahl = 20,
): OhneBuchungStand {
  const alle = scheineOhneBuchung(scheine, buchungen, heute);
  return {
    anzahl: alle.length,
    minuten: minutenOhneBuchung(alle),
    zuJung: nochNichtGeprueft(scheine, heute),
    seite: alle.slice(ab, ab + anzahl).map((b) => ({
      id: b.schein.id, projectNumber: b.schein.projectNumber, customerName: b.schein.customerName,
      datum: b.schein.datum, tage: b.tage, zeilen: b.zeilen,
    })),
  };
}

// ──────────────────────────────────────────────────────────────── Fälle ──

export const HEUTE = '2026-09-08';

export const zeit = (mitarbeiter: string, minuten = 180): WorkSheetZeit => ({
  datum: '', mitarbeiter, von: '08:00', bis: '11:00', pauseMin: 0, minuten,
});

export const schein = (id: string, datum: string, p: Partial<WorkSheet> = {}): Schein =>
  ({
    id, companyId: 'perl', projectNumber: '2026-042', customerName: 'Familie Huber', datum,
    status: 'Unterschrieben', abrechnung: 'Regie', zeiten: [zeit('Max Perl')], material: [],
    erstelltVonUid: 'm1', erstelltVonName: 'Max Perl', ...p,
  }) as Schein;

export const eintrag = (
  date: string, userName: string, projectNumber: string | null = '2026-042', status: TimeEntry['status'] = 'Anwesend',
): Buchung => ({ date, userName, status, ...(projectNumber === null ? {} : { projectNumber }) });

const keine = (name: string, minuten: number): FehlendeZeile => ({ name, minuten, art: 'keine' });
const woanders = (name: string, minuten: number, gebuchtAuf: string[]): FehlendeZeile =>
  ({ name, minuten, art: 'andereBaustelle', gebuchtAuf });

export interface Fall {
  was: string;
  scheine: Schein[];
  buchungen: Buchung[];
  /** Je Schein mit Befund seine Zeilen — in der Reihenfolge der Liste, älteste zuerst. */
  erwartet: [string, FehlendeZeile[]][];
  minuten: number;
  zuJung?: number;
}

export const FAELLE: Fall[] = [
  {
    // DER KERNFALL: Max hat gebucht, Huber nicht — und Huber erfährt es nie, weil er den Schein nicht sieht.
    was: 'die Zeile des Kollegen, die niemand gebucht hat',
    scheine: [schein('s1', '2026-09-01', { zeiten: [zeit('Max Perl'), zeit('Franz Huber', 240)] })],
    buchungen: [eintrag('2026-09-01', 'Max Perl')],
    erwartet: [['s1', [keine('Franz Huber', 240)]]], minuten: 240,
  },
  {
    was: 'schweigt, wenn alle Zeilen gebucht sind',
    scheine: [schein('s1', '2026-09-01', { zeiten: [zeit('Max Perl'), zeit('Franz Huber')] })],
    buchungen: [eintrag('2026-09-01', 'Max Perl'), eintrag('2026-09-01', 'Franz Huber')],
    erwartet: [], minuten: 0,
  },
  {
    /*
      NAMEN KOMMEN AUS ZWEI QUELLEN: der Schein trägt ihn, wie ihn der Monteur
      tippt, die Buchung aus dem Konto. Ein Vergleich Zeichen für Zeichen
      meldete Fehlbuchungen, wo keine sind.
    */
    was: 'Groß- und Kleinschreibung und doppelte Leerzeichen im Namen sind egal',
    scheine: [schein('s1', '2026-09-01', { zeiten: [zeit('  franz   HUBER ')] })],
    buchungen: [eintrag('2026-09-01', 'Franz Huber')],
    erwartet: [], minuten: 0,
  },
  {
    was: 'Umlaute, geschütztes Leerzeichen und Zeilenumbruch im Namen',
    scheine: [schein('s1', '2026-09-01', { zeiten: [zeit('ÖMER\u00a0GRÜN'), zeit('Änne\n Šimić')] })],
    buchungen: [eintrag('2026-09-01', 'Ömer Grün'), eintrag('2026-09-01', 'änne šimić')],
    erwartet: [], minuten: 0,
  },
  {
    // Geraten wird nicht: die Ansicht sagt deshalb „keine Buchung gefunden“.
    was: 'eine Abkürzung ist ein anderer Name',
    scheine: [schein('s1', '2026-09-01', { zeiten: [zeit(' F. Huber ')] })],
    buchungen: [eintrag('2026-09-01', 'Franz Huber')],
    erwartet: [['s1', [keine('F. Huber', 180)]]], minuten: 180,
  },
  {
    /*
      GEBUCHT, ABER WOANDERS: die Arbeitszeit ist aufgezeichnet, falsch ist nur
      die Zuordnung. Diese Minuten fehlen nicht — sie zählen nicht mit.
    */
    was: 'auf eine andere Baustelle gebucht ist ein eigener Befund ohne Minuten',
    scheine: [schein('s1', '2026-09-01')],
    buchungen: [eintrag('2026-09-01', 'Max Perl', '2026-001')],
    erwartet: [['s1', [woanders('Max Perl', 180, ['2026-001'])]]], minuten: 0,
  },
  {
    // Leer ist eine Aussage: der Tag ist gebucht, aber auf gar keine Baustelle.
    was: 'eine Buchung ohne Baustelle wird so genannt, mehrere Orte stehen sortiert',
    scheine: [schein('s1', '2026-09-01'), schein('s2', '2026-09-02', { zeiten: [zeit('Franz Huber')] })],
    buchungen: [
      eintrag('2026-09-01', 'Max Perl', null),
      eintrag('2026-09-02', 'Franz Huber', 'b-2'), eintrag('2026-09-02', 'franz huber', 'B-3'),
      eintrag('2026-09-02', 'Franz Huber', ''), eintrag('2026-09-02', 'Franz Huber', 'PR-B-3'),
    ],
    erwartet: [
      ['s1', [woanders('Max Perl', 180, ['ohne Baustelle'])]],
      ['s2', [woanders('Franz Huber', 180, ['B-3', 'b-2', 'ohne Baustelle'])]],
    ],
    minuten: 0,
  },
  {
    // „PR-2026-042“ stammt aus Altbeständen und meint dieselbe Baustelle.
    was: 'die Baustelle in der alten Schreibweise und mit Leerzeichen am Rand',
    scheine: [schein('s1', '2026-09-01'), schein('s2', '2026-09-02', { projectNumber: 'pr-2026-042 ' })],
    buchungen: [eintrag('2026-09-01', 'Max Perl', ' PR-2026-042'), eintrag('2026-09-02', 'Max Perl')],
    erwartet: [], minuten: 0,
  },
  {
    // Die Rechnung sucht ihre Stunden in der Schreibweise der Baustelle.
    was: 'die Baustelle klein geschrieben ist eine andere',
    scheine: [schein('s1', '2026-09-01', { projectNumber: 'SK-A' })],
    buchungen: [eintrag('2026-09-01', 'Max Perl', 'sk-a')],
    erwartet: [['s1', [woanders('Max Perl', 180, ['sk-a'])]]], minuten: 0,
  },
  {
    // Beim Kunden und zugleich im Urlaub: die Arbeitszeit ist nicht aufgezeichnet, der Widerspruch gehört gesehen.
    was: 'Urlaub und Krankenstand sind keine Buchung',
    scheine: [schein('s1', '2026-09-01'), schein('s2', '2026-09-02')],
    buchungen: [eintrag('2026-09-01', 'Max Perl', '2026-042', 'Urlaub'), eintrag('2026-09-02', 'Max Perl', '2026-042', 'Krank')],
    erwartet: [['s1', [keine('Max Perl', 180)]], ['s2', [keine('Max Perl', 180)]]], minuten: 360,
  },
  {
    was: 'eine Buchung am Tag davor zählt nicht',
    scheine: [schein('s1', '2026-09-02')],
    buchungen: [eintrag('2026-09-01', 'Max Perl'), eintrag('2026-09-03', 'Max Perl')],
    erwartet: [['s1', [keine('Max Perl', 180)]]], minuten: 180,
  },
  {
    was: 'Entwurf, Storno und verworfener Schein sind kein Befund',
    scheine: (['Entwurf', 'Storniert', 'Verworfen'] as const).map((status, i) => schein(`s${i}`, '2026-09-01', { status })),
    buchungen: [], erwartet: [], minuten: 0,
  },
  {
    // Gebucht wird am Ende des Arbeitstags, oft erst am Morgen darauf.
    was: 'heute und gestern ist noch kein Befund, vorgestern schon',
    scheine: [schein('heute', '2026-09-08'), schein('gestern', '2026-09-07'), schein('vorgestern', '2026-09-06')],
    buchungen: [],
    erwartet: [['vorgestern', [keine('Max Perl', 180)]]], minuten: 180, zuJung: 2,
  },
  {
    /*
      Testbericht 30.09.2026, H2: der Schein der Administration vom selben Tag
      stand unter „alles gebucht“. Die Prüfung kennt keine Rollen; was noch zu
      jung ist, wird gezählt — ein Schein ohne Zeit nicht.
    */
    was: 'eine Person ohne Zeitkonto wird geprüft, der junge Schein ohne Zeit nicht gezählt',
    scheine: [
      schein('jung', HEUTE, { zeiten: [zeit('Julian Deutsch', 270)] }), schein('ohne-zeit', HEUTE, { zeiten: [] }),
      schein('alt', '2026-09-04', { zeiten: [zeit('Julian Deutsch', 270)] }),
    ],
    buchungen: [],
    erwartet: [['alt', [keine('Julian Deutsch', 270)]]], minuten: 270, zuJung: 1,
  },
  {
    // NACH OBEN KEINE GRENZE: genau der alte Schein ist der teure. Älteste zuerst.
    was: 'der alte Schein wird nicht vergessen und steht oben',
    scheine: [schein('neu', '2026-09-05'), schein('uralt', '2025-03-01'), schein('mittel', '2026-08-01')],
    buchungen: [],
    erwartet: [['uralt', [keine('Max Perl', 180)]], ['mittel', [keine('Max Perl', 180)]], ['neu', [keine('Max Perl', 180)]]],
    minuten: 540,
  },
  {
    // Ein reiner Materialschein ist vollständig — dafür war niemand stundenlang dort.
    was: 'ein Schein ohne Stunden ist kein Befund',
    scheine: [schein('s1', '2026-09-01', { zeiten: [] }), schein('s2', '2026-09-01', { zeiten: [zeit('Max Perl', 0)] })],
    buchungen: [], erwartet: [], minuten: 0,
  },
  {
    // Vormittags und nach dem Materialholen: EINE fehlende Buchung, mit dem Namen der ersten Zeile.
    was: 'mehrere Spannen derselben Person sind eine Zeile, auch in zwei Schreibweisen',
    scheine: [schein('s1', '2026-09-01', { zeiten: [zeit('Max Perl', 180), zeit('Franz Huber', 60), zeit('max  perl', 120)] })],
    buchungen: [],
    erwartet: [['s1', [keine('Max Perl', 300), keine('Franz Huber', 60)]]], minuten: 360,
  },
  {
    was: 'eine der beiden Schreibweisen ist gebucht: die Person ist gebucht',
    scheine: [schein('s1', '2026-09-01', { zeiten: [zeit('Max Perl', 180), zeit('max  perl', 120)] })],
    buchungen: [eintrag('2026-09-01', 'Max Perl')],
    erwartet: [], minuten: 0,
  },
  {
    // Die falsch zugeordneten sind kein Verlust; beide in eine Zahl zu werfen machte sie unbrauchbar.
    was: 'die Summe zählt nur, was nirgends steht',
    scheine: [
      schein('s1', '2026-09-01', { zeiten: [zeit('Franz Huber', 240), zeit('Max Perl', 60)] }),
      schein('s2', '2026-08-20', { zeiten: [zeit('Max Perl', 300)] }),
    ],
    buchungen: [eintrag('2026-08-20', 'Max Perl', '2026-001'), eintrag('2026-09-01', 'Max Perl', '2026-001')],
    erwartet: [
      ['s2', [woanders('Max Perl', 300, ['2026-001'])]],
      ['s1', [keine('Franz Huber', 240), woanders('Max Perl', 60, ['2026-001'])]],
    ],
    minuten: 240,
  },
  {
    // Ohne Namen ist die Zeile niemandem zuzuordnen — das Büro suchte ohne Ziel.
    was: 'eine Zeile ohne Namen ist keine Person, eine Buchung ohne Namen keine Buchung',
    scheine: [schein('s1', '2026-09-01', { zeiten: [zeit('   ')] }), schein('s2', '2026-09-02', { zeiten: [zeit('')] })],
    buchungen: [eintrag('2026-09-01', '')],
    erwartet: [], minuten: 0,
  },
];
