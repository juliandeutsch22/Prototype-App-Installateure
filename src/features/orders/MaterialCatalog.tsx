import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import Fensteraktionen from '@/components/Fensteraktionen';
import { imLager, istKnapp, knappGrenze } from './lagerartikel';
import { aufschlagFuer, verkaufspreisVorschlag } from '@/lib/aufschlag';
import { useAuth } from '@/app/AuthContext';
import { darfEinkaufSehen, darfKatalogEinspielen } from '@/lib/permissions';
import {
  katalogAnzahl,
  katalogBeobachten,
  katalogSeite,
  createMaterial,
  updateMaterial,
  deleteMaterial,
  artikelVerwendung,
  artikelAuslaufen,
  artikelEinheitAendern,
  type ArtikelVerwendung,
  type EinheitWechsel,
} from '@/lib/db/materials';
import { einheitNorm } from '@/lib/einheit';
import { gefundenUeberText, type MitNummer } from '@/lib/katalogTreffer';
import { einkaufspreise } from '@/lib/db/kosten';
import type { WithId } from '@/lib/db/core';
import type { Material } from '@/types';
import Card from '@/components/Card';
import Angaben from '@/components/Angaben';
import Button from '@/components/Button';
import { Warnung, Zustand } from '@/components/Badge';
import BottomSheet from '@/components/BottomSheet';
import { Listenleiste, MehrAnzeigen, WeitereAngaben } from '@/components/LotBausteine';
import ConfirmDialog from '@/components/ConfirmDialog';
import { List, ListRow } from '@/components/ListRow';
import { InputField, FormGrid, Pflichthinweis } from '@/components/Field';
import { euro } from '@/lib/betrag';
import { menge as fmtMenge } from '@/lib/menge';
import InfoHint from '@/components/InfoHint';
import { useToast } from '@/components/Toast';
import { ErrorState, EmptyState, SkeletonList } from '@/components/States';
import { leseZahl, preisAlsText, zahlAlsText, zahlOder } from '@/lib/zahl';
import { grundAus } from '@/lib/fehlerGrund';
import { bestellFehler } from './bestellvorschlag';
import ZahlFeld from '@/components/ZahlFeld';
import EinheitFeld from '@/components/EinheitFeld';
import Lieferantenvergleich from '@/features/materials/Lieferantenvergleich';
import { useModul } from '@/lib/useModule';
import { NeuKnopf } from '@/components/Symbolknoepfe';
import Schalter from '@/components/Schalter';

/*
  Die üblichen Mengeneinheiten im Sanitär- und Heizungsbau — als
  Vorschlagsliste, nicht als Zwang: ein Betrieb führt auch Sonderposten, und
  ein Auswahlfeld, das die passende Einheit nicht kennt, ist schlimmer als ein
  freies Feld. Die Liste steht in `@/lib/einheit`, samt der Regel, welche
  Einheit Nachkommastellen nimmt (M27).
*/

/** Gruppen höchstens 20 Zeilen (Regel 4), dann „und N weitere anzeigen“. */
const JE_SEITE = 20;

const empty = {
  name: '',
  category: '',
  stock: '0',
  articleNumber: '',
  /*
    LEER MIT „Stk“ ALS PLATZHALTER (Testbericht 30.09.2026, G2). Als echter
    Wert wurde beim Tippen „StkStk“ daraus; gespeichert wird ohne Angabe
    weiter „Stk“.
  */
  unit: '',
  verkaufspreis: '',
  einkaufspreis: '',
  /*
    VON HAND ANGELEGT HEISST MEIST „LIEGT IM REGAL“ — deshalb vorbelegt (M30).
    Eingespielte Artikel stehen dagegen nur im Katalog, bis jemand sie führt.
  */
  lagerartikel: true,
  mindestmenge: '',
  warengruppe: '',
  // Bestellvorschläge (M04b): bis wohin aufgefüllt und in welchen Schritten bestellt wird.
  sollbestand: '',
  verpackungseinheit: '',
};

/**
 * Materialkatalog (Verwaltung/GF). Ohne diese Pflege bleibt die Bestellansicht
 * für einen neuen Betrieb dauerhaft leer.
 *
 * DER VERKAUFSPREIS steht hier, seit Material auf die Rechnung kommt. Bis
 * dahin war der Katalog bewusst preisfrei — Materialanforderungen sind interne
 * Logistik, der Monteur sagt der Projektleitung, was er braucht, und ein Preis
 * hätte dort nur abgelenkt.
 *
 * Er ändert daran nichts: der Monteur sieht ihn nicht, und die Anforderung
 * trägt ihn auch weiterhin nicht. Gebraucht wird er an genau einer Stelle —
 * wenn das Büro aus den unterschriebenen Handwerksscheinen eine Rechnung
 * stellt. Fehlt er, steht die Zeile dort mit 0,00 € und will ausgefüllt
 * werden; das ist besser als eine erfundene Zahl.
 *
 * DER EINKAUFSPREIS steht seit dem 07.09.2026 daneben, aber nur für die
 * Geschäftsführung. Er ist die Kostenseite und damit Margendaten; die
 * Nachkalkulation rechnete ohne ihn und wies einen Deckungsbeitrag aus, der
 * systematisch zu hoch war. Dass die Verwaltung diesen Katalog pflegt und den
 * Einkaufspreis trotzdem nicht setzen darf, ist kein Widerspruch: die Grenze
 * läuft zwischen den FELDERN, nicht zwischen den Ansichten, und steht hart im
 * Trigger `materials_felder`. Seit dem 29.09.2026 gilt dasselbe fürs LESEN:
 * der Preis liegt in `material_einkaufspreise`, die nur die Spitze liest
 * (offene Punkte B1), und wird beim Öffnen eines Artikels eigens geholt.
 */
