import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import { unterseitenFuer } from '@/app/navigation';
import { isTopLevel } from '@/lib/permissions';
import { uidFehler } from '@/lib/uid';
import { ibanFehler } from '@shared/iban';
import type { Company } from '@/types';
import Card from '@/components/Card';
import PageHeader from '@/components/PageHeader';
import { InputField } from '@/components/Field';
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
 * hinwegscrollt. Er kommt von selbst wieder, sobald ein Punkt offen ist oder
 * „prüfen“ heißt — etwa eine Sicherung, die seit Tagen nicht lief. Die
 * Platzhalter stehen deshalb nur, wenn schon am Betrieb etwas offen ist und
 * die Karte sicher kommt; bei einem eingerichteten Betrieb stünde sonst bei
 * jedem Besuch kurz eine Karte da, die gleich wieder verschwindet.
 */

/** Wonach jemand sucht, der die Unterseite meint — die Wörter ihrer Felder. */
const STICHWORTE: Record<string, string> = {
  meldungen: 'Benachrichtigungen, dieses Gerät, Zwei-Faktor-Anmeldung, Passwort',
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
  const erledigt = stand.filter((p) => p.stand === 'ruht').length;
  const nochEtwasZuTun = erledigt < stand.length;
  // Steht am Betrieb schon etwas offen, kommt die Karte sicher — dann gleich mit Platzhaltern.
  const sicherOffen = amBetrieb.some((p) => p.stand !== 'ruht');

  return (
    <div className="space-y-6">
      <PageHeader ort="Betrieb" title="Einstellungen" subtitle="Was den Betrieb einrichtet — und dein Konto" />

      <div className="formular">
        <InputField
          id="einstellung-suche"
          label="Einstellung suchen"
          type="search"
          placeholder="z. B. Skonto, IBAN, Urlaubsjahr"
          value={suche}
          onChange={(e) => setSuche(e.target.value)}
        />
      </div>

      {darfFirma && !zusatzDa && sicherOffen && !suche.trim() && (
        <Card title="Einrichtungsstand" buendig>
          <SkeletonList rows={6} />
        </Card>
      )}

      {nochEtwasZuTun && !suche.trim() && (
        <Card
          title="Einrichtungsstand"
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
          <List>
            {stand.map((p) => (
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
        </Card>
      )}

      <Card title={suche.trim() ? `Treffer (${treffer.length})` : 'Alle Einstellungen'} buendig>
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
    </div>
  );
}
