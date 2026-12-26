import { Fragment, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { useAuth } from '@/app/AuthContext';
import Angaben, { Nummer } from '@/components/Angaben';
import PageHeader from '@/components/PageHeader';
import Card from '@/components/Card';
import Button from '@/components/Button';
import BottomSheet from '@/components/BottomSheet';
import ConfirmDialog from '@/components/ConfirmDialog';
import Fensteraktionen from '@/components/Fensteraktionen';
import Hinweiszeile from '@/components/Hinweiszeile';
import ZahlFeld from '@/components/ZahlFeld';
import Schalter from '@/components/Schalter';
import Metric, { MetricRow } from '@/components/Metric';
import { SelectField } from '@/components/Field';
import { List, ListRow } from '@/components/ListRow';
import { Zustand, type Stand } from '@/components/Badge';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { useToast } from '@/components/Toast';
import { cent, euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import { prozent } from '@/lib/menge';
import { leseZahl, zahlAlsText } from '@/lib/zahl';
import { grundAus } from '@/lib/fehlerGrund';
import { praefixeVon } from '@/lib/praefixe';
import { listMahnungenZuRechnungen, listUnpaidInvoiceKoepfe } from '@/lib/db/invoices';
import { listZahlungenImZeitraum } from '@/lib/db/zahlungen';
import {
  kontoauszugFruehere, kontoauszugSchonVerbucht, kontoauszugVerbuchen, rechnungsKoepfeMitGuthaben, rechnungsKoepfeNachNummer,
  type VerbuchtErgebnis,
} from '@/lib/db/kontoauszug';
import { dekodiere } from '@/features/materials/datanorm';
import { AuszugUnlesbar, kontoauszugKennungen, kontoauszugLesen, type Kontoauszug } from './kontoauszugLesen';
import {
  abgleichen, geldAuf, nichtZugeordnet, nummernImText, zuordnungFehler,
  type AbgleichRechnung, type Stufe, type Teil, type Vorschlag,
} from './kontoauszugAbgleich';
import { letzteMahnforderung } from './mahnung';
import { zahlstand } from './zahlstand';

/**
 * KONTOAUSZUG ABGLEICHEN (Durchsicht 15.11.2026, F13).
 *
 * Datei der Bank wählen, ansehen, was Senklot zuordnet, korrigieren,
 * bestätigen — und in einem Zug verbuchen. Bis zum Bestätigen ist nichts
 * geschrieben, und die Datei verlässt das Gerät nie (`kontoauszugLesen.ts`).
 *
 * VORGEWÄHLT IST NUR, WAS ÜBER DIE RECHNUNGSNUMMER EINDEUTIG IST. Ein
 * Vorschlag nach Betrag oder Name steht unter „Bitte prüfen“ und wird erst
 * mit einem Häkchen verbucht. Nicht Zuordenbares bleibt sichtbar — von Hand
 * zuordnen oder liegen lassen; es wird nichts geraten.
 *
 * Nach dem Verbuchen wird neu abgeglichen: Verbuchtes steht dann unter
 * „Schon erfasst“, Abgewiesenes behält seinen Grund aus der Datenbank.
 */

type Geladen = {
  auszug: Kontoauszug;
  datei: string;
  rechnungen: AbgleichRechnung[];
  vorschlaege: Vorschlag[];
};

/* Was eine Entscheidung braucht, zuerst (V11): das Zugeordnete ist schon vorgewählt und braucht nur den Knopf oben. */
const GRUPPEN: { stufe: Stufe; titel: string; hint: string }[] = [
  { stufe: 'pruefen', titel: 'Bitte prüfen', hint: 'Ein Vorschlag ohne Rechnungsnummer (nach Betrag und Name), eine Sammelüberweisung, deren Summe nicht passt, ein Eingang, der Guthaben würde, oder eine Rücklastschrift: die Bank hat eine erfasste Zahlung zurückgeholt, und die Rechnung ist danach wieder offen. Verbucht wird erst mit Häkchen.' },
  { stufe: 'passt', titel: 'Zugeordnet', hint: 'Über die Rechnungsnummer im Verwendungszweck eindeutig — vorgewählt. Eine Zeile antippen zeigt die Aufteilung und lässt sie ändern.' },
  { stufe: 'offen', titel: 'Ohne Zuordnung', hint: 'Keine Rechnungsnummer im Zweck und keine eindeutige offene Rechnung über den Betrag. Antippen, um von Hand zuzuordnen — oder liegen lassen.' },
  { stufe: 'erledigt', titel: 'Schon erfasst', hint: 'Diese Bewegung ist schon verbucht, oder auf der Rechnung steht ein Eingang (bzw. eine Rückzahlung) mit gleichem Tag und Betrag. Wird nicht noch einmal verbucht.' },
  { stufe: 'fremd', titel: 'Nicht Rechnungen betreffend', hint: 'Abbuchungen ohne Bezug zu einem Guthaben eines Kunden — Lieferanten, Löhne, Gebühren. Senklot führt keine Eingangsrechnungen und keine Buchhaltung; diese Bewegungen werden nur gezählt. Ist doch eine Rückzahlung an einen Kunden oder eine Rücklastschrift darunter: antippen und zuordnen.' },
];

const STAND: Record<Stufe, { stand: Stand; wort: string }> = {
  passt: { stand: 'gut', wort: 'Zugeordnet' },
  pruefen: { stand: 'achtung', wort: 'Prüfen' },
  offen: { stand: 'offen', wort: 'Ohne Zuordnung' },
  erledigt: { stand: 'erledigt', wort: 'Schon erfasst' },
  fremd: { stand: 'ruht', wort: 'Keine Rechnung' },
};

const anzahl = (n: number, eins: string, viele: string) => `${n} ${n === 1 ? eins : viele}`;

/** Bezeichnung links, Wert rechts — wie die Rechnungsangaben im Rechnungsfenster (D3-P13). */
function Wertpaar({ wort, gemessen = false, children }: { wort: string; gemessen?: boolean; children: ReactNode }) {
  return (
    <div className="rechnung-detail-zeile">
      <dt className="shrink-0 text-ink-muted">{wort}</dt>
      <dd className={gemessen ? 'rechnung-detail-wert' : 'min-w-0 break-words text-right text-ink'}>{children}</dd>
    </div>
  );
}

/** Was auf eine Rechnung geht: Rückzahlung oder Rücklastschrift, Betrag, Skonto, Mahnkosten — nur, was es gibt. */
function Aufteilung({ t, rueckbuchung }: { t: Teil; rueckbuchung?: boolean }) {
  const posten = ([[rueckbuchung ? 'Rücklastschrift' : 'Rückzahlung', t.rueckzahlung ?? 0], ['', t.betrag], ['Skonto', t.skonto], ['Mahnkosten', t.mahnkosten]] as const)
    .filter(([, betrag]) => betrag > 0);
  return (
    <>
      {posten.map(([wort, betrag], i) => (
        <Fragment key={wort}>
          {i > 0 && ' + '}
          {wort && `${wort} `}
          <Nummer>{euro(betrag)}</Nummer>
        </Fragment>
      ))}
    </>
  );
}

/** Woran ein Eingang auf dem Zahlungseingang später zu erkennen ist. */
function hinweisFuer(v: Vorschlag): string {
  const wer = v.rueckbuchung ? `Rücklastschrift ${v.buchung.name ?? ''}`.trim() : v.buchung.ausgang ? `Rückzahlung an ${v.buchung.name ?? 'den Kunden'}` : v.buchung.name;
  return `Kontoauszug: ${[wer, v.buchung.zweck].filter(Boolean).join(' — ')}`.slice(0, 300);
}

export default function KontoauszugView() {
  const { user, company } = useAuth();
  const toast = useToast();
  const feld = useRef<HTMLInputElement>(null);
  const [laedt, setLaedt] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [daten, setDaten] = useState<Geladen | null>(null);
  const [roh, setRoh] = useState<{ text: string; datei: string } | null>(null);
  const [auswahl, setAuswahl] = useState<Set<string>>(new Set());
  const [ergebnisse, setErgebnisse] = useState<Map<string, VerbuchtErgebnis>>(new Map());
  const [bearbeiten, setBearbeiten] = useState<Vorschlag | null>(null);
  const [fragen, setFragen] = useState(false);

  const praefix = praefixeVon(company).rechnung;

  async function abgleichLaden(text: string, datei: string) {
    if (!user) return;
    setLaedt(true);
    setFehler(null);
    try {
      const auszug = kontoauszugLesen(text);
      // Eingänge und Abbuchungen in einer Liste — die Abbuchungen suchen Guthaben zum Zurückzahlen.
      const bewegungen = [...auszug.eingaenge, ...auszug.ausgaenge];
      const kennungen = await kontoauszugKennungen(bewegungen);
      const nummern = [...new Set(bewegungen.flatMap((b) => nummernImText(`${b.zweck} ${b.name ?? ''}`, praefix, company?.nummernschema)))];
      const [offen, genannt, mitGuthaben, erfasst, verbucht] = await Promise.all([
        listUnpaidInvoiceKoepfe(user.companyId),
        rechnungsKoepfeNachNummer(user.companyId, nummern),
        auszug.ausgaenge.length > 0 ? rechnungsKoepfeMitGuthaben(user.companyId) : Promise.resolve([]),
        auszug.von && auszug.bis ? listZahlungenImZeitraum(user.companyId, auszug.von, auszug.bis) : Promise.resolve([]),
        kontoauszugSchonVerbucht(kennungen),
      ]);
      const alle = new Map<string, AbgleichRechnung>();
      for (const r of [...offen, ...genannt, ...mitGuthaben]) alle.set(r.id, r);
      /*
        RÜCKBUCHUNGEN (E-B15): die Zahlung, die die Bank zurückholt, liegt oft
        Wochen vor der Datei, und ihre Rechnung ist bezahlt — beides ist noch
        nicht geladen. Gefragt wird nur, wenn eine Bewegung danach aussieht:
        die Bank oder der Text nennt sie so, oder eine Rechnungsnummer steht
        bei einer Abbuchung.
      */
      const rueck = bewegungen
        .map((b) => ({ b, nummern: nummernImText(`${b.zweck} ${b.name ?? ''}`, praefix, company?.nummernschema) }))
        .filter(({ b, nummern: n }) => b.rueckbuchung || (b.ausgang && n.length > 0));
      const fruehere = rueck.length > 0 && auszug.von
        ? await kontoauszugFruehere(rueck.filter(({ b }) => b.rueckbuchung).map(({ b }) => b.betrag), rueck.flatMap(({ nummern: n }) => n), auszug.von)
        : [];
      const fehlen = fruehere.filter((z) => !alle.has(z.rechnungId)).map((z) => z.nummer);
      if (fehlen.length > 0) for (const r of await rechnungsKoepfeNachNummer(user.companyId, fehlen)) alle.set(r.id, r);
      // Was die letzte Mahnung an Spesen und Zinsen fordert — nur, wo gemahnt wurde.
      const gemahnt = [...alle.values()].filter((r) => (r.mahnstufe ?? 0) > 0);
      const mahnungen = await listMahnungenZuRechnungen(user.companyId, gemahnt.map((r) => r.id));
      for (const r of gemahnt) alle.set(r.id, { ...r, mahnforderung: letzteMahnforderung(mahnungen.get(r.id) ?? [], r) });
      const rechnungen = [...alle.values()];
      const vorschlaege = abgleichen(
        bewegungen.map((buchung, i) => ({ buchung, kennung: kennungen[i] })),
        rechnungen,
        erfasst.map((z) => ({ invoiceId: z.invoiceId, datum: z.datum, betrag: z.betrag })),
        verbucht,
        fruehere,
      );
      setDaten({ auszug, datei, rechnungen, vorschlaege });
      setAuswahl(new Set(vorschlaege.filter((v) => v.stufe === 'passt').map((v) => v.kennung)));
    } catch (e) {
      setDaten(null);
      setFehler(e instanceof AuszugUnlesbar ? e.message : grundAus(e, 'Der Abgleich ließ sich nicht vorbereiten.'));
    } finally {
      setLaedt(false);
    }
  }

  async function dateiLesen(f: File) {
    setErgebnisse(new Map());
    try {
      const { text } = dekodiere(await f.arrayBuffer());
      setRoh({ text, datei: f.name });
      await abgleichLaden(text, f.name);
    } finally {
      if (feld.current) feld.current.value = '';
    }
  }

  /**
   * Ablegen zählt wie Wählen (D3-C3). Nicht, während gelesen wird oder ein
   * Fenster offen ist: die Vorschläge darunter wären mitten in der Frage andere.
   */
  const ziehtDatei = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  function abgelegt(e: DragEvent) {
    if (!ziehtDatei(e)) return;
    // Auch wenn nichts gelesen wird: ohne das öffnet der Browser die Datei und verlässt die Seite.
    e.preventDefault();
    if (laedt || fragen || bearbeiten) return;
    const dateien = Array.from(e.dataTransfer.files ?? []);
    if (dateien.length > 1) toast.error('Bitte eine Datei nach der anderen ablegen.');
    else if (dateien[0]) void dateiLesen(dateien[0]);
  }

  const dateiWaehlen = () => feld.current?.click();
  const rechnungNach = useMemo(() => new Map((daten?.rechnungen ?? []).map((r) => [r.id, r])), [daten]);
  const zuVerbuchen = (daten?.vorschlaege ?? []).filter((v) => auswahl.has(v.kennung) && v.stufe !== 'erledigt' && v.teile.length > 0);
  const summe = cent(zuVerbuchen.filter((v) => !v.buchung.ausgang)
    .reduce((s, v) => s + v.teile.reduce((t, x) => t + x.betrag + x.mahnkosten, 0), 0));
  const abgebucht = (zurueckgeholt: boolean) => cent(zuVerbuchen.filter((v) => v.buchung.ausgang && !!v.rueckbuchung === zurueckgeholt)
    .reduce((s, v) => s + v.teile.reduce((t, x) => t + (x.rueckzahlung ?? 0) + x.mahnkosten, 0), 0));
  const rueckSumme = abgebucht(false);
  const lastschriftSumme = abgebucht(true);
  const bewegungenText = (n: number) => anzahl(n, 'Bewegung', 'Bewegungen');

  async function verbuchen() {
    if (!roh || zuVerbuchen.length === 0) return;
    const ergebnis = await kontoauszugVerbuchen(zuVerbuchen.map((v) => ({
      kennung: v.kennung,
      buchungstag: v.buchung.buchungstag,
      betrag: v.buchung.betrag,
      hinweis: hinweisFuer(v),
      richtung: v.buchung.ausgang ? 'aus' as const : 'ein' as const,
      ...(v.rueckbuchung ? { rueckbuchung: true as const } : {}),
      teile: v.teile.map((t) => ({
        rechnung: t.rechnungId, betrag: t.betrag, skonto: t.skonto, mahnkosten: t.mahnkosten, rueckzahlung: t.rueckzahlung ?? 0,
      })),
    })));
    const neu = new Map(ergebnis.map((e) => [e.kennung, e]));
    setErgebnisse(neu);
    const gebucht = ergebnis.filter((e) => e.ergebnis === 'gebucht').length;
    const abgewiesen = ergebnis.filter((e) => e.ergebnis === 'abgewiesen').length;
    if (abgewiesen > 0) toast.error(`${gebucht} verbucht, ${abgewiesen} abgewiesen — der Grund steht an der Zeile.`);
    else toast.success(`${bewegungenText(gebucht)} verbucht`);
    // Neu abgleichen: Verbuchtes steht danach unter „Schon erfasst“, offene Reste rechnen mit dem neuen Stand.
    await abgleichLaden(roh.text, roh.datei);
    // Abgewiesenes bleibt gewählt, damit es nach einer Korrektur gleich wieder mitgeht.
    setAuswahl((a) => new Set([...a].filter((k) => neu.get(k)?.ergebnis !== 'gebucht')));
  }

  function zuordnungSetzen(v: Vorschlag, teile: Teil[], rueckbuchung: boolean) {
    setDaten((d) => d && {
      ...d,
      vorschlaege: d.vorschlaege.map((x) => x.kennung !== v.kennung ? x : teile.length === 0
        ? { ...x, stufe: x.buchung.ausgang ? 'fremd' : 'offen', teile: [], grund: 'Von Hand ohne Zuordnung gelassen.', hinweise: [] }
        : { ...x, stufe: 'passt', teile, grund: 'Von Hand zugeordnet.', hinweise: [], rueckbuchung: rueckbuchung || undefined }),
    });
    setAuswahl((a) => {
      const n = new Set(a);
      if (teile.length > 0) n.add(v.kennung);
      else n.delete(v.kennung);
      return n;
    });
    setBearbeiten(null);
  }

  if (!user) return null;
  const zaehle = (s: Stufe) => daten?.vorschlaege.filter((v) => v.stufe === s).length ?? 0;
  const auszug = daten?.auszug;
  const nicht = auszug?.nichtBetrachtet;

  return (
    <div className="space-y-6" onDragOver={(e) => { if (ziehtDatei(e)) e.preventDefault(); }} onDrop={abgelegt}>
      <PageHeader
        title="Kontoauszug abgleichen"
        {...(daten ? { auskunft: daten.datei } : { subtitle: 'Eingänge der Bank den offenen Rechnungen zuordnen' })}
        hilfe={
          <>
            Den Auszug im Online-Banking als camt.053 (XML), MT940 oder CSV herunterladen und hier wählen
            oder am Rechner auf diese Seite ziehen. Die Datei bleibt
            auf diesem Gerät: gelesen und zugeordnet wird im Browser, gespeichert wird nur, was verbucht ist — der
            Zahlungseingang und eine Prüfsumme der Bewegung, damit dieselbe Datei nicht zweimal verbucht wird.
            Abbuchungen ordnet Senklot einem Guthaben zu, wenn sie es an den Kunden zurückzahlen, oder einer
            erfassten Zahlung, wenn die Bank sie zurückgeholt hat (Rücklastschrift — immer zum Prüfen); alle anderen
            (Lieferanten, Löhne, Gebühren) betreffen keine Rechnung und werden nur gezählt. Vorgemerkte Umsätze und
            fremde Währungen werden genannt, aber nicht abgeglichen.
          </>
        }
        // „Datei wählen“ steht an genau einer Stelle (V11): im leeren Blatt, danach als „Andere Datei wählen“ am Blatt der Datei. Hier nur, wenn die Datei nicht zu lesen war.
        action={daten && zuVerbuchen.length > 0
          ? <Button onClick={() => setFragen(true)}>{`${bewegungenText(zuVerbuchen.length)} verbuchen`}</Button>
          : !daten && !laedt && fehler ? <Button onClick={dateiWaehlen}>Datei wählen</Button> : undefined}
        stand={daten ? (
          <MetricRow>
            <Metric label="Bewegungen" value={daten.vorschlaege.length} />
            <Metric label="Bitte prüfen" value={zaehle('pruefen')} tone={zaehle('pruefen') > 0 ? 'warning' : 'default'} />
            <Metric label="Zugeordnet" value={zaehle('passt')} />
            <Metric label="Ohne Zuordnung" value={zaehle('offen')} />
          </MetricRow>
        ) : undefined}
      />

      <input
        ref={feld}
        id="kontoauszug-datei"
        type="file"
        accept=".xml,.csv,.txt,.sta,.mt940,.940,text/xml,application/xml,text/csv,text/plain"
        aria-label="Kontoauszug"
        tabIndex={-1}
        className="sr-only"
        disabled={laedt}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void dateiLesen(f);
        }}
      />

      {laedt && !daten && <Card><LoadingState label="Kontoauszug wird gelesen …" /></Card>}
      {fehler && <ErrorState message={fehler} onRetry={roh ? () => void abgleichLaden(roh.text, roh.datei) : undefined} />}

      {!daten && !laedt && !fehler && (
        <Card>
          <EmptyState zeichnung="beleg" titel="Auszug der Bank einlesen" action={<Button onClick={dateiWaehlen}>Datei wählen</Button>}>
            XML, MT940 oder CSV aus dem Online-Banking<span className="auszug-ziehen"> — auch hierher gezogen</span>. Verbucht wird erst nach deiner Bestätigung.
          </EmptyState>
        </Card>
      )}

      {daten && auszug && nicht && (
        <Card title="Datei" action={<Button variant="ghost" onClick={dateiWaehlen} disabled={laedt}>Andere Datei wählen</Button>}>
          {/* Wie viele keine Rechnung betreffen, sagt die Gruppe dazu — hier stand es ein zweites Mal (D3-T10). */}
          <dl className="text-fliess">
            {auszug.konto && <Wertpaar wort="Konto" gemessen>{auszug.konto}</Wertpaar>}
            {auszug.von && (
              <Wertpaar wort="Zeitraum" gemessen>
                {auszug.von === auszug.bis ? datumAT(auszug.von) : `${datumAT(auszug.von)} – ${datumAT(auszug.bis)}`}
              </Wertpaar>
            )}
            <Wertpaar wort="Bewegungen">
              {`${anzahl(auszug.eingaenge.length, 'Eingang', 'Eingänge')}, ${anzahl(auszug.ausgaenge.length, 'Abbuchung', 'Abbuchungen')}`}
            </Wertpaar>
            <Wertpaar wort="Form">{auszug.beschreibung}</Wertpaar>
            {auszug.erkannt && <Wertpaar wort="Erkannt">{auszug.erkannt}</Wertpaar>}
          </dl>
          {(nicht.vorgemerkt + nicht.fremdwaehrung > 0) && (
            <p className="mt-2 text-meta text-ink-muted">
              Nicht abgeglichen: {[
                nicht.vorgemerkt ? anzahl(nicht.vorgemerkt, 'vorgemerkte Bewegung', 'vorgemerkte Bewegungen') : '',
                nicht.fremdwaehrung ? `${nicht.fremdwaehrung} in fremder Währung` : '',
              ].filter(Boolean).join(', ')}.
            </p>
          )}
          {auszug.unlesbar.length > 0 && (
            <Hinweiszeile stufe="warn">
              <p>
                {auszug.unlesbar.length === 1 ? 'Eine Zeile ließ sich nicht lesen' : `${auszug.unlesbar.length} Zeilen ließen sich nicht lesen`}:{' '}
                {auszug.unlesbar.slice(0, 10).map((u) => `Nr. ${u.stelle} (${u.grund})`).join(', ')}
                {auszug.unlesbar.length > 10 ? ' …' : ''}
              </p>
            </Hinweiszeile>
          )}
          {daten.vorschlaege.length === 0 && (
            <p className="mt-2 text-fliess text-ink">In dieser Datei steht keine gebuchte Bewegung in Euro.</p>
          )}
        </Card>
      )}

      {daten && GRUPPEN.map((g) => {
        const zeilen = daten.vorschlaege.filter((v) => v.stufe === g.stufe);
        if (zeilen.length === 0) return null;
        return (
          <Card key={g.stufe} title={g.titel} anzahl={zeilen.length} hint={g.hint} buendig>
            {g.stufe === 'fremd' ? (
              // Gezählt und zum Nachsehen da, aber zugeklappt: es sind oft die meisten Abbuchungen des Monats.
              <details className="weiteres auszug-fremd">
                <summary className="weiteres-kopf">{`${zeilen.every((v) => v.buchung.ausgang) ? anzahl(zeilen.length, 'Abbuchung', 'Abbuchungen') : bewegungenText(zeilen.length)} anzeigen`}</summary>
                <div className="weiteres-inhalt">
                  <List>
                    {zeilen.map((v) => (
                      <VorschlagZeile
                        key={v.kennung}
                        v={v}
                        rechnungNach={rechnungNach}
                        gewaehlt={false}
                        ergebnis={ergebnisse.get(v.kennung)}
                        onWahl={() => undefined}
                        onOeffnen={() => setBearbeiten(v)}
                      />
                    ))}
                  </List>
                </div>
              </details>
            ) : (
            <List>
              {zeilen.map((v) => (
                <VorschlagZeile
                  key={v.kennung}
                  v={v}
                  rechnungNach={rechnungNach}
                  gewaehlt={auswahl.has(v.kennung)}
                  ergebnis={ergebnisse.get(v.kennung)}
                  onWahl={(an) => setAuswahl((a) => {
                    const n = new Set(a);
                    if (an) n.add(v.kennung);
                    else n.delete(v.kennung);
                    return n;
                  })}
                  onOeffnen={() => setBearbeiten(v)}
                />
              ))}
            </List>
            )}
          </Card>
        );
      })}

      {bearbeiten && daten && (
        <ZuordnungBearbeiten
          v={bearbeiten}
          rechnungen={daten.rechnungen}
          onClose={() => setBearbeiten(null)}
          onUebernehmen={(teile, rueckbuchung) => zuordnungSetzen(bearbeiten, teile, rueckbuchung)}
        />
      )}

      <ConfirmDialog
        open={fragen}
        title={`${bewegungenText(zuVerbuchen.length)} verbuchen?`}
        message={`${summe > 0 ? `Eingänge zusammen ${euro(summe)}, ` : ''}${rueckSumme > 0 ? `Rückzahlungen zusammen ${euro(rueckSumme)}, ` : ''}${lastschriftSumme > 0 ? `Rücklastschriften zusammen ${euro(lastschriftSumme)}, ` : ''}auf ${anzahl(new Set(zuVerbuchen.flatMap((v) => v.teile.map((t) => t.rechnungId))).size, 'Rechnung', 'Rechnungen')}, je mit dem Buchungstag der Bank. Ein Fehlgriff lässt sich im Zahlungsdialog der Rechnung löschen; dann lässt sich die Bewegung erneut einlesen.`}
        confirmLabel="Verbuchen"
        onCancel={() => setFragen(false)}
        onConfirm={async () => {
          await verbuchen();
          setFragen(false);
        }}
      />
    </div>
  );
}

