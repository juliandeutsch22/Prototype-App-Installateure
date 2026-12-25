import { createPortal } from 'react-dom';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import { getUserByUid } from '@/lib/db/users';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { canEditTime } from '@/lib/permissions';
import { istAn } from '@/lib/module';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import type { AppUser, TimeEntry } from '@/types';
import { korrekturBuchungLaden, nachtragWerte, zeitkorrekturBeantragen, zeitkorrekturEntscheiden, zeitkorrekturenLaden, zeitkorrekturLaden, type Zeitkorrektur, type KorrekturBuchung } from '@/lib/db/zeitkorrekturen';
import Angaben from '@/components/Angaben';
import Button from '@/components/Button';
import Card from '@/components/Card';
import BottomSheet from '@/components/BottomSheet';
import ConfirmDialog from '@/components/ConfirmDialog';
import { List, ListRow } from '@/components/ListRow';
import { InputField } from '@/components/Field';
import { useToast } from '@/components/Toast';
import TimeForm from './TimeForm';
import Schalter from '@/components/Schalter';
import { SkeletonList } from '@/components/States';

/** Was der Antrag will — „ändern“ ist der Normalfall und steht nicht eigens da. */
const ARTNAME = { aendern: null, nachtrag: 'Nachtrag', loeschen: 'Löschen' } as const;
const STANDNAME = { offen: 'Offen', umgesetzt: 'Umgesetzt', abgelehnt: 'Abgelehnt', zurueckgezogen: 'Zurückgezogen' } as const;

/** Gehört die Zeile zu Antrag, Meldung oder Rechnung, wird sie dort entfernt — dieselbe Grenze wie `app.zeit_korrektur_grenzen`. */
const loeschbar = (e: TimeEntry) => !e.isBilled && !e.vacationId && !e.krankmeldungId && !e.freistellungId
  && e.status !== 'Dienstverhinderung' && e.status !== 'Pflegefreistellung' && e.status !== 'Unbezahlt';

export function KorrekturAnfordern({ eintrag }: { eintrag: TimeEntry }) {
  const { company } = useAuth(); const toast = useToast();
  const [loeschen, setLoeschen] = useState(false);
  const [offen, setOffen] = useState(false); const [wunsch, setWunsch] = useState('');
  const [id, setId] = useState(() => crypto.randomUUID()); const [speichert, setSpeichert] = useState(false); const [fehler, setFehler] = useState<string | null>(null);
  if (!istAn(company?.modules, 'zeiterfassung.korrekturantraege')) return null;
  async function senden() {
    setSpeichert(true); setFehler(null);
    try { await zeitkorrekturBeantragen(eintrag.id!, wunsch, id, loeschen); toast.success(loeschen ? 'Löschen beim Büro angefragt' : 'Korrektur beim Büro angefragt'); setOffen(false); setWunsch(''); setLoeschen(false); setId(crypto.randomUUID()); window.dispatchEvent(new Event('senklot:zeitkorrektur')); }
    catch (e) { setFehler(grundAus(e, 'Der Antrag konnte nicht gesendet werden.')); } finally { setSpeichert(false); }
  }
  return <><Button variant="ghost" onClick={() => setOffen(true)}>Korrektur anfragen</Button>
    {/* Der feste Dialog darf nicht im Stapelkontext der Zeilenaktionen liegen. */}
    {createPortal(<BottomSheet open={offen} onClose={() => setOffen(false)} label="Korrektur anfragen" titel="Korrektur anfragen" auchBreit>
      {/*
        FELDER UND FUSS IM TAKT (E72, 09.11.2026): 16 px zwischen den Teilen,
        der Knopf im Fuß mit Linie und „Abbrechen“ daneben (R7) — er klebte
        ohne Abstand am Feld. Ohne Uhrzeit (Abwesenheit, Stundeneintrag)
        steht der Stand statt „· –“. Das Absenden bleibt im Fenster: über
        das Portal liefe es sonst bis zu einem umgebenden Formular durch.
      */}
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (wunsch.trim() && !speichert) void senden(); }}>
        <p className="text-fliess">{datumAT(eintrag.date)} · {eintrag.startTime && eintrag.endTime ? `${eintrag.startTime}–${eintrag.endTime}` : eintrag.status}. Rechnungssperren und Abwesenheitsanträge bleiben geschützt.</p>
        {loeschbar(eintrag) && <Schalter id="korrektur-loeschen" label="Die Buchung soll ganz weg" an={loeschen} onChange={(wert) => setLoeschen(wert)} />}
        {loeschen
          ? <InputField id="korrektur-wunsch" label="Warum soll sie weg? (keine Diagnose)" required pflicht value={wunsch} onChange={(e) => setWunsch(e.target.value)} />
          : <InputField id="korrektur-wunsch" label="Was soll berichtigt werden und warum? (keine Diagnose)" required pflicht value={wunsch} onChange={(e) => setWunsch(e.target.value)} />}
        {fehler && <p role="alert" className="text-meta text-danger">{fehler}</p>}
        <div className="fuss-aktionen">
          <Button type="button" variant="secondary" onClick={() => setOffen(false)}>Abbrechen</Button>
          <Button type="submit" disabled={!wunsch.trim() || speichert}>Beim Büro anfragen</Button>
        </div>
      </form>
    </BottomSheet>, document.body)}</>;
}
const spanne = (e: Partial<TimeEntry>) => (e.startTime && e.endTime ? `${e.startTime}–${e.endTime}` : e.status ?? '');

