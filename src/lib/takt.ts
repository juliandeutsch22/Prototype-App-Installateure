/**
 * Der Takt des Rasters: Blätter liegen mit jeder Kante auf einer Rasterlinie.
 *
 * WARUM DAS JAVASCRIPT BRAUCHT (E33, 01.11.2026). Das Raster der Arbeitsfläche
 * hat Zellen zu 24 px. Listen, Formulare und Tabellen liegen als Blätter
 * darauf — deckend, mit einer Linie rundum. Die Linie passt nur, wenn sie AUF
 * einer Rasterlinie liegt; 3 px daneben sieht aus wie ein Versehen, genau das
 * war gemeldet („Grenzen unklar, harmoniert nicht mit dem Raster“). Wie hoch
 * ein Blatt ist, bestimmt sein Inhalt: eine Liste mit 7 Zeilen, ein Formular
 * mit eingeblendetem Hinweis, ein umbrechender Name. CSS kann eine Höhe nicht
 * auf ein Vielfaches runden; also tut es dieser Taktgeber, für jede Seite und
 * jede Breite, ohne dass eine Seite davon wissen muss.
 *
 * WAS ER TUT, und nur das:
 *   - die Breite der Inhaltsspalte auf ganze Zellen (`--takt-breite`), damit
 *     auch rechte Kanten und Spalten auf Linien liegen;
 *   - je Blatt den Abstand darüber um höchstens 23 px größer, damit die
 *     Oberkante auf eine Linie fällt;
 *   - je Blatt das Polster unten um höchstens 23 px größer, damit die Höhe
 *     ganze Zellen misst und die Unterkante auf eine Linie fällt;
 *   - wie weit ein Balken von der rechten Kante der Spalte bis an den
 *     rechten Rand der Arbeitsfläche reicht (`--takt-auslauf`, negativ, als
 *     rechter Außenabstand zu setzen). Seit die Spalte ganze Zellen misst,
 *     endet sie vor dem Rand der Fläche — um das Polster und den Rest, der
 *     keine Zelle mehr füllt. Ein Balken von Rand zu Rand (die Warenkorb-
 *     Leiste am Handy, E47) braucht genau diesen Wert; `100vw` zählte eine
 *     klassische Bildlaufleiste mit und ließe die Seite seitlich rollen.
 * Nichts wird kleiner, nichts verschoben, was nicht ohnehin darunter liegt.
 *
 * Ohne `ResizeObserver` (Testumgebung, sehr alte Browser) tut er nichts; die
 * Seite ist dann wie gebaut, nur nicht auf den Pixel im Raster.
 */

/** Eine Rasterzelle in Pixel — dieselbe Größe wie `background-size` der Arbeitsfläche. */
export const ZELLE = 24;

/**
 * Was ein Blatt ist: deckend, mit Linie rundum. Dieselbe Liste steht in
 * `src/styles/lot-blatt.css`; `tests/unit/takt.test.ts` hält beide gleich.
 *
 * Eine Karte der Seite — nicht eine Karte in einer Karte, nicht in einem
 * Fenster, Dialog oder Blatt am Handy (das sind Überlagerungen, kein
 * Zeichenblatt) und nicht in den Kontextspalten von Akte und Beleg —, die
 * Listen der Mitarbeiterübersicht (sie sind keine
 * Karten), der Einrichtungshinweis und der Monatskalender, wo er frei auf
 * der Seite steht.
 */
export const BLATT_SELEKTOR =
  ".inhalt .karte:not(.karte .karte):not(:is(.fenster, .fenster-breit, .blatt, [role='dialog'], .akten-kontext, .beleg-kontext) .karte), .inhalt :is(.ue-liste, .ue-liste-woche, .ue-vergleich, .lot-einrichtung), .inhalt .monatskalender:not(:is(.karte, .fenster, .fenster-breit, .blatt, [role='dialog']) .monatskalender)";

/**
 * Was der Taktgeber ausrichtet: die Blätter und die Kontextspalten von Akte,
 * Beleg und Plattform (E48). Die stehen offen auf dem Raster (Eckmarken statt
 * Fläche, E30), ihre Karten sind keine eigenen Blätter; mit ihren Ecken
 * gehören sie genauso auf Linien. Dazu die Karte „Arbeitstag“ (E72): ein
 * Blatt mit eigener Gestalt (`lot-timer.css`), keine `.karte` — ohne sie hier
 * lag sie mit krummer Höhe zwischen den Blättern.
 */
