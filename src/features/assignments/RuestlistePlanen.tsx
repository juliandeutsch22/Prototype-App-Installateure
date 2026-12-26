import { useEffect, useMemo, useState } from 'react';
import type { Material, RuestPosition } from '@/types';
import { katalogNachIds } from '@/lib/db/materials';
import { useKatalogSuche } from '@/features/orders/useKatalogSuche';
import { gefundenUeberText } from '@/lib/katalogTreffer';
import type { WithId } from '@/lib/db/core';
import Angaben from '@/components/Angaben';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import IconButton from '@/components/IconButton';
import { Marke, Zustand, type Stand } from '@/components/Badge';
import { InputField } from '@/components/Field';
import { List, ListRow } from '@/components/ListRow';
import Hinweiszeile from '@/components/Hinweiszeile';
import { ZahlWertFeld } from '@/components/ZahlFeld';
import { mengeFehler } from '@/lib/einheit';
import { menge as fmtMenge } from '@/lib/menge';
import { imLager } from '@/features/orders/lagerartikel';
import type { DeckungsDaten } from '@/lib/db/materialdeckung';
import { formularDeckung, type DeckungsZustand } from './materialDeckung';

/** Die Zustände der Rechnung in den fünf Zuständen der Linie (`Zustand`). */
const STAND: Record<Exclude<DeckungsZustand, 'unbekannt'>, Stand> = {
  erledigt: 'erledigt',
  laeuft: 'laeuft',
  offen: 'offen',
  achtung: 'achtung',
  fehler: 'schlecht',
};

/**
 * Die Rüstliste eines Einsatzes zusammenstellen — was in den Bus soll.
 *
 * SIE SAGT „NIMM DAS MIT", NICHT „DAS MUSS BESORGT WERDEN". Das Zweite ist
 * die Materialanforderung, und die beiden zu vermischen wäre teuer: die
 * Verwaltung bekäme eine Arbeitsliste voller Dinge, die im Regal stehen, und
 * der Lagerstand würde zweimal abgezogen. Diese Ansicht bewegt den Bestand
 * deshalb nicht — sie zeigt ihn nur an.
 *
 * WAS SIE DAFÜR ZEIGT: reicht der Bestand für die geplante Menge? Das ist die
 * Frage, die der Planer sonst erst am Einsatztag beantwortet bekommt, wenn
 * der Monteur vor einem leeren Fach steht.
 */

/** Wie eine Zeile ohne Katalogartikel gekennzeichnet wird. */
const FREI = 'frei';

/**
 * Eine neue, stabile Kennung.
 *
 * An ihr hängt der Haken „eingeladen". Wäre sie die Listenposition, rückte
 * der Haken mit, sobald jemand eine Zeile davor einfügt — und der Monteur
 * lädt die falsche Kiste ein.
 */