export default function Zeitkorrekturen() {
  const { user, company } = useAuth(); const toast = useToast();
  const [antraege, setAntraege] = useState<Zeitkorrektur[]>([]); const [fehler, setFehler] = useState<string | null>(null);
  const [linkFehler, setLinkFehler] = useState<string | null>(null);
  const ladeNummer = useRef(0);
  const [auchErledigte, setAuchErledigte] = useState(false); const [auswahl, setAuswahl] = useState<Zeitkorrektur | null>(null);
  const [besitzer, setBesitzer] = useState<AppUser | null>(null);
  const [buchung, setBuchung] = useState<KorrekturBuchung | null>(null); const [grund, setGrund] = useState(''); const [speichert, setSpeichert] = useState(false);
  const [geladen, setGeladen] = useState(false); const [loeschenFragen, setLoeschenFragen] = useState(false);
  const [params, setParams] = useSearchParams();
  const ausUrl = params.get('korrektur');
  const firma = user?.companyId;
  const an = istAn(company?.modules, 'zeiterfassung.korrekturantraege');
  useEffect(() => {
    setLinkFehler(null);
    if (!firma || !ausUrl) return; let weg = false;
    void zeitkorrekturLaden(firma, ausUrl).then((a) => { if (!weg) { setAuswahl(a); if (!a) setLinkFehler('Dieser Korrekturantrag fehlt oder ist nicht für dich zugänglich.'); } }).catch((e) => { if (!weg) setLinkFehler(grundAus(e, 'Der Korrekturantrag konnte nicht geladen werden.')); });
    return () => { weg = true; };
  }, [firma, ausUrl]);
  function schliessen() {
    setAuswahl(null);
    if (ausUrl) setParams((alt) => { const neu = new URLSearchParams(alt); neu.delete('korrektur'); return neu; }, { preventScrollReset: true, replace: true });
  }

  const laden = useCallback(async () => {
    if (!firma) return;
    const nr = ++ladeNummer.current;
    setFehler(null);
    try {
      const zeilen = await zeitkorrekturenLaden(firma, an && !auchErledigte);
      if (nr === ladeNummer.current) setAntraege(zeilen);
    } catch (e) {
      if (nr === ladeNummer.current) setFehler(grundAus(e, 'Die Korrekturanträge konnten nicht geladen werden.'));
    }
  }, [firma, auchErledigte, an]);
  // Ziehen zum Aktualisieren (F15): diese Liste lädt selbst — sie holt dann nach.
  useBeiAktualisieren(laden);
  useEffect(() => {
    void laden(); window.addEventListener('senklot:zeitkorrektur', laden);
    // Ein langsamer alter Filter darf die inzwischen gewählte Ansicht nicht ersetzen.
    return () => { ladeNummer.current += 1; window.removeEventListener('senklot:zeitkorrektur', laden); };
  }, [laden]);
  useEffect(() => {
    let weg = false; setBuchung(null); setBesitzer(null); setGrund(''); setGeladen(false);
    if (auswahl && firma) void Promise.all([korrekturBuchungLaden(auswahl.eintragId), getUserByUid(firma, auswahl.userId)])
      .then(([e, person]) => { if (!weg) { setBuchung(e); setBesitzer(person); setGeladen(true); } })
      .catch((e) => { if (!weg) setFehler(grundAus(e, 'Die Buchung und das zugehörige Zeitprofil konnten nicht geladen werden.')); });
    return () => { weg = true; };
  }, [auswahl, firma]);
  if (!user || (!an && !antraege.length && !ausUrl)) return null;
  const buero = canEditTime(user.role);
  async function entscheiden(stand: string, eintrag?: Partial<TimeEntry> | 'loeschen') {
    if (!auswahl || speichert) return; setSpeichert(true); setFehler(null);
    try { await zeitkorrekturEntscheiden(auswahl.id, stand, grund, eintrag, buchung?.korrekturStand); toast.success('Korrekturantrag entschieden'); schliessen(); window.dispatchEvent(new Event('senklot:zeitkorrektur')); }
    catch (e) { setFehler(grundAus(e, 'Der Antrag konnte nicht entschieden werden.')); throw e; } finally { setSpeichert(false); }
  }
  return <Card title={an ? 'Korrekturanträge' : 'Korrekturanträge · Archiv'} hint="Deine bisher erlaubten Korrekturen bleiben direkt möglich. Gesperrte Buchungen prüft das Büro. Verrechnete Zeiten können erst nach dem bestehenden Rechnungs-Korrekturablauf geändert werden; Abwesenheiten werden am ursprünglichen Antrag berichtigt. Erst eine tatsächliche Änderung erlaubt die Entscheidung „umgesetzt“.">
    {/* So breit wie ein Formular (D4-B14): sonst stand der Schalter 700 px neben seinem Etikett. */}
    {an && <div className="formular"><Schalter id="korrekturen-erledigte" label="Auch entschiedene Anträge zeigen" an={auchErledigte} onChange={(wert) => setAuchErledigte(wert)} /></div>}
    {(fehler || linkFehler) && <p role="alert" className="text-meta text-danger">{fehler ?? linkFehler}</p>}
    {!antraege.length && <p className="mt-3 text-fliess text-ink-muted">Keine offenen Korrekturanträge.</p>}
    <List>{antraege.map((a) => <ListRow key={a.id} title={`${datumAT(a.datum)} · ${String(a.vorher.user_name ?? '')}`} subtitle={<Angaben teile={[ARTNAME[a.art ?? 'aendern'], a.wunsch, STANDNAME[a.stand]]} />} onOeffnen={() => setAuswahl(a)} ausgewaehlt={auswahl?.id === a.id} pfeil />)}</List>
    {createPortal(<BottomSheet open={!!auswahl} onClose={schliessen} label="Korrekturantrag" titel="Korrekturantrag" auchBreit breit>
      {auswahl && <>
        <p className="mb-3"><Angaben teile={[datumAT(auswahl.datum), ARTNAME[auswahl.art ?? 'aendern'], auswahl.wunsch]} /></p>
        {/* Was gebucht würde — die antragstellende Person sieht es ohne die Maske des Büros. */}
        {auswahl.art === 'nachtrag' && !(buero && auswahl.stand === 'offen') && <p className="mb-3 text-fliess">{spanne(nachtragWerte(auswahl))}</p>}
        {auswahl.entscheidung && <p className="mb-3 text-fliess">Entscheidung: {auswahl.entscheidung}</p>}
        {auswahl.stand === 'offen' && <>
          <InputField id="korrektur-entscheidung" label={buero ? 'Begründung der Entscheidung' : 'Grund für das Zurückziehen'} required pflicht value={grund} onChange={(e) => setGrund(e.target.value)} />
          {fehler && <p role="alert" className="text-meta text-danger">{fehler}</p>}
          {buero && <>
            {/*
              ERST WISSEN, DANN SAGEN: bis Buchung und Zeitprofil da waren,
              stand hier „Die Buchung ist gesperrt … oder wurde bereits
              entfernt“ — und das Fenster sprang danach auf die Maske um.
            */}
            {!geladen ? !fehler && <SkeletonList rows={3} /> : auswahl.art === 'nachtrag' ? besitzer && !buchung &&
              /* `staff` mit genau dieser Person: geprüft wird gegen IHREN Tag, gebucht auf sie. */
              <TimeForm key={auswahl.id} staff={[besitzer]} besitzerProfil={besitzer} vorbelegung={{ ...nachtragWerte(auswahl), userId: besitzer.uid }} knopf="Nachtrag buchen"
                speichernMit={(werte) => entscheiden('umgesetzt', werte)} onSaved={() => undefined} onCancel={schliessen} /> :
            auswahl.art === 'loeschen' ? besitzer && <p className="my-3 text-fliess">{buchung ? `${spanne(buchung)}${buchung.customerName ? ` · ${buchung.customerName}` : ''}` : 'Die Buchung ist schon weg. Ist das Löschen im Verlauf, lässt es sich als durchgeführt bestätigen.'}</p> : <>
              <p className="my-3 text-meta text-ink-muted">Stand und Abwesenheiten werden im ursprünglichen Vorgang geändert. Danach die tatsächlich durchgeführte Korrektur bestätigen.</p>
              {/* Dieselbe Grenze wie `zeit_korrektur_entscheiden`: nur Arbeitszeit und Zeitausgleich ohne Antrag oder Meldung. */}
              {buchung && besitzer && !buchung.isBilled && !buchung.vacationId && !buchung.krankmeldungId && !buchung.freistellungId && (buchung.status === 'Anwesend' || buchung.status === 'Zeitausgleich') ?
                <TimeForm ownerRole={besitzer.role} besitzerProfil={besitzer} key={buchung.id} entry={buchung} speichernMit={(werte) => entscheiden('umgesetzt', werte)} onSaved={() => undefined} onCancel={schliessen} /> :
                <p className="my-3 text-meta text-ink-muted">Die Buchung ist gesperrt, stammt aus einer Abwesenheit oder wurde bereits entfernt. Eine protokollierte Entfernung lässt sich als durchgeführte Korrektur bestätigen. Sonst zuerst den ursprünglichen Vorgang prüfen: <Link className="link" to="/invoices">Rechnungen</Link> · <Link className="link" to="/vacations">Abwesenheiten</Link>. Danach den Antrag erneut öffnen.</p>}
            </>}
            {/* Steht die Buchung noch da, gibt es nichts Durchgeführtes zu bestätigen: dann steht hier das Löschen, mit Rückfrage. */}
            <div className="mt-3 flex flex-wrap gap-2">{auswahl.art === 'loeschen' && buchung && loeschbar(buchung) ? <Button disabled={!grund.trim() || speichert} onClick={() => setLoeschenFragen(true)}>Buchung löschen …</Button> : <Button variant="secondary" disabled={!grund.trim() || speichert || (!geladen && !fehler)} onClick={() => void entscheiden('umgesetzt').catch(() => undefined)}>Bereits durchgeführte Korrektur bestätigen</Button>}<Button variant="secondary" disabled={!grund.trim() || speichert} onClick={() => void entscheiden('abgelehnt').catch(() => undefined)}>Begründet ablehnen</Button></div>
          </>}
          {auswahl.userId === user.uid && <Button variant="secondary" disabled={!grund.trim() || speichert} onClick={() => void entscheiden('zurueckgezogen').catch(() => undefined)}>Antrag zurückziehen</Button>}
        </>}
      </>}
    </BottomSheet>, document.body)}
    <ConfirmDialog
      open={loeschenFragen && !!auswahl} title="Buchung löschen?" confirmLabel="Löschen"
      message={buchung ? `${auswahl ? datumAT(auswahl.datum) : ''}, ${spanne(buchung)} — der Antrag gilt damit als umgesetzt.` : undefined}
      onCancel={() => setLoeschenFragen(false)}
      onConfirm={async () => { await entscheiden('umgesetzt', 'loeschen'); setLoeschenFragen(false); }}
    />
  </Card>;
}
