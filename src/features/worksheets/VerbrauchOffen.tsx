import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { scheinVerbrauchOffen, type VerbrauchOffenStand } from '@/lib/db/workSheets';
import { datumAT } from '@/lib/datum';
import { menge } from '@/lib/menge';
import Angaben, { Nummer } from '@/components/Angaben';
import Card from '@/components/Card';
import Hinweiszeile from '@/components/Hinweiszeile';
import { MehrAnzeigen } from '@/components/LotBausteine';
import { List, ListRow } from '@/components/ListRow';
import { EmptyState, ErrorState, SkeletonList } from '@/components/States';
import { ZIEL } from '@/features/dashboard/start/ziele';
import { grundAus } from '@/lib/fehlerGrund';

const JE_SEITE = 20;

/**
 * VERBRAUCH OFFEN (M-6, Durchsicht 23.11.2026). Die Frage „vom Lager
 * abbuchen?“ steht im Fenster des unterschriebenen Scheins. Wer es schloss,
 * ohne zu entscheiden, oder ohne Netz unterschrieb, wurde nie mehr daran
 * erinnert, und der Bestand stimmte nicht. Hier stehen diese Scheine: dem
 * Monteur seine eigenen, dem Lager alle, die ältesten zuerst. Gebucht wird
 * nur im Schein selbst — von hier aus nichts.
 */
export function VerbrauchOffenKarte({ offen, onOeffnen, runde }: {
  /** Der Schein, der gerade im Fenster steht. */
  offen: string | null;
  onOeffnen: (id: string) => void;
  /** Eine Runde weiter heißt: neu fragen (entschieden, angekommen, aktualisiert). */
  runde: number;
}) {
  const [stand, setStand] = useState<VerbrauchOffenStand | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laedt, setLaedt] = useState(false);
  const [neu, setNeu] = useState(0);
  const geholt = useRef(0);
  geholt.current = stand?.seite.length ?? 0;
  useEffect(() => {
    let weg = false;
    setFehler(null);
    // So weit, wie schon geholt war: die Liste schrumpft nicht unter dem Finger.
    scheinVerbrauchOffen(0, Math.max(JE_SEITE, geholt.current))
      .then((s) => { if (!weg) setStand(s); })
      .catch((e) => { if (!weg) setFehler(grundAus(e, 'Die offenen Scheine konnten nicht geladen werden.')); });
    return () => { weg = true; };
  }, [runde, neu]);

  async function weiter() {
    if (!stand) return;
    setLaedt(true);
    try {
      const mehr = await scheinVerbrauchOffen(stand.seite.length, JE_SEITE);
      const schon = new Set(stand.seite.map((s) => s.id));
      setStand({ anzahl: mehr.anzahl, seite: [...stand.seite, ...mehr.seite.filter((s) => !schon.has(s.id))] });
    } catch (e) {
      setFehler(grundAus(e, 'Die weiteren Scheine konnten nicht geladen werden.'));
    } finally {
      setLaedt(false);
    }
  }

  return (
    <Card
      title="Verbrauch offen"
      anzahl={stand?.anzahl ?? null}
      hint="Unterschriebene Scheine mit Lagerartikeln, die für die Baustelle nicht ausgegeben wurden. Im Schein wird entschieden, ob sie aus dem Hauptlager oder einem Fahrzeug abgebucht werden — oder nicht, etwa weil sie beim Händler gekauft wurden. Von selbst wird nichts gebucht."
      buendig
    >
      {fehler ? (
        <div className="px-4 pb-4 pt-3"><ErrorState message={fehler} onRetry={() => setNeu((n) => n + 1)} /></div>
      ) : !stand ? (
        <div className="px-4 pb-4 pt-3"><SkeletonList rows={3} /></div>
      ) : stand.seite.length === 0 ? (
        <EmptyState>Bei allen Scheinen ist der Verbrauch entschieden.</EmptyState>
      ) : (
        <>
          <List>
            {stand.seite.map((s) => (
              <ListRow
                key={s.id}
                onOeffnen={() => onOeffnen(s.id)}
                ausgewaehlt={offen === s.id}
                pfeil
                title={s.kunde}
                nummer={s.baustelle}
                subtitle={
                  <>
                    <Angaben teile={[datumAT(s.datum), s.ersteller]} />
                    {s.artikel.map((a) => (
                      <span key={a.name} className="block text-meta text-ink-muted">
                        <Nummer>{menge(a.menge, a.einheit)}</Nummer> {a.name}
                      </span>
                    ))}
                  </>
                }
              />
            ))}
          </List>
          <MehrAnzeigen anzahl={Math.max(0, stand.anzahl - stand.seite.length)} laedt={laedt} onClick={() => void weiter()} />
        </>
      )}
    </Card>
  );
}

/**
 * Die Erinnerung über der Scheinliste, für den Monteur: hierher führt das
 * Unterschreiben ohne Netz, und sobald der Schein angekommen ist, steht die
 * Frage nach dem Verbrauch da. Kommt keine Antwort, bleibt die Zeile weg —
 * die Liste ist, wofür die Seite da ist.
 */
export function VerbrauchOffenHinweis({ runde }: { runde: number }) {
  const [anzahl, setAnzahl] = useState(0);
  useEffect(() => {
    let weg = false;
    scheinVerbrauchOffen(0, 0)
      .then((s) => { if (!weg) setAnzahl(s.anzahl); })
      .catch(() => undefined);
    return () => { weg = true; };
  }, [runde]);
  if (anzahl === 0) return null;
  return (
    <Hinweiszeile role="status">
      <p>
        <b>Bei {anzahl === 1 ? 'einem Schein' : `${anzahl} Scheinen`}</b> ist offen, woher das Material kam.{' '}
        <Link to={ZIEL.scheine('verbrauch-offen')} className="link-hinweis">Klären</Link>
      </p>
    </Hinweiszeile>
  );
}
