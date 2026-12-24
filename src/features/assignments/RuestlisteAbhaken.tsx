import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { ladenUmschalten, ladenUmschaltenAusOrt } from '@/lib/db/einsatzMaterial';
import { isGF } from '@/lib/permissions';
import type { EinsatzMaterial, RuestPosition } from '@/types';
import { grundAus } from '@/lib/fehlerGrund';
import { localDateStr, todayStr } from '@/lib/time';
import { fmtMenge } from '@/lib/belegLayout';
import { useToastWennDa } from '@/components/Toast';
import InfoHint from '@/components/InfoHint';
import { useSeitenHilfe } from '@/components/SeitenHilfe';
import { canAccess } from '@/app/navigation';
import { SelectField } from '@/components/Field';
import { useLagerorte } from '@/features/orders/useLagerorte';
import { abhakOrte, HAUPTLAGER, ortName, ortNameVon } from '@/features/orders/lagerorte';

/**
 * Die Rüstliste aus der Sicht des Monteurs: was mitkommt, und was schon im
 * Bus ist.
 *
 * DER HAKEN GILT FÜR DIE MANNSCHAFT, nicht für die Person. Die Kiste steht
 * einmal im Bus — wenn Max sie eingeladen hat, soll Tom sie nicht ein
 * zweites Mal suchen. Deshalb steht der Name daneben und deshalb liegt die
 * Liste an Tag und Baustelle, nicht am einzelnen Einsatz.
 *
 * WARUM DER HAKEN SOFORT UMSPRINGT und erst danach geschrieben wird: auf der
 * Baustelle ist das Netz schlecht. Ein Kästchen, das eine Sekunde lang nicht
 * reagiert, wird ein zweites Mal angetippt — und beim Beladen eines Busses
 * schaut niemand auf einen Ladebalken. Schlägt das Schreiben fehl, springt
 * er zurück UND es steht dabei; ein stiller Rücksprung sähe aus wie ein
 * Fehlgriff des eigenen Fingers.
 */

const HAKEN_REGEL = 'Der Haken bucht Lagermaterial vom Bestand ab. Zurücknehmen geht nur heute; was übrig bleibt, kommt über die Retoure zurück.';

type Geladen = NonNullable<EinsatzMaterial['geladen']>;

interface Props {
  date: string;
  projectNumber: string;
  positionen: RuestPosition[];
  geladen: Geladen;
  /** Darf hier abgehakt werden? Sonst nur anzeigen. */
  abhakbar?: boolean;
  /**
   * Höchstens so viele Zeilen, der Rest hinter „und N weitere“ (Startseite,
   * Nachtest 01.10.2026). Ohne Angabe alle.
   */
  max?: number;
  /**
   * Wer für diesen Einsatz eingeteilt ist (`uids` der Rüstliste) — für die
   * Wahl des Fahrzeugs beim Abhaken (M04a). Ohne Angabe stehen das eigene
   * Fahrzeug und Poolfahrzeuge zur Wahl; die Datenbank prüft ohnehin selbst.
   */
  eingeteilt?: string[];
}

