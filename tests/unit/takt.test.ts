// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { BLATT_SELEKTOR, TAKT_SELEKTOR, ZELLE, ausgleichHoehe, ausgleichOben, ausrichten, taktBreite, taktHalten } from '@/lib/takt';

/*
  DER TAKT DES RASTERS (E33, 01.11.2026): jedes Blatt mit Ober- und Unterkante
  auf einer Rasterlinie, die Inhaltsspalte in ganzen Zellen. Hier die Regeln
  und das Ausrichten an einer nachgebildeten Seite; dass es im Browser auf
  jeder Seite stimmt, misst `tests/durchklick/raster.spec.ts`.
*/

describe('die Rechenregeln', () => {
  it('eine Zelle ist so groß wie das Raster der Arbeitsfläche', () => {
    expect(ZELLE).toBe(24);
    // V10: Nebenlinien alle 24 px, Registrierungslinien alle vier Zellen (96 px).
    expect(readFileSync('src/styles/lot-planlinie.css', 'utf8')).toContain('background-size: 96px 96px, 96px 96px, 24px 24px, 24px 24px;');
  });

  it('nach unten bis zur nächsten Linie — nie nach oben, nie mehr als 23 px', () => {
    expect(ausgleichOben(24, 24)).toBe(0);
    expect(ausgleichOben(250, 24)).toBe(14);
    expect(ausgleichOben(47, 24)).toBe(1);
    expect(ausgleichOben(25, 24)).toBe(23);
    // Ein Rest unter einem halben Pixel zählt nicht — dafür wüchse der Abstand um eine ganze Zelle.
    expect(ausgleichOben(48.4, 24)).toBe(0);
  });

  it('die Höhe wächst auf ganze Zellen', () => {
    expect(ausgleichHoehe(72)).toBe(0);
    expect(ausgleichHoehe(97)).toBe(23);
    expect(ausgleichHoehe(100)).toBe(20);
  });

  /*
    E97: Seit die Grundschrift 15 px misst, erben Sätze 22,5 px Zeilenhöhe;
    ein Blatt war 143,5 px hoch. Ganz gerundet (144) bekam es keinen
    Ausgleich, und die Unterkante lag einen halben Pixel über der Linie.
    Gegenprobe: mit dem Runden auf ganze Pixel sind beide Fälle 0.
  */
  it('ein halber Pixel bis zur Linie wird aufgefüllt — oben wie unten', () => {
    expect(ausgleichHoehe(143.5)).toBe(0.5);
    expect(ausgleichHoehe(47.25)).toBe(0.75);
    expect(ausgleichOben(47.5, 24)).toBe(0.5);
    expect(ausgleichOben(1775.5, 1752)).toBe(0.5);
  });

  it('gleich geblieben: ganze Pixel wie bisher, ein Rest unter einem halben Pixel bleibt stehen', () => {
    expect(ausgleichHoehe(48.4)).toBe(0);
    expect(ausgleichHoehe(48)).toBe(0);
    expect(ausgleichOben(24.25, 0)).toBe(0);
    // Genau gerechnet, aber auf 1/64 px: was sich nur in der Rechenungenauigkeit unterscheidet, ist gleich.
    expect(ausgleichHoehe(143.5 + 1e-9)).toBe(ausgleichHoehe(143.5));
  });

  it('die Spalte schrumpft auf ganze Zellen, mindestens eine', () => {
    expect(taktBreite(1128)).toBe(1128);
    expect(taktBreite(694)).toBe(672);
    expect(taktBreite(358)).toBe(336);
    expect(taktBreite(10)).toBe(24);
  });
});

describe('dieselbe Liste der Blätter in CSS und JavaScript', () => {
  const css = readFileSync('src/styles/lot-blatt.css', 'utf8');
  it('jeder Teil des Selektors steht in lot-blatt.css', () => {
    for (const teil of BLATT_SELEKTOR.split(/,\s(?=\.inhalt)/)) expect(css, teil).toContain(teil);
  });
  it('der Taktgeber richtet die Blätter und die Kontextspalten von Akte und Beleg aus', () => {
    expect(TAKT_SELEKTOR.startsWith(BLATT_SELEKTOR)).toBe(true);
    expect(TAKT_SELEKTOR).toContain('.akten-kontext, .beleg-kontext, .plattform-kontext');
  });
  it('das Layout hält den Takt auf der Arbeitsfläche', () => {
    expect(readFileSync('src/app/Layout.tsx', 'utf8')).toMatch(/return main \? taktHalten\(main\) : undefined;/);
  });
});

