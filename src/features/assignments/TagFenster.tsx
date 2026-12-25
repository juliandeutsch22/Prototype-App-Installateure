import type { AppUser, Project, Termin } from '@/types';
import BottomSheet from '@/components/BottomSheet';
import Button from '@/components/Button';
import { Warnung } from '@/components/Badge';
import { List, ListRow } from '@/components/ListRow';
import Angaben, { Nummer } from '@/components/Angaben';
import Fensteraktionen from '@/components/Fensteraktionen';
import TerminListe from '@/features/termine/TerminListe';
import { terminKopf } from '@/features/termine/terminText';
import { zeitJePerson } from './einsatzZeit';
import { kalenderwoche } from './planungKopf';
import { stufeImEinsatz } from './stufeImEinsatz';
import type { Brett, TagStand } from './planTypen';
import type { FensterStart } from './EinsatzFenster';
import { feiertagAm, lieferungOhneAnnahme, ruhetag } from './wochenTermine';
import type { Abwesenheit } from '@/lib/db/vacations';
import type { MaterialLage } from './materialDeckung';
import { NeuKnopf } from '@/components/Symbolknoepfe';

/**
 * DAS SEITENFENSTER „TAG“ (Runde 4, Auftrag 4.3; Entscheidung R4-0, Frage 1):
 * der ganze Tag, ohne die Woche zu verlassen. Termine mit „Termin anlegen“,
 * die Einsätze je Baustelle mit „Bearbeiten“, wer frei ist mit „Einsatz
 * planen“, wer abwesend ist mit der Art.
 *
 * VORHER SPRANG DER TAGESKOPF NACH „TAG PLANEN“. Das steht jetzt unten als
 * „In ‚Tag‘ öffnen“ — mit dem Tag und, wenn das Fenster aus einem Einsatz
 * kam, der Baustelle, wie vorher „Ganzen Tag in ‚Tag planen‘ öffnen“.
 *
 * Gerechnet wird nichts Neues: die Einsätze und die Freien kommen aus
 * `proTag` (dieselbe Rechnung wie Raster und Kopf), die Termine aus der
 * Abfrage der Woche.
 */
