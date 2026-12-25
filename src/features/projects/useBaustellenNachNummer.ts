import { useCallback, useEffect, useRef, useState } from 'react';
import { listProjectsByNumbers } from '@/lib/db/projects';
import type { Project } from '@/types';

/** Die gefundenen ersetzen ihre alten Fassungen; wer schon dasteht, behält seinen Platz. */
function zusammen(alt: readonly Project[], neu: readonly Project[]): Project[] {
  const jeNummer = new Map(neu.map((p) => [p.projectNumber, p]));
  return [
    ...alt.map((p) => {
      const frisch = jeNummer.get(p.projectNumber);
      jeNummer.delete(p.projectNumber);
      return frisch ?? p;
    }),
    ...jeNummer.values(),
  ];
}

/**
 * DIE BAUSTELLEN HINTER DEN NUMMERN, DIE EINE SEITE ZEIGT — Einsätze und
 * Termine der Planung (Tag, Woche, Monat), Rechnungen ohne verknüpften Kunden,
 * der Korb beim Anfordern.
 *
 * GEHOLT WIRD, WAS GEZEIGT WIRD (P-3, L-6, Durchsicht 23.11.2026). Vorher kamen
 * alle laufenden Baustellen, höchstens 500, und die abgeschlossenen fehlten
 * oder kamen einzeln dazu. Jetzt kommen genau die genannten, gleich in welchem
 * Status: der Kunde steht da, und eine abgeschlossene ist als solche zu
 * erkennen.
 *
 * MIT JEDER RUNDE NEU (P-4), damit ein geänderter Kunde oder ein Abschluss
 * ankommt; dazwischen nur, was noch fehlt. Scheitert schon das Öffnen, meldet
 * es `fehler`; scheitert nur das Nachsehen, bleibt der Stand stehen.
 */
export function useBaustellenNachNummer(
  companyId: string | undefined,
  nummern: readonly string[],
  runde = 0,
  anfang: readonly Project[] = [],
): {
  projects: Project[];
  /** Nummern, deren Nachfrage beantwortet ist (gefunden, nicht gefunden oder gescheitert). */
  beantwortet: ReadonlySet<string>;
  fehler: boolean;
  /** Eine in der Auswahl gewählte Baustelle kommt dazu — sie muss noch keinen Einsatz haben. */
  dazu: (p: Project) => void;
} {
  const [projects, setProjects] = useState<Project[]>(() => [...anfang]);
  const [beantwortet, setBeantwortet] = useState<ReadonlySet<string>>(() => new Set());
  const [fehler, setFehler] = useState(false);
  /** Schon gefragte Nummern dieser Runde — eine, die es nicht (mehr) gibt, wird nicht bei jeder Live-Meldung neu gesucht. */
  const gefragt = useRef({ runde, nummern: new Set<string>() });
  /** Kam schon einmal eine Antwort? Dann ist ein Fehler nur ein verpasstes Nachsehen. */
  const gut = useRef(anfang.length > 0);

  useEffect(() => {
    if (!companyId) return;
    if (gefragt.current.runde !== runde) gefragt.current = { runde, nummern: new Set() };
    const stand = gefragt.current.nummern;
    const offen = [...new Set(nummern)].filter((n) => n && !stand.has(n));
    if (offen.length === 0) return;
    for (const n of offen) stand.add(n);
    // Ohne Abbruch beim nächsten Lauf: die Nummern sind schon als gefragt
    // vermerkt, ein verworfenes Ergebnis käme erst mit der nächsten Runde wieder.
    listProjectsByNumbers(companyId, offen)
      .then((gefunden) => {
        gut.current = true;
        setProjects((alt) => zusammen(alt, gefunden));
        setFehler(false);
      })
      .catch(() => {
        // Beim nächsten neuen Stand noch einmal versuchen.
        for (const n of offen) stand.delete(n);
        if (!gut.current) setFehler(true);
      })
      .finally(() => setBeantwortet((alt) => new Set([...alt, ...offen])));
  }, [companyId, nummern, runde]);

  const dazu = useCallback(
    (p: Project) => setProjects((alt) => (alt.some((x) => x.projectNumber === p.projectNumber) ? alt : [...alt, p])),
    [],
  );
  return { projects, beantwortet, fehler, dazu };
}
