import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import * as dn from '@/lib/db/pg/datanorm';
import type { WithId } from '@/lib/db/core';
import Card from '@/components/Card';
import Button from '@/components/Button';
import { Masslinie } from '@/components/Planlinie';
import { Weg } from '@/components/Lotwege';
import Metric, { MetricRow } from '@/components/Metric';
import { Beschriftung, InputField, SelectField } from '@/components/Field';
import InfoHint from '@/components/InfoHint';
import { Marke, Warnung, Zustand } from '@/components/Badge';
import { ErrorState, SkeletonList } from '@/components/States';
import ConfirmDialog from '@/components/ConfirmDialog';
import IconButton from '@/components/IconButton';
import Icon from '@/components/Icon';
import { useToast } from '@/components/Toast';
import {
  befunde,
  dekodiere,
  layoutWarnung,
  liesDatanorm,
  ohneDoppelte,
  type DatanormArtikel,
  type DatanormErgebnis,
} from './datanorm';
import { datumAT, datumAusMs } from '@/lib/datum';
import { einheitNorm } from '@/lib/einheit';
import { grundAus } from '@/lib/fehlerGrund';
import { leseZahl, zahlAlsText, zahlOder } from '@/lib/zahl';
import { euroPreis } from '@/lib/betrag';
import ZahlFeld from '@/components/ZahlFeld';
import Angaben, { Nummer } from '@/components/Angaben';
import { MehrAnzeigen } from '@/components/LotBausteine';
import { List, ListRow } from '@/components/ListRow';
import { useAbTablet } from '@/lib/useAbTablet';
import { useModul } from '@/lib/useModule';
import { menge as fmtMenge } from '@/lib/menge';
import { VerkaufspreiseHinweis } from './VerkaufspreiseNachziehen';
import '@/styles/ansicht-katalogimport.css';

/**
 * Den Artikelkatalog des Grosshändlers einspielen — erst ansehen, dann
 * übernehmen.
 *
 * DER PROBELAUF IST DER EIGENTLICHE INHALT DIESER SEITE. Eine
 * DATANORM-Datei bringt Zehntausende Artikel mit; was davon richtig gelesen
 * wurde, sieht man nicht, indem man es einspielt und hinterher nachschaut.
 * Also: lesen, ZEIGEN, was dabei herauskam, und erst auf einen zweiten Klick
 * schreiben. Bis dahin ist nichts in der Datenbank.
 *
 * ES GIBT DREI SCHRITTE UND IMMER NUR EINEN AUF DEM SCHIRM. Die Seite hätte
 * sonst drei Formulare übereinander, von denen zwei nicht dran sind — und
 * genau so entsteht der Eindruck, eine Software sei kompliziert. Die langen
 * Erklärungen stehen hinter „i", nicht im Fluss.
 */

type Schritt = 'datei' | 'probelauf' | 'fertig';

/** Wie viele nicht verstandene Zeilen die Ansicht zeigt. */
const ZEIGE_ZEILEN = 50;
/** So viele Artikel zeigt die Vorschau. */
const VORSCHAU_ZEILEN = 5;

const SCHRITTFOLGE: readonly [Schritt, string][] = [['datei', 'Datei'], ['probelauf', 'Probelauf'], ['fertig', 'Übernommen']];

/** Satzarten, die es gibt, die der Leser aber nicht auswertet — mit ihrem Namen, wo er feststeht. */
const SATZART: Record<string, string> = { T: 'Langtexte', P: 'Preisänderungen', W: 'Warengruppen' };

