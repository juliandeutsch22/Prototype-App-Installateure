import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Company, EinkaufPosten, Lagerort, Material, MaterialOrder } from '@/types';
import type { WithId } from '@/lib/db/core';
import {
  artikelSuchen,
  bestellungStornieren,
  geliefert,
  teillieferung,
  grosshaendlerSpeichern,
  grosshaendlerZuordnen,
  katalogFuer,
  lagerPostenAnlegen,
  lagerPostenLoeschen,
  lagerPostenZuordnen,
  lieferantenNummern,
  lieferantVorschlag,
  lieferterminSetzen,
  vonEinkaufslisteNehmen,
  type Grosshaendler,
} from '@/lib/db/einkauf';
import { bestellNummern } from '@/lib/db/bestellungen';
import VorschlagGrund from './VorschlagGrund';
import { gefundenUeberText, type MitNummer } from '@/lib/katalogTreffer';
import { localDateStr, todayStr } from '@/lib/time';
import { datumAT, datumKurz } from '@/lib/datum';
import { menge as mengeText } from '@/lib/menge';
import { postenNeuLaden } from '@/app/offenePosten';
import Card from '@/components/Card';
import Angaben, { Nummer } from '@/components/Angaben';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import IconButton from '@/components/IconButton';
import InfoHint from '@/components/InfoHint';
import ConfirmDialog from '@/components/ConfirmDialog';
import EinheitFeld from '@/components/EinheitFeld';
import { Warnung } from '@/components/Badge';
import { List, ListRow } from '@/components/ListRow';
import { InputField, SelectField, FormGrid } from '@/components/Field';
import { EmptyState, ErrorState, SkeletonList } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtMenge } from '@/lib/belegLayout';
import {
  anmerkungText,
  einkaufsliste,
  gebrauchtBisText,
  LAGER_KOMMISSION,
  lieferterminText,
  namensSchluessel,
  nichtAlleGetroffen,
  type EinkaufsGruppe,
  type Unterwegs,
} from './einkauf';
import BestellenFenster from './BestellenFenster';
import BestellungFenster from './BestellungFenster';
import BestellungenListe from './BestellungenListe';
import { zahlAlsText, zahlOder } from '@/lib/zahl';
import { TeilmengeFeld } from './Teilmenge';
import ArtikelMengeFeld from './ArtikelMengeFeld';
import { artikelMengeFehler, gebuchteMenge, mengeAusGebinden, teilwahl } from './teilmengeWahl';
import { mengeFehler } from '@/lib/einheit';
import { katalogNachIds, katalogNachNamen } from '@/lib/db/materials';
import { grundAus } from '@/lib/fehlerGrund';
import { HAUPTLAGER, ortNameVon } from './lagerorte';
import { OrtWahl } from './LagerDialoge';
import { nachbestellMenge } from './lagerartikel';
import { BearbeitenKnopf, NeuKnopf } from '@/components/Symbolknoepfe';

/**
 * Die Einkaufsliste im Reiter „Einkauf" der Anforderungen.
 *
 * Oben je Grosshändler, was zu bestellen ist — zusammengefasst, mit der einen
 * Handlung „Bestellen …“ (M-9: sie legt den Beleg an). Darunter, was
 * bestellt ist und noch nicht da, je Bestellung unter ihrer Nummer; „Geliefert" bucht die Ware ins Lager und
 * macht die Anforderung abholbereit — Kommissionsware (ein Artikel, den das
 * Lager nicht führt) geht dabei nicht in den Bestand (M6). Ganz unten die Grosshändler selbst:
 * ohne Bestelladresse keine E-Mail.
 *
 * Ganz oben setzt das Büro eigenes Material auf die Liste — etwa um das
 * Lager aufzufüllen. Es steht mit „Lager" als Kommission neben den
 * Anforderungen und geht beim Eintreffen ins Lager.
 */

/** Was „Nachbestellen“ im Lager mitgibt: der Artikel und, was davon frei ist. */
export interface Nachbestellung { id: string; frei: number | null }

/** Baustellen als Stempel, „Lager“ als Wort — ohne „Kommission“ davor: das sagt schon die Stelle (D3-T16). */
const wofuer = (kommissionen: readonly string[]): ReactNode[] =>
  kommissionen.map((k) => (k === LAGER_KOMMISSION ? k : <Nummer key={k}>{k}</Nummer>));

const ueberfaellig = (o: Unterwegs) => !!o.liefertermin && o.liefertermin < todayStr();

/** Der Termin einer bestellten Zeile — überschritten mit Zeichen, nicht nur als Wort (D3-16). */
function terminAngaben(o: Unterwegs): ReactNode[] {
  const text = lieferterminText(o.liefertermin);
  const gebraucht = gebrauchtBisText(o.gebrauchtBis);
  if (!ueberfaellig(o)) return [gebraucht, text];
  // Vor einem Warnzeichen steht kein Punkt: es trennt selbst, und umgebrochen hing der Punkt am Ende der Zeile davor.
  return [<span key="termin" className="inline-flex flex-wrap items-center gap-x-3">{gebraucht && <span>{gebraucht}</span>}<Warnung stufe="dringend">{text}</Warnung></span>];
}

/**
 * Was bestellt ist, je Bestellung (M-9) — was ohne Beleg bestellt wurde, in
 * einem Abschnitt für sich. Überfälliges zuerst, in der Bestellung wie unter
 * den Bestellungen; sonst bleibt die Reihenfolge der Liste.
 */
function jeBestellung(unterwegs: readonly Unterwegs[]): { bestellungId: string | null; zeilen: Unterwegs[] }[] {
  const je = new Map<string | null, Unterwegs[]>();
  for (const o of unterwegs) {
    const k = o.bestellungId ?? null;
    je.set(k, [...(je.get(k) ?? []), o]);
  }
  const zuerst = (faellig: boolean) => (faellig ? 0 : 1);
  return [...je]
    .map(([bestellungId, zeilen]) => ({ bestellungId, zeilen: [...zeilen].sort((a, b) => zuerst(ueberfaellig(a)) - zuerst(ueberfaellig(b))) }))
    .sort((a, b) => zuerst(ueberfaellig(a.zeilen[0])) - zuerst(ueberfaellig(b.zeilen[0])));
}

/** Lagerposten tragen oft gar keine Angabe — dann gibt es auch die Zeile nicht. */
const begleit = (teile: ReactNode[]) => (teile.some(Boolean) ? <Angaben teile={teile} /> : undefined);

