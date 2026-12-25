import TimerEinstellungen from './TimerEinstellungen';
import MonatsabschlussEinstellung from './MonatsabschlussEinstellung';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useAuth } from '@/app/AuthContext';
import { useModul } from '@/lib/useModule';
import { updateCompany, naechsteNummernImJahr, rechnungsvorgabenSpeichern, type NaechsteNummernImJahr } from '@/lib/db/company';
import BelegMailEinstellungen from './BelegMailEinstellungen';
import AnnahmeRechtstexte from './AnnahmeRechtstexte';
import { kostensaetze } from '@/lib/db/kosten';
import { STUFEN, satzName, stufeLeerHeisst, type Stufe } from '@/lib/einstufung';
import { verkaufspreiseVorschlagen } from '@/lib/db/materials';
import MaterialaufschlagFelder from './MaterialaufschlagFelder';
import { praefixeVon, praefixPutzen, praefixFehler, belegNummer, schemaIm, PRAEFIX_MAX } from '@/lib/praefixe';
import RechnungsnummernKarte from './RechnungsnummernKarte';
import { listUsers } from '@/lib/db/users';
import { INVOICE_DEFAULTS, RUECKLASS_NAME, RUECKLASS_VORGABE } from '@/features/invoices/assemble';
import { isTopLevel } from '@/lib/permissions';
import type { AppUser, InvoiceRates } from '@/types';
import Card from '@/components/Card';
import ConfirmDialog from '@/components/ConfirmDialog';
import Hinweiszeile from '@/components/Hinweiszeile';
import LohnregelnKarte from './LohnregelnKarte';
import { useInhaltUebernehmen } from '@/lib/useInhaltUebernehmen';
import KatalogEinstellungenKarte from './KatalogEinstellungenKarte';
import LagerKnappKarte from './LagerKnappKarte';
import SonderurlaubKarte from './SonderurlaubKarte';
import BasiszinsVerlauf from './BasiszinsVerlauf';
import Button from '@/components/Button';
import Speicherleiste from '@/components/Speicherleiste';
import RowMenu from '@/components/RowMenu';
import PageHeader from '@/components/PageHeader';
import { InputField, SelectField, FormGrid } from '@/components/Field';
import PersonPicker from '@/components/PersonPicker';
import InfoHint from '@/components/InfoHint';
import { useToast } from '@/components/Toast';
import { WeitereAngaben } from '@/components/LotBausteine';
import { ErrorState } from '@/components/States';
import { grundAus } from '@/lib/fehlerGrund';
import { euro, euroBetrag } from '@/lib/betrag';
import { mahnspesenBefund } from '@/features/invoices/mahnung';
import { unlesbareZahlIn, zahlOder } from '@/lib/zahl';
import ZahlFeld, { ZahlWertFeld } from '@/components/ZahlFeld';
import Schalter from '@/components/Schalter';