export default function RuestlisteAbhaken({
  date,
  projectNumber,
  positionen,
  geladen,
  abhakbar = true,
  max,
  eingeteilt,
}: Props) {
  const { user, company } = useAuth();
  // Ohne Meldungsträger (etwa in einer Einzelprüfung) bleibt es beim Haken.
  const toast = useToastWennDa();
  const [alle, setAlle] = useState(false);
  /*
    ES GILT DER GELADENE STAND, DARÜBER NUR DIE EIGENEN TIPPS (Prüfung
    24.12.2026). Vorher galt der Stand vom ersten Anzeigen, und der war beim
    zweiten Besuch der gemerkte: Haken der Kollegen fehlten. Ein eigener Tipp
    (`null`: zurückgenommen) bleibt, bis ihn der geladene Stand zeigt — eine
    Antwort, die vor dem Tipp losging, nähme den Haken sonst wieder weg.
  */
  const [eigene, setEigene] = useState<Record<string, Geladen[string] | null>>({});
  useEffect(() => {
    setEigene((alt) => {
      const offen = Object.entries(alt).filter(([id, e]) => !!e !== !!geladen[id]);
      return offen.length === Object.keys(alt).length ? alt : Object.fromEntries(offen);
    });
  }, [geladen]);
  const oertlich = useMemo(() => {
    const next: Geladen = { ...geladen };
    for (const [id, e] of Object.entries(eigene)) {
      if (!e) delete next[id];
      else next[id] ??= e;
    }
    return next;
  }, [geladen, eigene]);
  const stand = useRef({ oertlich, eigene });
  stand.current = { oertlich, eigene };
  const [fehler, setFehler] = useState<string | null>(null);
  // Vorher stand der Satz offen unter jeder Rüstliste (D1-T3) — eine feste Regel, keine Auskunft über den Stand.
  const inHilfe = useSeitenHilfe('Material einladen', abhakbar && positionen.length > 0 ? HAKEN_REGEL : undefined);
  const mitRouter = useInRouterContext();
  /*
    Wohin der Verweis führt, muss die Rolle auch betreten dürfen — dieselbe
    Frage wie Menü und `RequireNav`. Die Buchhaltung sieht Rüstlisten, darf
    aber nicht auf „Material anfordern“ (Linkprüfung 23.10.2026).
  */
  const darfZurueckgeben = !!user && canAccess(user.role, '/material', company?.modules);

  /*
    AUS WELCHEM ORT ABGEBUCHT WIRD (M04a): aus dem Hauptlager, wie bisher —
    oder aus einem Fahrzeug. Vorgeschlagen wird das eigene Standardfahrzeug.
    Ohne Fahrzeuge (oder ohne „Lagerorte und Fahrzeuglager“) steht keine Wahl
    da, und der Haken bucht wie bisher.
  */
  const lo = useLagerorte();
  const quellen = useMemo(
    () => (user ? abhakOrte(lo.orte, lo.fahrzeuge, user.uid, eingeteilt ?? [], isGF(user.role)) : { orte: [], vorschlag: HAUPTLAGER }),
    [lo.orte, lo.fahrzeuge, user, eingeteilt],
  );
  const [quelleGewaehlt, setQuelle] = useState<string | null>(null);
  const quelle = quelleGewaehlt ?? quellen.vorschlag;

  if (positionen.length === 0) return null;

  const offen = positionen.filter((p) => !oertlich[p.id]).length;
  /*
    ZURÜCKNEHMEN NUR AM SELBEN TAG (Nachtest 01.10.2026): mit dem Haken bucht
    die Datenbank den Lagerabgang. Am nächsten Tag ist das Material im Bus
    oder verbaut; was übrig bleibt, geht über die Retoure zurück.
  */
  const heute = todayStr();
  const vonHeute = (am: number) => localDateStr(new Date(am)) === heute;

  /*
    ZURÜCK MIT EINEM TIPP (D1-I16, D1-T3): wer sich vertippt, nimmt den Haken
    aus der Meldung zurück — gebucht wird dann genauso zurück wie mit einem
    zweiten Tipp auf die Zeile. Die Meldung steht nur Sekunden; „nur am selben
    Tag“ (oben) bleibt.
  */
  const zurueck = (p: RuestPosition) => ({ label: 'Rückgängig', onClick: () => void setzen(p, false) });

  async function setzen(p: RuestPosition, an: boolean) {
    if (!user || !abhakbar) return;
    // Aus der Meldung heraus gilt der Stand von jetzt, nicht der beim Abhaken.
    const { oertlich: vorher, eigene: eigeneVorher } = stand.current;
    if (!!vorher[p.id] === an) return;
    setEigene((c) => ({ ...c, [p.id]: an ? { von: user.name, am: Date.now() } : null }));
    setFehler(null);
    try {
      // Nur beim Einladen zählt der Ort; das Zurücknehmen bucht dorthin zurück, woher es kam.
      const ausOrt = an && quelle ? quelle : null;
      const gebucht = ausOrt
        ? await ladenUmschaltenAusOrt(user.companyId, date, projectNumber, p.id, an, user.name, ausOrt)
        : await ladenUmschalten(user.companyId, date, projectNumber, p.id, an, user.name);
      /*
        EINE KURZE BESTÄTIGUNG (Runde 3, G15). Der Haken bucht vom Bestand ab
        — ohne Meldung sah das aus wie ein Merkzettel. Gesagt wird, was die
        Datenbank tatsächlich gebucht hat: bei knappem Bestand weniger als
        geplant, bei freien Zeilen ohne Lagerartikel nichts.
      */
      const n = typeof gebucht === 'number' ? gebucht : 0;
      const einheit = p.einheit || 'Stk';
      if (an && n > 0) {
        setEigene((c) => {
          const e = c[p.id];
          return e ? { ...c, [p.id]: { ...e, gebucht: n, ...(ausOrt ? { ort: ausOrt } : {}) } } : c;
        });
        toast?.success(ausOrt ? `${fmtMenge(n)} ${einheit} abgebucht — ${ortNameVon(lo.orte, ausOrt)}` : `${fmtMenge(n)} ${einheit} abgebucht`, zurueck(p));
      } else if (an) {
        toast?.success(ausOrt ? `Eingeladen — in ${ortNameVon(lo.orte, ausOrt)} lag davon nichts` : 'Eingeladen — nichts vom Lager abgebucht', zurueck(p));
      } else if (n > 0) {
        toast?.success(vorher[p.id]?.ort
          ? `Einladen zurückgenommen — ${fmtMenge(n)} ${einheit} wieder in ${ortNameVon(lo.orte, vorher[p.id]?.ort)}`
          : `Einladen zurückgenommen — ${fmtMenge(n)} ${einheit} wieder im Lager`);
      } else {
        toast?.success('Einladen zurückgenommen');
      }
    } catch (err) {
      // Nur diesen Tipp zurück — was inzwischen von anderen dazukam, bleibt.
      setEigene((c) => {
        const next = { ...c };
        if (p.id in eigeneVorher) next[p.id] = eigeneVorher[p.id];
        else delete next[p.id];
        return next;
      });
      setFehler(grundAus(err, 'Das konnte nicht gespeichert werden. Bitte noch einmal antippen.'));
    }
  }

  return (
    // Zeilen mit Linien statt eines Kastens im Einsatz (Designlinie „Fassung 3").
    <div className="mt-3">
      <p className="flex flex-wrap items-center justify-between gap-2 pb-1">
        <span className="flex items-center">
          <span className="section-label">Material</span>
          {abhakbar && !inHilfe && <InfoHint about="der Haken">{HAKEN_REGEL}</InfoHint>}
        </span>
        <span className="text-meta text-ink-muted">
          {offen === 0 ? 'Alles eingeladen' : `noch ${offen} von ${positionen.length}`}
        </span>
      </p>
      {abhakbar && quellen.orte.length > 0 && (
        <div className="pb-2">
          <SelectField
            id={`rl-quelle-${projectNumber}`}
            label="Abbuchen aus"
            value={quelle}
            onChange={(e) => setQuelle(e.target.value)}
          >
            <option value={HAUPTLAGER}>{ortNameVon(lo.orte, HAUPTLAGER)}</option>
            {quellen.orte.map((o) => <option key={o.id} value={o.id}>{ortName(o)}</option>)}
          </SelectField>
        </div>
      )}
      <ul className="divide-y divide-line border-y border-line">
        {(max && !alle ? positionen.slice(0, max) : positionen).map((p) => {
          const eintrag = oertlich[p.id];
          const id = `rl-${projectNumber}-${p.id}`;
          return (
            <li key={p.id}>
              <label
                htmlFor={id}
                className={`flex min-h-touch items-center gap-3 py-2 ${
                  abhakbar ? 'cursor-pointer' : ''
                }`}
              >
                <input
                  id={id}
                  type="checkbox"
                  checked={!!eintrag}
                  disabled={!abhakbar || (!!eintrag && !vonHeute(eintrag.am))}
                  title={eintrag && !vonHeute(eintrag.am)
                    ? 'Eingeladen lässt sich nur am selben Tag zurücknehmen — was übrig bleibt, geht über die Retoure zurück.'
                    : undefined}
                  onChange={() => void setzen(p, !eintrag)}
                  className="checkbox"
                />
                <span className="min-w-0 flex-1">
                  <span className={`block ${eintrag ? 'text-ink-muted line-through' : 'text-ink'}`}>
                    <span className="font-semibold">{p.menge}</span>
                    {p.einheit ? ` ${p.einheit}` : ''} {p.name}
                  </span>
                  {/*
                    DER TEIL DER ANFORDERUNG (Runde 6, M5): er kommt über die
                    Abholung, nicht aus dem Regal — der Haken bucht nur den Rest.
                  */}
                  {(p.angefordert ?? 0) > 0 && (
                    <span className="block text-meta text-ink-muted">
                      davon {fmtMenge(p.angefordert!)}{p.einheit ? ` ${p.einheit}` : ''} über die Anforderung — dort abholen
                    </span>
                  )}
                  {/* Der Name verhindert die doppelte Suche im Lager. */}
                  {eintrag && (
                    <span className="block text-meta text-ink-muted">
                      eingeladen von {eintrag.von}
                      {eintrag.gebucht
                        ? eintrag.ort && lo.an
                          ? ` · abgebucht aus ${ortNameVon(lo.orte, eintrag.ort)}`
                          : ' · vom Lager abgebucht'
                        : ''}
                    </span>
                  )}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {max != null && positionen.length > max && (
        <button
          type="button"
          aria-expanded={alle}
          onClick={() => setAlle((a) => !a)}
          className="flex min-h-touch w-full items-center border-b border-line text-left text-fliess font-semibold text-ink-deep"
        >
          {alle ? 'weniger anzeigen' : `und ${positionen.length - max} weitere`}
        </button>
      )}
      {/*
        DER WEG ZUR RETOURE (23.10.2026): der Verweis öffnet die Rückgabe mit
        dieser Baustelle — sobald etwas eingeladen ist, kann etwas übrig sein.
      */}
      {abhakbar && mitRouter && darfZurueckgeben && Object.keys(oertlich).length > 0 && (
        <p className="pt-1 text-fliess">
          <Link
            to={`/material?retoure=1&baustelle=${encodeURIComponent(projectNumber)}`}
            className="link-weiter inline-flex min-h-touch items-center"
          >
            {/* Ohne eigenen Pfeil: `link-weiter` setzt das „›“ selbst (Runde 6, G9 — es stand „→ ›“). */}
            Übriges zurück ans Lager
          </Link>
        </p>
      )}
      {fehler && (
        <p role="alert" className="py-2 text-meta text-danger">
          {fehler}
        </p>
      )}
    </div>
  );
}
