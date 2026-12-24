import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from '@/app/AuthContext';
import { unterseitenFuer } from '@/app/navigation';
import { isTopLevel } from '@/lib/permissions';
import { uidFehler } from '@/lib/uid';
import { ibanFehler } from '@shared/iban';
import type { Company } from '@/types';
import { euro } from '@/lib/betrag';
import { aktiveModule, MODULE } from '@/lib/module';
import { praefixeVon } from '@/lib/praefixe';
import { INVOICE_DEFAULTS } from '@/features/invoices/assemble';
import { beurteile } from '@shared/laufStatus';
import Abschnitt from '@/components/Abschnitt';
import { Nummer } from '@/components/Angaben';
import Card from '@/components/Card';
import PageHeader from '@/components/PageHeader';
import { Suchfeld } from '@/components/LotBausteine';
import { List, ListRow } from '@/components/ListRow';
import { Zustand, type Stand } from '@/components/Badge';
import { EmptyState, SkeletonList } from '@/components/States';
import { Masslinie } from '@/components/Planlinie';
import { einrichtungZusatzLaden, einrichtungZusatzPunkte, type EinrichtungZusatz } from './einrichtungZusatz';

/**
 * DIE ÜBERSICHT DER EINSTELLUNGEN (Protokoll E9: „eine Seite mit Abschnitten,
 * Suche und Einrichtungsstand“).
 *
 * WARUM EINE ÜBERSICHT UND NICHT ALLES AUF EINER SEITE. Die Unterseiten
 * bleiben eigene Adressen (`/settings/<teil>`): sie stehen in Lesezeichen und
 * verschickten Meldungen, laden erst beim Öffnen und haben je eigene
 * Speichern-Knöpfe. Zehn Formulare untereinander wären 8 000 px am Telefon.
 * Die Übersicht beantwortet die beiden Fragen davor: „wo steht das?“ (Suche)
 * und „was fehlt noch?“ (Einrichtungsstand).
 *
 * WAS SIE ZEIGT, ENTSCHEIDET `navigation.ts` — dieselbe Liste, aus der die
 * Reiter entstehen. Eine Rolle sieht hier genau die Unterseiten, die sie
 * öffnen darf, nicht mehr.
 *
 * DER EINRICHTUNGSSTAND: Briefkopf, UID und Bank aus dem Betrieb, der
 * ohnehin geladen ist; seit 11.10.2026 dazu Kostensätze, Kontenrahmen und
 * Sicherung (`einrichtungZusatz.ts`) — drei kleine Abfragen, nur für die
 * Spitze. Der Basiszinssatz steht zentral und auf der Startseite, nicht hier.
 *
 * ERST VOLLSTÄNDIG, DANN SICHTBAR: bis alle drei da sind, stehen Platzhalter
 * in der Höhe der fertigen Liste. Sonst sprängen Zahl und Liste von drei auf
 * sechs Punkte, während man liest.
 *
 * IST ALLES ERLEDIGT, VERSCHWINDET ER (Auftrag 04.11.2026: „wenn der
 * Einrichtungsstand voll erfüllt ist, sollte er verschwinden“). Sechs Mal
 * „erledigt“ ist keine Auskunft mehr, sondern eine Karte, über die man
 * hinwegscrollt. Aus demselben Grund stehen seit V11 auch die einzelnen
 * erledigten Punkte hinter „Erledigt“, und „prüfen“ vor „offen“: oben steht
 * nur, was jemand tun muss. Er kommt von selbst wieder, sobald ein Punkt offen ist oder
 * „prüfen“ heißt — etwa eine Sicherung, die seit Tagen nicht lief. Die
 * Platzhalter stehen deshalb nur, wenn schon am Betrieb etwas offen ist und
 * die Karte sicher kommt; bei einem eingerichteten Betrieb stünde sonst bei
 * jedem Besuch kurz eine Karte da, die gleich wieder verschwindet.
 *
 * GRUPPEN MIT DEM GEGENWÄRTIGEN WERT (V11). Vierzehn gleiche Zeilen mit je
 * einer Reihe Stichwörter musste man lesen, um eine zu finden. Jetzt sagt die
 * Gruppe, wo man sucht, und die zweite Zeile, was gerade gilt — nur aus dem
 * Betrieb und den drei Abfragen oben, keine kommt dazu. Die Stichwörter
 * stehen bei der Suche und in „Hilfe zu dieser Seite“.
 */

