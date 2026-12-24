import EinsatzKarte, { EinsatzKlappzeile, type EinsatzAngebot, type EinsatzDaten } from '@/features/assignments/EinsatzKarte';
import { aktuellerEinsatz, uhrzeit } from '@/features/assignments/aktuellerEinsatz';
import type { EinsatzWege } from '@/features/assignments/Einsatzaktionen';
import { Marke } from '@/components/Badge';
import StandOhneNetz from '@/features/assignments/StandOhneNetz';
import StartKarte from './StartKarte';
import type { EinsatzZeile, LetzteBuchung } from './laden';

/**
 * HEUTE, AUS SICHT DESSEN, DER HINFÄHRT: der laufende oder nächste Einsatz
 * als Karte, jeder weitere als Zeile zum Aufklappen (V11).
 *
 * `kompakt` FÜR ALLE, DIE VOR ALLEM PLANEN: hat die Leitung selbst Einsätze,
 * stehen sie neben ihrer Arbeit nur als Zeilen. Voll ausgebaut wurde die
 * schmale Spalte 3.500 px hoch und schob „Wer ist wo“ ans Ende der Seite.
 */
export default function HeuteEigene({
  einsaetze,
  letzteBuchung,
  materialAn,
  scheinVerweis,
  planVerweis,
  titel = 'Heute',
  zeitAn = true,
  wege,
  timerAn = false,
  kompakt = false,
  standOhneNetz,
  onErneut,
  jetzt = new Date(),
}: {
  einsaetze: EinsatzZeile[];
  letzteBuchung: LetzteBuchung | null | undefined;
  materialAn: boolean;
  /** Darf „Schein schreiben“ angeboten werden (Modul an, Rolle darf)? */
  scheinVerweis: boolean;
  planVerweis: boolean;
  titel?: string;
  zeitAn?: boolean;
  /** Material und Nachricht am Einsatz (E83) — was die Rolle darf. */
  wege?: EinsatzWege;
  /** Mit Start/Stopp ist am Handy der Timer der Weg zur Zeit (D7, E90). */
  timerAn?: boolean;
  kompakt?: boolean;
  /** Die Einsätze kommen aus dem Vorrat am Gerät: von wann sie sind (P-8). */
  standOhneNetz?: string;
  onErneut?: () => void;
  jetzt?: Date;
}) {
  if (einsaetze.length === 0) return null;
  const i = aktuellerEinsatz(einsaetze, uhrzeit(jetzt));
  const angebot: EinsatzAngebot = { zeit: zeitAn, zeitNurBreit: timerAn, schein: scheinVerweis, wege };
  const daten = (e: EinsatzZeile): EinsatzDaten => ({
    name: e.customerName,
    projectNumber: e.projectNumber,
    projectId: e.projectId,
    datum: e.date,
    zeit: e.zeit,
    asHelper: e.asHelper,
    aufgabe: e.comment,
    adresse: e.address,
    telefon: e.contactPhone,
    kontaktName: e.contactName,
    material: materialAn && e.material ? { positionen: e.material, geladen: e.geladen ?? {} } : undefined,
    ohneNetz: !!standOhneNetz,
  });
  const marken = (e: EinsatzZeile) => e.asHelper && <Marke>Helfer</Marke>;
  /*
    DER WEG ZUR ZEIT STEHT AM EINSATZ, EINMAL (U3, Durchsicht 15.11.2026): am
    aktuellen „Wie zuletzt buchen“ mit den Zeiten der letzten Buchung, sonst
    „Zeit erfassen“.
  */
  const zeilen = (liste: EinsatzZeile[]) => (
    <div className="divide-y divide-line">
      {liste.map((e) => (
        <EinsatzKlappzeile key={e.id} e={daten(e)}>
          <EinsatzKarte e={daten(e)} angebot={angebot} zuletzt={kompakt && e === einsaetze[i] ? letzteBuchung : null} marken={marken(e)} ohneName />
        </EinsatzKlappzeile>
      ))}
    </div>
  );
  const gruppe = (name: string, liste: EinsatzZeile[]) => (
    <>
      <h3 className="start-abschnitt">
        <span className="achskreis">{liste.length}</span> <span>{name}</span>
        <span className="abschnitt-linie" aria-hidden="true" />
      </h3>
      {zeilen(liste)}
    </>
  );
  const [davor, danach] = [einsaetze.slice(0, i), einsaetze.slice(i + 1)];
  return (
    <StartKarte
      titel={titel}
      anzahl={einsaetze.length}
      verweis={planVerweis ? { to: '/my-schedule', text: 'Mein Einsatzplan' } : undefined}
    >
      {standOhneNetz && <StandOhneNetz text={standOhneNetz} onErneut={onErneut ?? (() => undefined)} />}
      {kompakt ? zeilen(einsaetze) : (
        <>
          <EinsatzKarte e={daten(einsaetze[i])} angebot={angebot} zuletzt={letzteBuchung} marken={marken(einsaetze[i])} gross haupt />
          {danach.length > 0 && <section aria-label="Danach" className="border-t border-line">{gruppe('Danach', danach)}</section>}
          {davor.length > 0 && <section aria-label="Davor" className="border-t border-line">{gruppe('Davor', davor)}</section>}
        </>
      )}
    </StartKarte>
  );
}
