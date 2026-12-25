import type { MutableRefObject } from 'react';
import Button from '@/components/Button';
import Card from '@/components/Card';
import { FormGrid, InputField } from '@/components/Field';
import { Segmente } from '@/components/LotBausteine';
import { ErrorState } from '@/components/States';
import { todayStr } from '@/lib/time';
import type { ExportErgebnisProps } from './ExportErgebnis';
import { exportZeitraum, type ExportWahl } from './exportZeitraum';

/** Die Funktionen, die aus dem Zeitraum die Dateien machen — nachgeladen, siehe `exportDateien.ts`. */
export type ExportBau = typeof import('./exportDateien');

const ZEITRAEUME: readonly { wert: ExportWahl; text: string }[] = [
  { wert: 'vormonat', text: 'Vormonat' },
  { wert: 'monat', text: 'Dieser Monat' },
  { wert: 'quartal', text: 'Quartal' },
];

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
  setExportZahlungen,
  ...ergebnis
}: Omit<ExportErgebnisProps, 'exportZeilen'> & {
  setExportVon: (tag: string) => void;
  setExportBis: (tag: string) => void;
  exportAnfrage: MutableRefObject<number>;
  exportHolen: () => Promise<void>;
  exportLaeuft: boolean;
  setExportLaeuft: (laeuft: boolean) => void;
  exportFehler: string | null;
  setExportFehler: (fehler: null) => void;
  exportBau: ExportBau | null;
  exportZeilen: ExportErgebnisProps['exportZeilen'] | null;
  setExportZeilen: (zeilen: null) => void;
  setExportZahlungen: (zahlungen: null) => void;
}) {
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
      {exportZeilen !== null && exportBau && <exportBau.ExportErgebnis {...ergebnis} exportVon={exportVon} exportBis={exportBis} exportZeilen={exportZeilen} />}
    </Card>
  );
}