export default function KatalogImport({
  onZuordnen,
}: {
  /** Öffnet die offenen Lieferantenartikel (M03a) — von der Seite, die beides trägt. */
  onZuordnen?: () => void;
} = {}) {
  const { user } = useAuth();
  const toast = useToast();
  const betrieb = user?.companyId ?? '';
  /* M03a: die Zuordnung offener Lieferantenartikel und die Preissprünge, je eigener Schalter. */
  const zuordnenAn = useModul('material.katalogversionen');
  const verlaufAn = useModul('material.katalogpreisverlauf');

  const [schritt, setSchritt] = useState<Schritt>('datei');
  const [fehler, setFehler] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [lieferanten, setLieferanten] = useState<WithId<dn.Lieferant>[]>([]);
  const [lieferant, setLieferant] = useState('');
  const [neuerName, setNeuerName] = useState('');
  /** Der neue Lieferant: brach es nach dem Anlegen ab, trifft der zweite Versuch denselben. */
  const kennung = useRef(crypto.randomUUID());

  const [datei, setDatei] = useState<{ name: string; zeichensatz: string } | null>(null);
  /** Was die Datei hergibt — ungefiltert; nur die Prüfung auf ein verschobenes Layout liest es. */
  const [gelesen, setGelesen] = useState<DatanormErgebnis | null>(null);
  /** Ohne doppelte Artikelnummern (G25) — das zeigt der Probelauf, und nur das wird übernommen. */
  const ergebnis = useMemo(() => (gelesen ? ohneDoppelte(gelesen) : null), [gelesen]);
  /** Was der Katalog zu den Artikeln der Vorschau heute sagt (D3-C8). */
  const [bisher, setBisher] = useState<ReadonlyMap<string, dn.BisherigerArtikel>>(new Map());
  const [satzartenOffen, setSatzartenOffen] = useState(false);
  const [saetze, setSaetze] = useState<Record<string, string>>({});
  const [fortschritt, setFortschritt] = useState<number | null>(null);
  /** Was gerade läuft: Zeilen ins Zwischenlager senden, oder sie in den Stamm übernehmen. */
  const [phase, setPhase] = useState<'senden' | 'uebernehmen'>('senden');
  /**
   * Der Lauf, dessen Zeilen schon im Zwischenlager liegen. Bricht die
   * Übernahme zwischen zwei Blöcken ab, setzt „Weiter übernehmen“ hier fort,
   * statt den Katalog ein zweites Mal zu senden.
   */
  const [laufInArbeit, setLaufInArbeitZustand] = useState<string | null>(null);
  const laufInArbeitRef = useRef<string | null>(null);
  const setLaufInArbeit = (l: string | null) => {
    laufInArbeitRef.current = l;
    setLaufInArbeitZustand(l);
  };
  const [bericht, setBericht] = useState<dn.UebernahmeBericht | null>(null);
  /** Der Lauf, dessen Bericht gerade steht — seine Preissprünge holt die Liste darunter. */
  const [fertigerLauf, setFertigerLauf] = useState<string | null>(null);
  const [laeufe, setLaeufe] = useState<WithId<dn.Lauf>[]>([]);
  /** Ein liegengebliebener Lauf aus dem Protokoll, nach dem gefragt wird. */
  const [verwerfenFrage, setVerwerfenFrage] = useState<WithId<dn.Lauf> | null>(null);
  const dateiFeld = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!betrieb) return;
    dn.lieferanten(betrieb)
      .then((l) => {
        setLieferanten(l);
        if (l.length === 1) setLieferant(l[0].id);
      })
      .catch((e) => setFehler(grundAus(e, 'Die Großhändler konnten nicht geladen werden.')));
    dn.laeufe(betrieb, 10).then(setLaeufe).catch(() => undefined);
  }, [betrieb]);

  const zahlen = useMemo(() => (ergebnis ? befunde(ergebnis) : null), [ergebnis]);
  const warnung = useMemo(() => (gelesen ? layoutWarnung(gelesen) : undefined), [gelesen]);

  /**
   * Die Rabattgruppen, die in dieser Datei mit einem LISTENpreis vorkommen.
   *
   * Nur für die ist ein Satz nötig: ein Nettopreis ist schon der
   * Einkaufspreis. Die Anzahl steht daneben, damit erkennbar ist, welche
   * Gruppe sich zu füllen lohnt und welche zwei Artikel betrifft.
   */
  const gruppen = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of ergebnis?.artikel ?? []) {
      if (a.preisArt !== 'liste' || a.preis === undefined) continue;
      const g = a.rabattgruppe ?? '';
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [ergebnis]);

  const offeneGruppen = gruppen.filter(([g]) => (saetze[g] ?? '').trim() === '').length;

  async function lieferantWaehlen(): Promise<string> {
    if (lieferant) return lieferant;
    const name = neuerName.trim();
    if (!name) throw new Error('Bitte einen Lieferanten wählen oder anlegen.');
    const id = await dn.lieferantAnlegen(betrieb, name, undefined, kennung.current);
    setLieferanten(await dn.lieferanten(betrieb));
    setLieferant(id);
    setNeuerName('');
    kennung.current = crypto.randomUUID();
    return id;
  }

  async function dateiLesen(f: File) {
    setFehler(null);
    setBusy(true);
    try {
      /*
        ERST LESEN, DANN DEN LIEFERANTEN ANLEGEN. Andersherum bliebe nach
        einer unlesbaren Datei ein Lieferant stehen, den niemand bestellt hat
        — und beim zweiten Versuch stünde er doppelt da.
      */
      const roh = dekodiere(await f.arrayBuffer());
      const e = liesDatanorm(roh.text);
      const wer = await lieferantWaehlen();
      setDatei({ name: f.name, zeichensatz: roh.zeichensatz });
      setGelesen(e);
      setSatzartenOffen(false);

      // Die schon hinterlegten Sätze in die Felder — sonst tippt der Betrieb
      // bei jedem Katalog dieselben Zahlen neu.
      const [vorhanden, heute] = await Promise.all([
        dn.rabattsaetze(betrieb, wer),
        // Der Vergleich ist eine Beigabe: fehlt er, zeigt die Vorschau die Datei wie bisher.
        dn.bisherigeArtikel(betrieb, wer, ohneDoppelte(e).artikel.slice(0, VORSCHAU_ZEILEN).map((a) => a.artikelnummer))
          .catch(() => new Map<string, dn.BisherigerArtikel>()),
      ]);
      setSaetze(Object.fromEntries(vorhanden.map((r) => [r.gruppe, zahlAlsText(r.prozent)])));
      setBisher(heute);
      setSchritt('probelauf');
    } catch (e) {
      setFehler(grundAus(e, 'Die Datei konnte nicht gelesen werden.'));
    } finally {
      setBusy(false);
      if (dateiFeld.current) dateiFeld.current.value = '';
    }
  }

  async function uebernehmen() {
    if (!ergebnis || !datei) return;
    setFehler(null);
    setBusy(true);
    try {
      // Erst die Rabattsätze, dann der Lauf: die Übernahme liest sie, und
      // was hier nicht steht, lässt den Einkaufspreis leer.
      // Ein Satz, der sich nicht lesen lässt, wird gemeldet, nicht still
      // übersprungen (M15) — sonst fehlte der Einkaufspreis ohne ein Wort.
      for (const [gruppe, wert] of Object.entries(saetze)) {
        const { fehler } = leseZahl(wert);
        if (fehler) throw new Error(`${gruppe === '' ? 'Ohne Gruppe' : `Gruppe ${gruppe}`}: ${fehler}`);
      }
      for (const [gruppe, wert] of Object.entries(saetze)) {
        const zahl = zahlOder(wert, NaN);
        if (wert.trim() === '' || !Number.isFinite(zahl)) continue;
        await dn.rabattsatzSetzen(betrieb, lieferant, gruppe, zahl);
      }

      let lauf = laufInArbeit;
      if (!lauf) {
        lauf = await dn.laufAnlegen(betrieb, lieferant, datei.name, datei.zeichensatz, {
          ...befunde(ergebnis),
          artikel: ergebnis.artikel.length,
        });
        setPhase('senden');
        setFortschritt(0);
        await dn.zeilenSchicken(betrieb, lauf, ergebnis.artikel, setFortschritt);
        setLaufInArbeit(lauf);
      }
      // In Blöcken (Migration 20261010300000): ein Zug scheiterte an der Zeitgrenze.
      const gesamt = ergebnis.artikel.length;
      setPhase('uebernehmen');
      setFortschritt(0);
      setBericht(await dn.uebernehmen(lauf, undefined, (offen) => setFortschritt(gesamt - offen)));
      setFertigerLauf(lauf);
      setLaufInArbeit(null);
      setFortschritt(null);
      setLaeufe(await dn.laeufe(betrieb, 10));
      setSchritt('fertig');
      toast.success('Katalog übernommen');
    } catch (e) {
      const grund = grundAus(e, 'Der Katalog konnte nicht übernommen werden.');
      setFehler(
        laufInArbeitRef.current
          ? `${grund} — Was bis hierher übernommen ist, bleibt im Katalog; „Weiter übernehmen“ setzt beim Rest fort.`
          : grund,
      );
      setFortschritt(null);
    } finally {
      setBusy(false);
    }
  }

  /*
    VERWERFEN VERWIRFT (11.11.2026). Bis hierher setzte der Knopf nur die
    Maske zurück: brach die Übernahme ab und man verwarf, blieb der Lauf
    „nicht abgeschlossen“ stehen und seine übrigen Zeilen fuhren in jeder
    Sicherung mit. Liegt ein Lauf im Zwischenlager, geht er jetzt mit; was er
    schon übernommen hat, bleibt im Katalog.
  */
  async function laufWeg(lauf: string): Promise<boolean> {
    try {
      await dn.laufVerwerfen(lauf);
    } catch (e) {
      // Als Meldung, nicht als `fehler`: nach der Übernahme steht die Maske nicht, die ihn zeigt.
      toast.error(grundAus(e, 'Der Lauf konnte nicht verworfen werden.'));
      return false;
    } finally {
      dn.laeufe(betrieb, 10).then(setLaeufe).catch(() => undefined);
    }
    toast.success('Lauf verworfen');
    return true;
  }

  /*
    VERWERFEN MITTEN IN DER ÜBERNAHME FRAGT NACH (F15, Nacharbeit). Liegt
    schon ein Lauf auf dem Server, löscht „Verwerfen“ dessen Zwischenlager
    endgültig — ein Rückgängig gibt es dafür nicht (die Datei liegt nur auf
    diesem Gerät; neu einlesen ist der Weg zurück). Ohne Lauf ist nichts
    gesendet: dann geht es wie bisher ohne Frage zurück zur Dateiwahl.
  */
  const [wizardFrage, setWizardFrage] = useState(false);
  async function verwerfen() {
    if (laufInArbeitRef.current) {
      setWizardFrage(true);
      return;
    }
    zurueck();
  }
  async function verwerfenBestaetigt() {
    const lauf = laufInArbeitRef.current;
    setWizardFrage(false);
    if (lauf) {
      setBusy(true);
      const weg = await laufWeg(lauf);
      setBusy(false);
      if (!weg) return;
    }
    zurueck();
  }

  function zurueck() {
    setLaufInArbeit(null);
    setFertigerLauf(null);
    setGelesen(null);
    setDatei(null);
    setBericht(null);
    setFehler(null);
    setSchritt('datei');
  }

  const frage = (
    <>
    <ConfirmDialog
      open={wizardFrage}
      title="Lauf verwerfen?"
      confirmLabel="Verwerfen"
      message="Was schon übernommen ist, bleibt im Katalog; die übrigen Zeilen dieses Laufs werden gelöscht. Die Datei lässt sich danach neu einlesen."
      onCancel={() => setWizardFrage(false)}
      onConfirm={verwerfenBestaetigt}
    />
    <ConfirmDialog
      open={!!verwerfenFrage}
      title="Lauf verwerfen?"
      confirmLabel="Verwerfen"
      message={verwerfenFrage
        ? `„${verwerfenFrage.dateiname ?? 'ohne Dateiname'}“ vom ${datumAusMs(verwerfenFrage.createdAt)} ist nicht abgeschlossen. Was er schon übernommen hat, bleibt im Katalog; seine übrigen Zeilen werden gelöscht.`
        : ''}
      onCancel={() => setVerwerfenFrage(null)}
      onConfirm={async () => {
        if (verwerfenFrage) await laufWeg(verwerfenFrage.id);
        setVerwerfenFrage(null);
      }}
    />
    </>
  );

  // Immer an derselben Stelle, in jedem der drei Schritte: wo man steht und was noch kommt (D3-C8).
  const stelle = SCHRITTFOLGE.findIndex(([s]) => s === schritt);
  const weg = (
    <div className="import-weg">
      <Weg
        name="Katalog einspielen"
        schritte={SCHRITTFOLGE.map(([s, name], i) => ({
          name,
          stand: i < stelle || schritt === 'fertig' ? 'erledigt' : s === schritt ? 'jetzt' : 'offen',
        }))}
      />
    </div>
  );

  if (schritt === 'fertig' && bericht) {
    const offen = zuordnenAn ? bericht.offenZuzuordnen ?? 0 : 0;
    const spruenge = verlaufAn ? bericht.preisspruenge ?? 0 : 0;
    const einheit = bericht.einheitNichtUebernommen ?? 0;
    const einheitNamen = bericht.einheitNichtUebernommenArtikel ?? [];
    return (
      <div className="space-y-6">
        <Card title="Übernommen">
          {weg}
          <MetricRow>
            <Metric label="Neu angelegt" value={bericht.angelegt} />
            <Metric label="Aktualisiert" value={bericht.geaendert} />
            {bericht.ausgelaufen > 0 && <Metric label="Ausgelaufen" value={bericht.ausgelaufen} />}
            {bericht.ohneRabattsatz > 0 && <Metric label="Ohne Einkaufspreis" value={bericht.ohneRabattsatz} tone="warning" />}
            {offen > 0 && <Metric label="Offen zuzuordnen" value={offen} tone="warning" />}
            {spruenge > 0 && <Metric label="Preissprünge" value={spruenge} tone="warning" />}
            {einheit > 0 && <Metric label="Einheit nicht übernommen" value={einheit} tone="warning" />}
          </MetricRow>
          {(einheit > 0 || bericht.ohneRabattsatz > 0 || offen > 0) && (
            <ul className="mt-4 space-y-2 text-fliess text-ink">
              {/*
                DIE EINHEIT BLIEB STEHEN (M-3): die Datei wollte sie ändern,
                während Bestand, Anforderungen oder Rüstlisten noch in der alten
                stehen. Still übernommen, wären aus 20 Stangen 20 Meter geworden —
                und der neue Einkaufspreis gälte je Meter.
              */}
              {einheit > 0 && (
                <li className="flex flex-wrap items-center gap-x-2">
                  <span className="min-w-0 flex-1">
                    Einheit und Einkaufspreis unverändert, weil noch Bestand oder offene Mengen in der
                    bisherigen Einheit stehen{einheitNamen.length > 0 ? `: ${einheitNamen.join(', ')}${einheit > einheitNamen.length ? ' …' : ''}` : '.'}
                  </span>
                  <InfoHint about="die nicht übernommene Einheit">
                    Ändern lässt sich die Einheit im Katalog beim Artikel, mit einer Rückfrage zu den
                    Zahlen. Der nächste Lauf übernimmt dann auch den Preis.
                  </InfoHint>
                </li>
              )}
              {bericht.ohneRabattsatz > 0 && (
                <li className="flex flex-wrap items-center gap-x-2">
                  <span className="min-w-0 flex-1">
                    {bericht.ohneRabattsatz === 1 ? '1 Artikel hat' : `${bericht.ohneRabattsatz} Artikel haben`} nur einen
                    Listenpreis, weil zur Rabattgruppe kein Satz hinterlegt ist.
                  </span>
                  <InfoHint about="Artikel ohne Einkaufspreis">
                    Die Nachkalkulation führt sie weiter als Lücke. Trag den Satz beim nächsten
                    Einspielen ein — er bleibt gespeichert.
                  </InfoHint>
                </li>
              )}
              {/*
                DER HINWEIS NACH DER ÜBERNAHME (M03a, E01): was offen blieb, hat
                keinen Preis im Vergleich und ändert keinen Artikel, bis jemand
                zuordnet.
              */}
              {offen > 0 && (
                <li className="flex flex-wrap items-center gap-x-2">
                  <span className="min-w-0 flex-1">
                    {offen === 1 ? '1 Artikel ist' : `${offen} Artikel sind`} noch keinem Artikel im Katalog zugeordnet.
                  </span>
                  <InfoHint about="offene Lieferantenartikel">
                    Die Nummer gehört im Katalog schon einem Artikel eines anderen Großhändlers, oder
                    die Zuordnung wurde von Hand gelöst. Die Preise sind gespeichert; sie gelten, sobald du
                    zuordnest oder einen neuen Artikel anlegst.
                  </InfoHint>
                </li>
              )}
            </ul>
          )}
          {/* Gefüllt ist, was dieser Katalog noch braucht — nicht der nächste. */}
          <div className="fuss-aktionen mt-4">
            <Button variant="secondary" onClick={zurueck}>Weiterer Katalog</Button>
            {onZuordnen && offen > 0 && <Button onClick={onZuordnen}>Offene zuordnen</Button>}
          </div>
        </Card>
        {fertigerLauf && spruenge > 0 && <Preisspruenge laufId={fertigerLauf} />}
        <VerkaufspreiseHinweis />
        <Protokoll laeufe={laeufe} inArbeit={laufInArbeit} onVerwerfen={setVerwerfenFrage} />
        {frage}
      </div>
    );
  }

  /*
    DER ABSCHLUSS STEHT IM LETZTEN BLATT (D3-12), die Hauptaktion rechts und am
    Handy daneben statt darunter. Frei auf dem Raster gehörte er zu nichts.
    Ein Fehler steht bei dem Knopf, der ihn ausgelöst hat — oben auf der Seite
    war er am Handy nicht im Bild.
  */
  const vorschau = !!ergebnis && ergebnis.artikel.length > 0 && !warnung;
  const abschluss = schritt === 'probelauf' && zahlen && (
    <div className="mt-4 space-y-4">
      {fehler && <ErrorState message={fehler} />}
      <div className="fuss-aktionen">
        <Button variant="ghost" onClick={() => void verwerfen()} disabled={busy}>Verwerfen</Button>
        <Button onClick={() => void uebernehmen()} loading={busy} disabled={!!warnung || zahlen.artikel === 0}>
          {fortschritt !== null
            ? `Wird ${phase === 'senden' ? 'übertragen' : 'übernommen'} …`
            : laufInArbeit
              ? 'Weiter übernehmen'
              : `${zahlen.artikel} Artikel übernehmen`}
        </Button>
      </div>
      {/*
        DER FORTSCHRITT ALS MASSLINIE (Planlinie B2) statt „3 von 10 …“ im
        Knopf: übertragene Artikel gegen alle der Datei. Die Zahl steht
        weiter daran; der Knopf sagt nur noch, was gerade geschieht.
      */}
      {fortschritt !== null && (
        <Masslinie
          ist={fortschritt}
          soll={zahlen.artikel}
          istText={`${fortschritt} von ${zahlen.artikel} ${phase === 'senden' ? 'übertragen' : 'übernommen'}`}
          sollText={`${zahlen.artikel} Artikel`}
          name={`${fortschritt} von ${zahlen.artikel} Artikeln ${phase === 'senden' ? 'übertragen' : 'übernommen'}`}
        />
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      {schritt === 'datei' && (
        <Card
          title="Katalog einspielen"
          hint={
            <>
              DATANORM ist das Austauschformat, in dem Großhändler ihre Preislisten liefern —
              meist als Datei mit der Endung <code>.001</code>. Eingelesen wird sie hier{' '}
              <strong>zuerst nur angesehen</strong>: du bekommst einen Bericht darüber, was
              erkannt wurde und was nicht, und entscheidest danach, ob übernommen wird. Bis dahin
              ändert sich am Katalog nichts.
            </>
          }
        >
          {weg}
          <div className="space-y-4">
            {lieferanten.length > 0 && (
              <SelectField
                id="dn-lieferant"
                label="Lieferant"
                value={lieferant}
                onChange={(e) => setLieferant(e.target.value)}
              >
                <option value="">Neuen Lieferanten anlegen …</option>
                {lieferanten.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </SelectField>
            )}
            {lieferant === '' && (
              <div className="feld-mit-hilfe">
                <div className="grow">
                  <InputField
                    id="dn-neu"
                    label="Name des Lieferanten"
                    placeholder="z. B. HTI Großhandel"
                    value={neuerName}
                    onChange={(e) => setNeuerName(e.target.value)}
                    pflicht
                  />
                </div>
                <InfoHint about="der Lieferant">
                  Der Preis eines Artikels gehört zum Lieferanten, nicht zum Artikel: derselbe
                  Kugelhahn kostet bei zwei Großhändlern zwei verschiedene Beträge. Deshalb
                  gehört jeder Katalog zu genau einem Lieferanten.
                </InfoHint>
              </div>
            )}

            {zuordnenAn && onZuordnen && (
              <p className="text-meta text-ink-muted">
                Was ein Katalog nicht selbst zuordnen durfte, steht unter{' '}
                <button type="button" className="link-weiter" onClick={onZuordnen}>
                  Offene Lieferantenartikel
                </button>
              </p>
            )}
            {/*
              DIE DATEI ÜBER EINEN KNOPF DER LINIE (E72, 09.11.2026), wie in der
              Dokumentablage: das Feld des Browsers stand mit „Choose File“ /
              „Keine ausgewählt“ in seiner eigenen Sprache und Gestalt da.
              Das Feld selbst bleibt — unsichtbar, ohne eigenen Tab-Halt — und
              trägt weiter den Namen „DATANORM-Datei“.
            */}
            <div className="flex flex-col items-start gap-2">
              <Beschriftung id="dn-datei" label="DATANORM-Datei" />
              <input
                ref={dateiFeld}
                id="dn-datei"
                type="file"
                accept=".001,.002,.003,.dat,.txt,text/plain"
                tabIndex={-1}
                className="sr-only"
                disabled={busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void dateiLesen(f);
                }}
              />
              <Button variant="secondary" loading={busy} onClick={() => dateiFeld.current?.click()}>
                Datei auswählen
              </Button>
            </div>
            {fehler && <ErrorState message={fehler} />}
          </div>
        </Card>
      )}

      {schritt === 'probelauf' && ergebnis && zahlen && datei && (
        <>
          <Card
            title="Probelauf"
            action={<Marke>{datei.name}</Marke>}
            hint={
              <>
                Noch ist nichts geschrieben. Gelesen wurde die Datei als{' '}
                <strong>{datei.zeichensatz}</strong> — stehen in den Bezeichnungen unten falsche
                Umlaute, liegt es daran. „Nur Listenpreis“ heißt: der Preis in der Datei ist der
                Preis <em>vor</em> dem ausgehandelten Rabatt; ohne hinterlegten Rabattsatz
                entsteht daraus kein Einkaufspreis.
              </>
            }
          >
            {weg}
            {/* Nur, was es zu sagen gibt (D3-T20): eine Null ist hier der Normalfall. */}
            <MetricRow>
              <Metric label="Artikel erkannt" value={zahlen.artikel} />
              {zahlen.ohnePreis > 0 && <Metric label="Ohne Preis" value={zahlen.ohnePreis} tone="warning" />}
              {zahlen.nurListenpreis > 0 && <Metric label="Nur Listenpreis" value={zahlen.nurListenpreis} />}
              {/* Nicht verstanden ODER doppelt in der Datei (G25) — beides geht nicht in den Katalog. */}
              {zahlen.unverstanden > 0 && <Metric label="Nicht übernommen" value={zahlen.unverstanden} tone="warning" />}
            </MetricRow>
            <p className="mt-3 text-meta text-ink-muted">
              {[
                zahlen.neu > 0 && `${zahlen.neu} neu`,
                zahlen.aenderungen > 0 && `${zahlen.aenderungen} geändert`,
                zahlen.loeschungen > 0 && (zahlen.loeschungen === 1 ? '1 läuft aus' : `${zahlen.loeschungen} laufen aus`),
                ergebnis.ean.gelesen > 0 && `${ergebnis.ean.gelesen} mit EAN`,
                ergebnis.ean.verworfen > 0 && `${ergebnis.ean.verworfen} ungültige EAN nicht übernommen`,
              ].filter(Boolean).join(', ')}
            </p>
            {zahlen.uebersprungen > 0 && (
              <div className="mt-1 text-meta text-ink-muted">
                <button type="button" className="link-weiter" aria-expanded={satzartenOffen} onClick={() => setSatzartenOffen((o) => !o)}>
                  {zahlen.uebersprungen === 1 ? '1 weitere Zeile der Datei' : `${zahlen.uebersprungen} weitere Zeilen der Datei`} {satzartenOffen ? 'ausblenden' : 'anzeigen'}
                </button>
                {satzartenOffen && (
                  <p className="mt-1">
                    Gehören nicht zum Artikel und wurden nicht gelesen:{' '}
                    {Object.entries(ergebnis.uebersprungen)
                      .map(([art, n]) => `${SATZART[art] ?? 'Satzart'} (${art}) ${n}`).join(', ')}
                  </p>
                )}
              </div>
            )}
            {!vorschau && !warnung && abschluss}
          </Card>

          {warnung && (
            <Card title="Die Felder stehen anders als erwartet">
              <p className="text-fliess">{warnung}</p>
              <p className="mt-3 text-meta text-ink-muted">
                Die Zeilen unten zeigen, woran es liegt. Schick deinem Großhändler die
                Rückmeldung, welche DATANORM-Fassung er liefert.
              </p>
              {abschluss}
            </Card>
          )}

          {gruppen.length > 0 && !warnung && (
            <Card
              title="Rabattsätze" anzahl={gruppen.length}
              action={
                offeneGruppen > 0 ? <Warnung>{offeneGruppen} offen</Warnung> : <Marke>vollständig</Marke>
              }
              hint={
                <>
                  Die Datei liefert die Rabatt<em>gruppe</em>, nicht den Satz — wie hoch dein Rabatt
                  ist, hast du mit deinem Großhändler ausgehandelt, und das steht in keiner Norm.
                  Was du hier einträgst, bleibt gespeichert und gilt auch für den nächsten Katalog.
                  Eine Gruppe ohne Satz ist kein Fehler: die Artikel kommen in den Katalog, nur
                  eben ohne Einkaufspreis.
                </>
              }
            >
              {/* Zwei Ziffern brauchen kein Feld über die ganze Seite: der Satz steht in der Zeile seiner Gruppe. */}
              <ul className="rabatt-liste">
                {gruppen.map(([gruppe, anzahl]) => (
                  <li key={gruppe} className="rabatt-zeile">
                    <ZahlFeld
                      id={`dn-satz-${gruppe || 'ohne'}`}
                      label={`${gruppe === '' ? 'Ohne Gruppe' : `Gruppe ${gruppe}`} (${anzahl} Artikel)`}
                      einheit="%"
                      value={saetze[gruppe] ?? ''}
                      onChange={(t) => setSaetze({ ...saetze, [gruppe]: t })}
                    />
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {ergebnis.unverstanden.length > 0 && (
            <Card
              title="Nicht übernommene Zeilen" anzahl={ergebnis.unverstanden.length}
              hint={
                <>
                  Diese Zeilen werden <strong>nicht</strong> übernommen. Die Originalzeile steht
                  neben dem Grund, damit erkennbar ist, ob es an der Datei liegt oder daran, dass
                  dein Großhändler die Norm anders auslegt.
                </>
              }
            >
              <ul className="space-y-3 text-fliess">
                {ergebnis.unverstanden.slice(0, ZEIGE_ZEILEN).map((z) => (
                  <li key={z.zeile} className="border-l-2 border-line pl-3">
                    <p className="font-normal">
                      Zeile {z.zeile}: {z.grund}
                    </p>
                    <p className="mt-1 break-all font-mono text-xs text-ink-muted">{z.inhalt}</p>
                  </li>
                ))}
              </ul>
              {ergebnis.unverstanden.length > ZEIGE_ZEILEN && (
                <p className="mt-3 text-meta text-ink-muted">
                  … und {ergebnis.unverstanden.length - ZEIGE_ZEILEN} weitere.
                </p>
              )}
            </Card>
          )}

          {vorschau && (
            <Card
              title="Vorschau"
              hint="Die ersten fünf Artikel, so wie sie in den Katalog gingen. Stimmen Bezeichnung, Einheit und Preis hier nicht, stimmen sie auch bei den übrigen nicht. „Bisher“ ist der Preis, der heute zu dieser Nummer im Katalog steht."
              buendig
            >
              <Vorschau artikel={ergebnis.artikel.slice(0, VORSCHAU_ZEILEN)} bisher={bisher} />
              <div className="import-abschluss">{abschluss}</div>
            </Card>
          )}
        </>
      )}

      <Protokoll laeufe={laeufe} inArbeit={laufInArbeit} onVerwerfen={setVerwerfenFrage} />
      {frage}
    </div>
  );
}

const PREISART: Record<DatanormArtikel['preisArt'], string> = { liste: 'Listenpreis', netto: 'Nettopreis', unbekannt: 'Preisart unbekannt' };

/**
 * DIE ERSTEN ARTIKEL DER DATEI, wie sie in den Katalog gingen (D3-C8, D3-P11):
 * ab dem Tablet eine Tabelle, damit Einheiten und Preise untereinander stehen;
 * am Handy die Zeile der übrigen Listen, dort bräuchte die Tabelle den Finger
 * zur Seite. Daneben, was heute im Katalog steht — ein Preis je 100 Stück oder
 * eine andere Einheit fällt am Vergleich auf, nicht an der Zahl.
 */
function Vorschau({ artikel, bisher }: { artikel: DatanormArtikel[]; bisher: ReadonlyMap<string, dn.BisherigerArtikel> }) {
  const tabelle = useAbTablet();
  const zeilen = artikel.map((a) => {
    const alt = bisher.get(a.artikelnummer);
    // Verglichen wird Gleiches: Liste mit Liste, netto mit Einkauf.
    const altPreis = a.preisArt === 'liste' ? alt?.listenpreis : a.preisArt === 'netto' ? alt?.einkaufspreis : null;
    return {
      schluessel: `${a.zeile}-${a.artikelnummer}`,
      nummer: a.artikelnummer,
      name: a.name || '(ohne Bezeichnung)',
      einheit: a.einheit ?? '—',
      preis: a.preis === undefined ? '—' : euroPreis(a.preis),
      art: a.verarbeitung === 'loeschung' ? 'Läuft aus' : a.preis === undefined ? 'Ohne Preis' : PREISART[a.preisArt],
      bisher: altPreis == null ? null : euroPreis(altPreis),
      weichtAb: a.einheit && alt?.einheit && einheitNorm(a.einheit) !== einheitNorm(alt.einheit)
        ? <Warnung>Einheit weicht ab, bisher {alt.einheit}</Warnung>
        : null,
    };
  });
  if (!tabelle) {
    return (
      <List>
        {zeilen.map((z) => (
          <ListRow
            key={z.schluessel}
            title={z.name}
            nummer={z.nummer}
            subtitle={
              <>
                <Angaben teile={[z.einheit, z.art, z.bisher && `bisher ${z.bisher}`]} />
                {z.weichtAb && <span className="mt-1 block">{z.weichtAb}</span>}
              </>
            }
            wert={z.preis}
          />
        ))}
      </List>
    );
  }
  return (
    <table className="tabelle import-vorschau">
      <thead>
        <tr>
          <th scope="col" className="import-anfang">Art.-Nr.</th>
          <th scope="col">Bezeichnung</th>
          <th scope="col">Einheit</th>
          <th scope="col">Preisart</th>
          <th scope="col" className="r import-ende">Preis</th>
        </tr>
      </thead>
      <tbody>
        {zeilen.map((z) => (
          <tr key={z.schluessel}>
            <td className="import-anfang whitespace-nowrap"><Nummer>{z.nummer}</Nummer></td>
            <td>{z.name}{z.weichtAb && <span className="mt-1 block">{z.weichtAb}</span>}</td>
            <td className="whitespace-nowrap">{z.einheit}</td>
            {/* „Preisart“ sagt schon die Spalte. */}
            <td className="whitespace-nowrap">{z.art === PREISART.unbekannt ? 'Unbekannt' : z.art}</td>
            <td className="r import-ende whitespace-nowrap">
              {z.preis}
              {/* Unter dem neuen Preis: eine eigene Spalte hatte am Tablet keinen Platz und brach mitten in der Zahl. */}
              {z.bisher && <span className="block text-meta text-ink-muted">bisher {z.bisher}</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Wer wann welchen Katalog eingespielt hat.
 *
 * Die Frage dahinter ist „seit wann steht bei dem Artikel dieser Preis" — und
 * die stellt sich erst, wenn eine Rechnung nicht stimmt. Dann ist es zu spät,
 * sie erst zu beantworten.
 */
function Protokoll({ laeufe, inArbeit, onVerwerfen }: {
  laeufe: WithId<dn.Lauf>[];
  /** Der Lauf, an dem die Maske gerade arbeitet — er hat dort sein eigenes „Verwerfen“. */
  inArbeit: string | null;
  onVerwerfen: (l: WithId<dn.Lauf>) => void;
}) {
  if (laeufe.length === 0) return null;
  return (
    <Card title="Bisher eingespielt" buendig>
      <List>
        {laeufe.map((l) => {
          const u = (l.bericht as { uebernahme?: dn.UebernahmeBericht } | null)?.uebernahme;
          const fertig = l.status === 'uebernommen';
          return (
            <ListRow
              key={l.id}
              title={l.dateiname ?? 'ohne Dateiname'}
              subtitle={<Angaben teile={[
                datumAusMs(l.createdAt),
                fertig && u && `${u.angelegt} neu, ${u.geaendert} aktualisiert${u.offenZuzuordnen ? `, ${u.offenZuzuordnen} offen` : ''}`,
              ]} />}
              zustand={fertig ? undefined : l.status === 'verworfen'
                ? <Zustand stand="storniert">Verworfen</Zustand>
                : <Zustand stand="offen">Nicht abgeschlossen</Zustand>}
            >
              {/* Liegengeblieben (etwa nach einem Neuladen mitten in der Übernahme): hier verwerfen. */}
              {l.status === 'offen' && l.id !== inArbeit && (
                <IconButton label={`Lauf „${l.dateiname ?? 'ohne Dateiname'}“ verwerfen`} tone="danger" onClick={() => onVerwerfen(l)}>
                  <Icon name="papierkorb" size={22} />
                </IconButton>
              )}
            </ListRow>
          );
        })}
      </List>
    </Card>
  );
}

/** Wie viele Preissprünge auf einmal stehen (Regel 4). */
const SPRUENGE_JE_SEITE = 20;

/**
 * DIE PREISSPRÜNGE DES LAUFS (M03a, E04) — seitenweise, größter zuerst: je
 * Artikel alt, neu und die Änderung in Prozent. Ab welcher Änderung, stellt
 * die Spitze unter Einstellungen › Sätze ein; der Lauf behält die Schwelle,
 * mit der er übernommen wurde.
 */
function Preisspruenge({ laufId }: { laufId: string }) {
  const [stand, setStand] = useState<{ gesamt: number; schwelle: number; zeilen: dn.Preissprung[] } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laedt, setLaedt] = useState(false);

  useEffect(() => {
    let weg = false;
    dn.preisspruenge(laufId, 0, SPRUENGE_JE_SEITE)
      .then((s) => {
        if (!weg) setStand(s);
      })
      .catch((e) => {
        if (!weg) setFehler(grundAus(e, 'Die Preissprünge konnten nicht geladen werden.'));
      });
    return () => {
      weg = true;
    };
  }, [laufId]);

  async function mehr() {
    if (!stand) return;
    setLaedt(true);
    try {
      const s = await dn.preisspruenge(laufId, stand.zeilen.length, SPRUENGE_JE_SEITE);
      setStand({ ...s, zeilen: [...stand.zeilen, ...s.zeilen] });
    } catch (e) {
      setFehler(grundAus(e, 'Weitere Preissprünge konnten nicht geladen werden.'));
    } finally {
      setLaedt(false);
    }
  }

  if (fehler) return <ErrorState message={fehler} />;
  // Das Blatt steht gleich da: was darunter folgt, rückt nicht nach.
  if (!stand) return <Card title="Preissprünge"><SkeletonList rows={3} /></Card>;
  return (
    <Card
      title="Preissprünge" anzahl={stand.gesamt}
      hint={`Preise, die sich gegen den vorigen desselben Großhändlers um mehr als ${fmtMenge(stand.schwelle)} % geändert haben — verglichen wird der Einkaufspreis, ohne ihn der Listenpreis.`}
      buendig
    >
      <List>
        {stand.zeilen.map((z) => (
          <ListRow
            key={z.lieferantenartikelId}
            title={z.artikel ?? z.bezeichnung}
            nummer={z.lieferantenNr}
            subtitle={<Angaben teile={[`${z.art === 'einkauf' ? 'Einkauf' : 'Liste'} seit ${datumAT(z.seit)}`]} />}
            wert={
              <Nummer>
                {euroPreis(z.alt)} → {euroPreis(z.neu)} ({z.prozent > 0 ? '+' : '−'}{fmtMenge(Math.abs(z.prozent))} %)
              </Nummer>
            }
          />
        ))}
      </List>
      <MehrAnzeigen anzahl={Math.max(0, stand.gesamt - stand.zeilen.length)} laedt={laedt} onClick={() => void mehr()} />
    </Card>
  );
}