/** Eine nachgebildete Seite: jsdom rechnet kein Layout, also legt der Test die Lage fest. */
function seite(lage: { oben: number; hoehe: number }) {
  document.body.innerHTML = `
    <main class="hauptflaeche" style="background-position: 40px 24px">
      <div class="inhalt" style="padding-left: 40px; padding-right: 40px">
        <div class="stapel">
          <section class="panel karte" id="blatt"><p>Inhalt</p></section>
        </div>
      </div>
    </main>`;
  const flaeche = document.querySelector<HTMLElement>('.hauptflaeche')!;
  const inhalt = document.querySelector<HTMLElement>('.inhalt')!;
  const blatt = document.getElementById('blatt')!;
  flaeche.getBoundingClientRect = () => ({ top: 0, left: 232 }) as DOMRect;
  Object.defineProperty(inhalt, 'clientWidth', { value: 1208, configurable: true });
  // Wie im Browser: der gesetzte Ausgleich verschiebt das Blatt und macht es höher.
  blatt.getBoundingClientRect = () =>
    ({ top: lage.oben + Number(blatt.dataset.taktOben ?? 0), height: lage.hoehe + Number(blatt.dataset.taktUnten ?? 0), left: 272 }) as DOMRect;
  return { flaeche, inhalt, blatt };
}

describe('ausrichten', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('setzt die Spalte auf ganze Zellen, die Oberkante und die Höhe des Blatts auf Linien', () => {
    const { flaeche, inhalt, blatt } = seite({ oben: 250, hoehe: 100 });
    ausrichten(flaeche);
    expect(inhalt.style.getPropertyValue('--takt-breite')).toBe('1128px');
    expect(blatt.style.marginTop).toBe('14px');
    expect(blatt.style.paddingBottom).toBe('20px');
  });

  it('sagt, wie weit ein Balken von der Spalte bis an den rechten Rand reicht (E47)', () => {
    // 1208 breit, 40 Polster links: die Spalte misst 1128 (47 Zellen), bis zum Rand fehlen 40.
    const { flaeche, inhalt } = seite({ oben: 264, hoehe: 96 });
    ausrichten(flaeche);
    expect(inhalt.style.getPropertyValue('--takt-auslauf')).toBe('-40px');
    // Wie am Handy bei 390 px: 16 Polster, Spalte 336 — der Rest der angebrochenen Zelle kommt dazu.
    Object.defineProperty(inhalt, 'clientWidth', { value: 390, configurable: true });
    inhalt.style.paddingLeft = '16px';
    inhalt.style.paddingRight = '16px';
    ausrichten(flaeche);
    expect(inhalt.style.getPropertyValue('--takt-breite')).toBe('336px');
    expect(inhalt.style.getPropertyValue('--takt-auslauf')).toBe('-38px');
  });

  it('am Tablet teilt sich der Rest der Zelle auf beide Ränder auf, das Raster rückt mit — auch beim zweiten Lauf', () => {
    // Gegenprobe: ohne Versatz blieben links 24 und rechts 46 px (834 px Schirm, 92 px Leiste).
    const { flaeche, inhalt } = seite({ oben: 264, hoehe: 96 });
    Object.defineProperty(flaeche, 'clientWidth', { value: 742, configurable: true });
    Object.defineProperty(inhalt, 'clientWidth', { get: () => 742 - Number(flaeche.dataset.taktVersatz ?? 0), configurable: true });
    inhalt.style.paddingLeft = '24px';
    inhalt.style.paddingRight = '24px';
    for (let i = 0; i < 2; i += 1) {
      ausrichten(flaeche);
      expect(inhalt.style.getPropertyValue('--takt-breite')).toBe('672px');
      expect(flaeche.style.getPropertyValue('--takt-versatz')).toBe('11px');
      expect(inhalt.style.getPropertyValue('--takt-auslauf')).toBe('-35px');
      expect(flaeche.style.backgroundPosition).toBe('51px 24px');
    }
  });

  it('am breiten Schirm, wo die Spalte links steht, gibt es keinen Versatz', () => {
    const { flaeche, inhalt } = seite({ oben: 264, hoehe: 96 });
    Object.defineProperty(flaeche, 'clientWidth', { value: 1688, configurable: true });
    Object.defineProperty(inhalt, 'clientWidth', { value: 1240, configurable: true });
    ausrichten(flaeche);
    expect(flaeche.style.getPropertyValue('--takt-versatz')).toBe('');
  });

  it('am Handy reicht die Spalte gleichmäßig an beide Ränder — gerundet wird erst ab dem Tablet', () => {
    // Gegenprobe: auf ganze Zellen gerundet stand ein Blatt bei 390 px rechts 38 px statt 16 px vom Rand.
    const { flaeche, inhalt } = seite({ oben: 264, hoehe: 96 });
    Object.defineProperty(inhalt, 'clientWidth', { value: 390, configurable: true });
    inhalt.style.paddingLeft = '16px';
    inhalt.style.paddingRight = '16px';
    const vorher = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q === '(max-width: 759px)', media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      ausrichten(flaeche);
      expect(inhalt.style.getPropertyValue('--takt-breite')).toBe('358px');
      expect(inhalt.style.getPropertyValue('--takt-auslauf')).toBe('-16px');
    } finally {
      window.matchMedia = vorher;
    }
  });

  it('ein Blatt, das schon auf den Linien liegt, bleibt unberührt', () => {
    const { flaeche, blatt } = seite({ oben: 264, hoehe: 96 });
    ausrichten(flaeche);
    expect(blatt.style.marginTop).toBe('');
    expect(blatt.style.paddingBottom).toBe('');
  });

  it('wiederholt gerechnet bleibt es beim selben Ausgleich — der eigene zählt nicht als Grundwert', () => {
    const { flaeche, blatt } = seite({ oben: 250, hoehe: 100 });
    ausrichten(flaeche);
    ausrichten(flaeche);
    expect(blatt.style.marginTop).toBe('14px');
    expect(blatt.style.paddingBottom).toBe('20px');
  });

  it('eine zweite Runde ohne Änderung schreibt nichts — die Seite springt nicht beim Umschalten eines Filters', () => {
    const { flaeche, blatt } = seite({ oben: 250, hoehe: 100 });
    ausrichten(flaeche);
    const geschrieben: string[] = [];
    for (const name of ['marginTop', 'paddingBottom'] as const) {
      Object.defineProperty(blatt.style, name, {
        configurable: true,
        get: () => blatt.style.getPropertyValue(name === 'marginTop' ? 'margin-top' : 'padding-bottom'),
        set: (w: string) => { geschrieben.push(`${name}=${w}`); },
      });
    }
    ausrichten(flaeche);
    expect(geschrieben).toEqual([]);
  });

  it('nach einer Größenänderung des Fensters wird von vorn gemessen — der Grundwert der Breite gilt', () => {
    const { flaeche, blatt } = seite({ oben: 250, hoehe: 100 });
    ausrichten(flaeche);
    // Ab einer anderen Breite hat das Stylesheet einen anderen Grundabstand; von vorn ist der eigene Ausgleich weg.
    ausrichten(flaeche, true);
    expect(blatt.style.marginTop).toBe('14px');
    expect(blatt.dataset.taktOben).toBe('14');
  });

  it('der Block darüber gibt seinen Rand nicht mehr an das Blatt ab (kein Durchfallen)', () => {
    const { flaeche, blatt } = seite({ oben: 250, hoehe: 100 });
    ausrichten(flaeche);
    expect(blatt.parentElement!.classList.contains('takt-eigener-rand')).toBe(true);
    // Kein Inline-Stil: der schlug `[hidden]`, und verborgene Reiter blieben sichtbar.
    expect(blatt.parentElement!.style.display).toBe('');
  });

  it('gleich geblieben: Karten in Fenstern, Dialogen und in Karten sind keine Blätter', () => {
    document.body.innerHTML = `
      <main class="hauptflaeche"><div class="inhalt">
        <section class="karte" id="a"><section class="karte" id="innen"></section></section>
        <div class="fenster"><section class="karte" id="fenster"></section></div>
        <div role="dialog"><section class="karte" id="dialog"></section></div>
        <aside class="akten-kontext"><section class="karte" id="kontext"></section></aside>
      </div></main>`;
    const blaetter = [...document.querySelectorAll(BLATT_SELEKTOR)].map((e) => e.id);
    expect(blaetter).toEqual(['a']);
  });
});

