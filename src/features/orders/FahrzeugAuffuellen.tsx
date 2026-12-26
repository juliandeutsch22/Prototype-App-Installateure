import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Lagerort } from '@/types';
import { bestueckungLage, bestueckungSetzen, bestueckungUebernehmen, umlagern, type BestueckungsZeile } from '@/lib/db/lagerorte';
import Angaben, { Nummer } from '@/components/Angaben';
import BottomSheet from '@/components/BottomSheet';
import Button from '@/components/Button';
import { InputField, SelectField } from '@/components/Field';
import Fensteraktionen from '@/components/Fensteraktionen';
import Hinweiszeile from '@/components/Hinweiszeile';
import { List, ListRow } from '@/components/ListRow';
import { Segmente } from '@/components/LotBausteine';
import { EmptyState, ErrorState, SkeletonList } from '@/components/States';
import { useToast } from '@/components/Toast';
import { mengeFehler } from '@/lib/einheit';
import { grundAus } from '@/lib/fehlerGrund';
import { menge } from '@/lib/menge';
import { leseZahl, zahlAlsText } from '@/lib/zahl';
import { auffuellVorschlag, fehltImFahrzeug, ortName } from './lagerorte';
import { useKatalogSuche } from './useKatalogSuche';
import '@/styles/ansicht-zaehlliste.css';

/**
 * FAHRZEUG AUFFÜLLEN (E-B16, Paket 25). Wer im Lager ein Fahrzeug belädt,
 * ging bisher Artikel für Artikel durch „Umlagern“ und musste wissen, was
 * hineingehört. Je Fahrzeug lässt sich jetzt festlegen, was darin liegen
 * soll; daraus steht hier, was fehlt, und es wird in einem Zug umgelagert —
 * je Artikel mit derselben Buchung wie bisher, zwei Bewegungen im Protokoll.
 *
 * ZUGESAGTES BLEIBT LIEGEN: vorgeschlagen wird höchstens, was im Hauptlager
 * frei ist. Mehr geht nur einzeln über „Umlagern“, mit der Rückfrage dort.
 */
export default function FahrzeugAuffuellen({ ort, orte, companyId, stand, onUmgelagert }: {
  /** Der Lagerort des Fahrzeugs. */
  ort: Lagerort;
  /** Alle aktiven weiteren Orte — andere Fahrzeuge geben ihre Bestückung her. */
  orte: readonly Lagerort[];
  companyId: string;
  /** Eine Runde weiter heißt: am Ort wurde gebucht. */
  stand: number;
  onUmgelagert: () => void;
}) {
  const [lage, setLage] = useState<BestueckungsZeile[] | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [offen, setOffen] = useState(false);
  const laden = useCallback(async () => {
    try {
      setLage(await bestueckungLage(ort.id));
      setFehler(null);
    } catch (e) {
      setFehler(grundAus(e, 'Die Bestückung konnte nicht geladen werden.'));
    }
  }, [ort.id]);
  useEffect(() => {
    setLage(null);
  }, [ort.id]);
  useEffect(() => { void laden(); }, [laden, stand]);

  const fehlt = lage?.filter((z) => fehltImFahrzeug(z) > 0).length ?? 0;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pb-3">
        <p className="text-fliess text-ink-muted">
          {fehler ? 'Die Bestückung konnte nicht geladen werden.'
            : !lage ? 'Bestückung wird geladen …'
              : lage.length === 0 ? 'Für dieses Fahrzeug ist noch nicht festgelegt, was darin liegen soll.'
                : fehlt === 0 ? 'Vollständig bestückt.'
                  : `${fehlt === 1 ? '1 Artikel fehlt' : `${fehlt} Artikel fehlen`} auf die Bestückung.`}
        </p>
        <Button variant="secondary" onClick={() => setOffen(true)}>{lage?.length === 0 ? 'Bestückung festlegen …' : 'Auffüllen …'}</Button>
      </div>
      <BottomSheet open={offen} onClose={() => setOffen(false)} auchBreit breit label={`${ortName(ort)} auffüllen`} titel={`${ortName(ort)} auffüllen`}>
        {offen && (
          fehler ? <ErrorState message={fehler} onRetry={() => void laden()} />
            : !lage ? <SkeletonList rows={4} />
              : <Inhalt ort={ort} orte={orte} companyId={companyId} lage={lage} laden={laden} onUmgelagert={onUmgelagert} onFertig={() => setOffen(false)} />
        )}
      </BottomSheet>
    </>
  );
}