export default function Einkaufsliste({
  company,
  meinUid,
  meinName,
  anforderungen,
  lagerPosten,
  grosshaendler,
  onGrosshaendlerGeaendert,
  onLagerGeaendert,
  onVeraltet,
  orte,
  grundZeigen = false,
  ladeStand = 'bereit',
  nachbestellen,
  postenFehlen = false,
  onNachbestellt,
}: {
  company: Company;
  meinUid: string;
  meinName: string;
  anforderungen: WithId<MaterialOrder>[];
  /** Die offenen eigenen Posten des Büros. */
  lagerPosten: WithId<EinkaufPosten>[];
  grosshaendler: WithId<Grosshaendler>[];
  onGrosshaendlerGeaendert: () => void;
  /** Eigene Posten haben sich geändert — neu laden. */
  onLagerGeaendert: () => void;
  /** Eine Aktion traf einen veralteten Stand — die Anforderungen neu holen (R7-M3). */
  onVeraltet: () => void;
  /**
   * Die Lagerorte (M04a): mit weiteren Orten wählt das Büro, wohin
   * „Geliefert“ bucht. Ohne sie ins Hauptlager, wie bisher.
   */
  orte?: { alle: readonly Lagerort[]; wahl: readonly Lagerort[] };
  /**
   * Den Grund des Großhändler-Vorschlags zeigen (M03a, E03) — nur für wen
   * Einkaufspreise sehen darf und mit Modul „Lieferantenvergleich“.
   */
  grundZeigen?: boolean;
  /**
   * Wie weit die Listen darüber geladen sind (V10, 13.11.2026): solange sie
   * laden oder nach einem Fehler ist „Nichts auf der Einkaufsliste“ keine
   * Auskunft. Die Fehler selbst stehen darüber (AdminOrdersView).
   */
  ladeStand?: 'laedt' | 'teilweise' | 'fehler' | 'bereit';
  /** „Nachbestellen“ am Artikel im Lager (D3-C13): dieser Artikel soll gleich im Formular stehen. */
  nachbestellen?: Nachbestellung;
  /** Die eigenen Posten ließen sich nicht laden — was schon bestellt ist, weiß die Liste dann nicht. */
  postenFehlen?: boolean;
  /** Er steht dort — die Adresse braucht ihn nicht mehr. */
  onNachbestellt?: () => void;
}) {
  const toast = useToast();
  const [katalog, setKatalog] = useState<Map<string, Pick<Material, 'articleNumber' | 'unit' | 'verpackungseinheit'>>>(new Map());
  /** Die Nummer je Artikel und Großhändler (M03a) — bestellt wird mit der des Großhändlers. */
  const [nummern, setNummern] = useState<Map<string, string>>(new Map());
  /**
   * Für welche Artikel Katalog und Nummern schon gefragt sind. Vorher lässt sich
   * nicht bestellen: der Beleg hält fest, was dasteht, und die Artikelnummer
   * käme nie mehr nach.
   */
  const [gefragt, setGefragt] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState<string | null>(null);
  /**
   * Bei wem gerade bestellt wird. Das Fenster bleibt nach dem Schließen
   * bestehen, damit ein angefangener Lieferort beim nächsten Öffnen noch dasteht.
   */
  const [bestellen, setBestellen] = useState<{ supplierId: string; offen: boolean } | null>(null);
  /** Die Bestellung, deren Beleg offen ist. */
  const [beleg, setBeleg] = useState<string | null>(null);
  /** Steigt mit jeder Änderung — die Liste der Bestellungen lädt dann neu. */
  const [stand, setStand] = useState(0);
  const [dazusetzen, setDazusetzen] = useState(false);
  /** Die bestellte Zeile, deren Liefertermin gerade geändert wird. */
  const [terminFuer, setTerminFuer] = useState<Unterwegs | null>(null);
  const [terminNeu, setTerminNeu] = useState('');
  /*
    DIE LIEFERUNG IN EINEM DIALOG (M4, 16.11.2026): Menge und Lieferschein-Nr.
    Weniger als bestellt bucht den Teil, der Rest bleibt bestellt. Vorher war
    „Geliefert“ alles oder nichts, und die Lieferschein-Nr. kannte nur der
    Wareneingang im Lager — ein zweiter Weg für dieselbe Lieferung.
  */
  /*
    `artikelMenge` (M-4, N-M-1): trägt ein Posten eine andere Einheit als sein
    Artikel („2 Pkg“ am Artikel in Stk), ist seine Zahl keine Menge des
    Artikels — gefragt wird, wie viel in der Einheit des Artikels kam. `null`:
    noch nichts eingetragen; dann steht der Vorschlag aus der
    Verpackungseinheit im Feld und zieht mit der Teilmenge mit.
  */
  const [lieferung, setLieferung] = useState<{ o: Unterwegs; menge: string; schein: string; artikelMenge: string | null } | null>(null);
  /** „Alles geliefert“ einer Gruppe — mit einer Lieferschein-Nr. für alle; `mengen` wie oben je abweichendem Posten. */
  const [alleLieferung, setAlleLieferung] = useState<{ g: EinkaufsGruppe; schein: string; mengen: Record<string, string> } | null>(null);
  /** Bestellung stornieren (M4) — nur mit Grund; er steht danach im Verlauf. */
  const [storno, setStorno] = useState<{ o: Unterwegs; grund: string } | null>(null);
  const [lieferOrt, setLieferOrt] = useState(HAUPTLAGER);
  const zielOrt = orte?.wahl.some((o) => o.id === lieferOrt) ? lieferOrt : HAUPTLAGER;
  /** Wohin „Geliefert“ gebucht hat — für die Meldung. */
  const imLager = zielOrt ? `— ${ortNameVon(orte?.alle ?? [], zielOrt)}` : '— im Lager';

  const materialIds = useMemo(
    () =>
      [
        ...new Set(
          [...anforderungen.map((o) => o.materialId), ...lagerPosten.map((p) => p.materialId ?? '')].filter(
            Boolean,
          ),
        ),
      ]
        .sort()
        .join('|'),
    [anforderungen, lagerPosten],
  );
  useEffect(() => {
    let weg = false;
    const ids = materialIds ? materialIds.split('|') : [];
    const artikel = katalogFuer(company.id, ids)
      .then((k) => {
        if (!weg) setKatalog(k);
      })
      // Ohne Katalog stehen Name und Menge trotzdem da — nur ohne Art.-Nr.
      .catch(() => undefined);
    const jeHaendler = lieferantenNummern(company.id, ids)
      .then((n) => {
        if (!weg) setNummern(n);
      })
      // Ohne sie steht die Artikelnummer des Stamms, wie bisher.
      .catch(() => undefined);
    void Promise.all([artikel, jeHaendler]).then(() => { if (!weg) setGefragt(materialIds); });
    return () => {
      weg = true;
    };
  }, [company.id, materialIds]);

  /*
    FREIE POSTEN MIT DEM NAMEN EINES ARTIKELS (N-M-1): „Geliefert“ bucht sie
    über den Namen in diesen Artikel (`app.katalogeintrag`: genau ein Artikel
    dieses Namens, ohne Rücksicht auf Groß- und Kleinschreibung). Damit der
    Dialog bei abweichender Einheit vorher fragen kann, schlägt die Liste
    dieselben Namen nach. Scheitert das, fragt die Datenbank beim Buchen.
  */
  const freieNamen = useMemo(
    () => [...new Set(lagerPosten.filter((p) => !p.materialId && p.bestelltAm && p.einheit).map((p) => p.materialName.trim()))]
      .sort().join(NAMEN_TRENNER),
    [lagerPosten],
  );
  const [nachNamen, setNachNamen] = useState<Map<string, Pick<Material, 'unit' | 'verpackungseinheit'>>>(new Map());
  useEffect(() => {
    let weg = false;
    const namen = freieNamen ? freieNamen.split(NAMEN_TRENNER) : [];
    if (namen.length === 0) {
      setNachNamen(new Map());
      return;
    }
    const gesucht = new Set(namen.map(namensSchluessel));
    void katalogNachNamen(company.id, namen)
      .then((treffer) => {
        if (weg) return;
        const je = new Map<string, Material[]>();
        for (const m of treffer) {
          const k = namensSchluessel(m.name);
          if (gesucht.has(k)) je.set(k, [...(je.get(k) ?? []), m]);
        }
        setNachNamen(new Map([...je].filter(([, ms]) => ms.length === 1).map(([k, [m]]) => [k, { unit: m.unit, verpackungseinheit: m.verpackungseinheit }])));
      })
      .catch(() => undefined);
    return () => {
      weg = true;
    };
  }, [company.id, freieNamen]);

  const gruppen = useMemo(
    () => einkaufsliste(anforderungen, katalog, lagerPosten, nummern, nachNamen),
    [anforderungen, katalog, lagerPosten, nummern, nachNamen],
  );
  const nachId = useMemo(() => new Map(grosshaendler.map((g) => [g.id, g])), [grosshaendler]);

  /** Die Nummern der Bestellungen, die noch unterwegs sind. Ohne sie steht das Datum da. */
  const belegIds = useMemo(
    () => [...new Set(gruppen.flatMap((g) => g.unterwegs.map((o) => o.bestellungId ?? '')).filter(Boolean))].sort().join('|'),
    [gruppen],
  );
  const [belegNummern, setBelegNummern] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (!belegIds) return;
    let weg = false;
    void bestellNummern(company.id, belegIds.split('|'))
      .then((n) => { if (!weg) setBelegNummern(n); })
      .catch(() => undefined);
    return () => { weg = true; };
  }, [company.id, belegIds]);

  const bestellGruppe = bestellen ? gruppen.find((g) => g.supplierId === bestellen.supplierId && g.zuBestellen.length > 0) : undefined;
  const bestellHaendler = bestellen ? nachId.get(bestellen.supplierId) : undefined;

  /** Etwas an den Zeilen hat sich geändert: Zähler, eigene Posten und Bestellungen neu. */
  function neuGelesen() {
    void postenNeuLaden();
    onLagerGeaendert();
    setStand((n) => n + 1);
  }

  /** `was` gibt einen Satz zurück, wenn es nicht alles traf (`nichtAlleGetroffen`). */
  async function tun(schluessel: string, was: () => Promise<string | undefined | void>, erfolg: string) {
    setLaeuft(schluessel);
    setFehler(null);
    try {
      const hinweis = await was();
      // „Zurück von der Liste" macht eine Anforderung wieder offen — der
      // Zähler am Menü soll das gleich wissen, nicht erst beim nächsten Laden.
      // Die eigenen Posten kommen nicht über das Live-Abo der Anforderungen.
      neuGelesen();
      if (hinweis) {
        toast.info(hinweis);
        onVeraltet();
      } else {
        toast.success(erfolg);
      }
    } catch (e) {
      setFehler(grundAus(e, 'Das hat nicht geklappt.'));
    } finally {
      setLaeuft(null);
    }
  }

  return (
    <div className="space-y-6">
      {fehler && <ErrorState message={fehler} />}

      <LagerPostenFormular
        grundZeigen={grundZeigen}
        companyId={company.id}
        meinUid={meinUid}
        meinName={meinName}
        grosshaendler={grosshaendler}
        onAngelegt={onLagerGeaendert}
        offen={dazusetzen}
        setOffen={setDazusetzen}
        nachbestellen={nachbestellen}
        posten={postenFehlen ? null : lagerPosten}
        onNachbestellt={onNachbestellt}
      />

      {orte && orte.wahl.length > 0 && gruppen.some((g) => g.unterwegs.length > 0) && (
        <OrtWahl
          id="geliefert-ort"
          label="„Geliefert“ bucht in"
          alle={orte.alle}
          wahl={orte.wahl}
          wert={zielOrt}
          onChange={setLieferOrt}
        />
      )}

      {gruppen.length === 0 ? (
        ladeStand === 'fehler' ? null : (
        <Card title="Einkaufsliste">
          {ladeStand === 'laedt' ? (
            <SkeletonList rows={3} />
          ) : ladeStand === 'teilweise' ? (
            <p className="text-fliess text-ink-muted">Im Geladenen steht nichts auf der Einkaufsliste — ein Teil fehlt, siehe oben.</p>
          ) : (
          <EmptyState
            action={!dazusetzen && (
              <Button variant="secondary" onClick={() => {
                setDazusetzen(true);
                // Das Formular steht darüber: dorthin, statt es suchen zu lassen.
                requestAnimationFrame(() => document.getElementById('lp-artikel')?.focus());
              }}>
                Material dazusetzen
              </Button>
            )}
          >
            Nichts auf der Einkaufsliste. Fehlt ein Artikel im Lager, bei der Anforderung auf
            „Nicht auf Lager“ tippen — oder Material dazusetzen.
          </EmptyState>
          )}
        </Card>
        )
      ) : (
        gruppen.map((g) => {
          const h = g.supplierId ? nachId.get(g.supplierId) : undefined;
          // Ohne Großhändler steht in jeder Zeile die Auswahl, wohin sie gehört.
          const mitAuswahl = !g.supplierId && grosshaendler.length > 0;
          const titel = g.supplierId ? h?.name ?? 'Unbekannter Großhändler' : 'Ohne Großhändler';
          return (
            <Card key={g.supplierId ?? 'ohne'} title={titel}>
              {h?.customerNumber && (
                <p className="mb-2 text-meta text-ink-muted">Kundennummer {h.customerNumber}</p>
              )}
              {g.zuBestellen.length > 0 && (
                <>
                  <h3 className="section-label mb-1">Zu bestellen</h3>
                  <List>
                    {g.zuBestellen.map((z) => (
                      <ListRow
                        key={z.schluessel}
                        title={z.bezeichnung}
                        // Rechts die Menge (D3-P8). Wo dort noch die Auswahl steht, zuerst unter dem Namen wie bei Bestelltem —
                        // sonst drückt sie am Tablet Auswahl und Papierkorb in zwei Reihen. Nie als Stempel: der gehört Nummern.
                        wert={mitAuswahl ? undefined : mengeText(z.menge, z.einheit)}
                        subtitle={
                          // Die Anmerkung schon hier, nicht erst nach „bestellt“ (G21): sie geht mit hinaus.
                          begleit([
                            mitAuswahl && <Nummer key="menge">{mengeText(z.menge, z.einheit)}</Nummer>,
                            z.artikelnummer && <span key="nr">Art.-Nr. <Nummer>{z.artikelnummer}</Nummer></span>,
                            ...wofuer(z.kommissionen), gebrauchtBisText(z.gebrauchtBis), anmerkungText(z),
                            // M4: warum die Zeile wieder hier steht.
                            ...(z.stornos ?? [])])
                        }
                      >
                        {mitAuswahl && (
                          // Am Handy nimmt die Auswahl, was der Papierkorb übrig lässt — er stand sonst allein in einer Reihe.
                          <div className="min-w-0 flex-[1_1_10rem] md:w-72 md:flex-none">
                          <SelectField
                            id={`zuordnen-${z.schluessel}`}
                            label=""
                            aria-label={`Großhändler für ${z.bezeichnung}`}
                            className="py-1"
                            value=""
                            disabled={laeuft !== null}
                            onChange={(e) => {
                              const ziel = e.target.value;
                              if (!ziel) return;
                              void tun(
                                z.schluessel,
                                async () => {
                                  const getroffen =
                                    (await grosshaendlerZuordnen(z.anforderungen, ziel)) +
                                    (await lagerPostenZuordnen(z.posten, ziel));
                                  return nichtAlleGetroffen(
                                    getroffen,
                                    z.anforderungen.length + z.posten.length,
                                    'Inzwischen von jemand anderem zugeordnet',
                                    (rest) => `Großhändler zugeordnet — ${rest} hatte inzwischen schon einen.`,
                                  );
                                },
                                'Großhändler zugeordnet',
                              );
                            }}
                          >
                            <option value="">Großhändler wählen</option>
                            {grosshaendler.map((x) => (
                              <option key={x.id} value={x.id}>{x.name}</option>
                            ))}
                          </SelectField>
                          </div>
                        )}
                        <IconButton
                          label={`${z.bezeichnung} von der Einkaufsliste nehmen`}
                          tone="danger"
                          onClick={() =>
                            void tun(
                              z.schluessel,
                              async () => {
                                let getroffen = 0;
                                for (const id of z.anforderungen) if (await vonEinkaufslisteNehmen(id)) getroffen += 1;
                                getroffen += await lagerPostenLoeschen(z.posten);
                                return nichtAlleGetroffen(
                                  getroffen,
                                  z.anforderungen.length + z.posten.length,
                                  'Inzwischen von jemand anderem bestellt oder von der Liste genommen',
                                  (rest) => `Von der Liste genommen — ${rest} hatte inzwischen jemand anderes bestellt oder schon genommen.`,
                                );
                              },
                              z.anforderungen.length > 0
                                ? 'Von der Liste genommen — Anforderungen wieder offen'
                                : 'Von der Einkaufsliste genommen',
                            )
                          }
                        >
                          <Icon name="papierkorb" size={22} />
                        </IconButton>
                      </ListRow>
                    ))}
                  </List>

                  {g.supplierId ? (
                    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                      <Button
                        variant="secondary"
                        disabled={laeuft !== null || !h || gefragt !== materialIds}
                        onClick={() => setBestellen({ supplierId: g.supplierId!, offen: true })}
                      >
                        Bestellen …
                      </Button>
                      {h && !h.bestellEmail && (
                        <span className="text-meta text-ink-muted">
                          Keine Bestelladresse — unten beim Großhändler eintragen.
                        </span>
                      )}
                    </div>
                  ) : (
                    <p className="mt-3 text-fliess text-ink-muted">
                      {grosshaendler.length === 0
                        ? 'Noch kein Großhändler angelegt — unten anlegen, dann hier zuordnen.'
                        : 'Erst einem Großhändler zuordnen, dann lässt sich bestellen.'}
                    </p>
                  )}
                </>
              )}

              {g.unterwegs.length > 0 && (
                <div className={g.zuBestellen.length > 0 ? 'mt-5' : ''}>
                  <h3 className="section-label mb-1 flex items-center justify-between">
                    <span>Bestellt — noch nicht da</span>
                    {g.unterwegs.length > 1 && (
                      <Button
                        variant="ghost"
                        loading={laeuft === `alle-${g.supplierId}`}
                        onClick={() => setAlleLieferung({ g, schein: '', mengen: {} })}
                      >
                        Alles geliefert …
                      </Button>
                    )}
                  </h3>
                  {jeBestellung(g.unterwegs).map((b) => (
                    <div key={b.bestellungId ?? 'ohne'}>
                      {b.bestellungId && (
                        <p className="text-meta text-ink-muted">
                          <button
                            type="button"
                            className="link min-h-touch"
                            onClick={() => setBeleg(b.bestellungId)}
                          >
                            Bestellung <Nummer>{belegNummern.get(b.bestellungId) ?? ''}</Nummer>
                          </button>
                          {b.zeilen[0].bestelltAm ? ` vom ${datumKurz(localDateStr(new Date(b.zeilen[0].bestelltAm)))}` : ''}
                        </p>
                      )}
                      <List>
                        {b.zeilen.map((o) => (
                          <ListRow
                            key={o.id}
                            title={o.bezeichnung}
                            subtitle={<Angaben teile={[
                              <Nummer key="menge">{mengeText(o.menge, o.einheit)}</Nummer>,
                              ...(o.art === 'lager' ? ['fürs Lager', o.notiz] : [o.kommission && wofuer([o.kommission])[0], o.wer]),
                              !b.bestellungId && o.bestelltAm ? `bestellt ${datumKurz(localDateStr(new Date(o.bestelltAm)))}` : '',
                              ...terminAngaben(o),
                            ]} />}
                          >
                            <Button
                              variant="ghost"
                              disabled={laeuft !== null}
                              onClick={() => {
                                setTerminNeu(o.liefertermin ?? '');
                                setTerminFuer(o);
                              }}
                            >
                              {o.liefertermin ? 'Termin ändern' : 'Termin'}
                            </Button>
                            <Button
                              variant="ghost"
                              disabled={laeuft !== null}
                              onClick={() => setStorno({ o, grund: '' })}
                            >
                              Stornieren …
                            </Button>
                            <Button
                              variant="secondary"
                              loading={laeuft === o.id}
                              onClick={() => setLieferung({ o, menge: zahlAlsText(o.menge), schein: '', artikelMenge: null })}
                            >
                              Geliefert …
                            </Button>
                          </ListRow>
                        ))}
                      </List>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          );
        })
      )}

      <GrosshaendlerPflege
        companyId={company.id}
        grosshaendler={grosshaendler}
        onGeaendert={onGrosshaendlerGeaendert}
      />

      <BestellungenListe stand={stand} onOeffnen={setBeleg} />

      {bestellen && bestellHaendler && (
        <BestellenFenster
          key={bestellen.supplierId}
          open={bestellen.offen && !!bestellGruppe}
          company={company}
          meinName={meinName}
          gruppe={bestellGruppe ?? { supplierId: bestellen.supplierId, zuBestellen: [], unterwegs: [] }}
          haendler={bestellHaendler}
          onSchliessen={() => setBestellen({ ...bestellen, offen: false })}
          onBestellt={(id) => {
            setBestellen({ ...bestellen, offen: false });
            neuGelesen();
            if (id) setBeleg(id);
          }}
          onHinweis={(text) => {
            toast.info(text);
            neuGelesen();
            onVeraltet();
          }}
        />
      )}
      <BestellungFenster id={beleg} company={company} onSchliessen={() => setBeleg(null)} onGeaendert={neuGelesen} />

      <ConfirmDialog
        open={!!lieferung}
        title="Lieferung buchen"
        confirmLabel="Geliefert"
        confirmTone="primary"
        message={lieferung
          ? `${mengeText(lieferung.o.menge, lieferung.o.einheit)} ${lieferung.o.bezeichnung} — ${
            lieferung.o.art === 'lager' ? 'geht ins Lager' : 'die Anforderung wird abholbereit'}. Das ist der Wareneingang — im Lager nicht noch einmal einbuchen.`
          : ''}
        gesperrt={!lieferung || teilwahl(lieferung.menge, lieferung.o.menge).art === 'fehler'
          || (!!lieferung.o.artikelEinheit && artikelMengeFehler(mengeInsLager(lieferung.o, lieferung.artikelMenge, lieferung.menge), lieferung.o.artikelEinheit) !== null)}
        onCancel={() => setLieferung(null)}
        onConfirm={async () => {
          const f = lieferung;
          setLieferung(null);
          if (!f) return;
          const w = teilwahl(f.menge, f.o.menge);
          if (w.art === 'fehler') return;
          const menge = w.art === 'teil' ? w.menge : f.o.menge;
          const ort = zielOrt || undefined;
          await tun(
            f.o.id,
            async () => ((await (f.o.artikelEinheit
              ? teillieferung(f.o.id, menge, f.o.menge, f.schein, ort, zahlOder(mengeInsLager(f.o, f.artikelMenge, f.menge), NaN))
              : teillieferung(f.o.id, menge, f.o.menge, f.schein, ort)))
              ? undefined
              : 'Inzwischen schon gebucht oder geändert — die Liste zeigt jetzt den neuen Stand.'),
            w.art === 'teil'
              ? `${mengeText(menge, f.o.einheit)} ${f.o.bezeichnung} geliefert — der Rest bleibt bestellt`
              : f.o.art === 'lager'
                ? `${f.o.bezeichnung} ist da ${imLager}`
                : `${f.o.bezeichnung} ist da — abholbereit`,
          );
        }}
      >
        {lieferung && (
          <div className="space-y-3">
            <TeilmengeFeld
              id="lieferung-menge"
              label="Geliefert"
              wert={lieferung.menge}
              angefordert={lieferung.o.menge}
              einheit={lieferung.o.einheit}
              rest="bleibt bestellt"
              onChange={(menge) => setLieferung({ ...lieferung, menge })}
            />
            {lieferung.o.artikelEinheit && (
              <ArtikelMengeFeld
                id="lieferung-artikelmenge"
                einheit={lieferung.o.artikelEinheit}
                label={`Ins Lager in ${lieferung.o.artikelEinheit}`}
                satz={bestelltSatz(lieferung.o)}
                packung={vorgeschlagen(lieferung.o, lieferung.artikelMenge, lieferung.menge)}
                wert={mengeInsLager(lieferung.o, lieferung.artikelMenge, lieferung.menge)}
                onChange={(artikelMenge) => setLieferung({ ...lieferung, artikelMenge })}
              />
            )}
            <InputField
              id="lieferung-schein"
              label="Lieferschein-Nr. (freiwillig)"
              value={lieferung.schein}
              onChange={(e) => setLieferung({ ...lieferung, schein: e.target.value })}
            />
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!alleLieferung}
        title="Alles geliefert?"
        confirmLabel="Alles geliefert"
        confirmTone="primary"
        message={alleLieferung
          ? `${alleLieferung.g.unterwegs.length} bestellte Zeilen werden als vollständig geliefert gebucht. Fehlt etwas, die Zeile einzeln mit „Geliefert …“ und der gelieferten Menge buchen.`
          : ''}
        gesperrt={!!alleLieferung && alleLieferung.g.unterwegs.some((o) =>
          !!o.artikelEinheit && artikelMengeFehler(mengeInsLager(o, alleLieferung.mengen[o.id]), o.artikelEinheit) !== null)}
        onCancel={() => setAlleLieferung(null)}
        onConfirm={async () => {
          const f = alleLieferung;
          setAlleLieferung(null);
          if (!f) return;
          const ids = f.g.unterwegs.map((o) => o.id);
          // M-4: nur die abweichenden Posten tragen eine Menge in der Einheit ihres Artikels.
          const mengen = Object.fromEntries(f.g.unterwegs
            .filter((o) => o.artikelEinheit)
            .map((o) => [o.id, zahlOder(mengeInsLager(o, f.mengen[o.id]), NaN)]));
          const ort = zielOrt || undefined;
          await tun(
            `alle-${f.g.supplierId}`,
            async () =>
              nichtAlleGetroffen(
                await (Object.keys(mengen).length > 0 ? geliefert(ids, ort, f.schein, mengen) : geliefert(ids, ort, f.schein)),
                ids.length,
                'Inzwischen von jemand anderem als geliefert gebucht',
                (rest) => `Geliefert gebucht — ${rest} hatte inzwischen jemand anderes gebucht.`,
              ),
            `Alles geliefert ${imLager}, Anforderungen abholbereit`,
          );
        }}
      >
        {alleLieferung && (
          <div className="space-y-3">
            {alleLieferung.g.unterwegs.filter((o) => o.artikelEinheit).map((o) => (
              <ArtikelMengeFeld
                key={o.id}
                id={`alle-artikelmenge-${o.id}`}
                einheit={o.artikelEinheit!}
                label={`Ins Lager in ${o.artikelEinheit}`}
                satz={bestelltSatz(o, true)}
                packung={vorgeschlagen(o, alleLieferung.mengen[o.id])}
                wert={mengeInsLager(o, alleLieferung.mengen[o.id])}
                onChange={(wert) => setAlleLieferung({ ...alleLieferung, mengen: { ...alleLieferung.mengen, [o.id]: wert } })}
              />
            ))}
            <InputField
              id="alle-lieferung-schein"
              label="Lieferschein-Nr. (freiwillig)"
              value={alleLieferung.schein}
              onChange={(e) => setAlleLieferung({ ...alleLieferung, schein: e.target.value })}
            />
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!storno}
        title="Bestellung stornieren?"
        confirmLabel="Stornieren"
        message={storno
          ? `${mengeText(storno.o.menge, storno.o.einheit)} ${storno.o.bezeichnung} kommt nicht. `
            + 'Die Zeile steht danach wieder unter „Zu bestellen“ — dort neu bestellen oder von der Liste nehmen. Der Grund steht im Verlauf.'
          : ''}
        gesperrt={!storno || storno.grund.trim() === ''}
        onCancel={() => setStorno(null)}
        onConfirm={async () => {
          const f = storno;
          setStorno(null);
          if (!f) return;
          await tun(
            `storno-${f.o.id}`,
            async () => ((await bestellungStornieren([f.o.id], f.grund)) > 0
              ? undefined
              : 'Inzwischen geliefert oder schon storniert'),
            'Bestellung storniert — wieder unter „Zu bestellen“',
          );
        }}
      >
        {storno && (
          <InputField
            id="storno-grund"
            label="Grund"
            placeholder="z. B. Großhändler kann nicht liefern"
            value={storno.grund}
            onChange={(e) => setStorno({ ...storno, grund: e.target.value })}
          />
        )}
      </ConfirmDialog>

      {/*
        DER LIEFERTERMIN (Nachtest 01.10.2026, Paket B): woran die Startseite
        der Verwaltung „bestellt und überfällig“ und „Lieferung heute“
        erkennt. Leer gespeichert nimmt ihn zurück.
      */}
      <ConfirmDialog
        open={!!terminFuer}
        title="Erwarteter Liefertermin"
        confirmLabel="Speichern"
        confirmTone="primary"
        message={terminFuer ? `${mengeText(terminFuer.menge, terminFuer.einheit)} ${terminFuer.bezeichnung}` : ''}
        onCancel={() => setTerminFuer(null)}
        onConfirm={async () => {
          const o = terminFuer;
          setTerminFuer(null);
          if (!o) return;
          await tun(
            `termin-${o.id}`,
            () => lieferterminSetzen(
              o.art === 'anforderung' ? [o.id] : [],
              o.art === 'lager' ? [o.id] : [],
              terminNeu || null,
            ),
            terminNeu ? `Liefertermin ${datumAT(terminNeu)} eingetragen` : 'Liefertermin entfernt',
          );
        }}
      >
        <InputField
          id="einkauf-liefertermin-aendern"
          label="Liefertermin (leer lassen, um ihn zu entfernen)"
          type="date"
          value={terminNeu}
          onChange={(e) => setTerminNeu(e.target.value)}
        />
      </ConfirmDialog>
    </div>
  );
}

/** Trennt die Namen in der Abhängigkeit des Nachschlagens — ein Zeichen, das in keinem Namen steht. */
const NAMEN_TRENNER = '\u0000';

/** Was im Feld „Ins Lager“ steht: die Eingabe, sonst der Vorschlag aus der Verpackungseinheit. */
function mengeInsLager(o: Unterwegs, eingabe: string | null | undefined, teil = ''): string {
  return eingabe ?? mengeAusGebinden(gebuchteMenge(teil, o.menge), o.einheit, o.artikelPackung, o.artikelEinheit ?? '');
}

/** Die Verpackungseinheit, solange der Vorschlag aus ihr noch im Feld steht. */
function vorgeschlagen(o: Unterwegs, eingabe: string | null | undefined, teil = ''): number | null {
  return eingabe == null && mengeInsLager(o, eingabe, teil) ? o.artikelPackung ?? null : null;
}

function bestelltSatz(o: Unterwegs, mitName = false): string {
  return `Bestellt: ${mengeText(o.menge, o.einheit)}${mitName ? ` ${o.bezeichnung}` : ''} — der Artikel zählt in ${o.artikelEinheit}. Wie viel ${o.artikelEinheit} kam?`;
}

/**
 * Eigenes Material auf die Einkaufsliste — etwa um das Lager aufzufüllen.
 *
 * DER ARTIKEL KOMMT AUS DEM KATALOG, WENN ES IHN GIBT: dann stehen
 * Artikelnummer und Einheit auf der Bestellung, und beim Eintreffen weiss
 * das Lager, wohin die Ware gehört. Gesucht wird auf dem Server — nach einem
 * Datanorm-Import liegen zehntausende Artikel im Katalog. Wer nichts findet,
 * bestellt mit freiem Text; das steht dann so auf der Liste.
 */
function LagerPostenFormular({
  companyId,
  meinUid,
  meinName,
  grosshaendler,
  onAngelegt,
  grundZeigen,
  offen,
  setOffen,
  nachbestellen,
  posten,
  onNachbestellt,
}: {
  nachbestellen?: Nachbestellung;
  /** Die offenen eigenen Posten — `null`, wenn sie sich nicht laden ließen. */
  posten: readonly WithId<EinkaufPosten>[] | null;
  onNachbestellt?: () => void;
  grundZeigen: boolean;
  /** Auch der leere Zustand der Liste öffnet das Formular (D3-C10). */
  offen: boolean;
  setOffen: (offen: boolean) => void;
  companyId: string;
  meinUid: string;
  meinName: string;
  grosshaendler: WithId<Grosshaendler>[];
  onAngelegt: () => void;
}) {
  const toast = useToast();
  const [suche, setSuche] = useState('');
  const [treffer, setTreffer] = useState<MitNummer<WithId<Material>>[]>([]);
  const [sucht, setSucht] = useState(false);
  const [gewaehlt, setGewaehlt] = useState<WithId<Material> | null>(null);
  const [menge, setMenge] = useState('1');
  const [einheit, setEinheit] = useState('');
  const [bei, setBei] = useState('');
  const [notiz, setNotiz] = useState('');
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  /** Was von diesem Artikel schon auf der Liste steht oder bestellt ist — als Satz unter der Menge. */
  const [schonDa, setSchonDa] = useState<string | null>(null);

  // Suchen, sobald zwei Zeichen da sind — und erst, wenn das Tippen kurz ruht.
  useEffect(() => {
    if (!offen || gewaehlt) return;
    const begriff = suche.trim();
    if (begriff.length < 2) {
      setTreffer([]);
      return;
    }
    let weg = false;
    const zeit = setTimeout(() => {
      setSucht(true);
      artikelSuchen(companyId, begriff)
        .then((t) => {
          if (!weg) setTreffer(t);
        })
        // Scheitert die Suche, bleibt der freie Text — bestellt werden kann trotzdem.
        .catch(() => {
          if (!weg) setTreffer([]);
        })
        .finally(() => {
          if (!weg) setSucht(false);
        });
    }, 250);
    return () => {
      weg = true;
      clearTimeout(zeit);
    };
  }, [companyId, suche, gewaehlt, offen]);

  /** Die Kennung des nächsten Postens: ein zweiter Versuch nach verlorener Antwort legt nichts Zweites an. */
  const kennung = useRef(crypto.randomUUID());

  function leeren() {
    kennung.current = crypto.randomUUID();
    setSuche('');
    setTreffer([]);
    setGewaehlt(null);
    setMenge('1');
    setEinheit('');
    setBei('');
    setNotiz('');
    setFehler(null);
    setSchonDa(null);
  }

  async function waehlen(m: WithId<Material>) {
    setGewaehlt(m);
    setSuche(m.name);
    setTreffer([]);
    setEinheit(m.unit ?? '');
    // Ein Vorschlag, wo der Artikel zuletzt einen Preis hatte — gewählt wird
    // vom Menschen. Ohne Vorschlag bleibt die Wahl, wie sie war.
    try {
      const vorschlag = await lieferantVorschlag(companyId, m.id);
      if (vorschlag && grosshaendler.some((g) => g.id === vorschlag)) setBei(vorschlag);
    } catch {
      // nur ein Vorschlag
    }
  }

  /*
    AUS DEM LAGER HIERHER (D3-C13): der Artikel steht schon da, die Menge ist
    markiert. Das Formular öffnet erst mit ihm — leer geöffnet, rückte darunter
    gleich darauf die Zeile „Aus dem Katalog“ nach.
  */
  const [vorschlag, setVorschlag] = useState<{ id: string | null } | null>(null);
  const postenJetzt = useRef(posten);
  postenJetzt.current = posten;
  const uebernommen = useRef(onNachbestellt);
  uebernommen.current = onNachbestellt;
  const { id: artikelAusLager, frei = null } = nachbestellen ?? {};
  useEffect(() => {
    if (!artikelAusLager) return;
    let weg = false;
    Promise.all([
      katalogNachIds(companyId, [artikelAusLager]),
      lieferantVorschlag(companyId, artikelAusLager).catch(() => null),
    ])
      .then(([[m], haendler]) => {
        if (weg) return;
        if (!m) throw new Error('Den Artikel gibt es im Katalog nicht mehr.');
        leeren();
        setGewaehlt(m);
        setSuche(m.name);
        setEinheit(m.unit ?? '');
        /*
          NUR, WAS NOCH FEHLT: offene Posten des Artikels zählen als Zulauf, wie
          beim Bestellvorschlag — bestellte gehören dazu, gelieferte sind schon
          frei. Fehlt nichts oder ist es nicht bekannt, bleibt das Feld leer.
        */
        const offene = postenJetzt.current;
        const zulauf = (offene ?? []).filter((p) => p.materialId === m.id && !p.geliefertAm).reduce((s, p) => s + Number(p.menge), 0);
        const fehlt = offene && frei !== null ? nachbestellMenge(frei, zulauf, m) : null;
        setMenge(fehlt === null ? '' : zahlAlsText(fehlt));
        setSchonDa(!offene ? 'Was schon bestellt ist, konnte nicht geladen werden — die Menge selbst eintragen.'
          : zulauf > 0 ? `${mengeText(zulauf, m.unit)} ${zulauf === 1 ? 'steht schon auf der Liste oder ist' : 'stehen schon auf der Liste oder sind'} bestellt${fehlt === null && frei !== null ? ' — es fehlt nichts' : ''}.`
            : null);
        setVorschlag({ id: haendler });
        setOffen(true);
        uebernommen.current?.();
        requestAnimationFrame(() => {
          const feld = document.getElementById('lp-menge') as HTMLInputElement | null;
          feld?.focus();
          feld?.select();
        });
      })
      .catch((e: unknown) => {
        if (weg) return;
        toast.error(grundAus(e, 'Der Artikel konnte nicht übernommen werden.'));
        uebernommen.current?.();
      });
    return () => { weg = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- läuft einmal je Artikel; `leeren` und `toast` sind keine Anlässe
  }, [companyId, artikelAusLager, frei]);
  // Die Großhändler kommen manchmal erst nach dem Artikel. Einmal vorgeschlagen, wählt der Mensch.
  useEffect(() => {
    if (!vorschlag || grosshaendler.length === 0) return;
    // Gibt es nur einen, ist er gemeint — wie beim Öffnen von Hand.
    const g = grosshaendler.length === 1 ? grosshaendler[0] : grosshaendler.find((h) => h.id === vorschlag.id);
    if (g) setBei((b) => b || g.id);
    setVorschlag(null);
  }, [vorschlag, grosshaendler]);

  /** Mit Katalogartikel seine Einheit — das Feld ist dann gesperrt (M-4). */
  const artikelEinheit = gewaehlt?.unit?.trim() || '';
  const ve = gewaehlt?.verpackungseinheit ?? null;
  const mengeZahl = zahlOder(menge, NaN);
  const packungen = artikelEinheit && ve && ve > 0 && Number.isFinite(mengeZahl) && mengeZahl > 0
    ? `= ${fmtMenge(mengeZahl / ve)} ${mengeZahl / ve === 1 ? 'Packung' : 'Packungen'} zu ${fmtMenge(ve)} ${artikelEinheit}`
    : '';

  async function speichern() {
    const name = (gewaehlt?.name ?? suche).trim();
    const zahl = zahlOder(menge, NaN);
    if (!name) {
      setFehler('Welcher Artikel? Im Katalog suchen oder frei eintragen.');
      return;
    }
    // Je Einheit (M27): Meter mit Komma, Stück ganz. Ohne Einheit zählt nur „mehr als null“.
    const mitEinheit = artikelEinheit || einheit.trim() || gewaehlt?.unit || '';
    const falsch = mitEinheit
      ? mengeFehler(zahl, mitEinheit)
      : !Number.isFinite(zahl) || zahl <= 0 ? 'Die Menge muss größer als null sein.' : null;
    if (falsch) {
      setFehler(falsch);
      return;
    }
    setSpeichert(true);
    setFehler(null);
    try {
      await lagerPostenAnlegen(companyId, {
        materialId: gewaehlt?.id ?? null,
        materialName: name,
        menge: zahl,
        einheit: artikelEinheit || einheit,
        supplierId: bei || null,
        notiz,
        angelegtVonUid: meinUid,
        angelegtVonName: meinName,
      }, kennung.current);
      toast.success(`${mengeText(zahl, einheit.trim())} ${name} auf der Einkaufsliste`);
      leeren();
      setOffen(false);
      onAngelegt();
    } catch (e) {
      setFehler(grundAus(e, 'Das Material konnte nicht auf die Liste.'));
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <Card
      title="Material dazusetzen"
      hint={
        <>
          Für Material, das kein Monteur angefordert hat — etwa um das Lager aufzufüllen. Es steht
          mit der Kommission „Lager“ auf der Bestellung und kommt beim Eintreffen ins Lager.
        </>
      }
      action={
        !offen ? (
          <NeuKnopf
            label="Eigenes Material dazusetzen"
            onClick={() => {
              // Gibt es nur einen Grosshändler, ist er gemeint — wie bei „Nicht
              // auf Lager". Sonst landete die Zeile unter „Ohne Grosshändler"
              // und musste erst zugeordnet werden (Prüflauf 24.09.2026, L6).
              if (!bei && grosshaendler.length === 1) setBei(grosshaendler[0].id);
              setOffen(true);
            }}
          />
        ) : undefined
      }
    >
      {!offen ? (
        <p className="text-meta text-ink-muted">
          Eigenes Material auf die Einkaufsliste setzen, unabhängig von den Anforderungen.
        </p>
      ) : (
        <div className="space-y-3">
          <div>
            <InputField
              id="lp-artikel"
              label="Artikel"
              pflicht
              placeholder="Name oder Artikelnummer"
              value={suche}
              onChange={(e) => {
                setSuche(e.target.value);
                setGewaehlt(null);
                setSchonDa(null);
              }}
            />
            {gewaehlt ? (
              <p className="mt-1 text-meta text-ink-muted">
                <Angaben teile={['Aus dem Katalog', gewaehlt.articleNumber && <Nummer>{gewaehlt.articleNumber}</Nummer>]} />
              </p>
            ) : suche.trim().length >= 2 && !sucht && treffer.length === 0 ? (
              <p className="mt-1 text-meta text-ink-muted">
                Nicht im Katalog — wird mit diesem Text bestellt.
              </p>
            ) : null}
            {treffer.length > 0 && (
              <ul className="mt-1 max-h-60 divide-y divide-line overflow-y-auto rounded border border-line" aria-label="Treffer im Katalog">
                {treffer.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      className="flex min-h-touch w-full items-center justify-between gap-2 px-3 py-2 text-left text-fliess hover:bg-surface-2"
                      onClick={() => void waehlen(m)}
                    >
                      <span className="min-w-0">{m.name}</span>
                      <span className="shrink-0 text-meta text-ink-muted">
                        <Angaben teile={[m.articleNumber, m.unit, gefundenUeberText(m)]} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <FormGrid>
            <InputField id="lp-menge" label="Menge" pflicht inputMode="decimal" value={menge}
              onChange={(e) => setMenge(e.target.value)} />
            {/*
              MIT KATALOGARTIKEL GILT SEINE EINHEIT (M-4): ein Posten „2 Pkg“
              am Artikel in Stk buchte bei „Geliefert“ +2 statt +20. Die
              Packung ist die Verpackungseinheit am Artikel — darunter steht,
              wie viele Packungen die Menge sind.
            */}
            {artikelEinheit ? (
              <InputField id="lp-einheit" label="Einheit" value={artikelEinheit} disabled readOnly />
            ) : (
              <EinheitFeld id="lp-einheit" value={einheit} onChange={setEinheit} leer="—" />
            )}
          </FormGrid>
          {schonDa && <p className="text-meta text-ink-muted">{schonDa}</p>}
          {packungen && <p className="text-meta text-ink-muted">{packungen}</p>}
          <div>
            <SelectField id="lp-bei" label="Großhändler" value={bei} onChange={(e) => setBei(e.target.value)}>
              <option value="">— später zuordnen —</option>
              {grosshaendler.map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </SelectField>
            <VorschlagGrund materialId={gewaehlt?.id} gewaehlt={bei} zeigen={grundZeigen} />
          </div>
          <InputField id="lp-notiz" label="Anmerkung (freiwillig)" value={notiz}
            onChange={(e) => setNotiz(e.target.value)} />
          {fehler && <p className="text-meta text-danger" role="alert">{fehler}</p>}
          <div className="flex flex-wrap gap-2">
            <Button loading={speichert} onClick={() => void speichern()}>Auf die Einkaufsliste</Button>
            <Button
              variant="ghost"
              onClick={() => {
                leeren();
                setOffen(false);
              }}
            >
              Abbrechen
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

/** Die Grosshändler — Name, Kundennummer, Bestelladresse. */
function GrosshaendlerPflege({
  companyId,
  grosshaendler,
  onGeaendert,
}: {
  companyId: string;
  grosshaendler: WithId<Grosshaendler>[];
  onGeaendert: () => void;
}) {
  const toast = useToast();
  const leer = { name: '', customerNumber: '', bestellEmail: '', contactLine: '' };
  const [bearbeitet, setBearbeitet] = useState<string | 'neu' | null>(null);
  const [entwurf, setEntwurf] = useState(leer);
  /** Trifft beim zweiten Versuch den Eintrag des ersten; jedes Öffnen beginnt neu. */
  const kennung = useRef(crypto.randomUUID());
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  function oeffnen(h: WithId<Grosshaendler> | null) {
    setEntwurf(
      h
        ? {
            name: h.name,
            customerNumber: h.customerNumber ?? '',
            bestellEmail: h.bestellEmail ?? '',
            contactLine: h.contactLine ?? '',
          }
        : leer,
    );
    setFehler(null);
    setBearbeitet(h ? h.id : 'neu');
    kennung.current = crypto.randomUUID();
  }

  async function speichern() {
    if (!entwurf.name.trim()) {
      setFehler('Der Name fehlt.');
      return;
    }
    if (entwurf.bestellEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(entwurf.bestellEmail.trim())) {
      setFehler('Die Bestelladresse sieht nicht wie eine E-Mail-Adresse aus.');
      return;
    }
    setSpeichert(true);
    setFehler(null);
    try {
      await grosshaendlerSpeichern(companyId, bearbeitet === 'neu' ? null : bearbeitet, entwurf, kennung.current);
      toast.success('Großhändler gespeichert');
      setBearbeitet(null);
      onGeaendert();
    } catch (err) {
      setFehler(grundAus(err, 'Der Großhändler konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <Card
      title="Großhändler"
      hint={
        <>
          Wohin die Einkaufsliste geht. Die <strong>Bestelladresse</strong> ist meist die des
          Vertreters oder des Bestellbüros — an sie geht die Bestellung per Mail.
          Großhändler aus dem Katalogimport stehen hier schon; es fehlt oft nur die Adresse.
        </>
      }
      action={
        bearbeitet === null && grosshaendler.length > 0 ? (
          <NeuKnopf label="Großhändler anlegen" onClick={() => oeffnen(null)} />
        ) : undefined
      }
    >
      {grosshaendler.length === 0 && bearbeitet === null && (
        <EmptyState action={<Button variant="secondary" onClick={() => oeffnen(null)}>Großhändler anlegen</Button>}>
          Noch kein Großhändler angelegt.
        </EmptyState>
      )}
      {grosshaendler.length > 0 && (
        <List>
          {grosshaendler.map((h) => (
            <ListRow
              key={h.id}
              title={h.name}
              subtitle={(
                <span className="block lg:grid lg:grid-cols-2 lg:gap-x-6">
                  <span className="block">{h.customerNumber ? <>Kundennummer <Nummer>{h.customerNumber}</Nummer></> : 'ohne Kundennummer'}</span>
                  <span className="block">{h.bestellEmail ? `Bestellungen an ${h.bestellEmail}` : 'ohne Bestelladresse'}</span>
                </span>
              )}
            >
              <BearbeitenKnopf label={`${h.name} bearbeiten`} onClick={() => oeffnen(h)} />
            </ListRow>
          ))}
        </List>
      )}

      {bearbeitet !== null && (
        <div className="mt-4 space-y-3 rounded border border-line p-3">
          <FormGrid>
            <InputField id="gh-name" label="Name" pflicht value={entwurf.name}
              onChange={(e) => setEntwurf({ ...entwurf, name: e.target.value })} />
            <InputField id="gh-kdnr" label="Kundennummer" value={entwurf.customerNumber}
              onChange={(e) => setEntwurf({ ...entwurf, customerNumber: e.target.value })} />
            <InputField id="gh-mail" label="Bestelladresse (E-Mail)" type="email" value={entwurf.bestellEmail}
              onChange={(e) => setEntwurf({ ...entwurf, bestellEmail: e.target.value })} />
            <InputField id="gh-kontakt" label="Kontakt (Vertreter, Telefon)" value={entwurf.contactLine}
              onChange={(e) => setEntwurf({ ...entwurf, contactLine: e.target.value })} />
          </FormGrid>
          <p className="flex flex-wrap items-center text-meta text-ink-muted">
            Die Kontaktzeile steht auf der Bestellung als Empfänger.
            <InfoHint about="Kontaktzeile">
              Etwa „z. Hd. Herrn Maier, 0664 123 45 67“. Eine Anschrift des Großhändlers führt
              Senklot nicht — die Bestellung geht per E-Mail, nicht per Post.
            </InfoHint>
          </p>
          {fehler && <p className="text-meta text-danger" role="alert">{fehler}</p>}
          <div className="flex flex-wrap gap-2">
            <Button loading={speichert} onClick={() => void speichern()}>Speichern</Button>
            <Button variant="ghost" onClick={() => setBearbeitet(null)}>Abbrechen</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