describe('taktHalten', () => {
  it('rechnet neu, wenn eine Schrift nachgeladen ist — das Blatt rutscht dabei, ohne die Größe zu ändern', () => {
    // Gegenprobe: ohne den Rückruf an `document.fonts` bleibt der alte Ausgleich stehen.
    const { flaeche, blatt } = seite({ oben: 264, hoehe: 96 });
    const hoerer = new Map<string, () => void>();
    const vorher = Object.getOwnPropertyDescriptor(document, 'fonts');
    Object.defineProperty(document, 'fonts', { configurable: true, value: { addEventListener: (n: string, f: () => void) => hoerer.set(n, f), removeEventListener: (n: string) => hoerer.delete(n) } });
    const raf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = ((f: FrameRequestCallback) => { f(0); return 0; }) as typeof requestAnimationFrame;
    class RO { observe() {} unobserve() {} disconnect() {} }
    const altRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = RO;
    try {
      const ende = taktHalten(flaeche);
      expect(blatt.style.marginTop).toBe('');
      // Die Schrift ist da, der Hinweis darüber bricht anders um: das Blatt steht 10 px tiefer.
      blatt.getBoundingClientRect = () => ({ top: 274, height: 96, left: 272 }) as DOMRect;
      hoerer.get('loadingdone')!();
      expect(blatt.style.marginTop).toBe('14px');
      ende();
      expect(hoerer.has('loadingdone')).toBe(false);
    } finally {
      globalThis.requestAnimationFrame = raf;
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = altRO;
      if (vorher) Object.defineProperty(document, 'fonts', vorher); else delete (document as { fonts?: unknown }).fonts;
    }
  });

  it('ohne ResizeObserver (alte Browser, Testumgebung) tut er nichts und lässt sich trotzdem beenden', () => {
    const { flaeche, blatt } = seite({ oben: 250, hoehe: 100 });
    const vorher = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    delete (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    try {
      const ende = taktHalten(flaeche);
      expect(blatt.style.marginTop).toBe('');
      expect(() => ende()).not.toThrow();
    } finally {
      if (vorher) (globalThis as { ResizeObserver?: unknown }).ResizeObserver = vorher;
    }
  });
});
