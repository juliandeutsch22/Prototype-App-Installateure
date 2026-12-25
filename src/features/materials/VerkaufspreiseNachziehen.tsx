import { useCallback, useEffect, useState } from 'react';
import { verkaufspreiseAbweichend, verkaufspreiseNachziehen, type PreisAbweichungen } from '@/lib/db/materials';
import { euroPreis } from '@/lib/betrag';
import { prozent } from '@/lib/menge';
import { grundAus } from '@/lib/fehlerGrund';
import Angaben, { Nummer } from '@/components/Angaben';
import BottomSheet from '@/components/BottomSheet';
import Button from '@/components/Button';
import Card from '@/components/Card';
import Fensteraktionen from '@/components/Fensteraktionen';
import { List, ListRow } from '@/components/ListRow';
import { MehrAnzeigen, Segmente } from '@/components/LotBausteine';
import { EmptyState, ErrorState, SkeletonList } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * VERKAUFSPREISE FOLGEN DEM EINKAUF — AUF VORSCHLAG (M-5, Durchsicht
 * 23.11.2026).
 *
 * Ein Preisupdate des Großhändlers erneuerte nur den Einkaufspreis; die
 * Rechnung lief mit dem alten Verkaufspreis weiter. Von selbst ändert die App
 * trotzdem keinen Preis: der Verkaufspreis ist die Kalkulation des Betriebs.
 *
 * ZWEI ARTEN, ZWEI WEGE. Kalkulierte (die App hat sie aus Einkauf und Aufschlag
 * gerechnet) lassen sich gemeinsam nachziehen. Feste — von Hand gesetzt oder
 * aus der Zeit vor dem Merker — nur einzeln gewählt.
 */

const JE_SEITE = 20;