function Inhalt({ ort, orte, companyId, lage, laden, onUmgelagert, onFertig }: {
  ort: Lagerort;
  orte: readonly Lagerort[];
  companyId: string;
  lage: BestueckungsZeile[];
  laden: () => Promise<void>;
  onUmgelagert: () => void;
  onFertig: () => void;
}) {
  // Ohne Bestückung gibt es nichts aufzufüllen: der erste Schritt ist das Festlegen.
  const [sicht, setSicht] = useState<'fehlt' | 'soll'>(lage.length === 0 ? 'soll' : 'fehlt');
  const fehlend = useMemo(() => lage.filter((z) => fehltImFahrzeug(z) > 0), [lage]);
  return (
    <div className="space-y-3">
      <Segmente
        name="Ansicht"
        werte={[{ wert: 'fehlt' as const, text: 'Fehlt', anzahl: fehlend.length }, { wert: 'soll' as const, text: 'Bestückung' }]}
        wert={sicht}
        onChange={setSicht}
      />
      {sicht === 'fehlt'
        ? <Fehlt ort={ort} zeilen={fehlend} leer={lage.length === 0} laden={laden} onUmgelagert={onUmgelagert} onFertig={onFertig} onFestlegen={() => setSicht('soll')} />
        : <Bestueckung ort={ort} orte={orte} companyId={companyId} lage={lage} laden={laden} />}
    </div>
  );
}

function Fehlt({ ort, zeilen, leer, laden, onUmgelagert, onFertig, onFestlegen }: {
  ort: Lagerort;
  zeilen: BestueckungsZeile[];
  leer: boolean;
  laden: () => Promise<void>;
  onUmgelagert: () => void;
  onFertig: () => void;
  onFestlegen: () => void;
}) {
  const toast = useToast();
  /** Nur, was jemand geändert hat — sonst gilt der Vorschlag, auch nach neuem Laden. */
  const [eingaben, setEingaben] = useState<Record<string, string>>({});
  const [probleme, setProbleme] = useState<Record<string, string>>({});
  const [laeuft, setLaeuft] = useState(false);
  const textVon = (z: BestueckungsZeile) => eingaben[z.materialId] ?? (auffuellVorschlag(z) > 0 ? zahlAlsText(auffuellVorschlag(z)) : '');

  async function auffuellen() {
    const neu: Record<string, string> = {};
    const auftraege: { z: BestueckungsZeile; n: number }[] = [];
    for (const z of zeilen) {
      const text = textVon(z).trim();
      if (!text) continue;
      const g = leseZahl(text);
      if (g.fehler) neu[z.materialId] = g.fehler;
      else if (g.wert === 0) continue;
      else if (mengeFehler(g.wert, z.einheit)) neu[z.materialId] = mengeFehler(g.wert, z.einheit)!;
      else auftraege.push({ z, n: g.wert! });
    }
    setProbleme(neu);
    // Erst alles lesbar, dann buchen: sonst läge die Hälfte schon im Fahrzeug, während eine Zahl noch falsch dasteht.
    if (Object.keys(neu).length) return;
    if (!auftraege.length) {
      toast.error('Bei keinem Artikel steht eine Menge.');
      return;
    }
    setLaeuft(true);
    const gebucht: string[] = [];
    for (const { z, n } of auftraege) {
      try {
        const r = await umlagern({ artikelId: z.materialId, vonId: null, nachId: ort.id, menge: n, einheit: z.einheit, erwartetVon: z.bestand, grund: 'Fahrzeug aufgefüllt' });
        if (r.art === 'ausgefuehrt') gebucht.push(z.materialId);
        else if (r.art === 'reserviert') neu[z.materialId] = `Im Hauptlager sind nur ${menge(Math.max(0, r.frei), r.einheit)} frei.`;
        else if (r.art === 'fehlbestand') neu[z.materialId] = `Im Hauptlager liegen nur ${menge(r.bestandVon, r.einheit)}.`;
        else neu[z.materialId] = 'Inzwischen hat sich der Bestand geändert — bitte die Menge prüfen.';
      } catch (e) {
        neu[z.materialId] = grundAus(e, 'Nicht umgelagert — bitte noch einmal.');
      }
    }
    setEingaben((alt) => Object.fromEntries(Object.entries(alt).filter(([id]) => !gebucht.includes(id))));
    setProbleme(neu);
    if (gebucht.length) onUmgelagert();
    await laden();
    setLaeuft(false);
    const offen = Object.keys(neu).length;
    if (gebucht.length) toast.success(`${gebucht.length === 1 ? '1 Artikel' : `${gebucht.length} Artikel`} umgelagert: Hauptlager → ${ortName(ort)}`);
    if (offen) toast.error(`${offen === 1 ? '1 Artikel wurde' : `${offen} Artikel wurden`} nicht umgelagert.`);
    else onFertig();
  }

  if (leer) {
    return (
      <EmptyState titel="Noch keine Bestückung" action={<Button onClick={onFestlegen}>Bestückung festlegen</Button>}>
        Leg fest, was im Fahrzeug liegen soll. Danach steht hier, was fehlt.
      </EmptyState>
    );
  }
  if (!zeilen.length) return <EmptyState>Vollständig bestückt — es fehlt nichts.</EmptyState>;
  return (
    <>
      <ul className="zaehl-liste">
        {zeilen.map((z) => (
          <MengenZeile
            key={z.materialId}
            id={`auffuellen-${z.materialId}`}
            zeile={z}
            beschriftung={`${z.name}: umlagern in ${z.einheit}`}
            text={textVon(z)}
            onText={(t) => {
              setEingaben((alt) => ({ ...alt, [z.materialId]: t }));
              setProbleme((alt) => Object.fromEntries(Object.entries(alt).filter(([id]) => id !== z.materialId)));
            }}
            fehler={probleme[z.materialId]}
            angaben={[
              `${menge(z.ist, z.einheit)} von ${menge(z.soll, z.einheit)} da`,
              // Nur, wo das Hauptlager nicht reicht: sonst steht an jeder Zeile eine Zahl, die nichts entscheidet.
              z.frei < fehltImFahrzeug(z) && (z.frei > 0 ? `im Hauptlager nur ${menge(z.frei, z.einheit)} frei` : 'im Hauptlager nichts frei'),
            ]}
          />
        ))}
      </ul>
      <Fensteraktionen fest about={`Auffüllen ${ortName(ort)}`} haupt={<Button loading={laeuft} onClick={() => void auffuellen()}>Umlagern</Button>} />
    </>
  );
}

