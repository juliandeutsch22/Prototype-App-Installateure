import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Fensteraktionen from '@/components/Fensteraktionen';
import type { WithId } from '@/lib/db/core';
import type { AppUser, TimeEntry } from '@/types';
import type { CompletenessResult, MonthStats } from '@/lib/monatsauswertung';
import {
  arbeitszeitAm,
  gezaehlteWegzeit,
  zeitkontoMin,
  fmtDauer,
  fmtMin,
  getAustrianHolidayName,
  hatTagessoll,
  localDateStr,
  schultagAngaben,
  tagesStatusName,
  tageWort,
  tageZahl,
  vorzeichenTage,
} from '@/lib/time';
import { einstufungText } from '@/lib/einstufung';
import { datumAT } from '@/lib/datum';
import type { Nachtzeit } from '@/lib/lohnregeln';
import Angaben, { Nummer } from '@/components/Angaben';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import { Marke } from '@/components/Badge';
import Hinweiszeile from '@/components/Hinweiszeile';
import InfoHint from '@/components/InfoHint';
import Zeitmarker from '@/features/time/Zeitmarker';
import AntragKnopf, { FreistellungKnopf } from '@/features/time/AntragKnopf';
import Gesamtsaldo from './Gesamtsaldo';
import { summenText, tagDavor, useZeitkontoBuchungen } from './kontoBuchungen';
import { BuchungEintragen, BuchungsListe } from './ZeitkontoBuchungen';
import PersonKalender from './PersonKalender';
import { GrenzListe } from './ArbeitszeitGrenzenKarte';
import type { GrenzDaten } from './useArbeitszeitGrenzen';
import { kurzeZeit, tageDesMonats, tagKurz, type Tageswert } from './tagesauswertung';
import Aenderungsprotokoll from '@/features/time/Aenderungsprotokoll';
import { listVerlaufZeitraum } from '@/lib/db/zeitbuchungVerlauf';
import ZeitfeldAngaben from '@/features/time/ZeitfeldAngaben';
import type { ZeitfeldAnzeige, ZeitfeldWert } from '@/lib/zeitfelder';
import { BearbeitenKnopf, LoeschenKnopf } from '@/components/Symbolknoepfe';

/**
 * Person im Monat: Kontostand, fehlende Tage und vollständiger Tagesnachweis.
 * Formulare öffnen im selben Fenster und führen zur Person zurück.
 * Der Einklappzustand liegt deshalb bei der Seite und bleibt dabei erhalten.
 */
