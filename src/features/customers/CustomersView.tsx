import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import { useSearchParams } from 'react-router-dom';
import { useNeuAusAdresse } from '@/lib/useNeuAusAdresse';
import { schluessel as speicherSchluessel, useGemerkt } from '@/lib/zwischenspeicher';
import BottomSheet from '@/components/BottomSheet';
import Fensteraktionen from '@/components/Fensteraktionen';
import InfoHint from '@/components/InfoHint';
import { Listenleiste, MehrAnzeigen, Segmente, WeitereAngaben } from '@/components/LotBausteine';
import { useAuth } from '@/app/AuthContext';
import {
  searchCustomers,
  kundenAdressePruefen,
  kundenOhneKundenart,
  kundenZuPruefenAnzahl,
  naechsteKundennummer,
  createCustomer,
  listCustomersByIds,
  updateCustomer,
  deleteCustomer,
  assignProjectToCustomer,
  type NewCustomer,
} from '@/lib/db/customers';
import { listRecentProjects } from '@/lib/db/projects';
import { darfKundenPflegen, isGF } from '@/lib/permissions';
import type { Customer, Project } from '@/types';
import type { WithId } from '@/lib/db/core';
import Card from '@/components/Card';
import Button from '@/components/Button';
import RowMenu from '@/components/RowMenu';
import { Marke, Warnung } from '@/components/Badge';
import PageHeader from '@/components/PageHeader';
import { Hinweislinie } from '@/components/Planlinie';
import Nachladen from '@/components/Nachladen';
import ConfirmDialog from '@/components/ConfirmDialog';
import { InputField, FormGrid, Pflichthinweis } from '@/components/Field';
import AdressteileFelder from '@/components/AdressteileFelder';
import { List, ListRow } from '@/components/ListRow';
import { AdresseLink, TelefonLink } from '@/components/Kontakt';
import { useToast } from '@/components/Toast';
import { ErrorState, EmptyState, LoadingState, SkeletonList } from '@/components/States';
import KundenImport, { type KundenImportGriff } from './KundenImport';
import KundenartUidFelder from '@/components/KundenartUidFelder';
import { uidSperrt } from '@/lib/uid';
import { konditionenEntwurf, konditionenFehler, konditionenTexte } from '@/lib/kundenKonditionen';
import KonditionenFelder from './KonditionenFelder';
import { KUNDE_GRUPPEN, KUNDE_NAMEN, kundeAenderung, kundeAlsEntwurf } from './kundenEntwurf';
import { abgeglichenSpeichern, uebernommen, type StandFrage } from '@/lib/standabgleich';
import StandRueckfrage from '@/components/StandRueckfrage';
import { grundAus } from '@/lib/fehlerGrund';
import { angabenZuPruefen, mailFehler, plzFehler } from '@/lib/adresse';
import { gleichnamigeKunden, rueckfrageText, schluessel } from './gleichnamig';
import { kundenOrt } from './kundenOrt';
import Icon from '@/components/Icon';
import { useAmHandy } from '@/lib/breiten';
import { telUrl } from '@/lib/kontakt';
import { akteVorbereiten } from '@/lib/akteVorbereiten';

const LEER: NewCustomer = {
  name: '',
  address: '',
  strasse: '',
  plz: '',
  ort: '',
  land: 'AT',
  kundennummer: '',
  lieferantennummer: '',
  contactName: '',
  contactPhone: '',
  email: '',
  vatId: '',
  kundenart: 'privat',
  ...konditionenEntwurf(),
  notes: '',
  active: true,
};

/**
 * Kundenverwaltung.
 *
 * Der Kunde war bis hierher ein Textfeld an der Baustelle und wurde bei jedem
 * Auftrag neu getippt. Was dadurch fehlte, ist keine Bequemlichkeit, sondern
 * Substanz: die Kundenhistorie („was haben wir dort zuletzt gemacht?"), die
 * Grundlage für Wartungsverträge, und ein Mahnwesen, das über die einzelne
 * Rechnung hinausgeht. Zwei Schreibweisen desselben Namens ergaben zwei
 * Kunden, und keiner der beiden war vollständig.
 */
/**
 * Wie viele Kunden auf einmal geholt werden.
 *
 * Zweihundert statt der bisherigen fünfhundert: die Liste ist zum
 * NACHSCHLAGEN da, und nachgeschlagen wird über die Suche, nicht durch
 * Scrollen. Die kleinere Zahl kostet auf einer Baustelle mit halbem Balken
 * weniger — und was fehlt, steht jetzt dabei, statt lautlos zu verschwinden.
 */
const KUNDEN_JE_SEITE = 200;

/** Höchstens so viele Zeilen, dann „und N weitere anzeigen“ (Linie „Lot“, Regel 4). */
const JE_GRUPPE = 20;

const AUSWAHL = ['alle', 'pruefen', 'ohne-art'] as const;
type Auswahl = (typeof AUSWAHL)[number];

/** Was beim zweiten Besuch sofort dasteht (L8): die Liste zu Auswahl und Suche, und die Zahlen an den Reitern. */
interface KundenStand {
  kunden: WithId<Customer>[];
  listeFuer: string | null;
  ohneSuche: number;
  zuPruefen: { adressePruefen: number; ohneKundenart: number };
}