export const TAKT_SELEKTOR = `${BLATT_SELEKTOR}, .inhalt :is(.akten-kontext, .beleg-kontext, .plattform-kontext, .arbeitstag)`;

/*
  AUF EIN VIERUNDSECHZIGSTEL PIXEL GENAU (E97, 17.11.2026). Bis dahin rundete
  der Taktgeber Lage und Höhe auf ganze Pixel. Das ging gut, solange Zeilen
  ganze Pixel hoch waren; seit die Grundschrift 15 px misst, erbt mancher
  Satz 22,5 px Zeilenhöhe (15 × 1,5), und ein Blatt war 143,5 px hoch. Ganz
  gerundet sind das 144, also kein Ausgleich, und die Unterkante lag einen
  halben Pixel über der Linie (`raster.spec.ts`, fünf Seiten in drei
  Breiten; auf `main` schon eine). Jetzt wird bis zur Linie aufgefüllt, auch
  um einen Bruchteil. Ein Rest unter einem halben Pixel zählt weiterhin
  nicht: das Polster wächst nur, und eine ganze Zelle mehr für 0,4 px wäre
  schlimmer als die 0,4 px. Ein Vierundsechzigstel ist die Einheit, in der
  Chrome und Safari Kästen legen; feiner gerechnet schriebe der Taktgeber
  Werte, die sich nur in der Rechenungenauigkeit unterscheiden, und liefe
  jedes Bild von neuem.
*/
const TEIL = 64;
const aufTeil = (wert: number) => Math.round(wert * TEIL) / TEIL;
/** Was bis zur nächsten Linie fehlt; ein Rest unter einem halben Pixel zählt nicht. */
function bisZurLinie(lage: number): number {
  const rest = ((aufTeil(lage) % ZELLE) + ZELLE) % ZELLE;
  return rest < 0.5 ? 0 : aufTeil(ZELLE - rest);
}

/** Um wie viel muss etwas nach unten, damit `oben` auf einer Linie liegt? 0 bis unter 24. */
export function ausgleichOben(oben: number, ursprung: number): number {
  return bisZurLinie(oben - ursprung);
}

/** Um wie viel muss eine Höhe wachsen, damit sie ganze Zellen misst? 0 bis unter 24. */
export function ausgleichHoehe(hoehe: number): number {
  return bisZurLinie(hoehe);
}

/** Die größte Breite in ganzen Zellen, die in `breite` passt. */
export function taktBreite(breite: number): number {
  return Math.max(ZELLE, Math.floor(Math.round(breite) / ZELLE) * ZELLE);
}

/** Wo die Linien des Rasters liegen: Ecke der Arbeitsfläche plus `background-position`. */
function ursprungVon(flaeche: HTMLElement): { x: number; y: number } {
  const r = flaeche.getBoundingClientRect();
  const [x, y] = getComputedStyle(flaeche).backgroundPosition.split(' ').map((w) => parseFloat(w) || 0);
  return { x: r.left + x, y: r.top + y };
}

/**
 * Einmal ausrichten: Breite der Spalte, dann die Blätter von oben nach unten.
 * Von oben nach unten, weil jedes Blatt die darunter verschiebt.
 *
 * Gemessen wird jedes Blatt OHNE den eigenen Ausgleich. Der Taktgeber merkt
 * sich, was er gesetzt hat (`data-takt-oben`, `data-takt-unten`), und zieht es
 * ab — er nimmt es NICHT kurz heraus: das verschöbe die Seite für einen
 * Augenblick, und der Browser, der beim Rollen einen Bezugspunkt festhält,
 * glich das als Sprung aus (ein Filter „sprang“ um einige Pixel,
 * `tests/links/interaktionen.spec.ts`).
 *
 * DAS ZURÜCKLESEN SETZT VORAUS, DASS NICHTS DEN ABSTAND ÜBERGEHEN LÄSST (S2,
 * 15.11.2026). Ein Übergang auf `margin`/`padding` (oder `all`) liefert im
 * nächsten Bild noch den alten Wert, und der Grundwert stimmt nicht mehr —
 * so geschehen mit „Bewegung reduzieren“ (`index.css`). Wer Blätter bewegen
 * will, nimmt `transform`; `taktOhneUebergang.test.ts` hält das fest.
 *
 * `neu`: beim ersten Lauf und nach einer Größenänderung des Fensters wird der
 * eigene Ausgleich doch entfernt und neu gemessen — dort kann sich der
 * Grundwert des Stylesheets mit der Breite ändern (12, 20, 24 px …), und ein
 * gesetzter Wert verdeckte ihn sonst.
 */
