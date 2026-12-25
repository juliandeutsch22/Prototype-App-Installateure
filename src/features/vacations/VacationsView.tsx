import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import { istAn } from '@/lib/module';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import {
  listOwnVacations,
  listZaehlendeVacations,
  listOpenVacations,
  listApprovedVacationsInRange,
  createVacation,
  mitGebuchtenTeilen,
  deleteVacation,
  entscheiden as urlaubEntscheiden,
  getVacation,
  listGenehmigtNochNichtVorbei,
} from '@/lib/db/vacations';
import { getUserByUid, listUsers } from '@/lib/db/users';
import { listAnpassungen, listUrlaubHinweise } from '@/lib/db/urlaubsanspruch';
import { listEigeneFreistellungen, listOffeneFreistellungen } from '@/lib/db/freistellungen';
import { anspruchstage } from '@shared/urlaubsjahr';
import { istArztbesuch, type FreistellungArt } from '@shared/freistellungGrund';
import UrlaubHinweise from './UrlaubHinweise';
import VerjaehrtBaldKarte from './VerjaehrtBaldKarte';
import FreistellungFormular from './FreistellungFormular';
import ArztbesuchFormular from './ArztbesuchFormular';
import FreistellungListe from './FreistellungListe';
import FreistellungenBestaetigen from './FreistellungenBestaetigen';
import {
  krankmeldungSpeichern,
  listEigeneKrankmeldungen,
  listBetriebsurlaubeAb,
} from '@/lib/db/abwesenheiten';
import { darfUrlaubEntscheiden, canEditTime, fuehrtZeitkonto } from '@/lib/permissions';
import { postenNeuLaden } from '@/app/offenePosten';
import {
  todayStr,
  urlaubsTage,
  urlaubsStand,
  tageWort,
  uebertragsRegel,
  urlaubsanspruchIm,
  urlaubsJahrVon,
  urlaubsjahrZeitraum,
  type UebertragRegel,
  fmtDauer,
  dezemberHalbtage,
  tageGewicht,
  tagesAnteil,
  tagessollStunden,
  tageZahl,
  vorzeichenTage,
  type SaldoResult,
} from '@/lib/time';
import { antragNachUrlaubsjahr, mitHinweisen, nichtVerjaehrt } from '@/lib/urlaubsregeln';
import type { AppUser, Betriebsurlaub, Company, Freistellung, Krankmeldung, UrlaubHinweis, UrlaubsanspruchAnpassung, Vacation } from '@/types';
import { schluessel, useGemerkt } from '@/lib/zwischenspeicher';
import { Wert } from '@/components/Wert';
import type { WithId } from '@/lib/db/core';
import Fensteraktionen from '@/components/Fensteraktionen';
import InfoHint from '@/components/InfoHint';
import Metric, { MetricRow } from '@/components/Metric';
import { Masslinie, MasslinieZeile } from '@/components/Planlinie';
import Angaben from '@/components/Angaben';
import Card from '@/components/Card';
import NeuFormular from '@/components/NeuFormular';
import { useAmHandy } from '@/lib/breiten';
import Button from '@/components/Button';
import Hinweiszeile from '@/components/Hinweiszeile';
import { Zustand, type Stand } from '@/components/Badge';
import PageHeader from '@/components/PageHeader';
import EingeteiltHinweis from '@/features/assignments/EingeteiltHinweis';
import { canAccess, zusatzrechte } from '@/app/navigation';
import ConfirmDialog from '@/components/ConfirmDialog';
import { InputField, SelectField, FormGrid, Pflichthinweis } from '@/components/Field';
import { List, ListRow } from '@/components/ListRow';
import { useToast } from '@/components/Toast';
import { ErrorState, EmptyState, SkeletonList, SkeletonMetrics, TeilFehler } from '@/components/States';
import { zeitguthabenLaden } from './zeitguthaben';
import { KrankmeldungListe, KrankenstaendeReiter } from './Krankmeldungen';
import { datumAT } from '@/lib/datum';
import { ergebnisText, tageText, zeitraumText } from './abwesenheitText';
import { AntragArt, AntragKnoepfe, AntragMass, AntragStand, AntragWert, AntragZeitraum } from './AntragZeile';
import BetriebsurlaubReiter from './BetriebsurlaubReiter';
import { UrlaubsantragFenster } from './AntragFenster';
import { grundAus } from '@/lib/fehlerGrund';
import { Segmente } from '@/components/LotBausteine';
import UrlaubMonat from './UrlaubMonat';
import KuerzenDialog from './UrlaubKuerzen';
import { GENEHMIGT_GRENZE, gleichzeitigMit, zeitspanne } from './urlaubMonat';
import Schalter from '@/components/Schalter';

/** Wie viele genehmigte Anträge „Genehmigt, noch nicht vorbei“ auf einmal lädt. */
const GENEHMIGT_JE_SEITE = 100;

/** Wie viele eigene Anträge „Meine Anträge“ auf einmal lädt — die jüngsten; gerechnet wird nie aus dieser Liste. */
const MEINE_JE_SEITE = 50;

function zeitraum(v: Pick<Vacation, 'von' | 'bis'>): string {
  return zeitraumText(v.von, v.bis);
}

const istZa = (v: Pick<Vacation, 'art'>) => v.art === 'Zeitausgleich';

/** „13:00" aus „13:00" oder „13:00:00". */
const hhmm = (t?: string | null) => (t ?? '').slice(0, 5);

/**
 * Was ein Antrag kostet, in Worten — für das Fenster des Antrags.
 *
 * „ZA – 04:00 Std (13:00–17:00)" oder „ZA – 2 Tage (16:00 Std)". Beim Urlaub
 * die Urlaubstage, die er verbraucht — „4,5 Urlaubstage", wenn der 24. oder
 * 31. Dezember darin liegt.
 */
function umfang(v: Vacation): string {
  if (!istZa(v)) {
    const n = Number(v.tage);
    return `${tageZahl(n)} ${n === 1 ? 'Urlaubstag' : 'Urlaubstage'}`;
  }
  const stunden = v.zaStunden != null ? fmtDauer(Math.round(Number(v.zaStunden) * 60)) : '';
  if (v.zaVon && v.zaBis) return `ZA – ${stunden} (${hhmm(v.zaVon)}–${hhmm(v.zaBis)})`;
  return `ZA – ${v.tage} ${v.tage === 1 ? 'Tag' : 'Tage'}${stunden ? ` (${stunden})` : ''}`;
}

/** Der spätere von zwei Tagen: ein Antrag wird frühestens an seinem Beginn gebraucht, nie vor heute. */
const spaeterer = (a: string, b: string) => (b > a ? b : a);

/** Minuten zwischen 'HH:MM' und 'HH:MM'; negativ, wenn verdreht. */
function spanne(von: string, bis: string): number {
  const [h1, m1] = von.split(':').map(Number);
  const [h2, m2] = bis.split(':').map(Number);
  return h2 * 60 + m2 - (h1 * 60 + m1);
}

/** Ein Zeitguthaben mit Vorzeichen: „+12:30 Std", „−03:30 Std". */
const guthabenText = (min: number) => `${min >= 0 ? '+' : '−'}${fmtDauer(Math.abs(min))}`;

/** `arztbesuch`: eine Dienstverhinderung mit Uhrzeit, eigenes Formular (E35). */
type Art = 'Urlaub' | 'Zeitausgleich' | 'Krank' | 'arztbesuch' | FreistellungArt;

/** Sonderurlaub, Pflegefreistellung, unbezahlter Urlaub — eigener Antrag (Plan 10.3). */
const istFreistellung = (a: Art): a is FreistellungArt =>
  a === 'dienstverhinderung' || a === 'pflegefreistellung' || a === 'unbezahlt';
type Reiter = 'antraege' | 'krank' | 'betrieb';

/** Was die Seite zuletzt geladen hat — für den zweiten Besuch (`useGemerkt`). */
interface UrlaubStand {
  eigene: WithId<Vacation>[];
  zaehlende: WithId<Vacation>[];
  eigeneFrei: Freistellung[];
  meineAnpassungen: UrlaubsanspruchAnpassung[];
  meineHinweise: UrlaubHinweis[];
  profil: AppUser | null;
  offene: WithId<Vacation>[];
  /** Genehmigter Urlaub im Zeitraum der offenen Anträge — für „Gleichzeitig im Urlaub“. */
  umfeld: WithId<Vacation>[] | 'fehler';
  offeneFrei: number;
  andereEntscheiden: boolean | null;
  belegschaft: AppUser[];
  eigeneKrank: WithId<Krankmeldung>[];
  betriebsurlaube: WithId<Betriebsurlaub>[];
  antragsteller: Record<string, AntragstellerStand>;
}

/** Was es braucht, um den Resturlaub eines Antragstellers zu rechnen — oder dass es nicht kam. */
type AntragstellerStand =
  | { profil: AppUser; genehmigt: WithId<Vacation>[]; anpassungen: UrlaubsanspruchAnpassung[]; regel: UebertragRegel }
  | 'fehler';

/*
  „Beantragt" bleibt der einzige Zustand mit Aufmerksamkeit: dort wartet eine
  Entscheidung. „Abgelehnt" war rot und ist es nicht mehr — entschieden ist
  entschieden, zu tun bleibt nichts.
*/
const STAND: Record<Vacation['status'], Stand> = {
  Genehmigt: 'erledigt',
  Beantragt: 'achtung',
  Abgelehnt: 'storniert',
  Storniert: 'storniert',
};

/**
 * Urlaub: beantragen, entscheiden, sehen.
 *
 * VORHER WAR URLAUB EIN TAGESSTATUS in der Zeiterfassung. Jeder konnte ihn
 * sich selbst eintragen; genehmigt war er damit nicht, und niemand hatte den
 * Überblick, wer wann weg ist. Es fehlte genau das, worum es beim Urlaub geht:
 * ein Antrag, eine Entscheidung, und für beide Seiten die Gewissheit, woran
 * man ist.
 *
 * Drei Rollen, drei Blickwinkel — in einer Ansicht, weil es eine Sache ist:
 *
 *  - Der Monteur stellt den Antrag und sieht den Stand jedes Antrags. Für ihn
 *    ist die wichtigste Auskunft nicht „wie viele Tage", sondern „ist es
 *    genehmigt" — danach bucht er den Flug.
 *  - Geschäftsführung, Administration und Buchhaltung entscheiden. Sie sehen
 *    dabei, wer im selben Zeitraum schon Urlaub genehmigt bekommen hat; ohne
 *    das wäre die Entscheidung ein Blindflug.
 *  - Wer Einsätze plant, sieht den genehmigten Urlaub in der Einsatzplanung
 *    selbst — dort, wo er stört, nicht hier.
 */