/** Wonach jemand sucht, der die Unterseite meint — die Wörter ihrer Felder. */
const STICHWORTE: Record<string, string> = {
  meldungen: 'Benachrichtigungen, dieses Gerät, Darstellung hell und dunkel, Bewegung, Zwei-Faktor-Anmeldung, Passwort, eigene Nachrichten herunterladen',
  firma: 'Briefkopf, Anschrift, Logo, UID, Firmenbuch, IBAN, BIC, Bank, Farben',
  saetze: 'Stundensätze, Einstufung, Zuschläge, Nacht, Notdienst, Kostensätze, Materialaufschlag, Verkaufspreise, Preissprung, Preisvergleich, Katalog veraltet, Lager knapp ohne Mindestmenge',
  rechnung: 'Umsatzsteuer, Zahlungsziel, Skonto, Mahnspesen, Basiszinssatz, Anzahlungs- und Schlussrechnungen',
  nummern: 'Rechnungsnummer, Angebotsnummer, Baustellennummer, Kennzeichen des Fuhrparks',
  personal:
    'Urlaubsjahr, Übertrag, Verfallstag, Urlaub genehmigen, Wochenplan, Einsatzplan, Kalender-Abo, 24. und 31. Dezember, Nachtzeit, Überstunden, Sonderurlaub, Arztbesuch',
  konten: 'BMD, Debitoren, Anzahlungen, Erlöskonten, Steuercodes, Bankkonto, Kassa, Kartenzahlungen, Scheck, Skonti',
  support: 'Einblick gewähren, Support, bisherige Zugänge',
  zeitfelder: 'Eigene Angaben zur Zeitbuchung, Kostenstelle, Kilometer, Auftragsnummer, Pflichtfeld, Auswahl, Fassung',
  fahrzeuge: 'Kennzeichen, Standardfahrer, Fahrzeuglager, Kennzeichen aus Buchungen, Rücklagern durch den Fahrer',
  module: 'Bereiche ein- und ausschalten',
  sicherung: 'Nächtliche Sicherung, Daten herunterladen, Belegarchiv',
  papierkorb: 'Verworfene Angebote und Handwerksscheine, wiederherstellen, endgültig löschen, Hinweis nach Tagen (Frist)',
  nachrichten: 'Gemeldete Nachrichten, Aufbewahrung privater Gespräche, Löschfrist',
};

/**
 * Je Spalte (ab Schreibtisch zwei) die Gruppen in der Reihenfolge, in der
 * jemand sie braucht. Was hier fehlt, steht in der letzten Gruppe: eine neue
 * Unterseite in `navigation.ts` darf nie unauffindbar sein.
 */
const SPALTEN: { titel: string; pfade: string[] }[][] = [
  [
    { titel: 'Dein Konto', pfade: ['meldungen'] },
    { titel: 'Dein Betrieb', pfade: ['firma', 'personal', 'zeitfelder', 'fahrzeuge', 'module'] },
  ],
  [
    { titel: 'Geld und Belege', pfade: ['saetze', 'rechnung', 'nummern', 'konten'] },
    { titel: 'Daten und Zugriff', pfade: ['sicherung', 'nachrichten', 'papierkorb', 'support'] },
  ],
];
const EINGETEILT = new Set(SPALTEN.flat().flatMap((g) => g.pfade));

/** Was die Seite enthält, wo kein Wert vorliegt (oder noch lädt) — eine Zeile, wie der Wert. */
const INHALT: Record<string, string> = {
  meldungen: 'Meldungen, Darstellung und Passwort',
  zeitfelder: 'Eigene Angaben zur Zeitbuchung',
  fahrzeuge: 'Kennzeichen und Standardfahrer',
  konten: 'Konten für die Kanzlei',
  sicherung: 'Nächtliche Sicherung und Belegarchiv',
  support: 'Einblick gewähren und beenden',
};