export function ausrichten(flaeche: HTMLElement, neu = false): void {
  const inhalt = flaeche.querySelector<HTMLElement>('.inhalt');
  if (!inhalt) return;
  const stil = getComputedStyle(inhalt);
  // Der eigene Versatz (unten) macht die Spalte schmäler — für die Messung zählt er wieder dazu.
  const versatzAlt = Number(flaeche.dataset.taktVersatz ?? 0);
  const innen = inhalt.clientWidth - parseFloat(stil.paddingLeft) - parseFloat(stil.paddingRight) + versatzAlt;
  /*
    AM HANDY DIE GANZE SPALTE (14.11.2026). Auf ganze Zellen gerundet stand
    ein Blatt bei 390 px links 16 px, rechts 38 px vom Rand — neben den
    gleichmäßigen Inseln oben und unten sah das verrutscht aus und kostete
    ein Achtel der Breite. Ab dem Tablet bleiben rechte Kanten und Spalten
    auf den Linien; die Oberkanten und Höhen hält der Takt überall.
  */
  const handy = typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 759px)').matches;
  const spalte = handy ? Math.max(ZELLE, Math.round(innen)) : taktBreite(innen);
  /*
    AM TABLET GLEICH VIEL RAND LINKS UND RECHTS (V11, 24.12.2026). Was beim
    Runden auf ganze Zellen übrig blieb, lag allein rechts: bei 834 px 24 px
    links, 46 rechts — die Seite saß schief. Jetzt teilt sich der Rest auf,
    und das Raster rückt mit, damit die Kanten auf den Linien bleiben. Nur
    wo die Spalte die Fläche füllt: am breiten Schirm steht sie ohnehin links.
  */
  const fuellt = Math.round(inhalt.clientWidth + versatzAlt) >= Math.round(flaeche.clientWidth);
  const versatz = !handy && fuellt ? Math.max(0, Math.floor((innen - spalte) / 2)) : 0;
  if (versatz !== versatzAlt || (neu && versatz)) {
    // Erst den eigenen Wert heraus: der Grundwert des Stylesheets kann sich mit der Breite geändert haben.
    if (versatzAlt) flaeche.style.backgroundPosition = '';
    if (versatz) {
      const [x = 0, y = 0] = getComputedStyle(flaeche).backgroundPosition.split(' ').map((w) => parseFloat(w) || 0);
      flaeche.style.backgroundPosition = `${x + versatz}px ${y}px`;
      flaeche.style.setProperty('--takt-versatz', `${versatz}px`);
      flaeche.dataset.taktVersatz = String(versatz);
    } else {
      flaeche.style.removeProperty('--takt-versatz');
      delete flaeche.dataset.taktVersatz;
    }
  }
  const breite = `${spalte}px`;
  if (inhalt.style.getPropertyValue('--takt-breite') !== breite) inhalt.style.setProperty('--takt-breite', breite);
  /*
    Auch an der Fläche (E72, 09.11.2026): die Timer-Leiste steht neben
    `.inhalt` (sie blendet beim Seitenwechsel nicht mit ein) und braucht
    dieselbe Spaltenbreite, um an der Kante der Blätter zu enden.
  */
  if (flaeche.style.getPropertyValue('--takt-breite') !== breite) flaeche.style.setProperty('--takt-breite', breite);
  // Von der rechten Kante der Spalte bis an den Rand der Fläche (ohne deren Bildlaufleiste).
  const auslauf = `${-Math.round(inhalt.clientWidth - parseFloat(stil.paddingLeft) - spalte)}px`;
  if (inhalt.style.getPropertyValue('--takt-auslauf') !== auslauf) inhalt.style.setProperty('--takt-auslauf', auslauf);

  const ursprung = ursprungVon(flaeche);
  for (const blatt of flaeche.querySelectorAll<HTMLElement>(TAKT_SELEKTOR)) {
    /*
      DER ABSTAND DARÜBER DARF NICHT DURCHFALLEN. Ist das Blatt das erste in
      einem gewöhnlichen Block (ein Formular, ein Stapel), verschmilzt sein
      oberer Rand mit dem des Blocks — der größere gilt, ein Ausgleich bliebe
      ohne Wirkung. Als `flow-root` behält der Block seinen eigenen Rand und
      das Blatt seinen; sonst ändert sich an ihm nichts.

      ALS KLASSE, NICHT ALS INLINE-STIL (05.11.2026). Hier stand
      `style.display = 'flow-root'`; ein Inline-Stil schlägt aber `[hidden]`.
      Ein Reiter einer Akte, der einmal offen war, blieb so nach dem Wechsel
      sichtbar unter dem neuen stehen (Kundenakte, Baustellenakte), ebenso
      die Teilseiten der Plattform. `takt-eigener-rand` gilt nur, solange der
      Block nicht verborgen ist (lot-blatt.css).
    */
    const eltern = blatt.parentElement;
    if (eltern && eltern !== flaeche && getComputedStyle(eltern).display === 'block') eltern.classList.add('takt-eigener-rand');
    if (neu) {
      blatt.style.marginTop = '';
      blatt.style.paddingBottom = '';
      delete blatt.dataset.taktOben;
      delete blatt.dataset.taktUnten;
    }
    const s = getComputedStyle(blatt);
    // Unsichtbar oder herausgenommen: nicht anfassen.
    if (s.display === 'none' || s.position === 'absolute' || s.position === 'fixed') continue;
    const altOben = Number(blatt.dataset.taktOben ?? 0);
    const altUnten = Number(blatt.dataset.taktUnten ?? 0);
    const r = blatt.getBoundingClientRect();
    const vor = ausgleichOben(r.top - altOben, ursprung.y);
    const unten = ausgleichHoehe(r.height - altUnten);
    if (vor !== altOben || !blatt.dataset.taktOben) {
      const grund = (parseFloat(s.marginTop) || 0) - altOben;
      blatt.style.marginTop = vor ? `${grund + vor}px` : '';
      blatt.dataset.taktOben = String(vor);
    }
    if (unten !== altUnten || !blatt.dataset.taktUnten) {
      const grund = (parseFloat(s.paddingBottom) || 0) - altUnten;
      blatt.style.paddingBottom = unten ? `${grund + unten}px` : '';
      blatt.dataset.taktUnten = String(unten);
    }
  }
}