export default function VacationsView() {
  const { user, company } = useAuth();
  const halbeTage = dezemberHalbtage(company);
  /*
    V1: IST DIE PERSON IM ZEITRAUM EINGETEILT? Gefragt nur mit Einsatzplanung;
    den Sprung in den Plan bekommt, wer ihn betreten darf.
  */
  const planung = useMemo(() => ({
    an: istAn(company?.modules, 'einsatzplanung'),
    darfPlanen: !!user && canAccess(user.role, '/assignments', company?.modules, zusatzrechte(user, company)),
  }), [user, company]);
  const toast = useToast();

  /**
   * Wer entscheiden darf, steht in den Einstellungen — nicht in der Rolle.
   *
   * In dem einen Betrieb entscheidet die Buchhaltung, im anderen ein
   * Vorarbeiter, im dritten ausschließlich der Chef. Geschäftsführung und
   * Administration können immer; ohne Festlegung bleibt es beim
   * Ausgangszustand. Dieselbe Regel steht in `app.darf_urlaub_entscheiden()`
   * und damit in der Datenbankfunktion, die tatsächlich entscheidet.
   */
  const darfEntscheiden = user
    ? darfUrlaubEntscheiden(user.role, user.uid, company?.vacationApprovers)
    : false;
  /** Buchhaltung und Spitze: Krankenstände und Betriebsurlaub. */
  const buero = user ? canEditTime(user.role) : false;
  const [adresse] = useSearchParams();
  // „Krankmeldung erfassen“ im Wochenplan (D4-C1) führt gleich auf den Reiter; den hat nur das Büro.
  const [reiter, setReiter] = useState<Reiter>(() => (buero && adresse.get('reiter') === 'krank' ? 'krank' : 'antraege'));
  const krankVorwahl = useLocation().state as { person?: string; tag?: string } | null;
  /*
    „Urlaubsanträge →“ von der Startseite (Nachtest 01.10.2026): der Reiter
    Anträge, und die offenen Anträge ins Bild — sie stehen unter dem
    Antragsformular und wären sonst erst nach dem Scrollen zu sehen.
  */
  const zuDenOffenen = useRef(adresse.get('reiter') === 'antraege');
  /** „Urlaub verjährt bald“ von der Startseite führt zu seiner Karte (Z-12). */
  const zumVerjaehrten = adresse.get('reiter') === 'verjaehrt';

  /*
    DER LETZTE STAND (Stufe 3, `lib/zwischenspeicher.ts`): beim zweiten
    Besuch beginnt die Seite mit dem, was sie zuletzt geladen hat, und lädt
    wie bisher frisch nach. Der Schlüssel enthält, was bestimmt, WAS geladen
    wird — wer entscheidet, bekommt mehr.
  */
  const { anfang, merken } = useGemerkt<UrlaubStand>(
    user ? schluessel('urlaub', user, darfEntscheiden, buero) : null,
  );
  const [eigene, setEigene] = useState<WithId<Vacation>[]>(() => anfang?.eigene ?? []);
  /*
    WORAUS GERECHNET WIRD (Z-16): alle eigenen Anträge, die genehmigt oder
    offen sind — nicht die Liste darunter, die nur die jüngsten zeigt.
  */
  const [zaehlende, setZaehlende] = useState<WithId<Vacation>[]>(() => anfang?.zaehlende ?? []);
  /** Wie viele eigene Anträge die Liste holt; „Weitere laden“ erhöht es. */
  const [meineGrenze, setMeineGrenze] = useState(MEINE_JE_SEITE);
  /** Die eigenen Anträge auf Sonderurlaub (Plan 10.3). */
  const [eigeneFrei, setEigeneFrei] = useState<Freistellung[]>(() => anfang?.eigeneFrei ?? []);
  /** Wie viele Anträge auf Sonderurlaub warten — fürs Büro, entscheidet, wo die Karte steht. */
  const [offeneFrei, setOffeneFrei] = useState(() => anfang?.offeneFrei ?? 0);
  /** Die eigenen Anpassungen des Anspruchs (Elternkarenz, unbezahlter Urlaub). */
  const [meineAnpassungen, setMeineAnpassungen] = useState<UrlaubsanspruchAnpassung[]>(() => anfang?.meineAnpassungen ?? []);
  /** Die eigenen Hinweise vor der Verjährung: nur mit ihnen verjährt alter Urlaub (Z-12). */
  const [meineHinweise, setMeineHinweise] = useState<UrlaubHinweis[]>(() => anfang?.meineHinweise ?? []);
  const [offene, setOffene] = useState<WithId<Vacation>[]>(() => anfang?.offene ?? []);
  /*
    WER SONST IN DIESER ZEIT FREI HAT (17 H). Vorher suchte „Gleichzeitig im
    Urlaub“ nur in den offenen und den eigenen Anträgen — genehmigter Urlaub
    der anderen stand dort nie, und die Zeile blieb fast immer weg. Jetzt
    kommt er aus einer eigenen Abfrage über den Zeitraum aller offenen
    Anträge; scheitert sie, sagt die Karte das.
  */
  const [umfeld, setUmfeld] = useState<WithId<Vacation>[] | 'fehler'>(() => anfang?.umfeld ?? []);
  /*
    SIND DIE OFFENEN ANTRÄGE DA? Ihre Karte steht oben, wenn welche warten,
    sonst unten. Stand sie, bevor sie geladen waren, sprang sie von unten
    („Offene Anträge (0)“) nach oben — etwa wenn erst nach dem ersten Laden
    feststand, dass man entscheidet. Beim Nachladen nach einer Aktion bleibt
    sie stehen, wo sie ist.
  */
  const [offeneGeladen, setOffeneGeladen] = useState(() => anfang?.offene !== undefined);
  /** Dasselbe für die Anträge auf Sonderurlaub, die das Büro bestätigt. */
  const [offeneFreiGeladen, setOffeneFreiGeladen] = useState(() => anfang?.offeneFrei !== undefined);
  /*
    BEIDE KARTEN ZUSAMMEN: sie stehen untereinander über dem Formular. Kam
    die Zahl der Sonderurlaube zuerst, stand ihre Karte schon da, und die
    offenen Anträge schoben sich darüber (Messung 11.10.2026: 0,16).
  */
  const kartenBereit = (!darfEntscheiden || offeneGeladen) && (!buero || offeneFreiGeladen);
  /** Wartet hier jemand auf eine Entscheidung? Dann steht sie oben, und nur sie ist gefüllt (D4-C5, D4-B16). */
  const wartet = kartenBereit && ((darfEntscheiden && offene.length > 0) || (buero && offeneFrei > 0));
  /**
   * Ob im Betrieb noch jemand ANDERER über Urlaub entscheiden darf — dann
   * entscheidet über den eigenen Antrag nicht man selbst (Launch-Check, K4;
   * durchgesetzt in `app.urlaub_vier_augen`). `null`: nicht bekannt, dann
   * bleiben die Knöpfe, und die Datenbank sagt im Zweifel nein.
   */
  const [andereEntscheiden, setAndereEntscheiden] = useState<boolean | null>(() => anfang?.andereEntscheiden ?? null);
  /** Die Belegschaft — für die Entscheidenden geladen, sonst leer. */
  const [belegschaft, setBelegschaft] = useState<AppUser[]>(() => anfang?.belegschaft ?? []);
  const [profil, setProfil] = useState<AppUser | null>(() => anfang?.profil ?? null);
  const [laden, setLaden] = useState(true);
  /*
    Der ERSTE Stand. Nach einem Antrag oder einer Entscheidung lädt die
    Seite neu; dabei bleibt stehen, was da ist — nur beim ersten Öffnen
    stehen Platzhalter (siehe unten).
  */
  const [ersterStand, setErsterStand] = useState(() => anfang?.eigene !== undefined);
  const [error, setError] = useState<string | null>(null);
  /*
    WAS BEIM EINREICHEN SCHIEFGING, STEHT IM FORMULAR. Die Meldung stand oben
    auf der Seite: am Handy lag sie hinter dem Blatt mit dem Formular, am
    Schreibtisch über den wartenden Anträgen — der Knopf schien nichts zu tun.
  */
  const [formFehler, setFormFehler] = useState<string | null>(null);
  const [arbeitet, setArbeitet] = useState<string | null>(null);
  /** Welcher eigene Antrag zurückgezogen werden soll — null heisst: keiner. */
  const [zurueckzuziehen, setZurueckzuziehen] = useState<WithId<Vacation> | null>(null);
  /*
    WELCHER EIGENE ANTRAG IM SEITENFENSTER STEHT — als Id, nicht als Kopie:
    nach dem Neuladen zeigt das Fenster den frischen Stand, und ein
    zurückgezogener Antrag schliesst es von selbst.
  */
  const [offenerAntragId, setOffenerAntragId] = useState<string | null>(null);
  /*
    GENEHMIGT, NOCH NICHT VORBEI (Z1, Durchsicht 15.11.2026): die Arbeitsliste
    der Entscheidenden zum Zurücknehmen und Kürzen. Bisher gab es beides nur
    am EIGENEN Antrag — in jedem Betrieb mit zwei Entscheidenden ließ sich ein
    genehmigter Urlaub damit gar nicht mehr zurücknehmen.
  */
  const [genehmigt, setGenehmigt] = useState<WithId<Vacation>[] | 'laedt' | 'fehler'>('laedt');
  const [genehmigtGrenze, setGenehmigtGrenze] = useState(GENEHMIGT_JE_SEITE);
  /** Ein Antrag, der über die Adresse kam (`?antrag=`) und in keiner Liste steht. */
  const [geladenerAntrag, setGeladenerAntrag] = useState<WithId<Vacation> | null>(null);
  /** Welcher Antrag gerade gekürzt wird. */
  const [zuKuerzen, setZuKuerzen] = useState<WithId<Vacation> | null>(null);
  /** Ablehnen und Zurücknehmen brauchen einen Grund — erfragt im Dialog der App. */
  const [begruenden, setBegruenden] = useState<{
    antrag: WithId<Vacation>;
    art: 'Abgelehnt' | 'Storniert';
  } | null>(null);
  const [begruendung, setBegruendung] = useState('');

  const [von, setVon] = useState(todayStr());
  const [bis, setBis] = useState(todayStr());
  /*
    Erst rechnen, wenn jemand einen Zeitraum GEWÄHLT hat. Vorbelegt ist
    heute–heute, und die Maske sagte schon vor jeder Eingabe „1 Arbeitstag —
    danach bleiben 24 Tage" (Prüflauf 24.09.2026, D17): eine Antwort auf eine
    Frage, die noch niemand gestellt hat.
  */
  const [zeitraumGewaehlt, setZeitraumGewaehlt] = useState(false);
  const [notiz, setNotiz] = useState('');
  /**
   * Die Kennung des Antrags im Formular. Kam nur die Antwort nicht an, erkennt
   * der Server den zweiten Versuch daran (`createVacation`). Steht der Antrag
   * schon in der eigenen Liste, ist der nächste ein neuer.
   */
  const kennung = useRef(crypto.randomUUID());
  function antragKennung(): string {
    if ([...zaehlende, ...eigene].some((v) => v.id === kennung.current)) kennung.current = crypto.randomUUID();
    return kennung.current;
  }
  const [sendet, setSendet] = useState(false);

  /** Urlaub, Zeitausgleich oder Krankmeldung. */
  const [art, setArt] = useState<Art>('Urlaub');
  const [zaStundenweise, setZaStundenweise] = useState(false);
  const [zaVon, setZaVon] = useState('13:00');
  const [zaBis, setZaBis] = useState('17:00');
  /** Das eigene Zeitguthaben — geladen, sobald Zeitausgleich gewählt ist. */
  const [guthaben, setGuthaben] = useState<SaldoResult | 'laedt' | 'fehler' | null>(null);
  const [eigeneKrank, setEigeneKrank] = useState<WithId<Krankmeldung>[]>(() => anfang?.eigeneKrank ?? []);
  const [betriebsurlaube, setBetriebsurlaube] = useState<WithId<Betriebsurlaub>[]>(() => anfang?.betriebsurlaube ?? []);

  // Nur die Angaben zum Urlaubsjahr, nicht der Betrieb: sonst lüde jede Änderung an den Firmendaten die Seite neu.
  const jahresangaben = JSON.stringify([company?.urlaubJahresbeginn, company?.urlaubsjahrVerlauf]);
  const urlaubsjahrDesBetriebs = useMemo(() => {
    const [urlaubJahresbeginn, urlaubsjahrVerlauf] = JSON.parse(jahresangaben) as [string | undefined, Company['urlaubsjahrVerlauf'] | undefined];
    return { urlaubJahresbeginn, urlaubsjahrVerlauf };
  }, [jahresangaben]);
  /** Die eigene Regel: das Urlaubsjahr dieser Person und die Hinweise, die sie bekommen hat. */
  const regel = useMemo(
    () => mitHinweisen(uebertragsRegel(urlaubsjahrDesBetriebs, profil), meineHinweise),
    [urlaubsjahrDesBetriebs, profil, meineHinweise],
  );

  const laden_ = useMemo(
    () => async () => {
      if (!user) return;
      setLaden(true);
      setError(null);
      try {
        const [meine, alle, profilDaten, anpassungen, hinweise, frei] = await Promise.all([
          listOwnVacations(user.companyId, user.uid, meineGrenze),
          listZaehlendeVacations(user.companyId, user.uid),
          getUserByUid(user.companyId, user.uid),
          // Nicht still: ohne sie stünde ein zu hoher Resturlaub da.
          listAnpassungen(user.companyId, user.uid),
          listUrlaubHinweise(user.companyId, user.uid),
          listEigeneFreistellungen(user.companyId, user.uid),
        ]);
        // Erst mit der Person steht fest, wo ihr Urlaubsjahr wechselt.
        const rechnen = await mitGebuchtenTeilen(alle, user.uid, uebertragsRegel(urlaubsjahrDesBetriebs, profilDaten));
        setEigene(meine);
        setZaehlende(rechnen);
        setEigeneFrei(frei);
        if (buero) {
          listOffeneFreistellungen(user.companyId)
            .then((o) => { setOffeneFrei(o.length); merken({ offeneFrei: o.length }); })
            .catch(() => setOffeneFrei(0))
            .finally(() => setOffeneFreiGeladen(true));
        }
        setMeineAnpassungen(anpassungen);
        setMeineHinweise(hinweise);
        setProfil(profilDaten ?? null);
        merken({ eigene: meine, zaehlende: rechnen, eigeneFrei: frei, meineAnpassungen: anpassungen, meineHinweise: hinweise, profil: profilDaten ?? null });
        /*
          NEBENBEI, UND STILL BEI EINEM FEHLER: die eigenen Krankmeldungen und
          der kommende Betriebsurlaub sind Zusatzauskünfte. Scheitern sie,
          darf der Antrag trotzdem gehen.
        */
        listEigeneKrankmeldungen(user.companyId, user.uid)
          .then((k) => { setEigeneKrank(k); merken({ eigeneKrank: k }); })
          .catch(() => setEigeneKrank([]));
        listBetriebsurlaubeAb(user.companyId, todayStr())
          .then((b) => { setBetriebsurlaube(b); merken({ betriebsurlaube: b }); })
          .catch(() => setBetriebsurlaube([]));
        if (darfEntscheiden) {
          listUsers(user.companyId)
            .then((alle) => {
              const andere = alle.some(
                (u) =>
                  u.uid !== user.uid &&
                  u.active !== false &&
                  darfUrlaubEntscheiden(u.role, u.uid, company?.vacationApprovers),
              );
              setBelegschaft(alle);
              setAndereEntscheiden(andere);
              merken({ belegschaft: alle, andereEntscheiden: andere });
            })
            .catch(() => setAndereEntscheiden(null));
          // Der früheste Urlaub zuerst — so kommt die Liste aus der Abfrage.
          const sortiert = await listOpenVacations(user.companyId);
          // Mit den Anträgen zusammen: sonst erschiene „Gleichzeitig im Urlaub“ erst nach der Karte.
          const spanne = zeitspanne(sortiert);
          const daneben: WithId<Vacation>[] | 'fehler' = spanne
            ? await listApprovedVacationsInRange(user.companyId, spanne.von, spanne.bis, GENEHMIGT_GRENZE)
                .catch(() => 'fehler' as const)
            : [];
          setOffene(sortiert);
          setUmfeld(daneben);
          setOffeneGeladen(true);
          merken({ offene: sortiert, umfeld: daneben });
        }
      } catch {
        setError('Die Urlaubsanträge konnten nicht geladen werden.');
      } finally {
        setLaden(false);
        setErsterStand(true);
      }
    },
    [user, darfEntscheiden, buero, company?.vacationApprovers, merken, urlaubsjahrDesBetriebs, meineGrenze],
  );

  useEffect(() => {
    void laden_();
  }, [laden_]);

  const [genehmigtVersuch, setGenehmigtVersuch] = useState(0);
  // Ziehen zum Aktualisieren (F15): diese Liste lädt selbst — sie holt dann nach.
  useBeiAktualisieren(() => {
    setGenehmigtVersuch((v) => v + 1);
    return laden_();
  });
  useEffect(() => {
    if (!user || !darfEntscheiden) return;
    let weg = false;
    listGenehmigtNochNichtVorbei(user.companyId, todayStr(), genehmigtGrenze)
      .then((l) => { if (!weg) setGenehmigt(l); })
      .catch(() => { if (!weg) setGenehmigt('fehler'); });
    return () => { weg = true; };
  }, [user, darfEntscheiden, genehmigtGrenze, genehmigtVersuch]);

  /*
    DER SPRUNG VOM TAG (Z1): `?antrag=` öffnet genau diesen Antrag — den
    eigenen aus „Meine Anträge“, einen fremden für die, die entscheiden.
    Einmal je Besuch; danach bestimmt die Seite, was offen ist.
  */
  const antragAusAdresse = useRef(adresse.get('antrag'));
  useEffect(() => {
    const id = antragAusAdresse.current;
    if (!id || !user || !ersterStand || laden) return;
    antragAusAdresse.current = null;
    if (eigene.some((v) => v.id === id)) {
      setOffenerAntragId(id);
      return;
    }
    // Auch der eigene kann älter sein, als die Liste reicht (Z-16) — einen fremden gibt die Datenbank dem Monteur nicht heraus.
    getVacation(user.companyId, id)
      .then((a) => {
        if (!a || (!darfEntscheiden && a.userId !== user.uid)) {
          toast.error(darfEntscheiden ? 'Diesen Antrag gibt es nicht mehr.' : 'Diesen Antrag gibt es nicht mehr, oder er ist nicht deiner.');
          return;
        }
        setGeladenerAntrag(a);
        setOffenerAntragId(a.id);
      })
      .catch((err) => toast.error(grundAus(err, 'Der Antrag konnte nicht geladen werden.')));
  }, [user, ersterStand, laden, eigene, darfEntscheiden, toast]);

  /** Nach einer Änderung: alle Listen frisch, und ein über die Adresse geöffneter Antrag auch. */
  async function nachAenderung() {
    await laden_();
    setGenehmigtVersuch((n) => n + 1);
    if (user && geladenerAntrag) {
      setGeladenerAntrag(await getVacation(user.companyId, geladenerAntrag.id).catch(() => geladenerAntrag));
    }
  }

  useEffect(() => {
    if (laden || !zuDenOffenen.current || !(darfEntscheiden || buero) || !kartenBereit) return;
    zuDenOffenen.current = false;
    /*
      ZU DEM, WAS WARTET. Auch „1 Antrag auf Sonderurlaub“ der Startseite führt
      hierher; wartete kein Urlaub, sprang die Seite zu „Kein Antrag wartet“
      ganz unten — am wartenden Sonderurlaub vorbei.
    */
    (document.getElementById('wartende-antraege') ?? document.getElementById('offene-antraege'))
      ?.scrollIntoView?.({ block: 'start' });
  }, [laden, darfEntscheiden, buero, kartenBereit]);

  /** Die Arbeitstage im gewählten Zeitraum — die Zahl, die zählt. */
  const tage = useMemo(
    () => (profil ? urlaubsTage(profil, von, bis) : []),
    [profil, von, bis],
  );
  /** Was sie vom Anspruch verbrauchen — der 24. und 31.12. je einen halben. */
  const urlaubsWert = tageGewicht(tage, halbeTage);

  /**
   * Was in diesem Jahr zur Verfügung steht und was davon schon weg ist.
   *
   * Ohne diese Gegenüberstellung müsste jeder selbst mitzählen — und genau
   * das führt zu dem Anruf beim Chef, den die Ansicht ersparen soll. Dann
   * muss die Zahl aber auch stimmen: im Jahr der Inbetriebnahme zählt der
   * mitgebrachte Bestand, nicht der volle Jahresanspruch. Gerechnet wird das
   * in `urlaubsStand` — derselben Stelle, aus der auch die Buchhaltung ihre
   * Zahl bekommt.
   *
   * GEZÄHLT WIRD, WAS GENEHMIGT IST. Die Buchhaltung zählt stattdessen die
   * Urlaubstage in der Zeiterfassung. Das sind zwei verschiedene Fragen —
   * „zugesagt" und „gebucht" —, und sie bleiben absichtlich getrennt.
   */
  /*
    DAS LAUFENDE URLAUBSJAHR, nicht das laufende Kalenderjahr.

    Beginnt das Urlaubsjahr des Betriebs nicht am 1. Jänner, sind das zwei
    verschiedene Zahlen — und die Kalenderjahreszahl zeigte im halben Jahr
    einen Anspruch, der noch gar nicht entstanden ist. Bei der Vorgabe
    (Kalenderjahr) kommt dieselbe Zahl heraus wie vorher.
  */
  const heute = todayStr();
  const jahr = urlaubsJahrVon(heute, regel.jahresbeginn);
  /*
    DIE GENEHMIGTEN URLAUBE, JE URLAUBSJAHR VERTEILT (Testbericht 30.09.2026,
    H3). Ein Betriebsurlaub vom 24.12. bis 10.01. zählte sonst ganz zum alten
    Jahr — Lohn-CSV und Mitarbeiterübersicht, die je gebuchtem Tag zählen,
    sagten eine andere Zahl.
  */
  const genehmigtePosten = useMemo(
    () =>
      zaehlende
        // Zeitausgleich geht vom Zeitguthaben ab, nicht vom Urlaub.
        .filter((v) => v.status === 'Genehmigt' && !istZa(v))
        .flatMap((v) => antragNachUrlaubsjahr(v, profil ?? undefined, halbeTage, regel.jahresbeginn)),
    [zaehlende, profil, halbeTage, regel],
  );
  const stand = useMemo(
    () =>
      urlaubsStand(
        profil ?? { yearlyVacationDays: undefined, initialVacationDays: null, appStartDate: null },
        jahr,
        /*
          ALLE genehmigten Urlaube, nicht nur die dieses Jahres. Der Anspruch
          hängt am Rest des Vorjahres; mit einem Jahresfilter wäre der Übertrag
          immer null, und die Zahl wäre wieder die falsche — nur an einer
          anderen Stelle als vorher.
        */
        genehmigtePosten,
        regel,
        meineAnpassungen,
        heute,
      ),
    [genehmigtePosten, jahr, profil, regel, meineAnpassungen, heute],
  );
  /** Bekannt ohne Zeitkonto — solange das Profil lädt, bleibt es beim Bisherigen. */
  const ohneKonto = !!profil && !fuehrtZeitkonto(profil);
  const genommen = stand.genommen;
  const anspruch = stand.anspruch;

  /** Eigene Urlaubsanträge, über die noch niemand entschieden hat. */
  const beantragt = useMemo(
    () =>
      zaehlende
        .filter((v) => v.status === 'Beantragt' && !istZa(v))
        .reduce((summe, v) => summe + (Number(v.tage) || 0), 0),
    [zaehlende],
  );

  /*
    DER REST IM URLAUBSJAHR DES ANTRAGS. Wer im Dezember für Jänner plant,
    zieht vom neuen Anspruch ab, nicht vom alten — bei einem Urlaubsjahr ab
    Juli entsprechend. Liegt der Antrag im laufenden Jahr, ist es dieselbe
    Zahl wie oben.
  */
  const antragsJahr = urlaubsJahrVon(von, regel.jahresbeginn);
  const standZumAntrag = useMemo(
    () =>
      !profil
        ? stand
        : urlaubsStand(profil, antragsJahr, genehmigtePosten, regel, meineAnpassungen, spaeterer(heute, von)),
    [antragsJahr, profil, stand, genehmigtePosten, regel, meineAnpassungen, heute, von],
  );
  const restImAntragsjahr = standZumAntrag.rest;
  /** Was bis zum Beginn des Antrags noch verjährt — sonst passte „danach bleiben“ nicht zum Resturlaub oben. */
  const verjaehrtVorher = antragsJahr !== jahr ? standZumAntrag.verfallen : 0;

  /**
   * DER RESTURLAUB DER ANTRAGSTELLER — für die, die entscheiden.
   *
   * Ohne ihn genehmigt man blind: ob der Monteur noch drei oder dreissig Tage
   * hat, stand bisher nirgends auf dieser Seite. Gerechnet wird wie beim
   * Antragsteller selbst (`urlaubsStand`); lesen dürfen es die Genehmigenden
   * ohnehin — Profil und Urlaube der Belegschaft.
   */
  const [antragsteller, setAntragsteller] = useState<Record<string, AntragstellerStand>>(
    () => anfang?.antragsteller ?? {},
  );
  useEffect(() => {
    if (!user || !darfEntscheiden) return;
    const uids = [...new Set(offene.filter((v) => !istZa(v)).map((v) => v.userId))];
    if (uids.length === 0) return;
    let weg = false;
    void Promise.all(
      uids.map(async (uid) => {
        try {
          const [p, alle, anpassungen, hinweise] = await Promise.all([
            getUserByUid(user.companyId, uid),
            listZaehlendeVacations(user.companyId, uid),
            listAnpassungen(user.companyId, uid),
            listUrlaubHinweise(user.companyId, uid),
          ]);
          if (!p) return [uid, 'fehler'] as const;
          const ihreRegel = uebertragsRegel(urlaubsjahrDesBetriebs, p);
          const urlaube = await mitGebuchtenTeilen(alle, uid, ihreRegel);
          return [
            uid,
            {
              profil: p,
              genehmigt: urlaube.filter((v) => v.status === 'Genehmigt' && !istZa(v)),
              anpassungen,
              regel: mitHinweisen(ihreRegel, hinweise),
            },
          ] as const;
        } catch {
          return [uid, 'fehler'] as const;
        }
      }),
    ).then((paare) => {
      if (weg) return;
      const neu = Object.fromEntries(paare);
      setAntragsteller(neu);
      merken({ antragsteller: neu });
    });
    return () => {
      weg = true;
    };
  }, [user, darfEntscheiden, offene, merken, urlaubsjahrDesBetriebs]);

  /** Resturlaub vor und nach diesem Antrag, im Urlaubsjahr seines Beginns. */
  function restZeile(v: WithId<Vacation>) {
    const a = antragsteller[v.userId];
    /*
      NOCH NICHT GERECHNET: ein Platzhalter in der Form der Zeile. Die Daten
      je Antragsteller kommen einzeln und spät (mit vielen Anträgen Sekunden
      nach der Liste); bis dahin wuchs jede Zeile nachträglich um diese eine
      Zeile, und die Liste darunter rutschte (Messung 11.10.2026).
    */
    if (!a) {
      return (
        <span className="mt-1 block text-meta text-ink-muted">
          <Wert bereit={false} muster="Resturlaub: 00 Tage — nach Genehmigung 00 Tage">{null}</Wert>
        </span>
      );
    }
    if (a === 'fehler') {
      return (
        <span className="mt-1 block text-meta text-ink-muted">Resturlaub konnte nicht ermittelt werden.</span>
      );
    }
    const verteilen = (x: Vacation) =>
      antragNachUrlaubsjahr(x, a.profil, halbeTage, a.regel.jahresbeginn);
    const antragsjahr = urlaubsJahrVon(v.von, a.regel.jahresbeginn);
    const rest = urlaubsStand(a.profil, antragsjahr, a.genehmigt.flatMap(verteilen), a.regel, a.anpassungen, spaeterer(heute, v.von)).rest;
    /* Abgezogen wird, was von diesem Antrag in sein erstes Urlaubsjahr fällt. */
    const imJahr = verteilen(v)
      .filter((p) => urlaubsJahrVon(p.von, a.regel.jahresbeginn) === antragsjahr)
      .reduce((s, p) => s + p.tage, 0);
    const danach = rest - imJahr;
    return (
      <span className={`mt-1 block text-meta ${danach < 0 ? 'font-normal text-warning' : 'text-ink-muted'}`}>
        Resturlaub: {tageText(rest)} — nach Genehmigung {tageText(danach)}
        {danach < 0 ? ' (reicht nicht)' : ''}
      </span>
    );
  }

  /**
   * Wie das laufende Urlaubsjahr heisst.
   *
   * „In diesem Jahr" ist beim Kalenderjahr eindeutig und sonst nicht: wer im
   * März liest, sein Anspruch gelte für „dieses Jahr", denkt an 2027 — dabei
   * läuft bei einem Urlaubsjahr ab Juli noch das von 2026. Deshalb steht der
   * Zeitraum dann ausgeschrieben da. Beim Kalenderjahr bleibt der Satz, wie
   * er war; eine zusätzliche Angabe wäre dort nur Lärm.
   *
   * MIT DEM ARBEITSJAHR JE PERSON steht der letzte Tag da: jede Person hat
   * einen anderen, und „2026/27“ sagt ihn nicht.
   */
  const urlaubsjahr = urlaubsjahrZeitraum(jahr, regel.jahresbeginn);
  const jahresName = urlaubsjahr.kalenderjahr
    ? 'In diesem Jahr'
    : typeof regel.jahresbeginn === 'string'
      ? `Im Urlaubsjahr ${jahr}/${String((jahr + 1) % 100).padStart(2, '0')}`
      : `Im Urlaubsjahr bis ${datumAT(urlaubsjahr.bis)}`;

  const kommtDazu = anspruchstage(jahr, regel.jahresbeginn ?? '01-01').filter((t) => t > heute && t > urlaubsjahr.von);

  useEffect(() => {
    if (art !== 'Zeitausgleich' || !profil) return;
    let weg = false;
    setGuthaben('laedt');
    zeitguthabenLaden(profil, halbeTage)
      .then((g) => {
        if (!weg) setGuthaben(g);
      })
      .catch(() => {
        if (!weg) setGuthaben('fehler');
      });
    return () => {
      weg = true;
    };
  }, [art, profil, halbeTage]);

  /** Der Tag, an dem der stundenweise ZA liegt, muss ein Arbeitstag sein. */
  const zaTage = useMemo(
    () => (profil ? urlaubsTage(profil, von, zaStundenweise ? von : bis) : []),
    [profil, von, bis, zaStundenweise],
  );
  /** Was der Zeitausgleich an Zeitguthaben kostet, in Minuten — je Tag dessen Soll (M5). */
  const zaMin = zaStundenweise
    ? Math.max(0, spanne(zaVon, zaBis))
    : profil
      ? Math.round(zaTage.reduce((s, t) => s + tagesAnteil(t, halbeTage) * tagessollStunden(profil, t) * 60, 0))
      : 0;

  /**
   * Womit sich der gewählte Zeitraum überschneidet — schon in der Vorschau.
   *
   * Launch-Check (25.09.2026, M5): 21.–29.12. zeigte „6 Arbeitstage, danach
   * 10", obwohl ab dem 24. der Betriebsurlaub lag; erst das Absenden lehnte
   * ab. Ein Betriebsurlaub zählt, wenn diese Person nicht ausgenommen ist —
   * auch ohne Abbuchen: dann hat der Betrieb zu, und Urlaub an diesen Tagen
   * verbrauchte Anspruch für nichts.
   */
  const betriebsurlaubeFuerMich = useMemo(
    () => (user ? betriebsurlaube.filter((b) => !(b.ausgenommen ?? []).includes(user.uid)) : []),
    [user, betriebsurlaube],
  );

  const ueberschneidung = useMemo(() => {
    if (!user || art === 'Krank') return null;
    const bisTag = art === 'Zeitausgleich' && zaStundenweise ? von : bis;
    if (bisTag < von) return null;
    const zu = betriebsurlaube.find(
      (b) => b.von <= bisTag && b.bis >= von && !(b.ausgenommen ?? []).includes(user.uid),
    );
    if (zu) {
      return `Überschneidet sich mit dem Betriebsurlaub „${zu.bezeichnung}“ (${zeitraum(zu)}) — diese Tage sind schon geregelt. Bitte nur die Tage davor oder danach beantragen.`;
    }
    const antrag = zaehlende.find(
      (v) => (v.status === 'Beantragt' || v.status === 'Genehmigt') && v.von <= bisTag && v.bis >= von,
    );
    return antrag ? `Überschneidet sich mit einem Antrag vom ${zeitraum(antrag)} (${antrag.status}).` : null;
  }, [user, art, zaStundenweise, von, bis, betriebsurlaube, zaehlende]);

  /** Nach dem Absenden steht die Maske für den nächsten Antrag bereit. */
  /*
    „NEU …“ AM HANDY ALS BLATT VON UNTEN (U2, Durchsicht 15.11.2026). Vorher
    stand „Antrag stellen“ offen vor „Meine Anträge“, und die Liste rutschte
    eine Bildschirmhöhe nach unten. Jetzt zeigt die Seite am Handy zuerst den
    Bestand; „Antrag stellen“ im Seitenkopf öffnet das Formular als Blatt,
    nach dem Einreichen geht es zu. Ab dem Tablet steht es wie bisher daneben.
  */
  const amHandy = useAmHandy();
  const [neuOffen, setNeuOffen] = useState(false);
  const [betriebNeuOffen, setBetriebNeuOffen] = useState(false);
  /*
    EINE GEFÜLLTE HAUPTAKTION (D4-B16): hat man selbst zu entscheiden, ist es
    „Genehmigen“ bzw. „Bestätigen“ — der Weg zum eigenen Antrag bleibt
    gerahmt. Wartet nur der eigene Antrag auf jemand anderen, gibt es hier
    nichts zu entscheiden. Am Handy ist das Formular ein Blatt für sich, mit
    seiner eigenen Hauptaktion.
  */
  const [freiZuEntscheiden, setFreiZuEntscheiden] = useState<number | null>(null);
  const freiZahl = buero ? (freiZuEntscheiden ?? offeneFrei) : 0;
  const entscheidbar = darfEntscheiden ? offene.filter((v) => v.userId !== user?.uid || !andereEntscheiden) : [];
  const zuEntscheiden = wartet && (freiZahl > 0 || entscheidbar.length > 0);
  const leise = zuEntscheiden && !amHandy;
  /*
    GEFÜLLT NUR, WENN GENAU EINER WARTET (V11): drei gefüllte Knöpfe riefen
    gleich laut, und einer gefüllt unter drei gleichen Zeilen sah aus, als
    wäre nur dieser Antrag dran. Gleiche Zeilen tragen gleiche Knöpfe.
  */
  const einzigerAntrag = entscheidbar.length === 1 && freiZahl === 0 ? entscheidbar[0].id : undefined;
  function nachEinreichen() {
    formularLeeren();
    setNeuOffen(false);
  }

  function formularLeeren() {
    setNotiz('');
    setVon(todayStr());
    setBis(todayStr());
    setZeitraumGewaehlt(false);
    kennung.current = crypto.randomUUID();
  }

  function antragGescheitert(err: unknown) {
    setFormFehler(grundAus(err, 'Der Antrag konnte nicht eingereicht werden.'));
    // Ein früherer Versuch kam doch an, mit anderem Zeitraum: die Liste zeigt ihn gleich.
    if ((err as { code?: string }).code === 'SL409') void laden_();
  }

  async function beantragen(e: FormEvent) {
    e.preventDefault();
    if (!user || !profil) return;
    if (art === 'Krank') {
      await krankMelden();
      return;
    }
    if (art === 'Zeitausgleich') {
      await zaBeantragen();
      return;
    }
    if (tage.length === 0) {
      setFormFehler(
        bis < von
          ? 'Das Ende liegt vor dem Beginn.'
          : 'In diesem Zeitraum liegt kein Arbeitstag — da braucht es keinen Urlaub.',
      );
      return;
    }
    // Eine Überschneidung mit einem laufenden oder genehmigten Antrag ist fast
    // immer ein Versehen. Sie hier abzufangen ist freundlicher, als sie den
    // Genehmigenden finden zu lassen.
    if (ueberschneidung) {
      setFormFehler(ueberschneidung);
      return;
    }
    setSendet(true);
    setFormFehler(null);
    try {
      await createVacation(user.companyId, {
        userId: user.uid,
        userName: user.name,
        von,
        bis,
        tage: urlaubsWert,
        status: 'Beantragt',
        art: 'Urlaub',
        notiz: notiz.trim(),
      }, antragKennung());
      toast.success('Antrag eingereicht — bitte noch nichts fix buchen, bis er entschieden ist');
      nachEinreichen();
      await laden_();
    } catch (err) {
      antragGescheitert(err);
    } finally {
      setSendet(false);
    }
  }

  /**
   * Zeitausgleich beantragen — wie Urlaub, mit Stunden statt Tagen.
   *
   * Das Zeitguthaben wird GEZEIGT und mitgeschickt, aber nicht zur Sperre:
   * ob jemand ins Minus gehen darf, entscheidet der Genehmigende. Er sieht
   * die Zahl beim Antrag.
   */
  async function zaBeantragen() {
    if (!user || !profil) return;
    const bisTag = zaStundenweise ? von : bis;
    if (zaTage.length === 0) {
      setFormFehler(
        bisTag < von
          ? 'Das Ende liegt vor dem Beginn.'
          : 'In diesem Zeitraum liegt kein Arbeitstag — da braucht es keinen Zeitausgleich.',
      );
      return;
    }
    if (zaStundenweise && spanne(zaVon, zaBis) <= 0) {
      setFormFehler('„Frei bis“ muss nach „Frei von“ liegen.');
      return;
    }
    if (ueberschneidung) {
      setFormFehler(ueberschneidung);
      return;
    }
    setSendet(true);
    setFormFehler(null);
    try {
      await createVacation(user.companyId, {
        userId: user.uid,
        userName: user.name,
        von,
        bis: bisTag,
        tage: zaTage.length,
        status: 'Beantragt',
        art: 'Zeitausgleich',
        zaVon: zaStundenweise ? zaVon : null,
        zaBis: zaStundenweise ? zaBis : null,
        zaStunden: Math.round((zaMin / 60) * 100) / 100,
        saldoBeiAntrag:
          guthaben && typeof guthaben === 'object' && guthaben.hasConfig ? guthaben.saldoH : null,
        notiz: notiz.trim(),
      }, antragKennung());
      toast.success('Antrag auf Zeitausgleich eingereicht — bitte noch nichts fix buchen, bis er entschieden ist');
      nachEinreichen();
      await laden_();
    } catch (err) {
      antragGescheitert(err);
    } finally {
      setSendet(false);
    }
  }

  /**
   * Krank melden — ohne Genehmigung.
   *
   * Krank ist man; das beantragt niemand. Die Tage stehen sofort im
   * Zeitkonto, das Büro sieht die Meldung.
   */
  async function krankMelden() {
    if (!user) return;
    if (bis < von) {
      setFormFehler('Das Ende liegt vor dem Beginn.');
      return;
    }
    setSendet(true);
    setFormFehler(null);
    try {
      const r = await krankmeldungSpeichern({ von, bis, notiz: notiz.trim(), melderName: user.name });
      toast.success(`Krankmeldung eingetragen — ${ergebnisText(r)}. Gute Besserung!`);
      nachEinreichen();
      setEigeneKrank(await listEigeneKrankmeldungen(user.companyId, user.uid).catch(() => eigeneKrank));
    } catch (err) {
      setFormFehler(grundAus(err, 'Die Krankmeldung konnte nicht eingetragen werden.'));
    } finally {
      setSendet(false);
    }
  }

  /**
   * Entscheiden — der Server tut es, nicht der Browser.
   *
   * Die Genehmigung muss nachsehen, an welchen Tagen der Antragsteller schon
   * gebucht hat, und dann fremde Zeiteinträge schreiben. Beides darf ein
   * Genehmigender nicht selbst: Zeiteinträge tragen Kranken- und Urlaubstage
   * und damit Gesundheitsdaten nach Art. 9 DSGVO. Der Aufruf schickt deshalb
   * nur, WELCHER Antrag wie entschieden wird.
   */
  async function entscheiden(
    antrag: WithId<Vacation>,
    entscheidung: 'Genehmigt' | 'Abgelehnt' | 'Storniert',
    grund?: string,
  ) {
    if (!user) return;
    setArbeitet(antrag.id);
    setError(null);
    try {
      const data = await urlaubEntscheiden({
        vacationId: antrag.id,
        entscheidung,
        grund,
        entscheiderName: user.name,
      });
      if (entscheidung === 'Genehmigt') {
        /*
          „IM ZEITKONTO" NUR, WO ES EINES GIBT (Launch-Check, M4): eine
          Administration ohne Zeitkonto las hier trotzdem von einem. Eingetragen werden die Tage auch dort — als Beleg der
          Abwesenheit, der die Buchung an diesen Tagen sperrt.
        */
        const antragsteller = belegschaft.find((u) => u.uid === antrag.userId);
        const wohin = antragsteller && !fuehrtZeitkonto(antragsteller) ? '' : ' im Zeitkonto';
        toast.success(
          data.uebersprungen > 0
            ? `Genehmigt — ${data.angelegt} Tage eingetragen, ${data.uebersprungen} übersprungen (dort war schon gebucht)`
            : `Genehmigt — ${data.angelegt} ${data.angelegt === 1 ? 'Tag' : 'Tage'}${wohin} eingetragen`,
        );
      } else if (entscheidung === 'Abgelehnt') {
        toast.success('Antrag abgelehnt');
      } else {
        toast.success(
          `Urlaub zurückgenommen — ${data.entfernt} ${data.entfernt === 1 ? 'Tag' : 'Tage'} aus dem Zeitkonto entfernt`,
        );
      }
      await nachAenderung();
      /*
        DAS ABZEICHEN IM MENÜ ZÄHLT MIT. Ohne diese Zeile stünde nach der
        letzten Entscheidung weiter eine Zahl daneben, bis jemand die Seite
        wechselt — und ein Hinweis, der nach getaner Arbeit stehen bleibt,
        ist schlimmer als keiner: beim nächsten Mal glaubt man ihm nicht.
      */
      void postenNeuLaden();
    } catch (err) {
      setError(
        grundAus(
          err,
          entscheidung === 'Genehmigt'
            ? 'Die Genehmigung ist fehlgeschlagen.'
            : 'Die Entscheidung konnte nicht gespeichert werden.',
        ),
      );
    } finally {
      setArbeitet(null);
    }
  }

  /*
    DER GRUND KOMMT AUS EINEM DIALOG DER APP, nicht aus `window.prompt`.
    Der Browserdialog liess sich nicht gestalten, und wo er unterdrückt wird
    — in manchen eingebetteten Ansichten sofort — passierte beim Klick auf
    „Ablehnen" gar nichts: keine Meldung, der Antrag blieb offen (Prüflauf
    24.09.2026, F7).

    Pflichtgrund: eine Ablehnung ohne Begründung ist für den, der sie
    bekommt, nicht von Willkür zu unterscheiden. Der Server verlangt ihn
    ebenfalls — hier steht er nur früher.
  */
  function ablehnen(antrag: WithId<Vacation>) {
    setBegruendung('');
    setBegruenden({ antrag, art: 'Abgelehnt' });
  }

  function zuruecknehmen(antrag: WithId<Vacation>) {
    setBegruendung('');
    setBegruenden({ antrag, art: 'Storniert' });
  }

  async function begruendetEntscheiden() {
    if (!begruenden) return;
    if (begruendung.trim().length < 3) {
      // Geworfen, damit der Dialog offen bleibt und es selbst sagt.
      throw new Error('Bitte einen Grund angeben — mindestens drei Zeichen.');
    }
    const { antrag, art } = begruenden;
    setBegruenden(null);
    await entscheiden(antrag, art, begruendung.trim());
  }

  /**
   * Den eigenen, noch nicht entschiedenen Antrag zurückziehen.
   *
   * MIT RÜCKFRAGE, obwohl der Schaden klein ist. Der Knopf steht direkt neben
   * dem Antrag und heisst nicht danach, was er tut: er LÖSCHT ihn. Ein
   * Fehlgriff kostet zwar nur das erneute Eintippen, aber ein Löschknopf ohne
   * Rückfrage neben elf Löschknöpfen mit Rückfrage ist genau die Ausnahme,
   * auf die sich niemand einstellt.
   *
   * Betroffen ist ausschliesslich ein Antrag im Zustand „Beantragt". Ein
   * genehmigter wird nicht gelöscht, sondern über `zuruecknehmen`
   * zurückgenommen — dabei räumt der Server auch die erzeugten Urlaubstage
   * wieder aus dem Zeitkonto.
   */
  async function zurueckziehen(antrag: WithId<Vacation>) {
    setArbeitet(antrag.id);
    try {
      await deleteVacation(antrag.id);
      toast.success('Antrag zurückgezogen');
      await laden_();
    } catch (err) {
      setError(grundAus(err, 'Der Antrag konnte nicht zurückgezogen werden.'));
    } finally {
      setArbeitet(null);
      setZurueckzuziehen(null);
    }
  }

  if (!user) return null;

  /** Genehmigter Urlaub anderer im Zeitraum eines offenen Antrags. */
  function gleichzeitig(antrag: WithId<Vacation>): string[] {
    return umfeld === 'fehler' ? [] : gleichzeitigMit(antrag, umfeld);
  }

  /** Das Zeitguthaben beim ZA-Antrag — Zahl und Einschätzung. */
  function guthabenZeile() {
    if (guthaben === 'laedt' || guthaben === null) {
      return <span className="block text-meta">Zeitguthaben wird geladen …</span>;
    }
    if (guthaben === 'fehler') {
      return (
        <span className="block text-meta text-warning">
          Das Zeitguthaben konnte nicht geladen werden — der Antrag geht trotzdem.
        </span>
      );
    }
    if (!guthaben.hasConfig) {
      return (
        <span className="block text-meta">
          Für dieses Konto wird kein Zeitguthaben geführt — der Genehmigende entscheidet ohne Zahl.
        </span>
      );
    }
    const jetzt = Math.round(guthaben.saldoH * 60);
    const danach = jetzt - zaMin;
    if (jetzt > 0 && danach >= 0) {
      return (
        <span className="mt-1 flex flex-wrap items-center gap-2 text-meta">
          <Zustand stand="gut">Ausreichend Zeitguthaben</Zustand>
          <span>
            {guthabenText(jetzt)}, danach {guthabenText(danach)}
          </span>
        </span>
      );
    }
    return (
      <span className="mt-1 block text-meta font-normal text-warning" role="alert">
        {jetzt <= 0
          ? `Kein Zeitguthaben (${guthabenText(jetzt)}) — der Zeitausgleich ginge ins Minus.`
          : `Das Zeitguthaben (${guthabenText(jetzt)}) reicht nicht — danach stünden ${guthabenText(danach)}.`}{' '}
        Beantragen geht trotzdem; entschieden wird bei der Genehmigung.
      </span>
    );
  }

  /** Die Arbeitsliste der Genehmigenden — oben, wenn jemand wartet (siehe unten). */
  const offeneKarte = (
    <Card
      id="offene-antraege"
      className="zeit-liste"
      title="Offene Anträge" anzahl={offene.length}
      hint={
        <>
          Eine Genehmigung trägt die Tage sofort ins Zeitkonto ein — Urlaub mit vollem
          Tagessoll, Zeitausgleich ohne Ist (er geht vom Zeitguthaben ab). Deshalb erscheint
          beides weder als fehlende Zeit auf der Startseite noch als falsches Minus im Saldo.
          Tage, an denen bereits gebucht war, bleiben unangetastet, und eine Rücknahme entfernt
          nur die Tage, die durch die Genehmigung entstanden sind.
        </>
      }
      buendig
    >
      {offene.length > 0 && umfeld === 'fehler' && (
        <div className="px-4 py-3">
          <TeilFehler was="Der genehmigte Urlaub der anderen" onRetry={() => void laden_()} />
        </div>
      )}
      {offene.length > 0 && Array.isArray(umfeld) && umfeld.length >= GENEHMIGT_GRENZE && (
        <div className="px-4 py-3">
          <Hinweiszeile stufe="warn">
            <p>Mehr als {GENEHMIGT_GRENZE} genehmigte Anträge im Zeitraum — „Gleichzeitig im Urlaub“ kann unvollständig sein.</p>
          </Hinweiszeile>
        </div>
      )}
      {offene.length === 0 ? (
        <EmptyState>Kein Antrag wartet auf eine Entscheidung.</EmptyState>
      ) : (
        <List>
          {offene.map((v) => {
            const parallel = gleichzeitig(v);
            const saldoMin = v.saldoBeiAntrag != null ? Math.round(Number(v.saldoBeiAntrag) * 60) : null;
            const kostet = v.zaStunden != null ? Math.round(Number(v.zaStunden) * 60) : 0;
            return (
              <ListRow
                key={v.id}
                title={v.userName}
                subtitle={
                  <>
                    <AntragMass wert={<AntragWert v={v} />}>
                      {istZa(v) ? <AntragArt v={v} zeitraum={zeitraum(v)} /> : zeitraum(v)}
                    </AntragMass>
                    {v.notiz && <span className="mt-1 block">{v.notiz}</span>}
                    {!istZa(v) && restZeile(v)}
                    {/* V1: ist die Person im Zeitraum eingeteilt? Stundenweiser ZA lässt den Einsatz stehen. */}
                    {!v.zaVon && user && (
                      <EingeteiltHinweis companyId={user.companyId} an={planung.an} darfPlanen={planung.darfPlanen} uid={v.userId} von={v.von} bis={v.bis} />
                    )}
                    {/*
                      DAS ZEITGUTHABEN BEIM ANTRAG — die Zahl, nach der
                      beim Zeitausgleich entschieden wird.
                    */}
                    {istZa(v) && saldoMin !== null && (
                      <span
                        className={`mt-1 block text-meta ${
                          saldoMin - kostet < 0 ? 'font-normal text-warning' : 'text-ink-muted'
                        }`}
                      >
                        Zeitguthaben beim Antrag: {guthabenText(saldoMin)}
                        {saldoMin - kostet < 0 ? ' — reicht nicht' : ''}
                      </span>
                    )}
                    {/*
                      Wer sonst noch weg ist. Ohne diese Zeile wäre die
                      Entscheidung ein Blindflug — und der zweite Monteur
                      bekäme dieselbe Woche genehmigt.
                    */}
                    {parallel.length > 0 && (
                      <span className="mt-1 block text-meta text-warning">
                        Gleichzeitig im Urlaub: {parallel.join(', ')}
                      </span>
                    )}
                  </>
                }
              >
                {v.userId === user?.uid && andereEntscheiden ? (
                  <span className="text-meta text-ink-muted">Entscheidet jemand anderer</span>
                ) : (
                  <>
                    <Button
                      variant={v.id === einzigerAntrag ? 'primary' : 'secondary'}
                      loading={arbeitet === v.id}
                      onClick={() => entscheiden(v, 'Genehmigt')}
                    >
                      Genehmigen
                    </Button>
                    <Button
                      variant="ghost"
                      loading={arbeitet === v.id}
                      onClick={() => ablehnen(v)}
                    >
                      Ablehnen
                    </Button>
                  </>
                )}
              </ListRow>
            );
          })}
        </List>
      )}
    </Card>
  );

  /*
    DIE HANDGRIFFE AN EINEM EIGENEN ANTRAG — in der Zeile und im Seitenfenster
    dieselben, mit derselben Rückfrage. Aus dem Fenster heraus schliesst es
    sich zuerst: die Rückfrage gehört allein in den Vordergrund.
  */
  /**
   * Einen genehmigten Antrag zurücknehmen oder kürzen: wer entscheidet — den
   * eigenen nur, wenn sonst niemand darüber entscheidet (Vier-Augen).
   */
  function zuruecknehmbar(v: WithId<Vacation>) {
    return v.status === 'Genehmigt' && darfEntscheiden && !v.betriebsurlaubId
      && (v.userId !== user?.uid || !andereEntscheiden);
  }
  /** Kürzen geht, wo mehr als ein Tag genehmigt ist; den stundenweisen Zeitausgleich nimmt man ganz zurück. */
  function kuerzbar(v: WithId<Vacation>) {
    return zuruecknehmbar(v) && !v.zaVon && v.von < v.bis;
  }

  function antragsKnoepfe(v: WithId<Vacation>, ausFenster: boolean) {
    const davor = () => {
      if (ausFenster) setOffenerAntragId(null);
    };
    return (
      <>
        {v.status === 'Beantragt' && v.userId === user?.uid && (
          <Button
            variant={ausFenster ? 'secondary' : 'ghost'}
            loading={arbeitet === v.id}
            onClick={() => {
              davor();
              setZurueckzuziehen(v);
            }}
          >
            Zurückziehen
          </Button>
        )}
        {/*
          EIN BETRIEBSURLAUB WIRD NICHT FÜR EINE PERSON ZURÜCKGENOMMEN
          (Rückmeldung vom 29.09.2026). Beantragt hat ihn niemand, und
          einzeln storniert stünde die Person im Wochenplan weiter als
          „Betriebsurlaub" da. Wer arbeiten soll, wird beim Anlegen
          ausgenommen — geändert wird im Reiter „Betriebsurlaub".
        */}
        {/*
          DEN EIGENEN GENEHMIGTEN URLAUB NIMMT JEMAND ANDERER ZURÜCK (Befund
          09.11.2026) — wie beim Genehmigen; die Datenbank lehnt es sonst ab.
          Wer allein entscheidet, nimmt ihn weiter selbst zurück.
        */}
        {kuerzbar(v) && (
          <Button
            variant={ausFenster ? 'secondary' : 'ghost'}
            loading={arbeitet === v.id}
            onClick={() => {
              davor();
              setZuKuerzen(v);
            }}
          >
            Kürzen
          </Button>
        )}
        {zuruecknehmbar(v) && (
          <Button
            variant={ausFenster ? 'secondary' : 'ghost'}
            loading={arbeitet === v.id}
            onClick={() => {
              davor();
              zuruecknehmen(v);
            }}
          >
            Zurücknehmen
          </Button>
        )}
      </>
    );
  }
  const offenerAntrag = offenerAntragId
    ? eigene.find((v) => v.id === offenerAntragId)
      ?? (Array.isArray(genehmigt) ? genehmigt.find((v) => v.id === offenerAntragId) : undefined)
      ?? (geladenerAntrag?.id === offenerAntragId ? geladenerAntrag : null)
    : null;
  const fremderOffen = !!offenerAntrag && offenerAntrag.userId !== user.uid;
  const fensterKnoepfe =
    offenerAntrag && ((offenerAntrag.status === 'Beantragt' && offenerAntrag.userId === user.uid) || zuruecknehmbar(offenerAntrag));

  /** Genehmigt, noch nicht vorbei — die Zeile öffnet den Antrag mit Verlauf und Handgriffen (Z1). */
  const genehmigtKarte = darfEntscheiden ? (
    <Card
      id="genehmigt-offen"
      title="Genehmigt, noch nicht vorbei"
      // Gibt es mehr, als geladen ist, steht keine Zahl: die Ladegrenze läse sich wie die Gesamtzahl. „Weitere laden“ steht unter der Liste.
      anzahl={Array.isArray(genehmigt) && genehmigt.length < genehmigtGrenze ? genehmigt.length : null}
      hint="Genehmigter Urlaub und Zeitausgleich, der heute läuft oder noch kommt. Eine Zeile öffnet den Antrag: Kürzen (später weg, früher zurück, einen Tag streichen) oder ganz zurücknehmen, jeweils mit Grund — er steht im Verlauf des Antrags und geht an die Person. Ein gestrichener Tag mitten im Urlaub teilt den Antrag in zwei. Betriebsurlaub steht hier nicht; er wird im Reiter „Betriebsurlaub“ geändert."
      buendig
    >
      {genehmigt === 'laedt' ? (
        <div className="p-4"><SkeletonList rows={3} /></div>
      ) : genehmigt === 'fehler' ? (
        <div className="px-4 py-3">
          <TeilFehler was="Der genehmigte Urlaub" onRetry={() => setGenehmigtVersuch((n) => n + 1)} />
        </div>
      ) : genehmigt.length === 0 ? (
        <EmptyState>Kein genehmigter Urlaub steht an.</EmptyState>
      ) : (
        <>
          <List>
            {genehmigt.map((v) => {
              const laeuft = v.von <= heute && <Zustand stand="gut">Läuft</Zustand>;
              return (
              <ListRow
                key={v.id}
                title={<><span>{v.userName}</span><span className="sr-only"> – Antrag öffnen</span></>}
                onOeffnen={() => setOffenerAntragId(v.id)}
                ausgewaehlt={offenerAntragId === v.id}
                subtitle={
                  <>
                    <AntragMass wert={amHandy && <AntragWert v={v} />}>
                      <AntragArt v={v} zeitraum={zeitraum(v)} />
                    </AntragMass>
                    {/* Am Handy steht „Läuft“ unter dem Namen: daneben brach er um, und die Zahl darunter rückte vom Rand. */}
                    {amHandy && laeuft && <span className="block">{laeuft}</span>}
                    {(v.aenderungen?.length ?? 0) > 0 && (
                      <span className="mt-1 block text-meta text-ink-muted">gekürzt</span>
                    )}
                  </>
                }
              >
                {!amHandy && <AntragStand wert={<AntragWert v={v} />}>{laeuft}</AntragStand>}
              </ListRow>
              );
            })}
          </List>
          {genehmigt.length >= genehmigtGrenze && (
            <button type="button" className="mehr-laden" onClick={() => setGenehmigtGrenze((n) => n + GENEHMIGT_JE_SEITE)}>
              Weitere laden
            </button>
          )}
        </>
      )}
    </Card>
  ) : null;

  const verjaehrtKarte = darfEntscheiden ? <VerjaehrtBaldKarte companyId={user.companyId} belegschaft={belegschaft} hin={zumVerjaehrten} /> : null;

  const REITER: { key: Reiter; label: string }[] = [
    { key: 'antraege', label: 'Anträge' },
    { key: 'krank', label: 'Krankenstände' },
    { key: 'betrieb', label: 'Betriebsurlaub' },
  ];

  return (
    <div className="space-y-3 lg:space-y-5">
      {/*
        DER EIGENE RESTURLAUB steht im Seitenkopf (E24): das ist die Frage, mit
        der man diese Seite öffnet. Wie er zustande kommt (Übertrag,
        Anfangsbestand, verfallene Tage), steht beim Antrag darunter. Er steht
        auf jedem Reiter — verschwände er, spränge die Reiterleiste.
      */}
      <PageHeader
        title="Urlaub"
        subtitle="Urlaub, Zeitausgleich, Sonderurlaub und Krankmeldung"
        hilfe="„Beantragt“ zählt die Tage aus deinen Anträgen, über die noch nicht entschieden ist. Bitte nichts fix buchen, bis ein Antrag genehmigt ist."
        action={amHandy && ersterStand && (!buero || reiter === 'antraege') ? (
          <Button variant={zuEntscheiden ? 'secondary' : 'primary'} onClick={() => setNeuOffen(true)}>Antrag stellen</Button>
        ) : amHandy && buero && reiter === 'betrieb' ? (
          <Button onClick={() => setBetriebNeuOffen(true)}>Betriebsurlaub anlegen</Button>
        ) : undefined}
        stand={!ersterStand ? (
          <SkeletonMetrics count={1} />
        ) : profil && fuehrtZeitkonto(profil) ? (
          <MetricRow>
            <Metric
              label="Resturlaub"
              value={tageText(stand.rest)}
              tone={stand.rest < 0 ? 'warning' : 'brand'}
              hint={`${tageZahl(genommen)} von ${tageZahl(anspruch)} genehmigt`}
            />
            {beantragt > 0 && <Metric label="Beantragt" value={tageText(beantragt)} />}
          </MetricRow>
        ) : undefined}
      />

      {/*
        DIE BÜRO-REITER nur für Buchhaltung und Spitze: Krankenstände sind
        Gesundheitsdaten, und den Betrieb zusperren ist deren Sache. Alle
        anderen sehen die Seite wie bisher, ohne Reiterleiste.
      */}
      {buero && (
        // Ein Umschalter, keine zweite Reiterleiste: über ihm stehen schon die Reiter des Bereichs.
        <Segmente name="Ansicht" werte={REITER.map((r) => ({ wert: r.key, text: r.label }))} wert={reiter} onChange={setReiter} />
      )}

      {buero && reiter === 'krank' && <KrankenstaendeReiter companyId={user.companyId} meinName={user.name} planung={planung} vorwahl={krankVorwahl} />}
      {buero && reiter === 'betrieb' && <BetriebsurlaubReiter companyId={user.companyId} meinName={user.name} neuOffen={betriebNeuOffen} onNeuOffen={setBetriebNeuOffen} />}

      {(!buero || reiter === 'antraege') && (
      <>
      {error && <ErrorState message={error} />}

      {/*
        OHNE ZEITKONTO KEIN RESTURLAUB (Testbericht 30.09.2026, G13):
        Administration und Geschäftsführung, wenn es in ihrer Akte aus ist
        (`fuehrtZeitkonto`). Vorher stand bei ihnen trotzdem ein Resturlaub, gerechnet aus der Vorgabe von 25 Tagen.
      */}
      {/*
        ALLES OBEN ERST MIT SEINEN DATEN (Analyse 10.10.2026): Resturlaub,
        offene Anträge und das Formular erschienen nacheinander — das
        Formular rutschte nach unten, und darin stand kurz „genehmigt: 0 von
        25 Tagen“. Ohne Stammdatenblatt zählt es ohnehin keine Arbeitstage.
      */}
      {!ersterStand ? (
        <SkeletonList rows={6} />
      ) : (<>
      {profil && !fuehrtZeitkonto(profil) && (
        <Hinweiszeile>
          <p>Für dich führt Senklot kein Zeitkonto — deshalb steht hier kein Resturlaub.</p>
        </Hinweiszeile>
      )}

      {profil && fuehrtZeitkonto(profil) && <UrlaubHinweise hinweise={meineHinweise} company={company} onGelesen={laden_} />}

      {/*
        WARTET JEMAND, STEHT DAS OBEN (Analyse 03.10.2026, Paket 2). Wer
        entscheidet, fand die offenen Anträge erst unter dem eigenen
        Antragsformular. Gibt es keine, bleibt die Reihenfolge, wie sie war.
        Erst nach dem Laden gezeigt: sonst sprang die Karte von unten nach
        oben, sobald die Anträge da waren.
      */}
      {/*
        ALLES WARTENDE ZUSAMMEN (D4-C5, Paket 19): Urlaub, Sonderurlaub und
        Arztbesuch untereinander, daneben (am Handy danach) der Kalender und
        das Genehmigte.
        Vorher stand der Sonderurlaub erst nach Kalender und Genehmigtem.
      */}
      {wartet && (
        <div className="zeit-raster">
          <div id="wartende-antraege" className="zeit-spalte zeit-spalte-wartend">
            {darfEntscheiden && offene.length > 0 && offeneKarte}
            {buero && offeneFrei > 0 && <FreistellungenBestaetigen user={user} company={company} onWartend={setFreiZuEntscheiden} leise={entscheidbar.length > 0} />}
          </div>
          {darfEntscheiden && (
            <div className="zeit-spalte">
              <UrlaubMonat companyId={user.companyId} ersterTag={offene[0]?.von} />
              {genehmigtKarte}
              {verjaehrtKarte}
            </div>
          )}
        </div>
      )}

      {/*
        ANTRAG LINKS, DIE EIGENEN ANTRÄGE DANEBEN, wo beide Platz haben
        (lot-zeit.css) — wer gerade beantragt hat, sieht den neuen Antrag
        gleich neben dem Formular. Am Handy und Tablet untereinander.
      */}
      <div className="zeit-raster">
      <NeuFormular className="zeit-formularkarte" titel={art === 'Krank' ? 'Krank melden' : 'Antrag stellen'} offen={neuOffen} onSchliessen={() => { setNeuOffen(false); setFormFehler(null); }}>
        {/*
          DIE ART STEHT VOR DEM FORMULAR: Sonderurlaub, Pflegefreistellung und
          unbezahlter Urlaub haben ein eigenes (`FreistellungFormular`), mit
          ihren Feldern und ihrem eigenen Weg in die Datenbank.
        */}
        <div className="mb-4">
          <SelectField
            id="uart"
            label="Art"
            value={art}
            onChange={(e) => {
              setArt(e.target.value as Art);
              setFormFehler(null);
              /*
                NEUE ART, LEERE DATEN (Runde 3, G16). Die Tage eines
                Urlaubsantrags passen selten zu einer Krankmeldung oder
                Pflegefreistellung; stehen sie noch da, schickt man sie
                ungesehen mit ab.
              */
              formularLeeren();
            }}
          >
            <option value="Urlaub">Urlaub</option>
            <option value="Zeitausgleich">Zeitausgleich</option>
            <option value="arztbesuch">Arztbesuch</option>
            <option value="dienstverhinderung">Sonderurlaub (Hochzeit, Todesfall, Umzug …)</option>
            <option value="pflegefreistellung">Pflegefreistellung</option>
            <option value="unbezahlt">Unbezahlter Urlaub</option>
            <option value="Krank">Krankmeldung</option>
          </SelectField>
        </div>
        {/*
          KOMMENDER BETRIEBSURLAUB steht hier, wo jemand seinen Urlaub plant —
          sonst beantragt er Tage, die ohnehin zu sind.

          NUR BEI URLAUB UND ZEITAUSGLEICH (Testbericht Runde 5, G12): nur
          diese beiden prüfen gegen den Betriebsurlaub (`ueberschneidung`).
          Bei Krankmeldung oder Pflegefreistellung führte „wird vom Urlaub
          abgebucht“ in die Irre. Und nicht für jemanden, der vom
          Betriebsurlaub ausgenommen ist — bei ihm bucht die Datenbank nichts ab.
        */}
        {(art === 'Urlaub' || art === 'Zeitausgleich') && betriebsurlaubeFuerMich.length > 0 && (
          <div className="mb-4">
            <Hinweiszeile>
              <p>
                {betriebsurlaubeFuerMich.map((b) => (
                  <span key={b.id} className="block">
                    <strong>{b.bezeichnung}</strong> {zeitraum(b)}
                    {b.urlaubAbbuchen ? ' — wird vom Urlaub abgebucht' : ''}
                  </span>
                ))}
              </p>
            </Hinweiszeile>
          </div>
        )}
        {art === 'arztbesuch' ? (
          <ArztbesuchFormular
            user={user}
            company={company}
            eigene={eigeneFrei}
            leise={leise}
            onGestellt={() => {
              setNeuOffen(false);
              void listEigeneFreistellungen(user.companyId, user.uid).then(setEigeneFrei).catch(() => undefined);
            }}
          />
        ) : istFreistellung(art) ? (
          <FreistellungFormular
            // Eigener Schlüssel je Art: der Wechsel beginnt mit leeren Feldern (G16).
            key={art}
            art={art}
            user={user}
            profil={profil}
            company={company}
            eigene={eigeneFrei}
            leise={leise}
            onGestellt={() => {
              setNeuOffen(false);
              void listEigeneFreistellungen(user.companyId, user.uid).then(setEigeneFrei).catch(() => undefined);
            }}
          />
        ) : (
        <form onSubmit={beantragen} className="space-y-4">

          {art === 'Zeitausgleich' && (
            <Schalter
              id="uzastunden"
              label="Nur einige Stunden (an einem Tag)"
              an={zaStundenweise}
              onChange={(wert) => setZaStundenweise(wert)}
            />
          )}

          <FormGrid>
            <InputField
              id="uvon"
              label={art === 'Krank' ? 'Krank ab' : art === 'Zeitausgleich' && zaStundenweise ? 'Tag' : 'Von'}
              type="date"
              value={von}
              onChange={(e) => {
                setVon(e.target.value);
                setZeitraumGewaehlt(true);
                // Das Ende mitziehen, solange es davor läge — sonst steht dort
                // ein Zeitraum, den niemand so gemeint hat.
                if (bis < e.target.value) setBis(e.target.value);
              }}
              required
              pflicht
            />
            {!(art === 'Zeitausgleich' && zaStundenweise) && (
              <InputField
                id="ubis"
                label={art === 'Krank' ? 'Voraussichtlich bis' : 'Bis (einschließlich)'}
                type="date"
                value={bis}
                min={von}
                onChange={(e) => {
                  setBis(e.target.value);
                  setZeitraumGewaehlt(true);
                }}
                required
                pflicht
              />
            )}
          </FormGrid>
          {art === 'Zeitausgleich' && zaStundenweise && (
            <FormGrid>
              <InputField
                id="uzavon"
                label="Frei von"
                type="time"
                value={zaVon}
                onChange={(e) => setZaVon(e.target.value)}
                required
                pflicht
              />
              <InputField
                id="uzabis"
                label="Frei bis"
                type="time"
                value={zaBis}
                onChange={(e) => setZaBis(e.target.value)}
                required
                pflicht
              />
            </FormGrid>
          )}
          <InputField
            id="unotiz"
            label={art === 'Krank' ? 'Anmerkung (freiwillig, keine Diagnose)' : 'Anmerkung (freiwillig)'}
            value={notiz}
            onChange={(e) => setNotiz(e.target.value)}
          />

          {/*
            Die ZAHL bleibt sichtbar — sie ändert sich mit jeder Eingabe und
            ist der eigentliche Inhalt dieses Kastens. Warum sie so
            zustandekommt, steht hinter dem „i": das ist einmal interessant
            und danach nur noch lang.
          */}
          {art === 'Urlaub' && (
          // Die Rechnung als ruhiger Text unter den Feldern, kein getönter Kasten.
          <div className="flex flex-wrap items-center text-meta text-ink-muted [&_strong]:text-ink-deep">
            {zeitraumGewaehlt && ueberschneidung && (
              <div className="basis-full">
                <Hinweiszeile stufe="warn">
                  <p>{ueberschneidung}</p>
                </Hinweiszeile>
              </div>
            )}
            {zeitraumGewaehlt && !ueberschneidung && (
              <>
                <strong>
                  {tage.length} {tage.length === 1 ? 'Arbeitstag' : 'Arbeitstage'}
                </strong>
                <span className="ml-1">
                  in diesem Zeitraum
                  {urlaubsWert !== tage.length && `, als Urlaub ${tageText(urlaubsWert)}`}
                </span>
                {ohneKonto ? (
                  <span>.</span>
                ) : (
                  <span className="ml-1">
                    — danach bleiben {tageText(restImAntragsjahr - urlaubsWert)}
                    {antragsJahr !== jahr ? ` im Urlaubsjahr ${antragsJahr}` : ''}
                    {verjaehrtVorher > 0 ? `; ${tageText(verjaehrtVorher)} aus früheren Jahren ${verjaehrtVorher === 1 ? 'ist' : 'sind'} dann verjährt` : ''}.
                  </span>
                )}
                <InfoHint about="Arbeitstage">
                  Gezählt werden nur die Tage, an denen dieser Mitarbeiter ohnehin arbeiten würde.
                  Wochenenden, gesetzliche Feiertage und freie Wochentage bei Teilzeit fallen heraus:
                  Wer eine Woche mit Feiertag nimmt, verbraucht vier Tage, nicht fünf.
                  {halbeTage &&
                    ' Der 24. und der 31. Dezember zählen nach dem Kollektivvertrag je einen halben Urlaubstag.'}
                </InfoHint>
              </>
            )}
            {/*
              OHNE ZEITKONTO KEINE RECHNUNG GEGEN DEN ANSPRUCH (Runde 3, G10).
              Oben steht „kein Resturlaub“; darunter stand trotzdem „In diesem
              Jahr genehmigt: 4 von 25 Tagen“ — gerechnet aus der Vorgabe, die
              für diese Person gar nicht gilt. Ebenso „danach bleiben …“.
            */}
            {!ohneKonto && (
            <span className={`block basis-full text-meta ${zeitraumGewaehlt ? 'mt-1' : ''}`}>
              {/*
                DIE URLAUBSTAGE ALS MASSLINIE (Planlinie B2) statt des Satzes
                „genehmigt: 5 von 25 Tagen“: genehmigt gegen den Anspruch, mit
                beiden Zahlen an der Linie; der Satz bleibt als Name für die
                Vorlesehilfe. Ohne Anspruch gibt es keine Grenze und damit
                keine Linie — dann bleibt der Satz.
              */}
              {anspruch > 0 ? (
                <MasslinieZeile name={stand.ausAnfangsbestand
                  ? <>{jahresName} <InfoHint about="Restanspruch">Der Anspruch ist der Restanspruch beim Umstieg.</InfoHint></>
                  : jahresName}>
                  <Masslinie
                    ist={genommen}
                    soll={anspruch}
                    istText={`${tageText(genommen)} genehmigt`}
                    // Im Umstiegsjahr sind es die mitgebrachten Tage, nicht der Jahresanspruch — das sagt schon die Marke.
                    sollText={`${stand.ausAnfangsbestand ? 'Restanspruch' : 'Anspruch'} ${tageZahl(anspruch)}`}
                    ueberText={`+${tageZahl(genommen - anspruch)}`}
                    name={`${jahresName} genehmigt: ${tageZahl(genommen)} von ${tageZahl(anspruch)} Tagen`}
                  />
                </MasslinieZeile>
              ) : (
                <>
                  {jahresName} genehmigt: <span>{tageZahl(genommen)}</span> von{' '}
                  <span>{tageZahl(anspruch)}</span> Tagen
                </>
              )}
              {/* Eine richtige Zahl mit falscher Erklärung ist auch eine
                  falsche Auskunft: „von 25" stimmt weder im Umstiegsjahr
                  (dort sind es die mitgebrachten Tage) noch dort, wo ein
                  Übertrag aus dem Vorjahr dabei ist. Im Umstiegsjahr sagt es
                  die Marke der Linie („Restanspruch 20“), ein Übertrag steht
                  als eigener Satz darunter, ohne Linie als Nachsatz. */}
              {stand.ausAnfangsbestand
                ? anspruch > 0 ? null : ' (Restanspruch beim Umstieg).'
                : stand.uebertrag > 0
                  ? `${anspruch > 0 ? 'Davon' : ', davon'} ${tageZahl(stand.uebertrag)} aus ${
                      stand.jahrgaenge[0].jahr < jahr - 1 ? 'früheren Urlaubsjahren' : 'dem vorigen Urlaubsjahr'}.`
                  : anspruch > 0 ? null : '.'}
              {nichtVerjaehrt(stand, jahr).map((g) => (
                <span key={g.jahr} className="mt-1 block">
                  {tageWort(g.offen)} aus {g.jahr}: nicht verjährt, weil kein rechtzeitiger Hinweis festgehalten ist.
                </span>
              ))}
              {/* Im Umstellungsjahr entsteht ein zweiter Anspruch (Z-11) — angekündigt, sonst käme er unerklärt dazu. */}
              {kommtDazu.map((tag) => (
                <span key={tag} className="mt-1 block">Am {datumAT(tag)} kommen {tageWort(profil ? urlaubsanspruchIm(profil, jahr) : 0)} dazu.</span>
              ))}
              {/* Verjährte Tage werden GENANNT. Sie lautlos abzuziehen wäre
                  genau die Sorte Zahl, über die sich jemand später beschwert
                  — und dann ist es ein Streit statt einer Auskunft. */}
              {stand.verfallen > 0 && (
                <span className="mt-1 block">
                  {/* Mit Komma: seit den halben Dezembertagen kann es „2,5“ sein (Runde 3, G1). */}
                  <span>{tageZahl(stand.verfallen)}</span>
                  {stand.verfallen === 1 ? ' Tag ist' : ' Tage sind'} mit {urlaubsjahr.kalenderjahr ? 'Jahresbeginn' : 'Beginn dieses Urlaubsjahres'} verjährt.
                </span>
              )}
              {stand.angepasst !== 0 && (
                <span className="mt-1 flex flex-wrap items-center">
                  <span>Davon angepasst: {vorzeichenTage(stand.angepasst)}</span>
                  <InfoHint about="Angepasster Urlaubsanspruch">
                    {meineAnpassungen
                      .filter((x) => x.urlaubsjahr === jahr)
                      .map((x) => `${vorzeichenTage(x.tage)}: ${x.grund}`)
                      .join('; ')}
                  </InfoHint>
                </span>
              )}
            </span>
            )}
          </div>
          )}

          {art === 'Zeitausgleich' && (
            <div className="flex flex-wrap items-center text-meta text-ink-muted [&_strong]:text-ink-deep">
              <strong>{fmtDauer(zaMin)}</strong>
              <span className="ml-1">
                Zeitausgleich
                {zaStundenweise
                  ? ''
                  : ` (${zaTage.length} ${zaTage.length === 1 ? 'Arbeitstag' : 'Arbeitstage'})`}
                .
              </span>
              <InfoHint about="Zeitausgleich">
                Zeitausgleich geht vom Zeitguthaben (Überstunden), nicht vom Urlaub. Ein ganzer Tag
                kostet das Tagessoll, stundenweise genau die freien Stunden. Nach der Genehmigung
                steht er im Zeitkonto und im Wochenplan.
              </InfoHint>
              <span className="basis-full">{guthabenZeile()}</span>
              {zeitraumGewaehlt && ueberschneidung && (
                <div className="mt-1 basis-full">
                  <Hinweiszeile stufe="warn">
                    <p>{ueberschneidung}</p>
                  </Hinweiszeile>
                </div>
              )}
            </div>
          )}

          {/* Ein Satz; die ganze Erklärung hinter dem „i“ (Regel 9). */}
          {art === 'Krank' && (
            <p className="flex flex-wrap items-center gap-x-1 text-meta text-ink-muted">
              Keine Genehmigung nötig — die Tage stehen sofort im Zeitkonto.
              <InfoHint about="Krankmeldung">
                Eine Krankmeldung braucht keine Genehmigung: die Tage stehen sofort als „Krank“ im
                Zeitkonto, und das Büro sieht die Meldung. Arbeit am ersten Tag bleibt stehen,
                „Krank“ füllt den Rest des Tages auf. Ist das Ende noch offen, das
                voraussichtliche eintragen — ändern geht jederzeit.
              </InfoHint>
            </p>
          )}

          <Pflichthinweis />

          {formFehler && <ErrorState message={formFehler} />}

          <Fensteraktionen
            fest
            about="Antrag stellen"
            haupt={
              <Button
                type="submit"
                variant={leise ? 'secondary' : 'primary'}
                loading={sendet}
                disabled={
                  art === 'Urlaub' ? tage.length === 0 : art === 'Zeitausgleich' ? zaTage.length === 0 : false
                }
              >
                {art === 'Krank' ? 'Krank melden' : 'Antrag einreichen'}
              </Button>
            }
          />
        </form>
        )}
      </NeuFormular>

      <div className="zeit-spalte">
      {/* Bündig: die Anträge sind Zeilen von Kante zu Kante (Designlinie „Fassung 3"). */}
      <Card title="Meine Anträge" buendig>
        {/* Kein Platzhalter beim Nachladen: der Stand davor bleibt stehen, bis der neue da ist. */}
        {eigene.length === 0 ? (
          <EmptyState>Noch kein Antrag gestellt.</EmptyState>
        ) : (
          <List>
            {eigene.map((v) => (
              <ListRow
                key={v.id}
                title={
                  <>
                    <AntragZeitraum>{zeitraum(v)}</AntragZeitraum>
                    {/* Die Zeile öffnet den Antrag mit seinem Verlauf (Seitenfenster). */}
                    <span className="sr-only"> – Verlauf anzeigen</span>
                  </>
                }
                onOeffnen={() => setOffenerAntragId(v.id)}
                ausgewaehlt={offenerAntragId === v.id}
                subtitle={
                  <>
                    <span className="block"><AntragArt v={v} /></span>
                    {v.notiz && <span className="block">{v.notiz}</span>}
                    {/*
                      Wer entschieden hat und warum. „Abgelehnt" allein ist
                      keine Auskunft, sondern eine Kränkung.
                    */}
                    {v.betriebsurlaubId && v.status === 'Genehmigt' ? (
                      <span className="mt-1 block text-meta text-ink-muted">
                        <Angaben teile={['Betriebsurlaub', v.entschiedenVonName && `eingetragen von ${v.entschiedenVonName}`]} />
                      </span>
                    ) : (
                      v.entschiedenVonName && (
                        <span className="mt-1 block text-meta text-ink-muted">
                          {v.status} von {v.entschiedenVonName}
                          {v.grund ? ` — ${v.grund}` : ''}
                        </span>
                      )
                    )}
                  </>
                }
              >
                <AntragKnoepfe>{antragsKnoepfe(v, false)}</AntragKnoepfe>
                <AntragStand wert={<AntragWert v={v} />}><Zustand stand={STAND[v.status]}>{v.status}</Zustand></AntragStand>
              </ListRow>
            ))}
          </List>
        )}
        {eigene.length >= meineGrenze && (
          <button type="button" className="mehr-laden" onClick={() => setMeineGrenze((n) => n + MEINE_JE_SEITE)}>
            Weitere laden
          </button>
        )}
      </Card>

      {eigeneFrei.length > 0 && (
        <Card title={eigeneFrei.some(istArztbesuch) ? 'Sonderurlaub und Arztbesuche' : 'Mein Sonderurlaub'} buendig>
          <FreistellungListe
            antraege={eigeneFrei}
            companyId={user.companyId}
            uid={user.uid}
            anlaesse={company?.freistellungAnlaesse}
            onGeaendert={() =>
              void listEigeneFreistellungen(user.companyId, user.uid).then(setEigeneFrei).catch(() => undefined)
            }
          />
        </Card>
      )}

      {eigeneKrank.length > 0 && (
        <Card title="Meine Krankmeldungen">
          <KrankmeldungListe
            meldungen={eigeneKrank}
            mitNamen={false}
            buero={!!user && canEditTime(user.role)}
            meinName={user.name}
            onGeaendert={() =>
              void listEigeneKrankmeldungen(user.companyId, user.uid)
                .then(setEigeneKrank)
                .catch(() => undefined)
            }
          />
        </Card>
      )}
      </div>
      </div>
      </>)}

      {/*
        OHNE OFFENE ANTRÄGE stehen die Arbeitslisten der Genehmigenden nach den
        eigenen — dort sagen sie „Kein Antrag wartet“. Vorher standen sie
        zwischen Formular und „Meine Anträge“; neben dem Formular gehört aber,
        was man selbst gerade beantragt hat. Wartet etwas, stehen sie oben.
      */}
      {darfEntscheiden && kartenBereit && offene.length === 0 && (wartet ? offeneKarte : (
        <div className="zeit-raster">
          {offeneKarte}
          <UrlaubMonat companyId={user.companyId} className="zeit-liste" />
        </div>
      ))}
      {kartenBereit && !wartet && genehmigtKarte}
      {kartenBereit && !wartet && verjaehrtKarte}
      {buero && kartenBereit && offeneFrei === 0 && (
        <FreistellungenBestaetigen user={user} company={company} />
      )}

      <UrlaubsantragFenster
        antrag={offenerAntrag}
        // Die Anmerkung steht im Verlauf beim Antrag, nicht doppelt im Kopf.
        umfang={offenerAntrag && <Angaben teile={[fremderOffen && offenerAntrag.userName, umfang(offenerAntrag)]} />}
        stand={offenerAntrag && <Zustand stand={STAND[offenerAntrag.status]}>{offenerAntrag.status}</Zustand>}
        onClose={() => setOffenerAntragId(null)}
      >
        {offenerAntrag && fensterKnoepfe ? antragsKnoepfe(offenerAntrag, true) : null}
      </UrlaubsantragFenster>

      {begruenden && (
        <ConfirmDialog
          open
          title={
            begruenden.art === 'Abgelehnt'
              ? `Antrag von ${begruenden.antrag.userName} ablehnen?`
              : `Urlaub von ${begruenden.antrag.userName} zurücknehmen?`
          }
          message={
            begruenden.art === 'Abgelehnt'
              ? `${zeitraum(begruenden.antrag)} — der Grund geht an ${begruenden.antrag.userName}.`
              : `${zeitraum(begruenden.antrag)} — die Tage verschwinden aus dem Zeitkonto; der Grund geht an ${begruenden.antrag.userName}.`
          }
          confirmLabel={begruenden.art === 'Abgelehnt' ? 'Ablehnen' : 'Zurücknehmen'}
          onConfirm={begruendetEntscheiden}
          onCancel={() => setBegruenden(null)}
        >
          <InputField
            id="entscheid-grund"
            label="Grund"
            pflicht
            value={begruendung}
            onChange={(e) => setBegruendung(e.target.value)}
          />
        </ConfirmDialog>
      )}

      {zuKuerzen && (
        <KuerzenDialog
          antrag={zuKuerzen}
          entscheiderName={user.name}
          onCancel={() => setZuKuerzen(null)}
          onFertig={() => {
            setZuKuerzen(null);
            void nachAenderung();
          }}
        />
      )}

      {zurueckzuziehen && (
        <ConfirmDialog
          open
          title="Antrag zurückziehen?"
          confirmLabel="Zurückziehen"
          onConfirm={() => zurueckziehen(zurueckzuziehen)}
          onCancel={() => setZurueckzuziehen(null)}
        >
          <p>
            {zeitraum(zurueckzuziehen)} — der Antrag wird gelöscht und
            verschwindet aus der Liste der offenen Anträge. Ein neuer Antrag
            für denselben Zeitraum ist jederzeit möglich.
          </p>
        </ConfirmDialog>
      )}
      </>
      )}
    </div>
  );
}
