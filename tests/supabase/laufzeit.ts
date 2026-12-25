/**
 * EIN AUFRUF, DEN DIE ÖRTLICHE LAUFZEIT NICHT ANGENOMMEN HAT, ist keine Antwort
 * unserer Function (25.12.2026).
 *
 * Der Stapel gibt jeder Function einen Arbeiter und tauscht ihn nach einer
 * Sekunde Rechenzeit aus. Trifft eine Anfrage genau diesen Augenblick, kommt
 * sie nie bei der Function an, und die Laufzeit antwortet selbst: 503 ohne
 * Text oder 500 mit ihrem eigenen Satz. Die Sicherung rechnet am meisten und
 * erwischt ihn deshalb als Erste — in der CI nach 15 ms, ohne dass die Prüfung
 * sagen konnte, warum. Nachgestellt mit einer leeren Function gegen v1.77.1
 * (CI) und v1.78.1 (örtlich): in beiden etwa einmal je tausend Aufrufe.
 *
 * Nur GENAU diese beiden Antworten werden wiederholt, und nur EINMAL. Was die
 * Function selbst sagt, geht unverändert durch, auch jeder ihrer Fehler; ein
 * Absturz („Function exited due to an error“) und das Rechenlimit (546) auch.
 */
const SATZ_DER_LAUFZEIT = 'Request failed due to an internal server error';

export async function functionRufen(
  url: string, init: RequestInit, holen: typeof fetch = fetch,
): Promise<Response> {
  const antwort = await holen(url, init);
  if (antwort.status !== 503 && antwort.status !== 500) return antwort;
  const text = await antwort.clone().text();
  const nieAngekommen = antwort.status === 503 ? text === '' : text.includes(SATZ_DER_LAUFZEIT);
  if (!nieAngekommen) return antwort;
  console.warn(`Die Laufzeit hat ${url} nicht angenommen (${antwort.status}) — einmal wiederholt.`);
  return await holen(url, init);
}