export default function CustomersView() {
  const { user } = useAuth();
  const amHandy = useAmHandy();
  const toast = useToast();
  /*
    SUCHE, AUSWAHL UND GEMERKTER STAND (L8, 17.11.2026) — das Muster der
    Baustellen. Wer aus einer Akte zurückkommt, fand die Liste leer und mit
    Platzhaltern vor, das Suchfeld gelöscht. Jetzt stehen Suche und Auswahl in
    der Adresse, und die Liste, die zu ihnen geladen war, steht sofort da;
    frisch geholt wird im Hintergrund.
  */
  const [suchparameter, setSuchparameter] = useSearchParams();
  const sucheInAdresse = suchparameter.get('suche') ?? '';
  const auswahlInAdresse = suchparameter.get('auswahl');
  const auswahl: Auswahl = (AUSWAHL as readonly string[]).includes(auswahlInAdresse ?? '')
    ? (auswahlInAdresse as Auswahl)
    : 'alle';
  const { anfang: gemerkt, merken } = useGemerkt<KundenStand>(
    user ? speicherSchluessel('kundenliste', user, auswahl, sucheInAdresse.trim()) : null,
  );
  /** Der erste Lauf mit gemerktem Stand lädt im Hintergrund, ohne Platzhalter. */
  const stillLaden = useRef(gemerkt?.kunden !== undefined);
  const [kunden, setKunden] = useState<WithId<Customer>[]>(() => gemerkt?.kunden ?? []);
  const [loading, setLoading] = useState(() => gemerkt?.kunden === undefined);
  const [error, setError] = useState<string | null>(null);
  /*
    DER FEHLER DER LISTE GEHÖRT AN DIE LISTE. Er teilte sich `error` mit dem
    Formular und der Übernahme und stand nur dort; die Liste darunter sagte
    bei einem Ladefehler „Noch keine Kunden“ — für einen Betrieb mit
    vierhundert Kunden eine falsche und erschreckende Auskunft.
  */
  const [listenFehler, setListenFehler] = useState<string | null>(null);
  const [suche, setSucheFeld] = useState(sucheInAdresse);
  const setSuche = (q: string) => {
    setSucheFeld(q);
    setSuchparameter((alt) => {
      const neu = new URLSearchParams(alt);
      if (q.trim()) neu.set('suche', q);
      else neu.delete('suche');
      return neu;
    }, { replace: true });
  };
  const [form, setForm] = useState<NewCustomer>(LEER);
  const [bearbeitet, setBearbeitet] = useState<WithId<Customer> | null>(null);
  /*
    DAS FORMULAR STEHT NICHT MEHR OFFEN, SONDERN KLAPPT AUF.

    GEMESSEN am Telefon (390 px breit, davon nach Kopf- und Fussleiste rund
    590 px sichtbar): die Kundenliste begann bei 1175 px — zwei Bildschirme
    Wischen an einer leeren Maske vorbei. Man öffnet diesen Reiter aber, um
    einen Kunden zu FINDEN; angelegt wird alle paar Wochen einer.

    Das offene Formular sparte beim Anlegen einen Klick und kostete beim
    Nachschauen jedes Mal zwei Wischer. Schlimmer als die Wege: eine Maske
    ganz oben sieht aus wie der ZWECK der Seite.

    Seit der Linie „Lot“ steht das Formular im Seitenfenster (Regel 8): die
    Liste bleibt daneben stehen, und wer das Fenster nur wegklickt, findet
    einen begonnenen neuen Kunden beim nächsten „Neuer Kunde“ wieder.
  */
  const [formOffen, setFormOffen] = useState(false);
  /** Das Seitenfenster „Bestehende Baustellen übernehmen“. */
  const [uebernahmeOffen, setUebernahmeOffen] = useState(false);
  /** Der Import wählt seine Datei aus dem ⋯ des Seitenkopfs heraus. */
  const kundenImport = useRef<KundenImportGriff>(null);

  /** Jemand hat dieselbe Angabe geändert, während hier bearbeitet wurde (E-F14). */
  const [standFrage, setStandFrage] = useState<StandFrage<NewCustomer> | null>(null);

  const formSchliessen = () => {
    setFormOffen(false);
    setBearbeitet(null);
    setForm(LEER);
    setStandFrage(null);
  };
  /** Die Kennung des nächsten Eintrags: ein zweiter Versuch nach verlorener Antwort legt nichts Zweites an. */
  const kennung = useRef(crypto.randomUUID());
  // Ein leeres Formular ist der nächste Kunde — angelegt, verworfen oder neu begonnen.
  useEffect(() => {
    if (form === LEER) kennung.current = crypto.randomUUID();
  }, [form]);
  const [speichert, setSpeichert] = useState(false);
  const [toDelete, setToDelete] = useState<WithId<Customer> | null>(null);
  /**
   * Kunden mit demselben Namen, die es schon gibt — die Rückfrage vor dem
   * Anlegen (Testbericht 30.09.2026, M11). `null`: keine Rückfrage offen.
   */
  const [gleichNamig, setGleichNamig] = useState<WithId<Customer>[] | null>(null);
  /** Runde 6, M6: was an PLZ oder E-Mail nicht stimmt — die Rückfrage „Trotzdem speichern“. */
  const [angabenFrage, setAngabenFrage] = useState<string[] | null>(null);

  /*
    ZWEI RECHTE, NICHT EINES. Kunden pflegt, wer die Freigabe hat (siehe
    `darfKundenPflegen`) — die Bürokraft ebenso wie die Leitung. „Bestehende
    Baustellen übernehmen“ ordnet dagegen BAUSTELLEN zu, und die ändert nur
    die Leitung; bekäme die Bürokraft den Knopf, schlüge er in der
    Datenbank fehl.
  */
  const darfAendern = user ? darfKundenPflegen(user) : false;
  // „Neuer Kunde“ aus „Suchen oder springen“ (F15): `?neu` öffnet das Formular — nur, wo der Knopf steht.
  useNeuAusAdresse(() => neuerKunde(), darfAendern);
  const darfBaustellenZuordnen = user ? isGF(user.role) : false;

  /*
    WIE VIELE KUNDEN GELADEN SIND — als Zustand, nicht als feste Zahl.

    Vorher stand hier die Voreinstellung der Abfrage: fünfhundert,
    alphabetisch. Ein Betrieb mit mehr Kunden verlor die hinteren Buchstaben,
    und zwar lautlos — der 501. Kunde existierte für die App nicht mehr, auch
    nicht in der Suche. Jetzt sagt die Liste, wenn sie an ihrer Grenze steht,
    und lässt nachladen.
  */
  const [grenze, setGrenze] = useState(KUNDEN_JE_SEITE);

  /*
    GESUCHT WIRD SERVERSEITIG — und das ändert, was die Liste bedeutet.

    Vorher wurden die ersten `grenze` Kunden geladen und im Browser gefiltert:
    wer den 501. suchte, fand ihn nicht, und die App sagte darüber nichts. Der
    Suchbegriff geht jetzt mit in die Abfrage, und die Datenbank sucht über
    den ganzen Bestand.

    WARUM NICHT BEI JEDEM TASTENDRUCK. Zwischen zwei Anschlägen liegen
    Millisekunden, eine Abfrage dauert länger — ohne Verzögerung stünden
    zwanzig Abfragen gleichzeitig in der Leitung, und die Antworten kämen in
    beliebiger Reihenfolge zurück. Dreihundert Millisekunden sind die Pause,
    nach der jemand aufgehört hat zu tippen.
  */
  // Aus der Adresse sofort gesucht — wer zurückkommt, wartet nicht auf die Tipp-Pause.
  const [begriff, setBegriff] = useState(sucheInAdresse);
  /*
    WELCHE KUNDEN: alle, nur die mit zu prüfender Anschrift (M12) oder nur
    die ohne Kundenart (Runde 3, M10). Bis zum Umbau zwei Kästchen, die
    einander ausschalteten — also schon immer eine Auswahl aus dreien, jetzt
    als Segmente und in der Adresse (Protokoll 7.5).
  */
  const setAuswahl = (wert: Auswahl) => {
    const neu = new URLSearchParams(suchparameter);
    if (wert === 'alle') neu.delete('auswahl');
    else neu.set('auswahl', wert);
    setSuchparameter(neu, { replace: true });
  };
  const nurPruefen = auswahl === 'pruefen';
  const nurOhneArt = auswahl === 'ohne-art';
  const [ohneSuche, setOhneSuche] = useState(() => gemerkt?.ohneSuche ?? 0);
  /** Wofür die geladene Liste steht: der Suchbegriff der Alle-Liste, sonst null (Auswahl „prüfen“). */
  const [listeFuer, setListeFuer] = useState<string | null>(() => gemerkt?.listeFuer ?? null);
  /** Wie viele Zeilen gezeigt sind — höchstens 20, dann „und N weitere“ (Regel 4). */
  const [gezeigt, setGezeigt] = useState(JE_GRUPPE);
  // Eine neue Suche oder Auswahl beginnt wieder oben.
  useEffect(() => setGezeigt(JE_GRUPPE), [begriff, auswahl]);
  useEffect(() => {
    const t = setTimeout(() => setBegriff(suche), 300);
    return () => clearTimeout(t);
  }, [suche]);

  const laden = useMemo(
    () => async () => {
      if (!user) return;
      if (stillLaden.current) stillLaden.current = false;
      else setLoading(true);
      setListenFehler(null);
      try {
        // Alle drei Listen blättern und suchen gleich (11.11.2026, siehe `kundenAdressePruefen`).
        const treffer = nurPruefen
          ? await kundenAdressePruefen(user.companyId, grenze, begriff)
          : nurOhneArt
            ? await kundenOhneKundenart(user.companyId, grenze, begriff)
            : await searchCustomers(user.companyId, begriff, grenze);
        setKunden(treffer);
        setListeFuer(nurPruefen || nurOhneArt ? null : begriff.trim());
        // Gemerkt nur die erste Seite zu Auswahl und Suche — „weitere laden“ beginnt beim nächsten Besuch wieder oben.
        if (grenze === KUNDEN_JE_SEITE && begriff === suche) {
          merken({ kunden: treffer, listeFuer: nurPruefen || nurOhneArt ? null : begriff.trim(), ...(begriff.trim() ? {} : { ohneSuche: treffer.length }) });
        }
        /*
          WIE VIELE OHNE SUCHE DA WAREN — getrennt gemerkt.

          Der Nachladehinweis spricht über die geladene LISTE, nicht über ein
          Suchergebnis. Speiste man ihn mit den Treffern, verschwände er beim
          ersten Suchversuch — und mit ihm die Auskunft, dass die Liste
          überhaupt an ihrer Grenze steht.
        */
        if (!begriff.trim()) setOhneSuche(treffer.length);
      } catch (e) {
        setListenFehler(grundAus(e, 'Die Kunden konnten nicht geladen werden.'));
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `suche` und `merken` entscheiden nur, ob gemerkt wird; ein Tastendruck lädt nicht neu
    [user, grenze, begriff, nurPruefen, nurOhneArt],
  );
  // Ziehen zum Aktualisieren (F15): diese Liste lädt selbst — sie holt dann nach.
  useBeiAktualisieren(laden);

  useEffect(() => {
    void laden();
  }, [laden]);

  /*
    WIE VIELE ZU PRÜFEN SIND — die Zahlen an den Reitern (Design-Entwurf,
    Punkt 2). Gezählt beim Server über den ganzen Bestand und unabhängig von
    Suche und Auswahl: die Zahl sagt, wie viel Arbeit wartet. Bei einem
    Fehler bleibt der Reiter ohne Zahl statt mit einer Null, die niemand
    geprüft hat.
  */
  const [zuPruefen, setZuPruefen] = useState<{ adressePruefen: number; ohneKundenart: number } | undefined>(() => gemerkt?.zuPruefen);
  const zuPruefenZaehlen = useCallback(async () => {
    if (!user) return;
    try {
      const zahlen = await kundenZuPruefenAnzahl(user.companyId);
      setZuPruefen(zahlen);
      merken({ zuPruefen: zahlen });
    } catch {
      setZuPruefen(undefined);
    }
  }, [user, merken]);
  useEffect(() => {
    void zuPruefenZaehlen();
  }, [zuPruefenZaehlen]);
  /** Nach einer Änderung am Bestand: die Liste und die Zahlen neu. */
  const nachAenderung = async () => {
    await laden();
    void zuPruefenZaehlen();
  };

  const sichtbar = kunden;
  /*
    DER ERSTE BESUCH: noch kein Kunde, also nichts zu filtern oder zu suchen —
    Reiter mit lauter Nullen und ein Suchfeld sagten nur „hier fehlt etwas“.
    Es zählt die geladene ALLE-LISTE OHNE SUCHE, nicht der getippte Begriff:
    wer eine erfolglose Suche löscht, hat bis zur neuen Antwort noch die alte
    leere Trefferliste — die Leiste verschwände sonst mitten im Tippen.
  */
  const ersterKunde = !loading && !listenFehler && listeFuer === '' && !suche.trim() && kunden.length === 0;

  async function speichern(e: FormEvent) {
    e.preventDefault();
    await speichernBestaetigt({});
  }

  async function speichernBestaetigt(bestaetigt: { gleichNamig?: boolean; angaben?: boolean }) {
    const trotzdem = !!bestaetigt.gleichNamig;
    // Die Eingabetaste speichert auch — die Rückfrage geht vor.
    if (!user || !form.name.trim() || standFrage) return;
    // Eine falsch geschriebene UID hält auf — nur wenn sie geändert wurde (M10).
    const uidFalsch = uidSperrt(form.vatId, bearbeitet?.vatId);
    if (uidFalsch) {
      setError(uidFalsch);
      return;
    }
    const konditionenFalsch = konditionenFehler(form);
    if (konditionenFalsch) {
      setError(konditionenFalsch);
      return;
    }
    /*
      PLZ UND E-MAIL MIT RÜCKFRAGE (Runde 6, M6): „82“ in Österreich und
      „…@gmail“ gingen ohne Wort durch, bis die E-Rechnung daran scheiterte.
      Beim Bearbeiten nur, was sich geändert hat.
    */
    if (!bestaetigt.angaben) {
      const funde = angabenZuPruefen(form, bearbeitet ?? undefined);
      if (funde.length > 0) {
        setAngabenFrage(funde);
        return;
      }
    }
    setSpeichert(true);
    setError(null);
    try {
      if (bearbeitet) {
        const { ergebnis: nachgezogen = 0, ueberholt } = await abgeglichenSpeichern({
          daten: bearbeitet,
          entwurf: form,
          alsEntwurf: kundeAlsEntwurf,
          gruppen: KUNDE_GRUPPEN,
          laden: async () => (await listCustomersByIds(user.companyId, [bearbeitet.id]))[0],
          schreiben: (eingabe, grundlage) =>
            updateCustomer(user.companyId, bearbeitet.id, kundeAenderung(eingabe, kundeAlsEntwurf(grundlage)), grundlage.updatedAt),
        });
        if (ueberholt) {
          setBearbeitet(ueberholt.daten);
          setForm(ueberholt.entwurf);
          setStandFrage(ueberholt.frage);
          return;
        }
        toast.success(
          // Runde 3, G9: sagen, WAS nachgezogen wurde — und nur, wenn sich der Name dort geändert hat.
          nachgezogen > 0
            ? `Kunde gespeichert. Der neue Name steht jetzt auch auf ${nachgezogen === 1 ? 'einer Baustelle' : `${nachgezogen} Baustellen`}.`
            : 'Kunde gespeichert',
        );
      } else {
        /*
          GLEICHER NAME IST ERLAUBT — MIT RÜCKFRAGE (Testbericht 30.09.2026,
          M11). Huber und Gruber gibt es oft; vorher wies die Maske jeden
          zweiten ab, auch mit anderer Adresse. Jetzt sagt sie, wen es schon
          gibt und wo, und legt auf Bestätigung trotzdem an. Gefragt wird der
          Server, nicht die geladene Liste: sie kennt den ganzen Bestand.
        */
        if (!trotzdem) {
          // Der eigene erste Versuch ist kein zweiter Kunde.
          const gleiche = (await gleichnamigeKunden(user.companyId, form.name)).filter((k) => k.id !== kennung.current);
          if (gleiche.length > 0) {
            setGleichNamig(gleiche);
            return;
          }
        }
        // Ohne Leerzeichen am Rand, wie beim Umbenennen — sonst findet ihn die Frage nach Gleichnamigen nicht (A-15).
        await createCustomer(user.companyId, { ...form, name: form.name.trim() }, kennung.current);
        toast.success('Kunde angelegt');
      }
      setForm(LEER);
      setBearbeitet(null);
      setFormOffen(false);
      await nachAenderung();
    } catch (err) {
      setError(grundAus(err, 'Der Kunde konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  /**
   * Bestehende Baustellen übernehmen.
   *
   * Bewusst mit Vorschau statt als stiller Hintergrundlauf: die
   * Geschäftsführung sieht, wie viele Kunden aus wie vielen Baustellen
   * entstehen, bevor etwas geschrieben wird. Bei Altbeständen mit
   * uneinheitlichen Schreibweisen ist genau das die Stelle, an der jemand
   * merkt, dass „Huber" und „Fam. Huber" derselbe Kunde sind.
   */
  // `kennung` je Kunde: bricht die Übernahme ab, legt der zweite Anlauf keinen doppelt an.
  const [uebernahme, setUebernahme] = useState<{ name: string; kennung: string; projekte: WithId<Project>[] }[] | null>(
    null,
  );
  const [uebernahmeLaeuft, setUebernahmeLaeuft] = useState(false);

  async function uebernahmeVorbereiten() {
    if (!user) return;
    setUebernahmeLaeuft(true);
    setError(null);
    try {
      const projekte = await listRecentProjects(user.companyId, 500);
      const ohneKunde = projekte.filter((p) => !p.customerId && p.customerName?.trim());
      const nachName = new Map<string, { name: string; kennung: string; projekte: WithId<Project>[] }>();
      for (const p of ohneKunde) {
        const k = schluessel(p.customerName);
        const eintrag = nachName.get(k) ?? { name: p.customerName.trim(), kennung: crypto.randomUUID(), projekte: [] };
        eintrag.projekte.push(p);
        nachName.set(k, eintrag);
      }
      setUebernahme([...nachName.values()].sort((a, b) => a.name.localeCompare(b.name, 'de')));
    } catch {
      setError('Die Baustellen konnten nicht gelesen werden.');
    } finally {
      setUebernahmeLaeuft(false);
    }
  }

  async function uebernahmeAusfuehren() {
    if (!user || !uebernahme) return;
    setUebernahmeLaeuft(true);
    setError(null);
    try {
      let neu = 0;
      let zugeordnet = 0;
      for (const gruppe of uebernahme) {
        // Gibt es den Kunden schon, wird er verwendet statt neu angelegt.
        const bestehend = kunden.find((k) => schluessel(k.name) === schluessel(gruppe.name));
        const jüngste = [...gruppe.projekte].sort((a, b) =>
          b.projectNumber.localeCompare(a.projectNumber),
        )[0];
        const id =
          bestehend?.id ??
          (await createCustomer(user.companyId, {
            ...LEER,
            name: gruppe.name,
            // Adresse und Ansprechpartner der JÜNGSTEN Baustelle als
            // Startwert — die älteste ist am ehesten veraltet.
            address: jüngste?.address ?? '',
            contactName: jüngste?.contactName ?? '',
            contactPhone: jüngste?.contactPhone ?? '',
          }, gruppe.kennung));
        if (!bestehend) neu++;
        for (const p of gruppe.projekte) {
          await assignProjectToCustomer(p.id, id, gruppe.name);
          zugeordnet++;
        }
      }
      toast.success(`${neu} Kunden angelegt, ${zugeordnet} Baustellen zugeordnet`);
      setUebernahme(null);
      setUebernahmeOffen(false);
      await nachAenderung();
    } catch (err) {
      setError(grundAus(err, 'Die Übernahme ist fehlgeschlagen.'));
    } finally {
      setUebernahmeLaeuft(false);
    }
  }

  if (!user) return null;

  function neuerKunde() {
    /*
      EIN BEGONNENER NEUER KUNDE BLEIBT. Das Seitenfenster schliesst auch ein
      Tipp daneben; das soll nicht das Eingetippte kosten. Verworfen wird
      erst mit „Abbrechen“ (oder durch „Bearbeiten“ eines anderen Kunden).
    */
    if (!bearbeitet && form !== LEER) {
      setFormOffen(true);
      return;
    }
    setBearbeitet(null);
    setForm(LEER);
    setStandFrage(null);
    setFormOffen(true);
    // Die nächste freie Kundennummer als Vorschlag (M12) — scheitert es, bleibt das Feld leer.
    void Promise.resolve()
      .then(() => naechsteKundennummer())
      .then((nr) => setForm((f) => (f.kundennummer ? f : { ...f, kundennummer: nr })))
      .catch(() => undefined);
  }

  /*
    DAS ⋯ DES SEITENKOPFS: was beim Umstieg einmal und danach selten
    gebraucht wird. Jeder Eintrag tut, was vorher der Knopf auf der Seite
    tat — die Datei wählen, die Vorlage laden, die Vorschau erstellen —,
    damit der Weg nur um den Tipp auf „⋯“ länger wird.
  */
  const seitenMenue = [
    ...(darfAendern
      ? [
          { label: 'Kunden aus einer Datei einlesen', onSelect: () => kundenImport.current?.dateiWaehlen() },
          { label: 'Vorlage für den Import herunterladen', onSelect: () => kundenImport.current?.vorlageLaden() },
        ]
      : []),
    ...(darfBaustellenZuordnen
      ? [
          {
            label: 'Bestehende Baustellen übernehmen',
            onSelect: () => {
              setUebernahmeOffen(true);
              void uebernahmeVorbereiten();
            },
          },
        ]
      : []),
  ];

  /*
    EIN PRÜFFILTER STEHT DA, WENN ES ETWAS ZU PRÜFEN GIBT (D6, E86). „Anschrift
    prüfen 0“ und „Ohne Kundenart 0“ waren zwei Reiter für nichts. Unbekannt
    (noch nicht gezählt) bleibt er stehen, gewählt auch — sonst verschwände
    die Auswahl, in der man gerade ist. Bleibt nur „Alle“, steht keine Leiste.
  */
  const pruefReiter: { wert: Auswahl; text: string; anzahl?: number }[] = [
    { wert: 'alle', text: 'Alle' },
    ...(zuPruefen?.adressePruefen === 0 && auswahl !== 'pruefen' ? [] : [{ wert: 'pruefen' as const, text: 'Anschrift prüfen', anzahl: zuPruefen?.adressePruefen }]),
    ...(zuPruefen?.ohneKundenart === 0 && auswahl !== 'ohne-art' ? [] : [{ wert: 'ohne-art' as const, text: 'Ohne Kundenart', anzahl: zuPruefen?.ohneKundenart }]),
  ];
  return (
    <div className="space-y-3 lg:space-y-5">
      <PageHeader
        title="Kunden"
        subtitle="Ansprechpartner, Baustellen und Belege"
        mehr={seitenMenue.length > 0 ? <RowMenu about="Kunden" items={seitenMenue} /> : undefined}
        action={
          darfAendern && !formOffen ? <Button onClick={neuerKunde}>Neuer Kunde</Button> : undefined
        }
      />

      {/* Die Erklärung zur Übernahme steht unter „Hilfe zu dieser Seite“, wie
          vorher das „i“ ihrer Karte. */}
      {darfBaustellenZuordnen && (
        <InfoHint about="Bestehende Baustellen übernehmen">
          Legt aus den Kundennamen bestehender Baustellen Kunden an und ordnet die Baustellen
          zu. Vor dem Schreiben wird angezeigt, was entstehen würde — geschrieben wird erst
          auf Bestätigung. Zu finden im ⋯ oben.
        </InfoHint>
      )}

      {/* Der Kundenstamm aus dem Altprogramm — beim Umstieg einmal, danach selten. */}
      {darfAendern && <KundenImport ref={kundenImport} onUebernommen={() => void nachAenderung()} />}

      <Card buendig className="kundenliste">
        {!ersterKunde && (
          <Listenleiste
            reiter={pruefReiter.length > 1 ? (
              /* M12 und Runde 3, M10: die Kunden, die jemand prüfen muss. Ohne
                 Kundenart gehen Rechnung und Mahnung nicht. */
              <Segmente
                name="Kunden filtern"
                werte={pruefReiter}
                wert={auswahl}
                onChange={setAuswahl}
              />
            ) : undefined}
            suche={{ id: 'ksuche', wert: suche, onChange: setSuche, platzhalter: 'Name, Adresse oder Telefon', name: 'Kunden durchsuchen' }}
          />
        )}

        {loading ? (
          <div className="border-t border-line p-4">
            <SkeletonList rows={4} />
          </div>
        ) : listenFehler ? (
          <div className="border-t border-line p-4">
            <ErrorState message={listenFehler} onRetry={() => void laden()} />
          </div>
        ) : sichtbar.length === 0 ? (
          <div className={ersterKunde ? undefined : 'border-t border-line'}>
            {/*
              DIE ZEICHNUNG NUR, WO SIE ETWAS ERKLÄRT: beim ersten Bestand und
              bei einer Suche ohne Treffer — nicht bei einer leeren Auswahl,
              die der gute Fall ist (Designlinie der Zeichnungen, Regel 5).
            */}
            <EmptyState
              zeichnung={suche.trim() ? 'suche' : !nurPruefen && !nurOhneArt ? 'akte' : undefined}
              titel={suche.trim() ? 'Keine passenden Kunden.' : !nurPruefen && !nurOhneArt ? (darfAendern ? 'Dein erster Kunde.' : 'Noch keine Kunden.') : undefined}
              aktionImDaumen={!suche.trim()}
              action={
                suche.trim()
                  ? <Button variant="secondary" onClick={() => setSuche('')}>Suche zurücksetzen</Button>
                  : !nurPruefen && !nurOhneArt && darfAendern && !formOffen
                    ? <Button onClick={neuerKunde}>Neuer Kunde</Button>
                    : undefined
              }
              nebenAktion={
                !suche.trim() && !nurPruefen && !nurOhneArt && darfBaustellenZuordnen && !formOffen ? (
                  <Button variant="secondary" onClick={() => { setUebernahmeOffen(true); void uebernahmeVorbereiten(); }}>
                    Bestehende Baustellen übernehmen
                  </Button>
                ) : undefined
              }
            >
              {/*
                DIE UNTERSCHEIDUNG HÄNGT AM SUCHBEGRIFF, NICHT AN DER LISTE.

                `kunden` ist das ERGEBNIS DER SUCHE — leer heisst dann „nichts
                passt“. Ein Betrieb mit vierhundert Kunden läse sonst beim
                ersten Fehlversuch „Noch keine Kunden“, und das wäre ein
                Schrecken ohne Grund.
              */}
              {/*
                EINE LEERE AUSWAHL HEISST NICHT „KEINE KUNDEN“: „Anschrift
                prüfen“ ohne Treffer ist der gute Fall. Vorher stand auch dort
                „Noch keine Kunden …“ samt dem Rat, Baustellen zu übernehmen —
                wer dem folgte, legte Doppelte an (K4, 17.10.2026).
              */}
              {suche.trim()
                ? `Gesucht wurde „${suche.trim()}“ in Name, Adresse und Telefon.`
                : nurPruefen
                  ? 'Keine Anschrift ist zu prüfen.'
                  : nurOhneArt
                    ? 'Jeder Kunde hat eine Kundenart.'
                    : 'Kontaktdaten, Baustellen und Belege eines Kunden bleiben hier zusammen.'}
            </EmptyState>
          </div>
        ) : (
          <>
            <div className="border-t border-line">
              <List>
                {sichtbar.slice(0, gezeigt).map((k) => (
                  <ListRow
                    key={k.id}
                    /*
                      DIE GANZE ZEILE ÖFFNET DIE AKTE (Linie „Lot“, Regel 3) —
                      bis zum Umbau ein eigener Verweis „Akte“ rechts.
                    */
                    to={`/customers/${k.id}`}
                    // Berührt: Baustein und Kopf der Akte vorab — der Kopf aus dieser Zeile, ohne Anfrage (L12).
                    vorbereiten={user ? () => akteVorbereiten(`/customers/${k.id}`, { schluessel: speicherSchluessel('kundenakte', user, k.id), daten: { kunde: k } }) : undefined}
                    /*
                      ZEILEN GLEICH GEBAUT (Design-Entwurf, Punkt 3): Name fett,
                      Kundennummer grau daneben, eine Detailzeile, was zu prüfen
                      ist in der Zustandsspalte. Der „›“ nur, wo kein „⋯“ steht.
                    */
                    pfeil={!darfAendern}
                    // Das „⋯“ steht in jeder Zeile oben rechts, eine Warnung unter den Angaben (V11): am Handy brach beides in eine eigene, rechtsbündige Zeile um.
                    gestapelt
                    title={k.name}
                    nummer={k.kundennummer ? `Nr. ${k.kundennummer}` : undefined}
                    zustand={
                      k.adressePruefen || plzFehler(k.plz, k.land) || mailFehler(k.email) || !k.kundenart ? (
                        <>
                          {/* M12: die alte Zeile liess sich nicht eindeutig zerlegen; Runde 6, M6: die PLZ passt nicht zum Land. */}
                          {(k.adressePruefen || plzFehler(k.plz, k.land)) && <Warnung>Adresse prüfen</Warnung>}
                          {mailFehler(k.email) && <Warnung>E-Mail prüfen</Warnung>}
                          {!k.kundenart && <Warnung>Kundenart prüfen</Warnung>}
                        </>
                      ) : undefined
                    }
                    subtitle={amHandy ? kundenOrt(k) : (
                      /* Über der Fläche der Zeile: anrufen und hinfahren bleiben ein Tipp. */
                      <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <span className="zeile-griff"><AdresseLink adresse={k.address} /></span>
                        <span className="zeile-griff"><TelefonLink nummer={k.contactPhone} name={k.contactName} /></span>
                        {k.contactName && <span>{k.contactName}</span>}
                      </span>
                    )}
                  >
                    {/* AM HANDY NAME UND ORT (V11): fünf Zeilen je Kunde waren drei Kunden je Bildschirm. Der Anruf bleibt ein Tipp, Route und Ansprechpartner stehen in der Akte. */}
                    {amHandy && k.contactPhone?.trim() && (
                      <a href={telUrl(k.contactPhone)} data-icon="" className="kundenliste-anruf">
                        <Icon name="phone" size={20} aria-hidden /><span className="sr-only">{k.name} anrufen</span>
                      </a>
                    )}
                    {/*
                      DIESELBEN ZEILENAKTIONEN WIE BEI DEN BAUSTELLEN: das Seltene
                      im „⋯“ (Launch-Check 25.09.2026). Das Löschen gehört nicht
                      an die auffälligste Stelle der Zeile.
                    */}
                    {darfAendern && (
                      <RowMenu
                        about={`Kunde ${k.name}`}
                        items={[
                          {
                            label: 'Bearbeiten',
                            onSelect: () => {
                              setBearbeitet(k);
                              setFormOffen(true);
                              setForm(kundeAlsEntwurf(k));
                              setStandFrage(null);
                            },
                          },
                          { label: 'Löschen', onSelect: () => setToDelete(k), danger: true },
                        ]}
                      />
                    )}
                  </ListRow>
                ))}
              </List>
            </div>
            <MehrAnzeigen
              anzahl={Math.max(0, sichtbar.length - gezeigt)}
              onClick={() => setGezeigt(sichtbar.length)}
            />
          </>
        )}
        {/*
          Der Hinweis steht AUSSERHALB der Leermeldung: er gehört auch dann
          hin, wenn die Suche gerade nichts findet — denn genau dann ist die
          Frage „gibt es den Kunden nicht, oder ist er nur nicht geladen?" die
          entscheidende.
        */}
        {!loading && (
          <Nachladen
            geladen={suche.trim() ? ohneSuche : kunden.length}
            grenze={grenze}
            einheit="Kunden"
            onMehr={() => setGrenze((n) => n + KUNDEN_JE_SEITE)}
            /*
              UNTER POSTGRES IST DER SATZ „Die Suche geht nur über diese"
              FALSCH — und eine Auskunft, die einmal danebenlag, wird beim
              nächsten Mal nicht mehr geglaubt.

              Die Datenbank sucht über den ganzen Bestand; die Grenze gilt nur
              für das, was OHNE Suchbegriff angezeigt wird. Der Knopf bleibt
              deshalb stehen, der Satz daneben nicht.
            */
            sucheImBrowser={false}
          />
        )}
      </Card>

      {/* Anlegen und Bearbeiten im Seitenfenster (Linie „Lot“, Regel 8). */}
      <BottomSheet
        open={darfAendern && formOffen}
        onClose={() => setFormOffen(false)}
        label={bearbeitet ? `„${bearbeitet.name}“ bearbeiten` : 'Neuen Kunden anlegen'}
        auchBreit
        titel={bearbeitet ? `„${bearbeitet.name}“ bearbeiten` : 'Neuen Kunden anlegen'}
      >
        <form onSubmit={speichern} className="flex flex-col gap-4">
          <InputField
            id="kname"
            label="Name oder Firma"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
            pflicht
          />
          {/* Ausdrücklich die RECHNUNGSanschrift (wie in der Akte, Runde 7, R7-G4): die Baustelle hat ihre
              eigene, und eine Hausverwaltung hat zwanzig davon. */}
          <AdressteileFelder
            idPrefix="kadr"
            titel="Rechnungsanschrift"
            wert={form}
            onChange={(teile) => setForm({ ...form, ...teile, land: teile.land ?? 'AT' })}
          />
          <InputField
            id="knr"
            label="Kundennummer (freiwillig)"
            placeholder="z. B. 10001"
            value={form.kundennummer ?? ''}
            onChange={(e) => setForm({ ...form, kundennummer: e.target.value })}
          />
          <InputField
            id="klief"
            label="Unsere Lieferantennummer bei diesem Kunden (freiwillig)"
            placeholder="für die E-Rechnung, z. B. 50012345"
            value={form.lieferantennummer ?? ''}
            onChange={(e) => setForm({ ...form, lieferantennummer: e.target.value })}
          />
          {/* Einspaltig: das Seitenfenster ist am Tablet 440 px breit. */}
          <FormGrid cols={1}>
            <InputField
              id="kcontact"
              label="Ansprechpartner"
              value={form.contactName ?? ''}
              onChange={(e) => setForm({ ...form, contactName: e.target.value })}
            />
            <InputField
              id="kphone"
              label="Telefon"
              value={form.contactPhone ?? ''}
              onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
            />
            <InputField
              id="kmail"
              label="E-Mail"
              type="email"
              value={form.email ?? ''}
              aria-invalid={mailFehler(form.email) ? true : undefined}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
            {/* Die Warnung am Feld als Hinweislinie (Planlinie B8). */}
            {mailFehler(form.email) && <Hinweislinie stufe="fehl">{mailFehler(form.email)}</Hinweislinie>}
          </FormGrid>
          <KundenartUidFelder
            idPrefix="k"
            kundenart={form.kundenart}
            vatId={form.vatId}
            onChange={({ kundenart, vatId }) =>
              setForm({ ...form, kundenart: kundenart || null, vatId })
            }
          />
          <WeitereAngaben titel="Zahlungsziel, Skonto, Nachlass" zusatz={konditionenTexte(form).join(', ') || 'wie im Betrieb eingestellt'}>
            <KonditionenFelder idPrefix="kkond" wert={form} onChange={(neu) => setForm({ ...form, ...neu })} />
          </WeitereAngaben>
          <InputField
            id="knotes"
            label="Notiz"
            value={form.notes ?? ''}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
          <Pflichthinweis />
          {error && <ErrorState message={error} />}
          <StandRueckfrage frage={standFrage} namen={KUNDE_NAMEN} onEntscheiden={(ja) => {
            if (ja && standFrage) setForm(uebernommen(form, standFrage));
            setStandFrage(null);
          }} />
          <Fensteraktionen
            fest
            about={bearbeitet ? 'Kunde bearbeiten' : 'Neuer Kunde'}
            // Der Weg zurück zur Liste — und der einzige, der das Eingetragene verwirft.
            zweit={<Button type="button" variant="ghost" onClick={formSchliessen}>Abbrechen</Button>}
            haupt={<Button type="submit" loading={speichert} disabled={!!standFrage}>{bearbeitet ? 'Änderungen speichern' : 'Kunde anlegen'}</Button>}
          />
        </form>
      </BottomSheet>

      {/*
        BESTEHENDE BAUSTELLEN ÜBERNEHMEN — erst die Vorschau, geschrieben wird
        erst auf „Übernahme durchführen“. Wegklicken verwirft die Vorschau
        wie „Abbrechen“; geschrieben ist bis dahin nichts.
      */}
      <BottomSheet
        open={darfBaustellenZuordnen && uebernahmeOffen}
        onClose={() => {
          setUebernahmeOffen(false);
          setUebernahme(null);
        }}
        label="Bestehende Baustellen übernehmen"
        auchBreit
        titel="Bestehende Baustellen übernehmen"
      >
        <div className="flex flex-col gap-4">
          <p className="text-meta text-ink-muted">
            Legt aus den Kundennamen bestehender Baustellen Kunden an und ordnet die Baustellen
            zu. Geschrieben wird erst auf Bestätigung.
          </p>
          {error && <ErrorState message={error} />}
          {uebernahme === null ? (
            uebernahmeLaeuft ? (
              <LoadingState label="Vorschau wird erstellt …" />
            ) : (
              <div>
                <Button variant="secondary" loading={uebernahmeLaeuft} onClick={uebernahmeVorbereiten}>
                  Vorschau erstellen
                </Button>
              </div>
            )
          ) : uebernahme.length === 0 ? (
            <>
              <EmptyState>
                Alle Baustellen sind bereits einem Kunden zugeordnet. Nichts zu übernehmen.
              </EmptyState>
              <div className="fuss-aktionen">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setUebernahme(null);
                    setUebernahmeOffen(false);
                  }}
                >
                  Schließen
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-fliess text-ink">
                <strong>{uebernahme.length}</strong>{' '}
                {uebernahme.length === 1 ? 'Kunde entsteht' : 'Kunden entstehen'} aus{' '}
                {uebernahme.reduce((n, g) => n + g.projekte.length, 0)} Baustellen.
              </p>
              <p className="text-meta text-ink-muted">
                Stehen hier zwei Schreibweisen desselben Kunden, entstehen auch zwei Datensätze.
                Sie lassen sich danach zusammenführen, indem die Baustellen der einen dem anderen
                zugeordnet werden.
              </p>
              <ul className="divide-y divide-line border-y border-line">
                {uebernahme.map((g) => (
                  <li key={g.name} className="flex items-center justify-between gap-3 py-2">
                    <span className="truncate text-ink">{g.name}</span>
                    <Marke>
                      {g.projekte.length}{' '}
                      {g.projekte.length === 1 ? 'Baustelle' : 'Baustellen'}
                    </Marke>
                  </li>
                ))}
              </ul>
              <div className="fuss-aktionen">
                <Button
                  variant="ghost"
                  onClick={() => {
                    setUebernahme(null);
                    setUebernahmeOffen(false);
                  }}
                >
                  Abbrechen
                </Button>
                <Button loading={uebernahmeLaeuft} onClick={uebernahmeAusfuehren}>
                  Übernahme durchführen
                </Button>
              </div>
            </>
          )}
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={gleichNamig !== null}
        title="Gleicher Name — trotzdem anlegen?"
        message={gleichNamig ? rueckfrageText(form.name.trim(), gleichNamig) : ''}
        confirmLabel="Trotzdem anlegen"
        confirmTone="primary"
        onCancel={() => setGleichNamig(null)}
        onConfirm={async () => {
          setGleichNamig(null);
          await speichernBestaetigt({ gleichNamig: true, angaben: true });
        }}
      />

      <ConfirmDialog
        open={angabenFrage !== null}
        title="Angaben prüfen — trotzdem speichern?"
        message="Die Prüfung ist grob — wer es besser weiß, speichert trotzdem. Bis die Angaben berichtigt sind, steht der Kunde unter „Anschrift prüfen“."
        confirmLabel="Trotzdem speichern"
        confirmTone="primary"
        onCancel={() => setAngabenFrage(null)}
        onConfirm={async () => {
          setAngabenFrage(null);
          await speichernBestaetigt({ angaben: true });
        }}
      >
        <ul className="space-y-1 text-fliess text-ink">
          {(angabenFrage ?? []).map((f) => <li key={f}>{f}</li>)}
        </ul>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!toDelete}
        title="Kunde löschen?"
        message={
          toDelete
            ? `„${toDelete.name}“ wird entfernt. Das geht nur, solange weder Baustellen, Angebote (auch im Papierkorb), Wartungen, Handwerksscheine noch Rechnungen an ihm hängen. Seine Termine und Beteiligungen an Liegenschaften gehen mit.`
            : ''
        }
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete || !user) return;
          try {
            await deleteCustomer(user.companyId, toDelete.id);
            toast.success('Kunde gelöscht');
            await nachAenderung();
          } catch (e) {
            /*
              ALS MELDUNG, DIE STEHEN BLEIBT, nicht im Feld `error`: das steht
              nur im Formular und bei der Übernahme — bei zugeklapptem
              Formular sah man nichts, und beim nächsten Öffnen stand der
              Grund im falschen Fenster. Der Satz nennt, was am Kunden hängt;
              gelesen werden muss er, bevor er geht.
            */
            toast.wichtig(grundAus(e, 'Der Kunde konnte nicht gelöscht werden.'));
          }
          setToDelete(null);
        }}
      />
    </div>
  );
}