/**
 * Den Takt auf einer Arbeitsfläche halten, bis die Rückgabe aufgerufen wird.
 *
 * Neu gerechnet wird, wenn sich die Größe der Inhaltsspalte oder eines
 * Blatts ändert oder Inhalt hinzukommt — höchstens einmal je Bild. Die eigenen
 * Änderungen lösen eine zweite Runde aus, die nichts mehr ändert.
 */
export function taktHalten(flaeche: HTMLElement): () => void {
  if (typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') return () => undefined;
  let geplant = 0;
  // Beim ersten Lauf und nach einer Größenänderung des Fensters von vorn messen.
  let vonVorn = true;
  // Nur, was gerade auf der Seite ist: ein Seitenwechsel räumt die alten Blätter ab.
  let beobachtet = new Set<Element>();
  const groesse = new ResizeObserver(() => planen());
  const planen = () => {
    if (geplant) return;
    geplant = requestAnimationFrame(() => {
      geplant = 0;
      ausrichten(flaeche, vonVorn);
      vonVorn = false;
      const jetzt = new Set<Element>(flaeche.querySelectorAll(`.inhalt, ${TAKT_SELEKTOR}`));
      for (const el of beobachtet) if (!jetzt.has(el)) groesse.unobserve(el);
      for (const el of jetzt) if (!beobachtet.has(el)) groesse.observe(el);
      beobachtet = jetzt;
    });
  };
  const aenderung = new MutationObserver(() => planen());
  aenderung.observe(flaeche, { childList: true, subtree: true });
  const fenster = () => {
    vonVorn = true;
    planen();
  };
  window.addEventListener('resize', fenster);
  /*
    NACH DEM LADEN EINER SCHRIFT NEU (V10, 14.11.2026). Die Schriften kommen
    nach dem ersten Zeichnen (`font-display: swap`); danach bricht ein
    Hinweis anders um, und das Blatt darunter rutscht — ohne dass sich seine
    Größe ändert. Das meldet kein ResizeObserver, und das Blatt lag neben
    den Linien (Impressum am Handy, `rechtLot.spec.ts`).
  */
  const schriften = typeof document !== 'undefined' ? document.fonts : undefined;
  schriften?.addEventListener?.('loadingdone', planen);
  planen();
  return () => {
    if (geplant) cancelAnimationFrame(geplant);
    groesse.disconnect();
    aenderung.disconnect();
    window.removeEventListener('resize', fenster);
    schriften?.removeEventListener?.('loadingdone', planen);
  };
}
