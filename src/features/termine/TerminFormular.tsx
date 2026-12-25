import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { TERMIN_ARTEN, type AppUser, type Termin, type TerminArt } from '@/types';
import { getTermin, terminAendern, terminAnlegen, type TerminEingabe } from '@/lib/db/termine';
import { abgeglichenSpeichern, nurGeaendert, uebernommen, type Gruppen, type StandFrage } from '@/lib/standabgleich';
import StandRueckfrage from '@/components/StandRueckfrage';
import { listAbwesendInRange, type Abwesenheit } from '@/lib/db/vacations';
import { useAuth } from '@/app/AuthContext';
import { fehltBeimTermin } from '@/features/assignments/besetzung';
import KundenAuswahl from '@/components/KundenAuswahl';
import BaustellenSelect from '@/components/BaustellenSelect';
import PersonPicker from '@/components/PersonPicker';
import Button from '@/components/Button';
import InfoHint from '@/components/InfoHint';
import Hinweiszeile from '@/components/Hinweiszeile';
import { InputField, SelectField, TextareaField, FormGrid } from '@/components/Field';
import { ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';
import { grundAus } from '@/lib/fehlerGrund';
import { artName } from './terminText';

/**
 * Wo das Formular steht, bestimmt, woran der Termin hängt:
 *
 *  frei       Tagesplanung — Baustelle ODER Kunde (Besichtigung vor der Baustelle)
 *  baustelle  Baustellenakte — die Baustelle steht fest
 *  kunde      Kundenakte — eine seiner Baustellen oder „ohne Baustelle"
 */
export type TerminVorgabe =
  | { bezug: 'frei'; datum: string }
  | { bezug: 'baustelle'; projectNumber: string }
  | { bezug: 'kunde'; customerId: string; baustellen: { projectNumber: string; label: string }[] };

/** Was das Formular von einem bestehenden Termin zeigt — leer ist überall Leertext, auch wo die Datenbank `null` führt. */
const eingabeVon = (t: Termin): TerminEingabe => ({
  art: t.art, datum: t.datum, zeitVon: t.zeitVon ?? '', zeitBis: t.zeitBis ?? '',
  projectNumber: t.projectNumber ?? '', customerId: t.customerId ?? '', teilnehmer: t.teilnehmer ?? [], notiz: t.notiz ?? '',
});

/** Was nur zusammen stimmt: Tag und Uhrzeit; Baustelle oder Kunde — genau eines von beiden. */
const GRUPPEN: Gruppen<TerminEingabe> = [['datum', 'zeitVon', 'zeitBis'], ['projectNumber', 'customerId']];

/** Wie die Angaben in der Rückfrage „Inzwischen geändert“ heißen. */
const FELDNAMEN: Record<keyof TerminEingabe, string> = {
  art: 'Art', datum: 'Tag', zeitVon: 'Uhrzeit', zeitBis: 'Uhrzeit', projectNumber: 'Wo', customerId: 'Wo',
  teilnehmer: 'Teilnehmer', notiz: 'Notiz',
};

/**
 * EIN TERMIN, DER KEIN EINSATZ IST (Plan 10.4): Art, Tag, Uhrzeit oder
 * Zeitfenster, Baustelle oder Kunde, Teilnehmer, Notiz. Er bucht nichts.
 */
export default function TerminFormular({
  companyId,
  vorgabe,
  termin,
  personen,
  heute,
  vorbelegt,
  onGespeichert,
  onAbbrechen,
  zusatz,
}: {
  companyId: string;
  vorgabe: TerminVorgabe;
  /** Zum Ändern; ohne ihn wird angelegt. */
  termin?: Termin;
  personen: AppUser[];
  heute: string;
  /**
   * Was ein neuer Termin schon mitbringt — die Besichtigung aus einem
   * Auftragseingang (M02b): Art, Tag und Notiz mit Ort und Anliegen.
   */
  vorbelegt?: { art?: TerminArt; datum?: string; notiz?: string };
  /** Mit der Kennung des Termins — der Eingang hält fest, welcher es ist. */
  onGespeichert: (id: string) => void;
  onAbbrechen: () => void;
  /**
   * Weitere Handlungen am Gegenstand (etwa „Termin löschen“) — sie stehen ÜBER
   * dem Fensterfuß, im Formular (E72): danach stünden sie unter einer
   * klebenden Fußleiste, die bis an die Kante reicht. Knöpfe darin brauchen
   * `type="button"`.
   */
  zusatz?: ReactNode;
}) {
  const toast = useToast();
  const [art, setArt] = useState<TerminArt>(termin?.art ?? vorbelegt?.art ?? 'Kundentermin');
  const [datum, setDatum] = useState(termin?.datum ?? (vorgabe.bezug === 'frei' ? vorgabe.datum : vorbelegt?.datum ?? heute));
  const [zeitVon, setZeitVon] = useState(termin?.zeitVon ?? '');
  const [zeitBis, setZeitBis] = useState(termin?.zeitBis ?? '');
  const [wo, setWo] = useState<'baustelle' | 'kunde'>(
    termin ? (termin.customerId ? 'kunde' : 'baustelle') : vorgabe.bezug === 'kunde' && vorgabe.baustellen.length === 0 ? 'kunde' : 'baustelle',
  );
  const [projectNumber, setProjectNumber] = useState(
    termin?.projectNumber ?? (vorgabe.bezug === 'baustelle' ? vorgabe.projectNumber : vorgabe.bezug === 'kunde' ? vorgabe.baustellen[0]?.projectNumber ?? '' : ''),
  );
  const [customerId, setCustomerId] = useState(termin?.customerId ?? (vorgabe.bezug === 'kunde' ? vorgabe.customerId : ''));
  const [teilnehmer, setTeilnehmer] = useState<string[]>(termin?.teilnehmer ?? []);
  const [notiz, setNotiz] = useState(termin?.notiz ?? vorbelegt?.notiz ?? '');
  const [fehler, setFehler] = useState<string | null>(null);
  /** Die Kennung des neuen Termins: ein zweiter Versuch nach verlorener Antwort legt nichts Zweites an. */
  const kennung = useRef(crypto.randomUUID());
  const [speichert, setSpeichert] = useState(false);
  /*
    DER LETZTE GEWINNT NICHT MEHR STILL (N-P-6): geändert wird nur, was hier
    geändert wurde, auf dem Stand, der beim Öffnen dastand (E-F14). `basis`
    ist dieser Stand; nach einer Rückfrage der neue.
  */
  const [basis, setBasis] = useState(termin);
  const [standFrage, setStandFrage] = useState<StandFrage<TerminEingabe> | null>(null);
  const eintragen = (e: TerminEingabe) => {
    setArt(e.art);
    setDatum(e.datum);
    setZeitVon(e.zeitVon ?? '');
    setZeitBis(e.zeitBis ?? '');
    setWo(e.customerId ? 'kunde' : 'baustelle');
    setProjectNumber(e.projectNumber ?? '');
    setCustomerId(e.customerId ?? '');
    setTeilnehmer(e.teilnehmer);
    setNotiz(e.notiz ?? '');
  };

  /*
    WER AN DEM TAG FEHLT (P-6): beim Einteilen warnt das Formular längst, bei
    einem Termin sagte niemand etwas. Die Datenbank gibt nur heraus, was die
    Rolle wissen darf — den Grund nennt dieser Hinweis nie. Kommt keine
    Antwort, steht nichts da; im Einblick wird nicht gefragt (E85).
  */
  const { einblick } = useAuth();
  const [abwesend, setAbwesend] = useState<{ tag: string; liste: Abwesenheit[] } | null>(null);
  useEffect(() => {
    if (!datum || einblick) return;
    let weg = false;
    listAbwesendInRange(datum, datum)
      .then((liste) => { if (!weg) setAbwesend({ tag: datum, liste }); })
      .catch(() => { if (!weg) setAbwesend(null); });
    return () => { weg = true; };
  }, [datum, einblick]);
  const fehlende = abwesend?.tag === datum
    ? teilnehmer
      .filter((uid) => fehltBeimTermin(abwesend.liste, uid, { datum, zeitVon, zeitBis }))
      .map((uid) => personen.find((p) => p.uid === uid)?.name ?? 'Mitarbeiter')
    : [];

  const leute = useMemo(
    () =>
      personen
        .filter((p) => p.active !== false || teilnehmer.includes(p.uid))
        .map((p) => ({ uid: p.uid, name: p.name, hint: p.role }))
        .sort((a, b) => a.name.localeCompare(b.name, 'de')),
    [personen, teilnehmer],
  );

  async function speichern(e: FormEvent) {
    e.preventDefault();
    // Die Eingabetaste speichert auch — die Rückfrage geht vor.
    if (standFrage) return;
    setFehler(null);
    if (!datum) return setFehler('Bitte einen Tag wählen.');
    if (zeitVon && zeitBis && zeitBis <= zeitVon) return setFehler('„Bis“ muss nach „Von“ liegen.');
    const baustelle = wo === 'baustelle' ? projectNumber.trim() : '';
    const kunde = wo === 'kunde' ? customerId : '';
    if (!baustelle && !kunde) {
      return setFehler(wo === 'baustelle' ? 'Bitte eine Baustelle wählen.' : 'Bitte einen Kunden wählen.');
    }
    setSpeichert(true);
    const eingabe: TerminEingabe = { art, datum, zeitVon, zeitBis, projectNumber: baustelle, customerId: kunde, teilnehmer, notiz };
    try {
      let id = termin?.id ?? '';
      if (basis) {
        const { ueberholt } = await abgeglichenSpeichern({
          daten: basis,
          entwurf: eingabe,
          alsEntwurf: eingabeVon,
          gruppen: GRUPPEN,
          laden: () => getTermin(companyId, basis.id),
          schreiben: (e, grundlage) => terminAendern(basis.id, nurGeaendert(e, eingabeVon(grundlage), GRUPPEN), grundlage.updatedAt),
        });
        if (ueberholt) {
          setBasis(ueberholt.daten);
          eintragen(ueberholt.entwurf);
          setStandFrage(ueberholt.frage);
          return;
        }
      } else {
        id = await terminAnlegen(companyId, { ...eingabe, projectNumber: baustelle || null, customerId: kunde || null }, kennung.current);
        kennung.current = crypto.randomUUID();
      }
      toast.success(termin ? 'Termin geändert' : 'Termin angelegt');
      onGespeichert(id);
    } catch (err) {
      setFehler(grundAus(err, 'Der Termin konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <form onSubmit={(e) => void speichern(e)} className="flex flex-col gap-4" aria-label={termin ? 'Termin ändern' : 'Termin anlegen'}>
      <FormGrid>
        <SelectField id="termin-art" label="Art" value={art} onChange={(e) => setArt(e.target.value as TerminArt)}>
          {TERMIN_ARTEN.map((a) => (
            <option key={a} value={a}>{artName(a)}</option>
          ))}
        </SelectField>
        <InputField id="termin-datum" label="Tag" type="date" pflicht value={datum} onChange={(e) => setDatum(e.target.value)} />
        <InputField id="termin-von" label={art === 'Lieferung' ? 'Zeitfenster von' : 'Von'} type="time" value={zeitVon} onChange={(e) => setZeitVon(e.target.value)} />
        <InputField id="termin-bis" label={art === 'Lieferung' ? 'Zeitfenster bis' : 'Bis'} type="time" value={zeitBis} onChange={(e) => setZeitBis(e.target.value)} />
      </FormGrid>
      {/*
        DIE UHRZEIT WIEDER WEGNEHMEN, wie beim Einsatz (gemeldet am
        05.10.2026): das Uhrzeitfeld am iPhone hat keinen Knopf zum Leeren.
        Und verdrehte Zeiten gleich sagen, nicht erst beim Speichern.
      */}
      {(zeitVon || zeitBis) && (
        <div className="-mt-2 flex flex-col items-start gap-2">
          <Button type="button" variant="ghost" onClick={() => { setZeitVon(''); setZeitBis(''); }}>
            Uhrzeit entfernen
          </Button>
          {zeitVon && zeitBis && zeitBis <= zeitVon && (
            <Hinweiszeile stufe="warn">
              <p>„{art === 'Lieferung' ? 'Zeitfenster bis' : 'Bis'}“ liegt nicht nach „{art === 'Lieferung' ? 'Zeitfenster von' : 'Von'}“ — so lässt sich der Termin nicht speichern.</p>
            </Hinweiszeile>
          )}
        </div>
      )}

      {vorgabe.bezug === 'baustelle' ? null : (
        <fieldset className="flex flex-col gap-3">
          <legend className="flex flex-wrap items-center gap-2 text-meta font-normal text-ink">
            Wo
            <InfoHint about="Wo">
              Ein Termin hängt an einer Baustelle oder — etwa bei der Besichtigung vor dem Angebot — nur am Kunden.
              Wer an diesem Tag auf der Baustelle eingeteilt ist, sieht ihn in „Mein Einsatzplan“, auch ohne
              Teilnehmer zu sein.
            </InfoHint>
          </legend>
          <div className="flex flex-wrap gap-x-6">
            <label className="flex min-h-touch cursor-pointer items-center gap-2 text-fliess text-ink">
              <input type="radio" name="termin-wo" className="h-5 w-5 shrink-0 accent-[color:var(--accent-deep)]" checked={wo === 'baustelle'} onChange={() => setWo('baustelle')} />
              Auf einer Baustelle
            </label>
            <label className="flex min-h-touch cursor-pointer items-center gap-2 text-fliess text-ink">
              <input type="radio" name="termin-wo" className="h-5 w-5 shrink-0 accent-[color:var(--accent-deep)]" checked={wo === 'kunde'} onChange={() => setWo('kunde')} />
              Beim Kunden, ohne Baustelle
            </label>
          </div>
          {wo === 'baustelle' && vorgabe.bezug === 'frei' && (
            <BaustellenSelect id="termin-baustelle" companyId={companyId} value={projectNumber} onChange={(nr) => setProjectNumber(nr)} />
          )}
          {wo === 'baustelle' && vorgabe.bezug === 'kunde' && (
            vorgabe.baustellen.length === 0 ? (
              <p className="text-fliess text-ink-muted">Dieser Kunde hat noch keine Baustelle.</p>
            ) : (
              <SelectField id="termin-baustelle" label="Baustelle" value={projectNumber} onChange={(e) => setProjectNumber(e.target.value)}>
                {vorgabe.baustellen.map((b) => (
                  <option key={b.projectNumber} value={b.projectNumber}>{b.label}</option>
                ))}
              </SelectField>
            )
          )}
          {wo === 'kunde' && vorgabe.bezug === 'frei' && (
            // Gesucht auf dem Server, nur aktive Kunden (Ladezeit, 19.10.2026).
            <KundenAuswahl companyId={companyId} id="termin-kunde" value={customerId} onChange={(id) => setCustomerId(id)} nurAktive />
          )}
        </fieldset>
      )}

      <PersonPicker
        legend="Teilnehmer"
        idPrefix="termin-teilnehmer"
        people={leute}
        selected={teilnehmer}
        onChange={setTeilnehmer}
        emptyHint="Keine aktiven Konten."
      />
      {fehlende.length > 0 && (
        <Hinweiszeile stufe="warn">
          <p>
            <strong>{fehlende.join(', ')}</strong> {fehlende.length === 1 ? 'ist' : 'sind'} {zeitVon || zeitBis ? 'zu dieser Zeit' : 'an diesem Tag'} abwesend.
            Der Termin lässt sich trotzdem speichern.
          </p>
        </Hinweiszeile>
      )}

      <TextareaField id="termin-notiz" label="Notiz" value={notiz} onChange={(e) => setNotiz(e.target.value)} />

      {fehler && <ErrorState message={fehler} />}
      <StandRueckfrage frage={standFrage} namen={FELDNAMEN} onEntscheiden={(ja) => {
        if (ja && standFrage) {
          eintragen(uebernommen({
            art, datum, zeitVon, zeitBis, teilnehmer, notiz,
            projectNumber: wo === 'baustelle' ? projectNumber : '', customerId: wo === 'kunde' ? customerId : '',
          }, standFrage));
        }
        setStandFrage(null);
      }} />

      {zusatz}
      {/* Der Fensterfuß wie überall (E72, R7): Linie darüber, Abbrechen gerahmt, die Hauptaktion zuletzt. */}
      <div className="planung-fuss mt-0">
        <div className="planung-fuss-knoepfe">
          <Button type="button" variant="secondary" onClick={onAbbrechen} disabled={speichert}>Abbrechen</Button>
          <Button type="submit" loading={speichert} disabled={!!standFrage}>{termin ? 'Änderung speichern' : 'Termin anlegen'}</Button>
        </div>
      </div>
    </form>
  );
}
