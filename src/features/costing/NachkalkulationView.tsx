import { useEffect, useMemo, useState } from 'react';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { useAuth } from '@/app/AuthContext';
import { canAccess, zusatzrechte } from '@/app/navigation';
import { baustellenListe, type BaustellenListe } from '@/lib/db/projects';
import { margenTon } from './nachkalkulation';
import { rechneBaustellen, schlechtesteZuerst, type NachkalkulationZeile } from './nachkalkulationLaden';
import NachkalkulationDetail from './NachkalkulationDetail';
import { erloesHerkunft, marge, lueckenKurz, zeichenVon } from './nachkalkulationText';
import { kostensaetze, type Kostensaetze } from '@/lib/db/kosten';
import type { Project } from '@/types';
import type { WithId } from '@/lib/db/core';
import Abschnitt from '@/components/Abschnitt';
import Card from '@/components/Card';
import { Zustand } from '@/components/Badge';
import LotZeichnung from '@/components/LotZeichnung';
import { Masslinie } from '@/components/Planlinie';
import PageHeader from '@/components/PageHeader';
import { List, ListRow } from '@/components/ListRow';
import Metric, { MetricRow } from '@/components/Metric';
import Button from '@/components/Button';
import { Listenleiste, MehrAnzeigen, Segmente } from '@/components/LotBausteine';
import { ErrorState, EmptyState, SkeletonList } from '@/components/States';
import InfoHint from '@/components/InfoHint';
import KnopfLink from '@/components/KnopfLink';
import { euro } from '@/lib/betrag';
import { grundAus } from '@/lib/fehlerGrund';
import { todayStr } from '@/lib/time';
import { abfrageSpeicher, schluessel, useZwischengespeichert } from '@/lib/zwischenspeicher';

/** Wie viele Baustellen gleichzeitig gerechnet werden. */
const BAUSTELLEN_JE_LAUF = 25;

type Auswahl = 'Aktiv' | 'Abgeschlossen';

/**
 * DIE GRUPPEN DER LISTE (V11): was eine Entscheidung braucht, zuoberst. Vorher
 * eine Liste nach Marge — eine Baustelle mit fehlenden Einkaufspreisen stand
 * mit ihrer zu hohen Marge ganz unten. Dieselbe Einteilung wie die Kennzahlen
 * darüber (`margenTon`); innerhalb der Gruppe bleibt die Reihenfolge.
 */
const GRUPPEN = [
  { ton: 'schlecht', titel: 'Mit Verlust' },
  { ton: 'achtung', titel: 'Zu prüfen' },
  { ton: 'ruht', titel: 'Ohne Erlös' },
  { ton: 'gut', titel: 'In Ordnung' },
] as const;

/**
 * „Laufend“ heißt Aktiv ODER Pausiert (Befund 09.11.2026), wie in der
 * Baustellenwahl (`BaustellenSelect`): eine pausierte Baustelle ist nicht
 * abgeschlossen, und vorher stand sie in keiner der beiden Auswahlen — ihre
 * Zahlen waren nirgends zu sehen.
 */
const STATUS_DER: Record<Auswahl, readonly string[]> = { Aktiv: ['Aktiv', 'Pausiert'], Abgeschlossen: ['Abgeschlossen'] };

/** Wie viele Baustellen eine Auswahl hat — gezählt von der Datenbank, nicht aus den geholten Zeilen. */
const zahlVon = (liste: BaustellenListe | undefined, status: Auswahl): number =>
  (liste?.gruppen ?? []).filter((g) => STATUS_DER[status].includes(g.status)).reduce((n, g) => n + g.anzahl, 0);

/** Die Baustellen einer Auswahl, die gerechnet werden: die jüngsten zuerst — abgeschlossene sind dann noch im Gedächtnis. */
function auswahlVon(liste: BaustellenListe | undefined, status: Auswahl, anzahl: number): WithId<Project>[] {
  return (liste?.gruppen ?? [])
    .filter((g) => STATUS_DER[status].includes(g.status))
    .flatMap((g) => g.zeilen)
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || b.projectNumber.localeCompare(a.projectNumber))
    .slice(0, anzahl);
}

