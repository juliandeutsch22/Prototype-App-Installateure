import { useState } from 'react';
import { Link } from 'react-router-dom';
import { downloadCsv } from '@/features/accounting/export';
import type { WithId } from '@/lib/db/core';
import type { ExportStand } from '@/lib/db/exportUebergaben';
import type { SchlussOhneAbzug } from '@/lib/db/invoices';
import type { Buchungskonto } from '@/lib/db/konten';
import type { CurrentUser, Customer, Invoice, Nummernschema, Zahlungseingang } from '@/types';
import Button from '@/components/Button';
import Hinweiszeile from '@/components/Hinweiszeile';
import InfoHint from '@/components/InfoHint';
import { ListRow } from '@/components/ListRow';
import { useToast } from '@/components/Toast';
import { euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import { isTopLevel } from '@/lib/permissions';
import {
  ANZAHLUNG_BUCHT_MIT_ZAHLUNG_AB, bmdCsvFilename, bmdZahlungenFilename, buildBmdCsv, buildBmdZahlungenCsv, type Abgezogene,
} from './bmdExport';
import { buildInvoiceCsv, invoiceCsvFilename } from './buchhaltungExport';
import UebergabeAbschnitt from './UebergabeAbschnitt';
import { stornoNurHinweis, stornoSchonUebergeben, uebergabenIm, type ExportArt } from './exportUebergabe';
import { wienerTag } from './stornoBelegTag';

export interface ExportErgebnisProps {
  exportVon: string;
  exportBis: string;
  exportZeilen: WithId<Invoice>[];
  exportZahlungen: { zahlungen: Zahlungseingang[]; rechnungen: WithId<Invoice>[] } | null;
  exportVorher: string[];
  nummernschema?: Nummernschema[];
  /** Was die Kanzlei schon bekommen hat (G-9). */
  exportStand: ExportStand;
  setExportStand: (stand: ExportStand) => void;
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
  exportVon, exportBis, exportZeilen, exportZahlungen, exportVorher, nummernschema, exportStand, setExportStand, exportVorArten, ohneAbzug, konten, kunden, kundeDerRechnung, user,
}: ExportErgebnisProps) {
  const toast = useToast();
  const [geladen, setGeladen] = useState<ReadonlySet<ExportArt>>(new Set());
  const { uebergaben } = exportStand;
  const e = buildInvoiceCsv(
    exportZeilen, kunden, exportVon, exportBis, exportVorher, nummernschema, stornoSchonUebergeben(uebergaben, 'ausgangsbuch'),
  );
  const debitorVon = (inv: Invoice) => kundeDerRechnung(inv)?.kundennummer;
  const b = konten.length > 0
    ? buildBmdCsv(
      exportZeilen, konten, exportVon, exportBis, debitorVon, (id) => exportVorArten.get(id),
      stornoSchonUebergeben(uebergaben, 'buchungen'),
    )
    : null;
  /*
    DER ZAHLUNGSSTAPEL HAT IMMER SEINEN KNOPF (Runde 3, M5).
    Bis zum 06.10. erschien er nur mit Bank- oder Skontokonto
    im Kontenrahmen — der Pilotbetrieb fand ihn deshalb nicht,
    obwohl das Handbuch ihn beschrieb. Jetzt steht er da und
    sagt, was fehlt. Dass er nur auf Wunsch der Kanzlei
    weitergeht (sonst bucht sie Zahlungen doppelt), steht im „i“.
  */
  const zs = konten.length > 0 && exportZahlungen
    ? buildBmdZahlungenCsv(
      exportZahlungen.zahlungen, exportZahlungen.rechnungen, konten, exportVon, exportBis, debitorVon,
    )
    : null;
  /** Die Dateien, die es für diesen Zeitraum gibt — nur sie lassen sich übergeben. */
  const vorhanden: ExportArt[] = [
    ...(e.anzahl > 0 || e.gegenbuchungen > 0 || e.korrekturen > 0 ? ['ausgangsbuch' as const] : []),
    ...(b && b.fehlend.length === 0 && b.zeilen.length > 0 ? ['buchungen' as const] : []),
    ...(zs && zs.fehlend.length === 0 && zs.zeilen.length > 0 ? ['zahlungen' as const] : []),
  ];
  /** Dass die Kanzlei sie schon hat, steht an der Datei — dort, wo sie sonst ein zweites Mal hinausgeht. */
  const schonDort = (art: ExportArt) => {
    const u = uebergabenIm(uebergaben, exportVon, exportBis).filter((x) => x.art === art);
    return u.length > 0
      ? `Schon übergeben am ${u.map((x) => `${datumAT(wienerTag(x.uebergebenAm))} (${datumAT(x.von)} bis ${datumAT(x.bis)})`).join(', ')}.`
      : undefined;
  };
  const laden = (art: ExportArt, csv: string, datei: string, meldung: string) => {
    downloadCsv(csv, datei);
    setGeladen((alt) => new Set([...alt, art]));
    toast.success(meldung);
  };
  // Steht die Gegenbuchung schon in einem übergebenen Zeitraum: einmal nennen, auch wenn beide Dateien sie kennen.
  const nurHinweis = [...new Set([
    ...e.stornoSchonUebergeben,
    ...(b ? stornoNurHinweis(exportZeilen, exportVon, exportBis, stornoSchonUebergeben(uebergaben, 'buchungen')) : []),
  ])];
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
      {/* In den Summen darüber mitgezählt (G-10) — ohne den Satz ginge der Vergleich mit den Rechnungen nicht auf. */}
      {e.korrekturen > 0 && (
        <p className="mt-1 text-meta text-ink-muted">
          {`${e.korrekturen === 1 ? 'Eine Rechnungskorrektur' : `${e.korrekturen} Rechnungskorrekturen`} dieser Zeit ${e.korrekturen === 1 ? 'steht' : 'stehen'} mit eigener Nummer in Ausgangsbuch und Buchungsstapel und ${e.korrekturen === 1 ? 'ist' : 'sind'} in Netto und Brutto berücksichtigt.`}
        </p>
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
      {nurHinweis.length > 0 && (
        <div className="mt-3">
          <Hinweiszeile>
            <p>
              <strong>Storno schon übergeben:</strong> {nurHinweis.join(', ')}. Die Gegenbuchung stand schon im
              übergebenen Zeitraum des Stornos und steht hier nicht noch einmal.
            </p>
          </Hinweiszeile>
        </div>
      )}
      {b && b.anzahlungenOhneBuchung.length > 0 && (
        <div className="mt-3">
          <Hinweiszeile einzelheiten={<p>
            Geht der Zahlungsstapel nicht mit: Zahlungen auf Anzahlungsrechnungen bucht die Kanzlei aus dem
            Kontoauszug auf „erhaltene Anzahlungen“ — die Rechnungsnummer steht im Verwendungszweck. Die
            Umsatzsteuer entsteht mit der Zahlung (§ 19 Abs 2 UStG); Anzahlungsrechnungen vor
            dem {datumAT(ANZAHLUNG_BUCHT_MIT_ZAHLUNG_AB)} buchen wie bisher.
          </p>}>
            <p>
              <strong>Anzahlungsrechnung ohne Buchung:</strong> {b.anzahlungenOhneBuchung.join(', ')}. Gebucht
              wird ihre Zahlung, im Zahlungsstapel.
            </p>
          </Hinweiszeile>
        </div>
      )}
      {b && b.verrechnetUnbezahlt.length > 0 && (
        <div className="mt-3">
          <Hinweiszeile stufe="warn" einzelheiten={<p>
            Mit der Schlussrechnung ist die Leistung abgerechnet, die Umsatzsteuer dieser Anzahlung bucht der
            Stapel aber erst mit ihrer Zahlung. Wie die Zeit dazwischen gebucht wird, entscheidet die Kanzlei.
          </p>}>
            <p>
              <strong>Verrechnete Anzahlung nicht ganz bezahlt:</strong> {b.verrechnetUnbezahlt.join(', ')} — bitte
              der Kanzlei dazusagen.
            </p>
          </Hinweiszeile>
        </div>
      )}
      <ul className="export-dateien">
        <DateiZeile
          name="Rechnungsausgangsbuch"
          datei={invoiceCsvFilename(exportVon, exportBis)}
          zusatz={schonDort('ausgangsbuch')}
          gesperrt={e.anzahl === 0 && e.gegenbuchungen === 0 && e.korrekturen === 0}
          onLaden={() => laden('ausgangsbuch', e.csv, invoiceCsvFilename(exportVon, exportBis), 'Rechnungsausgangsbuch erzeugt')}
        />
        {/*
          DER BUCHUNGSSTAPEL STEHT NEBEN DEM JOURNAL, nicht an seiner
          Stelle. Beide beantworten verschiedene Fragen, und ein
          Betrieb ohne hinterlegten Kontenrahmen soll das Journal
          weiter bekommen, als wäre nichts gewesen.
        */}
        {b && (
            <>
              <DateiZeile
                name="Buchungsstapel für BMD"
                datei={bmdCsvFilename(exportVon, exportBis)}
                zusatz={schonDort('buchungen')}
                /* `fehlend` ist heute schon an den leeren Zeilen ablesbar —
                   die Bedingung steht trotzdem da, weil sie die Absicht
                   benennt und nicht auf eine Zusicherung von anderswo baut. */
                gesperrt={b.fehlend.length > 0 || b.zeilen.length === 0}
                onLaden={() => laden('buchungen', b.csv, bmdCsvFilename(exportVon, exportBis), `Buchungsstapel erzeugt — ${b.zeilen.length} Zeilen`)}
              />
              <InfoHint about="der Buchungsstapel">
                Soll- und Habenkonto je Vorgang, brutto mit Steuercode — so, wie BMD es
                einliest. Anzahlungen gehen auf das Konto der erhaltenen Anzahlungen ihrer
                Steuerbehandlung — ab {datumAT(ANZAHLUNG_BUCHT_MIT_ZAHLUNG_AB)} erst mit ihrer Zahlung, im
                Zahlungsstapel — und werden mit der Schlussrechnung in den Erlös umgebucht; ein Storno kommt
                als Gegenbuchung am Stornotag, eine Rechnungskorrektur an ihrem Tag. <strong>Der erste Stapel gehört vor dem
                Import von deiner Kanzlei geprüft</strong> — die Konten stehen in den
                Einstellungen und stammen von dort, nicht aus dieser App.
              </InfoHint>
              {zs && (
                <>
                  <DateiZeile
                    name="Zahlungen und Skonto für BMD"
                    datei={bmdZahlungenFilename(exportVon, exportBis)}
                    zusatz={zs.fehlend.length === 0 && zs.zeilen.length === 0 ? 'Im Zeitraum gibt es keine Zahlungen.' : schonDort('zahlungen')}
                    gesperrt={zs.fehlend.length > 0 || zs.zeilen.length === 0}
                    onLaden={() => laden('zahlungen', zs.csv, bmdZahlungenFilename(exportVon, exportBis), `Zahlungsstapel erzeugt — ${zs.zeilen.length} Zeilen`)}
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
        )}
      </ul>
      <UebergabeAbschnitt
        exportVon={exportVon} exportBis={exportBis} exportStand={exportStand} setExportStand={setExportStand}
        vorhanden={vorhanden} geladen={geladen} user={user}
        zeilen={exportZeilen} zahlungen={exportZahlungen}
      />
    </>
  );
}