export default function TagFenster({
  datum,
  stand,
  termine,
  einsaetze,
  projects,
  users,
  staff,
  brett,
  zu,
  darf,
  onClose,
  onTermin,
  onTerminNeu,
  onEinsatz,
  onInTag,
  materialFuer,
  materialTag,
  abwesenheitUnklar = false,
  abwesenheiten = [],
}: {
  datum: string;
  stand: TagStand | undefined;
  /** Alle Termine dieses Tages. */
  termine: Termin[];
  einsaetze: { date: string; projectNumber: string; userId?: string }[];
  /** Wer ganztags fehlt, nimmt keine Lieferung an (P9). */
  abwesenheiten?: Abwesenheit[];
  projects: Project[];
  users: AppUser[];
  staff: AppUser[];
  brett: Brett;
  /** Betriebsurlaub an diesem Tag (Bezeichnung). */
  zu: string | undefined;
  darf: boolean;
  onClose: () => void;
  onTermin: (t: Termin) => void;
  onTerminNeu: (datum: string) => void;
  onEinsatz: (start: FensterStart) => void;
  /** „In ‚Tag‘ öffnen“: nach „Tag planen“ mit diesem Tag. */
  onInTag: () => void;
  /** Die Materialbereitschaft je Einsatz (M04b) — mit Text, ohne Farbe. */
  materialFuer?: (nummer: string) => MaterialLage | undefined;
  /** Der Tag zusammengefasst; ohne Rüstliste nichts. */
  materialTag?: MaterialLage | null;
  /** Abwesenheiten nicht geladen (V10): die Liste „Frei“ ist dann keine Auskunft. */
  abwesenheitUnklar?: boolean;
}) {
  const d = new Date(`${datum}T00:00:00`);
  // „Mittwoch, 07.10.“ — groß der Tag, darüber klein die Kalenderwoche.
  const titel = `${d.toLocaleDateString('de-AT', { weekday: 'long' })}, ${d.toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit' })}`;
  const kurz = `${d.toLocaleDateString('de-AT', { weekday: 'short' }).replace('.', '')} ${d.toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit' })}`;
  const feiertag = feiertagAm(datum);
  const baustellen = stand?.baustellen ?? [];
  const frei = (stand?.freiIds ?? []).map((uid) => staff.find((u) => u.uid === uid)).filter((u): u is AppUser => !!u);
  const weg = staff
    .map((u) => ({ u, text: brett.get(u.uid)?.get(datum)?.abwesendText }))
    .filter((x): x is { u: AppUser; text: string } => !!x.text);

  return (
    <BottomSheet open onClose={onClose} label={titel} auchBreit titel={titel}>
      <p className="fenster-ueber"><Angaben teile={[`KW ${kalenderwoche(datum)}`, feiertag, zu]} /></p>

      <section aria-label={`Termine am ${kurz}`} className="tag-abschnitt">
        <div className="tag-abschnitt-kopf">
          <h3 className="planung-abschnitt">Termine am {kurz}</h3>
          {/* Anlegen nur, wer Termine schreiben darf — wie in der Terminkarte. */}
          {/* Der Petrol-Kreis mit Plus wie im Kopf der Karte „Termine“ (E76). */}
          {darf && <NeuKnopf label="Termin anlegen" onClick={() => onTerminNeu(datum)} />}
        </div>
        {termine.length === 0 ? (
          <p className="tag-leer">Keine Termine an diesem Tag.</p>
        ) : (
          <TerminListe
            termine={termine}
            personen={users}
            onOeffnen={onTermin}
            zustandVon={(t) => (lieferungOhneAnnahme(t, einsaetze, abwesenheiten) ? <Warnung>niemand dort</Warnung> : undefined)}
          />
        )}
      </section>

      <section aria-label="Einsätze" className="tag-abschnitt">
        <div className="tag-abschnitt-kopf">
          <h3 className="planung-abschnitt">Einsätze</h3>
          <span className="gruppe-anzahl">
            {baustellen.length === 1 ? '1 Baustelle' : `${baustellen.length} Baustellen`}
          </span>
        </div>
        {baustellen.length > 0 && materialTag && <p className="tag-leer">{materialTag.text}</p>}
        {baustellen.length === 0 ? (
          <p className="tag-leer">Noch kein Einsatz an diesem Tag.</p>
        ) : (
          <List>
            {baustellen.map((b) => {
              const p = projects.find((x) => x.projectNumber === b.nummer);
              // Arbeiten mehrere zu verschiedenen Zeiten, steht die Zeit beim Namen — sonst einmal rechts (P-11).
              const jePerson = zeitJePerson(b.zeiten);
              const helfer = (n: string) => (b.helfer.includes(n) ? ' (Helfer)' : '');
              const amSelbenTag = termine.filter((t) => t.projectNumber === b.nummer).map(terminKopf);
              return (
                <ListRow
                  key={b.nummer}
                  title={<Angaben teile={[b.name, p?.bezeichnung?.trim()]} />}
                  nummer={b.nummer}
                  wert={!jePerson && b.zeit ? b.zeit : undefined}
                  onOeffnen={() => onEinsatz({ datum, projectNumber: b.nummer })}
                  pfeil
                  subtitle={
                    <>
                      {jePerson
                        ? jePerson.map((z) => (
                          <span key={z.name} className="block"><Angaben teile={[`${z.name}${helfer(z.name)}`, z.zeit ? <Nummer>{z.zeit}</Nummer> : 'ganztags']} /></span>
                        ))
                        : b.namen.length > 0 && <span className="block">{b.namen.map((n) => n + helfer(n)).join(', ')}</span>}
                      {amSelbenTag.length > 0 && <span className="block">Am selben Tag: {amSelbenTag.join('; ')}</span>}
                      {materialFuer?.(b.nummer) && <span className="block">{materialFuer(b.nummer)!.text}</span>}
                      {/* M33: wer eingeteilt ist und fehlt — Bernstein, kein Fehler. */}
                      {b.fehlen.length > 0 && (
                        <span className="tag-fehlt">
                          {b.namen.length === 0 ? 'Unbesetzt — ' : ''}fehlt: {b.fehlen.join(', ')}
                        </span>
                      )}
                    </>
                  }
                />
              );
            })}
          </List>
        )}
      </section>

      <section aria-label="Frei" className="tag-abschnitt">
        <div className="tag-abschnitt-kopf">
          {/* Am Wochenende und Feiertag ist niemand „frei“, sondern ohne Einsatz. */}
          <h3 className="planung-abschnitt">{ruhetag(datum) ? 'Ohne Einsatz' : 'Frei'}</h3>
          <span className="gruppe-anzahl">{frei.length}</span>
        </div>
        {abwesenheitUnklar && (
          <p className="tag-leer">
            <span className="tag-fehlt">Abwesenheiten nicht geladen — wer frei ist, ist unklar.</span>
          </p>
        )}
        {frei.length === 0 ? (
          <p className="tag-leer">{zu && !ruhetag(datum) ? `${zu} — niemand im Dienst.` : 'Niemand frei.'}</p>
        ) : (
          <List>
            {frei.map((u) => (
              <ListRow key={u.uid} title={u.name} subtitle={u.role === 'Projektleiter' ? 'Projektleitung' : stufeImEinsatz(false, u)}>
                <Button
                  variant="ghost"
                  groesse="klein"
                  aria-label={`${u.name} am ${kurz} einteilen`}
                  onClick={() => onEinsatz({ datum, person: u.uid })}
                >
                  Einsatz planen
                </Button>
              </ListRow>
            ))}
          </List>
        )}
        {weg.length > 0 && (
          <List>
            {weg.map(({ u, text }) => (
              <ListRow key={u.uid} title={u.name} subtitle={text === 'abwesend' ? 'abwesend' : `abwesend: ${text}`} />
            ))}
          </List>
        )}
      </section>

      <Fensteraktionen
        fest
        about={titel}
        zweit={<Button variant="secondary" onClick={onInTag}>In „Tag“ öffnen</Button>}
        haupt={<Button onClick={() => onEinsatz({ datum })}>Einsatz planen</Button>}
      />
    </BottomSheet>
  );
}
