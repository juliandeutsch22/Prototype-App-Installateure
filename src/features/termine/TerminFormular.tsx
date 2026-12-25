import { useEffect, useMemo, useState, type FormEvent, type SetStateAction } from 'react';
import { TERMIN_ARTEN, type AppUser, type Termin, type TerminArt } from '@/types';
import { getTermin, terminAendern, terminAnlegen, type TerminEingabe } from '@/lib/db/termine';
import { abgeglichenSpeichern, nurGeaendert, uebernommen, type Gruppen, type StandFrage } from '@/lib/standabgleich';
import { useFormularEntwurf } from '@/lib/formularEntwurf';
import StandRueckfrage from '@/components/StandRueckfrage';
import FormularFenster from '@/components/FormularFenster';
import Fensteraktionen from '@/components/Fensteraktionen';
import type { RowMenuItem } from '@/components/RowMenu';
import { listAbwesendInRange, type Abwesenheit } from '@/lib/db/vacations';
import { useAuth } from '@/app/AuthContext';
import { fehltBeimTermin } from '@/features/assignments/besetzung';
import KundenAuswahl from '@/components/KundenAuswahl';
import BaustellenSelect from '@/components/BaustellenSelect';
import PersonPicker from '@/components/PersonPicker';
import Button from '@/components/Button';
import InfoHint from '@/components/InfoHint';
import Hinweiszeile from '@/components/Hinweiszeile';
import { InputField, SelectField, TextareaField } from '@/components/Field';
import { ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';
import { grundAus } from '@/lib/fehlerGrund';
import { artName, datumKurz, terminKopf } from './terminText';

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
 * Der Stand des Formulars. `wo` steht dazu, weil beide Auswahlen ihren Wert
 * behalten, wenn man zwischen Baustelle und Kunde wechselt; gespeichert wird
 * nur die gewählte.
 */
interface Eingabe {
  art: TerminArt;
  datum: string;
  zeitVon: string;
  zeitBis: string;
  wo: 'baustelle' | 'kunde';
  projectNumber: string;
  customerId: string;
  teilnehmer: string[];
  notiz: string;
  /**
   * Die Kennung des neuen Termins, vergeben beim ersten Speichern: ein zweiter
   * Versuch nach verlorener Antwort legt nichts Zweites an — auch nicht, wenn
   * das Fenster dazwischen zu war und der Entwurf wieder dasteht.
   */
  kennung?: string;
}

const standVon = (e: TerminEingabe): Eingabe => ({
  art: e.art, datum: e.datum, zeitVon: e.zeitVon ?? '', zeitBis: e.zeitBis ?? '', wo: e.customerId ? 'kunde' : 'baustelle',
  projectNumber: e.projectNumber ?? '', customerId: e.customerId ?? '', teilnehmer: e.teilnehmer, notiz: e.notiz ?? '',
});

/** Was gespeichert wird: Baustelle oder Kunde, nie beides. */
const eingabeAus = (w: Eingabe): TerminEingabe => ({
  art: w.art, datum: w.datum, zeitVon: w.zeitVon, zeitBis: w.zeitBis,
  projectNumber: w.wo === 'baustelle' ? w.projectNumber.trim() : '', customerId: w.wo === 'kunde' ? w.customerId : '',
  teilnehmer: w.teilnehmer, notiz: w.notiz,
});

type Vorbelegt = { art?: TerminArt; datum?: string; notiz?: string };

/** Ein frisches „Termin anlegen“, samt dem, was der Ort schon weiß. */
const leer = (vorgabe: TerminVorgabe, heute: string, vorbelegt: Vorbelegt = {}): Eingabe => ({
  art: vorbelegt.art ?? 'Kundentermin',
  datum: vorgabe.bezug === 'frei' ? vorgabe.datum : vorbelegt.datum ?? heute,
  zeitVon: '', zeitBis: '',
  wo: vorgabe.bezug === 'kunde' && vorgabe.baustellen.length === 0 ? 'kunde' : 'baustelle',
  projectNumber: vorgabe.bezug === 'baustelle' ? vorgabe.projectNumber : vorgabe.bezug === 'kunde' ? vorgabe.baustellen[0]?.projectNumber ?? '' : '',
  customerId: vorgabe.bezug === 'kunde' ? vorgabe.customerId : '',
  teilnehmer: [],
  notiz: vorbelegt.notiz ?? '',
});

/**
 * Je Ort ein Entwurf: wer am Mittwoch „Termin anlegen“ tippt, soll nicht den
 * halben Termin vom Dienstag sehen — der steht beim Dienstag wieder da.
 */
const entwurfName = (v: TerminVorgabe, vorbelegt?: Vorbelegt) =>
  `termin|${v.bezug}|${v.bezug === 'frei' ? v.datum : v.bezug === 'baustelle' ? v.projectNumber : v.customerId}|${vorbelegt ? JSON.stringify(vorbelegt) : ''}`;

/**
 * EIN TERMIN, DER KEIN EINSATZ IST (Plan 10.4): Art, Tag, Uhrzeit oder
 * Zeitfenster, Baustelle oder Kunde, Teilnehmer, Notiz. Er bucht nichts.
 *
 * DAS GANZE FENSTER (Paket 17, D2-B3): Formular, Fuß und das Schließen
 * gehören zusammen — ein Tipp daneben verlor bisher die halbe Eingabe. Beim
 * Anlegen bleibt der Entwurf und das Fenster sagt es, beim Ändern fragt es
 * (`FormularFenster`). Alle Wege zum Termin nehmen dieses Fenster.
 */
export default function TerminFormular({
  open,
  titel,
  companyId,
  vorgabe,
  termin,
  personen,
  heute,
  vorbelegt,
  onGespeichert,
  onSchliessen,
  weitere = [],
}: {
  open: boolean;
  /** Sonst „Termin anlegen“ bzw. „Termin ändern“. */
  titel?: string;
  companyId: string;
  vorgabe: TerminVorgabe;
  /** Zum Ändern; ohne ihn wird angelegt. Gelesen beim ersten Zeichnen — je Termin ein eigener `key`. */
  termin?: Termin;
  personen: AppUser[];
  heute: string;
  /**
   * Was ein neuer Termin schon mitbringt — die Besichtigung aus einem
   * Auftragseingang (M02b): Art, Tag und Notiz mit Ort und Anliegen.
   */
  vorbelegt?: Vorbelegt;
  /** Mit der Kennung des Termins — der Eingang hält fest, welcher es ist. */
  onGespeichert: (id: string) => void;
  onSchliessen: () => void;
  /** Weitere Handlungen am Termin (etwa „Termin löschen“) — im ⋯ des Fußes. */
  weitere?: RowMenuItem[];
}) {
  const toast = useToast();
  const neu = useFormularEntwurf<Eingabe>(entwurfName(vorgabe, vorbelegt), leer(vorgabe, heute, vorbelegt));
  /*
    DER LETZTE GEWINNT NICHT MEHR STILL (N-P-6): geändert wird nur, was hier
    geändert wurde, auf dem Stand, der beim Öffnen dastand (E-F14). `basis`
    ist dieser Stand; nach einer Rückfrage der neue.
  */
  const [basis, setBasis] = useState(termin);
  const [aenderung, setAenderung] = useState<Eingabe | null>(() => (termin ? standVon(eingabeVon(termin)) : null));
  const w = aenderung ?? neu.wert;
  const setzen = (wert: SetStateAction<Eingabe>) =>
    aenderung ? setAenderung((alt) => (typeof wert === 'function' ? wert(alt!) : wert)) : neu.setzen(wert);
  const setze = (teil: Partial<Eingabe>) => setzen((alt) => ({ ...alt, ...teil }));
  const { art, datum, zeitVon, zeitBis, wo, projectNumber, customerId, teilnehmer, notiz } = w;
  const geaendert = basis && aenderung
    ? JSON.stringify(aenderung) !== JSON.stringify(standVon(eingabeVon(basis)))
    : neu.geaendert;
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const [standFrage, setStandFrage] = useState<StandFrage<TerminEingabe> | null>(null);

  function verwerfen() {
    if (basis) setAenderung(standVon(eingabeVon(basis)));
    else neu.verwerfen();
    setFehler(null);
    setStandFrage(null);
  }

  /*
    WER AN DEM TAG FEHLT (P-6): beim Einteilen warnt das Formular längst, bei
    einem Termin sagte niemand etwas. Die Datenbank gibt nur heraus, was die
    Rolle wissen darf — den Grund nennt dieser Hinweis nie. Kommt keine
    Antwort, steht nichts da; im Einblick wird nicht gefragt (E85).
  */
  const { einblick } = useAuth();
  const [abwesend, setAbwesend] = useState<{ tag: string; liste: Abwesenheit[] } | null>(null);
  useEffect(() => {
    if (!open || !datum || einblick) return;
    let weg = false;
    listAbwesendInRange(datum, datum)
      .then((liste) => { if (!weg) setAbwesend({ tag: datum, liste }); })
      .catch(() => { if (!weg) setAbwesend(null); });
    return () => { weg = true; };
  }, [open, datum, einblick]);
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
    const eingabe = eingabeAus(w);
    if (!eingabe.projectNumber && !eingabe.customerId) {
      return setFehler(wo === 'baustelle' ? 'Bitte eine Baustelle wählen.' : 'Bitte einen Kunden wählen.');
    }
    setSpeichert(true);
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
          setAenderung(standVon(ueberholt.entwurf));
          setStandFrage(ueberholt.frage);
          return;
        }
      } else {
        const kennung = w.kennung ?? crypto.randomUUID();
        setze({ kennung });
        id = await terminAnlegen(companyId, {
          ...eingabe, projectNumber: eingabe.projectNumber || null, customerId: eingabe.customerId || null,
        }, kennung);
        neu.verwerfen();
      }
      toast.success(termin ? 'Termin geändert' : 'Termin angelegt');
      onGespeichert(id);
    } catch (err) {
      setFehler(grundAus(err, 'Der Termin konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  const name = titel ?? (termin ? 'Termin ändern' : 'Termin anlegen');
  return (
    <FormularFenster
      open={open} titel={name} art={termin ? 'bearbeiten' : 'neu'} geaendert={geaendert} speichert={speichert}
      onSchliessen={onSchliessen} onVerwerfen={verwerfen}
    >{(abbrechen) => (
    <form onSubmit={(e) => void speichern(e)} className="flex flex-col gap-4" aria-label={name}>
      <SelectField id="termin-art" label="Art" value={art} onChange={(e) => setze({ art: e.target.value as TerminArt })}>
        {TERMIN_ARTEN.map((a) => (
          <option key={a} value={a}>{artName(a)}</option>
        ))}
      </SelectField>
      <InputField id="termin-datum" label="Tag" type="date" pflicht value={datum} onChange={(e) => setze({ datum: e.target.value })} />
      {/* „Von“ und „Bis“ sind ein Paar und stehen in einer Reihe, wie beim Einsatz (D4-A8): „Bis“ stand allein unter „Tag“. */}
      <div className="grid grid-cols-2 gap-4">
        <InputField id="termin-von" label={art === 'Lieferung' ? 'Zeitfenster von' : 'Von'} type="time" value={zeitVon} onChange={(e) => setze({ zeitVon: e.target.value })} />
        <InputField id="termin-bis" label={art === 'Lieferung' ? 'Zeitfenster bis' : 'Bis'} type="time" value={zeitBis} onChange={(e) => setze({ zeitBis: e.target.value })} />
      </div>
      {/*
        DIE UHRZEIT WIEDER WEGNEHMEN, wie beim Einsatz (gemeldet am
        05.10.2026): das Uhrzeitfeld am iPhone hat keinen Knopf zum Leeren.
        Und verdrehte Zeiten gleich sagen, nicht erst beim Speichern.
      */}
      {(zeitVon || zeitBis) && (
        <div className="-mt-2 flex flex-col items-start gap-2">
          <Button type="button" variant="ghost" onClick={() => setze({ zeitVon: '', zeitBis: '' })}>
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
              <input type="radio" name="termin-wo" className="h-5 w-5 shrink-0 accent-[color:var(--accent-deep)]" checked={wo === 'baustelle'} onChange={() => setze({ wo: 'baustelle' })} />
              Auf einer Baustelle
            </label>
            <label className="flex min-h-touch cursor-pointer items-center gap-2 text-fliess text-ink">
              <input type="radio" name="termin-wo" className="h-5 w-5 shrink-0 accent-[color:var(--accent-deep)]" checked={wo === 'kunde'} onChange={() => setze({ wo: 'kunde' })} />
              Beim Kunden, ohne Baustelle
            </label>
          </div>
          {wo === 'baustelle' && vorgabe.bezug === 'frei' && (
            <BaustellenSelect id="termin-baustelle" companyId={companyId} value={projectNumber} onChange={(nr) => setze({ projectNumber: nr })} />
          )}
          {wo === 'baustelle' && vorgabe.bezug === 'kunde' && (
            vorgabe.baustellen.length === 0 ? (
              <p className="text-fliess text-ink-muted">Dieser Kunde hat noch keine Baustelle.</p>
            ) : (
              <SelectField id="termin-baustelle" label="Baustelle" value={projectNumber} onChange={(e) => setze({ projectNumber: e.target.value })}>
                {vorgabe.baustellen.map((b) => (
                  <option key={b.projectNumber} value={b.projectNumber}>{b.label}</option>
                ))}
              </SelectField>
            )
          )}
          {wo === 'kunde' && vorgabe.bezug === 'frei' && (
            // Gesucht auf dem Server, nur aktive Kunden (Ladezeit, 19.10.2026).
            <KundenAuswahl companyId={companyId} id="termin-kunde" value={customerId} onChange={(id) => setze({ customerId: id })} nurAktive />
          )}
        </fieldset>
      )}

      <PersonPicker
        legend="Teilnehmer"
        idPrefix="termin-teilnehmer"
        people={leute}
        selected={teilnehmer}
        onChange={(wer) => setze({ teilnehmer: wer })}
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

      <TextareaField id="termin-notiz" label="Notiz" value={notiz} onChange={(e) => setze({ notiz: e.target.value })} />

      {fehler && <ErrorState message={fehler} />}
      <StandRueckfrage frage={standFrage} namen={FELDNAMEN} onEntscheiden={(ja) => {
        if (ja && standFrage) setAenderung(standVon(uebernommen(eingabeAus(w), standFrage)));
        setStandFrage(null);
      }} />

      <Fensteraktionen
        fest
        about={termin ? `${terminKopf(termin)} am ${datumKurz(termin.datum)}` : name}
        weitere={weitere}
        // Am Handy schmaler: mit dem ⋯ bleibt der Fuß auch bei 360 px eine Zeile, wie am Einsatz (D4-B8).
        zweit={<Button type="button" variant="secondary" className="max-md:px-2" onClick={abbrechen} disabled={speichert}>Abbrechen</Button>}
        haupt={<Button type="submit" className="max-md:px-2.5" loading={speichert} disabled={!!standFrage}>{termin ? 'Änderung speichern' : 'Termin anlegen'}</Button>}
      />
    </form>
    )}</FormularFenster>
  );
}
