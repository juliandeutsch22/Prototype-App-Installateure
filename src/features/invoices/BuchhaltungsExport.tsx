import type { MutableRefObject } from 'react';
import { Link } from 'react-router-dom';
import { downloadCsv } from '@/features/accounting/export';
import type { WithId } from '@/lib/db/core';
import type { SchlussOhneAbzug } from '@/lib/db/invoices';
import type { Buchungskonto } from '@/lib/db/konten';
import type { CurrentUser, Customer, Invoice, Zahlungseingang } from '@/types';
import Button from '@/components/Button';
import Card from '@/components/Card';
import { FormGrid, InputField } from '@/components/Field';
import Hinweiszeile from '@/components/Hinweiszeile';
import InfoHint from '@/components/InfoHint';
import { ListRow } from '@/components/ListRow';
import { Segmente } from '@/components/LotBausteine';
import { ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';
import { euro } from '@/lib/betrag';
import { todayStr } from '@/lib/time';
import { isTopLevel } from '@/lib/permissions';
import type { Abgezogene } from './bmdExport';
import { exportZeitraum, type ExportWahl } from './exportZeitraum';

/** Die Funktionen, die aus dem Zeitraum die Dateien machen — nachgeladen, siehe `exportDateien.ts`. */
export type ExportBau = typeof import('./exportDateien');

const ZEITRAEUME: readonly { wert: ExportWahl; text: string }[] = [
  { wert: 'vormonat', text: 'Vormonat' },
  { wert: 'monat', text: 'Dieser Monat' },
  { wert: 'quartal', text: 'Quartal' },
];

/** Eine Datei der Zusammenstellung: wofür sie ist, wie sie heißt, und der Weg dorthin. */
function DateiZeile({ name, datei, gesperrt, onLaden, zusatz }: {
  name: string;
  datei: string;
  gesperrt: boolean;
  onLaden: () => void;
  zusatz?: string;
}) {
  return (
    <ListRow title={name} subtitle={<><span className="export-datei">{datei}</span>{zusatz && <span className="block">{zusatz}</span>}</>}>
      <Button variant="secondary" disabled={gesperrt} onClick={onLaden} aria-label={`${name} laden`}>Laden</Button>
    </ListRow>
  );
}

/**
 * Das Blatt „Buchhaltungs-Export“, aus der Rechnungsansicht herausgelöst
 * (Durchsicht 23.11.2026, L-12). Nur die Darstellung: der Zustand und das
 * Holen des Zeitraums (`exportHolen`) bleiben in `InvoicesView`. Die Ansicht
 * lädt zum Zeitraum auch die Kunden nach, die Liste, Mahnlauf und Export
 * gemeinsam brauchen.
 */
export default function BuchhaltungsExport({
  exportVon,
  setExportVon,
  exportBis,
  setExportBis,
  exportAnfrage,
  exportHolen,
  exportLaeuft,
  setExportLaeuft,
  exportFehler,
  setExportFehler,
  exportBau,
  exportZeilen,
  setExportZeilen,
  exportZahlungen,
  setExportZahlungen,
  exportVorher,
  exportVorArten,
  ohneAbzug,
  konten,
  kunden,
  kundeDerRechnung,
  user,
}: {
  exportVon: string;
  setExportVon: (tag: string) => void;
  exportBis: string;
  setExportBis: (tag: string) => void;
  exportAnfrage: MutableRefObject<number>;
  exportHolen: () => Promise<void>;
  exportLaeuft: boolean;
  setExportLaeuft: (laeuft: boolean) => void;
  exportFehler: string | null;
  setExportFehler: (fehler: null) => void;
  exportBau: ExportBau | null;
  exportZeilen: WithId<Invoice>[] | null;
  setExportZeilen: (zeilen: null) => void;
  exportZahlungen: { zahlungen: Zahlungseingang[]; rechnungen: WithId<Invoice>[] } | null;
  setExportZahlungen: (zahlungen: null) => void;
  exportVorher: string[];
  exportVorArten: ReadonlyMap<string, Abgezogene>;
  ohneAbzug: SchlussOhneAbzug[];
  konten: Buchungskonto[];
  kunden: WithId<Customer>[];
  kundeDerRechnung: (inv: Invoice) => WithId<Customer> | undefined;
  user: CurrentUser | null;
}) {
  const toast = useToast();
  const heute = todayStr();
  /** Die Wahl, deren Tage gerade in den Feldern stehen; bei eigenen Daten keine. */
  const gewaehlt = ZEITRAEUME.find(({ wert }) => {
    const { von, bis } = exportZeitraum(wert, heute);
    return von === exportVon && bis === exportBis;
  })?.wert ?? '';
  const zeitraumSetzen = (von: string, bis: string) => {
    ++exportAnfrage.current;
    setExportLaeuft(false);
    setExportFehler(null);
    setExportVon(von);
    setExportBis(bis);
    // Eine Zusammenstellung, die zu einem anderen Zeitraum gehört als der
    // im Feld, ist die gefährlichste Anzeige von allen.
    setExportZeilen(null);
    setExportZahlungen(null);
  };
  return (
    <Card
      title="Buchhaltungs-Export"
      hint={
        'Rechnungsausgangsbuch als CSV — Nummer, Datum, Kunde, UID, Netto, USt, Brutto. ' +
        'Ausgegeben wird jede Rechnung, deren RECHNUNGSDATUM im Zeitraum liegt, nicht das ' +
        'Zahldatum. Eine stornierte Rechnung bleibt mit ihrem Betrag in ihrem Zeitraum stehen ' +
        '— sonst fehlte eine Nummer in der Reihe —, und der Storno kommt als eigene ' +
        'Gegenzeile mit negativem Betrag in den Zeitraum, in dem storniert wurde. So ändert ' +
        'ein späterer Storno die Summe eines schon gemeldeten Monats nicht. Die UID ' +
        'kommt aus dem Kundenstamm; fehlt sie dort, bleibt die Spalte leer. ' +
        'Das ist eine LISTE, keine Buchung — sie beschreibt die Rechnungen und überlässt der ' +
        'Kanzlei, worauf sie bucht. Wer den Kontenrahmen in den Einstellungen hinterlegt, ' +
        'bekommt darunter zusätzlich den fertigen Buchungsstapel für BMD.'
      }
    >
      <div className="space-y-4">
        <Segmente name="Zeitraum" werte={ZEITRAEUME} wert={gewaehlt} onChange={(wahl) => {
          if (!wahl) return;
          const { von, bis } = exportZeitraum(wahl, heute);
          zeitraumSetzen(von, bis);
        }} />
        <FormGrid>
          <InputField id="expvon" label="Von" type="date" value={exportVon} onChange={(e) => zeitraumSetzen(e.target.value, exportBis)} />
          <InputField id="expbis" label="Bis" type="date" value={exportBis} onChange={(e) => zeitraumSetzen(exportVon, e.target.value)} />
        </FormGrid>
      </div>
      {/*
        DER ZEITRAUM WIRD GEHOLT, NICHT GEFILTERT.

        Vorher stand hier `buildInvoiceCsv(invoices, …)` — die geladene
        Arbeitsliste, nach Datum gefiltert. Die reicht voreingestellt fünfzig
        Rechnungen zurück. Ein Export für einen älteren Monat lieferte damit
        eine LEERE Datei, und zwar eine, die wie ein erfolgreicher Export
        aussah: „0 Rechnungen", keine Lücken, Knopf grau.

        Schlimmer war die Lückenprüfung: sie meldete Lücken, die keine sind,
        weil die fehlenden Nummern schlicht nicht geladen waren. Ein Befund,
        den es nicht gibt, kostet in einer Kanzlei einen halben Tag.

        Deshalb ist der Export jetzt ein bewusster Schritt: Zeitraum wählen,
        holen, ansehen, herunterladen. Das Nachladen dauert einen Moment —
        und ein Moment ist billiger als ein falsches Journal.
      */}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          loading={exportLaeuft}
          disabled={!exportVon || !exportBis || exportVon > exportBis}
          onClick={() => void exportHolen()}
        >
          Zeitraum zusammenstellen
        </Button>
        {exportVon > exportBis && (
          <span className="text-meta text-warning">„Von“ liegt nach „Bis“.</span>
        )}
      </div>
      {exportFehler && <div className="mt-3"><ErrorState message={exportFehler} /></div>}
      {exportZeilen !== null && exportBau && (() => {
        const {
          bmdCsvFilename, bmdZahlungenFilename, buildBmdCsv, buildBmdZahlungenCsv, buildInvoiceCsv, invoiceCsvFilename,
        } = exportBau;
        const e = buildInvoiceCsv(exportZeilen, kunden, exportVon, exportBis, exportVorher);
        return (
          <>
            {/* Drei Kennwerte statt einer Punktzeile (D3-P5) — verglichen wird mit dem, was die Kanzlei meldet. */}
            <dl className="export-zahlen" aria-label="Summen des Zeitraums">
              <div><dt>{e.anzahl === 1 ? 'Rechnung' : 'Rechnungen'}</dt><dd>{e.anzahl}</dd></div>
              <div><dt>Netto</dt><dd>{euro(e.summeNetto)}</dd></div>
              <div><dt>Brutto</dt><dd>{euro(e.summeBrutto)}</dd></div>
            </dl>
            {/*
              NULL RECHNUNGEN IST EINE AUSSAGE, keine Panne — aber nur, wenn
              dabeisteht, dass wirklich nachgesehen wurde. Genau daran fehlte
              es vorher: eine leere Ausgabe sah aus wie ein leerer Monat.
            */}
            {e.anzahl === 0 && (
              <div className="mt-1 text-meta text-ink-muted">
                <p>Keine Rechnung im Zeitraum — nachgesehen im gesamten Bestand.</p>
                {e.gegenbuchungen > 0 && (
                  <p>{`Storniert wurde in dieser Zeit ${e.gegenbuchungen === 1 ? 'eine frühere Rechnung' : `${e.gegenbuchungen} frühere Rechnungen`} — ${e.gegenbuchungen === 1 ? 'sie steht' : 'sie stehen'} als Gegenzeile im Ausgangsbuch.`}</p>
                )}
              </div>
            )}
            {/*
              Eine Luecke im Nummernkreis ist bei jeder Pruefung ein Befund:
              entweder fehlt eine Rechnung, oder sie wurde geloescht statt
              storniert. Das gehoert geklaert, BEVOR der Export in die
              Kanzlei geht — nicht danach.
            */}
            {ohneAbzug.length > 0 && (
              <div className="mt-3">
                <Hinweiszeile stufe="warn" einzelheiten={<p>
                  Die Umsatzsteuer der Anzahlung steht damit zweimal auf den Belegen. Berichtigt wird
                  über Storno und eine neue Schlussrechnung — am besten vor der Übergabe an die Kanzlei.
                </p>}>
                  <p>
                    <strong>Schlussrechnung ohne Abzug der Anzahlung:</strong>{' '}
                    {ohneAbzug.map((o) => `${o.invoiceNumber} (nicht abgezogen: ${o.fehlend})`).join('; ')}.
                  </p>
                </Hinweiszeile>
              </div>
            )}
            {e.luecken.length > 0 && (
              <div className="mt-3">
                <Hinweiszeile stufe="warn">
                  <p>
                    <strong>Lücke im Nummernkreis:</strong> {e.luecken.join(', ')}. Entweder fehlt
                    eine Rechnung, oder sie wurde gelöscht statt storniert. Das sollte vor der
                    Übergabe an die Kanzlei geklärt sein.
                  </p>
                </Hinweiszeile>
              </div>
            )}
            {e.ohneStornorechnung.length > 0 && (
              <div className="mt-3">
                <Hinweiszeile stufe="warn" einzelheiten={<p>
                  Die Gegenbuchung steht am Tag des Stornos. Wird die Stornorechnung später ausgestellt,
                  trägt sie das Datum ihrer Ausstellung — bitte vor der Übergabe an die Kanzlei ausstellen.
                </p>}>
                  <p>
                    <strong>Storno ohne Stornorechnung:</strong> {e.ohneStornorechnung.join(', ')}.
                  </p>
                </Hinweiszeile>
              </div>
            )}
            <ul className="export-dateien">
              <DateiZeile
                name="Rechnungsausgangsbuch"
                datei={invoiceCsvFilename(exportVon, exportBis)}
                gesperrt={e.anzahl === 0 && e.gegenbuchungen === 0}
                onLaden={() => {
                  downloadCsv(e.csv, invoiceCsvFilename(exportVon, exportBis));
                  toast.success('Rechnungsausgangsbuch erzeugt');
                }}
              />
              {/*
                DER BUCHUNGSSTAPEL STEHT NEBEN DEM JOURNAL, nicht an seiner
                Stelle. Beide beantworten verschiedene Fragen, und ein
                Betrieb ohne hinterlegten Kontenrahmen soll das Journal
                weiter bekommen, als wäre nichts gewesen.
              */}
              {konten.length > 0 && (() => {
                const debitorVon = (inv: Invoice) => kundeDerRechnung(inv)?.kundennummer;
                const b = buildBmdCsv(
                  exportZeilen, konten, exportVon, exportBis, debitorVon, (id) => exportVorArten.get(id),
                );
                /*
                  DER ZAHLUNGSSTAPEL HAT IMMER SEINEN KNOPF (Runde 3, M5).
                  Bis zum 06.10. erschien er nur mit Bank- oder Skontokonto
                  im Kontenrahmen — der Pilotbetrieb fand ihn deshalb nicht,
                  obwohl das Handbuch ihn beschrieb. Jetzt steht er da und
                  sagt, was fehlt. Dass er nur auf Wunsch der Kanzlei
                  weitergeht (sonst bucht sie Zahlungen doppelt), steht im „i“.
                */
                const zs = exportZahlungen
                  ? buildBmdZahlungenCsv(
                    exportZahlungen.zahlungen, exportZahlungen.rechnungen, konten, exportVon, exportBis, debitorVon,
                  )
                  : null;
                return (
                  <>
                    <DateiZeile
                      name="Buchungsstapel für BMD"
                      datei={bmdCsvFilename(exportVon, exportBis)}
                      /* `fehlend` ist heute schon an den leeren Zeilen ablesbar —
                         die Bedingung steht trotzdem da, weil sie die Absicht
                         benennt und nicht auf eine Zusicherung von anderswo baut. */
                      gesperrt={b.fehlend.length > 0 || b.zeilen.length === 0}
                      onLaden={() => {
                        downloadCsv(b.csv, bmdCsvFilename(exportVon, exportBis));
                        toast.success(`Buchungsstapel erzeugt — ${b.zeilen.length} Zeilen`);
                      }}
                    />
                    <InfoHint about="der Buchungsstapel">
                      Soll- und Habenkonto je Vorgang, brutto mit Steuercode — so, wie BMD es
                      einliest. Anzahlungen gehen auf das Konto der erhaltenen Anzahlungen ihrer
                      Steuerbehandlung und werden mit der Schlussrechnung in den Erlös umgebucht; ein Storno kommt
                      als Gegenbuchung am Stornotag. <strong>Der erste Stapel gehört vor dem
                      Import von deiner Kanzlei geprüft</strong> — die Konten stehen in den
                      Einstellungen und stammen von dort, nicht aus dieser App.
                    </InfoHint>
                    {zs && (
                      <>
                        <DateiZeile
                          name="Zahlungen und Skonto für BMD"
                          datei={bmdZahlungenFilename(exportVon, exportBis)}
                          zusatz={zs.fehlend.length === 0 && zs.zeilen.length === 0 ? 'Im Zeitraum gibt es keine Zahlungen.' : undefined}
                          gesperrt={zs.fehlend.length > 0 || zs.zeilen.length === 0}
                          onLaden={() => {
                            downloadCsv(zs.csv, bmdZahlungenFilename(exportVon, exportBis));
                            toast.success(`Zahlungsstapel erzeugt — ${zs.zeilen.length} Zeilen`);
                          }}
                        />
                        <InfoHint about="der Zahlungsstapel">
                          Zahlungseingänge (Geldkonto an Debitoren — Bank, Kassa oder Verrechnungskonto,
                          je nach Zahlungsart), Rückzahlungen (Debitoren an das Geldkonto) und
                          gewährte Skonti (Erlösschmälerung an Debitoren, mit dem Steuercode der
                          Rechnung) im gewählten Zeitraum, als eigene Datei. <strong>Nur weitergeben,
                          wenn die Kanzlei die Zahlungen nicht selbst aus dem Kontoauszug bucht</strong> —
                          sonst stehen sie doppelt in den Büchern.
                        </InfoHint>
                      </>
                    )}
                    <InfoHint about="die BMD-Stapel">
                      Beide Stapel sind vorgebaut: Das endgültige Format legt die Kanzlei nach ihrem
                      Importtest fest. Die letzte Spalte trägt die Kundennummer, ohne sie das
                      Sammelkonto der Debitoren.
                    </InfoHint>
                    {zs && zs.fehlend.length > 0 && (
                      <li className="export-hinweis">
                        <Hinweiszeile stufe="warn">
                          <p>
                            <strong>Für den Zahlungsstapel fehlt:</strong> {zs.fehlend.join('; ')}.
                            {/*
                              WO DAS KONTO HINGEHÖRT (Durchsicht G-4): seit Bar, Karte und
                              „Sonstiges“ ihr eigenes Geldkonto brauchen, trifft die Sperre
                              auch Betriebe, die bisher einen Stapel bekamen. Der Satz sagt,
                              wo es einzutragen ist — der Link nur für die, die es dürfen.
                            */}
                            {' '}Einzutragen in den Einstellungen
                            {user && (isTopLevel(user.role) || user.role === 'Buchhaltung') ? (
                              <>
                                {' '}unter{' '}
                                <Link to="/settings/konten" className="link-hinweis-weiter">Kontenrahmen</Link>
                              </>
                            ) : ' unter „Kontenrahmen“'}
                            ; bis dahin entsteht keine Datei.
                          </p>
                        </Hinweiszeile>
                      </li>
                    )}
                    {b.fehlend.length > 0 && (
                      <li className="export-hinweis">
                        <Hinweiszeile stufe="warn">
                          <p>
                            <strong>Im Kontenrahmen fehlt:</strong> {b.fehlend.join('; ')}. Bis
                            dahin gibt es keinen Buchungsstapel — einer mit Lücken importiert
                            sich fehlerfrei und bucht einen zu niedrigen Umsatz.
                          </p>
                        </Hinweiszeile>
                      </li>
                    )}
                  </>
                );
              })()}
            </ul>
          </>
        );
      })()}
    </Card>
  );
}