function Bestueckung({ ort, orte, companyId, lage, laden }: {
  ort: Lagerort;
  orte: readonly Lagerort[];
  companyId: string;
  lage: BestueckungsZeile[];
  laden: () => Promise<void>;
}) {
  const toast = useToast();
  const [begriff, setBegriff] = useState('');
  const [von, setVon] = useState(ort.id);
  const [uebernimmt, setUebernimmt] = useState(false);
  const keine = useMemo(() => [], []);
  const { treffer, laeuft, ohneNetz } = useKatalogSuche(companyId, begriff, keine);
  const schon = useMemo(() => new Set(lage.map((z) => z.materialId)), [lage]);
  const passend = treffer.filter((m) => !schon.has(m.id));
  const andere = orte.filter((o) => o.art === 'fahrzeug' && o.id !== ort.id);

  async function uebernehmen() {
    setUebernimmt(true);
    try {
      const n = await bestueckungUebernehmen(ort.id, von);
      await laden();
      toast.success(n === 0 ? 'Nichts Neues zum Übernehmen.' : `${n === 1 ? '1 Artikel' : `${n} Artikel`} in die Bestückung übernommen`);
    } catch (e) {
      toast.error(grundAus(e, 'Die Bestückung konnte nicht übernommen werden.'));
    } finally {
      setUebernimmt(false);
    }
  }
  async function dazu(materialId: string, name: string) {
    try {
      await bestueckungSetzen(ort.id, materialId, 1);
      setBegriff('');
      await laden();
      toast.success(`${name} ist in der Bestückung — jetzt die Menge eintragen.`);
    } catch (e) {
      toast.error(grundAus(e, 'Der Artikel konnte nicht hinzugefügt werden.'));
    }
  }

  return (
    <>
      <InputField id="bestueckung-suche" label="Artikel hinzufügen" type="search" tastatur="suche" value={begriff} onChange={(e) => setBegriff(e.target.value)} placeholder="Name oder Artikelnummer" autoComplete="off" />
      {begriff.trim() && (
        ohneNetz ? <Hinweiszeile stufe="fehl" role="alert"><p>Die Suche braucht eine Verbindung.</p></Hinweiszeile>
          : passend.length === 0 ? <p className="text-meta text-ink-muted">{laeuft ? 'Sucht …' : 'Kein passender Artikel, der nicht schon in der Bestückung steht.'}</p>
            : (
              <List>
                {passend.slice(0, 20).map((m) => (
                  <ListRow key={m.id} title={m.name} subtitle={m.articleNumber || undefined} onOeffnen={() => void dazu(m.id, m.name)} />
                ))}
              </List>
            )
      )}
      {lage.length === 0
        ? <EmptyState titel="Noch keine Bestückung">Such einen Artikel oder übernimm, was schon in einem Fahrzeug liegt.</EmptyState>
        : <ul className="zaehl-liste">{lage.map((z) => <SollZeile key={z.materialId} ort={ort.id} zeile={z} laden={laden} />)}</ul>}
      <SelectField id="bestueckung-von" label="Übernehmen von" value={von} onChange={(e) => setVon(e.target.value)}>
        <option value={ort.id}>Was gerade im Fahrzeug liegt</option>
        {andere.map((o) => <option key={o.id} value={o.id}>Bestückung {ortName(o)}</option>)}
      </SelectField>
      <Button variant="secondary" loading={uebernimmt} onClick={() => void uebernehmen()}>Übernehmen</Button>
      <p className="text-meta text-ink-muted">Schon festgelegte Mengen bleiben. Ein leeres Feld nimmt den Artikel heraus.</p>
    </>
  );
}

