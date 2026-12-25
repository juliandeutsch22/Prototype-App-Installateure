import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '@/app/AuthContext';
import {
  buchungskonten,
  kontoAendern,
  kontoAnlegen,
  kontoLoeschen,
  type Buchungskonto,
} from '@/lib/db/konten';
import { buchhaltungSpeichern } from '@/lib/db/company';
import type { Buchhaltungsart, BuchhaltungsStufe } from '@/types';
import type { WithId } from '@/lib/db/core';
import Card from '@/components/Card';
import Hinweiszeile from '@/components/Hinweiszeile';
import Button from '@/components/Button';
import Speicherleiste from '@/components/Speicherleiste';
import Icon from '@/components/Icon';
import IconButton from '@/components/IconButton';
import { NeuKnopf } from '@/components/Symbolknoepfe';
import PageHeader from '@/components/PageHeader';
import { InputField, SelectField } from '@/components/Field';
import InfoHint from '@/components/InfoHint';
import { useToast } from '@/components/Toast';
import { grundAus } from '@/lib/fehlerGrund';
import { todayStr } from '@/lib/time';
import { zahlOder } from '@/lib/zahl';
import { ErrorState, SkeletonList } from '@/components/States';

/**
 * Welche Konten die Buchhaltung bebucht.
 *
 * WARUM DAS EINE EINSTELLUNG IST UND KEINE EINGEBAUTE ZAHL. In keinem Gesetz
 * steht, dass Erlöse zu 20 % auf 4000 gehören — das steht im Kontenplan der
 * Kanzlei. Der österreichische Einheitskontenrahmen ist ein Vorschlag: der
 * eine Betrieb führt 4000, der nächste 4020, ein dritter trennt nach Sparten.
 * Eine fest eingebaute Zahl wäre eine Buchhaltungsauskunft, die diese
 * Software nicht geben kann, und sie fiele frühestens beim Jahresabschluss
 * auf.
 *
 * GEPFLEGT AUCH VON DER BUCHHALTUNG, nicht nur von der Führung. Sie ist die
 * Rolle, die mit der Kanzlei spricht; sie hier auszusperren hiesse, für jede
 * Kontenänderung die Chefin zu holen.
 */

interface Zeile {
  /** Fehlt, solange die Zeile nur im Formular steht. */
  id?: string;
  konto: string;
  steuercode: string;
}

interface Satzzeile extends Zeile {
  /** Der Steuersatz in Prozent, wie er im Feld steht: „20". */
  satz: string;
}

const LEER: Zeile = { konto: '', steuercode: '' };

/**
 * Der Vorschlag nach dem österreichischen Einheitskontenrahmen.
 *
 * AUSDRÜCKLICH EIN VORSCHLAG UND KEINE VORBELEGUNG: er wird nur eingesetzt,
 * wenn jemand ihn anfordert. Eine Vorbelegung sähe aus wie eine Auskunft, und
 * wer sie stehen lässt, bucht ein Jahr lang auf Konten, die er nie geprüft
 * hat.
 */
const VORSCHLAG = {
  debitoren: { konto: '2000', steuercode: '' },
  reverse: { konto: '4005', steuercode: 'M00' },
  anzahlungRc: { konto: '3505', steuercode: 'M00' },
  bank: { konto: '2800', steuercode: '' },
  /*
    KASSA 2700 (EKR 270) UND KARTE 2790 — aus der Kanzleirecherche K-1: für
    Kartenumsätze führt die Praxis ein Verrechnungskonto auf Basis 2790. Für
    „Sonstiges“ (Scheck, Gegenverrechnung) gibt es bewusst keinen Vorschlag:
    kein Konto des Einheitskontenrahmens passt für beides zugleich.
  */
  kassa: { konto: '2700', steuercode: '' },
  karte: { konto: '2790', steuercode: '' },
  skonto: { konto: '4420', steuercode: '' },
  mahnkosten: { konto: '4880', steuercode: '' },
  saetze: [
    { satz: '20', konto: '4000', steuercode: 'M20' },
    { satz: '0', konto: '4009', steuercode: 'M00' },
  ],
  anzahlungen: [
    { satz: '20', konto: '3500', steuercode: 'M20' },
    { satz: '0', konto: '3509', steuercode: 'M00' },
  ],
};

/** „20" → 0.2 — und `null`, wenn dort kein Satz steht. */
function alsAnteil(satz: string): number | null {
  const n = zahlOder(satz, NaN);
  if (!Number.isFinite(n) || n < 0 || n >= 100) return null;
  return Math.round(n * 100) / 10000;
}

const alsProzent = (anteil: number | null | undefined) =>
  anteil == null ? '' : String(Math.round((anteil ?? 0) * 10000) / 100);