/** Zahl aus einem Eingabefeld — akzeptiert Komma wie Punkt. */
function num(v: string, fallback: number): number {
  // Leer bleibt 0 wie bisher (`Number('')`) — sonst spränge ein geleertes
  // Feld beim Tippen auf die Vorgabe zurück.
  const n = v.trim() === '' ? 0 : zahlOder(v, NaN);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Einstellungen der Geschäftsführung: Stundensätze und Zuschläge.
 *
 * Zuschläge sind Anteile des Stundensatzes, keine eigenen Beträge — eine
 * Preiserhöhung beim Grundsatz zieht damit automatisch durch. Die Vorschau
 * zeigt sofort, was eine Nacht- oder Notdienststunde tatsächlich kostet.
 */
/**
 * Monate und die Zahl ihrer Tage — für die Auswahl des Verfallsstichtags.
 *
 * DER 29. FEBRUAR STEHT BEWUSST NICHT ZUR WAHL. Es gibt ihn nur jedes vierte
 * Jahr; ein Verfallstag, der in drei von vier Jahren gar nicht eintritt, ist
 * keine Regel, sondern eine Falle. Dieselbe Grenze zieht die Datenbank.
 */
const MONATE = [
  ['01', 'Jänner', 31], ['02', 'Februar', 28], ['03', 'März', 31],
  ['04', 'April', 30], ['05', 'Mai', 31], ['06', 'Juni', 30],
  ['07', 'Juli', 31], ['08', 'August', 31], ['09', 'September', 30],
  ['10', 'Oktober', 31], ['11', 'November', 30], ['12', 'Dezember', 31],
] as const;

/**
 * Welche Unterseite der Einstellungen diese Ansicht zeigt.
 *
 * BIS ZUM 24.09.2026 WAR DAS EINE SEITE: unter „Sätze und Kosten" standen
 * auch Urlaubsjahr, Nummernkreise, Genehmigende und der Wochenplan — 5 000 px
 * am Telefon mit sechs Speichern-Knöpfen, und die Überschrift hiess
 * „Einstellungen" (Prüflauf, D10). Die Karten sind geblieben, wie sie waren;
 * sie stehen jetzt dort, wo man sie sucht.
 */
export type EinstellungsTeil = 'saetze' | 'rechnung' | 'nummern' | 'personal';

const KOPF: Record<EinstellungsTeil, { titel: string; unter: string }> = {
  saetze: { titel: 'Sätze und Kosten', unter: 'Stundensätze, Zuschläge und Kostensätze' },
  rechnung: { titel: 'Rechnungsvorgaben', unter: 'Zahlungsziel, Skonto, Mahnspesen und Basiszinssatz' },
  nummern: { titel: 'Nummernkreise', unter: 'Vorsätze der Nummern und Kennzeichen' },
  personal: { titel: 'Personal', unter: 'Urlaubsjahr, Genehmigung und Wochenplan' },
};

export default function SettingsView({ teil = 'saetze' }: { teil?: EinstellungsTeil }) {
  const { user, company, reloadCompany } = useAuth();
  const onlineAnnahme = useModul('angebote.online_annahme');
  const toast = useToast();
  const [rates, setRates] = useState<InvoiceRates>(INVOICE_DEFAULTS);
  const [zuruecksetzenFragen, setZuruecksetzenFragen] = useState(false);
  /** Vorschlag für den Grund der Steuerbefreiung auf Rechnungen mit 0 % (A2). */
  const [steuerbefreiungVorgabe, setSteuerbefreiungVorgabe] = useState('');
  /**
   * Interne Kostensätze — was eine Stunde den BETRIEB kostet.
   *
   * Bewusst getrennt von den Verrechnungssätzen darüber. Wer beide
   * verwechselt, bekommt in der Nachkalkulation eine Marge von null und hält
   * sie für ein Ergebnis.
   *
   * LEER HEISST LEER, und das ist der Kern dieser Zeile. Vorher standen hier
   * 42 und 28 als „Hausnummer" — sichtbar im Formular, aber nirgends
   * gespeichert. Das ergab zwei Fehler auf einmal: die Nachkalkulation meldete
   * „Kostensätze fehlen", während daneben zwei gefüllte Felder standen, und
   * wer aus einem beliebigen anderen Grund auf Speichern drückte, schrieb
   * eine erfundene Zahl fest, auf der danach jede Marge des Betriebs beruhte.
   *
   * Als Text gehalten, weil eine Zahl kein „noch nichts eingetragen" kennt.
   */
  const [costRates, setCostRates] = useState({ fach: '', helper: '' });
  /** Kosten je Stufe (4.1) — als Text wie die übrigen Kostensätze; leer heisst „wie Facharbeiter bzw. Helfer“. */
  const [costStufen, setCostStufen] = useState<Partial<Record<Stufe, string>>>({});
  const [saving, setSaving] = useState(false);
  /*
    DER FEHLER WEISS, WO ER HINGEHÖRT. Vorher gab es einen für die ganze
    Seite, angezeigt unter „Sätze speichern" — scheiterte das Speichern der
    Nummernkreise, stand die Meldung zwei Karten weiter oben.
  */
  const [error, setError] = useState<{ wo: string; text: string } | null>(null);

  /**
   * Wer Urlaub genehmigen darf — eine betriebliche Festlegung, keine
   * Eigenschaft der Software. In dem einen Betrieb entscheidet die
   * Buchhaltung, im anderen ein Vorarbeiter, im dritten nur der Chef.
   */
  const [genehmiger, setGenehmiger] = useState<string[]>([]);
  const [nutzer, setNutzer] = useState<AppUser[]>([]);
  const [genehmigerSpeichert, setGenehmigerSpeichert] = useState(false);
  const darfGenehmigerSetzen = user ? isTopLevel(user.role) : false;

  /**
   * Wie nicht verbrauchter Urlaub zum Jahreswechsel behandelt wird.
   *
   * Der Stichtag steht als Monat und Tag getrennt, weil ein `<input
   * type="date">` ein Jahr verlangt — und das Jahr wäre hier eine Lüge: die
   * Regel wiederholt sich jedes Jahr.
   */
  const [rechnungsarten, setRechnungsarten] = useState(false);
  const [wochenplanFuerAlle, setWochenplanFuerAlle] = useState(false);
  /** Die Projektleitung im Einsatzplan (M38) — ab Werk aus. */
  const [plImPlan, setPlImPlan] = useState(false);
  /** Geschäftsführung und Administrator im Einsatzplan (V12, E2). */
  const [leitungImPlan, setLeitungImPlan] = useState(false);
  const [kalenderAbo, setKalenderAbo] = useState(false);
  const [pushKundenname, setPushKundenname] = useState(false);
  const [wochenplanSpeichert, setWochenplanSpeichert] = useState(false);
  const [dezemberHalbtage, setDezemberHalbtage] = useState(true);
  const [dezemberSpeichert, setDezemberSpeichert] = useState(false);
  const [uebertrag, setUebertrag] = useState<'verjaehrung' | 'stichtag'>('verjaehrung');
  const [eintrittAliquot, setEintrittAliquot] = useState<'taggenau' | 'zwoelftel'>('taggenau');
  const [stichtagMonat, setStichtagMonat] = useState('03');
  const [stichtagTag, setStichtagTag] = useState('31');
  const [beginnMonat, setBeginnMonat] = useState('01');
  const [beginnTag, setBeginnTag] = useState('01');
  const [uebertragSpeichert, setUebertragSpeichert] = useState(false);
  /*
    DIE VIER VORSÄTZE. Was der Betrieb noch nicht festgelegt hat, kommt aus
    `PRAEFIX_VORGABE` — ausser beim Kennzeichen, das hat mit Absicht keine:
    `WZ` stand fest im Code und ist der Kenner eines bestimmten Bezirks.
  */
  const [vorsaetze, setVorsaetze] = useState(() => praefixeVon(company));
  const [vorsaetzeSpeichert, setVorsaetzeSpeichert] = useState(false);
  /*
    WAS DER ZÄHLER ALS NÄCHSTES VERGIBT — nicht ein festes Beispiel. Bis zum
    Launch-Check (25.09.2026, K6) stand hier PR-2026-0001, während schon
    PR-2026-0003 existierte. `null` heisst: noch nicht geladen oder nicht
    ladbar; dann steht nur das Format da, ausdrücklich als Beispiel.
  */
  const [naechste, setNaechste] = useState<NaechsteNummernImJahr | null>(null);

  /*
    JE KARTE NUR IHRE WERTE ÜBERNEHMEN (P10): nach dem Speichern einer Karte
    lädt die Seite den Betrieb neu — ein neues Objekt. Am Inhalt verglichen
    bleiben ungespeicherte Eingaben der anderen Karten stehen.
  */
  useInhaltUebernehmen(
    { rates: company?.rates ?? null, steuer: company?.steuerbefreiungVorgabe ?? '' },
    ({ rates: r, steuer }) => {
      if (r) setRates({ ...INVOICE_DEFAULTS, ...r });
      setSteuerbefreiungVorgabe(steuer);
    },
  );
  useInhaltUebernehmen(company?.vacationApprovers ?? [], setGenehmiger);
  // Der Betrieb kommt womöglich erst nach dem ersten Zeichnen an; ohne diese
  // Übernahme stünden hier die Vorgaben statt der gespeicherten Vorsätze.
  useInhaltUebernehmen(praefixeVon(company), setVorsaetze);
  useInhaltUebernehmen(company?.rechnungsarten ?? false, setRechnungsarten);
  useInhaltUebernehmen(
    {
      alle: company?.wochenplanFuerAlle ?? false,
      pl: company?.projektleitungImEinsatzplan === true,
      leitung: company?.leitungImEinsatzplan === true,
      abo: company?.kalenderAboErlaubt === true,
      kundenname: company?.pushKundenname === true,
    },
    (w) => {
      setWochenplanFuerAlle(w.alle);
      setPlImPlan(w.pl);
      setLeitungImPlan(w.leitung);
      setKalenderAbo(w.abo);
      setPushKundenname(w.kundenname);
    },
  );
  useInhaltUebernehmen(company?.dezemberHalbtage !== false, setDezemberHalbtage);
  useInhaltUebernehmen(
    {
      beginn: company?.urlaubJahresbeginn ?? '01-01',
      uebertrag: company?.urlaubUebertrag ?? 'verjaehrung',
      aliquot: company?.urlaubEintrittAliquot === 'zwoelftel' ? 'zwoelftel' as const : 'taggenau' as const,
      stichtag: company?.urlaubStichtag ?? null,
    },
    (w) => {
      setBeginnMonat(w.beginn.slice(0, 2));
      setBeginnTag(w.beginn.slice(3, 5));
      setUebertrag(w.uebertrag);
      setEintrittAliquot(w.aliquot);
      if (w.stichtag) {
        const [m, d] = w.stichtag.split('-');
        setStichtagMonat(m);
        setStichtagTag(d);
      }
    },
  );

  useEffect(() => {
    if (!user || !darfGenehmigerSetzen) return;
    listUsers(user.companyId).then(setNutzer).catch(() => setNutzer([]));
  }, [user, darfGenehmigerSetzen]);

  useEffect(() => {
    if (teil !== 'nummern' || !darfGenehmigerSetzen) return;
    let weg = false;
    /*
      DAS JAHR VOM SERVER (Durchsicht 15.11.2026, G12): vergeben wird im
      laufenden Jahr in Wien; ein Gerät mit falscher Uhr zeigte hier sonst
      eine Nummer aus einem Kreis, den es nicht gibt.
    */
    naechsteNummernImJahr()
      .then((n) => !weg && setNaechste(n))
      .catch(() => !weg && setNaechste(null));
    return () => {
      weg = true;
    };
  }, [teil, darfGenehmigerSetzen, company?.nummernschema]);

  /**
   * Zur Auswahl stehen alle AKTIVEN ausser der Leitung.
   *
   * Geschaeftsfuehrung und Administration koennen ohnehin immer entscheiden
   * und stehen deshalb nicht in der Liste. Waeren sie abwaehlbar, koennte eine
   * Fehleingabe den ganzen Betrieb aussperren — und niemand koennte sie
   * zuruecknehmen, weil auch das Aendern dieser Liste ihnen vorbehalten ist.
   */
  const auswaehlbar = useMemo(
    () =>
      nutzer
        .filter(
          (u) =>
            u.active !== false &&
            u.role !== 'Geschäftsführung' &&
            u.role !== 'Administrator',
        )
        .sort((a, b) => a.name.localeCompare(b.name, 'de')),
    [nutzer],
  );

  const immerDabei = useMemo(
    () =>
      nutzer
        .filter(
          (u) =>
            u.active !== false &&
            (u.role === 'Geschäftsführung' || u.role === 'Administrator'),
        )
        .map((u) => u.name),
    [nutzer],
  );

  async function genehmigerSpeichern() {
    if (!user) return;
    setGenehmigerSpeichert(true);
    setError(null);
    try {
      await updateCompany(user.companyId, { vacationApprovers: genehmiger });
      await reloadCompany();
      toast.success('Genehmigende gespeichert');
    } catch (err) {
      setError({ wo: 'genehmiger', text: grundAus(err, 'Die Genehmigenden konnten nicht gespeichert werden.') });
    } finally {
      setGenehmigerSpeichert(false);
    }
  }

  /**
   * WAS HIER NICHT PASSIERT: die Auswahl auf gültige Tage je Monat prüfen.
   *
   * Das tut die Datenbank (`companies_urlaub_stichtag_check`), und zwar für
   * jeden Weg hinein — nicht nur für diese Maske. Die Auswahlfelder bieten
   * deshalb gar nicht erst den 31. Februar an; käme er doch durch, wiese ihn
   * der Server ab, und die Meldung stünde hier. Eine Prüfung im Browser
   * ALLEIN wäre eine Zusage, die niemand einhält.
   */
  /**
   * Die Vorsätze speichern.
   *
   * SIE GELTEN AB JETZT UND NICHT RÜCKWIRKEND. Eine ausgestellte Rechnung
   * behält ihre Nummer — `app.rechnung_eingefroren` lässt sie ohnehin nicht
   * mehr ändern (§ 132 BAO). Das steht auch am Kasten, denn sonst erwartet
   * jemand, dass die alten Belege mitwandern.
   *
   * Geprüft wird hier UND in der Datenbank (`companies_praefix_*`). Der Wert
   * landet im Dateinamen des PDFs und in der CSV für den Steuerberater; eine
   * Prüfung allein im Browser wäre eine Zusage, die niemand einhält.
   */
  async function vorsaetzeSpeichern() {
    if (!user) return;
    const fehler = (['rechnung', 'angebot', 'baustelle', 'kennzeichen'] as const)
      .map((k) => praefixFehler(vorsaetze[k]))
      .find(Boolean);
    if (fehler) {
      setError({ wo: 'nummern', text: fehler });
      return;
    }
    setVorsaetzeSpeichert(true);
    setError(null);
    try {
      await updateCompany(user.companyId, {
        praefixRechnung: vorsaetze.rechnung,
        praefixAngebot: vorsaetze.angebot,
        praefixBaustelle: vorsaetze.baustelle,
        praefixKennzeichen: vorsaetze.kennzeichen,
      });
      await reloadCompany();
      toast.success('Nummernkreise gespeichert');
    } catch (e) {
      setError({ wo: 'nummern', text: grundAus(e, 'Die Nummernkreise konnten nicht gespeichert werden.') });
    } finally {
      setVorsaetzeSpeichert(false);
    }
  }

  async function wochenplanSpeichern() {
    if (!user) return;
    setWochenplanSpeichert(true);
    setError(null);
    try {
      await updateCompany(user.companyId, {
        wochenplanFuerAlle, projektleitungImEinsatzplan: plImPlan, leitungImEinsatzplan: leitungImPlan,
        kalenderAboErlaubt: kalenderAbo, pushKundenname,
      });
      await reloadCompany();
      toast.success('Einstellungen zum Einsatzplan gespeichert');
    } catch (err) {
      setError({ wo: 'wochenplan', text: grundAus(err, 'Die Einstellung zum Wochenplan konnte nicht gespeichert werden.') });
    } finally {
      setWochenplanSpeichert(false);
    }
  }

  async function dezemberSpeichern() {
    if (!user) return;
    setDezemberSpeichert(true);
    setError(null);
    try {
      await updateCompany(user.companyId, { dezemberHalbtage });
      await reloadCompany();
      toast.success(
        dezemberHalbtage
          ? '24. und 31. Dezember zählen als halbe Tage'
          : '24. und 31. Dezember zählen als ganze Tage',
      );
    } catch (err) {
      setError({ wo: 'dezember', text: grundAus(err, 'Die Einstellung zum 24. und 31. Dezember konnte nicht gespeichert werden.') });
    } finally {
      setDezemberSpeichert(false);
    }
  }

  async function uebertragSpeichern() {
    if (!user) return;
    setUebertragSpeichert(true);
    setError(null);
    try {
      await updateCompany(user.companyId, {
        urlaubJahresbeginn: `${beginnMonat}-${beginnTag}`,
        urlaubUebertrag: uebertrag,
        urlaubEintrittAliquot: eintrittAliquot,
        // `null` und nicht weglassen: wer von Stichtag auf Verjährung
        // zurückstellt, muss das alte Datum LOS werden. Ein weggelassenes
        // Feld liesse es stehen, und die Datenbank wiese den Zustand ab.
        urlaubStichtag: uebertrag === 'stichtag' ? `${stichtagMonat}-${stichtagTag}` : null,
      });
      await reloadCompany();
      toast.success('Urlaubsjahr gespeichert');
    } catch (e) {
      setError({ wo: 'uebertrag', text: grundAus(e, 'Urlaubsjahr und Übertrag konnten nicht gespeichert werden.') });
    } finally {
      setUebertragSpeichert(false);
    }
  }

  /*
    DIE KOSTENSÄTZE KOMMEN NICHT MIT DEM BETRIEB. Sie liegen seit dem
    29.09.2026 in einer eigenen Tabelle, die nur die Spitze liest (offene
    Punkte B1). Gespeichert wird weiter über `costRates` am Betrieb — die
    Datenbank legt es dort in derselben Anweisung um.
  */
  const companyId = user?.companyId;
  const [kostenStand, setKostenStand] = useState(0);
  /** Die Kostensätze, wie sie gespeichert sind — der Vergleich für die Speicherleiste (U1). */
  const [kostenBasis, setKostenBasis] = useState<{ satz: { fach: string; helper: string }; stufen: Partial<Record<Stufe, string>> }>({ satz: { fach: '', helper: '' }, stufen: {} });
  useEffect(() => {
    // Nur auf „Sätze und Kosten“: die Kostensätze liest nur die Spitze, und
    // die Buchhaltung auf ihrem Reiter bekäme sonst eine Fehlermeldung.
    if (!companyId || teil !== 'saetze') return;
    let weg = false;
    kostensaetze(companyId)
      .then((k) => {
        if (weg || !k) return;
        const basis = {
          satz: { fach: String(k.fach).replace('.', ','), helper: String(k.helper).replace('.', ',') },
          stufen: Object.fromEntries(
            Object.entries(k.stufen ?? {}).map(([s, v]) => [s, String(v).replace('.', ',')]),
          ) as Partial<Record<Stufe, string>>,
        };
        setKostenBasis(basis);
        setCostRates(basis.satz);
        setCostStufen(basis.stufen);
      })
      // Nicht still leer lassen: leere Felder sähen aus wie „nie hinterlegt".
      .catch((err) => {
        if (!weg) setError({ wo: 'saetze', text: grundAus(err, 'Die Kostensätze konnten nicht geladen werden.') });
      });
    return () => {
      weg = true;
    };
  }, [companyId, kostenStand, teil]);

  const [vorschlagLaeuft, setVorschlagLaeuft] = useState(false);
  /** Verkaufspreise aus Einkauf und Aufschlag, nur wo keiner steht (M31). */
  async function preiseVorschlagen() {
    setVorschlagLaeuft(true);
    setError(null);
    try {
      const r = await verkaufspreiseVorschlagen();
      const offen = [
        r.ohneEinkauf > 0 ? `${r.ohneEinkauf} ohne Einkaufspreis` : '',
        r.ohneAufschlag > 0 ? `${r.ohneAufschlag} ohne Aufschlag` : '',
      ].filter(Boolean).join(', ');
      toast.success(`${r.gesetzt === 1 ? '1 Verkaufspreis' : `${r.gesetzt} Verkaufspreise`} gesetzt${offen ? ` — offen: ${offen}` : ''}`);
    } catch (err) {
      setError({ wo: 'saetze', text: grundAus(err, 'Die Verkaufspreise konnten nicht vorgeschlagen werden.') });
    } finally {
      setVorschlagLaeuft(false);
    }
  }

  /**
   * Nur die Rechnungsvorgaben — der Reiter der Buchhaltung (Testbericht
   * 30.09.2026, H10). Über die eigene Funktion der Datenbank, die an nichts
   * anderes als diese Werte herankommt.
   */
  async function vorgabenSpeichern(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    const unlesbar = unlesbareZahlIn(e.currentTarget as HTMLFormElement);
    if (unlesbar) {
      setError({ wo: 'rechnung', text: unlesbar });
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await rechnungsvorgabenSpeichern({
        dueDays: rates.dueDays,
        skontoProzent: rates.skontoProzent,
        skontoTage: rates.skontoTage,
        mahnspesen: rates.mahnspesen,
        mahnspesenVerbraucher: rates.mahnspesenVerbraucher,
        pauschale458: rates.pauschale458,
        basiszinssatz: rates.basiszinssatz,
        basiszinssatzAb: rates.basiszinssatzAb,
        basiszinssaetze: rates.basiszinssaetze,
        ruecklassHaft: rates.ruecklassHaft,
        ruecklassDeckung: rates.ruecklassDeckung,
        ruecklassBasis: rates.ruecklassBasis,
      });
      await reloadCompany();
      toast.success('Rechnungsvorgaben gespeichert');
    } catch (err) {
      setError({ wo: 'rechnung', text: grundAus(err, 'Die Rechnungsvorgaben konnten nicht gespeichert werden.') });
    } finally {
      setSaving(false);
    }
  }

  /**
   * Die Rechnungsvorgaben der Leitung — mit Umsatzsteuer, Befreiungsgrund und
   * Rechnungsarten (Paket 2). Die Kostensätze gehen hier nicht mit: sie
   * stehen unter „Sätze und Kosten“ und werden nur dort gespeichert.
   */
  async function rechnungSpeichern(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    const unlesbar = unlesbareZahlIn(e.currentTarget as HTMLFormElement);
    if (unlesbar) {
      setError({ wo: 'rechnung', text: unlesbar });
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await updateCompany(user.companyId, {
        rates,
        rechnungsarten,
        steuerbefreiungVorgabe: steuerbefreiungVorgabe.trim(),
      });
      await reloadCompany();
      toast.success('Rechnungsvorgaben gespeichert');
    } catch (err) {
      setError({ wo: 'rechnung', text: grundAus(err, 'Die Rechnungsvorgaben konnten nicht gespeichert werden.') });
    } finally {
      setSaving(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    // Eine Zahl, die sich nicht lesen lässt, wird nicht gespeichert — weder als 0 noch als die alte (M15).
    const unlesbar = unlesbareZahlIn(e.currentTarget as HTMLFormElement);
    if (unlesbar) {
      setError({ wo: 'saetze', text: unlesbar });
      return;
    }
    setSaving(true);
    setError(null);
    try {
      /*
        Die Kostensätze wandern nur mit, wenn BEIDE eingetragen sind. Ohne
        diese Bedingung schriebe jedes Speichern der Verrechnungssätze
        stillschweigend auch Kostensätze fest — und die Nachkalkulation
        rechnete ab da mit einer Zahl, die niemand entschieden hat. Ein halb
        gefülltes Paar ist ebenso wenig eine Entscheidung: ohne Helfersatz
        stünde die Helferstunde mit null Kosten da, also mit voller Marge.
      */
      const kostenGesetzt = costRates.fach.trim() !== '' && costRates.helper.trim() !== '';
      await updateCompany(user.companyId, {
        rates,
        rechnungsarten,
        steuerbefreiungVorgabe: steuerbefreiungVorgabe.trim(),
        ...(kostenGesetzt
          ? {
              costRates: {
                fach: num(costRates.fach, 0),
                helper: num(costRates.helper, 0),
                // Immer mitgeschickt: ein geleertes Feld soll auch leer ankommen.
                stufen: Object.fromEntries(
                  STUFEN.filter((s) => (costStufen[s] ?? '').trim() !== '').map((s) => [s, num(costStufen[s] ?? '', 0)]),
                ),
              },
            }
          : {}),
      });
      await reloadCompany();
      if (kostenGesetzt) setKostenStand((n) => n + 1);
      toast.success('Sätze gespeichert');
    } catch (err) {
      setError({ wo: 'saetze', text: grundAus(err, 'Die Einstellungen konnten nicht gespeichert werden.') });
    } finally {
      setSaving(false);
    }
  }

  /*
    DIE SPEICHERLEISTE JE KARTE (U1, Durchsicht 15.11.2026). Vorher stand
    „… speichern“ im Fluss am Ende jeder Karte — sechs Knöpfe auf „Personal“,
    am Handy eine Bildschirmhöhe unter dem geänderten Feld. Jetzt erscheint
    die Leiste erst, wenn in DIESER Karte etwas vom gespeicherten Stand
    abweicht, und „Verwerfen“ holt genau diesen Stand zurück. Der Vergleich
    geht gegen den Betrieb, wie er geladen ist — derselbe Wert, den
    `useInhaltUebernehmen` beim Laden einsetzt.
  */
  const gleich = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const ratesGespeichert: InvoiceRates = company?.rates ? { ...INVOICE_DEFAULTS, ...company.rates } : INVOICE_DEFAULTS;
  const steuerGespeichert = company?.steuerbefreiungVorgabe ?? '';
  const artenGespeichert = company?.rechnungsarten ?? false;
  const rechnungGeaendert = !gleich(rates, ratesGespeichert)
    || (darfGenehmigerSetzen && (steuerbefreiungVorgabe !== steuerGespeichert || rechnungsarten !== artenGespeichert));
  const rechnungVerwerfen = () => {
    setRates(ratesGespeichert);
    setSteuerbefreiungVorgabe(steuerGespeichert);
    setRechnungsarten(artenGespeichert);
  };
  const saetzeGeaendert = !gleich(rates, ratesGespeichert) || !gleich(costRates, kostenBasis.satz) || !gleich(
    Object.fromEntries(Object.entries(costStufen).filter(([, v]) => (v ?? '') !== '')),
    Object.fromEntries(Object.entries(kostenBasis.stufen).filter(([, v]) => (v ?? '') !== '')),
  );
  const saetzeVerwerfen = () => {
    setRates(ratesGespeichert);
    setCostRates(kostenBasis.satz);
    setCostStufen(kostenBasis.stufen);
  };
  const vorsaetzeGespeichert = praefixeVon(company);
  const nummernJahr = naechste?.jahr ?? new Date().getFullYear();
  const zaehltDurch = schemaIm(company?.nummernschema, nummernJahr).durchlaufend;
  const vorsaetzeGeaendert = !gleich(vorsaetze, vorsaetzeGespeichert);
  const genehmigerGespeichert = company?.vacationApprovers ?? [];
  const genehmigerGeaendert = !gleich([...genehmiger].sort(), [...genehmigerGespeichert].sort());
  const wochenplanGespeichert = {
    alle: company?.wochenplanFuerAlle ?? false,
    pl: company?.projektleitungImEinsatzplan === true,
    leitung: company?.leitungImEinsatzplan === true,
    abo: company?.kalenderAboErlaubt === true,
    kundenname: company?.pushKundenname === true,
  };
  const wochenplanGeaendert = !gleich(
    { alle: wochenplanFuerAlle, pl: plImPlan, leitung: leitungImPlan, abo: kalenderAbo, kundenname: pushKundenname },
    wochenplanGespeichert,
  );
  const wochenplanVerwerfen = () => {
    setWochenplanFuerAlle(wochenplanGespeichert.alle);
    setPlImPlan(wochenplanGespeichert.pl);
    setLeitungImPlan(wochenplanGespeichert.leitung);
    setKalenderAbo(wochenplanGespeichert.abo);
    setPushKundenname(wochenplanGespeichert.kundenname);
  };
  const dezemberGespeichert = company?.dezemberHalbtage !== false;
  const urlaubsjahrGespeichert = {
    beginn: company?.urlaubJahresbeginn ?? '01-01',
    uebertrag: company?.urlaubUebertrag ?? 'verjaehrung',
    aliquot: company?.urlaubEintrittAliquot === 'zwoelftel' ? 'zwoelftel' : 'taggenau',
    stichtag: company?.urlaubStichtag ?? null,
  };
  // Der Stichtag zählt nur, wenn er gilt: bei „Verjährung“ steht er im Formular, wird aber nicht gespeichert.
  const urlaubsjahrGeaendert = !gleich(
    { beginn: `${beginnMonat}-${beginnTag}`, uebertrag, aliquot: eintrittAliquot, stichtag: uebertrag === 'stichtag' ? `${stichtagMonat}-${stichtagTag}` : null },
    { ...urlaubsjahrGespeichert, stichtag: urlaubsjahrGespeichert.uebertrag === 'stichtag' ? urlaubsjahrGespeichert.stichtag : null },
  );
  const urlaubsjahrVerwerfen = () => {
    setBeginnMonat(urlaubsjahrGespeichert.beginn.slice(0, 2));
    setBeginnTag(urlaubsjahrGespeichert.beginn.slice(3, 5));
    setUebertrag(urlaubsjahrGespeichert.uebertrag);
    setEintrittAliquot(urlaubsjahrGespeichert.aliquot === 'zwoelftel' ? 'zwoelftel' : 'taggenau');
    if (urlaubsjahrGespeichert.stichtag) {
      setStichtagMonat(urlaubsjahrGespeichert.stichtag.slice(0, 2));
      setStichtagTag(urlaubsjahrGespeichert.stichtag.slice(3, 5));
    }
  };

  if (!user) return null;

  const nightFach = rates.fach * (1 + rates.nightSurcharge);
  const emergencyFach = rates.fach * (1 + rates.emergencySurcharge);
  const bothFach = rates.fach * (1 + rates.nightSurcharge + rates.emergencySurcharge);
  const fehlerBei = (wo: string) =>
    error?.wo === wo ? <div className="mt-3"><ErrorState message={error.text} /></div> : null;

  return (
    <div className="space-y-6">
      {/* Die Ortszeile sagt, wo die Unterseite hingehört — die Reiter darüber laufen am Handy seitlich aus dem Bild. */}
      <PageHeader
        ort="Einstellungen"
        title={KOPF[teil].titel}
        subtitle={KOPF[teil].unter}
        mehr={teil === 'saetze' ? (
          <RowMenu about={KOPF[teil].titel} items={[{ label: 'Auf Standardwerte zurücksetzen …', onSelect: () => setZuruecksetzenFragen(true) }]} />
        ) : undefined}
      />

      {/*
        EIN REITER FÜR BUCHHALTUNG UND LEITUNG (Analyse 03.10.2026, Paket 2).
        Die Vorgaben standen für die Leitung zusätzlich mitten in „Sätze und
        Kosten“ — zwei Orte für dieselben Werte. Die Leitung sieht hier
        zusätzlich Umsatzsteuer und Rechnungsarten; die Buchhaltung nur, was
        ihre eigene Funktion der Datenbank speichern darf.
      */}
      {teil === 'rechnung' && darfGenehmigerSetzen && (
        <form onSubmit={rechnungSpeichern} className="space-y-6">
          <Card
            title="Rechnungsvorgaben"
            hint="Diese Werte sind die Vorgabe für neue Rechnungen. Beim Erstellen lassen sie sich für den Einzelfall noch anpassen."
          >
            {/* Formular der Linie: einspaltig geführt, höchstens 560 px (Regel 9). */}
            <div className="formular">
            <FormGrid>
              <SelectField
                id="r-vat"
                label="Umsatzsteuer"
                value={String(rates.vatRate)}
                onChange={(e) => setRates({ ...rates, vatRate: Number(e.target.value) })}
              >
                <option value="0.2">20 %</option>
                <option value="0.13">13 %</option>
                <option value="0.1">10 %</option>
                {/*
                  „0 % (Reverse Charge)" STAND HIER UND WAR EINE FALLE.

                  Die Auswahl setzte nur den Satz auf null. Weder der
                  Pflichthinweis nach § 11 Abs 1a UStG noch die UID des
                  Empfängers kamen dabei auf den Beleg — die Rechnung sah aus
                  wie Reverse Charge und war keine. Und sie galt als VORGABE für
                  jede Rechnung des Betriebs, auch die an Privatkunden.

                  Der Übergang der Steuerschuld hängt an der einzelnen Leistung,
                  nicht am Betrieb. Er wird deshalb je Rechnung angehakt, in der
                  Vorschau beim Erstellen. Die Null bleibt als Satz wählbar — es
                  gibt echte Nullfälle wie die Ausfuhrlieferung —, aber ohne die
                  Beschriftung, die etwas anderes verspricht.
                */}
                <option value="0">0 %</option>
              </SelectField>
              {/*
                NUR BEI 0 %: dann braucht jede Rechnung den Grund der Befreiung
                (A2), und ein Kleinunternehmer soll ihn nicht jedes Mal tippen.
                Die Rechnungsmaske schlägt ihn vor; ändern lässt er sich dort.
              */}
              {rates.vatRate === 0 && (
                <InputField
                  id="r-befreiung"
                  label="Grund der Steuerbefreiung (Vorschlag)"
                  placeholder="z. B. Kleinunternehmer, § 6 Abs 1 Z 27 UStG"
                  value={steuerbefreiungVorgabe}
                  onChange={(e) => setSteuerbefreiungVorgabe(e.target.value)}
                />
              )}
              <RechnungsvorgabenFelder rates={rates} setRates={setRates} />
            </FormGrid>
            <RechnungsvorgabenHinweis />

            {/*
              ANZAHLUNGEN SIND NICHT FÜR JEDEN BETRIEB EIN THEMA.

              Die Auswahl „Art der Rechnung" steht sonst in der Maske, in der
              JEDE Rechnung entsteht — auch die vierhundert im Jahr, die schlicht
              Rechnungen sind. Wer nie eine Anzahlung stellt, bekäme ein Feld,
              das er jedes Mal überliest. Deshalb steht der Haken hier und ist
              ab Werk aus.
            */}
            <div className="mt-4 border-t border-line pt-4">
              <Schalter
                id="rechnungsarten"
                label="Wir stellen Anzahlungs-, Teil- und Schlussrechnungen"
                an={rechnungsarten}
                onChange={(wert) => setRechnungsarten(wert)}
              />
              <p className="mt-2 flex flex-wrap items-center gap-1 text-meta text-ink-muted">
                Die Schlussrechnung zieht die Anzahlungen samt Umsatzsteuer wieder ab.
                <InfoHint about="Anzahlungs- und Schlussrechnungen">
                  Beim Anlegen einer Rechnung steht dann die Art zur Wahl. Ohne den Abzug in der
                  Schlussrechnung wäre dieselbe Steuer zweimal ausgewiesen und zweimal geschuldet
                  (§ 11 Abs 12 UStG).
                  <br />
                  <br />
                  <strong>Bereits ausgestellte Belege bleiben, wie sie sind:</strong> sie behalten
                  ihre Art und ihre Abzüge und drucken unverändert, auch wenn der Haken später
                  wieder weggeht.
                </InfoHint>
              </p>
            </div>
            </div>
          </Card>
          {fehlerBei('rechnung')}
          <Speicherleiste geaendert={rechnungGeaendert} speichert={saving} onVerwerfen={rechnungVerwerfen} speichernText="Rechnungsvorgaben speichern" />
        </form>
      )}

      {teil === 'rechnung' && !darfGenehmigerSetzen && (
        <form onSubmit={vorgabenSpeichern} className="space-y-6">
          <Card
            title="Rechnungsvorgaben"
            hint="Diese Werte sind die Vorgabe für neue Rechnungen und Mahnungen. Stunden- und Kostensätze pflegt die Leitung unter „Sätze und Kosten“."
          >
            <div className="formular">
              <FormGrid>
                <RechnungsvorgabenFelder rates={rates} setRates={setRates} />
              </FormGrid>
              <RechnungsvorgabenHinweis />
            </div>
          </Card>
          {fehlerBei('rechnung')}
          <Speicherleiste geaendert={rechnungGeaendert} speichert={saving} onVerwerfen={rechnungVerwerfen} speichernText="Rechnungsvorgaben speichern" />
        </form>
      )}

      {/* F16: Antwortadresse und Vorlagen für Rechnungen, Mahnungen und Angebote per Mail — die Leitung pflegt sie. */}
      {teil === 'rechnung' && <BelegMailEinstellungen bearbeiten={darfGenehmigerSetzen} />}

      {/* K-4: Geschäftsbedingungen und Rücktrittsbelehrung der Annahme per Link — nur, wenn das Modul an ist. */}
      {teil === 'rechnung' && onlineAnnahme && <AnnahmeRechtstexte bearbeiten={darfGenehmigerSetzen} />}

      {teil === 'saetze' && (
      <form onSubmit={submit} className="space-y-6">
        <Card
          title="Stundensätze"
          hint="Welcher Satz für eine Stunde gilt, folgt aus der Einstufung der Person (Benutzerakte). Der Haken „als Helfer“ an der Buchung bleibt für Ausnahmen und geht vor."
        >
          <div className="formular">
          <FormGrid>
            <ZahlWertFeld
              id="r-fach"
              label="Monteur / Facharbeiter (€/h)"
              wert={rates.fach}
              onWert={(n) => setRates({ ...rates, fach: n ?? 0 })}
            />
            <ZahlWertFeld
              id="r-helper"
              label="Helfer (€/h)"
              wert={rates.helper}
              onWert={(n) => setRates({ ...rates, helper: n ?? 0 })}
            />
          </FormGrid>
          {/*
            SÄTZE JE EINSTUFUNG (Testbericht 4.1). Ohne feste Vorgabe: ein
            leeres Feld heisst beim Obermonteur Facharbeiter-, beim Lehrling
            Helfersatz; 0 heisst „nicht verrechnet“. Welcher Satz gilt, steht
            an der Person (Benutzerakte → Einstufung).
          */}
          {/*
            JE EINSTUFUNG UNTER „WEITERE ANGABEN“ (Linie „Lot“, Regel 9): fünf
            Felder, die meist leer bleiben — leer heisst Facharbeiter- bzw.
            Helfersatz. Offen, sobald eines davon belegt ist.
          */}
          <WeitereAngaben
            titel="Je Einstufung"
            offen={STUFEN.some((s) => rates.stufen?.[s] != null)}
          >
          <FormGrid>
            {STUFEN.map((s) => (
              <ZahlWertFeld
                key={s}
                id={`r-stufe-${s}`}
                label={`${satzName(s)} (€/h)`}
                placeholder={stufeLeerHeisst(s)}
                wert={rates.stufen?.[s] ?? null}
                onWert={(n) => {
                  const stufen = { ...(rates.stufen ?? {}) };
                  if (n == null) delete stufen[s];
                  else stufen[s] = n;
                  setRates({ ...rates, stufen });
                }}
              />
            ))}
          </FormGrid>
          </WeitereAngaben>
          </div>
        </Card>

        <Card
          title="Zuschläge"
          hint="Zuschläge gelten als Aufschlag auf den Stundensatz. Nacht und Notdienst können zusammentreffen — dann addieren sich beide."
        >
          <div className="formular">
          <FormGrid>
            <InputField
              id="r-night"
              label="Nachtarbeit (%)"
              type="number"
              min="0"
              step="5"
              value={String(Math.round(rates.nightSurcharge * 100))}
              onChange={(e) => setRates({ ...rates, nightSurcharge: num(e.target.value, 0) / 100 })}
            />
            <InputField
              id="r-emergency"
              label="Notdienst (%)"
              type="number"
              min="0"
              step="5"
              value={String(Math.round(rates.emergencySurcharge * 100))}
              onChange={(e) =>
                setRates({ ...rates, emergencySurcharge: num(e.target.value, 0) / 100 })
              }
            />
          </FormGrid>


          {/* Sofort sehen, was die Sätze bedeuten — Prozentwerte allein sind
              im Kundengespräch wenig greifbar. */}
          <div className="mt-4 overflow-x-auto border-t border-line pt-3">
            <table className="w-full text-fliess">
              <caption className="mb-2 text-left section-label">
                So wird ein Monteur verrechnet
              </caption>
              <tbody>
                <tr className="rechen-zeile">
                  <td className="py-1">Regulär</td>
                  <td className="py-1 text-right font-mono">{euroBetrag(rates.fach)} €/h</td>
                </tr>
                <tr className="rechen-zeile">
                  <td className="py-1">Nachtarbeit</td>
                  <td className="py-1 text-right font-mono">{euroBetrag(nightFach)} €/h</td>
                </tr>
                <tr className="rechen-zeile">
                  <td className="py-1">Notdienst</td>
                  <td className="py-1 text-right font-mono">{euroBetrag(emergencyFach)} €/h</td>
                </tr>
                <tr>
                  <td className="py-1">Notdienst in der Nacht</td>
                  <td className="py-1 text-right font-mono">{euroBetrag(bothFach)} €/h</td>
                </tr>
              </tbody>
            </table>
          </div>
          </div>
        </Card>

        {/*
          Kostensaetze — die andere Haelfte der Rechnung.

          Oben steht, was der Kunde zahlt. Hier steht, was die Stunde den
          Betrieb kostet: Lohn, Lohnnebenkosten und anteilige Gemeinkosten.
          Ohne diese Zahl laesst sich nicht sagen, ob eine Baustelle etwas
          verdient hat — und mit dem Verrechnungssatz an ihrer Stelle ergaebe
          jede Baustelle glatt null.
        */}
        <Card
          title="Interne Kostensätze"
          hint={
            <>
              Was eine Arbeitsstunde den Betrieb kostet — nicht, was sie dem Kunden verrechnet
              wird. Grundlage der Nachkalkulation. Üblich sind Lohn plus Lohnnebenkosten plus ein
              Anteil der Gemeinkosten.
            </>
          }
        >
          <div className="formular">
          <FormGrid>
            <ZahlFeld
              id="costfach"
              label="Kosten Facharbeiterstunde (€)"
              placeholder="noch nicht hinterlegt"
              value={costRates.fach}
              onChange={(t) => setCostRates({ ...costRates, fach: t })}
            />
            <ZahlFeld
              id="costhelper"
              label="Kosten Helferstunde (€)"
              placeholder="noch nicht hinterlegt"
              value={costRates.helper}
              onChange={(t) => setCostRates({ ...costRates, helper: t })}
            />
          </FormGrid>
          <WeitereAngaben
            titel="Je Einstufung"
            offen={STUFEN.some((s) => (costStufen[s] ?? '').trim() !== '')}
          >
          <FormGrid>
            {STUFEN.map((s) => (
              <ZahlFeld
                key={s}
                id={`cost-stufe-${s}`}
                label={`Kosten ${satzName(s)} (€)`}
                placeholder={stufeLeerHeisst(s).replace('satz', 'kosten')}
                value={costStufen[s] ?? ''}
                onChange={(t) => setCostStufen({ ...costStufen, [s]: t })}
              />
            ))}
          </FormGrid>
          </WeitereAngaben>
          {costRates.fach.trim() === '' || costRates.helper.trim() === '' ? (
            /*
              Kein Deckungsbeitrag ohne Kostensatz. Vorher stand hier eine
              Zahl, die aus der Hausnummer 42 gerechnet war — und sie sah
              genauso aus wie eine echte.
            */
            <p className="mt-3 text-fliess text-ink-muted">
              Noch nicht hinterlegt. Solange beide Felder leer sind, rechnet die Nachkalkulation
              nicht und sagt das auch — eine erfundene Zahl wäre schlimmer als keine.
            </p>
          ) : (
            <p className="mt-3 text-fliess text-ink">
              Deckungsbeitrag je Facharbeiterstunde:{' '}
              {/* Mit Zeichen: „21,50" allein war die einzige Geldangabe der
                  App ohne € (Prüflauf 25.09.2026, P4-11). Dahinter, wie die
                  Sätze auf dieser Seite („60,00 €/h") — `euroBetrag` ist
                  nur die Zahl, siehe src/lib/betrag.ts. */}
              <strong>{euroBetrag(rates.fach - num(costRates.fach, 0))} €</strong>
              {rates.fach - num(costRates.fach, 0) <= 0 && (
                <span className="ml-2 text-danger">
                  — der Verrechnungssatz liegt nicht über den Kosten.
                </span>
              )}
            </p>
          )}
          </div>
        </Card>

        {/*
          MATERIALAUFSCHLAG (Testbericht 30.09.2026, M31): vom Einkaufs- zum
          Verkaufspreis. Ein Vorschlag, keine Regel — der Verkaufspreis ist die
          Kalkulation des Betriebs und bleibt im Katalog überschreibbar.
        */}
        <Card
          title="Materialaufschlag"
          hint="Prozent auf den Einkaufspreis. Daraus schlägt der Katalog den Verkaufspreis vor; ein eingetragener Verkaufspreis bleibt, wie er ist."
        >
          <div className="formular">
          <MaterialaufschlagFelder
            key={JSON.stringify(company?.rates?.materialaufschlag ?? null)}
            wert={rates.materialaufschlag}
            onWert={(a) => setRates({ ...rates, materialaufschlag: a })}
          />
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
            <Button type="button" variant="secondary" loading={vorschlagLaeuft} onClick={() => void preiseVorschlagen()}>
              Verkaufspreise vorschlagen
            </Button>
            <p className="text-meta text-ink-muted">
              Setzt den Verkaufspreis nur bei Artikeln ohne Preis — mit dem gespeicherten Aufschlag.
            </p>
          </div>
          </div>
        </Card>

        {fehlerBei('saetze')}

        {/*
          „AUF STANDARDWERTE ZURÜCKSETZEN“ STEHT IM ⋯ DES SEITENKOPFS (U1): es
          speichert nichts, es füllt nur die Felder — danach erscheint die
          Speicherleiste. Neben „Sätze speichern“ war es ein zweiter
          gleichrangiger Knopf für etwas Seltenes.
        */}
        <Speicherleiste geaendert={saetzeGeaendert} speichert={saving} onVerwerfen={saetzeVerwerfen} speichernText="Sätze speichern" />
        <ConfirmDialog
          open={zuruecksetzenFragen}
          title="Auf Standardwerte zurücksetzen?"
          message="Stundensätze, Zuschläge und Rechnungsvorgaben dieser Seite stehen danach auf den Werten ab Werk. Gespeichert wird erst mit „Sätze speichern“ in der Leiste unten."
          confirmLabel="Zurücksetzen"
          confirmTone="primary"
          onCancel={() => setZuruecksetzenFragen(false)}
          onConfirm={() => {
            setRates(INVOICE_DEFAULTS);
            setZuruecksetzenFragen(false);
            toast.info('Standardwerte eingesetzt — noch nicht gespeichert');
          }}
        />
      </form>
      )}

      {/* Katalog und Preisvergleich (M03a): eigene Spalten, eigener Speichern-Knopf. */}
      {teil === 'saetze' && <KatalogEinstellungenKarte />}
      {/* „Knapp ohne Mindestmenge“ je Betrieb (M-15): ebenfalls eine eigene Spalte, eigener Knopf. */}
      {teil === 'saetze' && <LagerKnappKarte />}

      {/*
        Der Urlaubsübertrag — dieselbe Grenze wie bei den Genehmigenden.
        `companies_aendern` verlangt ohnehin die Spitze; die Bedingung hier
        nimmt nur den Weg weg, statt einen Knopf anzubieten, der abgewiesen
        wird.
      */}
      {teil === 'personal' && darfGenehmigerSetzen && (
        <Card
          title="Urlaubsjahr und Übertrag"
          hint={
            <>
              Was am Ende des Urlaubsjahrs offen ist, verschwindet nicht. Womit der Betrieb
              rechnet, steht hier — und danach richtet sich jeder Resturlaub, den die App anzeigt.
              <br />
              <br />
              <strong>Nicht abgebildet:</strong> ein Urlaubsjahr, das für jeden Mitarbeiter am
              Jahrestag seines Eintritts beginnt. Wer so rechnet, kann den Urlaubsteil dieser App
              nicht verwenden.
              <br />
              <br />
              <strong>Was die App nicht entscheidet:</strong> ob ein vereinbarter Verfallstag im
              Einzelfall trägt, ist eine arbeitsrechtliche Frage — die gesetzliche Verjährung steht
              dem Mitarbeiter unabhängig davon zu. Die Einstellung legt fest, womit die App rechnet,
              nicht was jemandem zusteht.
            </>
          }
        >
          {/*
            DER BEGINN STEHT VOR DEM VERFALL, und das ist keine Anordnung nach
            Wichtigkeit: der Verfallstag liegt IM Urlaubsjahr. Wo dieses Jahr
            anfängt, entscheidet, in welchem Kalenderjahr der Verfallstag zu
            suchen ist. Wer das Zweite einstellt, ohne das Erste gesehen zu
            haben, stellt es im Blindflug ein.

            BIS ZUM 20.09.2026 GAB ES DIESE ZEILE NICHT. Der Anspruch entstand
            fest am 1. Jänner — für jeden Betrieb mit einem anderen
            Urlaubsjahr rechnete die App still falsch.
          */}
          <div className="formular">
          <div className="mb-4 flex flex-wrap items-end gap-3 border-b border-line pb-4">
            <SelectField
              id="urlaubsjahr-tag"
              label="Urlaubsjahr beginnt am"
              value={beginnTag}
              onChange={(e) => setBeginnTag(e.target.value)}
            >
              {Array.from(
                { length: MONATE.find((m) => m[0] === beginnMonat)?.[2] ?? 31 },
                (_, i) => String(i + 1).padStart(2, '0'),
              ).map((d) => (
                <option key={d} value={d}>{Number(d)}.</option>
              ))}
            </SelectField>
            <SelectField
              id="urlaubsjahr-monat"
              label="Monat"
              value={beginnMonat}
              onChange={(e) => {
                const m = e.target.value;
                setBeginnMonat(m);
                const tage = MONATE.find((x) => x[0] === m)?.[2] ?? 31;
                if (Number(beginnTag) > tage) setBeginnTag(String(tage));
              }}
            >
              {MONATE.map(([wert, name]) => (
                <option key={wert} value={wert}>{name}</option>
              ))}
            </SelectField>
            <p className="w-full text-meta text-ink-muted">
              An diesem Tag entsteht der neue Jahresanspruch — beim Kalenderjahr am 1. Jänner.
            </p>
          </div>

          <fieldset className="flex flex-col gap-3">
            <legend className="sr-only">Wie Resturlaub übertragen wird</legend>

            {/*
              KEIN `min-h-touch` AM PUNKT. Ein 48 px hoher Auswahlpunkt sitzt
              in seiner Mitte — also auf der zweiten Textzeile statt neben der
              Überschrift; genau so sah es im Browser aus. Der Fingerbereich
              ist ohnehin das ganze `label`, und das ist hier zweizeilig und
              damit von selbst gross genug.
            */}
            <label className="flex min-h-touch items-start gap-3 py-1">
              <input
                type="radio"
                name="uebertrag"
                id="uebertrag-verjaehrung"
                className="mt-1 h-5 w-5 shrink-0 accent-[color:var(--accent-deep)]"
                checked={uebertrag === 'verjaehrung'}
                onChange={() => setUebertrag('verjaehrung')}
              />
              <span className="text-fliess">
                <strong className="text-ink">Gesetzliche Verjährung</strong>
                <span className="mt-1 block text-ink-muted">
                  Der Rest wird übertragen und verjährt zwei Jahre nach dem Jahr, in dem er
                  entstanden ist (§ 4 Abs 5 UrlG). Was 2026 offen bleibt, ist bis Ende 2028
                  da.
                </span>
              </span>
            </label>

            <label className="flex min-h-touch items-start gap-3 py-1">
              <input
                type="radio"
                name="uebertrag"
                id="uebertrag-stichtag"
                className="mt-1 h-5 w-5 shrink-0 accent-[color:var(--accent-deep)]"
                checked={uebertrag === 'stichtag'}
                onChange={() => setUebertrag('stichtag')}
              />
              <span className="text-fliess">
                <strong className="text-ink">Vereinbarter Verfallstag</strong>
                <span className="mt-1 block text-ink-muted">
                  Der Rest wird übertragen und verfällt an einem festen Tag im Folgejahr.
                </span>
              </span>
            </label>
          </fieldset>

          {uebertrag === 'stichtag' && (
            <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4">
              <SelectField
                id="stichtag-tag"
                label="Verfällt am"
                value={stichtagTag}
                onChange={(e) => setStichtagTag(e.target.value)}
              >
                {Array.from(
                  { length: MONATE.find((m) => m[0] === stichtagMonat)?.[2] ?? 31 },
                  (_, i) => String(i + 1).padStart(2, '0'),
                ).map((d) => (
                  <option key={d} value={d}>{Number(d)}.</option>
                ))}
              </SelectField>
              <SelectField
                id="stichtag-monat"
                label="Monat"
                value={stichtagMonat}
                onChange={(e) => {
                  const m = e.target.value;
                  setStichtagMonat(m);
                  // Vom 31. Jänner auf Februar zu wechseln darf keinen 31.
                  // Februar stehen lassen — die Datenbank wiese ihn ab, und
                  // der Grund stünde erst beim Speichern da.
                  const tage = MONATE.find((x) => x[0] === m)?.[2] ?? 31;
                  if (Number(stichtagTag) > tage) setStichtagTag(String(tage));
                }}
              >
                {MONATE.map(([wert, name]) => (
                  <option key={wert} value={wert}>{name}</option>
                ))}
              </SelectField>
            </div>
          )}

          {/*
            DER ANSPRUCH IM EINTRITTSJAHR (18.10.2026). Er hängt an derselben
            Vereinbarung, die das Urlaubsjahr umstellt — deshalb hier und
            nicht bei den Benutzern. Er ändert nur den Vorschlag bei der
            Anlage, nie einen gespeicherten Anspruch.
          */}
          <div className="mt-4 border-t border-line pt-4">
            <SelectField
              id="urlaub-eintritt-aliquot"
              label="Anspruch im Eintrittsjahr"
              value={eintrittAliquot}
              onChange={(e) => setEintrittAliquot(e.target.value === 'zwoelftel' ? 'zwoelftel' : 'taggenau')}
            >
              <option value="taggenau">taggenau nach Kalendertagen</option>
              <option value="zwoelftel">je begonnenem Monat ein Zwölftel (§ 2 Abs 4 Z 1 UrlG)</option>
            </SelectField>
            <p className="mt-1 text-meta text-ink-muted">
              So rechnet der Vorschlag beim Anlegen einer Person, die mitten im Urlaubsjahr eintritt.
              Was gilt, steht in der Vereinbarung, die das Urlaubsjahr umstellt.
            </p>
          </div>

          {fehlerBei('uebertrag')}
          <Speicherleiste geaendert={urlaubsjahrGeaendert} speichert={uebertragSpeichert} onVerwerfen={urlaubsjahrVerwerfen} onSpeichern={uebertragSpeichern} speichernText="Urlaubsjahr speichern" />
          </div>
        </Card>
      )}

      {/*
        DIE NUMMERNKREISE UND DER FUHRPARK.

        Vier Zeichenfolgen, die bis zum 18.09. fest im Quelltext standen. Die
        letzte, `WZ`, ist der Kenner eines bestimmten Bezirks und stand auf
        jedem Zeiteintrag — ein zweiter Betrieb wäre ihn nicht losgeworden.

        Der Kasten steht der Spitze offen, wie die Sätze: `companies_aendern`
        lässt ohnehin nur sie an diese Tabelle, und ein Feld anzuzeigen, dessen
        Speichern der Server abweist, wäre ein Versprechen ohne Deckung.
      */}
      {teil === 'nummern' && darfGenehmigerSetzen && (
        <Card
          title="Nummernkreise und Fuhrpark"
          hint={
            <>
              Die Vorsätze gelten ab jetzt. Bereits ausgestellte Belege behalten ihre Nummer — eine
              Rechnung lässt sich nach § 132 BAO nicht mehr ändern.
              <br />
              <br />
              Erlaubt sind Großbuchstaben, Ziffern und Bindestrich, weil der Vorsatz im Dateinamen
              des Rechnungs-PDFs und in der Buchhaltungs-CSV steht.
            </>
          }
        >
          <div className="formular">
          <FormGrid>
            {([
              ['rechnung', 'Rechnungen', 'RE', 1001],
              ['angebot', 'Angebote', 'AN', 1],
              ['baustelle', 'Baustellen', 'B', 1],
            ] as const).map(([schluessel, beschriftung, beispiel, ab]) => (
              <div key={schluessel} className="flex flex-col gap-1">
                <InputField
                  id={`vorsatz-${schluessel}`}
                  label={beschriftung}
                  value={vorsaetze[schluessel]}
                  maxLength={PRAEFIX_MAX}
                  placeholder={beispiel}
                  onChange={(e) =>
                    setVorsaetze({ ...vorsaetze, [schluessel]: praefixPutzen(e.target.value) })}
                />
                {/*
                  DIE VORSCHAU IST DIE EIGENTLICHE ANTWORT. „RE" sagt niemandem
                  etwas; „RE-2026-1001" beantwortet die Frage, die jemand hat,
                  wenn er hier steht — wie sieht die nächste Nummer aus?
                */}
                <p className="text-meta text-ink-muted">
                  {naechste
                    ? `Nächste: ${belegNummer(vorsaetze[schluessel], schluessel === 'rechnung' && zaehltDurch ? null : naechste.jahr, naechste[schluessel])}`
                    : `z. B. ${belegNummer(vorsaetze[schluessel], new Date().getFullYear(), ab)}`}
                </p>
              </div>
            ))}

            <div className="flex flex-col gap-1">
              <InputField
                id="vorsatz-kennzeichen"
                label="Kennzeichen des Fuhrparks"
                value={vorsaetze.kennzeichen}
                maxLength={PRAEFIX_MAX}
                placeholder="z. B. WZ"
                onChange={(e) =>
                  setVorsaetze({ ...vorsaetze, kennzeichen: praefixPutzen(e.target.value) })}
              />
              <p className="text-meta text-ink-muted">
                {vorsaetze.kennzeichen
                  ? `${vorsaetze.kennzeichen}-12345A`
                  : 'Ohne Vorsatz — im Zeiteintrag steht das ganze Kennzeichen'}
              </p>
            </div>
          </FormGrid>

          <p className="mt-4 text-meta text-ink-muted">
            Großbuchstaben, Ziffern, Bindestrich, höchstens {PRAEFIX_MAX} Zeichen. Leer heißt
            „kein Vorsatz“ — dann zählt der Kreis als
            <span> {belegNummer('', nummernJahr, 1001)}</span>.
          </p>

          {fehlerBei('nummern')}
          <Speicherleiste geaendert={vorsaetzeGeaendert} speichert={vorsaetzeSpeichert} onVerwerfen={() => setVorsaetze(vorsaetzeGespeichert)} onSpeichern={vorsaetzeSpeichern} speichernText="Nummernkreise speichern" />
          </div>
        </Card>
      )}
      {teil === 'nummern' && darfGenehmigerSetzen && (
        <RechnungsnummernKarte jahr={nummernJahr} naechste={naechste?.rechnung ?? null} />
      )}

      {/*
        Wer Urlaub genehmigt — der Geschaeftsfuehrung vorbehalten.
        Duerfte die Projektleitung sie aendern, koennte sie sich selbst
        eintragen und ueber die Urlaube derer entscheiden, die sie einteilt.
        Dieselbe Grenze steht im Trigger `companies_einstellungen`.
      */}
      {teil === 'personal' && darfGenehmigerSetzen && (
        <Card
          title="Wer Urlaub genehmigt"
          hint={
            <>
              Eine Genehmigung trägt die Urlaubstage ins Zeitkonto ein. Wer sie aussprechen darf,
              entscheidet damit über bezahlte Tage — die Auswahl gilt deshalb auch serverseitig,
              nicht nur in der Oberfläche.
              <br />
              <br />
              Die immer Berechtigten lassen sich nicht abwählen, sonst könnte eine Fehleingabe den
              ganzen Betrieb aussperren. Bleibt die Auswahl leer, entscheidet zusätzlich die
              Buchhaltung — so war es, bevor es diese Einstellung gab.
            </>
          }
        >
          {/* Die Begründungen stehen hinter dem „i“ (Analyse 03.10.2026, Paket 1). */}
          <div className="formular">
          <p className="text-fliess text-ink">
            Immer: <strong>{immerDabei.join(', ') || 'Geschäftsführung und Administrator'}</strong>.
            Hier kommen weitere Personen dazu.
          </p>

          <div className="mt-4">
            <PersonPicker
              legend="Zusätzlich genehmigungsberechtigt"
              idPrefix="urlaubgen"
              people={auswaehlbar.map((u) => ({ uid: u.uid, name: u.name, hint: u.role }))}
              selected={genehmiger}
              onChange={setGenehmiger}
              emptyHint="Keine weiteren aktiven Benutzer vorhanden."
            />
          </div>

          {fehlerBei('genehmiger')}
          <Speicherleiste geaendert={genehmigerGeaendert} speichert={genehmigerSpeichert} onVerwerfen={() => setGenehmiger(genehmigerGespeichert)} onSpeichern={genehmigerSpeichern} speichernText="Genehmigende speichern" />
          </div>
        </Card>
      )}

      {/*
        DER WOCHENPLAN FÜR ALLE — ein Schalter, ab Werk aus. Ob Kollegen
        sehen sollen, wer wo ist, entscheidet der Betrieb. Wer abwesend ist,
        steht dort ohne Grund: die Urlaube der anderen bleiben dem Monteur
        verschlossen, die Datenbank gibt nur Wer/Von/Bis heraus.
      */}
      {teil === 'personal' && (
      <Card
        title="Wochenplan und Einsatzplan"
        hint={
          <>
            Eingeschaltet finden alle Mitarbeiter unter „Mein Einsatzplan“ eine zweite Seite
            „Team-Woche“: wer an welchem Tag auf welcher Baustelle ist. Zu ändern gibt es dort
            nichts. Wer Urlaub hat, steht als „abwesend“ da — ohne Grund und ohne Antragsstand.
            Projektleiter lassen sich zusätzlich wie Monteure einteilen; sie sehen dann
            „Mein Einsatzplan“. Dasselbe für Geschäftsführung und Administrator — im kleinen
            Betrieb fährt der Chef mit. Mit dem Kalender-Abo holt sich jede Person unter „Mein
            Einsatzplan“ einen geheimen Link für Google, Apple oder Outlook; dort stehen dann
            Kundenname, Adresse und Ansprechpartner der Einsätze — beim Kalenderdienst der
            Person. Ausschalten beendet alle Abos sofort. Die Meldung „Dein Einsatzplan hat sich
            geändert“ nennt Uhrzeit, Baustellennummer und Ort; den Kundennamen nur, wenn er hier
            eingeschaltet ist — er steht dann auch auf dem gesperrten Bildschirm. Empfehlung: aus,
            oder am Telefon „Inhalte auf dem Sperrbildschirm verbergen“ einstellen.
          </>
        }
      >
        <div className="formular">
        {/* 8 px zwischen den Schaltern wie in „Mein Konto“ (E72, N11): zweizeilige Beschriftungen stießen sonst ohne Luft aneinander. */}
        <div className="space-y-2">
        <Schalter
          id="wochenplanFuerAlle"
          label="Alle Mitarbeiter sehen den Wochenplan (nur lesen)"
          an={wochenplanFuerAlle}
          onChange={(wert) => setWochenplanFuerAlle(wert)}
        />
        <Schalter
          id="projektleitungImEinsatzplan"
          label="Projektleiter sind im Einsatzplan einteilbar und sehen „Mein Einsatzplan“"
          an={plImPlan}
          onChange={(wert) => setPlImPlan(wert)}
        />
        <Schalter
          id="leitungImEinsatzplan"
          label="Geschäftsführung und Administrator sind im Einsatzplan einteilbar und sehen „Mein Einsatzplan“"
          an={leitungImPlan}
          onChange={(wert) => setLeitungImPlan(wert)}
        />
        <Schalter
          id="kalenderAboErlaubt"
          label="Mitarbeiter dürfen ihren Einsatzplan als Kalender abonnieren"
          an={kalenderAbo}
          onChange={(wert) => setKalenderAbo(wert)}
        />
        <Schalter
          id="pushKundenname"
          label="Kundennamen in Push-Meldungen zeigen"
          beschreibung="Der Name steht dann auch auf dem gesperrten Bildschirm."
          an={pushKundenname}
          onChange={(wert) => setPushKundenname(wert)}
        />
        </div>
        {fehlerBei('wochenplan')}
        <Speicherleiste geaendert={wochenplanGeaendert} speichert={wochenplanSpeichert} onVerwerfen={wochenplanVerwerfen} onSpeichern={wochenplanSpeichern} />
        </div>
      </Card>
      )}

      {/*
        24. UND 31. DEZEMBER — ab Werk nach dem Kollektivvertrag. Die
        Einzelheiten stehen im „i"; auf der Karte nur, was der Schalter tut.
      */}
      {teil === 'personal' && (
      <Card
        title="24. und 31. Dezember"
        hint={
          <>
            Kollektivvertrag Metallgewerbe (gilt auch für Sanitär, Heizung und Lüftung): an beiden
            Tagen endet die Normalarbeitszeit um 12 Uhr. Eingeschaltet zählt jeder der beiden Tage
            im Soll als halber Tag, Urlaub an beiden zusammen als ein Urlaubstag (an einem allein
            als halber), ebenso Krankenstand und ganztägiger Zeitausgleich. Arbeit nach 12 Uhr
            steht als eigene Zuschlagsspalte (100 %) in der Lohn-CSV und im Stundennachweis.
            Umschalten rechnet Zeitkonto und Resturlaub rückwirkend neu, auch für bereits
            genehmigte Urlaube.
          </>
        }
      >
        <div className="formular">
        <Schalter
          id="dezemberHalbtage"
          label="24. und 31. Dezember als halbe Tage rechnen (Normalarbeitszeit bis 12 Uhr)"
          an={dezemberHalbtage}
          onChange={(wert) => setDezemberHalbtage(wert)}
        />
        {fehlerBei('dezember')}
        <Speicherleiste geaendert={dezemberHalbtage !== dezemberGespeichert} speichert={dezemberSpeichert} onVerwerfen={() => setDezemberHalbtage(dezemberGespeichert)} onSpeichern={dezemberSpeichern} />
        </div>
      </Card>
      )}

      {teil === 'personal' && <><TimerEinstellungen /><LohnregelnKarte /></>}

      {/* Monatsabschluss der Zeiten (Z6, E1) — nur, wer die Einstellungen des Betriebs ändert. */}
      {teil === 'personal' && darfGenehmigerSetzen && <MonatsabschlussEinstellung />}

      {teil === 'personal' && darfGenehmigerSetzen && <SonderurlaubKarte />}

      {/*
        KEINE KARTE „MONATSBILANZEN“ MEHR (Analyse 03.10.2026, Paket 1). Sie
        erklärte nur, warum es den früheren Aufbau-Knopf nicht mehr gibt:
        `monthly_stats` ist eine Sicht und rechnet bei jeder Abfrage neu.
      */}
    </div>
  );
}

/**
 * DIE RECHNUNGSVORGABEN — Zahlungsziel, Skonto, Mahnspesen, Basiszinssatz.
 *
 * Als eigener Baustein, weil sie an zwei Stellen stehen (Testbericht
 * 30.09.2026, H10): für die Leitung wie bisher unter „Sätze und Kosten“, für
 * die Buchhaltung auf einem eigenen Reiter ohne Stunden- und Kostensätze.
 * Laut Handbuch pflegt sie diese Werte; ohne Basiszinssatz gingen Mahnungen
 * an Unternehmer ohne Zinsen hinaus.
 */
function RechnungsvorgabenFelder({
  rates,
  setRates,
}: {
  rates: InvoiceRates;
  setRates: (r: InvoiceRates) => void;
}) {
  return (
    <>
      <InputField
        id="r-due"
        label="Zahlungsziel (Tage)"
        type="number"
        min="0"
        value={String(rates.dueDays)}
        onChange={(e) => setRates({ ...rates, dueDays: num(e.target.value, 14) })}
      />
      {/*
        SKONTO OHNE VORGABE, wie die Mahnspesen: ob ein Betrieb Skonto
        gibt, ist seine Entscheidung. Leer heisst keines — dann sieht
        jede Rechnung aus wie bisher.
      */}
      <ZahlWertFeld
        id="r-skonto"
        label="Skonto (%)"
        placeholder="leer = keines"
        bereich={{ ab: 0, bis: 99.99 }}
        wert={rates.skontoProzent ?? null}
        onWert={(wert) => setRates({ ...rates, skontoProzent: wert ?? undefined })}
      />
      <InputField
        id="r-skonto-tage"
        label="Skontofrist (Tage)"
        type="number"
        min="0"
        placeholder="leer = keines"
        value={rates.skontoTage ? String(rates.skontoTage) : ''}
        onChange={(e) => {
          const wert = Math.floor(Number(e.target.value));
          setRates({ ...rates, skontoTage: wert > 0 ? wert : undefined });
        }}
      />
      {/*
        RÜCKLASS (K-2): Vorgaben für neue Rechnungen. Leer gilt, was die
        ÖNORM B 2110 vorsieht; was der Vertrag anders sagt, steht hier für den
        Betrieb und an jeder Rechnung für die eine.
      */}
      {(['haft', 'deckung'] as const).map((art) => {
        const feld = art === 'haft' ? 'ruecklassHaft' : 'ruecklassDeckung';
        return (
          <ZahlWertFeld
            key={art}
            id={`r-ruecklass-${art}`}
            label={`${RUECKLASS_NAME[art]} (%)`}
            placeholder={`leer = ${RUECKLASS_VORGABE[art]}`}
            wert={rates[feld] ?? null}
            // Wer 25 tippt, soll nicht still die Vorgabe bekommen; dieselbe Grenze zieht die Datenbank.
            bereich={{ ab: 0, bis: 20 }}
            onWert={(wert) => setRates({ ...rates, [feld]: wert ?? undefined })}
          />
        );
      })}
      <SelectField
        id="r-ruecklass-basis"
        label="Rücklass bemessen von"
        value={rates.ruecklassBasis ?? RUECKLASS_VORGABE.basis}
        onChange={(e) => setRates({ ...rates, ruecklassBasis: e.target.value === 'netto' ? 'netto' : undefined })}
      >
        <option value="brutto">Rechnungsbetrag brutto</option>
        <option value="netto">Rechnungsbetrag netto</option>
      </SelectField>
      {/*
        MAHNSPESEN JE STUFE — ohne Vorgabe.

        Was ein Betrieb verrechnen darf, hängt am Aufwand und am
        Vertrag; eine voreingestellte Zahl sähe aus wie eine Auskunft
        darüber. Leer heisst null, und dann steht auf der Mahnung keine
        Spesenzeile.

        Die Zahlungserinnerung steht bewusst mit dabei: manche Betriebe
        verrechnen auch dort etwas, und ihnen das Feld vorzuenthalten
        wäre eine Entscheidung, die uns nicht zusteht.
      */}
      {/*
        FIRMEN- UND PRIVATKUNDEN GETRENNT (siehe `mahnkosten`). Die Zeile
        für Privatkunden zeigt die gemeinsamen Werte, solange keine
        eigenen eingetragen sind — so ändert die Trennung für niemanden
        still etwas. Die Pauschale nach § 458 UGB ersetzt bei
        Firmenkunden die Spesen je Stufe; beides zusammen wäre zu viel.
      */}
      <Schalter
        id="r-pauschale458"
        label="Firmenkunden: Pauschale 40 € nach § 458 UGB statt Spesen"
        an={!!rates.pauschale458}
        onChange={(wert) => setRates({ ...rates, pauschale458: wert || undefined })}
      />
      {!rates.pauschale458 &&
        (['Erinnerung', 'Mahnung', 'Letzte Mahnung'] as const).map((wort, i) => (
          <ZahlWertFeld
            key={`firma-${wort}`}
            id={`r-mahn-${i}`}
            label={`${wort} · Firmenkunden (€)`}
            placeholder="leer = keine"
            wert={rates.mahnspesen?.[i] || null}
            onWert={(n) => {
              const werte = [...(rates.mahnspesen ?? [0, 0, 0])];
              werte[i] = n ?? 0;
              setRates({ ...rates, mahnspesen: werte });
            }}
          />
        ))}
      {(['Erinnerung', 'Mahnung', 'Letzte Mahnung'] as const).map((wort, i) => {
        const privat = rates.mahnspesenVerbraucher ?? rates.mahnspesen;
        return (
          <ZahlWertFeld
            key={`privat-${wort}`}
            id={`r-mahn-privat-${i}`}
            label={`${wort} · Privatkunden (€)`}
            placeholder="leer = keine"
            wert={privat?.[i] || null}
            onWert={(n) => {
              const werte = [...(privat ?? [0, 0, 0])];
              werte[i] = n ?? 0;
              setRates({ ...rates, mahnspesenVerbraucher: werte });
            }}
          />
        );
      })}
      {/*
        DIE GRENZE STEHT DA, BEVOR JEMAND SPEICHERT (Testbericht 30.09.2026,
        M22). An Firmenkunden höchstens 40 € je Rechnung — mehr weist die
        Datenbank ab; an Privatkunden eine Warnung, weil das Gesetz nur
        „angemessen“ sagt. Keine Rechtsberatung; mit der WKO abzustimmen.
      */}
      {(() => {
        const befund = mahnspesenBefund(rates);
        return (
          <>
            {befund.firmaZuViel !== null && (
              <p role="alert" className="text-meta text-danger">
                Firmenkunden: höchstens 40 € je Rechnung (§ 458 UGB) — zusammen stehen hier{' '}
                {euro(befund.firmaZuViel)}. So lässt sich nicht speichern.
              </p>
            )}
            {befund.privatHoch !== null && (
              <Hinweiszeile stufe="warn">
                <p>
                  Privatkunden: zusammen {euro(befund.privatHoch)} je Rechnung, mehr als 40 €. Das
                  Gesetz verlangt nur „angemessene“ Kosten (§ 1333 Abs 2 ABGB) — bitte bewusst
                  entscheiden.
                </p>
              </Hinweiszeile>
            )}
          </>
        );
      })()}
      {/*
        DER BASISZINSSATZ MIT SEINEM HALBJAHR, nicht allein — und seit dem
        Testbericht vom 30.09.2026 (G30) als Verlauf: je Halbjahr einer, damit
        auch eine ältere Forderung mit dem damals gültigen Satz gerechnet wird.
      */}
      <BasiszinsVerlauf rates={rates} setRates={setRates} />
    </>
  );
}

function RechnungsvorgabenHinweis() {
  return (
    <p className="mt-2 flex flex-wrap items-center gap-1 text-meta text-ink-muted">
      Mahnspesen gelten je Kundenart; Skonto steht mit Betrag und Frist auf der
      Rechnung; ab der Mahnung stehen gesetzliche Verzugszinsen auf dem Beleg.
      <InfoHint about="Mahnspesen, Skonto und Verzugszinsen">
        <strong>Mahnspesen</strong> gelten je Stufe, getrennt nach Firmenkunden (mit UID)
        und Privatkunden. An Privatkunden sind nur angemessene, tatsächlich entstandene
        Mahnkosten zu ersetzen (§ 1333 Abs 2 ABGB) — hohe Pauschalen halten dort oft nicht. An
        Firmenkunden steht ab dem Verzug eine Pauschale von 40 € zu (§ 458 UGB); sie deckt
        die Mahnkosten bis zu dieser Höhe ab und steht ab der Mahnung auf dem Beleg.
        <br />
        <br />
        <strong>Skonto</strong> gilt für Rechnungen und Schlussrechnungen, nicht für
        Anzahlungen; die Frist endet spätestens mit dem Zahlungsziel. Zahlt der Kunde in der
        Frist den Betrag abzüglich Skonto, gleicht ein Haken beim Erfassen der Zahlung den
        Rest aus. Die Umsatzsteuer darauf berichtigt die Kanzlei beim Buchen der Zahlung.
        <br />
        <br />
        <strong>Verzugszinsen:</strong> Gerechnet wird vom Zahlungsziel bis zum Tag der Mahnung, auf den offenen Betrag. An
        Verbraucher 4 % im Jahr (§ 1000 ABGB), an Unternehmer 9,2 Prozentpunkte über dem
        Basiszinssatz (§ 456 UGB). Als Unternehmer gilt ein Kunde mit UID.
        <br />
        <br />
        Den Basiszinssatz veröffentlicht die Oesterreichische Nationalbank; er ändert sich
        zum 1. Jänner und 1. Juli. Er gilt hier nur für das eingetragene Halbjahr — danach
        rechnet die Mahnung an Unternehmer keine Zinsen, bis der neue Satz eingetragen ist,
        und sagt das beim Erzeugen.
      </InfoHint>
    </p>
  );
}
