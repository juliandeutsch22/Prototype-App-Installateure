import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { listAssignmentsForUserInRange } from '@/lib/db/assignments';
import { listProjectsByNumbers } from '@/lib/db/projects';
import { listMaterials } from '@/lib/db/materials';
import { vorbereiten as scheinVorbereiten } from '@/lib/db/workSheets';
import {
  createWorkSheet,
  getWorkSheet,
  signWorkSheet,
  updateWorkSheetDraft,
  listWorkSheetsForProject,
  fotosAmEntwurf,
  scheinWartet,
  type NewWorkSheet,
} from '@/lib/db/workSheets';
import { fmtDauer, fmtMin, todayStr } from '@/lib/time';
import type { Material, Project, WorkSheet, WorkSheetZeit } from '@/types';
import type { WithId } from '@/lib/db/core';
import Card from '@/components/Card';
import Button from '@/components/Button';
import IconButton from '@/components/IconButton';
import Icon from '@/components/Icon';
import { knopfKlassen } from '@/components/knopf';
import Hinweiszeile from '@/components/Hinweiszeile';
import { useModul } from '@/lib/useModule';
import { useBaustelleVorbelegung } from '@/features/projects/useBaustelleVorbelegung';
import { baustelleVorbelegen, VORBELEG_TEXT, zuletztLesen, zuletztMerken, type VorbelegGrund } from '@/lib/baustelleVorbelegen';
import { einsatzVorrat } from '@/lib/einsatzVorratLaden';
import type { GemerkterTag } from '@/lib/einsatzVorrat';
import StandOhneNetz from '@/features/assignments/StandOhneNetz';
import Aktionsleiste from '@/components/Aktionsleiste';
import Angaben, { Nummer } from '@/components/Angaben';
import { Marke } from '@/components/Badge';
import PageHeader from '@/components/PageHeader';
import SignaturePad, { type SignaturePadHandle } from '@/components/SignaturePad';
import BaustellenSelect from '@/components/BaustellenSelect';
import { AdresseLink, TelefonLink } from '@/components/Kontakt';
import { InputField } from '@/components/Field';
import InfoHint from '@/components/InfoHint';
import { List, ListRow } from '@/components/ListRow';
import { useToast } from '@/components/Toast';
import { ErrorState, EmptyState, LoadingState } from '@/components/States';
import { Schrittleiste, Zusammenfassung } from './Schrittfolge';
import { abschlussSperre } from './abschlussSperre';
import { SCHRITTE, useEineSeite, type Schritt } from './schritte';
import MaterialErfassen from './MaterialErfassen';
import { neueKennung, ohneKennung, type MaterialZeile } from './materialZeilen';
import LeistungszeitErfassen, { ZeileEntfernen } from './LeistungszeitErfassen';
import { komprimiere, fotoHochladen, fotoEntfernen, fotoAdresse } from '@/lib/db/scheinFotos';
import {
  darfFotografieren,
  nochNichtOben,
  fuerDenSchein,
  groesse,
  MAX_FOTOS,
  type FotoEntwurf,
} from './fotos';
import { grundAus } from '@/lib/fehlerGrund';
import { FACH_GELEERT, vorgemerktMeldung } from '@/lib/sync/ausgangsfach';
import { istNetzfehler } from '@/lib/sync/netzfehler';
import { entwurfMitVorgemerktem } from './vorgemerkt';
import { enthaeltAlles, gesicherterSchein, gesichertEntfernen, inhaltAus, type GesicherterSchein } from '@/lib/scheinSicherung';
import { eigenerKlaerfall, klaerfachRuht, klaerfallErledigen } from '@/lib/db/pg/scheinKlaerfach';
import { geraetePruefsumme } from '@/lib/scheinPruefsumme';
import type { HashbarerSchein } from '@shared/scheinHash';
import { datumAT } from '@/lib/datum';
import { abrechnungText, stundenSindGrundlage } from '@/lib/abrechnung';
import { useAmHandy } from '@/lib/breiten';
import ConfirmDialog from '@/components/ConfirmDialog';
import { useUngespeichertWarnung } from '@/lib/ungespeichert';
import { begonneneScheine, begonnenMerken, begonnenVergessen, begonnenZur, wannBegonnen } from './begonnen';

/**
 * Handwerksschein erstellen, unterschreiben lassen, einfrieren.
 *
 * DER WERT LIEGT NICHT IM UNTERSCHREIBEN, sondern darin, dass die Kette
 * Zeit → Schein → Rechnung geschlossen wird. Regiestunden sind die am
 * häufigsten bestrittene Rechnungsposition; ohne unterschriebenen Beleg lässt
 * sich eine Mehrstunde im Zweifel nicht durchsetzen.
 *
 * Vorausgefüllt werden die ZEITEN — die weiß das System, und zwar für die
 * ganze Mannschaft des Tages; der Monteur soll auf der Baustelle nichts
 * abtippen, was ohnehin erfasst ist.
 *
 * DAS MATERIAL TRÄGT ER SELBST EIN. Gemeldet: „der Schein ist größtenteils
 * für private Kunden mit kleineren Aufträgen und Reparaturen, da ist es
 * schwierig, das schon im Voraus zu sagen." Vorausgefüllt wurde bis hierher
 * aus den MaterialANFORDERUNGEN der Baustelle — also aus dem, was jemand
 * vorab bestellt hatte. Bei einer Reparatur bestellt niemand vorab. Näheres
 * in `MaterialErfassen.tsx`.
 *
 * EIN ENTWURF LÄSST SICH WIEDER ÖFFNEN — über `?entwurf=<Kennung>`.
 *
 * „Als Entwurf speichern" war bis hierher eine Sackgasse: der Schein landete
 * in der Liste, und dort gab es nur Aufklappen, PDF und Storno. Wer ihn
 * anlegte, um ihn später unterschreiben zu lassen, kam nie wieder hinein und
 * musste alles neu tippen. Das ist der Regelfall, für den der Knopf da ist:
 * der Schein wird am Vormittag vorbereitet und am Nachmittag unterschrieben.
 */
/**
 * EINE Meldung für beide Ausgänge, und das ist keine Bequemlichkeit.
 *
 * Gegen den Emulator nachgemessen: eine Kennung, die es nicht gibt, kommt
 * NICHT als „nicht gefunden" zurück, sondern als abgewiesener Zugriff — die
 * Regel liest `resource.data.companyId`, und `resource` ist bei einem
 * fehlenden Dokument null. Ein fehlender und ein fremder Schein sehen von
 * hier aus also gleich aus. Zwei verschiedene Meldungen wären eine
 * Behauptung, die die Datenbank gar nicht gemacht hat.
 */
const NICHT_ZU_OEFFNEN =
  'Dieser Entwurf lässt sich nicht öffnen — die Kennung stimmt nicht, oder er gehört nicht zu diesem Betrieb.';

/**
 * Ohne Netz und ohne wartenden Stand im Gerät (E49). Dann liegt der Entwurf
 * nur auf dem Server — „die Kennung stimmt nicht“ wäre die falsche Auskunft.
 */
const OHNE_NETZ_NICHT_ZU_OEFFNEN =
  'Ohne Verbindung lässt sich dieser Entwurf nicht laden: er liegt auf dem Server, nicht auf diesem Gerät. Sobald wieder Netz da ist, noch einmal öffnen.';

/** Ein Lesefehler, hinter dem fehlendes Netz steht — wie der Sender des Ausgangsfachs es erkennt. */
function ohneNetz(fehler: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return istNetzfehler({ message: fehler instanceof Error ? fehler.message : String(fehler ?? '') });
}

/**
 * Steht diese Entwurfszeile auch in der Vorausfüllung?
 *
 * Verglichen wird, was die Zeit ausmacht — wer, von wann bis wann, Pause,
 * Minuten. Die Tätigkeit bleibt aussen vor: sie ist Freitext und darf sich
 * seit dem Speichern geändert haben, ohne dass es eine andere Zeit wäre.
 */
function gleicheZeile(a: WorkSheetZeit, b: WorkSheetZeit): boolean {
  return (
    // `?? ''`: Altdaten tragen nicht in jeder Zeile einen Namen — die Ansicht
    // darf daran nicht ganz abstürzen (offene Punkte C7).
    (a.mitarbeiter ?? '').trim().toLowerCase() === (b.mitarbeiter ?? '').trim().toLowerCase() &&
    (a.von ?? '') === (b.von ?? '') &&
    (a.bis ?? '') === (b.bis ?? '') &&
    (a.pauseMin ?? 0) === (b.pauseMin ?? 0) &&
    a.minuten === b.minuten
  );
}

/**
 * JEDE ADRESSE EIN EIGENES FORMULAR. Der begonnene Schein (`begonnen.ts`) wird
 * beim Einhängen geholt; ohne den Schlüssel trüge der Wechsel vom neuen Schein
 * zum gespeicherten Entwurf die Eingaben des einen in den anderen.
 */
export default function WorkSheetView() {
  const [suchparameter] = useSearchParams();
  const { projectNumber = '' } = useParams();
  const [runde, setRunde] = useState(0);
  return (
    <ScheinFormular
      key={`${projectNumber}|${suchparameter.toString()}|${runde}`}
      onNeuBeginnen={() => setRunde((r) => r + 1)}
    />
  );
}

