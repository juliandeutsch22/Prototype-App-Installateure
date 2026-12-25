import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import * as dn from '@/lib/db/pg/datanorm';
import type { WithId } from '@/lib/db/core';
import Card from '@/components/Card';
import Button from '@/components/Button';
import { Masslinie } from '@/components/Planlinie';
import Metric, { MetricRow } from '@/components/Metric';
import { InputField, SelectField } from '@/components/Field';
import InfoHint from '@/components/InfoHint';
import { Marke, Warnung } from '@/components/Badge';
import { ErrorState } from '@/components/States';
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
  type DatanormErgebnis,
} from './datanorm';
import { datumAusMs } from '@/lib/datum';
import { leseZahl, zahlOder } from '@/lib/zahl';
import { euroPreis } from '@/lib/betrag';
import ZahlFeld from '@/components/ZahlFeld';
import Angaben, { Nummer } from '@/components/Angaben';
import { MehrAnzeigen } from '@/components/LotBausteine';
import { List, ListRow } from '@/components/ListRow';
import { useModul } from '@/lib/useModule';
import { fmtMenge } from '@/lib/belegLayout';
import { datumAT } from '@/lib/datum';
import { VerkaufspreiseHinweis } from './VerkaufspreiseNachziehen';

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
      .catch((e: Error) => setFehler(e.message));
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

      // Die schon hinterlegten Sätze in die Felder — sonst tippt der Betrieb
      // bei jedem Katalog dieselben Zahlen neu.
      const vorhanden = await dn.rabattsaetze(betrieb, wer);
      setSaetze(Object.fromEntries(vorhanden.map((r) => [r.gruppe, String(r.prozent)])));
      setSchritt('probelauf');
    } catch (e) {
      setFehler((e as Error).message);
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
      const grund = (e as Error).message;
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
      toast.error(`Der Lauf ließ sich nicht verwerfen: ${(e as Error).message}`);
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

  if (schritt === 'fertig' && bericht) {
    return (
      <div className="space-y-6">
        <Card title="Übernommen">
          <MetricRow>
            <Metric label="Neu angelegt" value={bericht.angelegt} />
            <Metric label="Aktualisiert" value={bericht.geaendert} />
            <Metric label="Ausgelaufen" value={bericht.ausgelaufen} />
            <Metric
              label="Ohne Einkaufspreis"
              value={bericht.ohneRabattsatz}
              tone={bericht.ohneRabattsatz > 0 ? 'warning' : 'default'}
            />
            {zuordnenAn && (bericht.offenZuzuordnen ?? 0) > 0 && (
              <Metric label="Offen zuzuordnen" value={bericht.offenZuzuordnen ?? 0} tone="warning" />
            )}
            {verlaufAn && (bericht.preisspruenge ?? 0) > 0 && (
              <Metric label="Preissprünge" value={bericht.preisspruenge ?? 0} tone="warning" />
            )}
            {(bericht.einheitNichtUebernommen ?? 0) > 0 && (
              <Metric label="Einheit nicht übernommen" value={bericht.einheitNichtUebernommen ?? 0} tone="warning" />
            )}
          </MetricRow>
          {/*
            DIE EINHEIT BLIEB STEHEN (M-3): die Datei wollte sie ändern,
            während Bestand, Anforderungen oder Rüstlisten noch in der alten
            stehen. Still übernommen, wären aus 20 Stangen 20 Meter geworden —
            und der neue Einkaufspreis gälte je Meter. Ändern lässt sie sich im
            Katalog, mit Rückfrage und den Zahlen; der nächste Lauf bringt dann
            auch den Preis.
          */}
          {(bericht.einheitNichtUebernommen ?? 0) > 0 && (
            <div className="mt-4 text-meta text-ink-muted">
              <p>
                Bei {bericht.einheitNichtUebernommen === 1 ? 'einem Artikel' : `${bericht.einheitNichtUebernommen} Artikeln`} bringt
                der Katalog eine andere Einheit, während noch Bestand oder offene Mengen in der bisherigen
                stehen. Einheit und Einkaufspreis blieben deshalb, wie sie waren. Im Katalog beim Artikel
                die Einheit ändern (mit Rückfrage) — der nächste Lauf übernimmt dann auch den Preis.
              </p>
              {(bericht.einheitNichtUebernommenArtikel ?? []).length > 0 && (
                <p className="mt-1">
                  {(bericht.einheitNichtUebernommenArtikel ?? []).join(', ')}
                  {(bericht.einheitNichtUebernommen ?? 0) > (bericht.einheitNichtUebernommenArtikel ?? []).length ? ' …' : ''}
                </p>
              )}
            </div>
          )}
          {bericht.ohneRabattsatz > 0 && (
            <p className="mt-4 text-meta text-ink-muted">
              {bericht.ohneRabattsatz} Artikel stehen mit Listenpreis im Katalog, aber ohne
              Einkaufspreis — zu ihrer Rabattgruppe ist kein Satz hinterlegt. Die Nachkalkulation
              führt sie weiter als Lücke.
            </p>
          )}
          {/*
            DER HINWEIS NACH DER ÜBERNAHME (M03a, E01): was offen blieb, hat
            keinen Preis im Vergleich und ändert keinen Artikel, bis jemand
            zuordnet.
          */}
          {zuordnenAn && (bericht.offenZuzuordnen ?? 0) > 0 && (
            <p className="mt-4 text-meta text-ink-muted">
              {bericht.offenZuzuordnen} Artikel dieses Katalogs tragen eine Nummer, die im Katalog schon
              einem Artikel eines anderen Großhändlers gehört, oder sind von Hand gelöst. Sie wurden nicht
              zugeordnet und haben ihre Preise bei sich — ordne sie zu oder lege sie als neue Artikel an.
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={zurueck}>Weiteren Katalog einspielen</Button>
            {zuordnenAn && onZuordnen && (bericht.offenZuzuordnen ?? 0) > 0 && (
              <Button variant="secondary" onClick={onZuordnen}>Offene zuordnen</Button>
            )}
          </div>
        </Card>
        {verlaufAn && fertigerLauf && (bericht.preisspruenge ?? 0) > 0 && (
          <Preisspruenge laufId={fertigerLauf} />
        )}
        <VerkaufspreiseHinweis />
        <Protokoll laeufe={laeufe} inArbeit={laufInArbeit} onVerwerfen={setVerwerfenFrage} />
        {frage}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {fehler && <ErrorState message={fehler} />}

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
              <div className="flex flex-wrap items-end gap-x-2">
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
              <label htmlFor="dn-datei" className="text-meta font-normal">
                DATANORM-Datei
              </label>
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
            <MetricRow>
              <Metric label="Artikel erkannt" value={zahlen.artikel} />
              <Metric
                label="Ohne Preis"
                value={zahlen.ohnePreis}
                tone={zahlen.ohnePreis > 0 ? 'warning' : 'default'}
              />
              <Metric label="Nur Listenpreis" value={zahlen.nurListenpreis} />
              <Metric
                // Nicht verstanden ODER doppelt in der Datei (G25) — beides geht nicht in den Katalog.
                label="Nicht übernommen"
                value={zahlen.unverstanden}
                tone={zahlen.unverstanden > 0 ? 'warning' : 'default'}
              />
            </MetricRow>
            <p className="mt-4 text-meta text-ink-muted">
              {zahlen.neu} neu · {zahlen.aenderungen} Änderungen · {zahlen.loeschungen}{' '}
              Löschsätze
              {zahlen.uebersprungen > 0 && <> · {zahlen.uebersprungen} andere Satzarten</>}
              {ergebnis.ean.gelesen > 0 && <> · {ergebnis.ean.gelesen} mit EAN</>}
              {ergebnis.ean.verworfen > 0 && <> · {ergebnis.ean.verworfen} ungültige EAN nicht übernommen</>}
            </p>
          </Card>

          {warnung && (
            <Card title="Die Felder stehen anders als erwartet">
              <p className="text-fliess">{warnung}</p>
              <p className="mt-3 text-meta text-ink-muted">
                Die Zeilen unten zeigen, woran es liegt. Schick deinem Großhändler die
                Rückmeldung, welche DATANORM-Fassung er liefert.
              </p>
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
              <div className="space-y-3">
                {gruppen.map(([gruppe, anzahl]) => (
                  <div key={gruppe} className="flex flex-wrap items-end gap-3">
                    <div className="min-w-[8rem] grow">
                      <ZahlFeld
                        id={`dn-satz-${gruppe || 'ohne'}`}
                        label={`${gruppe === '' ? 'Ohne Gruppe' : `Gruppe ${gruppe}`} (${anzahl} Artikel)`}
                        placeholder="Rabatt in % — leer = kein Einkaufspreis"
                        value={saetze[gruppe] ?? ''}
                        onChange={(t) => setSaetze({ ...saetze, [gruppe]: t })}
                      />
                    </div>
                  </div>
                ))}
              </div>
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

          {ergebnis.artikel.length > 0 && !warnung && (
            <Card
              title="Vorschau"
              hint="Die ersten fünf Artikel, so wie sie in den Katalog gingen. Stimmen Bezeichnung, Einheit und Preis hier nicht, stimmen sie auch bei den übrigen nicht."
            >
              <ul className="space-y-2 text-fliess">
                {ergebnis.artikel.slice(0, 5).map((a) => (
                  <li key={`${a.zeile}-${a.artikelnummer}`} className="flex flex-wrap gap-x-2">
                    <span className="font-normal">{a.name || '(ohne Bezeichnung)'}</span>
                    <span className="text-ink-muted">
                      Art.-Nr. {a.artikelnummer}
                      {a.einheit && ` · ${a.einheit}`}
                      {a.preis !== undefined &&
                        ` · ${euroPreis(a.preis)} (${a.preisArt === 'liste' ? 'Liste' : a.preisArt === 'netto' ? 'netto' : 'Preisart unbekannt'})`}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            <Button
              onClick={() => void uebernehmen()}
              loading={busy}
              disabled={!!warnung || zahlen.artikel === 0}
              className="w-full sm:w-auto"
            >
              {fortschritt !== null
                ? `Wird ${phase === 'senden' ? 'übertragen' : 'übernommen'} …`
                : laufInArbeit
                  ? 'Weiter übernehmen'
                  : `${zahlen.artikel} Artikel übernehmen`}
            </Button>
            <Button variant="ghost" onClick={() => void verwerfen()} disabled={busy} className="w-full sm:w-auto">
              Verwerfen
            </Button>
          </div>
          {/*
            DER FORTSCHRITT ALS MASSLINIE (Planlinie B2) statt „3 von 10 …“ im
            Knopf: übertragene Artikel gegen alle der Datei. Die Zahl steht
            weiter daran; der Knopf sagt nur noch, was gerade geschieht.
          */}
          {fortschritt !== null && (
            <div className="import-masslinie">
              <Masslinie
                ist={fortschritt}
                soll={zahlen.artikel}
                istText={`${fortschritt} von ${zahlen.artikel} ${phase === 'senden' ? 'übertragen' : 'übernommen'}`}
                sollText={`${zahlen.artikel} Artikel`}
                name={`${fortschritt} von ${zahlen.artikel} Artikeln ${phase === 'senden' ? 'übertragen' : 'übernommen'}`}
              />
            </div>
          )}
        </>
      )}

      <Protokoll laeufe={laeufe} inArbeit={laufInArbeit} onVerwerfen={setVerwerfenFrage} />
      {frage}
    </div>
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
    <Card title="Bisher eingespielt">
      <ul className="space-y-2 text-fliess">
        {laeufe.map((l) => {
          const u = (l.bericht as { uebernahme?: dn.UebernahmeBericht } | null)?.uebernahme;
          return (
            <li key={l.id} className="flex flex-wrap items-center gap-x-2">
              <span className="font-normal">{l.dateiname ?? 'ohne Dateiname'}</span>
              <span className="text-ink-muted">
                {datumAusMs(l.createdAt)}
                {l.status === 'uebernommen' && u
                  ? ` · ${u.angelegt} neu, ${u.geaendert} aktualisiert${u.offenZuzuordnen ? `, ${u.offenZuzuordnen} offen` : ''}`
                  : l.status === 'verworfen'
                    ? ' · verworfen'
                    : ' · nicht abgeschlossen'}
              </span>
              {/* Liegengeblieben (etwa nach einem Neuladen mitten in der Übernahme): hier verwerfen. */}
              {l.status === 'offen' && l.id !== inArbeit && (
                <IconButton label={`Lauf „${l.dateiname ?? 'ohne Dateiname'}“ verwerfen`} tone="danger" className="ml-auto" onClick={() => onVerwerfen(l)}>
                  <Icon name="papierkorb" size={22} />
                </IconButton>
              )}
            </li>
          );
        })}
      </ul>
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
      .catch((e: Error) => {
        if (!weg) setFehler(e.message);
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
      setFehler((e as Error).message);
    } finally {
      setLaedt(false);
    }
  }

  if (fehler) return <ErrorState message={fehler} />;
  if (!stand) return null;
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
            subtitle={<Angaben teile={[<>Nr. <Nummer>{z.lieferantenNr}</Nummer></>, `${z.art === 'einkauf' ? 'Einkauf' : 'Liste'} seit ${datumAT(z.seit)}`]} />}
            wert={
              <span className="tabular-nums">
                {euroPreis(z.alt)} → {euroPreis(z.neu)} ({z.prozent > 0 ? '+' : '−'}{fmtMenge(Math.abs(z.prozent))} %)
              </span>
            }
          />
        ))}
      </List>
      <MehrAnzeigen anzahl={Math.max(0, stand.gesamt - stand.zeilen.length)} laedt={laedt} onClick={() => void mehr()} />
    </Card>
  );
}