const inTeilen = <T,>(alle: readonly T[]): T[][] =>
  Array.from({ length: Math.ceil(alle.length / BAUSTELLEN_JE_LAUF) }, (_, i) => alle.slice(i * BAUSTELLEN_JE_LAUF, (i + 1) * BAUSTELLEN_JE_LAUF));

/**
 * Nachkalkulation — hat die Baustelle Geld verdient?
 *
 * Die Budget-Ampel in der Projektauswertung vergleicht Stunden gegen
 * Stundenbudget: sie sagt, ob mehr gearbeitet wurde als geplant. Sie sagt
 * nicht, ob dabei etwas übrig geblieben ist. Eine Baustelle kann im
 * Stundenbudget bleiben und trotzdem Verlust machen, wenn der Preis zu
 * niedrig kalkuliert war.
 *
 * Nur für die Geschäftsführung: hier stehen Margen.
 */
export default function NachkalkulationView() {
  const { user, company } = useAuth();
  const companyId = user?.companyId ?? '';

  /*
    Kostensätze und Einkaufspreise liegen seit dem 29.09.2026 in eigenen
    Tabellen, die nur die Spitze liest (offene Punkte B1) — nicht mehr am
    Betrieb und am Artikel, die jeder lesen kann.

    ZWISCHENGESPEICHERT (Auftrag 04.11.2026): beim zweiten Besuch steht der
    letzte Stand sofort da und wird im Hintergrund nachgesehen, wie auf den
    anderen Seiten (`zwischenspeicher.ts`).
  */
  const kostenAbfrage = useZwischengespeichert<Kostensaetze | null>({
    queryKey: user ? schluessel('nachkalkulationKosten', user) : ['nachkalkulationKosten'],
    enabled: !!user,
    queryFn: () => kostensaetze(companyId),
  });
  const kosten = kostenAbfrage.data ?? null;

  const [gewaehlt, setGewaehlt] = useState<Auswahl | null>(null);
  const [anzahl, setAnzahl] = useState<Record<Auswahl, number>>({ Aktiv: BAUSTELLEN_JE_LAUF, Abgeschlossen: BAUSTELLEN_JE_LAUF });
  const [suche, setSuche] = useState('');
  const [begriff, setBegriff] = useState('');
  useEffect(() => {
    // Kurz nach dem letzten Tastendruck: jeder Treffer wird auch gerechnet.
    const t = setTimeout(() => setBegriff(suche.trim()), suche.trim() ? 300 : 0);
    return () => clearTimeout(t);
  }, [suche]);
  // Eine neue Suche beginnt wieder oben.
  useEffect(() => setAnzahl({ Aktiv: BAUSTELLEN_JE_LAUF, Abgeschlossen: BAUSTELLEN_JE_LAUF }), [begriff]);

  /*
    ALLE BAUSTELLEN SIND ERREICHBAR (G-15, Durchsicht 23.11.2026). Vorher
    kamen die jüngsten 300, ohne dass es jemand sagte: ein Betrieb mit vielen
    Kleinaufträgen erreicht das in einem Jahr, und was davor lag, gab es hier
    nicht. Jetzt zählt und sucht die Datenbank über alle, mit derselben
    Funktion wie die Baustellenliste; geholt wird nur, was gerechnet wird.
  */
  const liste = useZwischengespeichert<BaustellenListe>({
    queryKey: user ? schluessel('nachkalkulationBaustellen', user, begriff, anzahl) : ['nachkalkulationBaustellen'],
    enabled: !!user,
    queryFn: () => baustellenListe({
      heute: todayStr(),
      status: 'alle',
      begriff,
      anzahl: { Aktiv: anzahl.Aktiv, Pausiert: anzahl.Aktiv, Abgeschlossen: anzahl.Abgeschlossen, 'Ohne Status': 0 },
    }),
    // Beim Suchen und Nachladen bleibt die Liste stehen, bis die neue da ist.
    placeholderData: (alt) => alt,
  });

  /*
    OHNE ABGESCHLOSSENE BAUSTELLE BEGINNT DIE ANSICHT BEI DEN LAUFENDEN.
    Ein neuer Betrieb sah sonst „Keine Baustelle in dieser Auswahl", obwohl
    zwei laufende Baustellen Zahlen hätten (Prüflauf 24.09.2026, L7). Hat
    jemand selbst gewählt, bleibt seine Wahl — und wer zu suchen beginnt,
    behält die, die er gerade sieht.
  */
  const status: Auswahl = gewaehlt
    ?? (zahlVon(liste.data, 'Abgeschlossen') === 0 && zahlVon(liste.data, 'Aktiv') > 0 ? 'Aktiv' : 'Abgeschlossen');
  const andere: Auswahl = status === 'Aktiv' ? 'Abgeschlossen' : 'Aktiv';

  /*
    EINE ABFRAGE JE 25 BAUSTELLEN, GEMERKT (Auftrag 04.11.2026: „beim
    Tabwechsel wird Inhalt oft noch nachgeladen“). Vorher rechnete jeder
    Wechsel zwischen „Abgeschlossen“ und „Laufend“ alles neu, auch zurück zur
    eben gesehenen Auswahl. Jetzt hängt das Ergebnis an Auswahl, Baustellen
    und Kostensätzen; steht die eine Auswahl, wird die andere im Hintergrund
    gerechnet — der Wechsel zeigt sie sofort. „Weitere anzeigen“ rechnet nur
    die nächsten 25 dazu.
  */
  const abfrageFuer = (st: Auswahl, baustellen: WithId<Project>[]) => ({
    queryKey: user
      ? schluessel('nachkalkulation', user, st, baustellen.map((p) => `${p.id}:${p.projectNumber}`), kosten)
      : ['nachkalkulation'],
    queryFn: () => rechneBaustellen(companyId, baustellen, kosten as Kostensaetze),
  });
  const auswahl = useMemo(() => auswahlVon(liste.data, status, anzahl[status]), [liste.data, status, anzahl]);
  // `useQueries` steht hier und nicht bei `useZwischengespeichert`: dort läge es bei jedem Start vor dem ersten Bild (`bausteinSchnitt`).
  const teile = useQueries({
    queries: inTeilen(auswahl).map((b) => ({ ...abfrageFuer(status, b), enabled: !!user && !!kosten })),
  }, abfrageSpeicher) as UseQueryResult<NachkalkulationZeile[], Error>[];
  const fertig = teile.length > 0 && teile.every((t) => t.isSuccess);
  useEffect(() => {
    const [erste] = inTeilen(auswahlVon(liste.data, andere, BAUSTELLEN_JE_LAUF));
    if (!user || !kosten || !fertig || !erste) return;
    // Schlägt das Vorrechnen fehl, rechnet der Wechsel selbst und sagt es dann.
    abfrageSpeicher.ensureQueryData(abfrageFuer(andere, erste)).catch(() => undefined);
    // Am Inhalt hängen, nicht an der Identität der Funktion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, kosten, fertig, andere, liste.data]);

  // Was gerechnet ist, steht da; ein weiterer Teil kommt dazu, ohne die Liste wegzunehmen.
  const gerechnet = teile.flatMap((t) => (t.data ? [t.data] : []));
  const ergebnisse: NachkalkulationZeile[] | null = auswahl.length === 0
    // Beim Suchen steht noch die vorige Antwort da: „nichts gefunden“ gilt erst mit der neuen.
    ? (liste.data && !liste.isPlaceholderData ? [] : null)
    : gerechnet.length ? gerechnet.flat().sort(schlechtesteZuerst) : null;
  const grundFehler = kostenAbfrage.isError ? kostenAbfrage : liste.isError ? liste : null;
  const teilFehler = teile.filter((t) => t.isError);
  const fehler = grundFehler
    ? grundAus(grundFehler.error, 'Baustellen oder Kostensätze konnten nicht geladen werden.')
    : teilFehler.length > 0
      ? 'Zeiten, Rechnungen, Angebote oder Materialpreise der Baustellen konnten nicht geladen werden.'
      : null;
  /*
    EIN FEHLER MIT NÄCHSTEM SCHRITT (V10, 13.11.2026; Auftrag 9.6): dieselbe
    Abfrage noch einmal — die Grundlage, wenn sie fehlt, sonst das Ergebnis.
    Vorher stand nur „Das hat nicht geklappt“ ohne Weg weiter.
  */
  const nochmal = () => {
    if (grundFehler) void grundFehler.refetch();
    else for (const t of teilFehler) void t.refetch();
  };

  /** Die Baustelle im Seitenfenster — über ihre Nummer, damit ein neuer Stand sie mitnimmt. */
  const [offen, setOffen] = useState<string | null>(null);
  const offeneZeile = ergebnisse?.find((k) => k.projectNumber === offen) ?? null;
  const katalogWeg = user && canAccess(user.role, '/lager', company?.modules, zusatzrechte(user, company))
    ? '/lager?reiter=katalog'
    : undefined;

  /*
    DIE KENNZAHLEN ZÄHLEN NUR, WAS DIE ZEILEN SCHON SAGEN: je Baustelle den
    Zustand aus `margenTon`. Eine Summe der Deckungsbeiträge steht bewusst
    nicht da — Baustellen ohne Erlös hätten sie mit ihren Personalkosten ins
    Minus gezogen, und eine solche Zahl wäre eine neue Rechnung, keine
    Darstellung.
  */
  const zaehlung = { schlecht: 0, achtung: 0, ruht: 0 };
  for (const k of ergebnisse ?? []) {
    const t = margenTon(k);
    if (t === 'schlecht' || t === 'achtung' || t === 'ruht') zaehlung[t] += 1;
  }
  const zahlInAuswahl = zahlVon(liste.data, status);
  const zahlAndere = begriff ? zahlVon(liste.data, andere) : 0;
  const loading = kostenAbfrage.isPending || liste.isPending;
  /** Scheitert eine Suche oder „weitere anzeigen“, bleibt die Seite stehen und der Fehler steht in der Karte. */
  const ersteFrage = !begriff && Object.values(anzahl).every((n) => n === BAUSTELLEN_JE_LAUF);
  const rechnetNoch = liste.isPlaceholderData || teile.some((t) => t.isPending);

  if (!user) return null;

  return (
    // Abstände der Designlinie „Fassung 3": 12 px am Telefon, 20 px am Schreibtisch.
    <div className="space-y-3 lg:space-y-5">
      <PageHeader
        ort="Geld"
        title="Nachkalkulation"
        subtitle="Erlös gegen Personal- und Materialkosten — je Baustelle"
        hilfe={
          <>
            „Mit Verlust“ heißt: der Deckungsbeitrag liegt unter null. „Zu prüfen“: unter 20 %
            Marge oder Material ohne Einkaufspreis. „Ohne Erlös“: weder Rechnung noch Angebot.
            „In Ordnung“: alles Übrige.
          </>
        }
        /*
          Höchstens vier Zahlen im Seitenkopf (E24): wie viele, und wie viele davon
          Aufmerksamkeit brauchen — für die Auswahl darunter, deshalb nennt der
          Zusatz bei „Baustellen“, welche es sind. Was die anderen drei meinen,
          steht in der Hilfe.
        */
        stand={kosten && !loading && ergebnisse && ergebnisse.length > 0 ? (
          <MetricRow>
            <Metric
              label="Baustellen"
              value={ergebnisse.length}
              hint={zahlInAuswahl > ergebnisse.length ? `die ${ergebnisse.length} jüngsten von ${zahlInAuswahl}` : status === 'Aktiv' ? 'laufend' : 'abgeschlossen'}
            />
            <Metric
              label="Mit Verlust"
              value={zaehlung.schlecht}
              tone={zaehlung.schlecht > 0 ? 'danger' : 'default'}
            />
            <Metric label="Zu prüfen" value={zaehlung.achtung} />
            <Metric label="Ohne Erlös" value={zaehlung.ruht} />
          </MetricRow>
        ) : undefined}
      />


      {/*
        Ohne interne Kostensaetze laesst sich nichts rechnen. Das ausdruecklich
        sagen und den Weg zeigen, statt eine leere Liste zu zeigen, die wie ein
        Fehler aussieht.
      */}
      {loading ? (
        <Card buendig>
          <div className="p-4">
            <SkeletonList rows={4} />
          </div>
        </Card>
      ) : (kostenAbfrage.isError && kostenAbfrage.data === undefined) || (liste.isError && !liste.data && ersteFrage) ? (
        /* Nicht geladen ist nicht „Kostensätze fehlen“: das wäre ein falscher Weg in die Einstellungen. */
        <ErrorState message={fehler ?? 'Die Nachkalkulation konnte nicht geladen werden.'} onRetry={nochmal} />
      ) : !kosten ? (
        /*
          EINE FEHLENDE VORAUSSETZUNG, KEINE LEERE (Planlinie § 6): die kleine
          Einrichtungs-Zeichnung wie bei den Firmendaten, nicht die große
          eines Leerzustands — hier fehlt keine Baustelle, sondern ein Satz.
        */
        <section className="lot-einrichtung nachkalk-einrichtung" aria-labelledby="nachkalk-saetze-fehlen">
          <LotZeichnung motiv="einrichtung" art="hinweis" />
          {/*
            EIN SATZ UND EIN KNOPF (D5, E86). Zwei Absätze Erklärung standen
            offen auf der Seite; warum der Verrechnungssatz nicht als Kosten
            taugt, steht jetzt in der Hilfe der Seite.
          */}
          <div>
            <h2 id="nachkalk-saetze-fehlen">Kostensätze fehlen</h2>
            <p className="mt-1">
              Gerechnet wird, sobald feststeht, was eine Arbeitsstunde den Betrieb kostet.
            </p>
            <InfoHint about="Kostensätze">
              Für die Nachkalkulation wird gebraucht, was eine Arbeitsstunde den <strong>Betrieb
              kostet</strong> — Lohn, Lohnnebenkosten und anteilige Gemeinkosten. Das ist eine
              andere Zahl als der Verrechnungssatz, der den Erlös bestimmt. Würde man den
              Verrechnungssatz als Kosten ansetzen, ergäbe jede Baustelle eine Marge von null —
              und das sähe aus wie ein Ergebnis. Eingetragen werden sie unter Einstellungen ›
              Sätze und Kosten › Interne Kostensätze.
            </InfoHint>
            <div className="mt-3">
              <KnopfLink to="/settings/saetze">Kostensätze eintragen</KnopfLink>
            </div>
          </div>
        </section>
      ) : (
        <>
          {/*
            DIE AUSWAHL ALS SEGMENTE (Linie „Lot“): zwei Werte, ein Tipp —
            statt einer Auswahlliste in einer eigenen Karte. Die Erklärung
            dazu steht hinter dem „i“ (und damit in „Hilfe zu dieser Seite“);
            was sich MIT der Auswahl ändert, bleibt sichtbar: das ist keine
            Erklärung, sondern eine Aussage über das, was gerade dasteht.
          */}
          <Listenleiste
            reiter={
              <Segmente
                name="Baustellen"
                werte={[
                  { wert: 'Abgeschlossen', text: 'Abgeschlossen' },
                  { wert: 'Aktiv', text: 'Laufend' },
                ]}
                wert={status}
                onChange={setGewaehlt}
              />
            }
            suche={{
              id: 'nachkalk-suche',
              wert: suche,
              onChange: (t) => { setGewaehlt(status); setSuche(t); },
              platzhalter: 'Kunde, Nummer oder Adresse',
              name: 'Baustelle suchen',
            }}
          />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <InfoHint about="die Auswahl">
              Ein <strong>laufender</strong> Stand ist ein Zwischenstand: es kommen noch
              Stunden dazu, und die Marge kann sich noch drehen. Laufend sind aktive und
              pausierte Baustellen. Bei{' '}
              <strong>abgeschlossenen</strong> Baustellen steht das Ergebnis fest. Gerechnet
              werden zuerst die {BAUSTELLEN_JE_LAUF} jüngsten, weitere auf Wunsch; die Suche geht
              über alle Baustellen des Betriebs.
            </InfoHint>
            {status === 'Aktiv' && (
              <p className="text-meta text-warning">Zwischenstand — es kommen noch Stunden dazu.</p>
            )}
          </div>

          {/* Scheitert nur das Nachsehen im Hintergrund, bleibt die Liste stehen und der Fehler darüber. */}
          {fehler && ergebnisse !== null && <ErrorState message={fehler} onRetry={nochmal} />}

          {/* Bündig: Baustellen als Zeilen von Kante zu Kante, darunter die
              Einschränkung als Zeile (Designlinie „Fassung 3"). */}
          <Card title="Ergebnis je Baustelle" buendig>
            {ergebnisse === null ? (
              <div className="p-4">
                {/* Nicht gerechnet ist nicht „lädt noch“: ohne Ergebnis steht der Fehler, kein Platzhalter. */}
                {fehler ? <ErrorState message={fehler} onRetry={nochmal} /> : <SkeletonList rows={4} />}
              </div>
            ) : ergebnisse.length === 0 ? (
              <EmptyState
                action={zahlAndere > 0 && (
                  <Button variant="secondary" onClick={() => setGewaehlt(andere)}>
                    {`${zahlAndere === 1 ? 'Eine' : zahlAndere} unter „${andere === 'Aktiv' ? 'Laufend' : 'Abgeschlossen'}“ ansehen`}
                  </Button>
                )}
              >
                {begriff ? `Keine Baustelle in dieser Auswahl passt zu „${begriff}“.` : 'Keine Baustelle in dieser Auswahl.'}
              </EmptyState>
            ) : (
              <>
                {/*
                  DAS WORT EINMAL ÜBER DER SPALTE (D3-T19), nicht unter jedem
                  Betrag. Für Vorlesehilfen bleibt es an der Zahl — sie lesen
                  die Zeile, nicht die Spalte.
                */}
                {GRUPPEN.map((g) => ({ ...g, zeilen: ergebnisse.filter((k) => margenTon(k) === g.ton) })).filter((g) => g.zeilen.length > 0).map((g, i) => (
                <Abschnitt key={g.ton} titel={g.titel} anzahl={g.zeilen.length}
                  link={i === 0 ? <span className="nachkalk-spalte" aria-hidden="true">Deckungsbeitrag</span> : undefined}>
                <List>
                  {g.zeilen.map((k) => {
                    /*
                      KOSTEN GEGEN ERLÖS ALS MASSLINIE (Planlinie B2): die
                      Kosten laufen gegen den Erlös als Grenze, ein Verlust
                      läuft rot über ihn hinaus; der Deckungsbeitrag steht als
                      Betrag daneben. Ohne Erlös gibt es keine Grenze und
                      damit keine Linie.

                      DIE ZEILE SAGT, WIE ES STEHT — DAS FENSTER, WARUM
                      (Auftrag 04.11.2026: „viel Text, sehr unübersichtlich“).
                      Bis dahin standen hier drei Zeilen: Personal und
                      Material, die Artikel ohne Einkaufspreis als ganzer
                      Satz, Stunden und Herkunft des Erlöses. Die Zeile nennt
                      jetzt nur die Herkunft und wie viele Artikel ohne Preis
                      sind; ein Tipp öffnet die Aufstellung.
                    */
                    const summe = k.personalkosten + k.materialkosten;
                    const herkunft = erloesHerkunft(k);
                    return (
                      <ListRow
                        key={k.projectNumber}
                        title={k.customerName}
                        nummer={k.projectNumber}
                        onOeffnen={() => setOffen(k.projectNumber)}
                        ausgewaehlt={offen === k.projectNumber}
                        pfeil
                        gestapelt
                        subtitle={(herkunft || k.materialLuecken.length > 0) && (
                          <span className="nachkalk-meta">
                            {herkunft && <span>{herkunft}</span>}
                            {k.materialLuecken.length > 0 && (
                              <span className="text-warning">{lueckenKurz(k.materialLuecken.length)}</span>
                            )}
                          </span>
                        )}
                        zustand={
                          <Zustand stand={zeichenVon(margenTon(k))}>
                            {k.margeProzent === null ? 'Keine Aussage' : marge(k.margeProzent)}
                          </Zustand>
                        }
                        wert={
                          <span className="zeile-zahlen">
                            {k.erloes > 0 && (
                              <span className="zeile-zahlen-linie">
                                <Masslinie
                                  schmal
                                  ist={summe}
                                  soll={k.erloes}
                                  istText={`Kosten ${euro(summe)}`}
                                  sollText={`Erlös ${euro(k.erloes)}`}
                                  name={`Kosten ${euro(summe)} von ${euro(k.erloes)} Erlös, Deckungsbeitrag ${euro(k.deckungsbeitrag)}`}
                                />
                              </span>
                            )}
                            <span className="zeile-zahlen-betrag">
                              {euro(k.deckungsbeitrag)}
                              <span className="sr-only"> Deckungsbeitrag</span>
                            </span>
                          </span>
                        }
                      />
                    );
                  })}
                </List>
                </Abschnitt>
                ))}
                <MehrAnzeigen
                  anzahl={Math.max(0, zahlInAuswahl - auswahl.length)}
                  laedt={rechnetNoch}
                  onClick={() => { setGewaehlt(status); setAnzahl((a) => ({ ...a, [status]: a[status] + BAUSTELLEN_JE_LAUF })); }}
                />

                {/*
                  „Deckungsbeitrag“ als „Gewinn“ zu lesen ist der naheliegende
                  Fehler, und darauf trifft jemand Entscheidungen. Der Satz
                  steht im Fenster bei der Zahl und hier in der Hilfe — unter
                  der Liste stand er ein zweites Mal (D3-T19).
                */}
                <InfoHint about="Deckungsbeitrag">
                  <strong>Deckungsbeitrag, nicht Gewinn:</strong> Gemeinkosten sind nicht
                  abgezogen, soweit sie nicht schon im Stundenkostensatz stecken.
                  Material zählt mit, soweit im Materialstamm ein <strong>Einkaufspreis</strong>
                  {' '}hinterlegt ist — gezählt wird, was auf den unterschriebenen
                  Handwerksscheinen steht. Artikel ohne Preis werden beim Namen genannt und
                  nicht geschätzt; solange dort etwas steht, ist der Deckungsbeitrag zu hoch.
                </InfoHint>
              </>
            )}
          </Card>

          <NachkalkulationDetail
            k={offeneZeile}
            laufend={status === 'Aktiv'}
            katalogWeg={katalogWeg}
            onClose={() => setOffen(null)}
          />
        </>
      )}
    </div>
  );
}
