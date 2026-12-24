import { Link } from 'react-router-dom';
import { downloadCsv } from '@/features/accounting/export';
import type { WithId } from '@/lib/db/core';
import type { SchlussOhneAbzug } from '@/lib/db/invoices';
import type { Buchungskonto } from '@/lib/db/konten';
import type { CurrentUser, Customer, Invoice, Nummernschema, Zahlungseingang } from '@/types';
import Button from '@/components/Button';
import Hinweiszeile from '@/components/Hinweiszeile';
import InfoHint from '@/components/InfoHint';
import { ListRow } from '@/components/ListRow';
import { useToast } from '@/components/Toast';
import { euro } from '@/lib/betrag';
import { isTopLevel } from '@/lib/permissions';
import { bmdCsvFilename, bmdZahlungenFilename, buildBmdCsv, buildBmdZahlungenCsv, type Abgezogene } from './bmdExport';
import { buildInvoiceCsv, invoiceCsvFilename } from './buchhaltungExport';

export interface ExportErgebnisProps {
  exportVon: string;
  exportBis: string;
  exportZeilen: WithId<Invoice>[];
  exportZahlungen: { zahlungen: Zahlungseingang[]; rechnungen: WithId<Invoice>[] } | null;
  exportVorher: string[];
  nummernschema?: Nummernschema[];
  exportVorArten: ReadonlyMap<string, Abgezogene>;
  ohneAbzug: SchlussOhneAbzug[];
  konten: Buchungskonto[];
  kunden: WithId<Customer>[];
  kundeDerRechnung: (inv: Invoice) => WithId<Customer> | undefined;
  user: CurrentUser | null;
}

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
 * Was „Zeitraum zusammenstellen“ zeigt: Summen, Befunde und die Dateien. Kommt
 * mit den Funktionen, die sie bauen (`exportDateien.ts`), erst nach dem
 * Holen — beim Öffnen der Rechnungen braucht das niemand (Paket 24).
 */
export default function ExportErgebnis({
  exportVon, exportBis, exportZeilen, exportZahlungen, exportVorher, nummernschema, exportVorArten, ohneAbzug, konten, kunden, kundeDerRechnung, user,
}: ExportErgebnisProps) {
  const toast = useToast();
  const e = buildInvoiceCsv(exportZeilen, kunden, exportVon, exportBis, exportVorher, nummernschema);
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
}