const prozent = (anteil: number) => `${(anteil * 100).toLocaleString('de-AT', { maximumFractionDigits: 2 })} %`;

/** Was auf der Unterseite gerade gilt — nur aus schon Geladenem, sonst eine kurze Inhaltsangabe. */
function gegenwaertig(pfad: string, c: Company | null | undefined, z: EinrichtungZusatz | null): ReactNode {
  const r = { ...INVOICE_DEFAULTS, ...c?.rates };
  switch (pfad) {
    case 'firma':
      return [c?.name?.trim(), c?.ort?.trim()].filter(Boolean).join(', ') || 'Name und Anschrift fehlen';
    case 'saetze':
      return <>Stundensatz <Nummer>{euro(r.fach)}</Nummer>, Helfer <Nummer>{euro(r.helper)}</Nummer></>;
    case 'rechnung':
      return <><Nummer>{prozent(r.vatRate)}</Nummer> USt, Zahlungsziel <Nummer>{r.dueDays}</Nummer> {r.dueDays === 1 ? 'Tag' : 'Tage'}</>;
    case 'nummern': {
      const v = praefixeVon(c);
      const teile = [['Rechnung', v.rechnung], ['Angebot', v.angebot], ['Baustelle', v.baustelle]].filter(([, vorsatz]) => vorsatz);
      if (!teile.length) return 'Ohne Vorsatz';
      return teile.map(([wort, vorsatz], i) => <span key={wort}>{i > 0 && ', '}{wort} <Nummer>{vorsatz}</Nummer></span>);
    }
    case 'personal': {
      const [monat, tag] = (c?.urlaubJahresbeginn ?? '01-01').split('-').map(Number);
      return `Urlaubsjahr ab ${new Date(2000, monat - 1, tag).toLocaleDateString('de-AT', { day: 'numeric', month: 'long' })}`;
    }
    case 'module':
      return <><Nummer>{aktiveModule(c?.modules).size}</Nummer> von <Nummer>{MODULE.length}</Nummer> Bereichen eingeschaltet</>;
    case 'konten':
      return z && typeof z.konten === 'number' && z.konten > 0
        ? <><Nummer>{z.konten}</Nummer> {z.konten === 1 ? 'Konto' : 'Konten'} für die Kanzlei</>
        : INHALT.konten;
    case 'sicherung':
      // „unbekannt“ (nie gelaufen) steht schon im Einrichtungsstand, mit dem, was zu tun ist.
      return z?.sicherung ? beurteile(z.sicherung, Date.now()).text : INHALT.sicherung;
    case 'nachrichten':
      return c?.nachrichtenAufbewahrungMonate
        ? <>Private Gespräche <Nummer>{c.nachrichtenAufbewahrungMonate}</Nummer> Monate aufbewahrt</>
        : 'Private Gespräche ohne Frist aufbewahrt';
    case 'papierkorb':
      return c?.papierkorbFristTage
        ? <>Hinweis nach <Nummer>{c.papierkorbFristTage}</Nummer> {c.papierkorbFristTage === 1 ? 'Tag' : 'Tagen'}</>
        : 'Verworfene Angebote und Scheine';
    default:
      return INHALT[pfad] ?? STICHWORTE[pfad];
  }
}

export interface Einrichtungspunkt {
  titel: string;
  pfad: string;
  stand: Stand;
  wort: string;
  info: string;
}