const mitVorzeichen = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${prozent(Math.abs(n), 1)}`;

/** „12 kalkulierte Verkaufspreise passen nicht mehr zum Einkauf (−10 % bis +20 %).“ */
export function abweichungText(a: Pick<PreisAbweichungen, 'gesamt' | 'vonProzent' | 'bisProzent'>): string {
  if (a.gesamt === 0) return 'Alle kalkulierten Verkaufspreise passen zu Einkauf und Aufschlag.';
  const spanne = a.vonProzent == null || a.bisProzent == null ? ''
    : a.vonProzent === a.bisProzent ? ` (${mitVorzeichen(a.vonProzent)})`
      : ` (${mitVorzeichen(a.vonProzent)} bis ${mitVorzeichen(a.bisProzent)})`;
  return a.gesamt === 1
    ? `1 kalkulierter Verkaufspreis passt nicht mehr zum Einkauf${spanne}.`
    : `${a.gesamt} kalkulierte Verkaufspreise passen nicht mehr zum Einkauf${spanne}.`;
}

const gesetztText = (n: number) => (n === 1 ? '1 Verkaufspreis nachgezogen' : `${n} Verkaufspreise nachgezogen`);

/** Das Fenster mit beiden Listen; die Vorschau steht schon da, geändert wird erst mit dem Knopf. */
export function VerkaufspreiseFenster({ open, onClose, onGesetzt }: {
  open: boolean;
  onClose: () => void;
  onGesetzt?: () => void;
}) {
  const toast = useToast();
  const [art, setArt] = useState<'kalkuliert' | 'fest'>('kalkuliert');
  const [stand, setStand] = useState<PreisAbweichungen | null>(null);
  const [gewaehlt, setGewaehlt] = useState<ReadonlySet<string>>(new Set());
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState<'mehr' | 'setzen' | null>(null);
  /** Zählt hoch, wenn neu gerechnet werden soll. */
  const [lauf, setLauf] = useState(0);
  const feste = art === 'fest';

  useEffect(() => {
    if (!open) return;
    let weg = false;
    setStand(null);
    setGewaehlt(new Set());
    verkaufspreiseAbweichend(feste, 0, JE_SEITE)
      .then((s) => { if (!weg) setStand(s); })
      .catch((e) => { if (!weg) setFehler(grundAus(e, 'Die Preise konnten nicht verglichen werden.')); });
    return () => { weg = true; };
  }, [open, feste, lauf]);

  async function mehr() {
    if (!stand) return;
    setLaeuft('mehr');
    try {
      const s = await verkaufspreiseAbweichend(feste, stand.zeilen.length, JE_SEITE);
      // Hat sich dazwischen etwas geändert, passen die Seiten nicht mehr aneinander: von vorn.
      if (s.stand !== stand.stand) setLauf((n) => n + 1);
      else setStand({ ...s, zeilen: [...stand.zeilen, ...s.zeilen] });
    } catch (e) {
      setFehler(grundAus(e, 'Die weiteren Preise konnten nicht geladen werden.'));
    } finally {
      setLaeuft(null);
    }
  }

  async function setzen() {
    if (!stand) return;
    setLaeuft('setzen');
    setFehler(null);
    try {
      const n = await verkaufspreiseNachziehen(feste ? { ids: [...gewaehlt] } : { stand: stand.stand });
      if (n === null) {
        setFehler('Inzwischen hat sich ein Preis oder der Aufschlag geändert. Die Liste ist neu gerechnet — bitte noch einmal ansehen.');
      } else {
        toast.success(gesetztText(n));
        onGesetzt?.();
      }
      setLauf((x) => x + 1);
    } catch (e) {
      setFehler(grundAus(e, 'Die Verkaufspreise konnten nicht nachgezogen werden.'));
    } finally {
      setLaeuft(null);
    }
  }

  const anzahl = feste ? gewaehlt.size : stand?.gesamt ?? 0;
  return (
    <BottomSheet open={open} onClose={onClose} label="Verkaufspreise nachziehen" titel="Verkaufspreise nachziehen" auchBreit breit>
      <div className="space-y-4">
        <Segmente
          name="Welche Verkaufspreise"
          werte={[{ wert: 'kalkuliert', text: 'Kalkuliert' }, { wert: 'fest', text: 'Fest' }]}
          wert={art}
          onChange={(w) => { setFehler(null); setArt(w); }}
        />
        <p className="text-meta text-ink-muted">
          {feste
            ? 'Von Hand gesetzt oder aus der Zeit, bevor die App es sich merkte. Nachgezogen wird nur, was du wählst; danach folgt der Preis dem Einkauf auf Vorschlag.'
            : 'Von der App aus Einkauf und Aufschlag gerechnet. Neu ist: heutiger Einkaufspreis plus gespeicherter Aufschlag.'}
        </p>
        {fehler && <ErrorState message={fehler} />}
        {!stand ? (!fehler && <SkeletonList rows={4} />) : stand.gesamt === 0 ? (
          <EmptyState>{feste ? 'Kein fester Verkaufspreis weicht vom Einkauf plus Aufschlag ab.' : abweichungText(stand)}</EmptyState>
        ) : (
          <>
            {!feste && <p className="text-fliess">{abweichungText(stand)}</p>}
            <List>
              {stand.zeilen.map((z) => {
                const angaben = <Angaben teile={[z.artikelnummer && <Nummer>{z.artikelnummer}</Nummer>, z.einheit && `je ${z.einheit}`]} />;
                const wert = <span className="font-mono">{euroPreis(z.alt)} → {euroPreis(z.neu)} ({mitVorzeichen(z.prozent)})</span>;
                return feste ? (
                  <ListRow
                    key={z.id}
                    title={
                      <label className="flex cursor-pointer items-center gap-3">
                        <input
                          type="checkbox"
                          className="checkbox"
                          checked={gewaehlt.has(z.id)}
                          aria-label={`${z.name} nachziehen`}
                          onChange={() => setGewaehlt((alt) => {
                            const n = new Set(alt);
                            if (!n.delete(z.id)) n.add(z.id);
                            return n;
                          })}
                        />
                        <span>{z.name}</span>
                      </label>
                    }
                    subtitle={angaben}
                    wert={wert}
                  />
                ) : <ListRow key={z.id} title={z.name} subtitle={angaben} wert={wert} />;
              })}
            </List>
            <MehrAnzeigen anzahl={Math.max(0, stand.gesamt - stand.zeilen.length)} laedt={laeuft === 'mehr'} onClick={() => void mehr()} />
          </>
        )}
        {!feste && !!stand?.einheitWeicht && (
          <p className="text-meta text-ink-muted">
            {stand.einheitWeicht === 1 ? '1 Artikel bleibt' : `${stand.einheitWeicht} Artikel bleiben`} außen vor: der Großhändler
            liefert in einer anderen Einheit, als der Artikel hier zählt.
          </p>
        )}
      </div>
      <Fensteraktionen
        fest
        about="Verkaufspreise"
        zweit={<Button variant="ghost" onClick={onClose}>Schließen</Button>}
        haupt={
          <Button onClick={() => void setzen()} loading={laeuft === 'setzen'} disabled={anzahl === 0 || laeuft !== null}>
            {anzahl === 0 ? 'Nachziehen' : anzahl === 1 ? '1 Preis nachziehen' : `${anzahl} Preise nachziehen`}
          </Button>
        }
      />
    </BottomSheet>
  );
}

/**
 * Der Vorschlag im Laufbericht, NACH der Übernahme: im Probelauf stehen die
 * neuen Einkaufspreise noch nicht in der Datenbank. Schweigt, wenn nichts
 * nachzuziehen ist — und wenn der Vergleich scheitert: die Übernahme ist
 * trotzdem gelungen, und der Weg steht auch in den Einstellungen.
 */
export function VerkaufspreiseHinweis() {
  const [stand, setStand] = useState<PreisAbweichungen | null>(null);
  const [offen, setOffen] = useState(false);
  const laden = useCallback(() => {
    verkaufspreiseAbweichend(false, 0, 1).then(setStand).catch(() => undefined);
  }, []);
  useEffect(laden, [laden]);
  if (!stand || (stand.gesamt === 0 && !offen)) return null;
  return (
    <Card
      title="Verkaufspreise"
      hint="Neu gerechnet aus dem heutigen Einkaufspreis und dem Aufschlag der Einstellungen. Geändert wird erst, wenn du es im Fenster bestätigst; von Hand gesetzte Preise bleiben."
    >
      <p className="text-fliess">{abweichungText(stand)}</p>
      <Button variant="secondary" className="mt-4" onClick={() => setOffen(true)}>Ansehen und nachziehen …</Button>
      <VerkaufspreiseFenster open={offen} onClose={() => setOffen(false)} onGesetzt={laden} />
    </Card>
  );
}
