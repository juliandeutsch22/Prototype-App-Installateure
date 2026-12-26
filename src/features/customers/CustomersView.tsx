import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useNeuAusAdresse } from '@/lib/useNeuAusAdresse';
import { schluessel as speicherSchluessel, useGemerkt } from '@/lib/zwischenspeicher';
import BottomSheet from '@/components/BottomSheet';
import Fensteraktionen from '@/components/Fensteraktionen';
import FormularFenster from '@/components/FormularFenster';
import InfoHint from '@/components/InfoHint';
import { useFormularEntwurf, versuchFuer, type Versuch } from '@/lib/formularEntwurf';
import { Listenleiste, MehrAnzeigen, Segmente } from '@/components/LotBausteine';
import { useAuth } from '@/app/AuthContext';
import {
  searchCustomers,
  kundenAdressePruefen,
  kundenOhneKundenart,
  kundenZuPruefenAnzahl,
  naechsteKundennummer,
  createCustomer,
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
import Nachladen from '@/components/Nachladen';
import ConfirmDialog from '@/components/ConfirmDialog';
import { Pflichthinweis } from '@/components/Field';
import { List, ListRow } from '@/components/ListRow';
import { AdresseLink, TelefonLink } from '@/components/Kontakt';
import { useToast } from '@/components/Toast';
import { ErrorState, EmptyState, SkeletonList } from '@/components/States';
import KundenImport, { type KundenImportGriff } from './KundenImport';
import { konditionenEntwurf } from '@/lib/kundenKonditionen';
import KundeBearbeiten, { AngabenRueckfrage, KundeFelder, kundeFalsch } from './KundeFormular';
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
  zustellungAn: null,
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
  const navigate = useNavigate();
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
  /*
    DIE NÄCHSTE FREIE KUNDENNUMMER GEHÖRT ZUM FRISCHEN FENSTER (M12): sie ist
    ein Vorschlag, keine Eingabe — sonst hieße schon ein leeres Fenster
    „Entwurf von vorhin“. Kommt sie erst, während jemand tippt, füllt sie das
    noch leere Feld.
  */
  const [nummer, setNummer] = useState('');
  const { wert: form, setzen: setForm, geaendert, verwerfen } = useFormularEntwurf<NewCustomer & { versuch?: Versuch }>(
    'neuer-kunde', useMemo(() => ({ ...LEER, kundennummer: nummer }), [nummer]),
  );
  useEffect(() => {
    if (nummer && geaendert && !form.kundennummer) setForm((alt) => ({ ...alt, kundennummer: nummer }));
    // Nur, wenn der Vorschlag kommt — ein bewusst geleertes Feld bleibt leer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nummer]);
  /** Der Kunde im Fenster „Kunde bearbeiten“; `offen` getrennt, damit er beim Hinausfahren stehen bleibt. */
  const [bearbeitet, setBearbeitet] = useState<WithId<Customer> | null>(null);
  const [bearbeitenOffen, setBearbeitenOffen] = useState(false);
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
    einen begonnenen neuen Kunden beim nächsten „Neuer Kunde“ wieder — das
    Fenster sagt es (E-F11).
  */
  const [formOffen, setFormOffen] = useState(false);
  /** Das Seitenfenster „Bestehende Baustellen übernehmen“. */
  const [uebernahmeOffen, setUebernahmeOffen] = useState(false);
  /** Der Import wählt seine Datei aus dem ⋯ des Seitenkopfs heraus. */
  const kundenImport = useRef<KundenImportGriff>(null);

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
    if (!user) return;
    const falsch = kundeFalsch(form);
    if (falsch) {
      setError(falsch);
      return;
    }
    // PLZ UND E-MAIL MIT RÜCKFRAGE (Runde 6, M6).
    if (!bestaetigt.angaben) {
      const funde = angabenZuPruefen(form);
      if (funde.length > 0) {
        setAngabenFrage(funde);
        return;
      }
    }
    setSpeichert(true);
    setError(null);
    try {
      /*
        GLEICHER NAME IST ERLAUBT — MIT RÜCKFRAGE (Testbericht 30.09.2026,
        M11). Huber und Gruber gibt es oft; vorher wies die Maske jeden
        zweiten ab, auch mit anderer Adresse. Jetzt sagt sie, wen es schon
        gibt und wo, und legt auf Bestätigung trotzdem an. Gefragt wird der
        Server, nicht die geladene Liste: sie kennt den ganzen Bestand.
      */
      if (!trotzdem) {
        // Der eigene erste Versuch ist kein zweiter Kunde.
        const gleiche = (await gleichnamigeKunden(user.companyId, form.name)).filter((k) => k.id !== form.versuch?.kennung);
        if (gleiche.length > 0) {
          setGleichNamig(gleiche);
          return;
        }
      }
      // Ohne Leerzeichen am Rand, wie beim Umbenennen — sonst findet ihn die Frage nach Gleichnamigen nicht (A-15).
      /*
        DIE KENNUNG GEHÖRT ZUM ENTWURF: ein zweiter Versuch nach verlorener
        Antwort legt nichts Zweites an, auch wenn die Seite dazwischen
        verlassen wurde. Mit einem anderen Namen ist es ein anderer Kunde.
      */
      const { versuch: bisher, ...kunde } = form;
      const versuch = versuchFuer(bisher, form.name.trim());
      const { kennung } = versuch;
      setForm((alt) => ({ ...alt, versuch }));
      await createCustomer(user.companyId, { ...kunde, name: form.name.trim() }, kennung);
      // Angeboten, nicht hingeführt (6.5, E-F29): wer drei Kunden hintereinander anlegt, bleibt in der Liste.
      toast.success('Kunde angelegt', { label: 'Akte öffnen', onClick: () => navigate(`/customers/${kennung}`) });
      verwerfen();
      setNummer('');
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

  function uebernahmeSchliessen() {
    setUebernahme(null);
    setUebernahmeOffen(false);
  }

  function neuerKunde() {
    setError(null);
    setFormOffen(true);
    // Der Vorschlag vom Server — scheitert es, bleibt das Feld leer.
    void Promise.resolve()
      .then(() => naechsteKundennummer())
      .then((nr) => setNummer(nr))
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
                              setBearbeitenOffen(true);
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
            // Ein Weg am Listenende (D2-B11): erst das Geladene ganz zeigen, dann nachladen — und das Nachgeladene steht gleich da.
            onMehr={sichtbar.length > gezeigt ? undefined : () => {
              setGrenze((n) => n + KUNDEN_JE_SEITE);
              setGezeigt(grenze + KUNDEN_JE_SEITE);
            }}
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

      <FormularFenster
        open={darfAendern && formOffen}
        titel="Neuen Kunden anlegen"
        art="neu"
        geaendert={geaendert}
        speichert={speichert}
        onSchliessen={() => setFormOffen(false)}
        onVerwerfen={() => { verwerfen(); setError(null); }}
      >
        {(abbrechen) => (
          <form onSubmit={speichern} className="flex flex-col gap-4">
            <div><KundeFelder companyId={user.companyId} idPrefix="kneu" wert={form} setzen={setForm} neu /></div>
            <Pflichthinweis />
            {error && <ErrorState message={error} />}
            <Fensteraktionen
              fest
              about="Neuer Kunde"
              zweit={<Button type="button" variant="secondary" onClick={abbrechen}>Abbrechen</Button>}
              haupt={<Button type="submit" loading={speichert}>Kunde anlegen</Button>}
            />
          </form>
        )}
      </FormularFenster>

      {darfAendern && bearbeitet && (
        <KundeBearbeiten
          key={bearbeitet.id}
          companyId={user.companyId}
          kunde={bearbeitet}
          offen={bearbeitenOffen}
          onSchliessen={() => setBearbeitenOffen(false)}
          onStand={setBearbeitet}
          onGespeichert={() => void nachAenderung()}
        />
      )}

      {/*
        BESTEHENDE BAUSTELLEN ÜBERNEHMEN — erst die Vorschau, geschrieben wird
        erst auf „Übernahme durchführen“. Wegklicken verwirft die Vorschau
        wie „Abbrechen“; geschrieben ist bis dahin nichts.
      */}
      <BottomSheet
        open={darfBaustellenZuordnen && uebernahmeOffen}
        onClose={uebernahmeSchliessen}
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
              <SkeletonList rows={3} />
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
              <Fensteraktionen fest about="Bestehende Baustellen übernehmen"
                haupt={<Button variant="secondary" onClick={uebernahmeSchliessen}>Schließen</Button>} />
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
              <Fensteraktionen
                fest
                about="Bestehende Baustellen übernehmen"
                zweit={<Button variant="ghost" onClick={uebernahmeSchliessen}>Abbrechen</Button>}
                haupt={<Button loading={uebernahmeLaeuft} onClick={uebernahmeAusfuehren}>Übernahme durchführen</Button>}
              />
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

      <AngabenRueckfrage funde={angabenFrage} onAbbrechen={() => setAngabenFrage(null)}
        onTrotzdem={async () => { setAngabenFrage(null); await speichernBestaetigt({ angaben: true }); }} />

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
