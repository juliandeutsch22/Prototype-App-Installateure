import type { AppUser, Company, TimeEntry, ZeitkontoBuchung } from '@/types';
import type { AustrittFolgen } from '@/lib/db/zeitkonto';
import { datumAT } from '@/lib/datum';
import { dezemberHalbtage, fmtDauer, personAm, tageWort, tagesStatusName, urlaubsJahrVon,
  urlaubsStand, urlaubsjahrZeitraum, VERJAEHRUNG_JAHRE,
  type AnspruchsAnpassung, type SaldoResult, type UebertragRegel,
} from '@/lib/time';
import { antragNachUrlaubsjahr, type UrlaubsAntrag } from '@/lib/urlaubsregeln';
import { vorigerAustritt } from '@/lib/dienst';

/**
 * DAS AUSTRITTSBLATT FÜR DIE LOHNVERRECHNUNG (Durchsicht 23.11.2026, E-B13).
 *
 * Nur, was Senklot weiß: Zeitkonto, genommener Urlaub, offene Tage aus
 * Vorjahren und was nach dem Austritt noch gebucht oder beantragt ist. Den
 * anteiligen Anspruch des laufenden Jahres und die Ersatzleistung rechnet es
 * NICHT: beides hängt an der Art der Beendigung und am Entgelt (§ 10 UrlG),
 * und das liegt bei der Lohnverrechnung. Das steht auch auf dem Blatt —
 * sonst hielte jemand die offenen Tage für die Endabrechnung.
 */
export interface Blattabschnitt {
  titel: string;
  zeilen: Array<[string, string]>;
  hinweis?: string;
}

const zeitraum = (von?: string | null, bis?: string | null) =>
  !von ? '' : von === bis || !bis ? datumAT(von) : `${datumAT(von)} – ${datumAT(bis)}`;
const minuten = (h: number) => Math.round(h * 60);

function zeitkonto(austritt: string, heute: string, saldo: SaldoResult, buchungen: readonly ZeitkontoBuchung[]): Blattabschnitt {
  if (!saldo.hasConfig) {
    return { titel: 'Zeitkonto', zeilen: [['Zeitkonto', 'nicht eingerichtet, der Saldo-Start fehlt']] };
  }
  // Der Saldo enthält jede Auszahlung, auch eine nach dem Austritt. Am Austrittstag stand er ohne diese.
  const danach = buchungen.filter((b) => b.tag > austritt).sort((a, b) => (a.tag < b.tag ? -1 : 1));
  const jetzt = minuten(saldo.saldoH);
  const letzte = buchungen.filter((b) => b.tag <= austritt && b.art === 'ausbezahlt').sort((a, b) => (a.tag < b.tag ? 1 : -1))[0];
  const was = (b: ZeitkontoBuchung) => (b.art === 'ausbezahlt' ? 'Auszahlung' : 'Berichtigung');
  return {
    titel: 'Zeitkonto',
    zeilen: [
      [`Stand am ${datumAT(austritt > heute ? heute : austritt)}`, fmtDauer(jetzt - danach.reduce((s, b) => s + b.minuten, 0))],
      ...danach.map((b): [string, string] => [`${was(b)} am ${datumAT(b.tag)}`, fmtDauer(b.minuten)]),
      ...(danach.length ? [['Verbleibt', fmtDauer(jetzt)] as [string, string]] : []),
      ...(letzte ? [['Darin schon abgezogen', `zuletzt ausbezahlt ${fmtDauer(-letzte.minuten)} am ${datumAT(letzte.tag)}`] as [string, string]] : []),
      ...(saldo.daysWithoutEntry > 0 ? [['Ohne Buchung', `${tageWort(saldo.daysWithoutEntry)}, als Minusstunden gezählt`] as [string, string]] : []),
    ],
    hinweis: austritt > heute ? `Der Austritt liegt noch vor uns — bis zum ${datumAT(austritt)} ändert sich der Stand.` : undefined,
  };
}

/** Was der Urlaub bis zum Austritt verbraucht hat — ein Antrag darüber hinaus zählt nur bis zum letzten Tag. */
function bisAustritt(person: AppUser, antraege: readonly UrlaubsAntrag[], austritt: string, halbeTage: boolean, regel: UebertragRegel) {
  const tagDanach = new Date(`${austritt}T12:00:00Z`);
  tagDanach.setUTCDate(tagDanach.getUTCDate() + 1);
  const schnitt = tagDanach.toISOString().slice(0, 10);
  return antraege.flatMap((v) => {
    const geteilt = v.von <= austritt && (v.bis || v.von) > austritt;
    // Die gebuchten Teile kennen nur die Grenze der Urlaubsjahre, nicht den Austritt: dort zählt der Kalender.
    return geteilt
      ? antragNachUrlaubsjahr({ ...v, gebucht: undefined }, person, halbeTage, regel.jahresbeginn, schnitt)
      : antragNachUrlaubsjahr(v, person, halbeTage, regel.jahresbeginn);
  }).filter((p) => p.von <= austritt);
}