/**
 * @param zuBearbeiten Ein Artikel, der beim Öffnen sofort im Formular stehen
 *   soll — so kommt man aus der Bestandsliste mit einem Griff hierher, statt
 *   den Artikel im Katalog noch einmal suchen zu müssen.
 */
export default function MaterialCatalog({
  zuBearbeiten,
  onUebernommen,
  knappImLager = 0,
  suche,
}: {
  zuBearbeiten?: WithId<Material> | null;
  onUebernommen?: () => void;
  /** Wie viele Lagerartikel nach ihrem Bestand knapp sind (gezählt in der Datenbank, `lager_liste`) — für „N knapp“ im Kopf. */
  knappImLager?: number;
  /** Ein Suchbegriff aus der Adresse (`?suche=`, „Suchen oder springen“, E91). */
  suche?: string;
} = {}) {
  const { user, company } = useAuth();
  const aufschlag = company?.rates?.materialaufschlag;
  /** „Knapp ohne Mindestmenge“ des Betriebs (M-15) — auch der Platzhalter der Mindestmenge nennt sie, nicht fest „5“. */
  const grenze = knappGrenze(company);
  /*
    DEN EINKAUFSPREIS SIEHT die Leitung — oder die Verwaltung mit Freigabe
    „Einkaufspreise sehen“ oder „Katalog einspielen“; SETZEN darf ihn die
    Leitung und, wer einspielen darf (Testbericht 30.09.2026, M37). Er ist
    Margendaten; die Grenze zieht die Datenbank.
  */
  const darfKosten = user ? darfEinkaufSehen(user) : false;
  const darfEkSetzen = user ? darfKatalogEinspielen(user) : false;
  /*
    DIE LIEFERANTEN IM ARTIKELBLATT (M03a): Vergleich, Zuordnung und
    Verlauf je eigenem Modulschalter — und nur für die, die Einkaufspreise
    sehen dürfen.
  */
  const vergleichAn = useModul('material.lieferantenvergleich');
  const zuordnenAn = useModul('material.katalogversionen');
  const verlaufAn = useModul('material.katalogpreisverlauf');
  const vorschlaegeAn = useModul('material.bestellvorschlaege');
  const toast = useToast();
  /*
    DER KATALOG SEITENWEISE VOM SERVER (19.10.2026), wie bei „Material
    anfordern“: die ersten Artikel nach Namen, gesucht über den ganzen
    Katalog, „und N weitere“ holt mehr. Bis hierher kam er bis zur Grenze von
    tausend Artikeln, und gesucht wurde nur darin — nach einem DATANORM-Import
    liess sich ein Artikel dahinter hier weder finden noch bearbeiten.
  */
  const [seite, setSeite] = useState<{ zeilen: MitNummer<WithId<Material>>[]; gesamt: number }>({ zeilen: [], gesamt: 0 });
  /** Kam schon eine Seite? Ohne sie ist eine leere Liste keine Auskunft (V10: Fehler ≠ leer). */
  const [geholt, setGeholt] = useState(false);
  /** Wie viele Artikel der ganze Katalog hat — unabhängig von der Suche. */
  const [imKatalog, setImKatalog] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /*
    DER LADEFEHLER HAT SEINEN EIGENEN PLATZ über der Liste. Bis zum Umbau
    teilte er sich die Meldung mit dem Formular, das immer sichtbar war; im
    Seitenfenster sähe ihn sonst niemand.
  */
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  const [form, setForm] = useState(empty);
  const [editId, setEditId] = useState<string | null>(null);
  /** Das Seitenfenster mit dem Formular — für einen neuen wie für einen bestehenden Artikel. */
  const [formOffen, setFormOffen] = useState(false);
  /** Wie viele Zeilen stehen (Regel 4: höchstens 20, dann „und N weitere“). */
  const [gezeigt, setGezeigt] = useState(JE_SEITE);
  /*
    DER EINKAUFSPREIS KOMMT NICHT MIT DEM ARTIKEL (offene Punkte B1). Solange
    er nicht geholt ist, geht er beim Speichern NICHT mit: das leere Feld
    schriebe sonst 0 über den hinterlegten Preis.
  */
  const [ekStand, setEkStand] = useState<'da' | 'laedt' | 'fehlt'>('da');
  /*
    STEHT IN DEN WEITEREN ANGABEN SCHON ETWAS, SIND SIE OFFEN (Regel 9; E72,
    09.11.2026). Festgehalten beim Öffnen des Artikels und beim Eintreffen des
    Einkaufspreises — nicht aus dem Formular gerechnet: wer das letzte Feld
    darin leert, dem klappten sie sonst unter dem Finger zu.
  */
  const [weitereVorbelegt, setWeitereVorbelegt] = useState(false);
  const offenerArtikel = useRef<string | null>(null);
  /*
    DER GEÖFFNETE ARTIKEL SELBST, nicht nur seine Kennung: „Material löschen“
    braucht ihn, und auf der gezeigten Seite muss er nicht stehen — etwa wenn
    er aus der Bestandsliste hereingereicht wurde.
  */
  const [offenesMaterial, setOffenesMaterial] = useState<WithId<Material> | null>(null);
  const [saving, setSaving] = useState(false);
  /*
    DIE RÜCKFRAGE ZUR EINHEIT (M-3, E-F15): steht noch etwas in der alten
    Einheit — Bestand, Anforderungen, Rüstlisten —, nennt die Datenbank die
    Zahlen, und erst nach „Einheit ändern“ ändert sie. `daten`: was danach
    gespeichert wird (die übrigen Felder des Formulars).
  */
  const [einheitFrage, setEinheitFrage] = useState<{
    id: string; frage: Extract<EinheitWechsel, { ergebnis: 'rueckfrage' }>; daten: Partial<Material>;
  } | null>(null);
  const [search, setSearch] = useState(suche ?? '');
  const [toDelete, setToDelete] = useState<WithId<Material> | null>(null);
  /*
    WAS AM ARTIKEL HÄNGT, BEVOR JEMAND BESTÄTIGT (M1, 15.11.2026). Die
    Rückfrage versprach „Bereits erfasste Bestellungen bleiben erhalten“ —
    und dann nahm das Löschen Bestand und Bewegungsprotokoll still mit oder
    scheiterte am Fremdschlüssel mit einem Satz ohne Auskunft. Gefragt wird
    dieselbe Stelle, die das Löschen sperrt (`artikel_verwendung`); `fuer`
    hält die Antwort an ihrem Artikel fest, damit eine späte Antwort nicht in
    die Rückfrage zum nächsten gerät.
  */
  const [pruefung, setPruefung] = useState<{ fuer: string; stand: ArtikelVerwendung | null; fehler: string | null } | null>(null);
  const [aufnehmen, setAufnehmen] = useState(false);
  /** Der Suchbegriff, wie er an den Server geht — kurz nach dem letzten Tastendruck. */
  const [begriff, setBegriff] = useState((suche ?? '').trim());
  /*
    EIN NEUER BEGRIFF AUS DER ADRESSE, AUCH BEI OFFENEM KATALOG (E91): wer
    hier steht und über „Suchen oder springen“ einen anderen Artikel wählt,
    sah sonst die alte Suche. Eigenes Tippen bleibt unberührt.
  */
  const sucheZuletzt = useRef(suche);
  useEffect(() => {
    if (suche === sucheZuletzt.current) return;
    sucheZuletzt.current = suche;
    if (suche !== undefined) setSearch(suche);
  }, [suche]);
  useEffect(() => {
    const t = setTimeout(() => setBegriff(search.trim()), 250);
    return () => clearTimeout(t);
  }, [search]);
  /** Ändert sich im Katalog etwas (oder steht der Kanal wieder), wird die Seite neu geholt. */
  const [katalogStand, setKatalogStand] = useState(0);
  useEffect(() => {
    if (!user) return;
    return katalogBeobachten(user.companyId, () => setKatalogStand((n) => n + 1));
  }, [user]);
  useEffect(() => {
    if (!user) return;
    // Eine überholte Antwort (inzwischen anders gesucht oder mehr verlangt) setzt nichts mehr.
    let weg = false;
    Promise.all([katalogSeite(user.companyId, begriff, gezeigt), katalogAnzahl(user.companyId)])
      .then(([s, anzahl]) => {
        if (weg) return;
        setSeite(s);
        setImKatalog(anzahl);
        setGeholt(true);
        setLadeFehler(null);
      })
      .catch((e: unknown) => { if (!weg) setLadeFehler(grundAus(e, 'Der Katalog konnte nicht geladen werden.')); })
      .finally(() => { if (!weg) setLoading(false); });
    return () => { weg = true; };
  }, [user, begriff, gezeigt, katalogStand]);

  const visible = seite.zeilen;
  const leererKatalog = imKatalog === 0;

  // Knapp über alle Lagerartikel, nicht aus der gezeigten Seite: die kennt nur zwanzig.
  const lowStock = knappImLager;

  useEffect(() => {
    if (!toDelete) return;
    const fuer = toDelete.id;
    let weg = false;
    setPruefung({ fuer, stand: null, fehler: null });
    artikelVerwendung(fuer).then(
      (stand) => { if (!weg) setPruefung({ fuer, stand, fehler: null }); },
      (e: unknown) => {
        if (!weg) setPruefung({ fuer, stand: null, fehler: grundAus(e, 'Die Prüfung kam nicht zurück.') });
      },
    );
    return () => { weg = true; };
  }, [toDelete]);

  function rueckfrageSchliessen() {
    setToDelete(null);
    setPruefung(null);
  }

  /** Ein ausgelaufener Artikel wird wieder angeboten (M1). */
  async function wiederAufnehmen() {
    const m = offenesMaterial;
    if (!m) return;
    setAufnehmen(true);
    setError(null);
    try {
      await artikelAuslaufen(m.id, false);
      setOffenesMaterial({ ...m, ausgelaufen: false, ausgelaufenVonHand: false });
      toast.success(`„${m.name}“ wird wieder angeboten`);
    } catch (err) {
      setError(grundAus(err, 'Der Artikel konnte nicht wieder aufgenommen werden.'));
    } finally {
      setAufnehmen(false);
    }
  }

  /**
   * Von aussen zum Bearbeiten hereingereicht.
   *
   * `onUebernommen` meldet zurueck, dass es angekommen ist — sonst wuerde
   * derselbe Artikel bei jedem Neuzeichnen erneut ins Formular gesetzt und
   * eine begonnene Aenderung dabei verworfen.
   */
  useEffect(() => {
    if (!zuBearbeiten) return;
    startEdit(zuBearbeiten);
    onUebernommen?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zuBearbeiten]);

  function startEdit(m: WithId<Material>) {
    setEditId(m.id);
    setOffenesMaterial(m);
    setError(null);
    setFormOffen(true);
    offenerArtikel.current = m.id;
    ekLaden(m.id);
    // Ein Verkaufspreis von 0 heisst „nicht gepflegt“ (siehe `submit`) und öffnet nichts.
    setWeitereVorbelegt(!!m.warengruppe || m.sollbestand != null || m.verpackungseinheit != null || (m.verkaufspreis ?? 0) > 0);
    setForm({
      name: m.name,
      category: m.category ?? '',
      stock: String(m.stock ?? 0),
      articleNumber: m.articleNumber ?? '',
      unit: m.unit ?? 'Stk',
      verkaufspreis: m.verkaufspreis != null ? preisAlsText(m.verkaufspreis) : '',
      einkaufspreis: '',
      lagerartikel: imLager(m),
      mindestmenge: m.mindestmenge != null ? zahlAlsText(m.mindestmenge) : '',
      warengruppe: m.warengruppe ?? '',
      sollbestand: m.sollbestand != null ? zahlAlsText(m.sollbestand) : '',
      verpackungseinheit: m.verpackungseinheit != null ? zahlAlsText(m.verpackungseinheit) : '',
    });
  }
  /**
   * Den Einkaufspreis eines Artikels ins Formular holen — beim Öffnen, und
   * wieder, wenn sich im Abschnitt „Lieferanten“ eine Zuordnung ändert: dann
   * kann er ein anderer sein, und das Formular schriebe sonst beim Speichern
   * den alten zurück.
   */
  function ekLaden(id: string) {
    if (!darfKosten || !user) return;
    setEkStand('laedt');
    einkaufspreise(user.companyId, [id]).then(
      (preise) => {
        if (offenerArtikel.current !== id) return;
        const ek = preise.get(id);
        setForm((f) => ({ ...f, einkaufspreis: ek != null ? preisAlsText(ek) : '' }));
        if (ek != null) setWeitereVorbelegt(true);
        setEkStand('da');
      },
      () => {
        if (offenerArtikel.current === id) setEkStand('fehlt');
      },
    );
  }

  function reset() {
    setFormOffen(false);
    setEditId(null);
    setOffenesMaterial(null);
    offenerArtikel.current = null;
    setEkStand('da');
    setWeitereVorbelegt(false);
    setForm(empty);
  }

  /** Ein neues Material: leeres Formular im Seitenfenster. */
  function neu() {
    reset();
    setError(null);
    setFormOffen(true);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    // Zentrale Zahlenlesung (M15): „7.500“ ist uneindeutig und wird gemeldet, nicht 0.
    const unlesbar = [form.verkaufspreis, form.einkaufspreis, form.stock, form.mindestmenge, form.sollbestand, form.verpackungseinheit]
      .map((t) => leseZahl(t).fehler)
      .find(Boolean);
    if (unlesbar) {
      setError(unlesbar);
      return;
    }
    // Die Datenbank weist beides ab — hier mit einem Satz, den man versteht (M04b).
    const bestell = bestellFehler(form);
    if (bestell) {
      setError(bestell);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      /*
        LEER HEISST „NICHT GEPFLEGT", NICHT NULL.

        Ein Preis von 0,00 € und ein fehlender Preis sind für die Rechnung
        dasselbe Ergebnis, aber nicht dieselbe Aussage: der eine ist eine
        Entscheidung, der andere eine Lücke. Die Rechnung weist genau die
        Lücken aus — deshalb geht ein leeres Feld als 0 hinein und wird dort
        als „ohne Preis" behandelt.
      */
      const preis = form.verkaufspreis.trim();
      const ek = form.einkaufspreis.trim();
      const bestand = zahlOder(form.stock, 0);
      const data = {
        name: form.name.trim(),
        category: form.category.trim(),
        articleNumber: form.articleNumber.trim(),
        unit: form.unit.trim() || 'Stk',
        verkaufspreis: preis === '' ? 0 : Math.max(0, zahlOder(preis, 0)),
        // M30/M31: ob er im Lager liegt, ab wann er knapp ist, welche Warengruppe den Aufschlag bestimmt.
        lagerartikel: form.lagerartikel,
        mindestmenge: form.lagerartikel && form.mindestmenge.trim() !== ''
          ? Math.max(0, zahlOder(form.mindestmenge, 0))
          : null,
        warengruppe: form.warengruppe.trim() || null,
        /*
          SOLLBESTAND UND VERPACKUNGSEINHEIT (M04b) nur mit dem Modul: ohne
          es stehen die Felder nicht da, und gespeicherte Werte bleiben.
        */
        ...(vorschlaegeAn
          ? {
              sollbestand: form.lagerartikel && form.sollbestand.trim() !== '' ? zahlOder(form.sollbestand, 0) : null,
              verpackungseinheit: form.verpackungseinheit.trim() !== '' ? zahlOder(form.verpackungseinheit, 0) : null,
            }
          : {}),
        /*
          DER EINKAUFSPREIS WANDERT NUR MIT, WENN DIE ROLLE IHN SETZEN DARF.

          Serverseitig lässt die Regel eine Änderung dieses Feldes nur der
          Geschäftsführung durch. Das Formular der Verwaltung kennt den Wert
          gar nicht und trüge eine 0 ein, wo der Chef 3,50 hinterlegt hat —
          gescheitert wäre dann ihr GANZES Speichern, der Knopf täte nichts,
          und niemand wüsste warum. Sie schickt das Feld deshalb nicht mit.
        */
        ...(darfEkSetzen && ekStand === 'da'
          ? { einkaufspreis: ek === '' ? 0 : Math.max(0, zahlOder(ek, 0)) }
          : {}),
      };
      if (editId) {
        /*
          DER BESTAND BLEIBT HIER DRAUSSEN (Testbericht 30.09.2026, M28): er
          ändert sich nur über Wareneingang, Abholung, Retoure oder Inventur,
          jede mit Eintrag im Bewegungsprotokoll. Vorher liess er sich hier
          ohne Grund überschreiben.
        */
        /*
          DIE EINHEIT ZUERST, MIT RÜCKFRAGE (M-3): direkt geschrieben weist
          die Datenbank sie ab, solange etwas in der alten steht. Ein Artikel
          ohne Einheit bekommt eine wie bisher mit dem übrigen Formular.
        */
        const alt = offenesMaterial?.unit?.trim();
        if (alt && einheitNorm(alt) !== einheitNorm(data.unit)) {
          const antwort = await artikelEinheitAendern(editId, data.unit);
          if (antwort.ergebnis === 'rueckfrage') {
            setEinheitFrage({ id: editId, frage: antwort, daten: data });
            return;
          }
        }
        await updateMaterial(editId, data);
      } else {
        await createMaterial(user.companyId, { ...data, stock: form.lagerartikel ? bestand : 0 });
      }
      toast.success(editId ? 'Material gespeichert' : 'Material angelegt');
      reset();
    } catch (err) {
      setError(grundAus(err, 'Das Material konnte nicht gespeichert werden.'));
    } finally {
      setSaving(false);
    }
  }

  if (!user) return null;

  /** Solange etwas im Regal liegt, bleibt der Artikel im Lager — sonst stünde ein Bestand in keiner Lagerliste (M30). */
  const lagerFest = !!editId && form.lagerartikel && zahlOder(form.stock, 0) !== 0;

  return (
    <div className="space-y-6">
      {/*
        DIE LISTE ZUERST, DAS FORMULAR IM SEITENFENSTER (Linie „Lot“,
        Regel 8). Bis zum Umbau stand das Formular als Karte über der Liste:
        wer weit unten auf „Bearbeiten“ tippte, sah oben das Formular
        wechseln und musste zurückrollen. Jetzt öffnet die Zeile den Artikel
        dort, wo man gerade ist.
      */}
      <Card
        title="Katalog"
        anzahl={imKatalog}
        action={
          <>
            {/*
              DER ZUSTAND GEHÖRT ZUM TITEL (E72, 09.11.2026): als drittes
              Element zwischen Titel und Knopf verteilt, schwebte „2 knapp“
              mitten in der Kopfzeile. `mr-auto` rückt ihn an den Titel und
              den Knopf an den rechten Rand.
            */}
            {/* Mit demselben Sprung wie die Kennzahl im Bestand (D3-T12): sie steht hier nicht mehr. */}
            {lowStock > 0 ? <Link to="/lager?filter=knapp" className="link-still mr-auto"><Warnung>{lowStock} knapp</Warnung></Link> : null}
            <NeuKnopf label="Neues Material" onClick={neu} />
          </>
        }
        buendig
      >
        {/* Bündig wie jede Liste: die Leiste gepolstert oben, darunter die Zeilen von Kante zu Kante. */}
        <Listenleiste
          suche={{
            id: 'msearch',
            wert: search,
            onChange: (wert) => {
              setSearch(wert);
              setGezeigt(JE_SEITE);
            },
            platzhalter: 'Name, Kategorie oder Art.-Nr.',
          }}
        />
        <div>
          {/*
            V10 (13.11.2026): scheiterte schon das erste Holen, stand unter der
            Fehlermeldung „Noch kein Material im Katalog“ samt „Erstes Material
            anlegen“ — ein Katalog, der nie gelesen wurde, ist nicht leer.
          */}
          {ladeFehler && (
            <div className="px-4 pb-4">
              <ErrorState message={ladeFehler} onRetry={() => setKatalogStand((n) => n + 1)} />
            </div>
          )}
          {loading ? (
            <div className="px-4 pb-4">
              <SkeletonList rows={4} />
            </div>
          ) : !geholt ? null : visible.length === 0 ? (
            <EmptyState
              // Echte Leere mit dem Regal, keine Treffer mit der Lupe (Planlinie § 6).
              zeichnung={leererKatalog ? 'lager' : 'suche'}
              titel={leererKatalog ? 'Noch kein Material im Katalog' : 'Keine passenden Artikel.'}
              action={
                leererKatalog ? (
                  <Button variant="secondary" onClick={neu}>
                    Erstes Material anlegen
                  </Button>
                ) : (
                  <Button variant="ghost" onClick={() => setSearch('')}>
                    Suche zurücksetzen
                  </Button>
                )
              }
            >
              {leererKatalog
                ? 'Was der Monteur anfordern kann, muss hier stehen.'
                : `Kein Material passt zu „${search}“.`}
            </EmptyState>
          ) : (
            <List>
              {visible.map((m) => {
                const lager = imLager(m);
                const low = lager && istKnapp(m.stock ?? 0, m, grenze);
                const bestand = `${fmtMenge(m.stock ?? 0)} ${m.unit ?? 'Stk'}`;
                return (
                  <ListRow
                    key={m.id}
                    title={m.name}
                    nummer={m.articleNumber || undefined}
                    onOeffnen={() => startEdit(m)}
                    subtitle={
                      // M03a: über die Nummer eines Großhändlers gefunden — dann steht sie dabei.
                      m.category || gefundenUeberText(m)
                        ? <Angaben teile={[m.category, gefundenUeberText(m)]} />
                        : undefined
                    }
                    wert={lager && !low ? bestand : undefined}
                    pfeil
                  >
                    {/*
                      „Ausgelaufen" steht VOR dem Bestand: es erklärt, warum
                      der Artikel in der Materialerfassung nicht mehr
                      auftaucht, und das ist die Frage, mit der jemand hier
                      nachsieht. Ohne Warnzeichen: es ist ein Zustand, zu tun
                      ist nichts.
                    */}
                    {m.ausgelaufen && <Zustand stand="ruht">Ausgelaufen</Zustand>}
                    {!lager ? (
                      // Nur im Katalog (M30): kein Bestand, den jemand prüfen müsste.
                      <span className="text-meta text-ink-muted">Nur Katalog</span>
                    ) : low && (
                      // Das Zeichen braucht sein Wort (D3-14): „⚠ 4 Stk“ sagte nicht, was daran warnt.
                      <Warnung>{bestand} knapp</Warnung>
                    )}
                  </ListRow>
                );
              })}
            </List>
          )}
          <MehrAnzeigen anzahl={Math.max(0, seite.gesamt - visible.length)} onClick={() => setGezeigt((n) => n + JE_SEITE)} />
        </div>
      </Card>

      <BottomSheet
        open={formOffen}
        onClose={reset}
        label={editId ? 'Material bearbeiten' : 'Neues Material'}
        auchBreit
        titel={editId ? 'Material bearbeiten' : 'Neues Material'}
      >
          <form onSubmit={submit} className="formular space-y-4">
            {/*
              AUSGELAUFEN STEHT OBEN (M1): es erklärt, warum der Artikel in
              keiner Auswahl mehr auftaucht — und hier ist der einzige Weg
              zurück. Wer ihn auslaufen liess, sagt der Merker der Datenbank:
              der Betrieb oder der Katalog des Großhändlers.
            */}
            {editId && offenesMaterial?.ausgelaufen && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-meta text-ink-muted">
                  {offenesMaterial.ausgelaufenVonHand
                    ? 'Vom Betrieb auslaufen gelassen.'
                    : 'Ausgelaufen — der Großhändler führt ihn nicht mehr.'}{' '}
                  Er wird nicht mehr angeboten; anfordern lässt er sich nur, solange etwas im Lager liegt.
                </p>
                <Button type="button" variant="ghost" loading={aufnehmen} onClick={wiederAufnehmen}>
                  Wieder aufnehmen
                </Button>
              </div>
            )}
            <FormGrid cols={1}>
              <InputField id="mname" label="Bezeichnung" value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })} required pflicht />
              <InputField id="mcat" label="Kategorie" placeholder="z. B. Sanitär" value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })} />
              <InputField id="mart" label="Artikelnummer" value={form.articleNumber}
                onChange={(e) => setForm({ ...form, articleNumber: e.target.value })} />
              {/*
                DIE EINHEIT IST DAS WORT HINTER DER ZAHL — mehr nicht.
              
                Aus dem Betrieb kam die Frage, wofür das Feld überhaupt da ist,
                und im Bestand stand daraufhin „100 20cm frei". Das ist die
                richtige Frage zur falschen Zeit gewesen: das Feld sagte nirgends,
                was es will, und eine Abmessung ist dort das Naheliegendste.
                Jetzt schlägt es die üblichen Einheiten vor und erklärt sich.
              */}
              <div className="feld-mit-hilfe">
                <div className="grow">
                  <EinheitFeld id="munit" value={form.unit || 'Stk'} onChange={(unit) => setForm({ ...form, unit })} />
                </div>
                <InfoHint about="die Einheit">
                  Das Wort hinter der Zahl — „100 Stk“, „30 m“. Sie beschriftet nur die Menge: im Katalog, im Lager und beim Wareneingang.
                  Auf Rechnungen und Angeboten wirkt sie nicht — dort trägt jede Position ihre
                  eigene Einheit. <strong>Eine Abmessung gehört nicht hierher</strong>: aus „20cm“
                  wird im Bestand „100 20cm frei“. Die Größe gehört in die Bezeichnung
                  („Kupferrohr 20 cm“) oder in die Artikelnummer.
                </InfoHint>
              </div>
            </FormGrid>
            {/*
              KATALOG UND LAGER GETRENNT (Testbericht 30.09.2026, M30). Nicht jeder
              Katalogartikel liegt im Regal; erst dieser Schalter führt ihn im Lager.
            */}
            <div className="space-y-1">
              <Schalter
                id="mlager"
                label="Im Lager führen"
                an={form.lagerartikel}
                gesperrt={lagerFest}
                onChange={(wert) => setForm({ ...form, lagerartikel: wert })}
                aria-describedby={lagerFest ? 'mlager-fest' : undefined}
                zusatz={
                  <InfoHint about="Im Lager führen">
                    Aus steht der Artikel nur im Katalog: anforderbar und verrechenbar, aber in keiner
                    Lagerliste.
                  </InfoHint>
                }
              />
              {lagerFest && (
                <p id="mlager-fest" className="text-meta text-ink-muted">
                  Liegt im Lager — abschalten geht erst, wenn der Bestand auf null berichtigt ist.
                </p>
              )}
            </div>
            <FormGrid cols={1}>
              {!form.lagerartikel ? null : editId ? (
                <div className="flex flex-col gap-1.5">
                  <p className="flex flex-wrap items-center gap-1 text-meta text-ink-muted">
                    Lagerbestand
                    <InfoHint about="der Lagerbestand">
                      Er ändert sich im Lager beim Artikel: über „Wareneingang“ oder „Bestand berichtigen“,
                      beides mit Eintrag im Bewegungsprotokoll.
                    </InfoHint>
                  </p>
                  <p className="text-fliess text-ink">
                    {fmtMenge(zahlOder(form.stock, 0))} {form.unit || 'Stk'}
                  </p>
                </div>
              ) : (
                <ZahlFeld id="mstock" label="Anfangsbestand" value={form.stock}
                  onChange={(t) => setForm({ ...form, stock: t })} required pflicht />
              )}
              {form.lagerartikel && (
                <ZahlFeld id="mmin" label="Mindestmenge" placeholder={grenze === null ? 'leer = keine Warnung' : `leer = knapp ab ${fmtMenge(grenze)} frei`}
                  value={form.mindestmenge} onChange={(t) => setForm({ ...form, mindestmenge: t })} />
              )}
            </FormGrid>
            {/*
              SELTENES ZUGEKLAPPT (Leitfaden Regel 9; E72, 09.11.2026): bis zu
              13 Felder standen offen untereinander. Warengruppe, Sollbestand,
              Verpackungseinheit und Preise kommen meist aus dem DATANORM-Katalog
              oder werden einmal gepflegt; angelegt wird mit Bezeichnung,
              Einheit und Bestand. Steht schon etwas darin, sind sie offen.
            */}
            <WeitereAngaben
              key={editId ?? 'neu'}
              offen={weitereVorbelegt}
              zusatz={['Warengruppe', vorschlaegeAn && form.lagerartikel && 'Sollbestand', vorschlaegeAn && 'Verpackungseinheit', 'Preise'].filter(Boolean).join(', ')}
            >
              <FormGrid cols={1}>
                <InputField id="mwg" label="Warengruppe" placeholder="aus DATANORM, z. B. 1201" value={form.warengruppe}
                  onChange={(e) => setForm({ ...form, warengruppe: e.target.value })} />
                {vorschlaegeAn && form.lagerartikel && (
                  <ZahlFeld id="msoll" label="Sollbestand" placeholder="leer = bis zur Mindestmenge"
                    value={form.sollbestand} onChange={(t) => setForm({ ...form, sollbestand: t })} />
                )}
                {vorschlaegeAn && (
                  <ZahlFeld id="mvpe" label="Verpackungseinheit" placeholder="leer = unbekannt"
                    value={form.verpackungseinheit} onChange={(t) => setForm({ ...form, verpackungseinheit: t })} />
                )}
                <div className="flex flex-col gap-1.5">
                  <ZahlFeld
                    id="mpreis"
                    label="Verkaufspreis netto je Einheit (€)"
                    placeholder="leer = nicht gepflegt"
                    value={form.verkaufspreis}
                    onChange={(t) => setForm({ ...form, verkaufspreis: t })}
                  />
                  {offenesMaterial?.verkaufspreisKalkuliert && (
                    <p className="text-meta text-ink-muted">
                      Aus Einkauf und Aufschlag gerechnet. Von Hand geändert bleibt er fest.
                    </p>
                  )}
                  {/*
                    DER VORSCHLAG AUS EINKAUF PLUS AUFSCHLAG (M31) — nur ein
                    Vorschlag: der Verkaufspreis ist die Kalkulation des Betriebs
                    und bleibt, was hier steht, bis jemand übernimmt.
                  */}
                  {(() => {
                    if (!darfKosten || ekStand !== 'da') return null;
                    const ek = leseZahl(form.einkaufspreis).wert;
                    const vorschlag = verkaufspreisVorschlag(ek, aufschlag, form.warengruppe);
                    if (vorschlag == null) return null;
                    const prozent = aufschlagFuer(aufschlag, form.warengruppe);
                    return (
                      <p className="flex flex-wrap items-center gap-2 text-meta text-ink-muted">
                        <span>Vorschlag: {euro(vorschlag)} (Einkauf + {fmtMenge(prozent ?? 0)} %)</span>
                        <Button type="button" variant="ghost" onClick={() => setForm({ ...form, verkaufspreis: preisAlsText(vorschlag) })}>
                          Übernehmen
                        </Button>
                      </p>
                    );
                  })()}
                </div>
                {/*
                  Der EINKAUFSPREIS steht nur der Geschäftsführung offen: er ist
                  die Grundlage der Nachkalkulation, also Margendaten. SETZEN kann
                  ihn nur sie — das verweigert die Datenbank allen anderen
                  (Trigger `materials_felder`), und seit dem 29.09.2026 LESEN auch
                  nur sie (`material_einkaufspreise`, offene Punkte B1).
                */}
                {darfKosten && (
                  <div className="flex flex-col gap-1.5">
                    <ZahlFeld
                      id="mek"
                      label="Einkaufspreis netto je Einheit (€)"
                      placeholder={ekStand === 'laedt' ? 'wird geladen …' : 'leer = nicht gepflegt'}
                      disabled={ekStand !== 'da' || !darfEkSetzen}
                      value={form.einkaufspreis}
                      onChange={(t) => setForm({ ...form, einkaufspreis: t })}
                    />
                    {ekStand === 'fehlt' && (
                      <p className="text-meta text-ink-muted">
                        Der Einkaufspreis konnte nicht geladen werden — er bleibt beim Speichern, wie er ist.
                      </p>
                    )}
                  </div>
                )}
              </FormGrid>
            </WeitereAngaben>
            <Pflichthinweis />
            {error && <ErrorState message={error} />}
            {/* U4: Unumkehrbares („Material löschen …“) im ⋯, nicht neben „Speichern“. */}
            <Fensteraktionen
              about="Material"
              haupt={<Button type="submit" loading={saving}>{editId ? 'Speichern' : 'Material anlegen'}</Button>}
              zweit={<Button type="button" variant="ghost" onClick={reset}>Abbrechen</Button>}
              weitere={editId ? [{
                label: 'Material löschen …',
                danger: true,
                onSelect: () => {
                  const m = offenesMaterial;
                  // Die Rückfrage steht allein, nicht hinter dem Fenster.
                  if (m) {
                    reset();
                    setToDelete(m);
                  }
                },
              }] : []}
            />
          </form>
          {editId && darfKosten && vergleichAn && (
            <div className="mt-6 border-t border-line pt-4">
              <Lieferantenvergleich
                key={editId}
                materialId={editId}
                einheit={form.unit || 'Stk'}
                darfZuordnen={darfEkSetzen}
                zuordnenAn={zuordnenAn}
                verlaufAn={verlaufAn}
                onGeaendert={() => ekLaden(editId)}
              />
            </div>
          )}
      </BottomSheet>

      <ConfirmDialog
        open={!!einheitFrage}
        title={einheitFrage ? `Einheit von „${einheitFrage.frage.alt}“ auf „${einheitFrage.frage.neu}“ ändern?` : ''}
        message={einheitFrage && einheitFrage.frage.gruende.length > 0
          ? `In „${einheitFrage.frage.alt}“ steht noch:`
          : ''}
        confirmLabel="Einheit ändern"
        confirmTone="primary"
        onCancel={() => setEinheitFrage(null)}
        onConfirm={async () => {
          const f = einheitFrage;
          if (!f) return;
          const antwort = await artikelEinheitAendern(f.id, f.frage.neu, f.frage.stand);
          if (antwort.ergebnis === 'rueckfrage') {
            // Inzwischen hat sich eine Zahl bewegt: dieselbe Frage mit den neuen Zahlen.
            setEinheitFrage({ ...f, frage: antwort });
            toast.info('Inzwischen hat sich etwas geändert — bitte die neuen Zahlen prüfen.');
            return;
          }
          await updateMaterial(f.id, f.daten);
          setEinheitFrage(null);
          toast.success('Material gespeichert');
          reset();
        }}
      >
        {einheitFrage && (
          <div className="space-y-3">
            {einheitFrage.frage.gruende.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-fliess text-ink">
                {einheitFrage.frage.gruende.map((g) => <li key={g}>{g}</li>)}
              </ul>
            )}
            {einheitFrage.frage.hinweise.length > 0 && (
              <>
                <p className="text-fliess text-ink">Diese Zahlen bleiben stehen und gelten danach je {einheitFrage.frage.neu}:</p>
                <ul className="list-disc space-y-1 pl-5 text-fliess text-ink">
                  {einheitFrage.frage.hinweise.map((h) => <li key={h}>{h}</li>)}
                </ul>
              </>
            )}
            <p className="text-meta text-ink-muted">
              Nichts wird umgerechnet — die Zahlen bleiben, nur die Einheit wechselt. Stimmt eine Zahl in
              der neuen Einheit nicht, danach im Lager den Bestand berichtigen.
            </p>
          </div>
        )}
      </ConfirmDialog>

      <Rueckfrage
        artikel={toDelete}
        pruefung={toDelete && pruefung?.fuer === toDelete.id ? pruefung : null}
        onCancel={rueckfrageSchliessen}
        onLoeschen={async (m) => {
          if (editId === m.id) reset();
          await deleteMaterial(m.id);
          toast.success('Material gelöscht');
          rueckfrageSchliessen();
        }}
        onAuslaufen={async (m) => {
          await artikelAuslaufen(m.id, true);
          toast.success(`„${m.name}“ läuft aus`);
          rueckfrageSchliessen();
        }}
      />
    </div>
  );
}