function VorschlagZeile({
  v, rechnungNach, gewaehlt, ergebnis, onWahl, onOeffnen,
}: {
  v: Vorschlag;
  rechnungNach: Map<string, AbgleichRechnung>;
  gewaehlt: boolean;
  ergebnis?: VerbuchtErgebnis;
  onWahl: (an: boolean) => void;
  onOeffnen: () => void;
}) {
  const b = v.buchung;
  const rest = nichtZugeordnet(b, v.teile);
  const einer = v.teile.length === 1 ? v.teile[0] : null;
  const rechnung = einer ? rechnungNach.get(einer.rechnungId) : undefined;
  const waehlbar = v.stufe !== 'erledigt' && v.teile.length > 0;
  const stand = ergebnis?.ergebnis === 'abgewiesen' && v.stufe !== 'erledigt'
    ? { stand: 'schlecht' as Stand, wort: 'Abgewiesen' }
    : STAND[v.stufe];
  return (
    <ListRow
      gestapelt
      title={b.name || b.zweck.slice(0, 60) || 'Ohne Angabe'}
      // Der Stempel gehört der Nummer (D3-B17); bei mehreren Rechnungen steht jede in ihrer Zeile der Aufteilung.
      nummer={einer ? rechnung?.invoiceNumber ?? '?' : undefined}
      pfeil={v.stufe !== 'erledigt'}
      onOeffnen={v.stufe === 'erledigt' ? undefined : onOeffnen}
      zustand={<Zustand stand={stand.stand}>{stand.wort}</Zustand>}
      wert={<span className="zeile-zahlen"><span className="zeile-zahlen-betrag">{b.ausgang ? `−${euro(b.betrag)}` : euro(b.betrag)}</span></span>}
      subtitle={
        <>
          {/*
            WAS DIE ENTSCHEIDUNG BRAUCHT, NICHT ALLES, WAS BEKANNT IST (D3-T11).
            Bei einer Zuordnung: der Kunde der Rechnung — er kann ein anderer
            sein als der Auftraggeber der Bank, und genau daran fällt eine
            falsche Zuordnung auf. Ohne Zuordnung: der Zweck. Alles Übrige
            steht im Fenster „Zuordnung“.
          */}
          <span className="block">
            <Angaben teile={[datumAT(b.buchungstag), einer ? rechnung && `Rechnung an ${rechnung.customerName}` : v.teile.length === 0 && b.name && b.zweck]} />
          </span>
          {einer && (einer.skonto > 0 || einer.mahnkosten > 0 || (einer.rueckzahlung ?? 0) > 0 || rest > 0) && (
            <span className="block text-ink"><Aufteilung t={einer} rueckbuchung={v.rueckbuchung} /></span>
          )}
          {v.teile.length > 1 && v.teile.map((t) => {
            const r = rechnungNach.get(t.rechnungId);
            return (
              <span key={t.rechnungId} className="block text-ink">
                <Nummer>{r?.invoiceNumber ?? '?'}</Nummer>{' '}{r?.customerName}: <Aufteilung t={t} rueckbuchung={v.rueckbuchung} />
              </span>
            );
          })}
          {/* „Schon erfasst“ öffnet kein Fenster — der Grund stünde sonst nirgends. */}
          {(v.stufe === 'pruefen' || v.stufe === 'offen' || v.stufe === 'erledigt') && <span className="block">{v.grund}</span>}
          {/* Vorgewählt und trotzdem zu wissen: was offen bleibt. Beim Prüfen steht der eine Grund. */}
          {v.stufe === 'passt' && v.hinweise.map((h) => <span key={h} className="block">{h}</span>)}
          {v.teile.length > 0 && rest > 0 && <span className="block">{euro(rest)} ohne Zuordnung.</span>}
          {ergebnis?.ergebnis === 'abgewiesen' && v.stufe !== 'erledigt' && (
            <span className="block text-danger">Abgewiesen: {ergebnis.grund}</span>
          )}
        </>
      }
    >
      {/* Ohne Kästchen bleibt dessen Platz frei — Zustand und Betrag stehen so in jeder Gruppe an derselben Stelle (D3-7). */}
      {!waehlbar && <span aria-hidden="true" className={v.stufe === 'erledigt' ? 'auszug-wahl auszug-wahl-ohne-pfeil' : 'auszug-wahl'} />}
      {waehlbar && (
        <label className="auszug-wahl">
          <input
            type="checkbox"
            className="checkbox"
            checked={gewaehlt}
            onChange={(e) => onWahl(e.target.checked)}
            aria-label={`${b.ausgang ? 'Abbuchung' : 'Eingang'} vom ${datumAT(b.buchungstag)} über ${euro(b.betrag)} verbuchen`}
          />
          <span className="auszug-wahl-wort">verbuchen</span>
        </label>
      )}
    </ListRow>
  );
}