function neueKennung(): string {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

interface Props {
  /** Für die Suche auf dem Server über den ganzen Katalog. */
  companyId?: string;
  /** Die beim Öffnen geladenen Artikel — die Reserve, solange der Server nicht antwortet. */
  materials: WithId<Material>[];
  positionen: RuestPosition[];
  onChange: (next: RuestPosition[]) => void;
  /**
   * Fehlmenge anfordern — vorgemerkt hier, angelegt beim Speichern des
   * Einsatzes (Runde 6, M5). Ohne Angabe gibt es den Knopf nicht.
   */
  onVormerken?: (positionId: string, menge: number | null) => void;
  /** Positionen, deren Fehlmenge beim Speichern angefordert wird — mit der Menge beim Tipp. */
  vorgemerkt?: ReadonlyMap<string, unknown>;
  /**
   * Meldet eine eingetippte, aber noch nicht hinzugefügte freie Zeile oder
   * `null` — dieselbe Naht wie am Handwerksschein (`MaterialErfassen`).
   */
  onOffen?: (offen: string | null) => void;
  /** Meldet, wie viele Positionen nicht rechtzeitig gedeckt sind — das Fenster klappt danach auf (D4-C1 c). */
  onFehlt?: (anzahl: number) => void;
  /** Der Einsatztag — gegen ihn zählt ein Liefertermin. */
  datum?: string;
  /**
   * Die Eingaben der Deckungsrechnung für diese Liste (M04b): was VOR ihr im
   * Lager frei ist (andere Zusagen und Listen, die früher dran sind — die
   * eigene zählt nicht gegen sich), der Stand ihrer Anforderungen und der
   * Zulauf. `null` oder ohne Angabe: es gilt der Bestand.
   */
  deckung?: DeckungsDaten | null;
  /** Den Zustand je Position zeigen (Modul „Materialbereitschaft“). */
  zustaende?: boolean;
  /**
   * Schon eingeladene Positionen: vom Lager abgebucht und für Rechnung und
   * Retoure gezählt. Sie stehen fest, die Datenbank weist eine Änderung ab.
   */
  eingeladen?: ReadonlySet<string>;
}


export default function RuestlistePlanen({
  companyId,
  materials,
  positionen,
  onChange,
  onVormerken,
  vorgemerkt,
  onOffen,
  onFehlt,
  datum = '',
  deckung = null,
  zustaende = false,
  eingeladen,
}: Props) {
  const [suche, setSuche] = useState('');
  const [freierName, setFreierName] = useState('');

  const offen = freierName.trim() ? `„${freierName.trim()}“` : null;
  useEffect(() => {
    onOffen?.(offen);
  }, [offen, onOffen]);
  // Verschwindet das Feld (andere Baustelle, Modul aus), ist auch nichts offen.
  useEffect(() => () => onOffen?.(null), [onOffen]);

  /*
    ARTIKEL AUSSERHALB DER GELADENEN (19.10.2026): was die Suche vom Server
    bringt oder eine gespeicherte Zeile nennt, aber nicht unter den beim
    Öffnen geladenen Artikeln steht. Ohne sie fehlte einer solchen Zeile der
    Lagerstand — und mit ihm die Warnung, dass der Bestand nicht reicht.
  */
  const [dazu, setDazu] = useState<Map<string, WithId<Material>>>(new Map());
  const nachId = useMemo(
    () => new Map([...materials.map((m) => [m.id, m] as const), ...dazu]),
    [materials, dazu],
  );
  const fehlendeIds = positionen
    .map((p) => p.materialId)
    .filter((id): id is string => !!id && !nachId.has(id))
    .sort()
    .join('|');
  useEffect(() => {
    if (!companyId || !fehlendeIds) return;
    let weg = false;
    katalogNachIds(companyId, fehlendeIds.split('|'))
      .then((artikel) => {
        if (weg || artikel.length === 0) return;
        setDazu((alt) => new Map([...alt, ...artikel.map((m) => [m.id, m] as const)]));
      })
      .catch(() => undefined);
    return () => {
      weg = true;
    };
  }, [companyId, fehlendeIds]);

  /**
   * Dieselbe Suche wie bei der Retoure — Bezeichnung, Kategorie und
   * Artikelnummer, seit 19.10.2026 auf dem Server über den ganzen Katalog
   * (`useKatalogSuche`). Wer zwei Stellen im Programm bedient, soll nicht
   * zwei verschiedene Suchen lernen müssen.
   */
  const suchStand = useKatalogSuche(companyId, suche, materials);
  // DIESELBE RECHNUNG wie Woche, Tag und Monat (`materialDeckung.ts`), mit den Positionen, wie sie dastehen.
  const deckungJe = useMemo(
    () => formularDeckung(datum, positionen, deckung, (id) => nachId.get(id)),
    [datum, positionen, deckung, nachId],
  );
  const fehltAnzahl = positionen.filter((p) => !eingeladen?.has(p.id) && ['achtung', 'fehler'].includes(deckungJe.get(p.id)?.zustand ?? '')).length;
  useEffect(() => { onFehlt?.(fehltAnzahl); }, [fehltAnzahl, onFehlt]);
  // Verschwindet die Liste (andere Baustelle), fehlt auch nichts mehr.
  useEffect(() => () => onFehlt?.(0), [onFehlt]);
  // Mehr von etwas schon Eingeladenem kommt als eigene Zeile dazu.
  const drin = new Set(positionen.filter((p) => !eingeladen?.has(p.id)).map((p) => p.materialId).filter(Boolean));
  const treffer = suchStand.treffer
    // Was der Grosshändler nicht mehr führt, packt heute niemand mehr auf
    // den Wagen. Im Katalog bleibt der Artikel, hier verschwindet er.
    .filter((m) => !m.ausgelaufen)
    .filter((m) => !drin.has(m.id))
    .slice(0, 8);

  function hinzufuegen(m: WithId<Material>) {
    if (!nachId.has(m.id)) setDazu((alt) => new Map(alt).set(m.id, m));
    onChange([
      ...positionen,
      { id: neueKennung(), materialId: m.id, name: m.name, menge: 1, einheit: m.unit },
    ]);
    setSuche('');
  }

  function freiHinzufuegen() {
    const name = freierName.trim();
    if (!name) return;
    onChange([...positionen, { id: neueKennung(), name, menge: 1 }]);
    setFreierName('');
  }

  function mengeSetzen(id: string, n: number | null) {
    // Leeres Feld heisst „ich tippe gerade", nicht „null Stück" — das Feld
    // behält den Text. Gelesen wird wie überall (M15): „1,5“ ist anderthalb.
    const menge = n ?? 0;
    onChange(positionen.map((p) => (p.id === id ? { ...p, menge } : p)));
  }

  return (
    <div className="space-y-4">
      {positionen.length === 0 ? (
        <p className="text-fliess text-ink-muted">
          Noch nichts eingetragen. Der Monteur sieht am Einsatztag nur eine Liste, die hier steht.
        </p>
      ) : (
        // Zeilen mit Linien statt eines umrandeten Kastens — wie das Material am Schein.
        <ul className="divide-y divide-line border-y border-line">
          {positionen.map((p) => {
            const artikel = p.materialId ? nachId.get(p.materialId) : undefined;
            // Fehlmenge nur bei einem Katalogartikel; eine freie Zeile hat keinen Bestand.
            const fest = !!eingeladen?.has(p.id);
            const d = artikel && !fest ? deckungJe.get(p.id) : undefined;
            const da = d?.freiDavor ?? 0;
            const fehlt = d?.imLagerFehlt ?? 0;
            const offen = d?.fehlt ?? 0;
            const zustand = zustaende && !fest ? deckungJe.get(p.id) : undefined;
            return (
              <li key={p.id} className="py-3">
                {/*
                  EINE ZEILENFORM (D4-A14): links, was es ist und was im
                  Lager liegt, rechts die Menge. Vorher stand die Menge vorne
                  mit Beschriftung darüber, und jeder Name begann woanders.
                */}
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-x-2 font-normal text-ink">
                      {p.name}
                      {p.einheit && <span className="text-meta text-ink-muted">{p.einheit}</span>}
                      {!p.materialId && <Marke>{FREI}</Marke>}
                    </p>
                    {/* Abstand statt Kette (D4-P12): Bestand, Freies und Gruppe sind drei Angaben, kein Satz. */}
                    {artikel && (
                      <p className="flex flex-wrap gap-x-3 text-meta text-ink-muted">
                        {imLager(artikel) ? (
                          <>
                            <span>Lager: {fmtMenge(artikel.stock ?? 0)}</span>{' '}
                            {deckung?.fuer?.freiVor.has(artikel.id) && (
                              <span>für diese Liste frei: {fmtMenge(Math.max(da, 0))}</span>
                            )}{' '}
                          </>
                        ) : (
                          // Steht es schon im Zustand darunter, hier nicht noch einmal (D4-T7).
                          !(zustand?.nichtGefuehrt && zustand.fehlt > 0) && <><span>Nicht im Lager geführt</span>{' '}</>
                        )}
                        {artikel.category && <span>{artikel.category}</span>}
                      </p>
                    )}
                    {fest && <p className="text-meta text-ink-muted">Schon eingeladen, steht fest</p>}
                  </div>
                  {fest ? (
                    <span className="nr text-ink">{fmtMenge(p.menge)}</span>
                  ) : (
                    <>
                      <div className="ruest-menge">
                        <ZahlWertFeld
                          id={`rmenge-${p.id}`}
                          label="Menge"
                          wert={p.menge}
                          leerAls={0}
                          onWert={(n) => mengeSetzen(p.id, n)}
                        />
                      </div>
                      <IconButton
                        label={`${p.name} von der Rüstliste nehmen`}
                        tone="danger"
                        onClick={() => onChange(positionen.filter((x) => x.id !== p.id))}
                      >
                        <Icon name="papierkorb" size={22} />
                      </IconButton>
                    </>
                  )}
                </div>
                {/* Je Einheit (M27): „2,5 Stk“ fällt auf; null heisst „tippe noch“. */}
                {p.menge > 0 && mengeFehler(p.menge, p.einheit ?? artikel?.unit) && (
                  <p className="mt-1 text-meta text-danger">{mengeFehler(p.menge, p.einheit ?? artikel?.unit)}</p>
                )}

                {/*
                  DER BESTAND REICHT NICHT — und das ist eine Feststellung,
                  keine Sperre. Der Planer weiss vielleicht, dass morgen eine
                  Lieferung kommt oder das Teil schon im Bus liegt. Deshalb
                  steht hier ein ANGEBOT und keine selbsttätige Bestellung:
                  eine Schreibung in die Arbeitsliste eines anderen, auf
                  Grundlage einer Vermutung, wäre genau der Vertrauensverlust,
                  den diese App sich nicht leisten kann.
                */}
                {/* Der Zustand der Position (M04b) — gedeckt, kommt, noch nicht bestellt, fehlt. */}
                {zustand && (
                  <p className="mt-1 text-fliess">
                    {zustand.zustand === 'unbekannt' ? (
                      <span className="text-ink-muted">{zustand.text}</span>
                    ) : (
                      <Zustand stand={STAND[zustand.zustand]}>{zustand.text}</Zustand>
                    )}
                  </p>
                )}
                {(p.angefordert ?? 0) > 0 && (
                  <p className="mt-1 text-meta text-ink-muted">
                    Davon {fmtMenge(p.angefordert!)} über eine Anforderung — sie kommen über die Abholung,
                    nicht aus dem Regal.
                  </p>
                )}
                {/*
                  WAS FEHLT, STEHT EINMAL DA (D4-T7): mit dem Zustand in der
                  Zeile darüber („fehlt 2“), ohne ihn (Modul aus) als Satz.
                  Daneben nur noch, was man tun kann oder was schon läuft.
                */}
                {fehlt > 0 && !zustand && (
                  <div className="mt-2">
                    <Hinweiszeile stufe="warn">
                      <p>
                        {artikel && !imLager(artikel) ? (
                          // Ein Katalogartikel liegt nicht im Regal (M30): er muss bestellt werden.
                          <>Nicht im Lager — <strong>{fmtMenge(fehlt)}</strong> zu bestellen.</>
                        ) : (
                          <>Im Lager fehlen <strong>{fmtMenge(fehlt)}</strong>.</>
                        )}
                      </p>
                    </Hinweiszeile>
                  </div>
                )}
                {/*
                  VORGEMERKT, NICHT SOFORT ANGELEGT (Runde 6, M5): die
                  Anforderung entsteht beim Speichern, mit der Position
                  verknüpft. Vorher entstand sie auf den Tipp, noch
                  bevor es den Einsatz gab, und wusste nichts von der
                  Liste — Regal und Anforderung gaben dasselbe zweimal
                  aus. Ein zweiter Tipp legt nichts doppelt an
                  (Testbericht 30.09.2026, G14): was schon angefordert
                  ist, zählt ab.
                */}
                {fehlt > 0 && onVormerken && offen === 0 && (p.angefordert ?? 0) > 0 && (
                  <p className="mt-1 text-meta text-ink-muted">Anforderung angelegt</p>
                )}
                {/* Was das Regal nicht hat, bringt eine Bestellung für das Lager (M04b) — keine zweite Anforderung. */}
                {fehlt > 0 && offen === 0 && (p.angefordert ?? 0) === 0 && (d?.ausZulauf ?? 0) > 0 && (
                  <p className="mt-1 text-meta text-ink-muted">Kommt mit der Bestellung für das Lager</p>
                )}
                {fehlt > 0 && onVormerken && offen > 0 && (vorgemerkt?.has(p.id) ? (
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <span className="text-fliess text-ink">
                      Anforderung über {fmtMenge(offen)} wird mit dem Einsatz gespeichert.
                    </span>
                    <Button variant="ghost" onClick={() => onVormerken(p.id, null)}>
                      Doch nicht
                    </Button>
                  </div>
                ) : (
                  <Button variant="secondary" className="mt-2" onClick={() => onVormerken(p.id, offen)}>
                    Anforderung über {fmtMenge(offen)} anlegen
                  </Button>
                ))}
              </li>
            );
          })}
        </ul>
      )}

      <div>
        <InputField
          id="rsuche"
          label="Artikel aus dem Lager"
          type="search"
          placeholder="Name, Kategorie oder Art.-Nr."
          value={suche}
          onChange={(e) => setSuche(e.target.value)}
        />
        {suche.trim() !== '' && (
          <div className="mt-2">
            {/* Wie am Schein: „gibt es nicht" und „nicht erreicht" sind zwei verschiedene Auskünfte. */}
            {suchStand.ohneNetz && (
              <p className="mb-2 text-meta text-warning">
                Keine Verbindung zum Katalog — gesucht nur in den beim Öffnen geladenen Artikeln.
                Den Artikel kann es trotzdem geben.
              </p>
            )}
            {treffer.length === 0 ? (
              <p className="text-meta text-ink-muted">
                {suchStand.laeuft
                  ? 'Sucht im Katalog …'
                  : 'Kein Artikel passt zur Suche. Was nicht im Lager geführt wird, kann unten als freie Zeile dazu.'}
              </p>
            ) : (
              <List>
                {treffer.map((m) => (
                  <ListRow
                    key={m.id}
                    title={m.name}
                    subtitle={<Angaben teile={[`Lager: ${fmtMenge(m.stock ?? 0)}`, m.category, gefundenUeberText(m)]} />}
                  >
                    {/* Derselbe Petrol-Kreis wie im Katalog (C1, E89): ein Tipp legt eines hinein, die Menge steht danach in der Zeile oben. */}
                    <IconButton rund label={`${m.name} auf die Rüstliste`} onClick={() => hinzufuegen(m)}>
                      <Icon name="in-liste" size={20} />
                    </IconButton>
                  </ListRow>
                ))}
              </List>
            )}
          </div>
        )}
      </div>

      {/*
        Freie Zeilen, weil nicht alles im Katalog steht: ein Leihgerät, eine
        Handvoll Dichtungen aus dem Bestand, das Werkzeug für genau diesen
        Einsatz. Ohne sie müsste der Planer den Katalog vollschreiben, damit
        er einen Satz an den Monteur loswird.
      */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[12rem] flex-1">
          <InputField
            id="rfrei"
            label="Freie Zeile (nicht im Lager geführt)"
            placeholder="z. B. Leihgerät Kernbohrer"
            value={freierName}
            onChange={(e) => setFreierName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              // Sonst schickt die Eingabetaste das ganze Formular ab, statt
              // die Zeile anzulegen.
              e.preventDefault();
              freiHinzufuegen();
            }}
          />
        </div>
        <Button variant="secondary" onClick={freiHinzufuegen} disabled={freierName.trim() === ''}>
          Hinzufügen
        </Button>
      </div>
    </div>
  );
}