function urlaub(
  person: AppUser, austritt: string, heute: string, antraege: readonly UrlaubsAntrag[], anpassungen: readonly AnspruchsAnpassung[],
  regel: UebertragRegel, halbeTage: boolean,
): Blattabschnitt {
  const jahr = urlaubsJahrVon(austritt, regel.jahresbeginn);
  const stand = urlaubsStand(person, jahr, bisAustritt(person, antraege, austritt, halbeTage, regel), regel, anpassungen, austritt);
  const { von: jahrVon, bis: jahrBis } = urlaubsjahrZeitraum(jahr, regel.jahresbeginn);
  // Mit mitgebrachtem Bestand zählt der Urlaub erst ab dem Saldo-Start, nach einer Rückkehr erst ab ihr.
  const beginn = [
    jahrVon,
    stand.ausAnfangsbestand ? person.appStartDate : null,
    vorigerAustritt(person) ? person.eintritt ?? person.appStartDate : null,
  ].reduce<string>((a, b) => (b && b > a ? b : a), jahrVon);
  const vorjahre = stand.jahrgaenge.filter((g) => g.jahr < jahr && g.offen !== 0);
  const offenVorjahre = vorjahre.reduce((s, g) => s + g.offen, 0);
  const ausVorjahren = stand.uebertrag - offenVorjahre;
  return {
    titel: 'Urlaub',
    zeilen: [
      ['Laufendes Urlaubsjahr', zeitraum(jahrVon, jahrBis)],
      [
        stand.ausAnfangsbestand ? `Offener Urlaub beim Saldo-Start ${datumAT(person.appStartDate!)}` : 'Voller Jahresanspruch',
        `${tageWort(stand.anspruch - stand.uebertrag)}${stand.angepasst ? `, samt Anpassung ${stand.angepasst > 0 ? '+' : ''}${tageWort(stand.angepasst)}` : ''}`,
      ],
      ['Arbeitstage je Woche', String(personAm(person, austritt).workDays?.length || 5)],
      [
        `${austritt > heute ? 'Genommen und genehmigt' : 'Genommen'} ${zeitraum(beginn, austritt)}`,
        `${tageWort(stand.genommen)}${ausVorjahren > 0 ? `, davon ${tageWort(ausVorjahren)} aus Vorjahren` : ''}`,
      ],
      ...(vorjahre.length
        ? vorjahre.map((g): [string, string] => [
          g.offen > 0 ? `Offen aus ${g.jahr}` : `Zu viel genommen ${g.jahr}`,
          `${tageWort(Math.abs(g.offen))}${g.offen > 0 && g.jahr < jahr - VERJAEHRUNG_JAHRE ? ', nicht verjährt, weil kein rechtzeitiger Hinweis festgehalten ist' : ''}`,
        ])
        : [['Offen aus Vorjahren', 'nichts'] as [string, string]]),
    ],
    hinweis: 'Nicht gerechnet: der anteilige Anspruch des laufenden Urlaubsjahres und die Urlaubsersatzleistung (§ 10 UrlG).',
  };
}

function danach(folgen: AustrittFolgen, austritt: string): Blattabschnitt {
  const offen = (status: string) => (status === 'Beantragt' ? 'beantragt, nicht entschieden' : 'genehmigt');
  const zeilen: Array<[string, string]> = [
    ...folgen.buchungen.map((b): [string, string] => [
      `${tagesStatusName(b.status as TimeEntry['status'])} gebucht`,
      `${zeitraum(b.von, b.bis)}, ${b.anzahl === 1 ? '1 Buchung zählt' : `${b.anzahl} Buchungen zählen`} nicht mehr`,
    ]),
    ...folgen.urlaub.map((u): [string, string] => [`${u.art === 'Zeitausgleich' ? 'Zeitausgleich' : 'Urlaub'} ${offen(u.status)}`, zeitraum(u.von, u.bis)]),
    ...folgen.krank.map((k): [string, string] => ['Krankmeldung über den Austritt hinaus', zeitraum(k.von, k.bis)]),
    ...folgen.freistellungen.map((f): [string, string] => [`Freistellung ${f.status === 'Beantragt' ? 'beantragt, nicht entschieden' : 'bestätigt'}`, zeitraum(f.von, f.bis)]),
    ...(folgen.korrekturen > 0 ? [['Offene Korrekturanträge', String(folgen.korrekturen)] as [string, string]] : []),
    ...(folgen.sitzung ? [['Zeitsitzung läuft noch', 'daraus ist nichts gebucht'] as [string, string]] : []),
  ];
  return { titel: 'Nach dem Austritt noch offen', zeilen: zeilen.length ? zeilen : [[`Nach dem ${datumAT(austritt)}`, 'nichts mehr gebucht oder beantragt']] };
}

export function austrittsblattInhalt(o: {
  /** Die Person im Dienstverhältnis, um das es geht (`dienstAm`) — mit seinem Austritt. */
  person: AppUser & { austritt: string };
  company: Company;
  heute: string;
  saldo: SaldoResult;
  buchungen: readonly ZeitkontoBuchung[];
  antraege: readonly UrlaubsAntrag[];
  anpassungen: readonly AnspruchsAnpassung[];
  regel: UebertragRegel;
  /** Fehlt bei einem früheren Dienstverhältnis: danach gehört alles schon zum nächsten. */
  folgen?: AustrittFolgen;
}): Blattabschnitt[] {
  const { person, heute } = o;
  const az = personAm(person, person.austritt);
  return [
    {
      titel: 'Dienstverhältnis',
      zeilen: [
        ['Name', person.name],
        ...(person.personalnummer ? [['Personalnummer', person.personalnummer] as [string, string]] : []),
        ['Eintritt', person.eintritt ? datumAT(person.eintritt) : 'nicht eingetragen'],
        ['Letzter Arbeitstag', datumAT(person.austritt)],
        ...(az.weeklyTargetHours ? [['Wochenstunden', fmtDauer(minuten(az.weeklyTargetHours))] as [string, string]] : []),
      ],
    },
    zeitkonto(person.austritt, heute, o.saldo, o.buchungen),
    urlaub(person, person.austritt, heute, o.antraege, o.anpassungen, o.regel, dezemberHalbtage(o.company)),
    ...(o.folgen ? [danach(o.folgen, person.austritt)] : []),
  ];
}
