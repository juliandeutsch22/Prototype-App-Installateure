import { useCallback, useEffect, useRef, useState } from 'react';
import { baustellenOhneEinsatzImZeitraum, type OhneEinsatzZeitraum } from '@/lib/db/projects';
import { schluessel, useGemerkt } from '@/lib/zwischenspeicher';

/** So viele Baustellen stehen unter „Noch einzuplanen“ auf einmal; der Rest kommt mit „weitere anzeigen“. */
export const ABLAGE_SEITE = 20;
/** So viele nennt die Hinweiszeile über dem Raster beim Namen. */
export const HINWEIS_NAMEN = 3;

/**
 * „NOCH EINZUPLANEN“ AUS DER DATENBANK (P-3): gezählt über alle aktiven
 * Baustellen, geholt nur die gezeigten. Vorher rechnete die Woche mit den
 * geladenen, höchstens 500 — bei 520 aktiven fehlten zwanzig, und die Zahl
 * stimmte nicht.
 *
 * Neu gefragt wird mit jeder Runde (P-4) und wenn sich in der Woche ändert,
 * welche Baustellen einen Einsatz haben.
 */
export function useOhneEinsatz(
  wer: { uid: string; companyId: string } | null,
  /** `null`: hier nicht gefragt (Monat). */
  zeitraum: { von: string; bis: string } | null,
  /** Die Nummern mit Einsatz in diesem Zeitraum; `null`, solange sie nicht bekannt sind. */
  geplant: readonly string[] | null,
  runde: number,
) {
  const [suche, setSuche] = useState('');
  const [begriff, setBegriff] = useState('');
  const [gezeigt, setGezeigt] = useState(ABLAGE_SEITE);
  const fuer = zeitraum ? `${zeitraum.von}|${zeitraum.bis}` : null;
  /** Der letzte Stand (Stufe 3): beim zweiten Besuch steht die Liste mit dem Raster da. */
  const { anfang, merken } = useGemerkt<{ stand: OhneEinsatzZeitraum }>(wer && fuer ? schluessel('ohne-einsatz', wer, fuer) : null);
  const [antwort, setAntwort] = useState<{ fuer: string; begriff: string; stand: OhneEinsatzZeitraum; erste: OhneEinsatzZeitraum['zeilen'] } | null>(
    () => (fuer && anfang?.stand ? { fuer, begriff: '', stand: anfang.stand, erste: anfang.stand.zeilen } : null),
  );
  const [fehlerFuer, setFehlerFuer] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setBegriff(suche.trim()), suche.trim() ? 250 : 0);
    return () => clearTimeout(t);
  }, [suche]);
  // Eine neue Suche oder Woche beginnt wieder oben — sonst stünde „weitere anzeigen“ für eine Liste, die es nicht mehr gibt.
  useEffect(() => setGezeigt(ABLAGE_SEITE), [begriff, fuer]);

  /*
    WANN DIE EINSÄTZE DIE LISTE ÄNDERN: gemerkt wird, mit welchen Nummern die
    letzte Frage gestellt wurde. Die ersten nach dem Öffnen sind keine
    Änderung — die Datenbank kannte sie schon.
  */
  const [einsatzStand, setEinsatzStand] = useState(0);
  const bekannt = useRef<{ fuer: string; geplant: string } | null>(null);
  const geplantText = geplant ? [...new Set(geplant)].sort().join('|') : null;
  useEffect(() => {
    if (!fuer || geplantText === null) return;
    const alt = bekannt.current;
    bekannt.current = { fuer, geplant: geplantText };
    if (alt && alt.fuer === fuer && alt.geplant !== geplantText) setEinsatzStand((n) => n + 1);
  }, [fuer, geplantText]);

  const companyId = wer?.companyId;
  const von = zeitraum?.von;
  const bis = zeitraum?.bis;
  useEffect(() => {
    if (!companyId || !von || !bis) return;
    let weg = false;
    const zr = `${von}|${bis}`;
    Promise.all([
      baustellenOhneEinsatzImZeitraum(von, bis, begriff, gezeigt),
      /*
        Die Hinweiszeile nennt die Zahl über alle und die ersten davon. Wird
        gesucht, sind die gezeigten Zeilen Treffer der Suche und die von vorhin
        vielleicht aus einer anderen Woche oder schon eingeplant.
      */
      begriff ? baustellenOhneEinsatzImZeitraum(von, bis, '', HINWEIS_NAMEN) : null,
    ])
      .then(([stand, alle]) => {
        if (weg) return;
        setAntwort({ fuer: zr, begriff, stand, erste: (alle ?? stand).zeilen });
        setFehlerFuer(null);
        if (!begriff) merken({ stand });
      })
      // Scheitert nur das Nachsehen, bleibt der Stand stehen (P-4) — `fehler` unten fragt danach.
      .catch(() => { if (!weg) setFehlerFuer(zr); });
    return () => { weg = true; };
  }, [companyId, von, bis, begriff, gezeigt, runde, einsatzStand, merken]);

  const da = fuer !== null && antwort?.fuer === fuer ? antwort : null;
  const fehler = !da && fuer !== null && fehlerFuer === fuer;
  const wartet = fuer !== null && !da && !fehler;
  return {
    /**
     * Beim ersten Laden beantwortet oder gescheitert — vorher wüchse die Ablage
     * erst nach dem Raster dazu. In jeder weiteren Woche wartet es nicht mehr.
     */
    bereit: !wartet || antwort !== null || fehlerFuer !== null,
    /**
     * Die Zahl der zuletzt gezeigten Woche, solange die dieser Woche aussteht,
     * sonst 0. Sie wird nie genannt: mit ihr behalten Ablage, Suchfeld und
     * Hinweiszeile ihren Platz.
     */
    haelt: wartet ? antwort?.stand.gesamt ?? 0 : 0,
    fehler,
    gesamt: da?.stand.gesamt ?? 0,
    erste: da?.erste ?? [],
    zeilen: da?.stand.zeilen ?? [],
    /** Wie viele zur Suche passen; bis ihre Antwort da ist, gilt die letzte. */
    treffer: da?.stand.treffer ?? 0,
    /** Der Begriff, auf den `zeilen` antwortet — bis dahin ist „nichts gefunden“ keine Auskunft. */
    gesucht: da?.begriff ?? '',
    suche,
    setSuche,
    mehr: useCallback(() => setGezeigt((n) => n + ABLAGE_SEITE), []),
  };
}