/**
 * Was am Betrieb für Belege fehlt oder falsch ist — nur aus `company`.
 * Ausgelagert, damit es sich ohne Oberfläche prüfen lässt.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function einrichtungsstand(c: Company | null | undefined): Einrichtungspunkt[] {
  const anschrift = !!(c?.strasse || c?.addressLine) && !!c?.plz && !!c?.ort;
  const uid = (c?.vatId ?? '').trim();
  const uidFalsch = uid ? uidFehler(uid) : null;
  const iban = (c?.iban ?? '').trim();
  const ibanFalsch = iban ? ibanFehler(iban) : null;
  return [
    {
      titel: 'Briefkopf',
      pfad: 'firma',
      ...(c?.name?.trim() && anschrift
        ? { stand: 'ruht' as Stand, wort: 'erledigt', info: 'Firmenname und Anschrift' }
        : { stand: 'achtung' as Stand, wort: 'offen', info: 'Firmenname oder Anschrift fehlt — sie stehen auf jedem Beleg' }),
    },
    {
      titel: 'UID-Nummer',
      pfad: 'firma',
      ...(uidFalsch
        ? { stand: 'schlecht' as Stand, wort: 'prüfen', info: uidFalsch }
        : uid
          ? { stand: 'ruht' as Stand, wort: 'erledigt', info: uid }
          : { stand: 'achtung' as Stand, wort: 'offen', info: 'Keine UID hinterlegt — nötig, sobald der Betrieb eine hat' }),
    },
    {
      titel: 'Bankverbindung',
      pfad: 'firma',
      ...(ibanFalsch
        ? { stand: 'schlecht' as Stand, wort: 'prüfen', info: ibanFalsch }
        : iban
          ? { stand: 'ruht' as Stand, wort: 'erledigt', info: 'IBAN steht im Zahlungshinweis' }
          : { stand: 'achtung' as Stand, wort: 'offen', info: 'Keine IBAN — Rechnungen tragen sonst keinen Zahlungshinweis' }),
    },
  ];
}

export default function EinstellungenUebersicht() {
  const { user, company } = useAuth();
  const [suche, setSuche] = useState('');
  const [erledigtOffen, setErledigtOffen] = useState(false);
  const erledigtId = useId();
  const [zusatz, setZusatz] = useState<{ fuer: string; daten: EinrichtungZusatz } | null>(null);

  const seiten = useMemo(
    () =>
      user
        ? unterseitenFuer('/settings', user.role, { wochenplanFuerAlle: !!company?.wochenplanFuerAlle }, company?.modules).filter(
            (s) => s.pfad !== 'uebersicht',
          )
        : [],
    [user, company?.wochenplanFuerAlle, company?.modules],
  );

  const treffer = useMemo(() => {
    const q = suche.trim().toLocaleLowerCase('de');
    if (!q) return seiten;
    return seiten.filter((s) =>
      `${s.label} ${STICHWORTE[s.pfad] ?? ''}`.toLocaleLowerCase('de').includes(q),
    );
  }, [seiten, suche]);

  // Den Briefkopf pflegt die Spitze; nur sie bekommt den Stand dazu angezeigt.
  const darfFirma = !!user && isTopLevel(user.role) && seiten.some((s) => s.pfad === 'firma');
  const betriebId = user?.companyId;

  useEffect(() => {
    if (!darfFirma || !betriebId) return;
    let weg = false;
    void einrichtungZusatzLaden(betriebId).then((daten) => {
      if (!weg) setZusatz({ fuer: betriebId, daten });
    });
    return () => {
      weg = true;
    };
  }, [darfFirma, betriebId]);

  if (!user) return null;

  const zusatzDa = !!zusatz && zusatz.fuer === betriebId;
  const amBetrieb = darfFirma ? einrichtungsstand(company) : [];
  const stand = darfFirma && zusatzDa
    ? [...amBetrieb, ...einrichtungZusatzPunkte(zusatz.daten, Date.now())]
    : [];
  // Falsches vor Fehlendem: eine ungültige IBAN steht schon auf Rechnungen.
  const zuTun = [...stand.filter((p) => p.wort === 'prüfen'), ...stand.filter((p) => p.wort === 'offen')];
  const fertig = stand.filter((p) => p.stand === 'ruht');
  const erledigt = fertig.length;
  const nochEtwasZuTun = zuTun.length > 0;
  // Steht am Betrieb schon etwas offen, kommt die Karte sicher — dann gleich mit Platzhaltern.
  const sicherOffen = amBetrieb.some((p) => p.stand !== 'ruht');

  const punkte = (liste: Einrichtungspunkt[]) => (
    <List>
      {liste.map((p) => (
        <ListRow
          key={p.titel}
          to={`/settings/${p.pfad}`}
          title={p.titel}
          subtitle={p.info}
          zustand={<Zustand stand={p.stand}>{p.wort}</Zustand>}
          pfeil
        />
      ))}
    </List>
  );

  const spalten = SPALTEN.map((gruppen, i) =>
    gruppen
      .map((g, j) => ({
        titel: g.titel,
        seiten: [
          ...g.pfade.flatMap((pfad) => seiten.filter((s) => s.pfad === pfad)),
          ...(i === SPALTEN.length - 1 && j === gruppen.length - 1 ? seiten.filter((s) => !EINGETEILT.has(s.pfad)) : []),
        ],
      }))
      .filter((g) => g.seiten.length > 0),
  ).filter((gruppen) => gruppen.length > 0);

  return (
    <div className="space-y-6">
      <PageHeader ort="Betrieb" title="Einstellungen" subtitle="Was den Betrieb einrichtet — und dein Konto" />

      <div className="formular">
        <Suchfeld id="einstellung-suche" name="Einstellung suchen" platzhalter="z. B. Skonto, IBAN, Urlaubsjahr" wert={suche} onChange={setSuche} />
      </div>

      {darfFirma && !zusatzDa && sicherOffen && !suche.trim() && (
        <Card title="Einrichtungsstand" gliedert buendig>
          <SkeletonList rows={3} />
        </Card>
      )}

      {nochEtwasZuTun && !suche.trim() && (
        <Card
          title="Einrichtungsstand"
          gliedert
          /*
            „5 von 6 erledigt“ ALS MASSLINIE (Planlinie B2): eine Menge gegen
            ihre Grenze. Der Satz bleibt als Zahl an der Linie stehen.
            Am Handy bricht sie unter den Titel; mit 12 px mehr Luft misst der
            Kopf vier Zellen statt 84 px, und die Zeilen darunter liegen
            wieder auf den Rasterlinien (E72, N10).
          */
          action={
            <div className="einrichtung-masslinie max-md:mt-3">
              <Masslinie
                schmal
                ist={erledigt}
                soll={stand.length}
                istText={`${erledigt} von ${stand.length} erledigt`}
                sollText={`${stand.length} Punkte`}
                name={`Einrichtung: ${erledigt} von ${stand.length} Punkten erledigt`}
              />
            </div>
          }
          buendig
        >
          {punkte(zuTun)}
          {fertig.length > 0 && (
            <Abschnitt
              titel="Erledigt"
              anzahl={fertig.length}
              offen={erledigtOffen}
              onUmschalten={() => setErledigtOffen((o) => !o)}
              steuert={erledigtId}
            >
              {punkte(fertig)}
            </Abschnitt>
          )}
        </Card>
      )}

      {suche.trim() ? (
        <Card title="Treffer" anzahl={treffer.length} buendig>
          {treffer.length === 0 ? (
            <EmptyState>Keine Einstellung passt zu „{suche.trim()}“.</EmptyState>
          ) : (
            <List>
              {treffer.map((s) => (
                <ListRow key={s.pfad} to={`/settings/${s.pfad}`} title={s.label} subtitle={STICHWORTE[s.pfad]} pfeil />
              ))}
            </List>
          )}
        </Card>
      ) : (
        <section aria-label="Alle Einstellungen" className="konto-gruppen">
          {spalten.map((gruppen) => (
            <div key={gruppen[0].titel} className="space-y-6">
              {gruppen.map((g) => (
                <Card
                  key={g.titel}
                  title={g.titel}
                  buendig
                  hint={g.seiten.map((s) => <p key={s.pfad}><b>{s.label}:</b> {STICHWORTE[s.pfad] ?? s.label}</p>)}
                >
                  <List>
                    {g.seiten.map((s) => (
                      <ListRow
                        key={s.pfad}
                        to={`/settings/${s.pfad}`}
                        title={s.label}
                        subtitle={gegenwaertig(s.pfad, company, zusatzDa ? zusatz.daten : null)}
                        pfeil
                      />
                    ))}
                  </List>
                </Card>
              ))}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