/**
 * Die Rückfrage zu „Material löschen …“ (M1, 15.11.2026) — vier Fassungen
 * aus einer Antwort der Datenbank:
 *
 * - noch keine Antwort: „Löschen“ gesperrt, sonst ginge der Tipp an der
 *   Auskunft vorbei;
 * - nichts hängt daran: Löschen wie bisher;
 * - etwas hängt daran: was, und „Auslaufen lassen“ statt „Löschen“ — die
 *   Datenbank wiese das Löschen ohnehin ab;
 * - schon ausgelaufen und etwas hängt daran: nur die Auskunft.
 *
 * Kam keine Antwort (kein Netz), bleibt Löschen möglich: die Sperre sitzt in
 * der Datenbank und nennt dann selbst den Grund.
 */
function Rueckfrage({
  artikel,
  pruefung,
  onCancel,
  onLoeschen,
  onAuslaufen,
}: {
  artikel: WithId<Material> | null;
  pruefung: { stand: ArtikelVerwendung | null; fehler: string | null } | null;
  onCancel: () => void;
  onLoeschen: (m: WithId<Material>) => Promise<void>;
  onAuslaufen: (m: WithId<Material>) => Promise<void>;
}) {
  const name = artikel ? `„${artikel.name}“` : '';
  const imWeg = pruefung?.stand?.imWeg ?? [];
  const belegt = imWeg.length > 0;
  const schonAus = belegt && !!pruefung?.stand?.ausgelaufen;
  const laedt = !!artikel && !pruefung?.stand && !pruefung?.fehler;

  const liste = (
    <ul className="list-disc space-y-1 pl-5 text-fliess text-ink">
      {imWeg.map((grund) => <li key={grund}>{grund}</li>)}
    </ul>
  );

  /*
    JEDE FASSUNG IST DASSELBE FENSTER: alle drei Zweige geben als oberstes
    Element einen `ConfirmDialog` zurück, React tauscht also nur seine
    Angaben. Kommt die Antwort, während die Rückfrage schon offen ist, bleibt
    der Fokus im Fenster, und nichts springt auf und zu.
  */
  if (artikel && schonAus) {
    return (
      <ConfirmDialog
        open
        nurSchliessen
        title="Löschen geht nicht"
        message={`${name} ist schon ausgelaufen. Endgültig löschen geht erst, wenn nichts mehr daran hängt:`}
        onConfirm={onCancel}
        onCancel={onCancel}
      >
        {liste}
      </ConfirmDialog>
    );
  }

  if (artikel && belegt) {
    return (
      <ConfirmDialog
        open
        title="Auslaufen lassen statt löschen?"
        message={`${name} lässt sich nicht löschen — daran hängen:`}
        confirmLabel="Auslaufen lassen"
        confirmTone="primary"
        onConfirm={() => onAuslaufen(artikel)}
        onCancel={onCancel}
      >
        {liste}
        <p className="mt-3 text-meta text-ink-muted">
          Ausgelaufen wird er am Schein, in Rüstlisten, Angeboten, auf der Einkaufsliste und in den
          Bestellvorschlägen nicht mehr angeboten; anfordern lässt er sich nur, solange etwas im Lager liegt.
          Wo er schon steht, bleibt er lesbar. Zurück holt ihn „Wieder aufnehmen“ im Artikel.
        </p>
      </ConfirmDialog>
    );
  }

  return (
    <ConfirmDialog
      open={!!artikel}
      title="Material löschen?"
      gesperrt={laedt}
      message={
        !artikel
          ? ''
          : laedt
            ? `Es wird geprüft, was an ${name} hängt …`
            : pruefung?.fehler
              ? `${name} wird aus dem Katalog entfernt. Was daran hängt, ließ sich nicht prüfen: ${pruefung.fehler} Hängt etwas daran, lehnt die Datenbank das Löschen mit dem Grund ab.`
              : `${name} wird endgültig aus dem Katalog entfernt. Daran hängt nichts — kein Bestand, keine Buchung, keine Anforderung, keine Rüstliste, kein Schein.`
      }
      onCancel={onCancel}
      onConfirm={async () => {
        if (artikel) await onLoeschen(artikel);
      }}
    />
  );
}