/** Eine Sollmenge: gespeichert beim Verlassen, wie beim Zählen. */
function SollZeile({ ort, zeile, laden }: { ort: string; zeile: BestueckungsZeile; laden: () => Promise<void> }) {
  const [text, setText] = useState(zahlAlsText(zeile.soll));
  const [fehler, setFehler] = useState<string | undefined>();
  const id = `soll-${zeile.materialId}`;
  useEffect(() => {
    if (document.activeElement?.id !== id) setText(zahlAlsText(zeile.soll));
  }, [zeile.soll, id]);
  /*
    DER REIHE NACH: wer schnell zweimal ändert, schickt zwei Anfragen, und die
    ältere könnte zuletzt ankommen — dann stünde die alte Menge in der
    Datenbank.
  */
  const kette = useRef<Promise<void>>(Promise.resolve());
  function speichern() {
    const g = text.trim() ? leseZahl(text) : { wert: 0, fehler: null };
    const falsch = g.fehler ?? (g.wert ? mengeFehler(g.wert, zeile.einheit) : null);
    if (falsch) {
      setFehler(falsch);
      return;
    }
    setFehler(undefined);
    if (g.wert === zeile.soll) return;
    kette.current = kette.current.then(async () => {
      try {
        await bestueckungSetzen(ort, zeile.materialId, g.wert || null);
        await laden();
      } catch (e) {
        setFehler(grundAus(e, 'Nicht gespeichert — bitte noch einmal.'));
      }
    });
  }
  return (
    <MengenZeile
      id={id}
      zeile={zeile}
      beschriftung={`${zeile.name}: soll im Fahrzeug liegen, in ${zeile.einheit}`}
      text={text}
      onText={setText}
      onVerlassen={speichern}
      fehler={fehler}
      angaben={[`${menge(zeile.ist, zeile.einheit)} da`]}
    />
  );
}

/** Ein Artikel mit seinem Mengenfeld — dieselbe Zeile wie auf der Zählliste. */
function MengenZeile({ id, zeile, beschriftung, text, onText, onVerlassen, fehler, angaben }: {
  id: string;
  zeile: BestueckungsZeile;
  beschriftung: string;
  text: string;
  onText: (t: string) => void;
  onVerlassen?: () => void;
  fehler?: string;
  angaben: (string | false)[];
}) {
  return (
    <li>
      <label className="zaehl-zeile" htmlFor={id}>
        <span className="zaehl-zeile-text">
          <span className="zaehl-zeile-name">{zeile.name}</span>
          <span className="zaehl-zeile-meta"><Angaben teile={[zeile.artikelnummer && <Nummer>{zeile.artikelnummer}</Nummer>, ...angaben]} /></span>
          {fehler && <span className="zaehl-zeile-fehler" role="alert">{fehler}</span>}
        </span>
        <span className="zaehl-zeile-menge">
          <input
            id={id}
            className="zaehl-zeile-feld"
            type="text"
            inputMode="decimal"
            enterKeyHint="next"
            autoComplete="off"
            aria-label={beschriftung}
            aria-invalid={fehler ? true : undefined}
            value={text}
            onChange={(e) => onText(e.target.value)}
            onBlur={onVerlassen}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              const alle = [...document.querySelectorAll<HTMLInputElement>('.zaehl-zeile-feld')];
              const naechste = alle[alle.indexOf(e.currentTarget) + 1];
              if (naechste) naechste.focus();
              else e.currentTarget.blur();
            }}
          />
          <span className="zaehl-zeile-einheit">{zeile.einheit}</span>
        </span>
      </label>
    </li>
  );
}
