/**
 * `:hover` NUR FÜR ZEIGEGERÄTE (Paket 9, D1-I5).
 *
 * Am Telefon gibt es kein Darüberfahren: Safari und Chrome lassen `:hover`
 * nach einem Tipp an der Zeile stehen, bis man woanders tippt — die zuletzt
 * geöffnete Zeile blieb getönt. Tailwinds `hover:`-Klassen sind davor
 * geschützt (`hoverOnlyWhenSupported`), die rund 90 Regeln der Linie waren es
 * nicht.
 *
 * HIER STATT AN JEDER REGEL: gesetzt wird die Abfrage beim Bauen, einmal für
 * alle Stile. Eine neue `:hover`-Regel ist damit von selbst richtig, und im
 * Stil gilt weiter, dass Abfragen nur auf die Breite gehen (Protokoll 0.2).
 *
 * `any-hover` UND NICHT `hover`: das iPad meldet auch mit angeschlossener Maus
 * den Finger als Hauptzeiger. „Beim Darüberfahren voll Petrol“ (E96) muss dort
 * mit der Maus bleiben. Am Schreibtisch trifft beides zu — unverändert.
 *
 * Was ein Selektor außer `:hover` noch nennt (`:focus-visible`,
 * `:focus-within`), bleibt ohne Abfrage stehen: die Tastatur gibt es an jedem
 * Gerät.
 */
export const ABFRAGE = '(any-hover: hover)';

/** Teilt `a:is(:hover, :focus-visible)` in den Teil ohne `:hover`; ohne solche Liste gibt es keinen. */
function ohneHover(selektor) {
  if (!/:hover/.test(selektor)) return selektor;
  const rest = selektor.replace(/:is\(([^()]*)\)/g, (ganz, liste) => {
    const teile = liste.split(',').map((t) => t.trim());
    const bleibt = teile.filter((t) => !/:hover/.test(t));
    return bleibt.length > 0 && bleibt.length < teile.length ? `:is(${bleibt.join(', ')})` : ganz;
  });
  return /:hover/.test(rest) ? null : rest;
}

const schonGeschuetzt = (regel) => {
  for (let e = regel.parent; e && e.type !== 'root'; e = e.parent) if (e.type === 'atrule' && e.name === 'media' && /hover/.test(e.params)) return true;
  return false;
};

/** @returns {import('postcss').Plugin} */
export default function zeigegeraet() {
  return {
    postcssPlugin: 'senklot-zeigegeraet',
    OnceExit(wurzel, { AtRule }) {
      const regeln = [];
      wurzel.walkRules(/:hover/, (r) => { if (!schonGeschuetzt(r)) regeln.push(r); });
      for (const r of regeln) {
        const mit = r.selectors.filter((s) => /:hover/.test(s));
        const ohne = r.selectors.map(ohneHover).filter(Boolean);
        // An derselben Stelle: die Reihenfolge entscheidet bei gleicher Stärke.
        if (ohne.length > 0) r.before(r.clone({ selectors: ohne }));
        const abfrage = new AtRule({ name: 'media', params: ABFRAGE, source: r.source });
        r.before(abfrage);
        abfrage.append(r.clone({ selectors: mit }));
        r.remove();
      }
    },
  };
}
zeigegeraet.postcss = true;