function ScheinFormular({ onNeuBeginnen }: { onNeuBeginnen: () => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const params = useParams();
  const [suchparameter] = useSearchParams();

  const projektAusUrl = params.projectNumber ?? suchparameter.get('projekt') ?? '';
  const datumAusUrl = suchparameter.get('datum') ?? todayStr();
  /** Die Kennung eines bestehenden Entwurfs — dann wird geändert statt angelegt. */
  const entwurfId = suchparameter.get('entwurf');
  /**
   * „Ersatzschein anlegen“ nach einem Storno (Durchsicht 15.11.2026, P4):
   * der stornierte Schein, den dieser ersetzt. Nur für einen NEUEN Schein —
   * ein Entwurf trägt seinen Verweis schon (oder keinen).
   */
  const fallId = entwurfId ? suchparameter.get('fall') : null;
  /*
    WAS HIER SCHON BEGONNEN UND NICHT GESPEICHERT WURDE (Durchsicht Dezember
    2026, `begonnen.ts`). Ein neuer Schein geht gleich damit auf; bei einem
    Entwurf legt ihn das Laden darunter über den gespeicherten Stand. Hat ein
    Foto den Entwurf inzwischen angelegt, führt ein Hinweis dorthin — hier
    weiterzuschreiben legte einen zweiten Schein an.
  */
  const [gefunden] = useState(() => user
    ? begonnenZur(begonneneScheine(user.companyId, user.uid), {
      entwurf: entwurfId, fall: fallId, projekt: projektAusUrl,
      datum: suchparameter.get('datum'), ersetzt: suchparameter.get('ersetzt'),
    })
    : undefined);
  const begonnen = gefunden && (entwurfId || !gefunden.scheinId) ? gefunden : undefined;
  const [andererOffen, setAndererOffen] = useState(!!gefunden && !begonnen);
  const neuBegonnen = entwurfId ? undefined : begonnen;
  const ersetztId = entwurfId ? null : suchparameter.get('ersetzt') ?? neuBegonnen?.ersetzt ?? null;

  const [projekt, setProjekt] = useState<WithId<Project> | undefined>();
  const angeboteAn = useModul('angebote');
  const [projectNumber, setProjectNumber] = useState(neuBegonnen?.projectNumber ?? projektAusUrl);
  const [datum, setDatum] = useState(neuBegonnen?.datum ?? datumAusUrl);
  const [zeiten, setZeiten] = useState<WorkSheetZeit[]>(neuBegonnen?.zeiten ?? []);
  const [material, setMaterial] = useState<MaterialZeile[]>(
    () => (neuBegonnen?.material ?? []).map((m) => ({ ...m, id: neueKennung() })),
  );
  /** Der Lagerkatalog für die Suche beim Eintragen — mehr braucht es hier nicht. */
  const [materials, setMaterials] = useState<WithId<Material>[]>([]);
  const [notizen, setNotizen] = useState(neuBegonnen?.notizen ?? '');
  /*
    Die Kennung des Scheins, an dem gerade gearbeitet wird.

    Beginnt mit dem Entwurf aus der Adresse und wird gesetzt, sobald ein
    Entwurf entsteht — was das erste Foto auslöst. Fotos brauchen einen Ort im
    Storage, und der hängt an der Kennung; ohne sie landeten sie in einem
    Ordner, den später nichts mehr einem Schein zuordnet.
  */
  const [scheinId, setScheinId] = useState<string | null>(entwurfId);
  /*
    DIESELBE KENNUNG ALS REF, dazu die laufende Anlage (Prüflauf 25.09.2026,
    P1-04). Der Zustand oben kommt in einer Funktion erst beim nächsten
    Zeichnen an; wer ihn aus der Closure las — die Schleife über mehrere
    gewählte Fotos, oder „Entwurf speichern", während das erste Foto den
    Entwurf gerade anlegt —, sah noch `null` und legte einen ZWEITEN Entwurf
    an. Zwei Belege über dieselbe Arbeit, und niemand weiss, welcher gilt.
  */
  const scheinIdRef = useRef<string | null>(entwurfId);
  const anlageRef = useRef<Promise<string> | null>(null);
  /** Die Fotos im Formular — hochgeladen oder noch nicht. Immer freiwillig. */
  const [fotos, setFotosZustand] = useState<FotoEntwurf[]>([]);
  /*
    SPIEGEL DER LISTE, damit sie sich AUSSERHALB eines Zustands-Aktualisierers
    lesen lässt. Die Liste muss nach jedem Upload sofort ans Dokument
    geschrieben werden; `setFotos((f) => …)` liefert den aktuellen Stand nur
    innerhalb der Rückrufe, und ein Schreibvorgang von dort wäre ein
    Seiteneffekt in einer Funktion, die React zweimal aufrufen darf.
  */
  const fotosRef = useRef<FotoEntwurf[]>([]);
  function setFotos(naechste: FotoEntwurf[]) {
    fotosRef.current = naechste;
    setFotosZustand(naechste);
  }
  const [fotoLaeuft, setFotoLaeuft] = useState(false);
  /*
    WELCHE FOTOS NOCH IM GERÄT WARTEN (E49) — nach Pfad. Ohne Netz geht ein
    Bild ins Ausgangsfach statt in den Speicher; es steht dann schon im Schein,
    die Datei kommt mit dem nächsten Empfang nach. Das soll am Bild stehen,
    statt einer Größe, die nach „ist oben“ aussieht.
  */
  const [wartendeFotos, setWartendeFotos] = useState<ReadonlySet<string>>(() => new Set());
  async function wartendesNachsehen(id: string | null) {
    if (!id) return;
    const wartend = await scheinWartet(id).catch(() => undefined);
    setWartendeFotos(new Set(Object.keys(wartend?.dateien ?? {})));
  }
  useEffect(() => {
    // Nach jedem Nachsendelauf: was ist inzwischen angekommen?
    const nachsehen = () => void wartendesNachsehen(scheinIdRef.current);
    window.addEventListener(FACH_GELEERT, nachsehen);
    return () => window.removeEventListener(FACH_GELEERT, nachsehen);
  }, []);
  /*
    WELCHE ZEILEN VOR ORT ENTSTANDEN SIND — nach Position in `zeiten`.

    Nur sie lassen sich wieder wegnehmen. Eine Zeile aus der Zeiterfassung
    steht für eine gebuchte Zeit; sie hier zu entfernen änderte den Beleg,
    nicht die Buchung, und die beiden liefen auseinander, ohne dass es jemand
    sähe. Der Zustand lebt nur im Formular — im Schein steht am Ende einfach
    eine Liste von Zeilen, und woher sie kam, ist für den Kunden ohne Belang.
  */
  const [, setSelbstErfasst] = useState<Set<number>>(new Set());
  /*
    GEBUCHT, ABER NICHT AUF DIESEM SCHEIN (Durchsicht 15.11.2026, P5) — mit
    Grund. `schon`: steht bereits auf einem unterschriebenen Schein dieses
    Tages; die Datenbank schlägt sie nicht noch einmal vor, sonst
    unterschriebe der Kunde dieselben Stunden zweimal. `weg`: hier bewusst
    weggenommen (etwa die Stunden eines anderen Auftrags). Beides steht
    sichtbar da und lässt sich mit einem Tipp doch übernehmen — Beleg und
    Buchung laufen damit nicht still auseinander.
  */
  const [nichtHier, setNichtHier] = useState<{ zeile: WorkSheetZeit; grund: 'schon' | 'weg' | 'vorher' }[]>([]);
  /** Dieselbe Liste der weggenommenen als Ref — die Vorausfüllung filtert danach, ohne an ihr zu hängen. */
  const weggenommenRef = useRef<WorkSheetZeit[]>(neuBegonnen?.weg ?? []);
  /** Die Zeiten, wie sie im gespeicherten Entwurf standen, samt dessen Baustelle und Tag. */
  const imEntwurfRef = useRef<{ schluessel: string; zeilen: WorkSheetZeit[] } | null>(null);
  /**
   * Zeilen des Entwurfs, zu denen es beim Wechsel von Baustelle oder Tag
   * keine bekannte Buchung gab (Durchsicht Dezember 2026). Ob sie getippt
   * oder eine alte Buchung sind, weiß dann niemand: auf den neuen Schein
   * dürfen sie nicht von selbst, still verschwinden auch nicht — sie stehen
   * daneben.
   */
  const vorherRef = useRef<WorkSheetZeit[]>(neuBegonnen?.vorher ?? []);
  /*
    Dieselbe Menge als Ref. Der Vorausfüll-Effekt braucht sie beim Eintreffen
    der Antwort, darf aber nicht an ihr HÄNGEN — sonst liefe er bei jeder
    getippten Zeile neu und holte die Vorausfüllung ein zweites Mal.
  */
  const selbstErfasstRef = useRef<Set<number>>(new Set(neuBegonnen?.selbst));
  /** Die zuletzt geholten gebuchten Zeiten, samt Baustelle und Tag — trennt beim Ablegen Gebuchtes von Eigenem. */
  const gebuchtRef = useRef<{ schluessel: string; zeilen: WorkSheetZeit[] } | null>(null);
  /** Hat hier jemand etwas eingegeben? Vorbelegung, Vorausfüllung und Laden zählen nicht. */
  const [geaendert, setGeaendert] = useState(false);
  /** Hat der Monteur die Warnung „Fotos fehlen" schon gesehen? */
  const [ohneFotosBestaetigt, setOhneFotosBestaetigt] = useState(false);
  const [laden, setLaden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * Fehler der VORAUSFÜLLUNG — getrennt von `error`.
   *
   * Er hält das Formular nicht auf: der Schein ist ein Beleg über Arbeit, die
   * geleistet wurde, und der Kunde steht daneben. Dass die Stunden nicht
   * automatisch eingetragen werden konnten, ist ärgerlich — aber kein Grund,
   * das Unterschreiben zu verweigern.
   */
  const [vorfuellFehler, setVorfuellFehler] = useState<string | null>(null);
  /** Hochzählen erzwingt einen neuen Anlauf der Vorausfüllung. */
  const [versuch, setVersuch] = useState(0);
  const [speichert, setSpeichert] = useState(false);
  /**
   * Solange der Entwurf geholt wird, darf NICHTS gespeichert werden.
   *
   * Sonst schriebe ein schneller Finger den halb geladenen Zustand über den
   * vollständigen — und der Monteur verlöre genau das, was er sich vorhin
   * aufgehoben hat.
   */
  const [entwurfLaedt, setEntwurfLaedt] = useState(!!entwurfId);
  const [entwurfFehler, setEntwurfFehler] = useState<string | null>(null);
  /*
    AUS „NICHT ANGEKOMMEN“ WIEDER AUFGENOMMEN (P-1, Durchsicht 23.11.2026):
    die Sicherung auf dem Gerät, deren Inhalt das Formular trägt. Sie geht
    erst vom Gerät, wenn der Schein wieder gespeichert ist — im Fach oder auf
    dem Server (erst sichern, dann räumen).
  */
  const [gesichert, setGesichert] = useState<GesicherterSchein | null>(null);
  /** Der zuletzt geschriebene Inhalt — über ihn rechnet das Unterschreiben die Prüfsumme (K-7). */
  const zuletztGeschrieben = useRef<Omit<HashbarerSchein, 'unterschriften'> | null>(null);
  /**
   * Die im Entwurf gespeicherten Zeiten — der Rückfall, wenn das Auffrischen
   * scheitert. Ohne ihn stünde der wieder geöffnete Schein ohne Stunden da,
   * obwohl sie im Entwurf sauber gespeichert sind. Er gilt nur für die
   * Baustelle und den Tag, zu denen die Zeiten gehören.
   */
  const entwurfZeiten = useRef<{ schluessel: string; zeilen: WorkSheetZeit[] } | null>(neuBegonnen ? {
    schluessel: `${projectNumber}|${datum}`,
    zeilen: neuBegonnen.zeiten.filter((_, i) => !neuBegonnen.selbst.includes(i)),
  } : null);
  /**
   * Die Zeilen des Entwurfs, die mit der ersten gelungenen Vorausfüllung
   * noch abzugleichen sind — samt Baustelle und Tag, zu denen sie gehören.
   *
   * Im Entwurf steht nicht, woher eine Zeile kam. Vor Ort getippte Zeilen
   * haben aber keine Buchung hinter sich; ersetzte die Vorausfüllung die
   * Liste, wären sie weg (Prüflauf 25.09.2026, P1-02). Deshalb bleibt jede
   * Entwurfszeile stehen, der keine gebuchte entspricht — als selbst
   * erfasst, also mit Kreuz, falls sie doch überholt ist.
   */
  const entwurfAbgleich = useRef<{ schluessel: string; zeilen: WorkSheetZeit[]; stand?: number } | null>(null);
  /**
   * Zu welchem Schein — Baustelle UND Tag — das eingetragene Material gehört.
   *
   * Der Wechsel auf einen anderen Schein räumt die Zeilen weg. Ein GELADENER
   * Entwurf setzt Baustelle und Tag aber auch, und ohne diesen Merker sähe
   * das Wegräumen wie ein Wechsel aus: es löschte genau das Material, das
   * gerade aus dem Entwurf gekommen ist.
   */
  const materialGehoertZu = useRef(`${projectNumber}|${datum}`);

  /** Unterschriften — erst wenn beide da sind, lässt sich einfrieren. */
  const [monteurName, setMonteurName] = useState(user?.name ?? '');
  const [kundeName, setKundeName] = useState('');
  /**
   * Nur OB unterschrieben ist, nicht WOMIT.
   *
   * Vorher lag hier bei jedem Strichende ein frisch erzeugtes PNG von rund
   * hundert Kilobyte — zwei Felder, jeder Strich, jedes Mal ein Neurendern
   * dieser ganzen Ansicht. Das Bild wird jetzt genau einmal geholt: beim
   * Einfrieren.
   */
  const [monteurGesetzt, setMonteurGesetzt] = useState(false);
  const [kundeGesetzt, setKundeGesetzt] = useState(false);
  const monteurFeld = useRef<SignaturePadHandle>(null);
  const kundeFeld = useRef<SignaturePadHandle>(null);

  const [bestehende, setBestehende] = useState<WithId<WorkSheet>[]>([]);

  /*
    VORBELEGT NACH DER EINEN REGEL (B3, E83): laufender Arbeitstag (nur für
    heute), sonst der Einsatz des Tages — bei mehreren der zuletzt benutzte
    unter ihnen, sonst keiner —, ohne Einsatz die zuletzt benutzte Baustelle.
    Nie über die Adresse, einen Entwurf oder eine eigene Wahl hinweg, und nur
    ins leere Feld (P1-03): die Antwort kommt womöglich erst, nachdem schon
    gewählt ist, und ein Wechsel räumte das Material weg.
  */
  const [baustelleBeruehrt, setBaustelleBeruehrt] = useState(!!projectNumber || !!entwurfId);
  const [vorbelegt, setVorbelegt] = useState<VorbelegGrund | null>(null);
  const vorbelegung = useBaustelleVorbelegung({ aktiv: !baustelleBeruehrt, datum });
  useEffect(() => {
    if (baustelleBeruehrt || !vorbelegung) return;
    setBaustelleBeruehrt(true);
    if (projectNumber) return;
    setProjectNumber(vorbelegung.nr);
    setVorbelegt(vorbelegung.grund);
  }, [vorbelegung, baustelleBeruehrt, projectNumber]);
  const vonHandGewaehlt = () => {
    setBaustelleBeruehrt(true);
    setVorbelegt(null);
    // Beim Entwurf ist die Baustelle Inhalt; im leeren Formular ist die Wahl allein noch keine Arbeit.
    if (entwurfId) setGeaendert(true);
  };

  /**
   * Die eigenen Einsätze am gewählten Tag — der eigentliche Einstieg.
   *
   * EIN MONTEUR SUCHT SEINE BAUSTELLE NICHT IN EINER LISTE. Er war heute auf
   * ein, zwei Baustellen, und für eine davon schreibt er den Schein. Die
   * Auswahl über alle Baustellen des Betriebs ist der Umweg für den Fall, dass
   * die Einteilung fehlt oder jemand aus dem Büro einen Schein nachträgt.
   *
   * Bei genau einem Einsatz wird vorausgewählt: dann ist die Frage, die das
   * Auswahlfeld stellt, bereits beantwortet.
   */
  const [heutige, setHeutige] = useState<{ projectNumber: string; name: string }[]>([]);
  /*
    OHNE NETZ STEHEN DIE GEMERKTEN EINSÄTZE DES TAGES ZUR WAHL (P-8). Der Kopf
    des Scheins — Kunde samt Kennung, Adresse, Abrechnungsart — kommt dann aus
    dem Vorrat am Gerät. Kommt das Netz zurück, zählt nur der frische Stand.
  */
  const [gemerkt, setGemerkt] = useState<GemerkterTag | undefined>();
  const gemerktStand = useRef(gemerkt);
  gemerktStand.current = gemerkt;
  const [einsatzVersuch, setEinsatzVersuch] = useState(0);
  const [nachNetz, setNachNetz] = useState(0);

  useEffect(() => {
    if (!user) return;
    let verworfen = false;
    listAssignmentsForUserInRange(user.companyId, user.uid, datum, datum)
      .then(async (einsaetze) => {
        if (verworfen) return;
        const nummern = [...new Set(einsaetze.map((a) => a.projectNumber))];
        const stamm = nummern.length > 0 ? await listProjectsByNumbers(user.companyId, nummern) : [];
        if (verworfen) return;
        const alt = gemerktStand.current;
        if (alt) {
          setProjekt((p) => (p && alt.projekte.includes(p) ? stamm.find((x) => x.projectNumber === p.projectNumber) ?? p : p));
          setGemerkt(undefined);
          setNachNetz((n) => n + 1);
        }
        setHeutige(
          nummern.map((nr) => ({
            projectNumber: nr,
            name: stamm.find((p) => p.projectNumber === nr)?.customerName ?? nr,
          })),
        );
        // Die Vorauswahl steht seit E83 in der einen Regel (`vorbelegung` oben), mit den Gründen von P1-03.
      })
      .catch(async (e: unknown) => {
        const tag = (await (await einsatzVorrat())?.gemerkteTage(user, e))?.find((t) => t.tag === datum && t.einsaetze.length > 0);
        if (verworfen) return;
        setGemerkt(tag);
        setHeutige((tag?.projekte ?? [])
          .filter((p, i, alle) => alle.findIndex((x) => x.projectNumber === p.projectNumber) === i)
          .map((p) => ({ projectNumber: p.projectNumber, name: p.customerName })));
      });
    return () => {
      verworfen = true;
    };
  }, [user, datum, einsatzVersuch]);

  useEffect(() => {
    if (!gemerkt || !user) return;
    if (projectNumber) {
      const aus = gemerkt.projekte.find((p) => p.projectNumber === projectNumber);
      if (aus) setProjekt((p) => (p?.projectNumber === projectNumber ? p : aus));
      return;
    }
    if (baustelleBeruehrt) return;
    // Dieselbe Regel wie mit Netz (`useBaustelleVorbelegung`), nur aus dem Vorrat.
    const v = baustelleVorbelegen({
      einsaetze: gemerkt.projekte.map((p) => p.projectNumber),
      zuletzt: zuletztLesen(user.companyId, user.uid),
    });
    if (!v) return;
    setBaustelleBeruehrt(true);
    setProjectNumber(v.nr);
    setVorbelegt(v.grund);
  }, [gemerkt, user, projectNumber, projekt, baustelleBeruehrt]);

  /**
   * Die Zeiten der Baustelle vorausfüllen.
   *
   * Die Zeiten werden auf das gewählte Datum eingegrenzt — ein Schein geht
   * über einen Tag, nicht über die Laufzeit der Baustelle. Wer mehrere Tage
   * zusammenfassen will, legt mehrere Scheine an; das entspricht dem
   * Papierbeleg und hält den Streitfall klein.
   */
  /**
   * Baustelle oder Tag gewechselt = ein ANDERER Schein. Das eingetragene
   * Material gehört zum vorigen und muss weg.
   *
   * Bewusst ein eigener Effekt und nicht der der Vorausfüllung: der hängt
   * auch an `versuch`, und ein zweiter Anlauf für die Zeiten darf die von
   * Hand getippten Zeilen nicht mitnehmen.
   */
  useEffect(() => {
    const jetzt = `${projectNumber}|${datum}`;
    if (materialGehoertZu.current === jetzt) return;
    const alt = materialGehoertZu.current;
    const ausEntwurf = (z: WorkSheetZeit) =>
      imEntwurfRef.current?.schluessel === alt && imEntwurfRef.current.zeilen.some((e) => gleicheZeile(e, z));
    const gebucht = gebuchtRef.current?.schluessel === alt ? gebuchtRef.current.zeilen : [];
    if (imEntwurfRef.current?.schluessel === alt) {
      vorherRef.current = zeiten.filter((z) => ausEntwurf(z) && !gebucht.some((g) => gleicheZeile(g, z)));
    }
    const eigene = zeiten.filter((z, i) => selbstErfasstRef.current.has(i) && !ausEntwurf(z));
    materialGehoertZu.current = jetzt;
    setMaterial([]);
    setNichtHier(vorherRef.current.map((zeile) => ({ zeile, grund: 'vorher' as const })));
    /*
      DIE GEBUCHTEN STUNDEN BLEIBEN BEIM ALTEN SCHEIN, und zwar sofort: lädt
      die Vorausfüllung langsam oder gar nicht, stünden sie sonst auf einem
      Beleg über einen anderen Tag oder Kunden.

      Die vor Ort getippten Zeiten bleiben stehen (die Vorausfüllung lässt
      sie ausdrücklich leben), trugen aber noch den ALTEN Tag — ein Schein
      über den 12. mit einer Zeile vom 11. (Prüflauf 25.09.2026, P1-20). Ein
      Schein geht über genau einen Tag; seine Zeilen tragen diesen.
    */
    selbstErfasstRef.current = new Set(eigene.map((_, i) => i));
    setSelbstErfasst(selbstErfasstRef.current);
    setZeiten(eigene.map((r) => ({ ...r, datum })));
    // `zeiten` ist der Stand beim Wechsel; an jeder Zeile hängen darf der Effekt nicht.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectNumber, datum]);

  /*
    DER ERSATZSCHEIN (P4): Material und Notizen des stornierten Scheins als
    Vorlage — korrigiert wird meist eine Menge, nicht alles neu. Die Zeiten
    kommen wie bei jedem Schein aus der Zeiterfassung. Der Verweis geht beim
    Anlegen mit; der Ersatz erbt so die Verrechnung des stornierten und kommt
    nicht noch einmal auf eine Rechnung. Ist der Schein nicht (mehr)
    storniert, gibt es keinen Verweis — das steht dann da.
  */
  const [ersatzFuer, setErsatzFuer] = useState<WithId<WorkSheet> | null>(null);
  const [ersatzFehler, setErsatzFehler] = useState<string | null>(null);
  useEffect(() => {
    if (!ersetztId) return;
    let weg = false;
    getWorkSheet(ersetztId)
      .then((alt) => {
        if (weg) return;
        if (!alt || alt.status !== 'Storniert') {
          setErsatzFehler('Der Schein, der ersetzt werden sollte, ist nicht storniert — dieser Schein entsteht ohne Bezug zu ihm.');
          return;
        }
        setErsatzFuer(alt);
        // Liegt der Ersatz schon begonnen da, gilt dessen Inhalt — auch, was dort bewusst fehlt.
        if (neuBegonnen) return;
        materialGehoertZu.current = `${alt.projectNumber}|${alt.datum}`;
        setMaterial((jetzt) => (jetzt.length > 0 ? jetzt : alt.material.map((m) => ({ ...m, id: neueKennung() }))));
        setNotizen((jetzt) => jetzt || alt.notizen || '');
      })
      .catch(() => {
        if (!weg) setErsatzFehler('Der stornierte Schein ließ sich nicht laden — dieser Schein entsteht ohne Bezug zu ihm.');
      });
    return () => { weg = true; };
    // `neuBegonnen` steht seit dem Einhängen fest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ersetztId]);

  /**
   * Einen bestehenden Entwurf ins Formular holen.
   *
   * WAS ÜBERNOMMEN WIRD UND WAS NEU GEHOLT WIRD, ist eine Unterscheidung
   * zwischen ABGELEITETEN und VON HAND ERFASSTEN Angaben:
   *
   *   Zeiten    — abgeleitet. Sie kommen frisch vom Server (der Effekt
   *               darunter läuft, sobald die Baustelle steht). Wer den
   *               Entwurf am Vormittag anlegt und erst danach seine Zeit
   *               bucht, fände sonst am Nachmittag einen Schein ohne
   *               Stunden. Unterschrieben ist noch nichts, es geht also
   *               nichts verloren.
   *   Material,
   *   Notizen,
   *   Namen     — von Hand erfasst. Die stehen so im Entwurf und werden
   *               unverändert übernommen; sie neu zu holen gibt es gar nicht.
   *
   * NUR ENTWÜRFE. Ein unterschriebener oder stornierter Schein ist
   * eingefroren; ihn hier zu öffnen ergäbe ein Formular, dessen Speichern die
   * Rules ablehnen — ein Knopf, der nichts tut, ist schlimmer als keiner.
   *
   * Der VERWORFENE Entwurf bekommt eine eigene Meldung. „Lässt sich nicht
   * mehr ändern" wäre bei ihm schlicht falsch: er lässt sich sehr wohl
   * wieder aufnehmen, nur nicht von hier aus.
   */
  useEffect(() => {
    if (!entwurfId) return;
    let verworfen = false;
    setEntwurfLaedt(true);
    setEntwurfFehler(null);
    /*
      DER STAND VOM SERVER UND DAS, WAS IM GERÄT WARTET (E49). Ohne Netz, oder
      bevor ein im Keller gespeicherter Entwurf angekommen ist, steht er nur
      im Ausgangsfach; geöffnet wird dann von dort. Was wartet, ist neuer als
      der Server und liegt darüber — genau so wird es auch ankommen.
    */
    Promise.all([
      getWorkSheet(entwurfId).then(
        (vomServer) => ({ vomServer, fehler: null as unknown }),
        (fehler: unknown) => ({ vomServer: undefined, fehler: fehler ?? new Error('unbekannt') }),
      ),
      scheinWartet(entwurfId).catch(() => undefined),
      /*
        K-6: aus „Nicht angekommen“ geöffnet, kann der Stand schon im Klärfach
        des Betriebs liegen statt auf dem Gerät — dann von dort. Wurde dort
        ein bestimmter Fall angetippt (`fall`), gilt genau der: vom selben
        Schein kann daneben ein anderer Stand liegen (Handy und Tablet).
      */
      (async () => {
        if (!user) return undefined;
        const angetippt = fallId
          ? await eigenerKlaerfall(user.uid, entwurfId, (g) => g.klaerfallId === fallId).catch(() => undefined)
          : undefined;
        return angetippt
          ?? await gesicherterSchein(user.uid, entwurfId).catch(() => undefined)
          ?? (suchparameter.get('gesichert') === '1' ? await eigenerKlaerfall(user.uid, entwurfId).catch(() => undefined) : undefined);
      })(),
    ])
      .then(([{ vomServer: vomServerSelbst, fehler }, wartend, sicherung]) => {
        if (verworfen) return;
        /*
          DER GESICHERTE INHALT LIEGT ÜBER DEM SERVER (P-1): er ist das, was
          der Monteur zuletzt eingegeben hat und was nicht ankam. Was danach
          noch im Fach wartet, liegt darüber. Die Unterschriften gehen nicht
          mit — es wird neu unterschrieben.
        */
        const gesichertInhalt = sicherung ? inhaltAus(sicherung) : undefined;
        setGesichert(sicherung ?? null);
        const vomServer = gesichertInhalt ? entwurfMitVorgemerktem(vomServerSelbst, gesichertInhalt) : vomServerSelbst;
        if (wartend?.unterschrieben) {
          setEntwurfFehler(
            'Dieser Schein ist unterschrieben und wartet auf diesem Gerät auf Verbindung. Er geht von selbst hinaus, sobald wieder Netz da ist.',
          );
          return;
        }
        const schein = entwurfMitVorgemerktem(vomServer, wartend);
        if (!schein) {
          setEntwurfFehler(fehler && ohneNetz(fehler) ? OHNE_NETZ_NICHT_ZU_OEFFNEN : NICHT_ZU_OEFFNEN);
          return;
        }
        if (schein.status === 'Verworfen') {
          setEntwurfFehler(
            'Dieser Entwurf ist verworfen. In der Liste der Handwerksscheine lässt er sich unter „verworfene Entwürfe anzeigen“ wieder aufnehmen.',
          );
          return;
        }
        if (schein.status !== 'Entwurf') {
          // Unterschrieben oder storniert: die Eingaben können nirgends mehr hin.
          if (user && begonnen) begonnenVergessen(user.companyId, user.uid, begonnen.id);
          setEntwurfFehler(
            `Dieser Schein ist ${schein.status.toLowerCase()} und lässt sich nicht mehr ändern.`,
          );
          return;
        }
        materialGehoertZu.current = `${schein.projectNumber}|${schein.datum}`;
        imEntwurfRef.current = { schluessel: materialGehoertZu.current, zeilen: schein.zeiten };
        entwurfZeiten.current = imEntwurfRef.current;
        entwurfAbgleich.current = {
          schluessel: `${schein.projectNumber}|${schein.datum}`,
          zeilen: schein.zeiten,
          // Wann der Entwurf zuletzt gespeichert wurde: gebuchte Zeilen von davor, die fehlen, sind bewusst weg (P5).
          stand: (schein as { updatedAt?: number }).updatedAt,
        };
        /*
          DARÜBER, WAS HIER ZULETZT EINGEGEBEN UND NICHT GESPEICHERT WURDE. Die
          gebuchten Zeiten kommen gleich frisch dazu; bis dahin (und falls das
          scheitert) stehen die abgelegten. Waren sie beim Ablegen noch gar
          nicht da, gilt der Abgleich mit dem gespeicherten Entwurf.
        */
        if (begonnen) {
          materialGehoertZu.current = `${begonnen.projectNumber}|${begonnen.datum}`;
          selbstErfasstRef.current = new Set(begonnen.selbst);
          weggenommenRef.current = begonnen.weg;
          vorherRef.current = begonnen.vorher ?? [];
          entwurfZeiten.current = {
            schluessel: materialGehoertZu.current,
            zeilen: begonnen.zeiten.filter((_, i) => !begonnen.selbst.includes(i)),
          };
          if (begonnen.abgeglichen) entwurfAbgleich.current = null;
          setNeuerGespeichert(((schein as { updatedAt?: number }).updatedAt ?? 0) > begonnen.zeit);
        }
        const inhalt = begonnen ?? schein;
        setProjectNumber(inhalt.projectNumber);
        setDatum(inhalt.datum);
        setZeiten(inhalt.zeiten);
        setMaterial(inhalt.material.map((m) => ({ ...m, id: neueKennung() })));
        setNotizen(inhalt.notizen ?? '');
        /*
          OHNE SERVER DIE BAUSTELLE AUS DEM ENTWURF (E49). Die Auswahl lädt
          die Baustellen vom Server; im Funkloch bleibt sie leer, und ohne
          Baustelle ließe sich nichts speichern. Der Entwurf trägt Kunde,
          Adresse und Abrechnung als Kopie — genau das, was das Speichern
          wieder schreibt. Kommt die echte Baustelle doch noch, ersetzt die
          Auswahl diesen Stand.
        */
        if (!vomServerSelbst && inhalt.projectNumber === schein.projectNumber) {
          setProjekt((bisher) =>
            bisher?.projectNumber === schein.projectNumber
              ? bisher
              : ({
                  id: '',
                  companyId: schein.companyId,
                  projectNumber: schein.projectNumber,
                  customerId: schein.customerId,
                  customerName: schein.customerName,
                  address: schein.address,
                  billingMode: schein.abrechnung,
                  status: 'Aktiv',
                } as WithId<Project>),
          );
        }
        /*
          DIE FOTOS KOMMEN MIT (Prüflauf 25.09.2026, P1-01). Vorher blieben
          sie im Entwurf liegen und nicht im Formular — und weil Speichern
          und Unterschreiben die Fotoliste aus dem Formular schicken, ging
          eine LEERE Liste hinaus, die die Datenbank als „alle weg" liest.
          Das nächste Foto überschrieb sie ebenso.

          Sie sind schon oben, also tragen sie `oben`; die Bytes gibt es hier
          nicht und braucht es nicht — nachgereicht wird nur, was noch nicht
          oben ist. Die Vorschau kommt als signierte Adresse nach; bis dahin
          (oder wenn sie ausbleibt) steht ein Platzhalter da.
        */
        /*
          Ein Bild, das noch im Gerät wartet, zeigt sich aus seinen Bytes —
          ohne Netz gibt es keine signierte Adresse.
        */
        const geladen: FotoEntwurf[] = (schein.fotos ?? []).map((f) => {
          const datei = wartend?.dateien[f.pfad];
          return {
            vorschau: datei ? URL.createObjectURL(datei) : '',
            daten: datei ?? new Blob(),
            geraetZeit: f.geraetZeit,
            oben: f,
          };
        });
        setFotos(geladen);
        setWartendeFotos(new Set(Object.keys(wartend?.dateien ?? {})));
        for (const eintrag of geladen) {
          if (eintrag.vorschau) continue;
          fotoAdresse(eintrag.oben!.pfad)
            .then((adresse) => {
              if (verworfen) return;
              setFotos(
                fotosRef.current.map((x) => (x === eintrag ? { ...x, vorschau: adresse } : x)),
              );
            })
            .catch(() => undefined);
        }
      })
      .catch(() => {
        if (!verworfen) setEntwurfFehler(NICHT_ZU_OEFFNEN);
      })
      .finally(() => {
        if (!verworfen) setEntwurfLaedt(false);
      });
    return () => {
      verworfen = true;
    };
    // `user` nur für die Sicherung dieses Kontos; er steht beim Öffnen schon fest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entwurfId]);

  useEffect(() => {
    if (!user) return;
    let verworfen = false;
    listMaterials(user.companyId)
      .then((m) => {
        if (!verworfen) setMaterials(m);
      })
      .catch(() => {
        // Ohne Katalog bleibt die freie Zeile. Der Schein hängt nicht daran.
        if (!verworfen) setMaterials([]);
      });
    return () => {
      verworfen = true;
    };
  }, [user]);

  useEffect(() => {
    if (!user || !projectNumber) {
      setZeiten([]);
      setNichtHier([]);
      setVorfuellFehler(null);
      return;
    }
    let verworfen = false;
    setLaden(true);
    setError(null);
    setVorfuellFehler(null);

    /**
     * Die Vorausfüllung bekommt eine FRIST.
     *
     * Sie läuft über die Datenbankfunktion `schein_vorbereiten`, und die liest
     * fremde Zeiteinträge — mehr Arbeit als eine Liste zu holen. Im Keller mit
     * einem Balken LTE kann das beliebig lange brauchen, und tat es vorher
     * hinter einem Kreisel ohne Ende und ohne Ausweg. Nach der Frist steht da,
     * was los ist, mit einem Knopf zum Erneut-Versuchen.
     */
    const mitFrist = <T,>(p: Promise<T>, ms = 12000) =>
      Promise.race([
        p,
        new Promise<never>((_, ab) => setTimeout(() => ab(new Error('Zeit abgelaufen')), ms)),
      ]);

    mitFrist(scheinVorbereiten(projectNumber, datum))
      .then((data) => {
        if (verworfen) return;
        /*
          Einmal abgeglichen ist abgeglichen: ein späterer Anlauf holte sonst
          Zeilen zurück, die der Monteur inzwischen weggenommen hat. Für eine
          andere Baustelle oder einen anderen Tag gilt der Entwurf nicht.
        */
        const abgleich = entwurfAbgleich.current;
        entwurfAbgleich.current = null;
        const passend = !!abgleich && abgleich.schluessel === `${projectNumber}|${datum}`;
        const ausEntwurf = passend
          ? abgleich!.zeilen.filter((z) => !data.zeiten.some((g) => gleicheZeile(g, z)))
          : [];
        /*
          WEGGENOMMEN BLEIBT WEGGENOMMEN (P5). Im Formular: was hier
          weggenommen wurde. Beim Wiederöffnen eines Entwurfs: eine gebuchte
          Zeile, die im Entwurf fehlt, obwohl sie schon vor seinem letzten
          Speichern gebucht war. Was danach gebucht wurde, kommt dazu — wie
          bisher (wer den Entwurf am Vormittag anlegt und erst danach bucht).
        */
        const ausDemEntwurfWeg = passend && abgleich!.stand
          ? data.zeiten.filter((g, i) =>
            (data.gebuchtAm?.[i] ?? Infinity) <= abgleich!.stand! && !abgleich!.zeilen.some((z) => gleicheZeile(g, z)))
          : [];
        weggenommenRef.current = [
          ...(passend ? [] : weggenommenRef.current.filter((w) => data.zeiten.some((g) => gleicheZeile(g, w)))),
          ...ausDemEntwurfWeg,
        ];
        // Zurück beim Entwurf stehen seine Zeilen wieder im Schein; was auch hier gebucht ist, braucht keinen Hinweis.
        vorherRef.current = passend ? [] : vorherRef.current.filter((v) => !data.zeiten.some((g) => gleicheZeile(g, v)));
        gebuchtRef.current = { schluessel: `${projectNumber}|${datum}`, zeilen: data.zeiten };
        const gebucht = data.zeiten.filter((g) => !weggenommenRef.current.some((w) => gleicheZeile(g, w)));
        setNichtHier([
          ...(data.aufSchein ?? []).map((zeile) => ({ zeile, grund: 'schon' as const })),
          ...weggenommenRef.current.map((zeile) => ({ zeile, grund: 'weg' as const })),
          ...vorherRef.current.map((zeile) => ({ zeile, grund: 'vorher' as const })),
        ]);
        /*
          DIE VOR ORT GETIPPTEN ZEILEN ÜBERLEBEN DIE VORAUSFÜLLUNG.

          Die Frist läuft zwölf Sekunden, und im Keller mit einem Balken LTE
          tippt der Monteur in dieser Zeit längst. Käme die Antwort danach und
          ersetzte die Liste, wäre seine Eingabe weg — kommentarlos, während
          der Kunde danebensteht. Dasselbe beim „Erneut versuchen": es soll
          die gebuchten Zeiten nachholen, nicht seine Arbeit löschen.

          Die gebuchten Zeilen kommen nach vorne, die eigenen dahinter; die
          Merkliste wird entsprechend verschoben.
        */
        setZeiten((bisher) => {
          const getippt = bisher.filter((_, i) => selbstErfasstRef.current.has(i));
          // Bewusst mitgenommen und hierher zurückgekehrt: dieselbe Zeile steht einmal da.
          const eigene = [...ausEntwurf.filter((z) => !getippt.some((g) => gleicheZeile(g, z))), ...getippt];
          selbstErfasstRef.current = new Set(
            eigene.map((_, i) => gebucht.length + i),
          );
          setSelbstErfasst(selbstErfasstRef.current);
          return [...gebucht, ...eigene];
        });
      })
      .catch(() => {
        if (verworfen) return;
        /*
          BEIM ENTWURF DIE GESPEICHERTEN ZEITEN STEHENLASSEN.

          Sie sind im Entwurf sauber abgelegt. Sie wegen einer
          fehlgeschlagenen AUFFRISCHUNG zu leeren hiesse, aus einem
          vollstaendigen Schein einen leeren zu machen — und zwar in dem
          Moment, in dem der Kunde danebensteht und unterschreiben will.
        */
        /*
          Auch hier bleiben die selbst getippten Zeilen stehen — aus demselben
          Grund wie oben, nur ist der Fall der wahrscheinlichere: die
          Vorausfüllung ist gescheitert, der Monteur hat in der Wartezeit
          eingetragen, und genau jetzt seine Eingabe zu verwerfen wäre die
          schlechteste aller Antworten.
        */
        const ausEntwurf = entwurfZeiten.current?.schluessel === `${projectNumber}|${datum}` ? entwurfZeiten.current.zeilen : null;
        const daneben = vorherRef.current.filter((v) => !ausEntwurf?.some((z) => gleicheZeile(z, v)));
        setNichtHier((n) => [...n.filter((x) => x.grund !== 'vorher'), ...daneben.map((zeile) => ({ zeile, grund: 'vorher' as const }))]);
        setZeiten((bisher) => {
          const eigene = bisher.filter((_, i) => selbstErfasstRef.current.has(i));
          const gebucht = (ausEntwurf ?? []).filter((z) => !eigene.some((e) => gleicheZeile(e, z)));
          selbstErfasstRef.current = new Set(eigene.map((_, i) => gebucht.length + i));
          setSelbstErfasst(selbstErfasstRef.current);
          return [...gebucht, ...eigene];
        });
        /*
          DAS EINGETRAGENE MATERIAL BLEIBT STEHEN.

          Die Frist läuft zwölf Sekunden; im Keller mit einem Balken LTE
          tippt der Monteur in dieser Zeit längst seine Zeilen. Sie hier
          mitzuräumen hiesse, ihm seine Eingabe wegen einer FREMDEN
          fehlgeschlagenen Abfrage zu löschen.
        */
        setVorfuellFehler(
          ausEntwurf
            ? 'Die Zeiten konnten nicht aufgefrischt werden. Es stehen die Zeiten aus dem Entwurf.'
            : 'Die Zeiten konnten nicht geladen werden. Der Schein lässt sich trotzdem schreiben und unterschreiben.',
        );
      })
      .finally(() => {
        if (!verworfen) setLaden(false);
      });

    /**
     * Die bestehenden Scheine laufen NEBENHER, nicht im selben `Promise.all`.
     *
     * Vorher hing das ganze Formular an beiden Abfragen: blieb eine hängen,
     * blieb alles hängen. Diese hier ist nur ein Hinweis darauf, dass für
     * denselben Tag schon ein Schein existiert — kein Grund, das Unterschreiben
     * aufzuhalten.
     */
    listWorkSheetsForProject(user.companyId, projectNumber)
      .then((scheine) => {
        // Ein aufgegebener Entwurf ist kein „es gibt hier schon einen
        // Schein". Er zaehlte sonst als Warnung gegen genau den Schein, den
        // er ersetzen sollte.
        if (!verworfen) {
          setBestehende(
            scheine.filter((s) => s.datum === datum && s.status !== 'Verworfen'),
          );
        }
      })
      .catch(() => {
        if (!verworfen) setBestehende([]);
      });

    return () => {
      verworfen = true;
    };
  }, [user, projectNumber, datum, versuch]);

  /*
    JEDE EINGABE GLEICH AUFS GERÄT (Durchsicht Dezember 2026): beim Verwerfen
    der App im Hintergrund kommt keine Gelegenheit mehr dazu. Erst ab der
    ersten eigenen Eingabe, und nie, während der Entwurf noch lädt — sonst
    läge ein halb geladener Stand über dem vollständigen.
  */
  const [ablageId] = useState(() => begonnen?.id ?? crypto.randomUUID());
  const erledigtRef = useRef(false);
  const [nichtAblegbar, setNichtAblegbar] = useState(false);
  const [neuerGespeichert, setNeuerGespeichert] = useState(false);
  useEffect(() => {
    if (!user || !geaendert || entwurfLaedt || entwurfFehler || erledigtRef.current) return;
    const gebucht = gebuchtRef.current?.schluessel === `${projectNumber}|${datum}` ? gebuchtRef.current.zeilen : null;
    // Selbst erfasst ist auch, was bewusst von einem anderen Schein übernommen wurde: gebucht vorgeschlagen kommt es nicht wieder.
    const selbst = zeiten.flatMap((z, i) =>
      selbstErfasstRef.current.has(i) || (gebucht && !gebucht.some((g) => gleicheZeile(g, z))) ? [i] : []);
    const weg = weggenommenRef.current;
    const vorher = vorherRef.current;
    if (!scheinId && !notizen.trim() && material.length === 0 && selbst.length === 0 && weg.length === 0) {
      begonnenVergessen(user.companyId, user.uid, ablageId);
      setNichtAblegbar(false);
      return;
    }
    setNichtAblegbar(!begonnenMerken(user.companyId, user.uid, {
      id: ablageId, zeit: Date.now(), scheinId, fall: fallId, ersetzt: ersetztId,
      projectNumber, datum, notizen, material: ohneKennung(material), zeiten, selbst, weg, vorher,
      abgeglichen: entwurfAbgleich.current === null,
    }));
  }, [user, geaendert, entwurfLaedt, entwurfFehler, scheinId, projectNumber, datum, notizen, material, zeiten, nichtHier,
    ablageId, fallId, ersetztId]);
  /** Gespeichert oder unterschrieben — ab jetzt gilt der Schein, nicht die Ablage. */
  function ablageRaeumen() {
    erledigtRef.current = true;
    if (user) begonnenVergessen(user.companyId, user.uid, ablageId);
  }
  const [verwerfenFrage, setVerwerfenFrage] = useState(false);

  const gesamtMinuten = zeiten.reduce((s, z) => s + z.minuten, 0);

  /**
   * Keine weitere Aufnahme: es läuft gerade eine, oder das Fach ist voll.
   *
   * Steht hier und nicht in der Ansicht, weil sowohl das versteckte Feld
   * (das die Sperre wirklich trägt) als auch das Label (das sie zeigt) den
   * Wert brauchen — und zwei getrennte Ausdrücke irgendwann auseinanderlaufen.
   */
  const fotoKnopfAus = fotoLaeuft || fotos.length >= MAX_FOTOS;
  /**
   * Der Datensatz gehört in die Bedingung, nicht nur die Nummer.
   *
   * Vorher prüfte der Knopf auf die Nummer, das Speichern aber auf den
   * Datensatz und brach ohne Meldung ab, wenn er fehlte. Ein Knopf, der
   * anklickbar aussieht und nichts tut, ist schlimmer als ein gesperrter.
   */
  /*
    MATERIAL OHNE MENGE wird nicht unterschrieben (Prüflauf 25.09.2026,
    P1-21). Null oder weniger Stück auf einem Beleg, den der Kunde
    unterschreibt, ist ein Vertipper — oder ein leer gelassenes Feld —, kein
    Inhalt. Als Entwurf speichern geht weiter: dort wird noch getippt.
  */
  const ohneMenge = material.filter((m) => !(m.menge > 0));
  /*
    EINGETIPPT, ABER NICHT ÜBERNOMMEN. Leistungszeit und freie Materialzeile
    kommen erst mit „Zeile hinzufügen" bzw. „Hinzufügen" auf den Schein. Wer
    Von und Bis eintippt und dann nach unten zum Unterschreiben geht — die
    naheliegende Reihenfolge —, bekam einen Schein OHNE Leistungszeit, und
    der Kunde unterschrieb einen Beleg, auf dem nur das Material stand.
    Gefunden beim Probelauf; nichts hatte davor gewarnt.

    NICHT STILL ÜBERNOMMEN, sondern angehalten: ein halb getippter Wert soll
    nicht ungefragt auf einem Beleg landen, der gleich eingefroren wird.
  */
  const [offeneZeit, setOffeneZeit] = useState<string | null>(null);
  const [offenesMaterial, setOffenesMaterial] = useState<string | null>(null);
  const nichtUebernommen = [
    offeneZeit && `die Zeit ${offeneZeit} („Zeile hinzufügen“)`,
    offenesMaterial && `das Material ${offenesMaterial} („Hinzufügen“)`,
  ].filter(Boolean);
  /** Was die Ablage nicht trägt — Unterschriften, nicht hochgeladene Fotos, halb Getipptes —, geht nicht ohne Rückfrage. */
  const verlassenFrage = useUngespeichertWarnung(
    !speichert && (monteurGesetzt || kundeGesetzt || nichtUebernommen.length > 0 || nochNichtOben(fotos).length > 0
      || (geaendert && nichtAblegbar)),
  );

  /** Was den Abschluss sperrt, mit Grund — die eine Stelle dafür (`abschlussSperre.ts`, D1-C4). */
  const { wartet: wartetAuf, fehlt } = abschlussSperre({
    baustelleDa: !!projekt, entwurfLaedt, fotoLaeuft, offeneZeit, offenesMaterial, ohneMenge, monteurGesetzt, kundeGesetzt, kundeName,
  });

  /**
   * Ein Foto aufnehmen: verkleinern, hochladen, ans Formular hängen.
   *
   * DER ENTWURF ENTSTEHT HIER, falls es noch keinen gibt. Fotos brauchen
   * einen Ort im Storage, und der hängt an der Kennung des Scheins; ohne sie
   * landeten sie in einem Ordner, den später nichts mehr zuordnet. Der
   * Moment passt auch inhaltlich: wer fotografiert, hat etwas, das er behalten
   * will.
   *
   * SCHEITERT DER UPLOAD, BLEIBT DAS BILD LIEGEN — im Formular, mit einer
   * Meldung daran. Genau dafür ist `FotoEntwurf.daten` da. Im Keller ohne
   * Netz ist ein fehlgeschlagener Upload der Normalfall, und ein Bild, das
   * dabei still verschwindet, wäre die schlechteste aller Antworten.
   */
  async function fotoAufnehmen(dateien: FileList | null) {
    if (!dateien?.length || !user || !projekt) return;
    const pruefung = darfFotografieren('Entwurf', fotos.length);
    if (!pruefung.moeglich) {
      toast.error(pruefung.grund ?? 'Es geht kein weiteres Foto.');
      return;
    }
    setFotoLaeuft(true);
    try {
      for (const datei of Array.from(dateien).slice(0, MAX_FOTOS - fotos.length)) {
        const klein = await komprimiere(datei);
        const eintrag: FotoEntwurf = {
          vorschau: URL.createObjectURL(klein),
          daten: klein,
          geraetZeit: Date.now(),
        };
        setFotos([...fotosRef.current, eintrag]);
        try {
          const id = await kennungHolen();
          const oben = await fotoHochladen(user.companyId, id, klein, eintrag.geraetZeit);
          setFotos(
            fotosRef.current.map((x) => (x === eintrag ? { ...x, oben, fehler: undefined } : x)),
          );
          await festschreiben(id);
          await wartendesNachsehen(id);
        } catch {
          setFotos(
            fotosRef.current.map((x) =>
              x === eintrag ? { ...x, fehler: 'Nicht hochgeladen — kein Netz?' } : x,
            ),
          );
        }
      }
    } catch {
      toast.error('Das Bild ließ sich auf diesem Gerät nicht verarbeiten.');
    } finally {
      setFotoLaeuft(false);
    }
  }

  /** Einen einzelnen Upload nachholen — der Knopf am fehlgeschlagenen Bild. */
  async function fotoNachreichen(eintrag: FotoEntwurf) {
    if (!user || !projekt) return;
    setFotoLaeuft(true);
    try {
      const id = await kennungHolen();
      const oben = await fotoHochladen(user.companyId, id, eintrag.daten, eintrag.geraetZeit);
      setFotos(
        fotosRef.current.map((x) => (x === eintrag ? { ...x, oben, fehler: undefined } : x)),
      );
      await festschreiben(id);
      await wartendesNachsehen(id);
    } catch {
      setFotos(
        fotosRef.current.map((x) =>
          x === eintrag ? { ...x, fehler: 'Immer noch kein Netz.' } : x,
        ),
      );
    } finally {
      setFotoLaeuft(false);
    }
  }

  /**
   * Ein Foto wieder wegnehmen.
   *
   * Aus dem Storage wird es MITGELÖSCHT, wenn es schon oben ist — sonst
   * sammelte der Bucket über die Jahre die Bilder, die jemand versehentlich
   * aufgenommen und gleich wieder verworfen hat. Scheitert das Löschen,
   * verschwindet es trotzdem aus dem Formular: der Monteur wollte es weg
   * haben, und eine verwaiste Datei im Storage ist sein kleinstes Problem.
   */
  async function fotoWegnehmen(eintrag: FotoEntwurf) {
    setFotos(fotosRef.current.filter((x) => x !== eintrag));
    URL.revokeObjectURL(eintrag.vorschau);
    /*
      ERST AUS DEM DOKUMENT, DANN AUS DEM STORAGE. Andersherum entstünde
      zwischendurch ein Eintrag, der auf eine gelöschte Datei zeigt — und
      genau der ginge beim Unterschreiben in die Prüfsumme ein.
    */
    if (scheinIdRef.current) await festschreiben(scheinIdRef.current);
    if (eintrag.oben) await fotoEntfernen(eintrag.oben.pfad).catch(() => undefined);
    await wartendesNachsehen(scheinIdRef.current);
  }

  /**
   * Die Fotoliste sofort ans Dokument schreiben.
   *
   * OHNE DAS ENTSTEHEN WAISEN. Das Bild liegt nach dem Upload im Storage; der
   * Verweis darauf entstand bisher erst, wenn der Monteur den Entwurf
   * speicherte. Wer fotografierte und dann das Fenster schloss, hinterliess
   * eine Datei, auf die kein Dokument zeigt — sie kostet dauerhaft, und es
   * ist ein Bild aus einer fremden Wohnung ohne Beleg, der seine Aufbewahrung
   * rechtfertigt.
   *
   * STILL, UND DAS IST ABSICHT. Der Monteur hat sein Bild im Formular und
   * kann weiterarbeiten; ein Fehlerbalken für einen Schreibvorgang, den er
   * nicht ausgelöst hat, hülfe ihm nicht. Beim Speichern oder Unterschreiben
   * geht die Liste ohnehin vollständig mit — misslingt es hier, ist es
   * spätestens dann geheilt.
   */
  async function festschreiben(id: string) {
    // try/catch, nicht `.catch()`: der Aufruf darf auch dann nicht
    // durchschlagen, wenn er gar nicht erst zu einem Versprechen kommt.
    try {
      await fotosAmEntwurf(id, fuerDenSchein(fotosRef.current));
    } catch {
      /* still — siehe oben */
    }
  }

  /** Eine vor Ort erfasste Zeile wieder wegnehmen. */
  function zeileWegnehmen(index: number) {
    setGeaendert(true);
    // Eine gebuchte Zeile bleibt sichtbar unter „Nicht auf diesem Schein“ (P5) — eine selbst getippte ist einfach weg.
    if (!selbstErfasstRef.current.has(index) && zeiten[index]) {
      const weg = zeiten[index];
      weggenommenRef.current = [...weggenommenRef.current, weg];
      setNichtHier((n) => [...n, { zeile: weg, grund: 'weg' }]);
    }
    setZeiten((z) => z.filter((_, i) => i !== index));
    /*
      Die Merkliste rutscht mit: alles hinter der entfernten Zeile verschiebt
      sich um eins nach vorne. Ohne dieses Nachziehen zeigte das Kreuz nach
      dem ersten Löschen auf die falsche Zeile — und der Monteur nähme eine
      gebuchte Zeit vom Beleg statt seiner eigenen.
    */
    const nachgezogen = new Set<number>();
    for (const i of selbstErfasstRef.current) {
      if (i < index) nachgezogen.add(i);
      else if (i > index) nachgezogen.add(i - 1);
    }
    selbstErfasstRef.current = nachgezogen;
    setSelbstErfasst(nachgezogen);
  }

  /** Eine selbst erfasste Zeile ans Ende — sie trägt den Tag dieses Scheins. */
  function zeileAnfuegen(zeile: WorkSheetZeit) {
    setGeaendert(true);
    setZeiten((z) => {
      selbstErfasstRef.current = new Set(selbstErfasstRef.current).add(z.length);
      setSelbstErfasst(selbstErfasstRef.current);
      return [...z, { ...zeile, datum }];
    });
  }

  /** Eine Zeile aus „Nicht auf diesem Schein“ doch übernehmen — sie steht dann wie gebucht vorne. */
  function dochUebernehmen(eintrag: { zeile: WorkSheetZeit; grund: 'schon' | 'weg' | 'vorher' }) {
    setGeaendert(true);
    if (eintrag.grund === 'vorher') {
      // Keine Buchung dieses Tages: sie zählt wie selbst getippt, sonst nähme die Vorausfüllung sie wieder weg.
      vorherRef.current = vorherRef.current.filter((v) => v !== eintrag.zeile);
      setNichtHier((n) => n.filter((x) => x !== eintrag));
      zeileAnfuegen(eintrag.zeile);
      return;
    }
    weggenommenRef.current = weggenommenRef.current.filter((w) => w !== eintrag.zeile);
    setNichtHier((n) => n.filter((x) => x !== eintrag));
    setZeiten((z) => {
      const gebuchtAnzahl = z.length - selbstErfasstRef.current.size;
      selbstErfasstRef.current = new Set([...selbstErfasstRef.current].map((i) => i + 1));
      setSelbstErfasst(selbstErfasstRef.current);
      return [...z.slice(0, gebuchtAnzahl), eintrag.zeile, ...z.slice(gebuchtAnzahl)];
    });
  }

  async function unterschreibenUndEinfrieren() {
    if (!user || !projekt) return;
    // Die Bilder erst JETZT aus den Feldern holen — und beide, bevor
    // irgendetwas geschrieben wird. Fehlt eines, wird gar nichts angelegt:
    // ein Schein mit nur einer Unterschrift waere ein halber Beleg.
    const monteurBild = monteurFeld.current?.bildLesen() ?? null;
    const kundeBild = kundeFeld.current?.bildLesen() ?? null;
    if (!monteurBild || !kundeBild) {
      setError('Die Unterschriften konnten nicht gelesen werden. Bitte noch einmal zeichnen.');
      return;
    }
    /*
      FOTOS, DIE NOCH NICHT OBEN SIND, WERDEN NICHT STILL FALLEN GELASSEN.

      Sie kommen nicht mit in den Schein — ein Verweis auf eine Datei, die es
      nicht gibt, wäre schlimmer als kein Verweis. Aber der Monteur erfährt es
      VORHER und entscheidet: nochmal versuchen, oder ohne. Im Keller ohne
      Netz ist genau das der Alltag, und ein Bild, das beim Unterschreiben
      lautlos verschwindet, wäre die schlechteste aller Antworten.
    */
    const offen = nochNichtOben(fotos);
    if (offen.length > 0 && !ohneFotosBestaetigt) {
      setOhneFotosBestaetigt(true);
      setError(
        `${offen.length} ${offen.length === 1 ? 'Foto ist' : 'Fotos sind'} noch nicht ` +
          'hochgeladen und würden fehlen. Nochmal auf „Nochmal versuchen“ tippen — oder ' +
          'gleich noch einmal unterschreiben, dann geht der Schein ohne sie hinaus.',
      );
      return;
    }
    setSpeichert(true);
    setError(null);
    try {
      const id = await inhaltSchreiben();

      // Gerätezeit: sie ist der Moment der Unterschrift vor dem Kunden. Die
      // Serverzeit hält `unterschriebenAm` getrennt fest.
      const jetzt = Date.now();
      const monteurU = { name: monteurName.trim() || user.name, bild: monteurBild, geraetZeit: jetzt };
      const kundeU = { name: kundeName.trim(), bild: kundeBild, geraetZeit: jetzt };
      /*
        K-7: die Prüfsumme über genau diesen Inhalt samt beiden Unterschriften —
        damit ein nicht angekommener Schein später unverändert erneut gesendet
        werden kann (die Datenbank rechnet nach).
      */
      const geschrieben = zuletztGeschrieben.current;
      const pruefsumme = geschrieben
        ? await geraetePruefsumme({ ...geschrieben, unterschriften: { monteur: monteurU, kunde: kundeU } })
        : undefined;
      await signWorkSheet(id, monteurU, kundeU, pruefsumme);
      ablageRaeumen();

      /*
        OHNE NETZ VORGEMERKT (E49): unterschrieben ist er vor Ort, angekommen
        noch nicht. Die Liste zeigt ihn unter „Noch nicht gesendet“; eine
        Markierung gäbe es dort erst, wenn er angekommen ist.
      */
      if (await scheinWartet(id).catch(() => undefined)) {
        zuletztMerken(user.companyId, user.uid, projectNumber);
        toast.info(vorgemerktMeldung('Handwerksschein unterschrieben'));
        navigate('/worksheets');
        return;
      }
      zuletztMerken(user.companyId, user.uid, projectNumber);
      toast.success('Handwerksschein unterschrieben und eingefroren');
      navigate(`/worksheets?markiert=${id}`);
    } catch (err) {
      setError(grundAus(err, 'Der Schein konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  /**
   * Den Inhalt schreiben — anlegen oder den geöffneten Entwurf ändern — und
   * die Kennung des Scheins zurückgeben.
   *
   * EINE STELLE FÜR BEIDE KNÖPFE. „Als Entwurf speichern" und
   * „Unterschreiben und abschließen" schreiben denselben Inhalt; stünde er
   * zweimal da, liefen die beiden Fassungen früher oder später auseinander —
   * und zwar unbemerkt, weil beide für sich richtig aussehen.
   *
   * Der Inhalt wird KOPIERT, nicht referenziert: korrigiert die Buchhaltung
   * morgen einen Zeiteintrag, ändert sich nicht rückwirkend, was der Kunde
   * unterschrieben hat.
   *
   * BEIM ÄNDERN BLEIBT DER URHEBER STEHEN. Wer den Entwurf angelegt hat, hat
   * ihn angelegt — auch wenn ihn ein Kollege zu Ende bringt. Ihn zu
   * überschreiben verfälschte den einzigen Hinweis darauf, wer den Beleg
   * aufgesetzt hat.
   */
  async function inhaltSchreiben(): Promise<string> {
    if (!user || !projekt) throw new Error('Ohne Anmeldung und Baustelle geht nichts.');
    /*
      Der Typ haelt die Regel fest, nicht nur der Kommentar: „wer angelegt
      hat" ist KEIN Inhalt und darf beim Aendern gar nicht erst mitgeschickt
      werden koennen.
    */
    const inhalt: Omit<NewWorkSheet, 'erstelltVonUid' | 'erstelltVonName'> = {
      projectNumber,
      customerId: projekt.customerId,
      customerName: projekt.customerName,
      address: projekt.address,
      datum,
      status: 'Entwurf' as const,
      abrechnung: projekt.billingMode ?? 'Regie',
      zeiten,
      material: ohneKennung(material),
      /*
        Nur die hochgeladenen. Ein Eintrag für ein Bild, das nicht im Storage
        liegt, wäre ein Verweis ins Leere — und er ginge in die Prüfsumme ein,
        die damit einen Beleg zusicherte, den niemand ansehen kann.
      */
      fotos: fuerDenSchein(fotos),
      notizen,
      // Nur beim Anlegen wirksam; danach steht der Verweis fest (P4).
      ...(ersatzFuer ? { ersetzt: ersatzFuer.id } : {}),
    };
    /*
      Läuft die Anlage gerade, wird auf sie gewartet und danach geändert —
      nicht ein zweites Mal angelegt. Scheitert sie, darf dieser Aufruf es
      selbst versuchen.
    */
    zuletztGeschrieben.current = inhalt;
    const bestehend =
      scheinIdRef.current ?? (anlageRef.current ? await anlageRef.current.catch(() => null) : null);
    if (bestehend) {
      await updateWorkSheetDraft(bestehend, inhalt);
      /*
        WIEDER IM FACH ODER AUF DEM SERVER — erst jetzt geht die Sicherung
        vom Gerät (P-1). Scheitert das Speichern, bleibt sie, wie sie war.
      */
      if (gesichert && gesichert.kennung === bestehend) {
        // Ein Fall im Klärfach wird abgelegt, nicht gelöscht (K-6).
        if (gesichert.klaerfallId) await klaerfallErledigen(gesichert.klaerfallId, 'wieder_aufgenommen').catch(() => undefined);
        else {
          await gesichertEntfernen(gesichert).catch(() => undefined);
          /*
            Der Hintergrundlauf kann genau diese Kopie inzwischen ins Klärfach
            gelegt haben — dann bliebe dort ein Fall offen, dessen Schein da
            ist. Abgelegt wird nur, wovon die geöffnete Kopie alles trug.
            Im Hintergrund: das Speichern wartet darauf nicht.
          */
          void klaerfachRuht()
            .then(() => eigenerKlaerfall(user.uid, bestehend, (f) => enthaeltAlles(gesichert, f)))
            .then((f) => (f?.klaerfallId ? klaerfallErledigen(f.klaerfallId, 'wieder_aufgenommen') : undefined))
            .catch(() => undefined);
        }
        setGesichert(null);
      }
      return bestehend;
    }
    const anlage = createWorkSheet(user.companyId, {
      ...inhalt,
      erstelltVonUid: user.uid,
      erstelltVonName: user.name,
    }).then((neueId) => {
      scheinIdRef.current = neueId;
      setScheinId(neueId);
      // Der abgelegte Stand gehört ab jetzt zu diesem Schein — sonst legte ihn das nächste Öffnen ein zweites Mal an.
      if (begonnen) setGeaendert(true);
      return neueId;
    });
    anlageRef.current = anlage;
    try {
      return await anlage;
    } finally {
      if (anlageRef.current === anlage) anlageRef.current = null;
    }
  }

  /**
   * Die Kennung des Scheins für ein Foto — die bestehende, die gerade
   * entstehende, oder eine neue Anlage. Nur die Anlage schreibt den Inhalt;
   * steht der Schein schon, geht es allein um den Ort im Speicher.
   */
  async function kennungHolen(): Promise<string> {
    if (scheinIdRef.current) return scheinIdRef.current;
    if (anlageRef.current) {
      const id = await anlageRef.current.catch(() => null);
      if (id) return id;
    }
    return inhaltSchreiben();
  }

  async function alsEntwurfSichern() {
    if (!user || !projekt) return;
    setSpeichert(true);
    setError(null);
    // Vor dem Schreiben gelesen: danach gibt es die Kennung in jedem Fall.
    const warSchonDa = !!(scheinIdRef.current ?? anlageRef.current);
    try {
      const id = await inhaltSchreiben();
      ablageRaeumen();
      zuletztMerken(user.companyId, user.uid, projectNumber);
      if (await scheinWartet(id).catch(() => undefined)) {
        toast.info(vorgemerktMeldung(warSchonDa ? 'Entwurf aktualisiert' : 'Als Entwurf gespeichert'));
        navigate('/worksheets');
        return;
      }
      /*
        Nach `scheinId`, nicht nach der Adresse: seit ein Foto den Entwurf
        anlegen kann, gibt es ihn womöglich schon, obwohl man ohne
        `?entwurf=` hereingekommen ist. „Als Entwurf gespeichert" wäre dann
        die falsche Auskunft.
      */
      toast.success(warSchonDa ? 'Entwurf aktualisiert' : 'Als Entwurf gespeichert');
      navigate('/worksheets');
    } catch (err) {
      setError(grundAus(err, 'Der Entwurf konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  /*
    DIE SCHRITTFOLGE: am Telefon und Tablet Zeiten, Material, Fotos,
    Unterschrift nacheinander, am Schreibtisch die eine Seite wie bisher
    (`Schrittfolge.tsx`).

    Sie ist REINE ANORDNUNG. Kein Teil wird je ausgehängt — ein Schritt blendet
    die übrigen nur aus —, und nichts hier greift in Speichern, Prüfen oder
    Unterschreiben ein. Die Sperren des Abschlussknopfs
    (`abschlussSperre`) sind dieselben wie vorher; sie gelten,
    egal in welchem Schritt das Feld steht, aus dem sie kommen.

    „WEITER" SPERRT NIE. Keiner der Schritte hat eine Pflichtangabe, die die
    bestehende Logik als Fehler meldet: ein Schein ohne Stunden, ohne Material
    oder ohne Fotos ist gültig. Geprüft wird, wie bisher, beim Unterschreiben.

    EIN WIEDER GEÖFFNETER ENTWURF BEGINNT BEI SCHRITT 1. Seine Zeiten werden
    beim Öffnen frisch geholt und können sich seit dem Speichern geändert
    haben — das soll als Erstes zu sehen sein, nicht hinter einer
    Zusammenfassung. Wer gleich unterschreiben lassen will, ist mit einem
    Tipp auf „4 Unterschrift" dort.
  */
  const eineSeite = useEineSeite();
  /*
    DIE BAUSTELLE STEHT AM HANDY EINMAL (D8, E90). Vorher stand sie in
    Schritt 1 dreimal: als Einsatz-Knopf, als Auswahl und als Text darunter.
    Steht sie schon fest (vorbelegt, vom Einsatz, aus dem Entwurf), zeigt der
    Schein sie einmal mit Name, Nummer, Abrechnung und Adresse; erst
    „ändern“ öffnet Einsätze und Auswahl. Ist nichts vorbelegt, steht die
    Auswahl gleich da. Ab dem Tablet bleibt es, wie es war.
  */
  const amHandy = useAmHandy();
  const [baustelleAendern, setBaustelleAendern] = useState(false);
  const baustelleKompakt = amHandy && !!projekt && !!projectNumber && !baustelleAendern;
  const [schritt, setSchritt] = useState<Schritt>(1);
  /** Zählt jeden Sprung, damit auch ein Tipp auf den aktuellen Schritt hinrollt. */
  const [sprung, setSprung] = useState(0);
  const abschnitte = useRef<Partial<Record<Schritt, HTMLDivElement | null>>>({});
  const leisteRef = useRef<HTMLDivElement>(null);

  /** Das Feld, zu dem der Sprung führt — ohne Angabe der Anfang des Schritts. */
  const sprungZiel = useRef<string | null>(null);

  function springe(nr: Schritt, ziel: string | null = null) {
    sprungZiel.current = ziel;
    setSchritt(nr);
    setSprung((n) => n + 1);
  }

  /*
    NACH EINEM SPRUNG STEHT MAN AM ANFANG DES SCHRITTS. „Weiter" sitzt unten;
    ohne das stünde man nach dem Tippen mitten im nächsten Schritt, und dessen
    Anfang läge über dem Bildschirmrand. Der Fokus wandert mit, damit Tastatur
    und Vorlesehilfe dort weitermachen, wo das Auge ist.
  */
  useEffect(() => {
    if (sprung === 0) return;
    const ziel = sprungZiel.current ? document.getElementById(sprungZiel.current) : null;
    if (ziel) {
      ziel.scrollIntoView?.({ block: 'center' });
      // Bei der Unterschrift das Feld selbst: dort geht es mit Finger und Tastatur weiter.
      (ziel.querySelector('canvas') ?? ziel).focus({ preventScroll: true });
      return;
    }
    leisteRef.current?.scrollIntoView?.({ block: 'start' });
    abschnitte.current[schritt]?.focus({ preventScroll: true });
    // Nur beim Sprung — nicht, wenn sich die Breite ändert.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sprung]);

  if (!user) return null;

  /*
    DER ENTWURF LIESS SICH NICHT ÖFFNEN — dann steht hier auch kein Formular.

    Ein leeres Formular unter der Überschrift „Entwurf" sähe aus wie ein
    verlorener Schein: der Nächste tippte alles neu und legte damit einen
    ZWEITEN Beleg über dieselbe Arbeit an. Lieber eine Meldung und der Weg
    zurück in die Liste, wo der Entwurf ja steht.
  */
  if (entwurfFehler) {
    return (
      <div className="space-y-6">
        <PageHeader ort="Handwerksscheine" title="Handwerksschein — Entwurf" auskunft="Konnte nicht geöffnet werden" />
        <Card>
          <ErrorState message={entwurfFehler} />
          <div className="mt-3">
            <Button variant="secondary" onClick={() => navigate('/worksheets')}>
              Zur Liste der Scheine
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  /** Ist der Schritt gerade zu sehen? Ohne Baustelle gibt es nur den ersten. */
  const sichtbar = (nr: Schritt) => eineSeite || (projectNumber ? schritt === nr : nr === 1);
  /** Nur in der Schrittfolge: Name und Rolle, damit der Fokus beim Sprung etwas ansagt. */
  const alsSchritt = (nr: Schritt) =>
    eineSeite
      ? {}
      : { role: 'group', 'aria-label': `Schritt ${nr} von ${SCHRITTE.length}: ${SCHRITTE[nr - 1].name}` };
  const naechster = SCHRITTE.find((s) => s.nr === schritt + 1);
  const personen = new Set(zeiten.map((z) => (z.mitarbeiter ?? '').trim().toLowerCase()).filter(Boolean)).size;
  const fotosOffen = nochNichtOben(fotos).length;

  /*
    Zwei Knöpfe, zwei mögliche Plätze — gerendert wird jeder immer nur an
    einem: am Schreibtisch in der Karte der Unterschriften wie bisher, in der
    Schrittfolge unten neben „Zurück" und „Weiter".
  */
  const unterschreibenKnopf = (className: string) => (
    /*
      WÄHREND DER ENTWURF LÄDT WIRD NICHT GESCHRIEBEN. Sonst
      schriebe ein schneller Finger den halb geladenen Zustand über
      den vollständigen — und der Monteur verlöre genau das, was er
      sich vorhin aufgehoben hat.

      WÄHREND EIN FOTO HOCHGEHT EBENSO NICHT (Prüflauf 25.09.2026, P1-04):
      das Foto legt womöglich gerade den Entwurf an, und ein zweiter
      Schreibvorgang daneben verlöre das Bild oder legte einen zweiten an.
    */
    <Button
      onClick={unterschreibenUndEinfrieren}
      loading={speichert}
      disabled={!!wartetAuf || fehlt.length > 0}
      aria-describedby={wartetAuf || fehlt.length > 0 ? 'schein-fehlt' : undefined}
      className={className}
    >
      Unterschreiben und abschließen
    </Button>
  );
  const fehltZeile = wartetAuf ? (
    <p id="schein-fehlt" className="schein-fehlt">{wartetAuf}</p>
  ) : fehlt.length > 0 ? (
    <button id="schein-fehlt" type="button" className="schein-fehlt schein-fehlt-weg" onClick={() => springe(fehlt[0].schritt, fehlt[0].ziel)}>
      Es fehlt: {fehlt.map((f) => f.was).join(', ')}
    </button>
  ) : null;
  const entwurfKnopf = (className: string) => (
    <Button
      variant="secondary"
      onClick={alsEntwurfSichern}
      loading={speichert}
      disabled={!projekt || entwurfLaedt || fotoLaeuft}
      className={className}
    >
      {scheinId ? 'Entwurf aktualisieren' : 'Als Entwurf speichern'}
    </Button>
  );

  return (
    <div className="space-y-6">
      {/*
        KEINE HAUPTAKTION IM KOPF. Am Handy stünde sie im Daumenbereich — dort
        steht in der Schrittfolge schon die Aktionsleiste mit Zurück, Weiter
        und dem Abschluss. Zwei Leisten übereinander verdeckten das Formular.
      */}
      <PageHeader
        ort="Handwerksscheine"
        title={entwurfId ? 'Handwerksschein — Entwurf' : 'Handwerksschein'}
        subtitle={
          entwurfId
            // Kurz genug für eine Zeile am Handy (E72, D8); das Weitere sagt die Hilfe.
            ? 'Ergänzen und unterschreiben lassen'
            : 'Zeiten, Material und Unterschrift vor Ort'
        }
        hilfe={
          <>
            Der Schein bestätigt die Leistung beim Kunden: Zeiten, verbautes Material, Fotos und
            beide Unterschriften. Am Telefon und Tablet geht es Schritt für Schritt, am
            Schreibtisch steht alles auf einer Seite. „Weiter“ sperrt nie — geprüft wird beim
            Unterschreiben. Danach ist der Schein eingefroren; korrigiert wird über Storno und
            einen neuen Schein.
          </>
        }
      />

      {/*
        DAS FORMULAR IN EINER SPALTE, höchstens 560 px (Linie „Lot“, Regel 9).
        Am Schreibtisch lief jedes Feld bis dahin über die ganze Breite — ein
        Datumsfeld von 800 px, und die Unterschriftsfelder so breit, dass der
        Kunde am Bürobildschirm quer über den Tisch zeichnete.
      */}
      <div className="formular schein-formular space-y-6">
        {/*
          Die Leiste erst mit einer Baustelle: ohne sie gibt es die übrigen
          Schritte nicht, und eine Leiste mit drei toten Zielen wäre schlimmer
          als keine.
        */}
        {gesichert && (
          <Hinweiszeile stufe="warn" einzelheiten={<p>
            Der Server hatte diesen Stand nicht angenommen ({gesichert.grund}). Die Unterschriften galten dem
            Inhalt von damals; sie gehen nicht mit. Nach dem Speichern verschwindet der Schein aus
            „Nicht angekommen“.
          </p>}>
            <p><strong>Aus „Nicht angekommen“ wieder aufgenommen — bitte neu unterschreiben lassen.</strong></p>
          </Hinweiszeile>
        )}
        {begonnen && !entwurfLaedt && (
          <Hinweiszeile einzelheiten={<p>
            {neuerGespeichert && 'Neu gespeichert hat ihn ein Foto oder jemand anderer; beim Speichern gilt, was hier steht. '}
            Sie liegen nur auf diesem Gerät, bis der Schein gespeichert oder unterschrieben ist. Unterschriften
            sind nicht dabei.
          </p>}>
            <p>
              <strong>Nicht gespeicherte Eingaben vom {wannBegonnen(begonnen)} sind wieder da.</strong>{' '}
              {neuerGespeichert && 'Der Entwurf wurde seither neu gespeichert. '}
              <button type="button" className="link" onClick={() => setVerwerfenFrage(true)}>Eingaben verwerfen</button>
            </p>
          </Hinweiszeile>
        )}
        {andererOffen && gefunden && (
          <Hinweiszeile>
            <p>
              <strong>Zu einem Entwurf gibt es nicht gespeicherte Eingaben vom {wannBegonnen(gefunden)}.</strong>{' '}
              <Link className="link" to={`/worksheet?entwurf=${gefunden.scheinId}${gefunden.fall ? `&gesichert=1&fall=${gefunden.fall}` : ''}`}>
                Weiterschreiben
              </Link>{' '}
              <button type="button" className="link" onClick={() => setVerwerfenFrage(true)}>Eingaben verwerfen</button>
            </p>
          </Hinweiszeile>
        )}
        {(ersatzFuer || ersatzFehler) && (
          <Hinweiszeile stufe={ersatzFehler ? 'warn' : undefined} einzelheiten={ersatzFehler ? undefined : <p>
            Material und Notizen sind übernommen, die Zeiten kommen aus der Zeiterfassung; der Kunde
            unterschreibt neu. Stand der stornierte Schein auf einer Rechnung, gilt dieser als verrechnet.
          </p>}>
            <p>
              {ersatzFehler ?? <strong>Ersatz für den stornierten Schein vom {datumAT(ersatzFuer!.datum)}.</strong>}
            </p>
          </Hinweiszeile>
        )}
        {projectNumber && !eineSeite && (
          <div ref={leisteRef}>
            <Schrittleiste schritt={schritt} onWahl={springe} />
          </div>
        )}

        {/* ── Schritt 1: Zeiten ─────────────────────────────────────────── */}
        <div
          ref={(el) => {
            abschnitte.current[1] = el;
          }}
          tabIndex={-1}
          hidden={!sichtbar(1)}
          className="space-y-6"
          {...alsSchritt(1)}
        >
          {/* Der Name der Baustelle IST der Kartentitel (D1-A7): von Hand im Körper gezeichnet stand er 8 px unter der Kante statt auf der Höhe jedes Kartenkopfs. */}
          <Card
            className="schein-baustelle"
            // Ein Name steht als Name da, nicht in Versalien.
            gliedert={baustelleKompakt && !!projekt}
            title={baustelleKompakt && projekt ? projekt.customerName || projectNumber : 'Baustelle und Tag'}
            action={baustelleKompakt ? (
              <button type="button" className="link min-h-touch" onClick={() => setBaustelleAendern(true)} aria-label="Baustelle ändern">
                ändern
              </button>
            ) : undefined}
          >
            {gemerkt && <div className="mb-3"><StandOhneNetz text={gemerkt.text} onErneut={() => setEinsatzVersuch((n) => n + 1)} /></div>}
            {baustelleKompakt && projekt && (
              <div className="schein-baustelle">
                <p className="text-meta text-ink-muted">
                  <Angaben teile={[<Nummer>{projectNumber}</Nummer>, abrechnungText(projekt.billingMode)]} />
                </p>
                <span className="mt-2 flex flex-wrap items-center gap-x-3 text-fliess">
                  <AdresseLink adresse={projekt.address} />
                  <TelefonLink nummer={projekt.contactPhone} name={projekt.contactName} />
                </span>
                {vorbelegt && <p className="mt-1 text-meta text-ink-muted">{VORBELEG_TEXT[vorbelegt]}</p>}
              </div>
            )}
            {/*
              Die eigenen Einsätze zuerst und als Knopf, nicht als Listeneintrag:
              das ist am Telefon mit Handschuhen ein Ziel, das man trifft.
            */}
            {!baustelleKompakt && heutige.length > 0 && (
              <div className="mb-4">
                <span className="section-label block">Deine Einsätze an diesem Tag</span>
                <div className="mt-2 flex flex-wrap gap-2">
                  {heutige.map((e) => (
                    <button
                      key={e.projectNumber}
                      type="button"
                      onClick={() => {
                        // Den alten Datensatz mit weglegen: sonst zeigte die
                        // Kontaktzeile für einen Wimpernschlag die vorige
                        // Baustelle, und genau die ruft dann jemand an.
                        setProjekt(undefined);
                        setProjectNumber(e.projectNumber);
                        vonHandGewaehlt();
                      }}
                      aria-pressed={projectNumber === e.projectNumber}
                      className={projectNumber === e.projectNumber ? 'schein-einsatz-an' : 'schein-einsatz'}
                    >
                      <span className="min-w-0">
                        {e.name}
                        {/* Die Nummer grau neben dem Namen, ohne Klammer — wie in jeder Zeile (Design-Entwurf, Punkt 3). */}
                        <span className="zeile-nr ml-1.5">{e.projectNumber}</span>
                      </span>
                      {/* Auswahl nach V10: Fläche, Kontur und Häkchen — die Farbe allein trägt es nicht. */}
                      {projectNumber === e.projectNumber && <Icon name="haken" className="schein-einsatz-haken" />}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {!baustelleKompakt && (
            <BaustellenSelect
              // Nach dem Funkloch neu laden: die Liste war gescheitert.
              key={nachNetz}
              ohneNetz={!!gemerkt}
              id="wsproj"
              companyId={user.companyId}
              value={projectNumber}
              onChange={(nr, p) => {
                // Auch der Nachtrag des Datensatzes ruft hier an — er ändert die Nummer nicht.
                if (nr !== projectNumber) vonHandGewaehlt();
                setProjectNumber(nr);
                setProjekt(p);
              }}
              required
            />
            )}
            {!baustelleKompakt && vorbelegt && projectNumber && (
              <p className="mt-1 text-meta text-ink-muted">{VORBELEG_TEXT[vorbelegt]}</p>
            )}
            <div className="mt-4">
              <InputField
                id="wsdate"
                label="Leistungsdatum"
                type="date"
                value={datum}
                onChange={(e) => {
                  setDatum(e.target.value);
                  if (entwurfId) setGeaendert(true);
                }}
              />
            </div>
            {projekt && !baustelleKompakt && (
              <div className="mt-3 space-y-2">
                {/*
                  Adresse und Nummer anklickbar: wer den Schein schreibt, steht vor
                  dem Haus oder sucht es noch — und braucht danach oft den Kunden
                  ans Telefon, weil unterschrieben werden soll.
                */}
                <span className="flex flex-wrap items-center gap-x-3 text-fliess">
                  <AdresseLink adresse={projekt.address} />
                  <TelefonLink nummer={projekt.contactPhone} name={projekt.contactName} />
                </span>
                {/* Regie oder Pauschal ist eine Tatsache über die Baustelle, keine
                    Bewertung — vorher hiess Pauschal grau und Regie türkis. */}
                <Marke>{abrechnungText(projekt.billingMode)}</Marke>
              </div>
            )}
            {/*
              Auf einer Pauschalbaustelle belegt der Schein nur, DASS gearbeitet
              wurde — die Stunden sind dort keine Rechnungsgrundlage. Das gehört
              gesagt, sonst rechnet jemand später damit.
            */}
            {projekt && !stundenSindGrundlage(projekt.billingMode) && (
              <div className="mt-2">
                {/* Eine Zeile sichtbar, der Rest in der Hilfe (Linie „Lot“, Regel 9). */}
                <Hinweiszeile>
                  <p>
                    {projekt.billingMode === 'Einheitspreis'
                      ? 'Einheitspreisbaustelle: verrechnet wird nach Aufmaß.'
                      : 'Pauschalbaustelle: Stunden sind keine Verrechnungsgrundlage.'}{' '}
                    <InfoHint about={projekt.billingMode === 'Einheitspreis' ? 'die Einheitspreisbaustelle' : 'die Pauschalbaustelle'}>
                      {projekt.billingMode === 'Einheitspreis'
                        ? 'Einheitspreisbaustelle: Der Schein dokumentiert die geleistete Arbeit. Verrechnet wird nach Aufmaß, nicht nach den Stunden.'
                        : 'Pauschalbaustelle: Der Schein dokumentiert die geleistete Arbeit, die Stunden sind aber keine Grundlage für eine Nachverrechnung.'}
                    </InfoHint>
                  </p>
                </Hinweiszeile>
              </div>
            )}
            {bestehende.length > 0 && (
              <div className="mt-2">
                <Hinweiszeile stufe="warn">
                  <p>
                    Für diesen Tag gibt es bereits {bestehende.length}{' '}
                    {bestehende.length === 1 ? 'Schein' : 'Scheine'}.{' '}
                    <InfoHint about="ein zweiter Schein am selben Tag">
                      Ein zweiter ist möglich, etwa für einen getrennt beauftragten Zusatz. Stunden, die schon
                      auf einem unterschriebenen Schein dieses Tages stehen, werden nicht noch einmal
                      vorgeschlagen; sie stehen unter „Gebucht, nicht auf diesem Schein“ und lassen sich dort
                      bewusst übernehmen.
                    </InfoHint>
                  </p>
                </Hinweiszeile>
              </div>
            )}
          </Card>

          {projectNumber ? (
            <Card title="Zeiten" action={gesamtMinuten > 0 ? <span className="text-fliess text-ink-deep"><Nummer>{fmtDauer(gesamtMinuten)}</Nummer></span> : undefined}>
              {/*
                Der Ladezustand steckt jetzt IN dieser Karte, nicht davor. Vorher
                verdeckte er das ganze Formular — auch die Unterschriften, die
                mit der Vorausfüllung gar nichts zu tun haben. Wer vor Ort
                wartet, wartete damit auf etwas, das er zum Unterschreiben nicht
                braucht.
              */}
              {!laden && vorfuellFehler && (
                <div className={zeiten.length > 0 ? 'mb-4' : undefined}>
                  <Hinweiszeile stufe="warn">
                    <p>{vorfuellFehler}</p>
                  </Hinweiszeile>
                  <div className="mt-2">
                    <Button variant="secondary" onClick={() => setVersuch((v) => v + 1)}>
                      Erneut versuchen
                    </Button>
                  </div>
                </div>
              )}
              {/*
                AUCH NACH EINEM LADEFEHLER STEHEN DIE ZEILEN DA (24.12.2026):
                aus dem Entwurf, getippt oder übernommen. Sie kommen auf den
                Beleg; nur die Summe zu zeigen hieße, der Kunde unterschreibt
                etwas, das niemand mehr nachsehen oder wegnehmen kann.
              */}
              {laden ? (
                <LoadingState />
              ) : zeiten.length === 0 ? (
                !vorfuellFehler && <EmptyState>Noch keine Zeit. Ohne Stunden geht auch.</EmptyState>
              ) : (
                // Zeilen der Linie: Name und Spanne links, Helfer und Zeit rechts.
                <List>
                  {zeiten.map((z, i) => (
                    <ListRow
                      key={`${z.mitarbeiter}-${i}`}
                      title={z.mitarbeiter}
                      subtitle={
                        <Angaben teile={[
                          <Nummer>{z.von && z.bis ? `${z.von}–${z.bis}` : '—'}</Nummer>,
                          z.pauseMin ? `${z.pauseMin} min Pause` : '',
                          z.taetigkeit,
                        ]} />
                      }
                      zustand={z.helfer ? <Marke>Helfer</Marke> : undefined}
                      wert={fmtMin(z.minuten)}
                    >
                      {/*
                        WEGNEHMEN — bis P5 nur, was hier eingetragen wurde;
                        jetzt auch gebuchte Zeilen: eine Buchung kann zu
                        einem anderen Auftrag gehören. Sie bleibt dann unten
                        unter „Nicht auf diesem Schein“ sichtbar — Beleg und
                        Buchung laufen nicht still auseinander.
                      */}
                      <ZeileEntfernen
                        name={z.mitarbeiter}
                        onWeg={() => zeileWegnehmen(i)}
                      />
                    </ListRow>
                  ))}
                </List>
              )}

              {nichtHier.length > 0 && (
                <section className="mt-4" aria-label="Nicht auf diesem Schein">
                  <h3 className="planung-abschnitt">
                    {nichtHier.some((n) => n.grund === 'vorher') ? 'Nicht auf diesem Schein' : 'Gebucht, nicht auf diesem Schein'}
                  </h3>
                  <List>
                    {nichtHier.map((n, i) => (
                      <ListRow
                        key={`${n.zeile.mitarbeiter}-${n.zeile.von ?? ''}-${i}`}
                        title={n.zeile.mitarbeiter}
                        subtitle={
                          <Angaben teile={[
                            <Nummer>{n.zeile.von && n.zeile.bis ? `${n.zeile.von}–${n.zeile.bis}` : '—'}</Nummer>,
                            n.grund === 'schon'
                              ? 'steht schon auf einem unterschriebenen Schein dieses Tages'
                              : n.grund === 'vorher'
                                ? 'stand vor dem Wechsel von Baustelle oder Tag im Entwurf'
                                : 'hier weggenommen',
                          ]} />
                        }
                        wert={fmtMin(n.zeile.minuten)}
                      >
                        <Button variant="secondary" onClick={() => dochUebernehmen(n)}>
                          Übernehmen
                        </Button>
                      </ListRow>
                    ))}
                  </List>
                </section>
              )}

              {/*
                DIE EIGENE ERFASSUNG STEHT IMMER DA, auch wenn schon Zeilen aus
                der Zeiterfassung gekommen sind: der Monteur war vielleicht
                länger dort, als er gebucht hat, oder ein Kollege ist
                dazugestossen.
              */}
              <div className="mt-4">
                <LeistungszeitErfassen
                  eigenerName={user?.name ?? ''}
                  datum={datum}
                  onHinzufuegen={zeileAnfuegen}
                  onOffen={setOffeneZeit}
                />
              </div>
            </Card>
          ) : (
            <Card>
              <EmptyState>Zuerst eine Baustelle wählen.</EmptyState>
            </Card>
          )}
        </div>

        {projectNumber && (
          <>
            {/* ── Schritt 2: Material ─────────────────────────────────────── */}
            <div
              ref={(el) => {
                abschnitte.current[2] = el;
              }}
              tabIndex={-1}
              hidden={!sichtbar(2)}
              {...alsSchritt(2)}
            >
              {/*
                KEIN Ladezustand über dieser Karte. Sie hängt an keiner Abfrage
                mehr — die Zeilen kommen aus der Hand des Monteurs. Ein Kreisel
                hier würde ihn warten lassen, obwohl er sofort tippen könnte.
              */}
              <Card title="Verbautes Material" anzahl={material.length}>
                <MaterialErfassen
                  companyId={user?.companyId}
                  materials={materials}
                  zeilen={material}
                  onChange={(zeilen) => {
                    setGeaendert(true);
                    setMaterial(zeilen);
                  }}
                  onOffen={setOffenesMaterial}
                  uid={user?.uid}
                  projectNumber={projectNumber}
                  projektId={angeboteAn ? projekt?.id : undefined}
                  datum={datum}
                />
              </Card>
            </div>

            {/* ── Schritt 3: Fotos (und die Ergänzungen) ──────────────────── */}
            {/*
              Am Schreibtisch in der alten Reihenfolge — Ergänzungen, dann Fotos.
              In der Schrittfolge steht vorne, wonach der Schritt heisst.
            */}
            <div
              ref={(el) => {
                abschnitte.current[3] = el;
              }}
              tabIndex={-1}
              hidden={!sichtbar(3)}
              {...alsSchritt(3)}
            >
              {/* Die Reihenfolge per `order`, deshalb eine eigene Flexbox: am
                  Rahmen selbst hebelte `flex` das `hidden` aus. */}
              <div className="flex flex-col gap-6">
                {/*
                  DAS NOTIZFELD IST DIE EINE STELLE, AN DER DIE TRENNUNG VON HAND ZU
                  UMGEHEN IST.

                  Fremde Zeiteinträge darf ein Monteur weder lesen noch schreiben —
                  in derselben Ablage stehen Kranken- und Urlaubstage, also
                  Gesundheitsdaten nach Art. 9 DSGVO. Den SCHEIN dagegen sieht jeder
                  im Betrieb, und das ist Absicht: er ist ein Geschäftsbeleg über
                  einen Kundenauftrag, und der Kollege braucht ihn fachlich.

                  Wer hier „Kollege war krank" hineinschreibt, hebt damit die
                  Trennung auf, die die App an jeder anderen Stelle hält — ohne dass
                  ihn etwas daran hindert oder auch nur darauf hinweist. Sperren
                  liesse sich das nicht: kein Filter unterscheidet zuverlässig eine
                  Krankmeldung von einer Mängelbeschreibung. Sagen lässt es sich, und
                  zwar dort, wo getippt wird.
                */}
                <Card
                  title="Ergänzungen"
                  hint={
                    <>
                      <strong>Was hier steht, sieht jeder im Betrieb.</strong> Der Schein ist ein
                      Geschäftsbeleg über einen Kundenauftrag, keine Personalakte — auch Kollegen, die
                      später auf dieselbe Baustelle kommen, lesen ihn.
                      <br />
                      <br />
                      Angaben zur <strong>Gesundheit</strong> gehören deshalb nicht hierher: „war krank“,
                      „darf nicht heben“, „Rücken“. Solche Daten sind nach Art. 9 DSGVO besonders
                      geschützt, und die App hält sie sonst überall getrennt — Kranken- und Urlaubstage
                      stehen in der Zeiterfassung, die kein Kollege einsehen kann. Eine Notiz hier hebt
                      diese Trennung auf.
                      <br />
                      <br />
                      Gemeint sind: Mängel, Regiearbeiten, Absprachen mit dem Kunden, alles, was zum
                      Auftrag gehört.
                    </>
                  }
                >
                  <InputField
                    id="wsnotes"
                    label="Notizen, Regiearbeiten, Mängel"
                    value={notizen}
                    onChange={(e) => {
                      setGeaendert(true);
                      setNotizen(e.target.value);
                    }}
                    aria-describedby="wsnotes-hinweis"
                  />
                  {/*
                    DIE WARNUNG BLEIBT AM FELD. Die lange Erklärung steht seit
                    dem Umbau in „Hilfe zu dieser Seite“; gesagt werden muss es
                    aber dort, wo getippt wird — in einer Zeile.
                  */}
                  <p id="wsnotes-hinweis" className="mt-1 text-meta text-ink-muted">
                    Keine Angaben zur Gesundheit — den Schein sieht jeder im Betrieb.
                  </p>
                </Card>

                {/*
                  FOTOS — FREIWILLIG, und das steht auch da.

                  Ein Foto darf das Unterschreiben nicht aufhalten: ein Upload
                  scheitert bei schwachem Empfang viel eher als der kleine
                  Schreibvorgang des Scheins. Wäre ein Foto Bedingung, hinge der
                  Beleg an einem Balken Empfang — und der Monteur stünde mit einem
                  Kunden vor sich da, der unterschreiben will.

                  OHNE NETZ (E49, 05.11.2026). Bis hierher stand hier, dass der
                  Schein ohne Empfang NICHT unterschrieben werden kann (Prüflauf
                  25.09.2026, P1-14): Speichern und Unterschreiben liefen direkt an
                  den Server. Seit E49 gehen Fotos, Speichern und Unterschrift
                  über das Ausgangsfach, und der Hinweis sagt das. Ohne Speicher
                  im Browser (privates Fenster) bleibt es beim direkten Weg; dann
                  meldet ein misslungener Upload sich am Bild wie bisher.

                  Der Abschnitt erscheint erst mit einer gewählten Baustelle: ein
                  Foto ohne Schein hat keinen Ort, an den es gehört.

                  EIGENE KARTE, nicht mehr im Kopf der Unterschriften. Dort standen
                  ein unterstrichener Link in Akzentfarbe und drei Zeilen graues
                  Kleingedrucktes unmittelbar über „Monteur (Name in
                  Druckbuchstaben)" — die Zeile las sich wie eine Fehlermeldung zu
                  genau diesem Feld. Das Kleingedruckte ist ins „i" der Karte
                  gewandert, sichtbar bleibt der eine Satz, der vor Ort zählt.
                */}
                {projekt && (
                  <Card
                    className={eineSeite ? '' : 'order-first'}
                    title={`Fotos (${fotos.length}/${MAX_FOTOS})`}
                    hint={
                      <>
                        {/* Gekürzt (Prüflauf 24.09.2026, D9) — und „Firebase Storage"
                            gestrichen: die Bilder liegen seit dem Umzug im Speicher
                            von Supabase. */}
                        Bilder sind kein Pflichtteil, belegen aber, was im Text nur behauptet steht: den
                        Zustand vor dem Eingriff, eine verdeckte Leitung, einen Schaden, der nicht von
                        uns stammt. Höchstens {MAX_FOTOS} je Schein; sie werden am Gerät verkleinert.
                        <br />
                        <br />
                        Nach dem Unterschreiben lassen sie sich nicht mehr ändern — sie gehen in die
                        Prüfsumme des Scheins ein.
                        <br />
                        <br />
                        Ohne Netz geht alles trotzdem: Fotos, Speichern und Unterschreiben werden auf
                        diesem Gerät vorgemerkt und gehen von selbst hinaus, sobald wieder Empfang da
                        ist — in derselben Reihenfolge. Bis dahin steht am Bild „Wartet auf Netz“ und
                        der Schein in der Liste unter „Noch nicht gesendet“. Öffnen muss man den Schein
                        einmal mit Netz: die Baustellen kommen vom Server. In einem privaten Fenster
                        kann der Browser nichts vormerken — dort geht es nur mit Netz, und ein Bild, das
                        nicht hochgeht, lässt sich weglassen.
                        <br />
                        <br />
                        Keine Personen und keine fremden Unterlagen, wenn es nicht sein muss: die Bilder
                        bleiben sieben Jahre in der Firmenablage.
                      </>
                    }
                  >
                    <p className="text-meta text-ink-muted">Freiwillig.</p>

                    {fotos.length > 0 && (
                      <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                        {fotos.map((f, i) => (
                          // Ein Foto aus dem Entwurf hat bis zum Eintreffen
                          // seiner Adresse keine Vorschau — dann trägt der Pfad
                          // den Schlüssel.
                          <li key={f.vorschau || `${f.oben?.pfad}#${i}`} className="relative">
                            {f.vorschau ? (
                              <img
                                src={f.vorschau}
                                alt="Aufnahme vom Einsatz"
                                className="aspect-square w-full rounded-sm border border-line object-cover"
                              />
                            ) : (
                              <span
                                role="img"
                                aria-label="Aufnahme vom Einsatz"
                                className="flex aspect-square w-full items-center justify-center rounded-sm border border-line bg-surface-2 text-xs text-ink-muted"
                              >
                                …
                              </span>
                            )}
                            {/*
                              Das Kreuz sitzt AUF dem Bild und braucht deshalb einen
                              eigenen Untergrund — auf einem dunklen Foto wäre ein
                              blosses Zeichen nicht zu sehen.

                              Tastfläche 44 × 44 px, sichtbar bleibt der kleine
                              Kreis an derselben Stelle wie bisher: der Knopf ragt
                              dafür 4 px über die Bildecke hinaus, der Kreis steht
                              in seiner Mitte.
                            */}
                            <button
                              type="button"
                              aria-label="Foto entfernen"
                              title="Foto entfernen"
                              onClick={() => void fotoWegnehmen(f)}
                              className="absolute -right-1 -top-1 flex h-11 w-11 items-center justify-center"
                            >
                              <span aria-hidden="true" className="schein-foto-weg">
                                ✕
                              </span>
                            </button>
                            {f.oben ? (
                              <p className="mt-1 text-center text-meta text-ink-muted">
                                {/* Im Schein verzeichnet, die Datei noch im Gerät (E49). */}
                                {wartendeFotos.has(f.oben.pfad) ? 'Wartet auf Netz' : groesse(f.oben.bytes)}
                              </p>
                            ) : (
                              <p className="mt-1 text-center text-meta text-warning">
                                {f.fehler ?? 'Wird hochgeladen …'}
                                {f.fehler && (
                                  <button
                                    type="button"
                                    onClick={() => void fotoNachreichen(f)}
                                    className="link-hinweis ml-1"
                                  >
                                    Nochmal versuchen
                                  </button>
                                )}
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}

                    {/*
                      Ein Knopf, kein unterstrichener Link. Ein <label> deshalb, weil
                      die Dateiauswahl nur ein <input type="file"> auslöst; „disabled"
                      kann ein Label nicht, also trägt das versteckte Feld die Sperre
                      und das Label nur deren Aussehen. Die Gestalt ist die des
                      Zweitknopfs aus `knopf.ts` (E72): vorher eine graue Fläche,
                      halbfett und mit Skalierung, wie kein anderer Knopf.
                    */}
                    <label
                      aria-disabled={fotoKnopfAus}
                      className={`${knopfKlassen('secondary')} mt-3 w-full sm:w-auto ${
                        fotoKnopfAus ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
                      }`}
                    >
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        multiple
                        className="sr-only"
                        disabled={fotoKnopfAus}
                        onChange={(e) => {
                          void fotoAufnehmen(e.target.files);
                          // Zurücksetzen, sonst löst dieselbe Datei kein
                          // zweites Mal aus — der Monteur tippt und nichts tut sich.
                          e.target.value = '';
                        }}
                      />
                      {fotoLaeuft
                        ? 'Wird verarbeitet …'
                        : fotos.length >= MAX_FOTOS
                          ? `Höchstens ${MAX_FOTOS} Fotos`
                          : fotos.length === 0
                            ? 'Foto aufnehmen'
                            : 'Weiteres Foto'}
                    </label>
                  </Card>
                )}
              </div>
            </div>

            {/* ── Schritt 4: Unterschrift ─────────────────────────────────── */}
            <div
              ref={(el) => {
                abschnitte.current[4] = el;
              }}
              tabIndex={-1}
              hidden={!sichtbar(4)}
              className="space-y-6"
              {...alsSchritt(4)}
            >
              {/*
                WAS GLEICH UNTERSCHRIEBEN WIRD, bevor der Kunde den Stift nimmt —
                nur in der Schrittfolge; am Schreibtisch steht ohnehin alles
                darüber. Offenes steht in Warnfarbe dabei; „Ändern" führt in den
                Schritt.
              */}
              {!eineSeite && (
                <Card title="Zusammenfassung" className="schein-zusammenfassung">
                  <Zusammenfassung
                    onAendern={(nr, name) => {
                      // Wer die Baustelle ändern will, soll nicht erst noch einmal „ändern“ tippen (D8).
                      if (name === 'Baustelle und Tag') setBaustelleAendern(true);
                      springe(nr);
                    }}
                    zeilen={[
                      {
                        name: 'Baustelle und Tag',
                        unter: (
                          <>
                            {projekt?.customerName && (
                              <span className="block">{projekt.customerName}</span>
                            )}
                            <span className="block">
                              <Angaben teile={[<Nummer>{projectNumber}</Nummer>, datumAT(datum)]} />
                            </span>
                          </>
                        ),
                        schritt: 1,
                      },
                      {
                        name: 'Zeiten',
                        kurz:
                          zeiten.length === 0
                            ? 'Ohne Zeiten'
                            : `${personen} ${personen === 1 ? 'Person' : 'Personen'}`,
                        wert: gesamtMinuten > 0 ? fmtDauer(gesamtMinuten) : undefined,
                        warnung: offeneZeit
                          ? `Eingetippt, aber nicht übernommen: ${offeneZeit}`
                          : undefined,
                        schritt: 1,
                      },
                      {
                        name: 'Material',
                        kurz: `${material.length} ${material.length === 1 ? 'Position' : 'Positionen'}`,
                        warnung: offenesMaterial
                          ? `Eingetippt, aber nicht hinzugefügt: ${offenesMaterial}`
                          : ohneMenge.length > 0
                            ? `Ohne Menge: ${ohneMenge.map((m) => m.name).join(', ')}`
                            : undefined,
                        schritt: 2,
                      },
                      {
                        name: 'Fotos und Notizen',
                        kurz: <Angaben teile={[
                          `${fotos.length} ${fotos.length === 1 ? 'Foto' : 'Fotos'}`,
                          notizen.trim() ? 'mit Notiz' : 'ohne Notiz',
                        ]} />,
                        warnung: fotosOffen
                          ? `${fotosOffen} ${fotosOffen === 1 ? 'Foto wartet' : 'Fotos warten'} aufs Hochladen`
                          : undefined,
                        schritt: 3,
                      },
                    ]}
                  />
                </Card>
              )}

              <Card title="Unterschriften">
                {/*
                  Name in Druckbuchstaben NEBEN dem Strich. Eine Unterschrift ohne
                  zuordenbaren Namen ist im Streitfall wenig wert — beim Kunden ist
                  das Feld deshalb Pflicht.

                  Die Linie im Feld (`schein-unterschrift`, V11) ist die vom
                  Papier: sie sagt, wo unterschrieben wird. Sie liegt über der
                  Zeichenfläche, nicht in ihr, und kommt nicht mit aufs Bild.
                */}
                <div className="space-y-6">
                  <div id="schein-monteur" className="schein-unterschrift">
                    <InputField
                      id="wsmname"
                      label="Monteur (Name in Druckbuchstaben)"
                      tastatur="person"
                      value={monteurName}
                      // Vorbelegt: beim Hineintippen ersetzen statt anhängen (Testbericht 30.09.2026, G2).
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setMonteurName(e.target.value)}
                    />
                    <div className="mt-2">
                      <SignaturePad
                        ref={monteurFeld}
                        titel="Unterschrift Monteur"
                        onChange={setMonteurGesetzt}
                      />
                    </div>
                  </div>
                  <div id="schein-kunde" className="schein-unterschrift">
                    <InputField
                      id="wskname"
                      label="Kunde (Name in Druckbuchstaben)"
                      tastatur="person"
                      value={kundeName}
                      onChange={(e) => setKundeName(e.target.value)}
                      required
                      pflicht
                    />
                    <div className="mt-2">
                      <SignaturePad
                        ref={kundeFeld}
                        titel="Unterschrift Kunde"
                        onChange={setKundeGesetzt}
                      />
                    </div>
                  </div>
                </div>

                {/*
                  Wenn die Vorausfuellung nicht durchkam, traegt der Schein keine
                  oder nur die Stunden, die schon dastehen. Unterschreiben laesst er sich trotzdem — aber das muss
                  vorher dastehen, denn danach ist er eingefroren.
                */}
                {vorfuellFehler && (
                  <div className="mt-4">
                    <Hinweiszeile stufe="warn" offenWeil="Vor der Unterschrift: was eingefroren wird, muss ganz dastehen, bevor der Kunde unterschreibt (U9)">
                      {zeiten.length === 0 ? (
                        <p>
                          <strong>Ohne Stunden.</strong> Sie konnten nicht geladen werden, und
                          eingefroren wird genau das, was hier steht. Für einen Beleg über die
                          Arbeitszeit bitte bei den Zeiten erneut versuchen; als reine Bestätigung der
                          Anwesenheit mit einer Notiz ist der Schein auch so gültig. Das Material ist
                          davon nicht betroffen — es wird hier ohnehin von Hand eingetragen.
                        </p>
                      ) : (
                        <p>
                          <strong>Zeiten nicht abgeglichen.</strong> Die gebuchten Stunden konnten nicht
                          geladen werden. Eingefroren werden die {fmtDauer(gesamtMinuten)}, die bei den
                          Zeiten stehen. Fehlt dort etwas, bitte vor der Unterschrift erneut versuchen.
                        </p>
                      )}
                    </Hinweiszeile>
                  </div>
                )}
                <p className="mt-4 text-meta text-ink-muted">
                  Nach dem Unterschreiben ist der Schein <strong>eingefroren</strong>. Korrigiert wird
                  über Storno und neuen Schein.
                </p>

                {eineSeite && (
                  <>
                    {error && <div className="mt-3"><ErrorState message={error} /></div>}

                    {/* Die Fusszeile der Linie: Nebenhandlung links, Abschluss rechts. */}
                    <div className="fuss-aktionen mt-4">
                      {entwurfKnopf('')}
                      {unterschreibenKnopf('')}
                    </div>
                  </>
                )}
                {nichtUebernommen.length > 0 && (
                  <div className="mt-2">
                    <Hinweiszeile stufe="warn" role="alert">
                      <div>
                        <strong>Noch nicht auf dem Schein:</strong> {nichtUebernommen.join(' und ')}.
                        Bitte übernehmen oder das Feld leeren — unterschrieben wird nur, was in den
                        Listen steht.
                        {/* In der Schrittfolge steht das Feld in einem anderen
                            Schritt: der Weg dorthin gehört an die Meldung. */}
                        {!eineSeite && (offeneZeit || offenesMaterial) && (
                          // Eine eigene Zeile: 48 px hohe Knöpfe mitten im Satz
                          // rissen den Zeilenabstand auf.
                          <span className="mt-1 flex flex-wrap gap-x-4">
                            {offeneZeit && (
                              <button
                                type="button"
                                className="link-hinweis min-h-touch"
                                onClick={() => springe(1)}
                              >
                                Zu den Zeiten
                              </button>
                            )}
                            {offenesMaterial && (
                              <button
                                type="button"
                                className="link-hinweis min-h-touch"
                                onClick={() => springe(2)}
                              >
                                Zum Material
                              </button>
                            )}
                          </span>
                        )}
                      </div>
                    </Hinweiszeile>
                  </div>
                )}
                {eineSeite && fehltZeile}
              </Card>
            </div>

          </>
        )}
      </div>

      {/*
        UNTEN IN DER SCHRITTFOLGE: Zurück, Weiter — im letzten Schritt an
        dessen Stelle der Abschluss — und „Als Entwurf speichern" in JEDEM
        Schritt. Der Schein wird oft am Vormittag vorbereitet und am
        Nachmittag unterschrieben; wer nach Zeiten und Material aufhört,
        soll dafür nicht erst bis zur Unterschrift weiterklicken.

        Die Fehlermeldung steht hier und nicht in der Karte der
        Unterschriften: dort wäre sie ausgeblendet, wenn der Entwurf aus
        Schritt 1 gespeichert wird.
      */}
      {/*
        OHNE EIGENE HÜLLE (V10, 13.11.2026): in einem eigenen Kasten war die
        Leiste genau so hoch wie er — `sticky` hatte keinen Weg und die
        Abschlusszone stand erst am Seitenende statt über der Navigation.
        Als Geschwister der Formularspalte klebt sie, wie beschrieben.
      */}
      {projectNumber && !eineSeite && (
        <>
          {error && <ErrorState message={error} />}
          {/* Der Entwurf ist eine Nebenhandlung für jeden Schritt; ab dem
              Tablet steht er über der Leiste. Am Handy ist er ein stiller
              Knopf links in ihr (D8, E90) — zwei Kästen übereinander nahmen
              dort 130 px über der Navigation. */}
          {!amHandy && entwurfKnopf('w-full sm:w-auto')}
          {/* Zurück schmal links, Weiter breit rechts — am Telefon klebend
              über der Reiterleiste (Designlinie „Fassung 3").
              ZURÜCK ALS PFEIL (E82): mit dem Wort blieben dem Abschluss im
              letzten Schritt am Handy 168 px für 207 px Text. Der Name des
              Schritts steht in der Vorlesehilfe und beim Darüberfahren. */}
          <Aktionsleiste
            linksSymbol
            hinweis={naechster ? undefined : fehltZeile}
            links={
              schritt > 1 || amHandy ? (
                <span className="flex items-center gap-1">
                  {schritt > 1 && (
                    <IconButton
                      label={`Zurück: ${SCHRITTE[schritt - 2].name}`}
                      onClick={() => springe((schritt - 1) as Schritt)}
                    >
                      <Icon name="zurueck" />
                    </IconButton>
                  )}
                  {/*
                    LEISE LINKS (E90, V10 13.11.2026): „Entwurf“ ist eine
                    Textaktion neben dem Pfeil, kein zweiter gerahmter Knopf
                    — der Abschluss rechts bleibt die eine Hauptaktion. Beim
                    Sichern steht „sichert …“ und der Knopf ist gesperrt; ein
                    zweiter Tipp legt keinen zweiten Entwurf an.
                  */}
                  {amHandy && (
                    <button
                      type="button"
                      className="schein-entwurf-leise"
                      onClick={alsEntwurfSichern}
                      disabled={speichert || !projekt || entwurfLaedt || fotoLaeuft}
                      aria-busy={speichert || undefined}
                      aria-label={scheinId ? 'Entwurf aktualisieren' : 'Als Entwurf speichern'}
                    >
                      {speichert ? 'sichert …' : 'Entwurf'}
                    </button>
                  )}
                </span>
              ) : undefined
            }
            rechts={
              naechster ? (
                // Kompakt rechts (V10): der Hauptschritt so breit wie sein Wort, nicht über die Zeile.
                <Button className="schein-abschluss-haupt" onClick={() => springe(naechster.nr)}>Weiter: {naechster.name}</Button>
              ) : (
                unterschreibenKnopf('schein-abschluss-haupt')
              )
            }
          />
        </>
      )}
      {verlassenFrage}
      <ConfirmDialog
        open={verwerfenFrage}
        title="Nicht gespeicherte Eingaben verwerfen?"
        message={entwurfId || andererOffen
          ? 'Der gespeicherte Entwurf bleibt, wie er ist.'
          : 'Notizen, Material und eigene Zeiten dieses begonnenen Scheins sind dann weg.'}
        confirmLabel="Verwerfen"
        onConfirm={() => {
          setVerwerfenFrage(false);
          if (begonnen) {
            ablageRaeumen();
            onNeuBeginnen();
          } else if (gefunden) {
            begonnenVergessen(user.companyId, user.uid, gefunden.id);
            setAndererOffen(false);
          }
        }}
        onCancel={() => setVerwerfenFrage(false)}
      />
    </div>
  );
}
