import { useEffect, useState } from 'react';
import { downloadCsv } from '@/features/accounting/export';
import type { WithId } from '@/lib/db/core';
import {
  exportStandLaden, exportUebergeben, exportUebergabeZuruecknehmen, type ExportStand,
} from '@/lib/db/exportUebergaben';
import type { BuchhaltungsStufe, CurrentUser, ExportUebergabe, Invoice, Zahlungseingang } from '@/types';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import { InputField } from '@/components/Field';
import InfoHint from '@/components/InfoHint';
import { List, ListRow } from '@/components/ListRow';
import { useToast } from '@/components/Toast';
import { euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import { todayStr } from '@/lib/time';
import {
  buildNachtraegeCsv, dateiName, nachtraegeFilename, nachtraegeZu, nachtragVorgang, stornoOhneBeleg, stornoSchonUebergeben,
  uebergabenIm, type ExportArt,
} from './exportUebergabe';
import { wienerTag } from './stornoBelegTag';

/**
 * Was die Kanzlei hat und was sich seither geändert hat (Durchsicht
 * 23.11.2026, G-9). Vermerkt wird auf Knopfdruck, nicht beim Laden: eine Datei
 * lädt man auch, um nachzusehen.
 */
export default function UebergabeAbschnitt({ exportVon, exportBis, exportStand, setExportStand, vorhanden, geladen, zeilen, zahlungen, buchhaltung, user }: {
  exportVon: string;
  exportBis: string;
  exportStand: ExportStand;
  setExportStand: (stand: ExportStand) => void;
  /** Die Dateien, die es für diesen Zeitraum gibt. */
  vorhanden: ExportArt[];
  /** Die hier geladenen — sie sind vorgewählt. */
  geladen: ReadonlySet<ExportArt>;
  zeilen: WithId<Invoice>[];
  zahlungen: { zahlungen: Zahlungseingang[]; rechnungen: WithId<Invoice>[] } | null;
  /** Wie der Betrieb seine Bücher führt (G-13) — danach heißt die Datei der Zahlungen. */
  buchhaltung?: BuchhaltungsStufe[];
  user: CurrentUser | null;
}) {
  const toast = useToast();
  const [wahl, setWahl] = useState<ReadonlySet<ExportArt> | null>(null);
  const [zurueck, setZurueck] = useState<WithId<ExportUebergabe> | null>(null);
  const [grund, setGrund] = useState('');
  const { uebergaben } = exportStand;
  const hier = uebergabenIm(uebergaben, exportVon, exportBis);
  const nachtraege = nachtraegeZu(exportStand.nachtraege, uebergaben, exportVon, exportBis);
  // Genau dieser Zeitraum steht schon da: derselbe Vermerk noch einmal sagte nichts Neues.
  const offen = vorhanden.filter((art) => !hier.some((u) => u.art === art && u.von === exportVon && u.bis === exportBis));
  const laeuftNoch = exportBis >= todayStr();
  // Ein Nachtrag nennt seine Rechnung; sie liegt meist im übergebenen Zeitraum, nicht in diesem.
  const [nummern, setNummern] = useState<ReadonlyMap<string, string>>(new Map());
  const fehlende = nachtraege.map((n) => n.invoiceId).filter((id) => !nummern.has(id)).sort().join(' ');
  const companyId = user?.companyId;
  useEffect(() => {
    if (!companyId || !fehlende) return;
    let weg = false;
    import('@/lib/db/invoices')
      .then((db) => db.listInvoicesByIds(companyId, [...new Set(fehlende.split(' '))]))
      .then((r) => { if (!weg) setNummern((alt) => new Map([...alt, ...r.map((i) => [i.id, i.invoiceNumber] as const)])); })
      .catch(() => undefined);
    return () => { weg = true; };
  }, [companyId, fehlende]);
  const nummerVon = (id: string) => nummern.get(id) ?? '';

  async function neuLaden() {
    if (companyId) setExportStand(await exportStandLaden(companyId));
  }

  async function vermerken() {
    const arten = vorhanden.filter((art) => wahl?.has(art));
    if (arten.length === 0) throw new Error('Bitte mindestens eine Datei wählen.');
    await exportUebergeben({
      dateien: Object.fromEntries(arten.map((art) => [
        art, art === 'zahlungen' ? [] : stornoOhneBeleg(zeilen, exportVon, exportBis, stornoSchonUebergeben(uebergaben, art)),
      ])),
      von: exportVon,
      bis: exportBis,
      zahlungen: zahlungen?.zahlungen ?? null,
    });
    setWahl(null);
    toast.success('Übergabe vermerkt');
    await neuLaden();
  }

  async function zuruecknehmen() {
    if (!zurueck) return;
    if (!grund.trim()) throw new Error('Bitte einen Grund angeben — er steht am Vermerk.');
    await exportUebergabeZuruecknehmen(zurueck.id, grund.trim());
    setZurueck(null);
    toast.success('Vermerk zurückgenommen');
    await neuLaden();
  }

  return (
    <section className="mt-4" aria-label="Übergabe an die Kanzlei">
      {nachtraege.length > 0 && (
        <>
          <p className="section-label">Nachträge zu übergebenen Zeiträumen</p>
          <List>
            {nachtraege.map((n) => {
              const z = n.neu ?? n.alt;
              return (
                <ListRow
                  key={n.id}
                  title={`${nummerVon(n.invoiceId) || 'Rechnung'}: Zahlung ${nachtragVorgang(n)}`}
                  subtitle={[
                    n.alt && n.neu ? `bisher ${euro(n.alt.betrag)} vom ${datumAT(n.alt.datum)}` : null,
                    z ? `${euro(z.betrag)} vom ${datumAT(z.datum)}, ${z.art}` : null,
                    n.grund ? `Grund: ${n.grund}` : null,
                  ].filter(Boolean).join(' — ')}
                />
              );
            })}
          </List>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => {
              downloadCsv(buildNachtraegeCsv(nachtraege, nummerVon), nachtraegeFilename(exportVon, exportBis));
              toast.success('Nachträge erzeugt');
            }}>
              Nachträge laden
            </Button>
            <InfoHint about="die Nachträge">
              Zahlungen, die in einem schon übergebenen Zeitraum erfasst, geändert oder gelöscht wurden. Sie
              stehen in keinem Stapel: Ob der übergebene Monat berichtigt oder die Korrektur im laufenden
              gebucht wird, entscheidet die Kanzlei — die Liste gehört deshalb dazu.
            </InfoHint>
          </div>
        </>
      )}
      {hier.length > 0 && (
        <>
          <p className="section-label mt-4">An die Kanzlei übergeben</p>
          <List>
            {hier.map((u) => (
              <ListRow
                key={u.id}
                title={dateiName(u.art, buchhaltung, u.von, u.bis)}
                subtitle={`${datumAT(u.von)} bis ${datumAT(u.bis)}, übergeben am ${datumAT(wienerTag(u.uebergebenAm))}${u.uebergebenVonName ? ` von ${u.uebergebenVonName}` : ''}`}
              >
                <Button
                  variant="secondary"
                  aria-label={`Vermerk ${dateiName(u.art, buchhaltung, u.von, u.bis)} vom ${datumAT(wienerTag(u.uebergebenAm))} zurücknehmen`}
                  onClick={() => { setGrund(''); setZurueck(u); }}
                >
                  Zurücknehmen …
                </Button>
              </ListRow>
            ))}
          </List>
        </>
      )}
      {offen.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button variant="secondary" disabled={laeuftNoch} onClick={() => setWahl(new Set(offen.filter((art) => geladen.has(art))))}>
            Als übergeben vermerken …
          </Button>
          <InfoHint about="die Übergabe">
            Wer die Dateien an die Kanzlei gibt, vermerkt es hier. Danach steht am Zeitraum, dass er schon
            übergeben ist, ein Storno wird nicht zweimal gebucht, und wer eine Zahlung aus diesem Zeitraum
            löscht, wird nach dem Grund gefragt — sie kommt als Nachtrag in den nächsten Export. Gesperrt wird
            nichts. Vermerken geht ab dem Tag nach dem Ende des Zeitraums.
          </InfoHint>
          {laeuftNoch && <span className="text-meta text-ink-muted">Der Zeitraum läuft noch.</span>}
        </div>
      )}
      <ConfirmDialog
        open={wahl !== null}
        title="Als übergeben vermerken?"
        message={`Welche Dateien vom ${datumAT(exportVon)} bis ${datumAT(exportBis)} hat die Kanzlei bekommen?`}
        confirmLabel="Vermerken"
        confirmTone="primary"
        gesperrt={wahl?.size === 0}
        onCancel={() => setWahl(null)}
        onConfirm={vermerken}
      >
        <div className="flex flex-col gap-2">
          {offen.map((art) => (
            <label key={art} className="flex min-h-11 items-center gap-3 text-fliess text-ink">
              <input
                type="checkbox"
                className="checkbox"
                checked={!!wahl?.has(art)}
                onChange={(ev) => setWahl((alt) => {
                  const neu = new Set(alt ?? []);
                  if (ev.target.checked) neu.add(art);
                  else neu.delete(art);
                  return neu;
                })}
              />
              {dateiName(art, buchhaltung, exportVon, exportBis)}
            </label>
          ))}
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={zurueck !== null}
        title="Vermerk zurücknehmen?"
        message={zurueck
          ? `${dateiName(zurueck.art, buchhaltung, zurueck.von, zurueck.bis)} vom ${datumAT(zurueck.von)} bis ${datumAT(zurueck.bis)} gilt dann als nicht übergeben — die Datei gehört noch einmal zur Kanzlei.`
          : undefined}
        confirmLabel="Zurücknehmen"
        confirmTone="primary"
        mitEnter
        onCancel={() => setZurueck(null)}
        onConfirm={zuruecknehmen}
      >
        <InputField
          id="uebergabe-grund" label="Grund" required pflicht maxLength={500} value={grund}
          onChange={(ev) => setGrund(ev.target.value)} placeholder="z. B. falscher Zeitraum"
        />
      </ConfirmDialog>
    </section>
  );
}