type TeilText = { rechnungId: string; betrag: string; skonto: string; mahnkosten: string };

function ZuordnungBearbeiten({
  v, rechnungen, onClose, onUebernehmen,
}: {
  v: Vorschlag;
  rechnungen: AbgleichRechnung[];
  onClose: () => void;
  onUebernehmen: (teile: Teil[], rueckbuchung: boolean) => void;
}) {
  const b = v.buchung;
  // Bei einer Abbuchung steht im Betragsfeld die Rückzahlung — Skonto und Mahnkosten gibt es dort nicht.
  const aus = !!b.ausgang;
  /** Die Bank hat eine Zahlung zurückgeholt — keine Rückzahlung eines Guthabens. */
  const [zurueck, setZurueck] = useState(!!v.rueckbuchung);
  const alsText = (t: Teil): TeilText => ({
    rechnungId: t.rechnungId,
    betrag: aus ? (t.rueckzahlung ? zahlAlsText(t.rueckzahlung) : '') : t.betrag ? zahlAlsText(t.betrag) : '',
    skonto: t.skonto ? zahlAlsText(t.skonto) : '',
    mahnkosten: t.mahnkosten ? zahlAlsText(t.mahnkosten) : '',
  });
  const [teile, setTeile] = useState<TeilText[]>(() => (v.teile.length > 0 ? v.teile.map(alsText) : [{ rechnungId: '', betrag: zahlAlsText(b.betrag), skonto: '', mahnkosten: '' }]));
  // Auswählbar: offene Rechnungen (bei einer Abbuchung: mit Guthaben, bei einer Rücklastschrift: mit Zahlungen), dazu die schon vorgeschlagenen — die jüngsten zuerst.
  const auswahl = useMemo(() => rechnungen
    .filter((r) => (zurueck ? geldAuf(r) > 0 || (r.mahnkostenBetrag ?? 0) > 0 : aus ? zahlstand(r).guthaben > 0 : r.paymentStatus !== 'Storniert' && zahlstand(r).rest > 0)
      || teile.some((t) => t.rechnungId === r.id))
    .sort((x, y) => y.invoiceDate.localeCompare(x.invoiceDate) || y.invoiceNumber.localeCompare(x.invoiceNumber)),
  [rechnungen, teile, aus, zurueck]);
  const nach = new Map(rechnungen.map((r) => [r.id, r]));
  const gelesen: Teil[] = teile.map((t) => {
    const zahl = leseZahl(t.betrag || '0').wert ?? NaN;
    return aus
      ? { rechnungId: t.rechnungId, betrag: 0, skonto: 0, mahnkosten: zurueck ? leseZahl(t.mahnkosten || '0').wert ?? NaN : 0, rueckzahlung: zahl }
      : {
          rechnungId: t.rechnungId,
          betrag: zahl,
          skonto: leseZahl(t.skonto || '0').wert ?? NaN,
          mahnkosten: leseZahl(t.mahnkosten || '0').wert ?? NaN,
        };
  });
  const unlesbar = gelesen.some((t) => [t.betrag, t.skonto, t.mahnkosten, t.rueckzahlung ?? 0].some((n) => !Number.isFinite(n)));
  const gerundet = (t: Teil): Teil => ({
    ...t, betrag: cent(t.betrag), skonto: cent(t.skonto), mahnkosten: cent(t.mahnkosten),
    ...(aus ? { rueckzahlung: cent(t.rueckzahlung ?? 0) } : {}),
  });
  const fehler = unlesbar ? 'Bitte die Beträge als Zahl angeben.' : zuordnungFehler(b, gelesen.map(gerundet), rechnungen, zurueck);
  const rest = unlesbar ? null : nichtZugeordnet(b, gelesen);
  const setze = (i: number, f: Partial<TeilText>) => setTeile((ts) => ts.map((t, j) => (j === i ? { ...t, ...f } : t)));

  return (
    <BottomSheet open onClose={onClose} label="Zuordnung" auchBreit titel="Zuordnung">
      <div className="formular space-y-4">
        <div>
          <dl className="mb-3 text-fliess">
            {b.name && <Wertpaar wort={aus ? 'Empfänger' : 'Auftraggeber'}>{b.name}</Wertpaar>}
            {b.iban && <Wertpaar wort="IBAN" gemessen>{b.iban}</Wertpaar>}
            <Wertpaar wort="Zweck">{b.zweck || '–'}</Wertpaar>
          </dl>
          <dl className="rechnung-stand" aria-label="Die Bewegung">
            <div className="rechnung-stand-punkt">
              <dt className="rechnung-stand-name">{aus ? 'Abbuchung' : 'Eingang'}</dt>
              <dd className="rechnung-stand-betrag">{euro(b.betrag)}</dd>
            </div>
            <div className="rechnung-stand-punkt">
              <dt className="rechnung-stand-name">Buchungstag</dt>
              <dd className="rechnung-stand-betrag">{datumAT(b.buchungstag)}</dd>
            </div>
          </dl>
        </div>
        <div className="text-meta text-ink-muted">
          <p>{v.grund}</p>
          {v.hinweise.map((h) => <p key={h}>{h}</p>)}
        </div>

        {aus && (
          <Schalter
            id="zuordnung-rueckbuchung"
            label="Rücklastschrift: die Bank hat eine Zahlung zurückgeholt"
            an={zurueck}
            onChange={setZurueck}
          />
        )}

        {teile.map((t, i) => {
          const r = nach.get(t.rechnungId);
          const offen = r ? zahlstand(r).rest : 0;
          return (
            <fieldset key={i} className="space-y-3 border-t border-line pt-3">
              <legend className="sr-only">{`Teil ${i + 1}`}</legend>
              <SelectField
                id={`zuordnung-rechnung-${i}`}
                label="Rechnung"
                value={t.rechnungId}
                onChange={(e) => setze(i, { rechnungId: e.target.value })}
              >
                <option value="">Bitte wählen</option>
                {auswahl.map((x) => (
                  <option key={x.id} value={x.id}>
                    {`${x.invoiceNumber} · ${x.customerName} · ${zurueck ? `eingegangen ${euro(cent(geldAuf(x) + (x.mahnkostenBetrag ?? 0)))}` : aus ? `Guthaben ${euro(zahlstand(x).guthaben)}` : x.paymentStatus === 'Storniert' ? 'storniert' : `offen ${euro(zahlstand(x).rest)}`}`}
                  </option>
                ))}
              </SelectField>
              {r && zurueck && (
                <p className="text-meta text-ink-muted">
                  <span className="block">Eingegangen <Nummer>{euro(geldAuf(r))}</Nummer></span>
                  {(r.mahnkostenBetrag ?? 0) > 0 && <span className="block">Mahnspesen und Zinsen <Nummer>{euro(r.mahnkostenBetrag!)}</Nummer></span>}
                </p>
              )}
              {r && aus && !zurueck && <p className="text-meta text-ink-muted">Guthaben des Kunden <Nummer>{euro(zahlstand(r).guthaben)}</Nummer></p>}
              {r && !aus && (
                <p className="text-meta text-ink-muted">
                  <span className="block">Offen <Nummer>{euro(offen)}</Nummer></span>
                  {r.skontoProzent && r.skontoBis && <span className="block">{`Skonto ${prozent(r.skontoProzent)} bis ${datumAT(r.skontoBis)}`}</span>}
                  {(r.mahnforderung ?? 0) > 0 && (
                    <span className="block">Letzte Mahnung fordert <Nummer>{euro(r.mahnforderung!)}</Nummer> Spesen und Zinsen</span>
                  )}
                </p>
              )}
              <ZahlFeld id={`zuordnung-betrag-${i}`} label={zurueck ? 'Von der Rechnung zurück (€)' : aus ? 'Rückzahlung (€)' : 'Auf die Rechnung (€)'} value={t.betrag} onChange={(x) => setze(i, { betrag: x })} />
              {!aus && (r?.skontoProzent || t.skonto) && (
                <ZahlFeld id={`zuordnung-skonto-${i}`} label="Skonto (€)" value={t.skonto} onChange={(x) => setze(i, { skonto: x })} />
              )}
              {(zurueck ? (r?.mahnkostenBetrag ?? 0) > 0 || t.mahnkosten : !aus && ((r?.mahnforderung ?? 0) > 0 || t.mahnkosten)) && (
                <ZahlFeld id={`zuordnung-mahnkosten-${i}`} label="Mahnspesen und Zinsen (€)" value={t.mahnkosten} onChange={(x) => setze(i, { mahnkosten: x })} />
              )}
              {teile.length > 1 && (
                <Button variant="ghost" onClick={() => setTeile((ts) => ts.filter((_, j) => j !== i))}>Diesen Teil entfernen</Button>
              )}
            </fieldset>
          );
        })}

        <Button variant="secondary" onClick={() => setTeile((ts) => [...ts, { rechnungId: '', betrag: rest && rest > 0 ? zahlAlsText(rest) : '', skonto: '', mahnkosten: '' }])}>
          Weitere Rechnung
        </Button>

        {rest !== null && rest > 0 && <p className="text-meta text-ink-muted">{euro(rest)} bleiben ohne Zuordnung.</p>}
        {fehler && <p role="alert" className="text-meta text-danger">{fehler}</p>}

        <Fensteraktionen
          fest
          about="die Zuordnung"
          haupt={<Button disabled={!!fehler} onClick={() => onUebernehmen(gelesen.map(gerundet), zurueck)}>Übernehmen</Button>}
          zweit={<Button variant="secondary" onClick={() => onUebernehmen([], zurueck)}>Ohne Zuordnung lassen</Button>}
        />
      </div>
    </BottomSheet>
  );
}