/** Was an einer Liste je Steuersatz nicht stimmt — `null`, wenn alles passt. */
function satzEinwand(zeilen: Satzzeile[], wofuer: string): string | null {
  for (const s of zeilen) {
    if (s.konto.trim() === '') continue;
    if (alsAnteil(s.satz) === null) return `„${s.satz}“ ist kein Steuersatz zwischen 0 und 100.`;
  }
  const doppelt = zeilen
    .filter((s) => s.konto.trim() !== '')
    .map((s) => alsAnteil(s.satz))
    .filter((a): a is number => a !== null);
  if (new Set(doppelt).size !== doppelt.length) {
    return `Zwei ${wofuer} für denselben Steuersatz — das ist keine Auswahl, sondern eine offene Frage beim nächsten Export.`;
  }
  return null;
}

/** Die Zeilen eines Zwecks je Steuersatz, höchster Satz zuerst. */
function nachSatz(rows: WithId<Buchungskonto>[], zweck: Buchungskonto['zweck']): Satzzeile[] {
  return rows
    .filter((r) => r.zweck === zweck)
    /*
      EIN ANZAHLUNGSKONTO OHNE SATZ stammt aus der Zeit, als es nur eines gab
      (bis 09.11.2026). Der Buchungsstapel nimmt es für 20 % — so steht es
      auch hier, und mit dem nächsten Speichern trägt es den Satz.
    */
    .map((r) => ({ r, satz: r.ustSatz ?? (zweck === 'anzahlung' ? 0.2 : 0) }))
    .sort((a, b) => b.satz - a.satz)
    .map(({ r, satz }) => ({ id: r.id, satz: alsProzent(satz), konto: r.konto, steuercode: r.steuercode ?? '' }));
}

const BUCHHALTUNG: Record<Buchhaltungsart, { name: string; heisst: string }> = {
  soll: {
    // Kurz, weil die geschlossene Auswahl am Handy sonst genau das unterscheidende Wort abschneidet.
    name: 'Doppelte Buchhaltung (Soll)',
    heisst: 'Umsatzsteuer nach vereinbarten Entgelten: Erlös und Steuer entstehen mit der Rechnung. So arbeitet Senklot ohne Angabe.',
  },
  ist: {
    name: 'Doppelte Buchhaltung (Ist)',
    heisst: 'Umsatzsteuer nach vereinnahmten Entgelten. Die Dateien sind dieselben; die Steuer zieht BMD mit der Zahlung, sobald die Kanzlei den Betrieb als Istversteuerer führt.',
  },
  einnahmen: {
    name: 'Einnahmen-Ausgaben-Rechnung',
    heisst: 'Erlös und Umsatzsteuer entstehen mit der Zahlung. Statt des Buchungsstapels gibt es die Einnahmen nach Zahlungstag, als Liste und als Stapel. Gebraucht werden dafür nur Geldkonten, Erlöskonten und das Konto für Mahnspesen.',
  },
};

/** Was zuletzt eingestellt wurde — auch, wenn es erst ab einem späteren Jahr gilt. */
const letzteStufe = (stufen: readonly BuchhaltungsStufe[] | undefined) => [...(stufen ?? [])].sort((a, b) => b.ab - a.ab)[0];

/**
 * WIE DER BETRIEB SEINE BÜCHER FÜHRT (Durchsicht 23.11.2026, G-13).
 *
 * Mit Jahr, weil ein Wechsel mit dem 1. Jänner gilt und die Zeiträume davor
 * ihre Dateien behalten. Eine eigene Karte mit eigenem Speichern: sie hängt an
 * keinem Konto, und die Konten bleiben, wie sie sind.
 */
