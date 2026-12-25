/**
 * GLEICHZEITIG BEARBEITET, NICHTS STILL ÜBERSCHRIEBEN (Durchsicht 23.11.2026,
 * A-2, N-P-4, N-P-6; Entscheidung E-F14).
 *
 * Baustellen-, Kunden- und Wartungsformular und der Termin schrieben beim
 * Speichern alles zurück, was beim Öffnen dastand. Hatte inzwischen jemand
 * „Erledigt“ eingetragen oder die Telefonnummer berichtigt, war das weg, ohne
 * Meldung. Jetzt geht nur mit, was hier geändert wurde, und die Datenbank
 * vergleicht den Stand, auf dem die Eingabe beruht (`updated_at`).
 *
 * GEFRAGT WIRD NUR, WENN ES ETWAS ZU ENTSCHEIDEN GIBT: haben beide dieselbe
 * Angabe geändert. Bei verschiedenen Angaben bleiben beide Änderungen stehen;
 * eine Rückfrage hätte dort zwei Antworten mit demselben Ergebnis.
 */

/** Der Code, mit dem Datenbank und Datenschicht einen überholten Stand melden — wie beim Angebot (G3). */
const UEBERHOLT = 'SL409';

/**
 * Angaben, die nur zusammen stimmen: die neue Straße der einen mit der neuen
 * Postleitzahl der anderen Person ergäbe eine Anschrift, die es nicht gibt.
 */
export type Gruppen<E> = readonly (readonly (keyof E)[])[];

/** Listen (Personen) als Menge: abwählen und wieder anwählen ist keine Änderung. */
export function gleicherWert(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    const rechts = [...b].sort();
    return a.length === b.length && [...a].sort().every((w, i) => w === rechts[i]);
  }
  return a === b;
}

/** Nur die Felder, die vom geöffneten Stand abweichen — eine Gruppe ganz oder gar nicht. */
export function nurGeaendert<E extends object>(entwurf: E, basis: E, gruppen: Gruppen<E> = []): Partial<E> {
  const felder = (Object.keys(entwurf) as (keyof E)[]).filter((f) => !gleicherWert(entwurf[f], basis[f]));
  const mit = new Set([...felder, ...gruppen.filter((g) => g.some((f) => felder.includes(f))).flat()]);
  return Object.fromEntries([...mit].map((f) => [f, entwurf[f]])) as Partial<E>;
}

/** Eigene und fremde Änderung zusammen; `strittig` ist, was beide verschieden geändert haben. */
export function abgleichen<E extends object>(
  entwurf: E, basis: E, frisch: E, gruppen: Gruppen<E> = [],
): { entwurf: E; strittig: (keyof E)[] } {
  const ergebnis = { ...entwurf };
  const strittig: (keyof E)[] = [];
  const einzeln = (Object.keys(entwurf) as (keyof E)[]).filter((f) => !gruppen.some((g) => g.includes(f)));
  for (const gruppe of [...gruppen, ...einzeln.map((f) => [f])]) {
    if (gruppe.every((f) => gleicherWert(frisch[f], basis[f]))) continue;
    if (gruppe.every((f) => gleicherWert(entwurf[f], basis[f]))) for (const f of gruppe) ergebnis[f] = frisch[f];
    else strittig.push(...gruppe.filter((f) => !gleicherWert(entwurf[f], frisch[f])));
  }
  return { entwurf: ergebnis, strittig };
}

/** Was zu entscheiden ist: die strittigen Angaben, und wie sie jetzt gespeichert sind. */
export interface StandFrage<E> { frisch: E; strittig: (keyof E)[] }

/** Nichts geschrieben: der neue Stand, die eigene Eingabe darauf — und die Frage dazu. */
export interface Ueberholt<T, E> { daten: T; entwurf: E; frage: StandFrage<E> }

export function ueberholt(): Error {
  return Object.assign(new Error('Inzwischen anderswo geändert.'), { code: UEBERHOLT });
}

/**
 * Speichern mit Abgleich. `schreiben` schickt die Änderung samt dem Stand von
 * `daten`; meldet die Datenbank ihn als überholt, wird frisch geladen und
 * zusammengeführt — ohne Streit gleich noch einmal, sonst kommt die Rückfrage
 * zurück und geschrieben ist nichts.
 */
export async function abgeglichenSpeichern<T extends { updatedAt?: number }, E extends object, R>({ daten, entwurf, alsEntwurf, gruppen, laden, schreiben }: {
  daten: T;
  entwurf: E;
  alsEntwurf: (t: T) => E;
  gruppen?: Gruppen<E>;
  laden: () => Promise<T | null | undefined>;
  schreiben: (entwurf: E, daten: T) => Promise<R>;
}): Promise<{ ergebnis: R; ueberholt?: undefined } | { ergebnis?: undefined; ueberholt: Ueberholt<T, E> }> {
  // Begrenzt: wer dreimal hintereinander überholt wird, soll es erfahren statt zu warten.
  for (let versuch = 1; ; versuch += 1) {
    try {
      return { ergebnis: await schreiben(entwurf, daten) };
    } catch (e) {
      if ((e as { code?: string }).code !== UEBERHOLT || versuch === 3) throw e;
    }
    const neu = await laden();
    if (!neu) throw new Error('Inzwischen gelöscht — es gibt nichts mehr zu ändern.');
    /*
      DERSELBE STAND: dann war er nicht überholt, sondern die Zeile lässt sich
      nicht ändern (Einblick, fehlendes Recht). Ohne Vergleich noch einmal —
      die Datenschicht nennt dann den wahren Grund.
    */
    if (neu.updatedAt === daten.updatedAt) return { ergebnis: await schreiben(entwurf, { ...daten, updatedAt: undefined }) };
    const frisch = alsEntwurf(neu);
    const stand = abgleichen(entwurf, alsEntwurf(daten), frisch, gruppen);
    daten = neu;
    entwurf = stand.entwurf;
    if (stand.strittig.length > 0) return { ueberholt: { daten, entwurf, frage: { frisch, strittig: stand.strittig } } };
  }
}

/** „Übernehmen“: nur die strittigen Angaben wechseln — was sonst getippt ist, bleibt. */
export function uebernommen<E extends object>(entwurf: E, frage: StandFrage<E>): E {
  return { ...entwurf, ...Object.fromEntries(frage.strittig.map((f) => [f, frage.frisch[f]])) };
}