export default function PersonFenster({
  user: u,
  stats,
  completeness,
  monthEntries,
  monatsWerte,
  jahr,
  monat,
  monatsName,
  halbeTage,
  nacht,
  markiert: tagVonAussen,
  fehlendeOffen,
  onFehlendeOffen,
  grenzDaten,
  companyId,
  onErfassen,
  onBearbeiten,
  onLoeschen,
  onMeldung,
  onKorrigieren,
  onCsv,
  onBericht,
  gesamtsaldoH,
  zeitkontoBuchen,
  zeitfelder,
  deaktiviert = false,
  urlaubUnbekannt = false,
}: {
  /**
   * Das Konto ist deaktiviert (ausgeschieden) und steht nur wegen seiner
   * Buchungen im Monat da. Ohne Austrittsdatum sind Soll, Saldo und
   * Resturlaub keine Aussage — gezeigt wird, was gebucht ist.
   */
  deaktiviert?: boolean;
  /** Der genommene Urlaub konnte nicht geladen werden (Z7): der Resturlaub ist dann keine Zahl. */
  urlaubUnbekannt?: boolean;
  user: AppUser;
  stats: MonthStats;
  completeness: CompletenessResult;
  monthEntries: WithId<TimeEntry>[];
  /** Die Tagesauswertung des Monats (Streifen) — für das Soll je Tag und den markierten Tag. */
  monatsWerte: readonly Tageswert[];
  jahr: number;
  monat: number;
  monatsName: string;
  halbeTage: boolean;
  nacht: Nachtzeit;
  /** Der Tag, über den das Fenster geöffnet wurde. */
  markiert: string | null;
  fehlendeOffen: boolean;
  onFehlendeOffen: (offen: boolean) => void;
  grenzDaten: GrenzDaten;
  companyId: string;
  onErfassen?: (tag: string | null) => void;
  onBearbeiten: (e: WithId<TimeEntry>) => void;
  onLoeschen: (e: WithId<TimeEntry>) => void;
  onMeldung: (id: string) => void;
  onKorrigieren: (e: WithId<TimeEntry>) => void;
  onCsv: () => void;
  /**
   * Der Gesamtsaldo aus der Liste der Seite (`gesamtsaldenLaden`) — dieselbe
   * Zahl wie in der Spalte daneben, nach jeder Änderung neu geholt (Runde 6,
   * G7). `null`: die Seite holt sie gerade. Fehlt sie, lädt das Fenster selbst.
   */
  gesamtsaldoH?: number | null;
  /**
   * Auszahlen und berichtigen (Z-3). Fehlt es, steht die Liste nur zum Lesen
   * da. `ueberstundenMin` nur im Modell „Tagesgrenze“.
   */
  zeitkontoBuchen?: { vorgabeTag: string; ueberstundenMin?: number; onGeaendert: () => void };
  onBericht: () => void;
  /** Die freien Zeitfelder (M06b): Werte je Buchung und was offen ist — ohne die Unterfähigkeit nicht da. */
  zeitfelder?: {
    definitionen: readonly ZeitfeldAnzeige[];
    werte: ReadonlyMap<string, Record<string, ZeitfeldWert>>;
    offen: (e: TimeEntry) => { fehlt: string[]; nachpflege: string[] };
  };
}) {
  /*
    Traegt dieser Mitarbeiter ueberhaupt einen Saldo? Ohne hinterlegtes
    Eintrittsdatum laesst sich keines rechnen — das ist unten mit einem
    eigenen Hinweis erklaert.
  */
  // Ausgeschieden mit Austrittsdatum: Soll und Saldo bis zum letzten Tag (E87); ohne ihn keine Aussage.
  const zeigtSaldo = stats.hasConfig && !(deaktiviert && !u.austritt);
  // Auszahlungen und Berichtigungen dieses Dienstverhältnisses (Z-3).
  const [buchungsStand, setBuchungsStand] = useState(0);
  const [eintragen, setEintragen] = useState(false);
  const kontoBis = u.wiedereintritt ? tagDavor(u.wiedereintritt.ab) : undefined;
  const buchungen = useZeitkontoBuchungen(companyId, u.uid, zeigtSaldo ? u.appStartDate : null, kontoBis, buchungsStand);
  const buchungGeaendert = () => { setBuchungsStand((n) => n + 1); zeitkontoBuchen?.onGeaendert(); };
  const fehlendeId = useId();
  const gezieltFehlend = !!tagVonAussen && completeness.missingDates.includes(tagVonAussen);
  // Eine gezielte Tagesauswahl muss auch am Handy sofort sichtbar sein.
  useEffect(() => {
    if (gezieltFehlend) onFehlendeOffen(true);
    // Der Callback speichert in der Seite; seine Identität ändert sich beim Rendern.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gezieltFehlend, tagVonAussen, u.uid, jahr, monat]);
  const [kalender, setKalender] = useState(false);
  const [markiert, setMarkiert] = useState(tagVonAussen);
  useEffect(() => {
    setMarkiert(tagVonAussen);
    setKalender(false);
  }, [tagVonAussen, u.uid, jahr, monat]);
  /** Die Arbeitszeit am Monatsende (Z3) — für die Zeile „Tagessoll“. */
  const imMonat = arbeitszeitAm(u, localDateStr(new Date(jahr, monat + 1, 0)));
  const markierterWert = markiert ? monatsWerte.find((t) => t.tag === markiert) : undefined;
  const behaelter = useRef<HTMLDivElement>(null);

  /*
    DER GEWÄHLTE TAG INS BILD. Über ein Feld geöffnet, ist die Zeile dieses
    Tages markiert; sie soll man sehen, ohne zu suchen.
  */
  useEffect(() => {
    if (!markiert) return;
    behaelter.current?.querySelector('[data-markiert="ja"]')?.scrollIntoView?.({ block: 'center' });
  }, [markiert, fehlendeOffen]);

  const einstufung = einstufungText(u, markiert ?? `${jahr}-${String(monat + 1).padStart(2, '0')}-01`) || u.role;
  const ausgeschieden = deaktiviert && (u.austritt
    ? `ausgetreten am ${datumAT(u.austritt)}${u.wiedereintritt ? `, wieder da seit ${datumAT(u.wiedereintritt.ab)}` : ''}`
    : 'deaktiviert');

  /*
    DAS SOLL DER FEHLTAGE STEHT EINMAL IM KOPF (D4-T10): „Soll 7:42“ an jeder
    der fünfzehn Zeilen sagte fünfzehnmal dasselbe. Im Kopf steht der Wert, der
    am öftesten vorkommt; ein Tag mit anderem Soll (kurzer Freitag, 24.12.)
    nennt seines an der Zeile.
  */
  const sollAm = (d: string) => monatsWerte.find((t) => t.tag === d)?.sollMin ?? null;
  const sollDerFehltage = haeufigstes(completeness.missingDates.map(sollAm).filter((m): m is number => m !== null));

  /* Die Zeile Krank/Urlaub/…: dieselben Teile wie in der Karte, nur ohne den Resturlaub, der jetzt Kennzahl ist. */
  const zahl = (wert: ReactNode, wort: string) => <><span className="text-ink"><Nummer>{wert}</Nummer></span> {wort}</>;
  const teile: ReactNode[] = [
    zahl(stats.krankDays, 'Tage krank'),
    zahl(tageZahl(stats.urlaubDays), 'Tage Urlaub'),
    stats.zaMin > 0 && zahl(fmtDauer(stats.zaMin), 'ZA'),
    stats.berufsschuleDays > 0 && zahl(stats.berufsschuleDays, 'Tage Berufsschule'),
    stats.sonderurlaubDays > 0 && zahl(stats.sonderurlaubDays, 'Tage Sonderurlaub'),
    stats.pflegeDays > 0 && zahl(stats.pflegeDays, 'Tage Pflegefreistellung'),
    stats.freigestelltMin > 0 && zahl(fmtDauer(stats.freigestelltMin), 'freigestellt'),
    stats.unbezahltDays > 0 && zahl(stats.unbezahltDays, 'Tage unbezahlt'),
  ];

  /*
    EINE ZEILE JE EINTRAG, nicht je Tag (aus dem Betrieb: „die zweite
    Zeitbuchung an einem Tag … wird in der Mitarbeiterübersicht nicht
    angezeigt“). Innerhalb eines Tages nach Beginn sortiert. Ein Feiertag
    ohne Buchung steht da, aber nicht vor dem Eintritt; eine BUCHUNG vor dem
    Eintritt bleibt stehen — sie ist eine Merkwürdigkeit, die man sehen soll.
  */
  type Tageszeile = { d: string; entry?: WithId<TimeEntry>; holiday: string | null; zeit: string | null };
  const days = tageDesMonats(jahr, monat).flatMap((d): Tageszeile[] => {
    const holiday = getAustrianHolidayName(new Date(`${d}T00:00:00`));
    const amTag = monthEntries
      .filter((e) => e.date === d)
      .sort((a, b) => (a.startTime ?? '').localeCompare(b.startTime ?? ''));
    if (amTag.length === 0) {
      if (u.appStartDate && d < u.appStartDate) return [];
      return holiday ? [{ d, entry: undefined, holiday, zeit: null }] : [];
    }
    return amTag.map((entry) => ({
      d,
      entry,
      holiday,
      zeit: entry.startTime && entry.endTime ? `${entry.startTime}–${entry.endTime}` : null,
    }));
  });

  /* Die Art als Wort (Auftrag 3.3.1) — Abwesenheit und Feiertag als Marke, nicht als eingefärbte Zeile. */
  const status = (x: Tageszeile) =>
    !x.entry ? (
      <Marke>{x.holiday}</Marke>
    ) : x.entry.status === 'Anwesend' ? (
      <span className="text-ink-muted">Anwesend</span>
    ) : (
      <Marke>{tagesStatusName(x.entry.status, x.entry.comment)}</Marke>
    );

  /* Die Aktionen je Art — wie in der Karte. */
  const actions = (e: WithId<TimeEntry>) =>
    e.isBilled ? (
      // Verrechnete Einträge sind Rechnungsgrundlage und bleiben unangetastet.
      <Marke>verrechnet</Marke>
    ) : e.krankmeldungId ? (
      // Ein Tag einer Krankmeldung wird nur über sie geändert — Ende ändern oder löschen.
      <Button variant="ghost" onClick={() => onMeldung(e.krankmeldungId!)}>
        Krankmeldung
      </Button>
    ) : e.freistellungId ? (
      <FreistellungKnopf />
    ) : e.vacationId ? (
      // Ein Tag aus einem genehmigten Antrag ändert sich nur über den Antrag.
      <AntragKnopf eintrag={e} />
    ) : (
      // Stift und Papierkorb wie in jeder Zeile (E74); der Name nennt den Tag.
      <>
        <BearbeitenKnopf label={`${tagKurz(e.date)} bearbeiten`} onClick={() => onBearbeiten(e)} />
        <LoeschenKnopf label={`${tagKurz(e.date)} löschen`} onClick={() => onLoeschen(e)} />
      </>
    );

  const eintraegeText = monthEntries.length === 1 ? '1 Eintrag' : `${monthEntries.length} Einträge`;
  /* Offene freie Angaben dieser Person im Monat (M06b) — die Zahl über dem Tagesnachweis. */
  const zfOffen = zeitfelder
    ? monthEntries.reduce((n, e) => {
      const o = zeitfelder.offen(e);
      return { fehlt: n.fehlt + o.fehlt.length, nachpflege: n.nachpflege + o.nachpflege.length };
    }, { fehlt: 0, nachpflege: 0 })
    : { fehlt: 0, nachpflege: 0 };
  const zukunftMarkiert = markierterWert && markierterWert.zustand === 'zukunft';

  return (
    <div ref={behaelter} className="pf">
      <p className="pf-ueber"><Angaben teile={[einstufung, ausgeschieden, <Nummer>{monatsName}</Nummer>]} /></p>

      {zukunftMarkiert && (
        <ul className="pf-liste">
          <li className="pf-zeile-markiert" data-markiert="ja">
            <span className="pf-zeile-text">
              <span className="pf-zeile-titel">{markierterWert.kurz}</span>
              <span className="pf-zeile-info">
                noch nichts gebucht
                {markierterWert.tagessollMin !== null && ` · Soll ${kurzeZeit(markierterWert.tagessollMin)}`}
              </span>
            </span>
            {onErfassen && <Button variant="secondary" onClick={() => onErfassen(markierterWert.tag)}>
              Zeit erfassen
            </Button>}
          </li>
        </ul>
      )}

      {/* Die Zahlen des Monats zuerst; wer das Fenster öffnet, will meist wissen, wie der Monat steht. */}
      <div className="pf-kennzahlen">
        <div className="pf-kennzahl">
          <p className="pf-kennzahl-name">{zeigtSaldo ? 'Saldo im Monat' : 'Gebucht im Monat'}</p>
          {/*
            RUHIG, NICHT KLEINER IN DER AUSSAGE (aus dem Betrieb, 24.09.2026:
            „der Saldo zu fett und gross, Rot auf Rot“): Tinte, halbfett, ohne
            Signalfarbe. Ohne Soll steht, was wirklich gemessen ist.
          */}
          <p className="pf-kennzahl-wert text-ink">
            {zeigtSaldo ? `${stats.saldoMin > 0 ? '+' : ''}${fmtMin(stats.saldoMin)}` : fmtMin(stats.istMin)}
          </p>
        </div>
        {zeigtSaldo && u.appStartDate && (
          <div className="pf-kennzahl">
            <p className="pf-kennzahl-name">Gesamtsaldo</p>
            <Gesamtsaldo profil={u} halbeTage={halbeTage} saldoH={gesamtsaldoH}
              buchungen={Array.isArray(buchungen) ? summenText(buchungen) : null} />
          </div>
        )}
        {/*
          NUR DER WERT, DIE ERGÄNZUNG KLEIN DARUNTER (Testbericht Runde 5, G6):
          „Resturlaub / 1,96 Tage Resturlaub“ nannte die Beschriftung zweimal.
        */}
        {!deaktiviert && <div className="pf-kennzahl" data-testid="resturlaub">
          {/* Z5: der Stand am Monatsende; was danach schon genehmigt ist, eigens. */}
          <p className="pf-kennzahl-name">Rest am Monatsende</p>
          {urlaubUnbekannt ? (
            /* Unbekannt statt null (Z7): ohne den genommenen Urlaub stünde der volle Anspruch da. */
            <p className="pf-kennzahl-wert text-ink-muted">unbekannt</p>
          ) : (
            <p className={`pf-kennzahl-wert ${stats.urlaubRest < 5 ? 'text-warning' : 'text-ink'}`}>
              {tageZahl(stats.urlaubRest)} {Math.abs(stats.urlaubRest) === 1 ? 'Tag' : 'Tage'}
            </p>
          )}
          {!urlaubUnbekannt && stats.urlaubVerplant > 0 && (
            <p className="pf-kennzahl-text">davon verplant: {tageWort(stats.urlaubVerplant)}</p>
          )}
          {!urlaubUnbekannt && stats.urlaubAngepasst !== 0 && (
            <p className="pf-kennzahl-text">Anspruch angepasst: {vorzeichenTage(stats.urlaubAngepasst)}</p>
          )}
        </div>}
      </div>

      {zeigtSaldo && (
        <p className="pf-gebucht">
          {fmtMin(stats.istMin)} von {fmtMin(stats.sollMin)} Soll
          {stats.istLaufend && ' bisher'} · gebucht
        </p>
      )}

      {deaktiviert && (
        <div className="mt-2">
          <Hinweiszeile>
            {u.austritt ? (
              <p>
                Ausgetreten am {datumAT(u.austritt)}. Soll und Saldo rechnen bis zu diesem Tag und gehen so in die
                Monats-CSV. Den Resturlaub beim Austritt (Ersatzleistung) rechnet die Lohnverrechnung.
                {u.wiedereintritt && ` Seit ${datumAT(u.wiedereintritt.ab)} läuft ein neues Dienstverhältnis mit eigenem Zeitkonto.`}
              </p>
            ) : (
              <p>
                Das Konto ist deaktiviert, ein Austrittsdatum ist nicht hinterlegt — Soll und Saldo wären geraten
                und stehen deshalb nicht da. Mit dem Austrittsdatum in der Benutzerakte rechnen sie bis zum
                letzten Tag; den Resturlaub beim Austritt rechnet die Lohnverrechnung.
              </p>
            )}
          </Hinweiszeile>
        </div>
      )}

      {!stats.hasConfig && !deaktiviert && (
        <div className="mt-2">
          <Hinweiszeile stufe="warn">
            <p>
              Für diesen Mitarbeiter ist kein Eintrittsdatum hinterlegt. Ohne das
              lässt sich kein Soll berechnen — die Zahlen oben sind deshalb kein
              Rückstand, sondern keine Aussage. Nachtragen in der
              Benutzerverwaltung.
            </p>
          </Hinweiszeile>
        </div>
      )}

      {completeness.missingCount > 0 && (
        <section className={fehlendeOffen ? 'pf-fehltage-offen' : 'pf-fehltage'} aria-label="Arbeitstage ohne Buchung">
          <h3 className="pf-fehltage-titel">
            {completeness.missingCount === 1
              ? '1 Arbeitstag ohne Buchung'
              : `${completeness.missingCount} Arbeitstage ohne Buchung`}
          </h3>
          <button
            type="button"
            className="pf-fehltage-schalter"
            aria-expanded={fehlendeOffen}
            aria-controls={fehlendeId}
            onClick={() => onFehlendeOffen(!fehlendeOffen)}
          >
            <span>{completeness.missingCount} {completeness.missingCount === 1 ? 'Arbeitstag' : 'Arbeitstage'} ohne Buchung</span>
            <span className="pf-fehltage-aktion">{fehlendeOffen ? 'Ausblenden' : 'Anzeigen'}</span>
          </button>
          {sollDerFehltage !== null && (
            <p className="pf-fehltage-soll">
              {completeness.missingCount === 1 ? 'Soll' : 'Soll je'} <Nummer>{kurzeZeit(sollDerFehltage)}</Nummer>
            </p>
          )}
          <ul id={fehlendeId} className="pf-fehltage-liste">
            {completeness.missingDates.map((d) => {
              const soll = sollAm(d);
              const an = d === markiert;
              const inhalt = (
                <>
                  <span className="pf-zeile-titel">{tagKurz(d)}</span>
                  {soll !== null && soll !== sollDerFehltage && <span className="pf-zeile-info">Soll <Nummer>{kurzeZeit(soll)}</Nummer></span>}
                </>
              );
              return (
                <li key={d} className={an ? 'pf-zeile-markiert' : 'pf-zeile'} data-markiert={an ? 'ja' : undefined}>
                  {/* DIE GANZE ZEILE ERFASST DIE ZEIT (D4-I6) — vorher stand an jeder ein eigener Knopf. */}
                  {onErfassen ? (
                    <button type="button" className="pf-fehltag" onClick={() => onErfassen(d)} aria-label={`Zeit erfassen für ${tagKurz(d)}`}>
                      {inhalt}
                      <Icon name="weiter" size={16} className="zeile-pfeil" />
                    </button>
                  ) : inhalt}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {grenzDaten.stand && grenzDaten.stand.faelle.some(({ person }) => person.uid === u.uid) && (
        <section aria-label="Arbeitszeitgrenzen dieser Person">
          <h3 className="pf-abschnitt">Arbeitszeitgrenzen</h3>
          <GrenzListe companyId={companyId} daten={grenzDaten} onKorrigieren={onKorrigieren} nurPerson={u.uid} />
        </section>
      )}

      {(zfOffen.fehlt > 0 || zfOffen.nachpflege > 0) && (
        <p className="pf-text" data-testid="zeitfelder-offen">
          Freie Angaben:{' '}
          {[
            zfOffen.fehlt > 0 && `${zfOffen.fehlt} ${zfOffen.fehlt === 1 ? 'fehlt' : 'fehlen'}`,
            zfOffen.nachpflege > 0 && `${zfOffen.nachpflege} zur Nachpflege`,
          ].filter(Boolean).join(', ')}
        </p>
      )}

      <section aria-label="Tagesnachweis">
        <div className="pf-nachweis-kopf">
          <h3 className="pf-abschnitt">Tagesnachweis · <span className="whitespace-nowrap">{eintraegeText}</span></h3>
          <button type="button" className="link-still" aria-expanded={kalender} onClick={() => setKalender((an) => !an)}>
            {kalender ? 'Kalender ausblenden' : 'Kalender anzeigen'}
          </button>
        </div>
        {kalender && <PersonKalender name={u.name} werte={monatsWerte} ausgewaehlt={markiert} onTag={(tag) => {
          if (completeness.missingDates.includes(tag)) onFehlendeOffen(true);
          setMarkiert(tag);
        }} />}
        <ul className="pf-liste" aria-label={`Tagesnachweis ${u.name}`}>
          {days.map((x) => {
            const an = x.d === markiert;
            return (
              // Der Schlüssel hängt am EINTRAG: zwei Buchungen desselben Tages hätten sonst denselben.
              <li key={x.entry?.id ?? x.d} className={an ? 'pf-zeile-markiert' : 'pf-zeile'} data-markiert={an ? 'ja' : undefined}>
                <span className="pf-zeile-text">
                  <span className="pf-zeile-kopf">
                    <span className="pf-zeile-titel">{tagKurz(x.d)}</span>
                    {status(x)}
                    {/* Notdienst und Nachtarbeit gehören NEBEN den Status: sie hängen an einem Zuschlag. */}
                    {x.entry && <Zeitmarker eintrag={x.entry} nacht={nacht} />}
                  </span>
                  {x.entry && (() => {
                    /*
                      WAS DER EINTRAG HAT, NICHT ZWEI STRICHE (Testbericht
                      Runde 7, R7-G3): der Schultag stand als „— · —“ da,
                      Unterricht und Weg fehlten. Eine Arbeitszeit behält
                      Zeit und Kunde (ohne Angabe ein Strich, wie bisher);
                      eine Abwesenheit zeigt nur, was sie mitbringt.
                    */
                    const teile = x.entry.status === 'Anwesend'
                      ? [<Nummer>{x.zeit ?? '—'}</Nummer>, x.entry.customerName ?? '—', gezaehlteWegzeit(x.entry) > 0 && `mit ${fmtMin(gezaehlteWegzeit(x.entry))} Wegzeit`].filter(Boolean)
                      : x.entry.status === 'Berufsschule'
                        ? schultagAngaben(x.entry)
                        : [x.zeit && <Nummer>{x.zeit}</Nummer>].filter(Boolean);
                    return teile.length > 0 && (
                      <span className="pf-zeile-info">
                        <Angaben teile={teile} />
                      </span>
                    );
                  })()}
                  {x.entry && zeitfelder && (
                    <ZeitfeldAngaben
                      definitionen={zeitfelder.definitionen}
                      werte={zeitfelder.werte.get(x.entry.id)}
                      offen={zeitfelder.offen(x.entry)}
                    />
                  )}
                </span>
                <span className="pf-zeile-wert">{x.entry ? fmtMin(zeitkontoMin(x.entry)) : '—'}</span>
                {x.entry && <span className="pf-aktionen">{actions(x.entry)}</span>}
              </li>
            );
          })}
          <li className="pf-summe">
            <span>{eintraegeText}</span>
            <span>{fmtMin(stats.istMin)}</span>
          </li>
        </ul>
      </section>

      {zeigtSaldo && (
        <BuchungsListe liste={buchungen} darfAendern={!!zeitkontoBuchen} onNeu={() => setEintragen(true)} onGeaendert={buchungGeaendert} />
      )}
      {zeitkontoBuchen && u.appStartDate && (
        <BuchungEintragen
          offen={eintragen} uid={u.uid} name={u.name} saldoH={gesamtsaldoH} ab={u.appStartDate} bis={kontoBis}
          vorgabeTag={kontoBis && kontoBis < zeitkontoBuchen.vorgabeTag ? kontoBis : zeitkontoBuchen.vorgabeTag}
          ueberstundenMin={zeitkontoBuchen.ueberstundenMin === undefined || !Array.isArray(buchungen) ? undefined
            // Was in diesem Monat schon ausbezahlt ist, steht nicht noch einmal im Vorschlag — ohne die Liste gibt es deshalb keinen.
            : zeitkontoBuchen.ueberstundenMin + buchungen
              .filter((b) => b.art === 'ausbezahlt' && b.tag.startsWith(`${jahr}-${String(monat + 1).padStart(2, '0')}`))
              .reduce((n, b) => n + b.minuten, 0)}
          onCancel={() => setEintragen(false)}
          onFertig={() => { setEintragen(false); buchungGeaendert(); }}
        />
      )}

      <details className="pf-kontodetails">
        <summary className="weiteres-kopf">Abwesenheiten und Zeitkonto</summary>
        <p className="pf-text">
          <Angaben teile={teile} />
        </p>
        {/*
          DIE ZAHLEN BLEIBEN, DER ERKLAERSATZ STEHT IM „i“ (im Fenster bleibt es
          an seinem Platz). Übrig bleibt das Wort „laufend“.
        */}
        <p className="pf-text-klein">
          {/*
            MIT EIGENEM TAGESSOLL JE WOCHENTAG die einzelnen Tage (Runde 5, G6):
            „Tagessoll 08:00“ war der Durchschnitt, die Akte führte 8,5 / … / 6.
            Mit der Arbeitszeit des Monats (Z3) — wie Wochenstunden und Tagessoll aus `calcMonthStats`.
          */}
          <Angaben teile={[
            <>Tagessoll {hatTagessoll(imMonat) ? tagessollText(imMonat.tagessoll!) : <Nummer>{fmtDauer(Math.round(stats.dailyTargetH * 60))}</Nummer>}</>,
            <>Wochenstunden <Nummer>{fmtDauer(Math.round(stats.weeklyTarget * 60))}</Nummer></>,
            stats.requiredDays === 1 ? '1 Solltag' : `${tageZahl(stats.requiredDays)} Solltage`,
            stats.holidaysInMonth > 0 && (stats.holidaysInMonth === 1 ? '1 Feiertag' : `${stats.holidaysInMonth} Feiertage`),
            stats.hasConfig && stats.istLaufend && (
              <>
                laufend
                <InfoHint about="der laufende Monat">
                  Gezählt sind die Solltage bis gestern. Die Zahl wächst mit jedem
                  Arbeitstag und ist erst nach Monatsende endgültig — ein Rückstand
                  mitten im Monat ist deshalb noch keine Aussage.
                </InfoHint>
              </>
            ),
          ]} />
        </p>
      </details>

      {/*
        DAS ÄNDERUNGSPROTOKOLL DES MONATS (E50), zugeklappt wie die Zeile
        darüber und erst auf Klick geladen. Auch gelöschte Buchungen stehen
        darin — die Liste oben kennt sie nicht mehr.
      */}
      <Aenderungsprotokoll
        key={`${u.uid}-${jahr}-${monat}`}
        stil="pf"
        mitTag
        titel="Änderungsprotokoll des Monats"
        felder={zeitfelder?.definitionen}
        laden={() => {
          const tage = tageDesMonats(jahr, monat);
          return listVerlaufZeitraum(companyId, u.uid, tage[0], tage[tage.length - 1]);
        }}
      />

      {/* U4: eine gefüllte Hauptaktion, eine zweite, der Bericht im ⋯. */}
      <div className="pf-fuss">
        <Fensteraktionen
          about="Person im Monat"
          haupt={onErfassen ? <Button onClick={() => onErfassen(null)}>Zeit erfassen</Button> : null}
          zweit={<Button variant="secondary" onClick={onCsv}>Monat als CSV</Button>}
          weitere={[
            { label: 'Bericht für Zeitraum', onSelect: onBericht },
            ...(zeitkontoBuchen && zeigtSaldo && u.appStartDate ? [{ label: 'Auszahlung eintragen', onSelect: () => setEintragen(true) }] : []),
          ]}
        />
      </div>
    </div>
  );
}

/** Der Wert, der am öftesten vorkommt (bei Gleichstand der erste); ohne Werte `null`. */
function haeufigstes(werte: readonly number[]): number | null {
  const wieOft = (w: number) => werte.filter((x) => x === w).length;
  return werte.reduce<number | null>((bisher, w) => (bisher === null || wieOft(w) > wieOft(bisher) ? w : bisher), null);
}

/** Die Wochentage in der Reihenfolge der Woche, wie in der Benutzerakte. */
const WOCHENTAGE: [number, string][] = [[1, 'Mo'], [2, 'Di'], [3, 'Mi'], [4, 'Do'], [5, 'Fr'], [6, 'Sa'], [0, 'So']];

/** „Mo 08:30, Di 08:30, … Fr 06:00 Std“ — das eigene Tagessoll je Wochentag. */
function tagessollText(tagessoll: Record<string, number>): string {
  const tage = WOCHENTAGE.filter(([n]) => typeof tagessoll[String(n)] === 'number')
    .map(([n, wort]) => `${wort} ${fmtMin(Math.round(tagessoll[String(n)] * 60))}`);
  return `${tage.join(', ')} Std`;
}