function BuchhaltungKarte({ stufen }: { stufen?: BuchhaltungsStufe[] }) {
  const { reloadCompany } = useAuth();
  const toast = useToast();
  const heuer = todayStr().slice(0, 4);
  const letzte = letzteStufe(stufen);
  const gespeichert = { art: letzte?.art ?? 'soll', ab: letzte ? String(letzte.ab) : heuer };
  const [art, setArt] = useState<Buchhaltungsart>(gespeichert.art);
  const [ab, setAb] = useState(gespeichert.ab);
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  /*
    Was davor galt, bleibt stehen; was ab diesem Jahr eingetragen war, ersetzt
    der neue Eintrag. Bleibt die Art und ändert sich nur das Jahr, war es
    falsch angegeben: dann rückt der letzte Eintrag, statt doppelt dazustehen.
  */
  const frueher = (stufen ?? [])
    .filter((s) => s.ab < Number(ab) && !(art === letzte?.art && s.ab === letzte.ab))
    .sort((a, b) => a.ab - b.ab);
  const davor: Buchhaltungsart = frueher[frueher.length - 1]?.art ?? 'soll';

  async function speichern() {
    if (!/^20\d\d$/.test(ab)) {
      setFehler('Das Jahr hat vier Stellen, etwa 2027.');
      return;
    }
    setFehler(null);
    setSpeichert(true);
    try {
      await buchhaltungSpeichern(davor === art ? frueher : [...frueher, { ab: Number(ab), art }]);
      await reloadCompany();
      toast.success('Art der Buchhaltung gespeichert');
    } catch (e) {
      setFehler(grundAus(e, 'Die Art der Buchhaltung konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <Card
      title="Buchhaltung und Umsatzsteuer"
      hint={
        <>
          Danach richtet sich, welche Dateien der Buchhaltungs-Export baut. Was für den Betrieb gilt, sagt die
          Kanzlei: Wer nicht buchführungspflichtig ist, führt meist eine Einnahmen-Ausgaben-Rechnung und
          versteuert, was eingegangen ist. Ein Wechsel gilt mit dem 1. Jänner; Zeiträume davor bleiben, wie sie
          waren. Rechnungen aus der Zeit davor, die erst danach bezahlt werden, nennt der Export — wie sie im
          Übergang zu buchen sind, entscheidet die Kanzlei.
        </>
      }
    >
      <div className="formular flex flex-col gap-4">
        <SelectField id="buchhaltung-art" label="Art der Buchhaltung" value={art} onChange={(e) => {
          const neu = e.target.value as Buchhaltungsart;
          setArt(neu);
          // Eine andere Art ist meist ein Wechsel von heuer, keine Berichtigung des alten Eintrags.
          setAb(neu === gespeichert.art ? gespeichert.ab : heuer);
        }}>
          {(Object.keys(BUCHHALTUNG) as Buchhaltungsart[]).map((a) => <option key={a} value={a}>{BUCHHALTUNG[a].name}</option>)}
        </SelectField>
        {(letzte || art !== 'soll') && (
          <InputField id="buchhaltung-ab" tastatur="ganz" label="Gilt ab 1. Jänner" value={ab} onChange={(e) => setAb(e.target.value.trim())} />
        )}
        <p className="text-meta text-ink-muted">
          {BUCHHALTUNG[art].heisst}
          {frueher.length > 0 && davor !== art && ` Davor: ${BUCHHALTUNG[davor].name}.`}
        </p>
        {fehler && <ErrorState message={fehler} />}
        <Speicherleiste
          geaendert={art !== gespeichert.art || (!!letzte && ab !== gespeichert.ab)}
          speichert={speichert}
          onVerwerfen={() => { setFehler(null); setArt(gespeichert.art); setAb(gespeichert.ab); }}
          onSpeichern={() => void speichern()}
          speichernText="Buchhaltung speichern"
        />
      </div>
    </Card>
  );
}

export default function KontenrahmenView() {
  const { user, company } = useAuth();
  const toast = useToast();
  const betrieb = user?.companyId ?? '';

  const [geladen, setGeladen] = useState<WithId<Buchungskonto>[] | null>(null);
  /** Ob gerade der Vorschlag eingesetzt wurde — dann steht der Hinweis auf die Kanzlei da (M26). */
  const [vorschlagDrin, setVorschlagDrin] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  /**
   * Je Zweck und Satz die Kennung des neuen Kontos, bis gespeichert ist. Kam
   * nur die Antwort nicht an, stand das Konto schon, und jeder weitere Versuch
   * scheiterte daran, dass es je Zweck nur eines gibt (24.12.2026).
   */
  const kennungen = useRef(new Map<string, string>());

  const [debitoren, setDebitoren] = useState<Zeile>(LEER);
  const [reverse, setReverse] = useState<Zeile>(LEER);
  /*
    ERHALTENE ANZAHLUNGEN JE STEUERBEHANDLUNG (Durchsicht 09.11.2026): eines
    für Bauleistungen mit Übergang der Steuerschuld, sonst je Steuersatz —
    gewählt wie das Erlöskonto. Bis dahin gab es eines für alle, und eine
    Anzahlung ohne Steuer bekam dessen M20.
  */
  const [anzahlungRc, setAnzahlungRc] = useState<Zeile>(LEER);
  const [anzahlungen, setAnzahlungen] = useState<Satzzeile[]>([]);
  /** Für den Zahlungsstapel (Testbericht 30.09.2026, H7 vorgebaut). */
  const [bank, setBank] = useState<Zeile>(LEER);
  /*
    DIE GELDKONTEN DER ÜBRIGEN ZAHLUNGSARTEN (Durchsicht G-4): Bargeld liegt
    in der Kassa, eine Kartenzahlung ist bis zur Auszahlung eine Forderung
    gegen den Anbieter, Scheck und Gegenverrechnung sind auch kein Bankgeld.
  */
  const [kassa, setKassa] = useState<Zeile>(LEER);
  const [karte, setKarte] = useState<Zeile>(LEER);
  const [sonstige, setSonstige] = useState<Zeile>(LEER);
  const [skonto, setSkonto] = useState<Zeile>(LEER);
  /** Bezahlte Mahnspesen und Verzugszinsen — ein Ertrag, keine Zahlung auf die Rechnung (09.11.2026). */
  const [mahnkosten, setMahnkosten] = useState<Zeile>(LEER);
  const [saetze, setSaetze] = useState<Satzzeile[]>([]);
  /** Die gerade angelegte Zeile — ihr Feld bekommt den Cursor: der Kreis steht oben im Kopf, die Zeile unten. */
  const [neu, setNeu] = useState<string | null>(null);

  /** Die Felder aus den gespeicherten Konten — beim Laden, nach dem Speichern und für „Verwerfen“ (U1). */
  const ausKonten = (rows: WithId<Buchungskonto>[]) => {
    const eines = (z: Buchungskonto['zweck']) => {
      const r = rows.find((x) => x.zweck === z);
      return r ? { id: r.id, konto: r.konto, steuercode: r.steuercode ?? '' } : LEER;
    };
    return {
      debitoren: eines('debitoren'), reverse: eines('reverse_charge'), anzahlungRc: eines('anzahlung_rc'),
      anzahlungen: nachSatz(rows, 'anzahlung'), bank: eines('bank'), kassa: eines('kassa'), karte: eines('karte'),
      sonstige: eines('zahlung_sonstige'), skonto: eines('skonto'),
      mahnkosten: eines('mahnkosten'), saetze: nachSatz(rows, 'erloes'),
    };
  };
  const uebernehmen = (rows: WithId<Buchungskonto>[]) => {
    const f = ausKonten(rows);
    setDebitoren(f.debitoren);
    setReverse(f.reverse);
    setAnzahlungRc(f.anzahlungRc);
    setAnzahlungen(f.anzahlungen);
    setBank(f.bank);
    setKassa(f.kassa);
    setKarte(f.karte);
    setSonstige(f.sonstige);
    setSkonto(f.skonto);
    setMahnkosten(f.mahnkosten);
    setSaetze(f.saetze);
  };

  useEffect(() => {
    if (!betrieb) return;
    buchungskonten(betrieb)
      .then((rows) => {
        setGeladen(rows);
        uebernehmen(rows);
      })
      .catch((e) => setFehler(grundAus(e, 'Die Konten konnten nicht geladen werden.')));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `uebernehmen` setzt nur Zustand
  }, [betrieb]);

  /** Was beim Speichern abgewiesen würde — lieber vorher sagen. */
  const einwand = useMemo(
    () => satzEinwand(saetze, 'Erlöskonten') ?? satzEinwand(anzahlungen, 'Anzahlungskonten'),
    [saetze, anzahlungen],
  );

  async function speichern(e: FormEvent) {
    e.preventDefault();
    if (einwand || !geladen) return;
    setSpeichert(true);
    setFehler(null);
    try {
      /*
        GEWOLLT IST, WAS EIN KONTO TRÄGT. Eine Zeile ohne Kontonummer ist
        keine Angabe, sondern eine geleerte — und eine geleerte Zeile wird
        gelöscht, nicht als leeres Konto gespeichert. Sonst stünde im
        Kontenrahmen ein Zweck mit leerem Konto, und der Export meldete ihn
        als vorhanden.
      */
      const gewollt: Array<{ id?: string; daten: Omit<Buchungskonto, 'companyId'> }> = [];
      const nimm = (z: Zeile, zweck: Buchungskonto['zweck']) => {
        if (z.konto.trim() === '') return;
        gewollt.push({
          id: z.id,
          daten: { zweck, ustSatz: null, konto: z.konto.trim(), steuercode: z.steuercode.trim() || null },
        });
      };
      nimm(debitoren, 'debitoren');
      nimm(reverse, 'reverse_charge');
      nimm(anzahlungRc, 'anzahlung_rc');
      nimm(bank, 'bank');
      nimm(kassa, 'kassa');
      nimm(karte, 'karte');
      nimm(sonstige, 'zahlung_sonstige');
      nimm(skonto, 'skonto');
      nimm(mahnkosten, 'mahnkosten');
      const jeSatz = (zeilen: Satzzeile[], zweck: Buchungskonto['zweck']) => {
        for (const s of zeilen) {
          if (s.konto.trim() === '') continue;
          gewollt.push({
            id: s.id,
            daten: {
              zweck,
              ustSatz: alsAnteil(s.satz),
              konto: s.konto.trim(),
              steuercode: s.steuercode.trim() || null,
            },
          });
        }
      };
      jeSatz(saetze, 'erloes');
      jeSatz(anzahlungen, 'anzahlung');

      const behalten = new Set(gewollt.map((g) => g.id).filter(Boolean));
      for (const alt of geladen) {
        if (!behalten.has(alt.id)) await kontoLoeschen(alt.id);
      }
      for (const g of gewollt) {
        if (g.id) await kontoAendern(g.id, g.daten);
        else {
          const fuer = `${g.daten.zweck}|${g.daten.ustSatz ?? ''}`;
          const kennung = kennungen.current.get(fuer) ?? crypto.randomUUID();
          kennungen.current.set(fuer, kennung);
          await kontoAnlegen(betrieb, g.daten, undefined, kennung);
        }
      }

      const neu = await buchungskonten(betrieb);
      setGeladen(neu);
      // Neu angelegte Konten tragen jetzt ihre Kennung — ein zweites Speichern legt sie nicht noch einmal an.
      uebernehmen(neu);
      kennungen.current.clear();
      setVorschlagDrin(false);
      toast.success('Kontenrahmen gespeichert');
    } catch (err) {
      setFehler(grundAus(err, 'Der Kontenrahmen konnte nicht ganz gespeichert werden.', {
        doppelt: 'Für einen dieser Zwecke ist inzwischen schon ein Konto hinterlegt. Bitte die Seite neu laden und prüfen.',
      }));
    } finally {
      setSpeichert(false);
    }
  }

  function vorschlagEinsetzen() {
    setVorschlagDrin(true);
    setDebitoren((z) => ({ ...z, ...VORSCHLAG.debitoren }));
    setReverse((z) => ({ ...z, ...VORSCHLAG.reverse }));
    setAnzahlungRc((z) => ({ ...z, ...VORSCHLAG.anzahlungRc }));
    setBank((z) => ({ ...z, ...VORSCHLAG.bank }));
    setKassa((z) => ({ ...z, ...VORSCHLAG.kassa }));
    setKarte((z) => ({ ...z, ...VORSCHLAG.karte }));
    setSkonto((z) => ({ ...z, ...VORSCHLAG.skonto }));
    setMahnkosten((z) => ({ ...z, ...VORSCHLAG.mahnkosten }));
    const mitIds = (vorschlag: Omit<Satzzeile, 'id'>[]) => (alt: Satzzeile[]) =>
      vorschlag.map((v) => ({ ...v, id: alt.find((a) => a.satz === v.satz)?.id }));
    setSaetze(mitIds(VORSCHLAG.saetze));
    setAnzahlungen(mitIds(VORSCHLAG.anzahlungen));
  }

  if (geladen === null) {
    return (
      <div className="space-y-6">
        <PageHeader ort="Einstellungen" title="Kontenrahmen" subtitle="Welche Konten die Buchhaltung bebucht" />
        {fehler ? <ErrorState message={fehler} /> : <SkeletonList rows={4} />}
      </div>
    );
  }

  const konten = (
    <form className="space-y-6" onSubmit={(e) => void speichern(e)}>

      <Card
        title="Grundkonten"
        hint={
          <>
            Diese Konten braucht der <strong>Buchungsstapel für BMD</strong>, den die
            Rechnungsansicht ausgibt. Sie stehen hier und nicht im Programm, weil sie aus dem
            Kontenplan deiner Kanzlei kommen — der österreichische Einheitskontenrahmen ist ein
            Vorschlag, kein Zwang. <strong>Fehlt ein Konto, entsteht keine Datei</strong>, sondern
            eine Liste dessen, was fehlt: ein Stapel mit Lücken importiert sich fehlerfrei und
            bucht einen zu niedrigen Umsatz.
          </>
        }
        action={
          <Button type="button" variant="ghost" onClick={vorschlagEinsetzen}>
            Vorschlag einsetzen
          </Button>
        }
      >
        <div className="formular space-y-4">
          {/*
            EIN VORSCHLAG IST KEINE FREIGABE (Testbericht 30.09.2026, M26). Die
            Konten kommen aus dem Kontenplan der Kanzlei; eingesetzt und
            gespeichert wurde der Vorschlag bisher ohne jeden Hinweis darauf.
          */}
          {vorschlagDrin && (
            <Hinweiszeile stufe="warn" einzelheiten={<p>
              Die Nummern stammen aus dem österreichischen Einheitskontenrahmen; ob sie zum Kontenplan
              deiner Kanzlei passen, weiß nur sie. Vor dem ersten Buchungsstapel bitte abgleichen.
            </p>}>
              <p><b>Vorschlag – mit der Kanzlei abstimmen.</b></p>
            </Hinweiszeile>
          )}
          <div className="flex flex-wrap items-end gap-x-2">
            <div className="min-w-[10rem] grow">
              <InputField
                id="k-debitoren"
                label="Forderungen (Debitorensammelkonto)"
                placeholder="z. B. 2000"
                value={debitoren.konto}
                onChange={(e) => setDebitoren({ ...debitoren, konto: e.target.value })}
              />
            </div>
            <InfoHint about="das Debitorensammelkonto">
              Jede Rechnung wird im <strong>Soll</strong> auf dieses eine Konto gebucht. Eigene
              Kontonummern je Kunde führt Senklot nicht — die offene-Posten-Verwaltung bleibt
              damit bei der Kanzlei. Für einen Betrieb dieser Größe ist das der übliche Weg;
              wenn deine Kanzlei je Kunde ein Konto will, sag es uns.
            </InfoHint>
          </div>

          <div className="flex flex-wrap items-end gap-x-2 gap-y-3">
            <div className="min-w-[10rem] grow">
              <InputField
                id="k-rc"
                label="Bauleistung mit Übergang der Steuerschuld"
                placeholder="z. B. 4005"
                value={reverse.konto}
                onChange={(e) => setReverse({ ...reverse, konto: e.target.value })}
              />
            </div>
            <div className="w-32">
              <InputField
                id="k-rc-code"
                label="Steuercode"
                placeholder="z. B. M00"
                value={reverse.steuercode}
                onChange={(e) => setReverse({ ...reverse, steuercode: e.target.value })}
              />
            </div>
            <InfoHint about="der Übergang der Steuerschuld">
              § 19 Abs 1a UStG ist <strong>nicht</strong> dasselbe wie 0 % Umsatzsteuer. Beides
              ergibt 0,00 €, aber beim Übergang der Steuerschuld schuldet der Empfänger die
              Steuer, und in der Umsatzsteuervoranmeldung stehen die beiden getrennt. Deshalb ein
              eigenes Konto.
            </InfoHint>
          </div>
        </div>
      </Card>

      <Card
        title="Erhaltene Anzahlungen je Steuerbehandlung"
        hint={
          <>
            Was der Kunde vorab zahlt, ist eine <strong>Verbindlichkeit</strong> und kein Erlös,
            solange die Leistung aussteht. Die Umsatzsteuer schuldet der Betrieb trotzdem schon —
            darum trägt das Konto einen Steuercode, und zwar den der Steuerbehandlung der
            Anzahlung: <strong>je Steuersatz ein Konto, dazu eines für Bauleistungen mit Übergang
            der Steuerschuld</strong>, gewählt wie das Erlöskonto. Mit der Schlussrechnung wird
            der Betrag von genau diesem Konto in den Erlös umgebucht. Ein früher hinterlegtes
            Anzahlungskonto ohne Satz gilt für 20 % und steht deshalb unter 20 %.
          </>
        }
        action={<NeuKnopf label="Anzahlungskonto hinzufügen" onClick={() => { setNeu(`anzahlung-${anzahlungen.length}`); setAnzahlungen([...anzahlungen, { satz: '', konto: '', steuercode: '' }]); }} />}
      >
        <div className="formular space-y-4">
          <div className="flex flex-wrap items-end gap-x-2 gap-y-3">
            <div className="min-w-[10rem] grow">
              <InputField
                id="k-anzahlung-rc"
                label="Anzahlungen auf Bauleistungen mit Übergang der Steuerschuld"
                placeholder="z. B. 3505"
                value={anzahlungRc.konto}
                onChange={(e) => setAnzahlungRc({ ...anzahlungRc, konto: e.target.value })}
              />
            </div>
            <div className="w-32">
              <InputField
                id="k-anzahlung-rc-code"
                label="Steuercode"
                placeholder="z. B. M00"
                value={anzahlungRc.steuercode}
                onChange={(e) => setAnzahlungRc({ ...anzahlungRc, steuercode: e.target.value })}
              />
            </div>
          </div>
          {anzahlungen.map((s, n) => (
            <div key={s.id ?? `neu-${n}`} className="flex flex-wrap items-end gap-2">
              <div className="w-24">
                <InputField
                  id={`k-anz-satz-${n}`}
                  label="Steuersatz"
                  einheit="%"
                  autoFocus={!s.id && neu === `anzahlung-${n}`}
                  inputMode="decimal"
                  value={s.satz}
                  onChange={(e) =>
                    setAnzahlungen(anzahlungen.map((x, i) => (i === n ? { ...x, satz: e.target.value } : x)))
                  }
                />
              </div>
              <div className="min-w-[8rem] grow">
                <InputField
                  id={`k-anz-konto-${n}`}
                  label="Anzahlungskonto"
                  placeholder="z. B. 3500"
                  value={s.konto}
                  onChange={(e) =>
                    setAnzahlungen(anzahlungen.map((x, i) => (i === n ? { ...x, konto: e.target.value } : x)))
                  }
                />
              </div>
              <div className="w-32">
                <InputField
                  id={`k-anz-code-${n}`}
                  label="Steuercode"
                  placeholder="z. B. M20"
                  value={s.steuercode}
                  onChange={(e) =>
                    setAnzahlungen(
                      anzahlungen.map((x, i) => (i === n ? { ...x, steuercode: e.target.value } : x)),
                    )
                  }
                />
              </div>
              <IconButton
                label={`Anzahlungskonto für ${s.satz || '?'} % entfernen`}
                tone="danger"
                onClick={() => setAnzahlungen(anzahlungen.filter((_, i) => i !== n))}
              >
                <Icon name="papierkorb" size={22} />
              </IconButton>
            </div>
          ))}
        </div>
      </Card>

      <Card
        title="Zahlungen (eigener Stapel)"
        hint={
          <>
            Nur für den <strong>Zahlungsstapel</strong>: Zahlungseingänge, Rückzahlungen und
            Skonto. Viele Kanzleien buchen die Bank selbst aus dem Kontoauszug — dann bleibt er
            weg, sonst stünde jede Zahlung doppelt in den Büchern.
          </>
        }
      >
        <div className="formular space-y-4">
          <div className="flex flex-wrap items-end gap-x-2">
            <div className="min-w-[10rem] grow">
              <InputField
                id="k-bank"
                label="Bankkonto"
                placeholder="z. B. 2800"
                value={bank.konto}
                onChange={(e) => setBank({ ...bank, konto: e.target.value })}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-x-2">
            <div className="min-w-[10rem] grow">
              <InputField
                id="k-kassa"
                label="Kassa (Barzahlungen)"
                placeholder="z. B. 2700"
                value={kassa.konto}
                onChange={(e) => setKassa({ ...kassa, konto: e.target.value })}
              />
            </div>
            <InfoHint about="das Geldkonto je Zahlungsart">
              Jede Zahlung geht auf das Konto ihrer Art: Überweisung auf die Bank, Bar auf die
              Kassa, Karte und „Sonstiges“ auf ihr Verrechnungskonto. <strong>Kommt eine Art im
              Zeitraum vor, deren Konto hier fehlt, entsteht kein Zahlungsstapel</strong> — bis das
              Kassakonto eingetragen ist, also keiner für einen Zeitraum mit Barzahlungen. Die
              Bank springt nicht ein: dort stünde eine Bewegung, die es nie gab.
            </InfoHint>
          </div>
          <div className="flex flex-wrap items-end gap-x-2">
            <div className="min-w-[10rem] grow">
              <InputField
                id="k-karte"
                label="Verrechnungskonto Kartenzahlungen"
                placeholder="z. B. 2790"
                value={karte.konto}
                onChange={(e) => setKarte({ ...karte, konto: e.target.value })}
              />
            </div>
            <InfoHint about="das Verrechnungskonto für Kartenzahlungen">
              Eine Bankomat- oder Kreditkartenzahlung ist bis zur Auszahlung des Anbieters eine
              Forderung gegen ihn, kein Geld auf der Bank. Die Auszahlung und die Spesen des
              Anbieters bucht deine Kanzlei aus seiner Abrechnung — die kennt Senklot nicht.
            </InfoHint>
          </div>
          <div className="flex flex-wrap items-end gap-x-2">
            <div className="min-w-[10rem] grow">
              <InputField
                id="k-sonstige"
                label="Verrechnungskonto sonstige Zahlungseingänge (Scheck, Gegenverrechnung)"
                value={sonstige.konto}
                onChange={(e) => setSonstige({ ...sonstige, konto: e.target.value })}
              />
            </div>
            <InfoHint about="das Konto für sonstige Zahlungseingänge">
              Für die Zahlungsart „Sonstiges“. Der Vorschlag lässt dieses Feld leer: kein Konto
              des Einheitskontenrahmens passt für Scheck und Gegenverrechnung zugleich. Welches
              Konto es sein soll, sagt deine Kanzlei.
            </InfoHint>
          </div>
          <div className="flex flex-wrap items-end gap-x-2">
            <div className="min-w-[10rem] grow">
              <InputField
                id="k-skonto"
                label="Gewährte Skonti (Erlösschmälerung)"
                placeholder="z. B. 4420"
                value={skonto.konto}
                onChange={(e) => setSkonto({ ...skonto, konto: e.target.value })}
              />
            </div>
            <InfoHint about="das Skontokonto">
              Der Steuercode kommt aus dem Erlöskonto der jeweiligen Rechnung — so berichtigt die
              Buchhaltung die Umsatzsteuer im Satz, mit dem die Rechnung gestellt wurde.
            </InfoHint>
          </div>
          <div className="flex flex-wrap items-end gap-x-2">
            <div className="min-w-[10rem] grow">
              <InputField
                id="k-mahnkosten"
                label="Mahnspesen und Verzugszinsen (Ertrag)"
                placeholder="z. B. 4880"
                value={mahnkosten.konto}
                onChange={(e) => setMahnkosten({ ...mahnkosten, konto: e.target.value })}
              />
            </div>
            <InfoHint about="das Konto für Mahnspesen und Verzugszinsen">
              Zahlt der Kunde mit dem Rest auch die Mahnspesen und Verzugszinsen der letzten Mahnung,
              ist das kein Geld auf die Rechnung, sondern ein eigener Ertrag. Er trägt keine
              Umsatzsteuer: Mahnspesen und Zinsen sind Schadenersatz, kein Entgelt für eine
              Leistung. Ob deine Kanzlei dafür ein anderes Konto führt, weiß nur sie.
            </InfoHint>
          </div>
        </div>
      </Card>

      <Card
        title="Erlöskonten je Steuersatz" anzahl={saetze.length}
        hint="Je Steuersatz, den du tatsächlich verrechnest, ein Konto. Was hier fehlt, verhindert den Buchungsstapel für jeden Zeitraum, in dem eine Rechnung mit diesem Satz liegt — gemeldet wird es mit Satz und Klartext."
        action={<NeuKnopf label="Steuersatz hinzufügen" onClick={() => { setNeu(`satz-${saetze.length}`); setSaetze([...saetze, { satz: '', konto: '', steuercode: '' }]); }} />}
      >
        {saetze.length === 0 ? (
          <p className="text-fliess text-ink-muted">
            Noch kein Erlöskonto hinterlegt. Ohne mindestens eines gibt es keinen
            Buchungsstapel.
          </p>
        ) : (
          <div className="formular space-y-4">
            {saetze.map((s, n) => (
              <div key={s.id ?? `neu-${n}`} className="flex flex-wrap items-end gap-2">
                <div className="w-24">
                  <InputField
                    id={`k-satz-${n}`}
                    label="Satz"
                    einheit="%"
                    autoFocus={!s.id && neu === `satz-${n}`}
                    inputMode="decimal"
                    value={s.satz}
                    onChange={(e) =>
                      setSaetze(saetze.map((x, i) => (i === n ? { ...x, satz: e.target.value } : x)))
                    }
                  />
                </div>
                <div className="min-w-[8rem] grow">
                  <InputField
                    id={`k-konto-${n}`}
                    label="Erlöskonto"
                    placeholder="z. B. 4000"
                    value={s.konto}
                    onChange={(e) =>
                      setSaetze(saetze.map((x, i) => (i === n ? { ...x, konto: e.target.value } : x)))
                    }
                  />
                </div>
                <div className="w-32">
                  <InputField
                    id={`k-code-${n}`}
                    label="Steuercode"
                    placeholder="z. B. M20"
                    value={s.steuercode}
                    onChange={(e) =>
                      setSaetze(
                        saetze.map((x, i) => (i === n ? { ...x, steuercode: e.target.value } : x)),
                      )
                    }
                  />
                </div>
                <IconButton
                  label={`Erlöskonto für ${s.satz || '?'} % entfernen`}
                  tone="danger"
                  onClick={() => setSaetze(saetze.filter((_, i) => i !== n))}
                >
                  <Icon name="papierkorb" size={22} />
                </IconButton>
              </div>
            ))}
          </div>
        )}
      </Card>

      {einwand && <ErrorState message={einwand} />}
      {fehler && <ErrorState message={fehler} />}

      {/* Die Speicherleiste erscheint erst bei einer Änderung (U1). */}
      <Speicherleiste
        geaendert={JSON.stringify({ debitoren, reverse, anzahlungRc, anzahlungen, bank, kassa, karte, sonstige, skonto, mahnkosten, saetze }) !== JSON.stringify(ausKonten(geladen))}
        speichert={speichert}
        gesperrt={!!einwand}
        onVerwerfen={() => { setFehler(null); setVorschlagDrin(false); uebernehmen(geladen); }}
        speichernText="Kontenrahmen speichern"
      />
    </form>
  );

  return (
    <div className="space-y-6">
      <PageHeader ort="Einstellungen" title="Kontenrahmen" subtitle="Welche Konten die Buchhaltung bebucht" />
      {/* Neu aufgebaut, sobald ein anderer Stand gespeichert ist — auch von jemand anderem. */}
      <BuchhaltungKarte key={JSON.stringify(company?.rates?.buchhaltung ?? null)} stufen={company?.rates?.buchhaltung} />
      {konten}
    </div>
  );
}
