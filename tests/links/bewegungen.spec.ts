import { test, expect, type Page, type CDPSession } from '@playwright/test';
import { mittenImMonat } from './uhr';

/*
  BEWEGUNGEN UND GESTEN (Plan 15.11.2026, Abschnitt 4 B1–B12, F15) im echten
  Browser — gegen die Vorschau, ohne Datenbank. Jsdom rechnet weder Layout
  noch Animationen; ob ein Blatt von unten kommt oder eine Zeile zusammenklappt,
  sieht nur ein Browser.

  JEDE BEWEGUNG ZWEIMAL: einmal mit Bewegung (es gibt einen Weg), einmal mit
  „Bewegung reduzieren“ (derselbe Endzustand, sofort, ohne Weg).

  Gemessen wird je Bild (`requestAnimationFrame`), nicht mit festen Pausen:
  eine Pause trifft je nach Rechner einen anderen Augenblick der Bewegung.
*/

/*
  DER WEG BILD FÜR BILD NUR IN CHROMIUM (16.11.2026). Chromium setzt den
  Start einer Animation auf das erste Bild, in dem sie gemalt wird; WebKit
  auf den Augenblick des Anlegens. Bis WebKit das nächste Bild malt, ist eine
  Bewegung von 160 ms dort schon 30 ms (gemessen hier) bis 200 ms (CI) alt —
  je nach Rechner sah eine Prüfung nur noch ihr Ende. Code und CSS der
  Bewegungen sind in beiden Maschinen dieselben; den Weg prüft deshalb
  Chromium, WebKit prüft Endbild und reduzierte Bewegung (Grenze: Gerät, in
  `docs/grenzen-durchsicht-2026-10-24.md`).
*/
const wegNurInChromium = (browserName: string) =>
  test.skip(browserName === 'webkit', 'WebKit setzt den Start beim Anlegen: der Weg Bild für Bild ist dort nicht verlässlich messbar.');

const pfad = (route: string, rolle = 'Administrator') => `./?pfad=${encodeURIComponent(route)}&rolle=${rolle}`;

/** Die Beobachter der Bewegungen laden nach dem ersten Bild nach (`Layout`): erst danach wirken sie. */
const beobachterBereit = async (page: Page) => {
  await expect(page.locator('[data-bewegungen]')).toHaveCount(1);
  // Und die Hausschrift: tauscht sie die Ersatzschrift erst danach, liegen die gemessenen Stellen daneben.
  await page.evaluate(() => document.fonts.ready.then(() => true));
};

/**
 * Je Bild einen Wert aufzeichnen — ab dem Bild, in dem das Element (wieder)
 * da ist, `ms` lang; verschwindet es, endet die Spur mit „—“.
 */
async function aufzeichnen(page: Page, sel: string, eigenschaft: 'transform' | 'opacity', ms = 420) {
  await page.evaluate(([sel, eigenschaft, ms]) => {
    const w = window as unknown as { spur: Array<[number, string]>; spurFertig: boolean };
    w.spur = [];
    w.spurFertig = false;
    let t0 = -1;
    const bild = () => {
      const el = document.querySelector(sel as string);
      if (el && t0 < 0) t0 = performance.now();
      if (t0 >= 0) w.spur.push([performance.now() - t0, el ? getComputedStyle(el)[eigenschaft as 'transform'] : '—']);
      /*
        Erscheint das Element nie (schon wieder zu, bevor ein Bild es zeigte),
        endet die Spur nach 15 s leer statt nie. Bis 30.11.2026 waren es 2 s —
        gezählt ab hier, also VOR dem Klick: unter Last in der CI (Klick
        wartet, der Vorschau-Server liefert das Blatt erst beim ersten Öffnen)
        war das Fenster vorbei, bevor das Blatt kam, und die Spur blieb leer
        (B1 „reduzierte Bewegung“: 0 Bilder). Gemessen wird weiter ab dem
        ersten Bild mit Element; das Fenster schützt nur vor dem Hängen.
      */
      /*
        BIS DIE BEWEGUNG STEHT, mindestens `ms` (25.12.2026): ein Blatt fährt
        jetzt 340 ms, und das ab dem ersten gezeichneten Bild. Unter Last ist
        das nach 420 ms noch nicht zu Ende, und das letzte Bild der Spur wäre
        nicht das Endbild. Bliebe sie hängen, steht sie nach 5 s noch daneben.
      */
      const laeuft = !!el && el.getAnimations().some((a) => a.playState !== 'finished') && performance.now() - t0 < 5000;
      if (t0 < 0 ? performance.now() - start < 15_000 : (laeuft || performance.now() - t0 < (ms as number)) && el) requestAnimationFrame(bild);
      else w.spurFertig = true;
    };
    const start = performance.now();
    requestAnimationFrame(bild);
  }, [sel, eigenschaft, ms] as const);
}
async function spur(page: Page): Promise<Array<[number, string]>> {
  await page.waitForFunction(() => (window as unknown as { spurFertig: boolean }).spurFertig);
  return page.evaluate(() => (window as unknown as { spur: Array<[number, string]> }).spur);
}
/** Verschiebung aus einer Matrix: [x, y]. `none` und `—` zählen als 0. */
function versatz(m: string): [number, number] {
  const z = /matrix\(([^)]+)\)/.exec(m)?.[1].split(',').map(Number);
  return z ? [z[4], z[5]] : [0, 0];
}

test.describe('B1 Blatt von unten', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('fährt von unten herein und steht am Ende ohne Versatz', async ({ page, browserName }) => {
    wegNurInChromium(browserName);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/'));
    await expect(page.locator('.unten button').filter({ hasText: 'Mehr' })).toBeVisible();
    await aufzeichnen(page, '.blatt', 'transform');
    await page.locator('.unten button').filter({ hasText: 'Mehr' }).click();
    const s = (await spur(page)).filter(([, m]) => m !== '—').map(([, m]) => versatz(m)[1]);
    expect(Math.max(...s)).toBeGreaterThan(100);
    expect(s[s.length - 1]).toBe(0);
    // Von unten herauf: der Versatz nimmt nur ab.
    for (let i = 1; i < s.length; i++) expect(s[i]).toBeLessThanOrEqual(s[i - 1] + 0.5);
  });

  test('schließt nach unten und gibt erst danach den Platz frei', async ({ page, browserName }) => {
    wegNurInChromium(browserName);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/'));
    await page.locator('.unten button').filter({ hasText: 'Mehr' }).click();
    const dialog = page.getByRole('dialog', { name: 'Weitere Bereiche', exact: true });
    await expect(dialog).toBeVisible();
    /*
      AN DER FAHRT GEMESSEN, NICHT AN GEZEICHNETEN BILDERN (25.12.2026): unter
      Last fielen die 200 ms ganz zwischen zwei Bilder. Sobald das Schließen
      beginnt, wird die Fahrt kurz an Anfang, Mitte und Ende gestellt und
      zurück. Steht das Blatt dann nicht mehr da oder fährt es nicht, bleibt
      die Messung leer. Gegenprobe: ohne die Regel zu `data-phase=schliesst`
      in `lot-bewegung.css` ist sie es.
    */
    await page.evaluate(() => {
      const w = window as unknown as { weg: number[] | null };
      w.weg = null;
      new MutationObserver((eintraege) => {
        for (const e of eintraege) {
          const flaeche = e.target as HTMLElement;
          const blatt = flaeche.dataset.phase === 'schliesst' ? flaeche.querySelector(':scope > .blatt') : null;
          const fahrt = blatt?.getAnimations().find((a) => (a as CSSAnimation).animationName === 'blatt-hinaus');
          if (!blatt || !fahrt) continue;
          const jetzt = fahrt.currentTime;
          const dauer = Number(fahrt.effect!.getComputedTiming().duration);
          w.weg = [0, 0.5, 1].map((teil) => { fahrt.currentTime = dauer * teil; return new DOMMatrix(getComputedStyle(blatt).transform).m42; });
          fahrt.currentTime = jetzt;
        }
      }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-phase'] });
    });
    const hoehe = (await page.locator('.blatt').boundingBox())!.height;
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    const weg = await page.evaluate(() => (window as unknown as { weg: number[] | null }).weg);
    expect(weg).toHaveLength(3);
    expect(weg![0]).toBe(0);
    expect(weg![1]).toBeGreaterThan(20);
    expect(weg![1]).toBeLessThan(hoehe);
    expect(weg![2]).toBeCloseTo(hoehe, 0);
  });

  test('weggezogen fährt es aus der Lage des Fingers weiter, ohne zurückzuspringen', async ({ page, browserName }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/'));
    await page.locator('.unten button').filter({ hasText: 'Mehr' }).click();
    // Gegriffen wird, wo das Blatt dann steht: nach festen 400 ms fuhr es unter Last noch, und die Maus zog ins Leere (CI, WebKit).
    await expect.poll(() => page.locator('.blatt').evaluate((b) => b.getAnimations().length)).toBe(0);
    const griff = (await page.locator('.blatt-griff').boundingBox())!;
    await page.mouse.move(griff.x + griff.width / 2, griff.y + 8);
    await page.mouse.down();
    await page.mouse.move(griff.x + griff.width / 2, griff.y + 168, { steps: 10 });
    // Bis das Blatt weg ist, nicht 300 ms lang: unter Last kam das Loslassen erst danach an. Die Zahl schützt nur vor dem Hängen.
    await aufzeichnen(page, '.blatt', 'transform', 10_000);
    await page.mouse.up();
    const s = (await spur(page)).filter(([, m]) => m !== '—').map(([, m]) => versatz(m)[1]);
    // Der Weg nur in Chromium (siehe oben); dass das Blatt zugeht, überall.
    if (browserName !== 'webkit') {
      expect(s[0]).toBeGreaterThan(140);
      for (let i = 1; i < s.length; i++) expect(s[i]).toBeGreaterThanOrEqual(s[i - 1] - 0.5);
    }
    await expect(page.getByRole('dialog', { name: 'Weitere Bereiche', exact: true })).toHaveCount(0);
  });

  test('mit reduzierter Bewegung steht es sofort da — dasselbe Endbild', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(pfad('/'));
    await expect(page.locator('.unten button').filter({ hasText: 'Mehr' })).toBeVisible();
    await aufzeichnen(page, '.blatt', 'transform');
    await page.locator('.unten button').filter({ hasText: 'Mehr' }).click();
    const s = (await spur(page)).filter(([, m]) => m !== '—').map(([, m]) => versatz(m)[1]);
    expect(s.length).toBeGreaterThan(0);
    expect(Math.max(...s)).toBe(0);
  });
});

test.describe('B1 Seitenfenster ab dem Tablet', () => {
  test.use({ viewport: { width: 834, height: 1112 }, hasTouch: true });
  test('kommt von rechts', async ({ page, browserName }) => {
    wegNurInChromium(browserName);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/invoices'));
    await expect(page.getByRole('button', { name: 'Hilfe zu dieser Seite' }).first()).toBeVisible();
    await aufzeichnen(page, '.fenster', 'transform');
    await page.getByRole('button', { name: 'Hilfe zu dieser Seite' }).first().click();
    const s = (await spur(page)).filter(([, m]) => m !== '—').map(([, m]) => versatz(m));
    expect(Math.max(...s.map(([x]) => x))).toBeGreaterThan(100);
    expect(Math.max(...s.map(([, y]) => Math.abs(y)))).toBe(0);
    expect(s[s.length - 1]).toEqual([0, 0]);
  });
});

/** Eine Liste mit mindestens vier Zeilen auf der Seite: ihre Zeilen in DOM-Reihenfolge. */
async function listeMitZeilen(page: Page) {
  await beobachterBereit(page);
  await page.waitForFunction(() => [...document.querySelectorAll('ul')].some((u) => u.querySelectorAll(':scope > li.zeile').length >= 4));
  // Die Ruhe nach dem Seitenwechsel abwarten (`zeilenflussRuhe`).
  await page.waitForTimeout(700);
}

async function zeitenOeffnen(page: Page) {
  await mittenImMonat(page);
  await page.goto(pfad('/time'));
  await listeMitZeilen(page);
  /*
    ERST MESSEN, WENN DIE SEITE STEHT. Der Saldo im Seitenkopf kommt nach den
    Zeilen; trifft er während der Messung ein, rückt die Liste mit ihm auf die
    nächste Rasterlinie — eine Bewegung, die mit dem Auf- und Zuklappen nichts
    zu tun hat (WebKit unter Last: 826, 815, 0 statt 815, 0).
  */
  await expect(page.locator('.plankopf .lage-punkt-laedt')).toHaveCount(0);
  await page.evaluate(() => new Promise<void>((fertig) => {
    const lage = () => document.querySelector('.abschnitt')!.getBoundingClientRect().top + window.scrollY;
    let zuletzt = lage(), ruhig = 0;
    const bild = () => {
      const jetzt = lage();
      ruhig = jetzt === zuletzt ? ruhig + 1 : 0;
      zuletzt = jetzt;
      if (ruhig < 5) requestAnimationFrame(bild); else fertig();
    };
    requestAnimationFrame(bild);
  }));
}

test.describe('B2 Zeile verschwindet', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  for (const reduziert of [false, true]) test(`klappt zusammen, Nachbarn rücken nach${reduziert ? ' — reduziert: sofort, dasselbe Endbild' : ''}`, async ({ page, browserName }) => {
    await page.emulateMedia({ reducedMotion: reduziert ? 'reduce' : 'no-preference' });
    await zeitenOeffnen(page);
    const ergebnis = await page.evaluate(async () => {
      const ul = [...document.querySelectorAll('ul')].find((u) => u.querySelectorAll(':scope > li.zeile').length >= 4)!;
      const zeilen = [...ul.querySelectorAll<HTMLElement>(':scope > li.zeile')];
      const weg = zeilen[1], nachbar = zeilen[2];
      const hoehe = weg.getBoundingClientRect().height;
      /*
        DIE LAGE IN DER LISTE, NICHT IM FENSTER (17.11.2026). Über der Liste
        lädt die Seite noch nach — der Stand im Seitenkopf, ein Hinweis, der
        von „fehlt“ auf „Achtung“ wechselt. Auf einem langsamen Läufer kam das
        nach den 700 ms Ruhe; die Liste rutschte dann um 13 oder 133 px, und
        der Nachbar stand scheinbar falsch (WebKit in der CI, lokal unter Last
        auch auf `main`). Gefragt ist nur: rückt der Nachbar in seiner Liste
        um die Zeile nach?
      */
      const inListe = () => nachbar.getBoundingClientRect().top - ul.getBoundingClientRect().top;
      const vorher = inListe();
      const bilder: Array<{ geist: boolean; y: number }> = [];
      const bildNehmen = () => {
        const t = getComputedStyle(nachbar).transform;
        bilder.push({ geist: !!ul.querySelector('[data-geist]'), y: t === 'none' ? 0 : new DOMMatrixReadOnly(t).m42 });
      };
      // React nimmt eine Zeile heraus — hier von Hand, derselbe Eingriff im DOM.
      weg.remove();
      /*
        Das erste Bild gleich nach dem Beobachter der App (er läuft als
        Mikroaufgabe, bevor diese hier dran ist), nicht erst im nächsten
        Bild: das Abbild lebt 160 ms, und unter Last dauert ein Bild länger.
      */
      await new Promise<void>((fertig) => queueMicrotask(fertig));
      bildNehmen();
      const t0 = performance.now();
      await new Promise<void>((fertig) => {
        const bild = () => {
          bildNehmen();
          if (performance.now() - t0 < 400) requestAnimationFrame(bild); else fertig();
        };
        requestAnimationFrame(bild);
      });
      /*
        DASS DAS ABBILD GEHT, nicht wann (24.12.2026): sein Ende meldet der
        Browser mit einem Bild, und unter Last kam das in WebKit erst nach den
        400 ms. Bliebe es wirklich stehen, ist es nach 5 s noch da.
      */
      const ende = performance.now() + 5000;
      // Und der Nachbar: er gleitet für sich, das Abbild kann vor ihm fertig sein (WebKit unter Last: 5 px Rest, 25.12.2026).
      while ((ul.querySelector('[data-geist]') || nachbar.getAnimations().length > 0) && performance.now() < ende) await new Promise((r) => setTimeout(r, 50));
      const geist = ul.querySelector('[data-geist]');
      return { hoehe, vorher, bilder, geistAmEnde: !!geist, endeOben: inListe() };
    });
    // Am Ende: die Lücke ist zu, kein Abbild bleibt — mit und ohne Bewegung gleich.
    expect(ergebnis.geistAmEnde).toBe(false);
    expect(Math.abs(ergebnis.vorher - ergebnis.hoehe - ergebnis.endeOben)).toBeLessThan(1.5);
    if (reduziert) {
      expect(ergebnis.bilder.every((b) => !b.geist && b.y === 0)).toBe(true);
    } else if (browserName !== 'webkit') {
      // Der Weg nur in Chromium (siehe oben); das Endbild oben gilt überall.
      expect(ergebnis.bilder[0].geist).toBe(true);
      // Der Nachbar startet an seiner alten Stelle (sichtbar) und gleitet hinauf.
      expect(ergebnis.bilder[0].y).toBeGreaterThan(ergebnis.hoehe * 0.5);
      for (let i = 1; i < ergebnis.bilder.length; i++) expect(ergebnis.bilder[i].y).toBeLessThanOrEqual(ergebnis.bilder[i - 1].y + 0.5);
      expect(ergebnis.bilder[ergebnis.bilder.length - 1].y).toBe(0);
    }
  });

  test('das Abbild ist stumm und nicht bedienbar; der Fokus geht auf die nächste Zeile', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await zeitenOeffnen(page);
    const r = await page.evaluate(() => {
      const ul = [...document.querySelectorAll('ul')].find((u) => u.querySelectorAll(':scope > li.zeile').length >= 4)!;
      const zeilen = [...ul.querySelectorAll<HTMLElement>(':scope > li.zeile')];
      const ziel = zeilen[1].querySelector<HTMLElement>('a, button')!;
      ziel.focus();
      const naechstes = zeilen[2].querySelector<HTMLElement>('a, button')!;
      zeilen[1].remove();
      // Gleich nach dem Beobachter der App, nicht im nächsten Bild: das Abbild lebt 160 ms, ein Bild unter Last länger.
      return new Promise<{ aria: string | null; inert: boolean; ids: number; fokusNaechste: boolean }>((fertig) => queueMicrotask(() => {
        const g = ul.querySelector<HTMLElement>('[data-geist]');
        fertig({ aria: g?.getAttribute('aria-hidden') ?? null, inert: !!g?.hasAttribute('inert'), ids: g ? g.querySelectorAll('[id]').length + (g.id ? 1 : 0) : -1, fokusNaechste: document.activeElement === naechstes });
      }));
    });
    expect(r).toEqual({ aria: 'true', inert: true, ids: 0, fokusNaechste: true });
  });

  test('ein Austausch vieler Zeilen (Filter) bewegt nichts', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await zeitenOeffnen(page);
    const geister = await page.evaluate(() => {
      const ul = [...document.querySelectorAll('ul')].find((u) => u.querySelectorAll(':scope > li.zeile').length >= 4)!;
      for (const z of [...ul.querySelectorAll(':scope > li.zeile')].slice(0, 4)) z.remove();
      // Gleich nach dem Beobachter der App: ein Abbild, das unter Last schon vor dem nächsten Bild wieder ginge, zählt auch.
      return new Promise<number>((fertig) => queueMicrotask(() => fertig(ul.querySelectorAll('[data-geist]').length)));
    });
    expect(geister).toBe(0);
  });
});

test.describe('B3 Zeile kommt dazu', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  /** Eine neue Zeile an zweiter Stelle — so, wie React sie einfügt. */
  const einfuegen = (page: Page, art: 'neu' | 'umstellen' | 'leere-liste') => page.evaluate(async (art) => {
    const ul = [...document.querySelectorAll('ul')].find((u) => u.querySelectorAll(':scope > li.zeile').length >= 4)!;
    const zeilen = [...ul.querySelectorAll<HTMLElement>(':scope > li.zeile')];
    const nachbar = zeilen[1];
    let neu: HTMLElement;
    if (art === 'umstellen') {
      neu = zeilen[3];
      ul.insertBefore(neu, nachbar);
    } else if (art === 'leere-liste') {
      const leer = document.createElement('ul');
      ul.after(leer);
      neu = zeilen[0].cloneNode(true) as HTMLElement;
      leer.append(neu, zeilen[1].cloneNode(true));
    } else {
      neu = zeilen[0].cloneNode(true) as HTMLElement;
      ul.insertBefore(neu, nachbar);
    }
    const auswahl = getComputedStyle(document.documentElement).getPropertyValue('--auswahl').trim();
    const probe = document.createElement('i'); probe.style.color = auswahl; document.body.append(probe);
    const auswahlRgb = getComputedStyle(probe).color; probe.remove();
    const bilder: Array<{ deck: number; grund: string; y: number }> = [];
    const t0 = performance.now();
    await new Promise<void>((fertig) => {
      const bild = () => {
        const t = getComputedStyle(nachbar).transform;
        bilder.push({ deck: Number(getComputedStyle(neu).opacity), grund: getComputedStyle(neu).backgroundColor, y: t === 'none' ? 0 : new DOMMatrixReadOnly(t).m42 });
        if (performance.now() - t0 < 300) requestAnimationFrame(bild); else fertig();
      };
      requestAnimationFrame(bild);
    });
    /*
      DAS ENDBILD NACH DEM ENDE DER BEWEGUNG, NICHT NACH 300 MS UHRZEIT
      (17.11.2026). Eine Bewegung beginnt erst mit dem nächsten gezeichneten
      Bild; unter Last kam das spät, und nach 300 ms lief sie noch (WebKit,
      lokal unter Last). Gewartet wird auf genau die Bewegungen der beiden
      Zeilen — läuft keine, ist das sofort.
    */
    await Promise.all([...neu.getAnimations(), ...nachbar.getAnimations()]
      .filter((a) => a.effect?.getTiming().iterations !== Infinity)
      .map((a) => a.finished.catch(() => undefined)));
    const t = getComputedStyle(nachbar).transform;
    bilder.push({ deck: Number(getComputedStyle(neu).opacity), grund: getComputedStyle(neu).backgroundColor, y: t === 'none' ? 0 : new DOMMatrixReadOnly(t).m42 });
    return { bilder, auswahlRgb };
  }, art);

  test('blendet ein, trägt kurz die Auswahlfläche, Nachbarn rücken von oben nach', async ({ page, browserName }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await zeitenOeffnen(page);
    const { bilder, auswahlRgb } = await einfuegen(page, 'neu');
    // Der Weg nur in Chromium (siehe oben); das Endbild gilt überall.
    if (browserName !== 'webkit') {
      expect(bilder[0].deck).toBeLessThan(1);
      expect(bilder[0].grund).toBe(auswahlRgb);
      expect(bilder[0].y).toBeLessThan(-10);
    }
    expect(bilder[bilder.length - 1].y).toBe(0);
    expect(bilder[bilder.length - 1].deck).toBe(1);
  });

  test('mit reduzierter Bewegung steht sie sofort da, ohne Markierung', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await zeitenOeffnen(page);
    const { bilder, auswahlRgb } = await einfuegen(page, 'neu');
    expect(bilder.every((b) => b.deck === 1 && b.y === 0 && b.grund !== auswahlRgb)).toBe(true);
  });

  test('gleich geblieben: umgestellte Zeilen und das erste Füllen einer Liste werden nicht markiert', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await zeitenOeffnen(page);
    for (const art of ['umstellen', 'leere-liste'] as const) {
      const { bilder, auswahlRgb } = await einfuegen(page, art);
      expect(bilder.every((b) => b.deck === 1 && b.grund !== auswahlRgb), art).toBe(true);
    }
  });
});

test.describe('B5 Unterlinie gleitet', () => {
  for (const fall of [
    { route: '/settings/firma', role: 'link' as const, name: 'Personal', breite: 390 },
    { route: '/customers/k1', role: 'tab' as const, name: 'Stammdaten', breite: 390 },
    { route: '/invoices', role: 'button' as const, name: 'Erledigt', breite: 1440 },
  ]) for (const reduziert of [false, true]) test(`${fall.route} → ${fall.name}${reduziert ? ' — reduziert: sofort' : ''}`, async ({ page, browserName }) => {
    if (!reduziert) wegNurInChromium(browserName);
    await page.setViewportSize({ width: fall.breite, height: 900 });
    await page.emulateMedia({ reducedMotion: reduziert ? 'reduce' : 'no-preference' });
    await page.goto(pfad(fall.route));
    const wahl = page.getByRole(fall.role, { name: fall.name, exact: true });
    await expect(wahl).toBeVisible();
    await beobachterBereit(page);
    /*
      AUFGEZEICHNET WIRD BIS 700 MS NACH DEM WECHSEL, nicht ab dem Start der
      Aufnahme: der Unterreiter einer Einstellungsseite kommt erst mit ihrem
      Baustein, und der lädt beim ersten Mal (Entwicklungsserver, kalt) über
      eine halbe Sekunde. Der Wechsel ist der Zustand, auf den es ankommt —
      Strich (160 ms) und Aufräumen (200 ms) liegen sicher in den 700 ms danach.
    */
    await page.evaluate((name) => {
      const w = window as unknown as { striche: number[]; strichFertig: boolean };
      w.striche = []; w.strichFertig = false;
      const t0 = performance.now();
      let gewechselt = 0;
      const aktiv = () => [...document.querySelectorAll('[aria-current="page"], [aria-selected="true"], .segment-an')]
        .some((el) => el.textContent?.trim() === name);
      const bild = () => {
        const s = document.querySelector<HTMLElement>('[data-unterlinie]');
        const t = s ? getComputedStyle(s).transform : null;
        w.striche.push(s ? (t === 'none' ? 0 : new DOMMatrixReadOnly(t!).m41) : NaN);
        const jetzt = performance.now();
        if (!gewechselt && aktiv()) gewechselt = jetzt;
        if ((gewechselt && jetzt - gewechselt >= 700) || jetzt - t0 > 5000) w.strichFertig = true;
        else requestAnimationFrame(bild);
      };
      requestAnimationFrame(bild);
    }, fall.name);
    await wahl.click();
    await page.waitForFunction(() => (window as unknown as { strichFertig: boolean }).strichFertig);
    const striche = await page.evaluate(() => (window as unknown as { striche: number[] }).striche);
    const da = striche.filter((x) => !Number.isNaN(x));
    if (reduziert) expect(da).toEqual([]);
    else {
      expect(Math.max(...da.map(Math.abs))).toBeGreaterThan(8);
      expect(da[da.length - 1]).toBe(0);
    }
    // Am Ende: kein Strich mehr, die Kante gehört wieder dem Reiter — im Segment (V11) die Fläche dem Filter.
    expect(Number.isNaN(striche[striche.length - 1])).toBe(true);
    const kante = await wahl.evaluate((el) => (el.classList.contains('segment-an')
      ? getComputedStyle(el, '::before').backgroundColor : getComputedStyle(el).borderBottomColor));
    expect(kante).not.toBe('rgba(0, 0, 0, 0)');
  });
});

test.describe('B7 Arbeitstag Start/Pause/Stopp', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  /** Den Tag starten und je Bild aufzeichnen: Fläche, Deckkraft des Inhalts, Lage des neuen Knopfs. */
  async function starten(page: Page) {
    await page.goto(pfad('/', 'Mitarbeiter') + '&module=zeiterfassung.timer');
    const start = page.getByRole('button', { name: 'Arbeitstag starten' });
    await expect(start).toBeVisible();
    await page.evaluate(() => {
      const w = window as unknown as { tag: Array<{ stand?: string; deck: number; knopf: string }>; tagFertig: boolean };
      w.tag = []; w.tagFertig = false;
      let t0 = -1;
      const bild = () => {
        const a = document.querySelector<HTMLElement>('.arbeitstag')!;
        const lauf = a.querySelector('.arbeitstag-lauf');
        if (lauf && t0 < 0) t0 = performance.now();
        if (t0 >= 0) {
          const k = a.querySelector('.arbeitstag-knoepfe .rund-knopf');
          w.tag.push({ stand: a.dataset.stand, deck: Number(getComputedStyle(lauf!).opacity), knopf: k ? getComputedStyle(k).transform : '—' });
        }
        // Endbild nach dem Ende der Bewegungen, nicht nach Uhrzeit (wie B8); die laufende Uhr hat kein Ende und zählt nicht.
        const laeuft = a.getAnimations({ subtree: true }).some((x) => x.playState === 'running' && x.effect?.getTiming().iterations !== Infinity);
        if (t0 < 0 || performance.now() - t0 < (laeuft ? 5000 : 300)) requestAnimationFrame(bild); else w.tagFertig = true;
      };
      requestAnimationFrame(bild);
    });
    await start.click();
    await page.waitForFunction(() => (window as unknown as { tagFertig: boolean }).tagFertig);
    return page.evaluate(() => (window as unknown as { tag: Array<{ stand?: string; deck: number; knopf: string }> }).tag);
  }

  test('der Inhalt blendet mit der Fläche ein, der neue Knopf kommt aus der Verkleinerung', async ({ page, browserName }) => {
    wegNurInChromium(browserName);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const tag = await starten(page);
    expect(tag[0].stand).toBe('laeuft');
    expect(tag[0].deck).toBeLessThan(0.5);
    expect(tag[0].knopf).not.toBe('none');
    expect(tag[tag.length - 1]).toEqual({ stand: 'laeuft', deck: 1, knopf: 'none' });
    // Die Knöpfe sind währenddessen bedienbar: „Pause“ greift sofort.
    await page.getByRole('button', { name: 'Pause beginnen' }).click();
    await expect(page.locator('.arbeitstag')).toHaveAttribute('data-stand', 'pause');
  });

  test('mit reduzierter Bewegung wechselt alles sofort', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const tag = await starten(page);
    expect(tag.every((b) => b.stand === 'laeuft' && b.deck === 1 && b.knopf === 'none')).toBe(true);
  });
});

test.describe('B4 Speichern bestätigt', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  async function aendernUndSpeichern(page: Page) {
    await page.goto(pfad('/settings/firma'));
    const feld = page.getByLabel('Bank', { exact: true });
    await expect(feld).toBeVisible();
    await feld.fill('Prüfbank Wien');
    const leiste = page.locator('.aktionsleiste').last();
    await expect(leiste).not.toHaveAttribute('data-ruht');
    await page.evaluate(() => {
      const w = window as unknown as { haken: number[]; hakenFertig: boolean };
      w.haken = []; w.hakenFertig = false;
      let t0 = -1;
      const bild = () => {
        const p = document.querySelector('.lot-knopf[data-zustand=gespeichert] svg path');
        if (p && t0 < 0) t0 = performance.now();
        if (p) w.haken.push(parseFloat(getComputedStyle(p).strokeDashoffset) || 0);
        // Endbild nach dem Ende der Bewegung, nicht nach Uhrzeit (wie B8). Nur was läuft: der fertige Haken hält sein Endbild und zählte sonst weiter.
        if (t0 < 0 || performance.now() - t0 < (p?.getAnimations().some((x) => x.playState === 'running') ? 5000 : 200)) requestAnimationFrame(bild); else w.hakenFertig = true;
      };
      requestAnimationFrame(bild);
      /*
        Die Lage der Leiste wird ab dem Moment gezählt, in dem sie ruht — in
        der Seite, nicht vom Test aus. Vorher begann die Zählung erst nach
        „Gespeichert“ und dem Haken; auf einem langsamen Läufer (WebKit, CI)
        lag dann schon die Lesezeit von 1,2 s dahinter, und es gab nur noch
        das Bild „weg“.
      */
      const w2 = window as unknown as { lagen: string[]; lagenFertig: boolean };
      w2.lagen = []; w2.lagenFertig = false;
      let r0 = -1;
      const lage = () => {
        const el = [...document.querySelectorAll<HTMLElement>('.aktionsleiste')].pop();
        if (el?.hasAttribute('data-ruht') && r0 < 0) r0 = performance.now();
        if (el && r0 >= 0) {
          const t = getComputedStyle(el).transform;
          w2.lagen.push(`${getComputedStyle(el).opacity} ${t === 'none' ? 0 : Math.round(new DOMMatrixReadOnly(t).m42)}`);
        }
        if (r0 < 0 || performance.now() - r0 < 1700) requestAnimationFrame(lage); else w2.lagenFertig = true;
      };
      requestAnimationFrame(lage);
    });
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Gespeichert' })).toBeVisible();
    await page.waitForFunction(() => (window as unknown as { hakenFertig: boolean }).hakenFertig);
    return { leiste, feld, haken: await page.evaluate(() => (window as unknown as { haken: number[] }).haken) };
  }

  test('der Haken zeichnet sich, dann zieht sich die Leiste zurück; eine Änderung holt sie sofort', async ({ page, browserName }) => {
    wegNurInChromium(browserName);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const { leiste, feld, haken } = await aendernUndSpeichern(page);
    expect(haken[0]).toBeGreaterThan(5);
    expect(haken[haken.length - 1]).toBe(0);
    await expect(leiste).toHaveAttribute('data-ruht', '');
    // Erst bleibt sie lesbar stehen …
    expect(await leiste.evaluate((el) => getComputedStyle(el).visibility)).toBe('visible');
    // … dann ist sie weg und nimmt keinen Tipp mehr an.
    await expect.poll(() => leiste.evaluate((el) => getComputedStyle(el).visibility), { timeout: 3000 }).toBe('hidden');
    expect(await leiste.evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42)).toBeGreaterThan(20);
    await feld.fill('Prüfbank Graz');
    await expect(leiste).not.toHaveAttribute('data-ruht');
    expect(await leiste.evaluate((el) => getComputedStyle(el).visibility)).toBe('visible');
    await expect(page.getByRole('button', { name: 'Speichern', exact: true })).toBeVisible();
  });

  test('mit reduzierter Bewegung: Haken sofort, nach der Lesezeit ist die Leiste ohne Weg verschwunden', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { leiste, haken } = await aendernUndSpeichern(page);
    expect(Math.max(...haken)).toBe(0);
    await page.waitForFunction(() => (window as unknown as { lagenFertig: boolean }).lagenFertig);
    const lagen = await page.evaluate(() => (window as unknown as { lagen: string[] }).lagen);
    // Nur zwei Bilder: stehend, dann weg — kein Zwischenstand.
    expect([...new Set(lagen)].length).toBe(2);
    expect(lagen[0]).toBe('1 0');
    expect(lagen[lagen.length - 1]).toMatch(/^0 [1-9]\d+$/);
    await expect.poll(() => leiste.evaluate((el) => getComputedStyle(el).visibility)).toBe('hidden');
  });

  test('gleich geblieben: am Schreibtisch bleibt die Leiste stehen', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { leiste } = await aendernUndSpeichern(page);
    await page.waitForTimeout(1600);
    expect(await leiste.evaluate((el) => [getComputedStyle(el).visibility, getComputedStyle(el).transform, getComputedStyle(el).opacity])).toEqual(['visible', 'none', '1']);
  });
});

test.describe('B8 Platzhalter gehen in Inhalt über', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  /** Eine Liste lädt neu: erst der Platzhalter an ihrer Stelle, nach `ms` wieder die Liste — wie React tauscht. */
  const laden = (page: Page, ms: number) => page.evaluate(async (ms) => {
    const ul = [...document.querySelectorAll('ul')].find((u) => u.querySelectorAll(':scope > li.zeile').length >= 4)!;
    const eltern = ul.parentElement!;
    const platz = document.createElement('div');
    platz.className = 'lade-liste';
    platz.setAttribute('role', 'status');
    platz.innerHTML = '<div class="divide-y divide-line">' + '<div class="flex items-center justify-between gap-4 py-3"><div class="min-w-0 flex-1 space-y-2"><div class="skeleton h-4" style="width:60%"></div><div class="skeleton h-3" style="width:40%"></div></div><div class="skeleton h-6 w-16 shrink-0"></div></div>'.repeat(3) + '</div>';
    eltern.replaceChild(platz, ul);
    await new Promise((r) => setTimeout(r, ms));
    eltern.replaceChild(ul, platz);
    const bilder: Array<{ geist: number | null; inhalt: number }> = [];
    const t0 = performance.now();
    await new Promise<void>((fertig) => {
      const bild = () => {
        const g = eltern.querySelector<HTMLElement>('.platzhalter-geist');
        bilder.push({ geist: g ? Number(getComputedStyle(g).opacity) : null, inhalt: Number(getComputedStyle(ul).opacity) });
        // Das Endbild nach dem Ende der Bewegung, nicht nach Uhrzeit: unter Last fehlte nach 300 ms das letzte Bild (25.12.2026). Bliebe etwas stehen, ist es nach 5 s noch da.
        const laeuft = !!g || ul.getAnimations().some((x) => x.playState === 'running');
        if (performance.now() - t0 < (laeuft ? 5000 : 300)) requestAnimationFrame(bild); else fertig();
      };
      requestAnimationFrame(bild);
    });
    return bilder;
  }, ms);

  test('der gesehene Platzhalter blendet aus, während der Inhalt einblendet', async ({ page, browserName }) => {
    wegNurInChromium(browserName);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await zeitenOeffnen(page);
    const bilder = await laden(page, 400);
    expect(bilder[0].geist).toBeGreaterThan(0.3);
    expect(bilder[0].inhalt).toBeLessThan(0.7);
    expect(bilder[bilder.length - 1]).toEqual({ geist: null, inhalt: 1 });
  });

  for (const [wo, viewport] of [['am Handy rollt die Seite', { width: 390, height: 844 }], ['ab dem Tablet rollt der Verlauf', { width: 1024, height: 560 }]] as const) {
    test(`ein langsam geladenes Gespräch bleibt beim Neuesten: ${wo}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.goto(pfad('/nachrichten/k-direkt', 'Mitarbeiter'));
      await beobachterBereit(page);
      await expect(page.locator('.verlauf li').first()).toBeVisible();
      const stand = await page.evaluate(async () => {
        const verlauf = document.querySelector<HTMLElement>('.verlauf')!;
        const eltern = verlauf.parentElement!;
        const r = getComputedStyle(eltern).overflowY === 'auto' ? eltern : document.documentElement;
        const platz = document.createElement('div');
        platz.className = 'lade-liste';
        platz.innerHTML = '<div class="skeleton h-4" style="width:60%"></div>';
        eltern.replaceChild(platz, verlauf);
        await new Promise((f) => setTimeout(f, 400));
        // Festhalten, dass das Abbild eingesetzt wurde — nicht ein Bild später nachsehen: malt WebKit unter Last erst nach 160 ms, ist es schon wieder weg.
        let geist = false;
        const waechter = new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) if (n instanceof HTMLElement && n.classList.contains('platzhalter-geist')) geist = true; });
        waechter.observe(eltern, { childList: true });
        // Wie die App: der Inhalt kommt, und im selben Zug springt das Gespräch ans Ende.
        eltern.replaceChild(verlauf, platz);
        r.scrollTop = r.scrollHeight;
        const gesprungen = r.scrollTop;
        await new Promise((f) => setTimeout(f, 400));
        waechter.disconnect();
        return { gesprungen, danach: r.scrollTop, geist };
      });
      // Voraussetzungen: es war etwas zu rollen, und der Übergang lief wirklich.
      expect(stand.gesprungen).toBeGreaterThan(20);
      expect(stand.geist).toBe(true);
      expect(stand.danach).toBe(stand.gesprungen);
    });
  }

  test('gleich geblieben: ein schnelles Laden (Platzhalter nie zu sehen) und reduzierte Bewegung zeigen den Inhalt sofort', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await zeitenOeffnen(page);
    expect((await laden(page, 50)).every((b) => b.geist === null && b.inhalt === 1)).toBe(true);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect((await laden(page, 400)).every((b) => b.geist === null && b.inhalt === 1)).toBe(true);
  });
});

test.describe('B9 Hauptaktion: am Handy ein runder Knopf im Daumenbereich (25.12.2026)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  const rollen = (page: Page, y: number) => page.evaluate((y) => new Promise<void>((fertig) => {
    window.scrollTo(0, y);
    requestAnimationFrame(() => requestAnimationFrame(() => fertig()));
  }), y);
  /** Wo steht der Knopf, wie rund ist er, und trifft ein Tipp auf Mitte und Ränder ihn wirklich? */
  const knopf = (page: Page) => page.evaluate(() => {
    const k = document.querySelector<HTMLElement>('.daumen > :not(.daumen-symbol)')!;
    const r = k.getBoundingClientRect();
    const unten = document.querySelector('.unten')!.getBoundingClientRect();
    const an = (x: number) => k.contains(document.elementFromPoint(x, r.top + r.height / 2));
    return {
      breite: Math.round(r.width), hoehe: Math.round(r.height), rechts: Math.round(innerWidth - r.right), ueberNavi: Math.round(unten.top - r.bottom),
      rund: parseFloat(getComputedStyle(k).borderTopLeftRadius) >= r.width / 2, trifft: [r.left + 6, r.left + r.width / 2, r.right - 6].every(an),
    };
  });
  const KREIS = { breite: 48, hoehe: 48, rechts: 16, ueberNavi: 8, rund: true, trifft: true };

  /*
    Vorher stand das Plus eckig im Kopf und kam nach dem Wegrollen als Kreis
    unten wieder: zwei Formen an zwei Orten. Gegenprobe: mit dem Stand davor
    ist die erste Messung 44 × 44 px im Kopf (rot).
  */
  for (const seite of ['/invoices', '/time', '/customers', '/assignments/woche', '/worksheets', '/user-mgmt', '/nachrichten']) {
    test(`${seite}: derselbe Kreis an derselben Stelle, oben wie gerollt, und kein Plus im Seitenkopf`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.goto(pfad(seite));
      await expect(page.locator('.daumen[data-symbol]')).toBeVisible();
      // Gemessen, sobald er hereingefedert ist — nicht nach einer festen Zeit, in der er unter Last noch wächst.
      await expect.poll(() => knopf(page)).toEqual(KREIS);
      await page.evaluate(() => { document.querySelector<HTMLElement>('main')!.style.minHeight = '3000px'; });
      await rollen(page, 600);
      expect(await knopf(page)).toEqual(KREIS);
      await rollen(page, 0);
      // Im Kopf bleiben Hilfe und ⋯: nichts darin ist gefüllt.
      const kopf = await page.evaluate(() => {
        const o = document.querySelector('.seitenkopf')!.getBoundingClientRect();
        return [...document.querySelectorAll<HTMLElement>('.seitenkopf :is(button, a).bg-brand')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom <= o.bottom && r.top >= o.top; }).length;
      });
      expect(kopf).toBe(0);
    });
  }

  test('das letzte am Seitenende rollt über den Kreis hinaus', async ({ page }) => {
    await page.goto(pfad('/invoices'));
    await expect(page.locator('.daumen[data-symbol]')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(400);
    await rollen(page, 100_000);
    const m = await page.evaluate(() => {
      const inhalt = document.querySelector('.inhalt')!;
      const letzte = Math.max(...[...inhalt.querySelectorAll<HTMLElement>('.karte')].map((k) => k.getBoundingClientRect().bottom));
      return { letzte, knopf: document.querySelector('.daumen')!.getBoundingClientRect().top };
    });
    expect(m.letzte).toBeLessThanOrEqual(m.knopf);
  });

  test('er federt einmal mit der Seite herein; mit reduzierter Bewegung steht er sofort da', async ({ page }) => {
    const laeuft = () => page.locator('.daumen').evaluate((d) => ({ name: getComputedStyle(d).animationName, dauer: parseFloat(getComputedStyle(d).animationDuration) }));
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/invoices'));
    await expect(page.locator('.daumen[data-symbol]')).toBeVisible();
    const mit = await laeuft();
    expect(mit.name).toBe('daumen-herein');
    expect(mit.dauer).toBeGreaterThan(0.1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(pfad('/invoices'));
    await expect(page.locator('.daumen[data-symbol]')).toBeVisible();
    expect((await laeuft()).dauer).toBeLessThan(0.02);
  });

  test('eine Aktion mit Wort steht unter dem Titel und schwebt nie', async ({ page }) => {
    await page.goto(pfad('/lager'));
    const aktion = page.locator('.seitenkopf-aktion').getByRole('button', { name: 'Wareneingang' });
    await expect(aktion).toBeVisible();
    await beobachterBereit(page);
    await page.evaluate(() => { document.querySelector<HTMLElement>('main')!.style.minHeight = '3000px'; });
    await rollen(page, 600);
    await page.waitForTimeout(100);
    await expect(aktion).not.toBeInViewport();
  });

  /*
    E95 (17.11.2026): die Weiterleitung von `/assignments` auf
    `/assignments/woche` galt als Schritt „tiefer“ — die Seite schob sich ein
    zweites Mal herein, und der Knopf wartete darauf (`data-seitenwechsel`).
  */
  test('Einsatzplanung: kein zweites Hereingleiten nach dem Wechsel, „Einsatz planen“ ist gleich da', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/'));
    await expect(page.locator('.unten')).toBeVisible();
    await page.evaluate(() => {
      const w = window as unknown as { gleitet: boolean };
      w.gleitet = false;
      const ende = performance.now() + 1500;
      const schauen = () => {
        if (document.querySelector('.inhalt[data-seitenwechsel]')) w.gleitet = true;
        if (performance.now() < ende) requestAnimationFrame(schauen);
      };
      requestAnimationFrame(schauen);
    });
    await page.locator('.unten').getByText('Planung', { exact: true }).click();
    await expect(page.locator('.daumen').getByRole('button', { name: 'Einsatz planen' })).toBeVisible();
    await page.waitForTimeout(1600);
    expect(await page.evaluate(() => (window as unknown as { gleitet: boolean }).gleitet)).toBe(false);
    expect(await knopf(page)).toEqual(KREIS);
  });

  test('gleich geblieben: am Tablet steht die Aktion mit ihrem Wort im Kopf und schwebt nicht', async ({ page }) => {
    await page.setViewportSize({ width: 834, height: 1112 });
    await page.goto(pfad('/invoices'));
    const aktion = page.getByRole('button', { name: 'Neue Rechnung' });
    await expect(aktion).toBeVisible();
    expect((await aktion.boundingBox())!.width).toBeGreaterThan(100);
    await page.evaluate(() => { document.querySelector<HTMLElement>('main')!.style.minHeight = '3000px'; });
    await rollen(page, 600);
    await expect(aktion).not.toBeInViewport();
  });
});

test.describe('B10 Aufklappen', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  /*
    Die erste Woche in „Meine Einträge“ zu- oder aufklappen und je Bild messen — bis umgeschaltet ist
    und vier Bilder lang nichts mehr fährt. Eine feste Spanne (350 ms ab Beginn der Aufnahme) endete
    unter Last vor dem Tipp oder mitten im Zusammenklappen.
  */
  async function umschalten(page: Page) {
    const knopf = page.locator('.abschnitt button[aria-expanded]').first();
    await expect(knopf).toBeVisible();
    await knopf.evaluate((k) => k.scrollIntoView({ block: 'start' }));
    await page.evaluate(() => {
      const k = document.querySelector('.abschnitt button[aria-expanded]')!;
      const blatt = k.closest('.karte')!;
      const abschnitte = [...blatt.querySelectorAll('.abschnitt')];
      const nachbar = abschnitte[1] as HTMLElement;
      const w = window as unknown as { klapp: Array<{ geist: boolean; y: number }>; klappFertig: boolean };
      w.klapp = []; w.klappFertig = false;
      const t0 = performance.now();
      const vorher = k.getAttribute('aria-expanded');
      let ruhig = 0;
      // Die sichtbare Lage der nächsten Woche (mit transform, auch eines umgebenden Blocks) gegen ihre Endlage.
      const lagen: number[] = [];
      const bild = () => {
        lagen.push(nachbar.getBoundingClientRect().top);
        w.klapp.push({ geist: !!blatt.querySelector('[data-geist]'), y: 0 });
        const faehrt = blatt.querySelector('[data-geist]') || blatt.getAnimations({ subtree: true }).some((a) => a.playState !== 'finished');
        ruhig = k.getAttribute('aria-expanded') !== vorher && !faehrt ? ruhig + 1 : 0;
        if (ruhig < 4 && performance.now() - t0 < 10_000) requestAnimationFrame(bild);
        else {
          const ende = lagen[lagen.length - 1];
          lagen.forEach((l, i) => { w.klapp[i].y = Math.round(l - ende); });
          w.klappFertig = true;
        }
      };
      requestAnimationFrame(bild);
    });
    await knopf.click();
    await page.waitForFunction(() => (window as unknown as { klappFertig: boolean }).klappFertig);
    return page.evaluate(() => (window as unknown as { klapp: Array<{ geist: boolean; y: number }> }).klapp);
  }

  test('zuklappen: der Inhalt klappt als Abbild zusammen, die Woche darunter gleitet hinauf; aufklappen umgekehrt', async ({ page, browserName }) => {
    wegNurInChromium(browserName);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await zeitenOeffnen(page);
    const zu = await umschalten(page);
    expect(zu.some((b) => b.geist)).toBe(true);
    expect(Math.max(...zu.map((b) => b.y))).toBeGreaterThan(40);
    expect(zu[zu.length - 1]).toEqual({ geist: false, y: 0 });
    const auf = await umschalten(page);
    expect(Math.min(...auf.map((b) => b.y))).toBeLessThan(-40);
    expect(auf[auf.length - 1].y).toBe(0);
  });

  test('mit reduzierter Bewegung klappt es ohne Weg', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await zeitenOeffnen(page);
    // Vor dem Tipp die alte Lage, danach sofort die neue — kein Bild dazwischen, kein Abbild.
    for (const bilder of [await umschalten(page), await umschalten(page)]) {
      expect(bilder.every((b) => !b.geist)).toBe(true);
      expect(new Set(bilder.map((b) => b.y)).size).toBeLessThanOrEqual(2);
    }
  });
});

test.describe('B10 Aufklappen — <details>', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('der Inhalt blendet von oben ein; das Schließen hinterlässt kein Abbild', async ({ page, browserName }) => {
    wegNurInChromium(browserName);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/time'));
    const kopf = page.locator('details > summary').filter({ hasText: 'Änderungsprotokoll' });
    await expect(kopf).toBeVisible();
    await kopf.evaluate((k) => k.scrollIntoView({ block: 'center' }));
    await kopf.click();
    const deck = await page.evaluate(() => new Promise<number>((fertig) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const d = [...document.querySelectorAll('details')].find((x) => x.open)!;
      fertig(Number(getComputedStyle([...d.children].find((k) => k.tagName !== 'SUMMARY')!).opacity));
    }))));
    expect(deck).toBeLessThan(1);
    await kopf.click();
    await page.waitForTimeout(400);
    expect(await page.locator('[data-geist]').count()).toBe(0);
  });
});

test.describe('B11 Fehler am Feld', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  /** Wie ein abgewiesenes Speichern: der Fokus steht auf dem Knopf, dann wird das Feld als fehlerhaft markiert. */
  const abweisen = (page: Page, fokusImFeld: boolean) => page.evaluate(async (fokusImFeld) => {
    const feld = document.querySelector<HTMLInputElement>('#fd-iban, input[id^="fd-"]')!;
    const knopf = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => /Speichern/.test(b.textContent ?? ''))!;
    (fokusImFeld ? feld : knopf).focus();
    feld.scrollIntoView({ block: 'end' });
    window.scrollBy(0, -600);
    feld.setAttribute('aria-invalid', 'true');
    const lagen: number[] = [];
    const t0 = performance.now();
    await new Promise<void>((fertig) => {
      const bild = () => {
        const t = getComputedStyle(feld).transform;
        lagen.push(t === 'none' ? 0 : new DOMMatrixReadOnly(t).m41);
        // Endbild nach dem Ende der Bewegung, nicht nach Uhrzeit (wie B8).
        if (performance.now() - t0 < (feld.getAnimations().some((x) => x.playState === 'running') ? 5000 : 300)) requestAnimationFrame(bild); else fertig();
      };
      requestAnimationFrame(bild);
    });
    const r = feld.getBoundingClientRect();
    return { lagen, fokus: document.activeElement === feld, imBild: r.top >= 0 && r.bottom <= innerHeight };
  }, fokusImFeld);

  /*
    „Speichern“ steht seit U1 in der Speicherleiste, und die erscheint erst,
    wenn etwas geändert ist — abgewiesen werden kann ja auch nur dann.
  */
  const etwasAendern = async (page: Page) => {
    await page.locator('#fd-bank').fill('Raiffeisenbank Probe');
    await expect(page.locator('.aktionsleiste').getByRole('button', { name: 'Speichern' })).toBeVisible();
  };

  test('nach „Speichern“: das Feld ruckt kurz, der Fokus springt hin und es steht im Bild', async ({ page, browserName }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/settings/firma'));
    await expect(page.locator('#fd-iban, input[id^="fd-"]').first()).toBeVisible();
    await beobachterBereit(page);
    await etwasAendern(page);
    const r = await abweisen(page, false);
    // Der Ruck Bild für Bild nur in Chromium (siehe oben); Endlage, Fokus und Lage im Bild überall.
    if (browserName !== 'webkit') expect(Math.max(...r.lagen.map(Math.abs))).toBeGreaterThan(0.5);
    expect(r.lagen[r.lagen.length - 1]).toBe(0);
    expect(r.fokus).toBe(true);
    expect(r.imBild).toBe(true);
  });

  test('gleich geblieben: beim Tippen im Feld weder Ruck noch Sprung', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/settings/firma'));
    await expect(page.locator('#fd-iban, input[id^="fd-"]').first()).toBeVisible();
    const tippen = await abweisen(page, true);
    expect(tippen.lagen.every((x) => x === 0)).toBe(true);
    expect(tippen.fokus).toBe(true);
  });

  test('mit reduzierter Bewegung ohne Ruck, aber der Fokus springt hin', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(pfad('/settings/firma'));
    await expect(page.locator('#fd-iban, input[id^="fd-"]').first()).toBeVisible();
    await beobachterBereit(page);
    await etwasAendern(page);
    const reduziert = await abweisen(page, false);
    expect(reduziert.lagen.every((x) => x === 0)).toBe(true);
    expect(reduziert.fokus).toBe(true);
  });

});

test.describe('B12 Seitenwechsel Liste → Akte', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  /**
   * Ab jetzt je Bild die waagrechte Lage der Seite aufzeichnen, bis 1,2 s nach
   * dem Wechsel. Gezählt wird ab der neuen Überschrift, nicht ab dem Klick: die
   * Akte lädt erst ihren Baustein, und auf belegter Maschine war die Aufnahme
   * sonst vorbei, bevor die Seite kam.
   */
  const aufnehmen = (page: Page) => page.evaluate(() => {
    const w = window as unknown as { seite: number[]; seiteFertig: boolean; ueber: number };
    w.seite = []; w.seiteFertig = false; w.ueber = 0;
    const titel = () => document.querySelector('h1')?.textContent ?? '';
    const vorher = titel();
    const t0 = performance.now();
    let gewechselt: number | null = null;
    const bild = () => {
      const t = getComputedStyle(document.querySelector('.inhalt')!).transform;
      w.seite.push(t === 'none' ? 0 : new DOMMatrixReadOnly(t).m41);
      // Auch während des Gleitens ragt die Seite nicht seitlich über den Bildschirm.
      w.ueber = Math.max(w.ueber, document.documentElement.scrollWidth - innerWidth);
      const jetzt = performance.now();
      if (gewechselt === null && titel() !== '' && titel() !== vorher) gewechselt = jetzt;
      const fertig = gewechselt === null ? jetzt - t0 > 15_000 : jetzt - gewechselt > 1200;
      if (fertig) w.seiteFertig = true; else requestAnimationFrame(bild);
    };
    requestAnimationFrame(bild);
  });
  const lesen = async (page: Page) => {
    await page.waitForFunction(() => (window as unknown as { seiteFertig: boolean }).seiteFertig);
    return page.evaluate(() => (window as unknown as { seite: number[] }).seite);
  };

  test('die Akte kommt von rechts, zurück kommt die Liste von links; quer bleibt ohne Seitenbewegung', async ({ page, browserName }) => {
    wegNurInChromium(browserName);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/customers'));
    const zeile = page.locator('li.zeile .zeile-ziel').first();
    await expect(zeile).toBeVisible();
    await aufnehmen(page);
    await zeile.click();
    const hinein = await lesen(page);
    expect(Math.max(...hinein)).toBeGreaterThan(10);
    expect(await page.evaluate(() => (window as unknown as { ueber: number }).ueber)).toBe(0);
    expect(hinein[hinein.length - 1]).toBe(0);
    // Die Vorschau führt die Adresse im Speicher: zurück über den Weg der Akte.
    const zurueckWeg = page.locator('.seitenkopf-zurueck');
    await expect(zurueckWeg).toBeVisible();
    await page.waitForTimeout(300);
    await aufnehmen(page);
    await zurueckWeg.click();
    const zurueck = await lesen(page);
    expect(Math.min(...zurueck)).toBeLessThan(-10);
    expect(zurueck[zurueck.length - 1]).toBe(0);
    await page.waitForTimeout(300);
    // Die schwebende Hauptaktion der Liste ist nach der Bewegung wieder da.
    await expect(page.locator('.daumen > *').first()).toHaveCSS('opacity', '1');
    await aufnehmen(page);
    await page.locator('.unten a, .unten button').filter({ hasText: 'Geld' }).first().click();
    expect((await lesen(page)).every((x) => x === 0)).toBe(true);
  });

  test('mit reduzierter Bewegung kein Gleiten', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(pfad('/customers'));
    const zeile = page.locator('li.zeile .zeile-ziel').first();
    await expect(zeile).toBeVisible();
    await aufnehmen(page);
    await zeile.click();
    expect((await lesen(page)).every((x) => x === 0)).toBe(true);
  });
});

test.describe('E95 Untere Leiste: die Auswahlfläche gleitet', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  /*
    Je Bild: wo die sichtbare Auswahlfläche steht (Mitte, in px) — die des
    fahrenden Abbilds, sonst die des aktiven Punkts — und ob es genau eine
    gibt. Gegenprobe: ohne `untenGleiten.ts` gibt es kein Abbild, die Fläche
    springt in einem Bild von Start nach Rechnungen (kein Zwischenwert, rot).
    `bisFahrtEnde`: nicht nach fester Zeit aufhören, sondern wenn die Fahrt
    vorbei ist (höchstens nach `ms`) — unter Last begann sie erst nach 1,5 s.
  */
  const aufnehmen = (page: Page, ms = 900, bisFahrtEnde = false) => page.evaluate(({ ms, bisFahrtEnde }) => {
    const w = window as unknown as { flaeche: Array<[number, number]>; flaecheFertig: boolean; bahn: string[] | null; unterwegs: number };
    w.flaeche = []; w.flaecheFertig = false; w.bahn = null; w.unterwegs = NaN;
    const t0 = performance.now();
    const sichtbar = (el: Element) => getComputedStyle(el, '::before').visibility !== 'hidden' && getComputedStyle(el, '::before').content !== 'none';
    const bild = () => {
      const abbild = document.querySelector('.unten [data-unten-gleiter]');
      // Die Bahn der Fahrt, wie sie abgespielt wird — unabhängig davon, welche Bilder der Rechner zeichnet.
      const mitte = (el: Element) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; };
      if (abbild && !w.bahn) {
        const fahrt = abbild.getAnimations()[0];
        w.bahn = (fahrt?.effect as KeyframeEffect | null)?.getKeyframes().map((k) => String(k.transform)) ?? null;
        // Wo sie nach einem Zehntel der Zeit steht: kurz dorthin gestellt, gemessen, zurückgestellt.
        if (fahrt) {
          const jetzt = fahrt.currentTime;
          fahrt.currentTime = Number(fahrt.effect!.getComputedTiming().duration) / 10;
          w.unterwegs = mitte(abbild);
          fahrt.currentTime = jetzt;
        }
      }
      const aktive = [...document.querySelectorAll('.unten .unten-punkt-aktiv')].filter(sichtbar);
      w.flaeche.push([abbild ? mitte(abbild) : aktive.length ? mitte(aktive[0]) : NaN, (abbild ? 1 : 0) + aktive.length]);
      const vorbei = bisFahrtEnde && w.bahn !== null && !abbild;
      if (!vorbei && performance.now() - t0 < ms) requestAnimationFrame(bild); else w.flaecheFertig = true;
    };
    requestAnimationFrame(bild);
  }, { ms, bisFahrtEnde });
  const lesen = async (page: Page) => {
    await page.waitForFunction(() => (window as unknown as { flaecheFertig: boolean }).flaecheFertig);
    return page.evaluate(() => (window as unknown as { flaeche: Array<[number, number]> }).flaeche);
  };
  const punkt = (page: Page, text: string) => page.locator('.unten a, .unten button').filter({ hasText: text }).first();
  const mitteVon = (page: Page, text: string) => punkt(page, text).evaluate((el) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; });

  test('fährt von Heute nach Geld, federt nach und gibt die Fläche danach dem Punkt zurück', async ({ page, browserName }) => {
    wegNurInChromium(browserName);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/'));
    await expect(punkt(page, 'Heute')).toHaveClass('unten-punkt-aktiv');
    await beobachterBereit(page);
    const von = await mitteVon(page, 'Heute');
    const nach = await mitteVon(page, 'Geld');
    await aufnehmen(page, 15_000, true);
    await punkt(page, 'Geld').click();
    const spur = await lesen(page);
    // Immer genau eine Fläche — nie zwei, nie keine.
    expect(spur.every(([, n]) => n === 1)).toBe(true);
    const lagen = spur.map(([x]) => x);
    /*
      EIN WEG, KEIN SPRUNG: unterwegs steht sie zwischen alter und neuer
      Stelle. Gemessen an der Fahrt selbst, nicht an der Zahl gezeichneter
      Bilder: unter Last fiel die ganze Fahrt zwischen zwei Bilder (24.12.2026).
    */
    const unterwegs = await page.evaluate(() => (window as unknown as { unterwegs: number }).unterwegs);
    expect(unterwegs).toBeGreaterThan(von + 20);
    expect(unterwegs).toBeLessThan(nach - 20);
    // Nie weiter als 4 px über das Ziel hinaus.
    expect(Math.max(...lagen)).toBeLessThanOrEqual(nach + 4.5);
    /*
      DAS NACHFEDERN STEHT IN DER BAHN, nicht in einem bestimmten Bild: unter
      Last zeichnet der Rechner weniger Bilder und trifft die 4 px Spitze nicht
      immer (gemessen 266,8 statt über 268,3). Die Bahn: von links (negativ)
      über das Ziel hinaus (positiv) zurück auf 0.
    */
    const bahn = await page.evaluate(() => (window as unknown as { bahn: string[] | null }).bahn);
    const xe = (bahn ?? []).map((t) => Number(/translateX\((-?[\d.]+)px\)/.exec(t)?.[1]));
    expect(xe).toHaveLength(3);
    expect(xe[0]).toBeLessThan(-20);
    expect(xe[1]).toBeGreaterThan(0);
    expect(xe[1]).toBeLessThanOrEqual(4);
    expect(xe[2]).toBe(0);
    // Am Ende ist das Abbild weg, die Fläche gehört wieder dem Punkt — genau an seiner Stelle.
    await expect(page.locator('.unten [data-unten-gleiter]')).toHaveCount(0);
    await expect(punkt(page, 'Geld')).not.toHaveAttribute('data-gleitet');
    const ende = await page.evaluate(() => {
      const r = document.querySelector('.unten .unten-punkt-aktiv')!.getBoundingClientRect();
      return r.left + r.width / 2;
    });
    expect(ende).toBeCloseTo(nach, 0);
  });

  test('zweimal schnell getippt: von der Stelle weiter, an der die Fläche gerade ist', async ({ page, browserName }) => {
    wegNurInChromium(browserName);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/'));
    await beobachterBereit(page);
    // Beide Seiten einmal holen: aktiv wird ein Punkt erst, wenn seine Ansicht da ist.
    for (const text of ['Geld', 'Aufträge', 'Heute']) {
      await punkt(page, text).click();
      await expect(punkt(page, text)).toHaveClass(/unten-punkt-aktiv/);
    }
    await expect(page.locator('.unten [data-unten-gleiter]')).toHaveCount(0);
    const von = await mitteVon(page, 'Heute');
    const nach = await mitteVon(page, 'Aufträge');
    /*
      DER ZWEITE TIPP KOMMT, SOBALD DIE FLÄCHE UNTERWEGS IST, aus der Seite
      selbst (24.12.2026). Mit zwei Klicks von außen und 120 ms Pause war die
      erste Fahrt unter Last schon zu Ende oder die Aufnahme vorbei. Geprüft
      wird, wo die zweite Fahrt BEGINNT (ihre Bahn), nicht welche Bilder der
      Rechner dazwischen zeichnet.
    */
    const m = await page.evaluate((von) => new Promise<{ zuletzt: number; beginn: number }>((fertig, zuSpaet) => {
      const knopf = (text: string) => [...document.querySelectorAll<HTMLElement>('.unten a, .unten button')].find((k) => k.textContent!.includes(text))!;
      const mitte = (el: Element) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; };
      const t0 = performance.now();
      let erstes: Element | null = null; let zuletzt = NaN; let getippt = false;
      const bild = () => {
        const abbild = document.querySelector('.unten [data-unten-gleiter]');
        if (getippt && abbild && abbild !== erstes) {
          const weg = (abbild.getAnimations()[0].effect as KeyframeEffect).getKeyframes()[0].transform as string;
          return fertig({ zuletzt, beginn: mitte(knopf('Aufträge')) + Number(/translateX\((-?[\d.]+)px\)/.exec(weg)![1]) });
        }
        if (abbild) { erstes = abbild; zuletzt = mitte(abbild); }
        else if (erstes) zuletzt = mitte(document.querySelector('.unten .unten-punkt-aktiv')!);
        if (!getippt && abbild && zuletzt > von + 2) { getippt = true; knopf('Aufträge').click(); }
        if (performance.now() - t0 > 10_000) return zuSpaet(new Error('Die zweite Fahrt hat nicht begonnen.'));
        requestAnimationFrame(bild);
      };
      requestAnimationFrame(bild);
      knopf('Geld').click();
    }), von);
    // Kein Sprung zurück zu Heute und keiner voraus zu Geld.
    expect(m.beginn).toBeGreaterThan(von + 2);
    expect(Math.abs(m.beginn - m.zuletzt)).toBeLessThan(2);
    await expect(page.locator('.unten [data-unten-gleiter]')).toHaveCount(0);
    await expect(punkt(page, 'Aufträge')).toHaveClass(/unten-punkt-aktiv/);
    expect(await mitteVon(page, 'Aufträge')).toBeCloseTo(nach, 0);
  });

  test('mit reduzierter Bewegung wechselt die Fläche sofort, ohne Abbild', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(pfad('/'));
    await beobachterBereit(page);
    const nach = await mitteVon(page, 'Geld');
    await aufnehmen(page);
    await punkt(page, 'Geld').click();
    const spur = await lesen(page);
    expect(spur.every(([, n]) => n === 1)).toBe(true);
    expect(spur.some(([x]) => Math.abs(x - nach) > 1 && Math.abs(x - nach) < 100)).toBe(false);
    /*
      DIE ENDLAGE NACH DEM WECHSEL, NICHT AM ENDE DER AUFNAHME (E97). Unter
      Last kam der Code der Rechnungsseite erst nach den 900 ms der Aufnahme;
      die Fläche stand dann im ganzen Fenster noch auf „Heute“ (49 statt 268 px)
      — ohne dass etwas geglitten wäre. Geprüft wird, was die Regel sagt: kein
      Abbild, keine Zwischenstellung, und am Ende steht sie auf dem Ziel.
    */
    await expect(punkt(page, 'Geld')).toHaveClass(/unten-punkt-aktiv/, { timeout: 15_000 });
    expect(await mitteVon(page, 'Geld')).toBeCloseTo(nach, 0);
    await expect(page.locator('.unten [data-unten-gleiter]')).toHaveCount(0);
  });
});

test.describe('U7 Zeiterfassung am Handy', () => {
  test('kompakte Zeile, Löschen im Fenster mit derselben Rückfrage', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mittenImMonat(page);
    await page.goto(pfad('/time', 'Mitarbeiter'));
    const zeilen = page.locator('#meine-eintraege li.zeile');
    await expect(zeilen.first()).toBeVisible();
    /*
      GEMESSEN WERDEN DIE BUCHUNGEN OHNE EIGENEN KNOPF (E95, 17.11.2026). Ein
      Berufsschultag hat kein Fenster — er wird gelöscht und neu eingetragen —
      und trägt deshalb seinen Löschknopf in der Zeile; mit ihm bricht sie um.
      In der Vorschau ist jeder fünfte Werktag einer; ob er unter den ersten
      sechs Zeilen lag, hing vom Datum ab (am 17.11. rot, am 16.11. grün).
    */
    const hoehen = await zeilen.evaluateAll((z) => z
      .filter((e) => !e.querySelector('.zeile-rechts button'))
      .slice(0, 6)
      .map((e) => e.getBoundingClientRect().height));
    expect(hoehen.length).toBeGreaterThanOrEqual(3);
    // Vorher 152–176 px je Buchung (drei bis vier Zeilen und ein Papierkorb).
    expect(Math.max(...hoehen)).toBeLessThan(110);
    const erste = zeilen.first();
    await expect(erste.getByRole('button', { name: /löschen$/ })).toHaveCount(0);
    await erste.locator('.zeile-ziel').click();
    const fenster = page.getByRole('dialog', { name: 'Eintrag bearbeiten' });
    await expect(fenster).toBeVisible();
    await fenster.getByRole('button', { name: 'Eintrag löschen' }).click();
    await expect(page.getByRole('dialog', { name: 'Eintrag löschen?' })).toBeVisible();
    await expect(fenster).toHaveCount(0);
  });

  test('gleich geblieben: ab dem Tablet die Zeile wie bisher, mit Papierkorb', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mittenImMonat(page);
    await page.goto(pfad('/time', 'Mitarbeiter'));
    const erste = page.locator('#meine-eintraege li.zeile').first();
    await expect(erste).toBeVisible();
    await expect(erste.getByRole('button', { name: /löschen$/ })).toHaveCount(1);
    await expect(erste).toContainText(/^(Mo|Di|Mi|Do|Fr|Sa|So) \d{2}\.\d{2}\./);
  });
});

test.describe('U8 Anforderungen (Büro) am Handy', () => {
  const lage = (page: Page) => page.evaluate(() => {
    const z = document.querySelector('.arbeitszeile:has(> .arbeitszeile-wahl)')!;
    const r = (s: string) => z.querySelector(s)!.getBoundingClientRect();
    const zeile = z.getBoundingClientRect();
    return { textBreite: r('.arbeitszeile-inhalt').width, zeileBreite: zeile.width, textUnten: r('.arbeitszeile-inhalt').bottom, wahlOben: r('.arbeitszeile-wahl').top, schrittOben: r('.arbeitszeile-schritt').top, wahlHoehe: r('.arbeitszeile-wahl').height, schrittHoehe: r('.arbeitszeile-schritt').height };
  });

  test('der Text steht über die volle Breite, Kästchen und Schritt darunter', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(pfad('/anforderungen'));
    await expect(page.locator('.arbeitszeile-schritt').first()).toBeVisible();
    const l = await lage(page);
    // Vorher rund 165 px zwischen Kästchen und „Aus Lager“.
    expect(l.textBreite).toBeGreaterThan(l.zeileBreite - 40);
    expect(l.wahlOben).toBeGreaterThanOrEqual(l.textUnten - 1);
    expect(l.schrittOben).toBeGreaterThanOrEqual(l.textUnten - 1);
    expect(Math.min(l.wahlHoehe, l.schrittHoehe)).toBeGreaterThanOrEqual(44);
  });

  test('gleich geblieben: am Schreibtisch eine Zeile mit Kästchen links, Schritt rechts', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(pfad('/anforderungen'));
    await expect(page.locator('.arbeitszeile-schritt').first()).toBeVisible();
    const l = await lage(page);
    expect(l.wahlOben).toBeLessThan(l.textUnten);
    expect(l.schrittOben).toBeLessThan(l.textUnten);
  });
});

test.describe('F15 Aktionen in „Suchen oder springen“', () => {
  test('Strg + K, „neue rechnung“, Enter: das Formular steht offen', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(pfad('/'));
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.keyboard.press('Control+k');
    const feld = page.getByRole('combobox', { name: 'Suchen oder springen' });
    await feld.fill('neue rechnung');
    await expect(page.getByRole('group', { name: 'Aktionen' }).getByRole('option', { name: 'Neue Rechnung' })).toBeVisible();
    await feld.press('Enter');
    await expect(page.getByRole('group', { name: 'Rechnung erstellen' })).toBeVisible();
  });
});

test.describe('F15 Wischen an der Zeile', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  /** Ein echter Finger über die Chromium-Schnittstelle (wie in interaktionen.spec.ts). */
  async function finger(page: Page, cdp: CDPSession, x: number, y: number, dx: number, dy: number) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 12; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / 12, y: y + dy * i / 12 }] });
      await page.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  test('Zeiterfassung: nach links gewischt steht „Löschen“, ein Tipp fragt wie bisher nach', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Echte Touchereignisse werden über die Chromium-Schnittstelle eingespeist.');
    await mittenImMonat(page);
    await page.goto(pfad('/time', 'Mitarbeiter'));
    const zeile = page.locator('#meine-eintraege li.zeile[data-wischbar]').first();
    await expect(zeile).toBeVisible();
    await zeile.evaluate((z) => z.scrollIntoView({ block: 'center' }));
    const loeschen = zeile.locator('.wisch-aktionen').getByRole('button', { name: /löschen$/ });
    // Zu: stumm und unsichtbar.
    await expect(zeile.locator('.wisch-aktionen')).toHaveAttribute('inert', '');
    const cdp = await page.context().newCDPSession(page);
    const box = (await zeile.boundingBox())!;
    // Senkrecht bleibt Rollen: die Zeile bewegt sich nicht.
    const vorher = await page.evaluate(() => scrollY);
    await finger(page, cdp, box.x + 200, box.y + 30, 0, -120);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(vorher + 40);
    expect(await zeile.evaluate((z) => z.style.getPropertyValue('--wisch-x') || '0px')).toBe('0px');
    // Den Schwung des Rollens auslaufen lassen: Rollen schließt eine offene Zeile (wie am iPhone).
    await page.evaluate(() => new Promise<void>((fertig) => {
      let vorher = scrollY, ruhig = 0;
      const bild = () => {
        ruhig = Math.abs(scrollY - vorher) < 0.1 ? ruhig + 1 : 0;
        vorher = scrollY;
        if (ruhig >= 6) fertig(); else requestAnimationFrame(bild);
      };
      requestAnimationFrame(bild);
    }));
    const box2 = (await zeile.boundingBox())!;
    await finger(page, cdp, box2.x + 300, box2.y + 30, -160, 4);
    await expect(zeile.locator('.wisch-aktionen')).not.toHaveAttribute('inert', '');
    await expect(loeschen).toBeInViewport();
    // Ein Tipp an die Stelle, wo der Knopf steht — ohne dass Playwright erst hinrollt (das schlösse die Zeile).
    const knopf = (await loeschen.boundingBox())!;
    await page.touchscreen.tap(knopf.x + knopf.width / 2, knopf.y + knopf.height / 2);
    await expect(page.getByRole('dialog', { name: 'Eintrag löschen?' })).toBeVisible();
  });

  test('Anforderungen: nach links gewischt steht derselbe Schritt', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Touch-Schnittstelle von Chromium.');
    await page.goto(pfad('/anforderungen'));
    const zeile = page.locator('.arbeitszeile[data-wischbar]').first();
    await expect(zeile).toBeVisible();
    const cdp = await page.context().newCDPSession(page);
    const box = (await zeile.boundingBox())!;
    await finger(page, cdp, box.x + 300, box.y + 30, -160, 2);
    await expect(zeile.locator('.wisch-aktionen').getByRole('button', { name: /^Aus Lager: / })).toBeInViewport();
  });

  test('gleich geblieben: am Schreibtisch keine Wischfläche', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mittenImMonat(page);
    await page.goto(pfad('/time', 'Mitarbeiter'));
    await expect(page.locator('#meine-eintraege li.zeile').first()).toBeVisible();
    await expect(page.locator('[data-wischbar], .wisch-aktionen')).toHaveCount(0);
  });
});

test.describe('F15 Ziehen zum Aktualisieren', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  async function ziehen(page: Page, dy: number, mitte?: (p: Page) => Promise<void>) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 200 }] });
    for (let i = 1; i <= 12; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y: 200 + dy * i / 12 }] });
      await page.waitForTimeout(16);
    }
    await mitte?.(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  const alsApp = (page: Page) => page.addInitScript(() => {
    const echt = window.matchMedia.bind(window);
    window.matchMedia = (q: string) => (q.includes('display-mode: standalone') ? { ...echt(q), matches: true, media: q } as MediaQueryList : echt(q));
  });
  const zaehlen = (page: Page) => page.evaluate(() => {
    const w = window as unknown as { aktualisiert: number };
    w.aktualisiert = 0;
    window.addEventListener('senklot:aktualisieren', () => { w.aktualisiert += 1; });
  });

  test('als App: von oben gezogen kommt das Zeichen mit, losgelassen holen die Listen nach', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Touch-Schnittstelle von Chromium.');
    await alsApp(page);
    await mittenImMonat(page);
    await page.goto(pfad('/time', 'Mitarbeiter'));
    await expect(page.locator('#meine-eintraege li.zeile').first()).toBeVisible();
    await zaehlen(page);
    await ziehen(page, 200, async (p) => {
      await expect(p.getByRole('status', { name: 'Loslassen zum Aktualisieren' })).toBeVisible();
    });
    expect(await page.evaluate(() => (window as unknown as { aktualisiert: number }).aktualisiert)).toBe(1);
    await expect(page.getByRole('status', { name: 'Wird aktualisiert' })).toBeVisible();
    await expect(page.locator('.ziehen-aktualisieren')).toHaveCount(0);
  });

  test('ein kurzer Zug oder ein Zug mitten in der Seite holt nichts', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Touch-Schnittstelle von Chromium.');
    await alsApp(page);
    await mittenImMonat(page);
    await page.goto(pfad('/time', 'Mitarbeiter'));
    await expect(page.locator('#meine-eintraege li.zeile').first()).toBeVisible();
    await zaehlen(page);
    await ziehen(page, 60);
    await page.evaluate(() => window.scrollTo(0, 400));
    await ziehen(page, 200);
    expect(await page.evaluate(() => (window as unknown as { aktualisiert: number }).aktualisiert)).toBe(0);
  });

  test('gleich geblieben: im Browser (eigenes Neuladen) keine zweite Geste', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Touch-Schnittstelle von Chromium.');
    await mittenImMonat(page);
    await page.goto(pfad('/time', 'Mitarbeiter'));
    await expect(page.locator('#meine-eintraege li.zeile').first()).toBeVisible();
    await zaehlen(page);
    await ziehen(page, 200);
    expect(await page.evaluate(() => (window as unknown as { aktualisiert: number }).aktualisiert)).toBe(0);
  });
});

/*
  „DIE SCHÖNEN KLEINEN SMOOTHEN MIKRO-ANIMATIONEN SIND WEG, ES WIRKT ALLES SEHR
  ABGEHAKT“ (Rückmeldung am iPhone, 25.12.2026). Je Bewegung, die damals
  fehlte, unsichtbar lief oder sprang, eine Prüfung — in beiden Maschinen,
  mit echtem Tipp. Gemessen wird an der angelegten Bewegung selbst (wohin,
  wie lange, steht sie am Anfang still), nicht an gemalten Bildern: die hängen
  am Rechner. Die Gegenprobe steht jeweils dabei.
*/
type Fahrt = { wer: string; art: string; dauer: number; anfang: number; von: string; bis: string; traegtLeiste: boolean; folgt: boolean };

/** Ab jetzt jede Bewegung festhalten, die `Element.animate` anlegt — im selben Augenblick, unabhängig von Bildern. */
async function mitschreiben(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { fahrten: Fahrt[]; mitschrift?: boolean };
    type Fahrt = { wer: string; art: string; dauer: number; anfang: number; von: string; bis: string; traegtLeiste: boolean; folgt: boolean };
    w.fahrten = [];
    if (w.mitschrift) return;
    w.mitschrift = true;
    const echt = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, bilder, optionen) {
      const a = echt.call(this, bilder, optionen);
      const kf = (a.effect as KeyframeEffect).getKeyframes();
      const art = ['transform', 'opacity', 'color'].filter((e) => e in kf[0]);
      // Nach dem laufenden Schritt der App: erst dann steht fest, ob die Bewegung an ihrem Anfang wartet.
      queueMicrotask(() => {
        const leiste = document.querySelector('main .bereichs-reiter, main .segment, main [role="tablist"], main .tagwahl');
        w.fahrten.push({
          wer: `${this.tagName.toLowerCase()}.${this.getAttribute('class') ?? ''}`, art: art.join('+'),
          dauer: Number(a.effect!.getTiming().duration), anfang: Number(a.currentTime ?? -1) + (a.playState === 'paused' ? 0 : 1000),
          von: art.map((e) => String(kf[0][e])).join(' '), bis: art.map((e) => String(kf[kf.length - 1][e])).join(' '),
          traegtLeiste: !!leiste && this.contains(leiste) && !leiste.contains(this),
          folgt: !!leiste && !!(leiste.compareDocumentPosition(this) & Node.DOCUMENT_POSITION_FOLLOWING) && !leiste.contains(this),
        });
      });
      return a;
    };
  });
}
const fahrten = (page: Page) => page.evaluate(() => (window as unknown as { fahrten: Fahrt[] }).fahrten);
/** Was eine Fläche oder ein Strich fährt. */
const STRICH = /gleiter|^span\.$/;

test.describe('Auswahl gleitet, ihr Inhalt kommt weich (25.12.2026)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const oeffnen = async (page: Page, wo: string, bewegung: 'no-preference' | 'reduce' = 'no-preference') => {
    await page.emulateMedia({ reducedMotion: bewegung });
    await page.goto(pfad(wo));
    await beobachterBereit(page);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('main .lade-liste')).toHaveCount(0);
  };

  /*
    GEGENPROBE: mit dem Stand davor (d5b862e) rot — es fährt nur die Fläche,
    kein Inhalt blendet ein, und beide Wörter wechseln ihre Farbe hart
    (`transition: none` an `[data-unterlinie-weg]`).
  */
  for (const [wo, wort] of [['/invoices', 'Alle'], ['/worksheets', 'Alle'], ['/vacations', 'Betriebsurlaub'], ['/accounting', 'Woche']] as const) {
    test(`Segment auf ${wo}: Fläche gleitet, das Wort färbt sich weich, der Inhalt blendet ein`, async ({ page }) => {
      await oeffnen(page, wo);
      const ziel = page.locator('main .segment > button').filter({ hasText: wort }).first();
      await expect(ziel).toBeVisible();
      await mitschreiben(page);
      const farbe = page.evaluate((wort) => new Promise<string>((fertig) => {
        const k = [...document.querySelectorAll<HTMLElement>('main .segment > button')].find((b) => b.textContent!.includes(wort))!;
        new MutationObserver((_, b) => { if (k.classList.contains('segment-an')) { b.disconnect(); setTimeout(() => fertig(getComputedStyle(k).transitionProperty)); } })
          .observe(k, { attributes: true });
      }), wort);
      await ziel.tap();
      await expect(ziel).toHaveClass(/segment-an/);
      expect(await farbe).toContain('color');
      await expect.poll(async () => (await fahrten(page)).some((f) => f.art === 'opacity' && f.folgt)).toBe(true);
      const f = await fahrten(page);
      const flaeche = f.filter((x) => x.wer.includes('segment-gleiter'));
      expect(flaeche).toHaveLength(1);
      expect(flaeche[0].von).toMatch(/translateX\(-?\d{2,}/);
      expect(flaeche[0].bis).toBe('none');
      // Die Auswahl selbst bleibt stehen und voll sichtbar: nichts blendet, was sie trägt.
      expect(f.filter((x) => x.traegtLeiste)).toEqual([]);
      await expect(page.locator('main .segment-gleiter')).toHaveCount(0);
      await expect(page.locator('main [data-unterlinie-weg]')).toHaveCount(0);
    });
  }

  /*
    ERST ZU SEHEN, DANN IN FAHRT. Safari zählt ab dem Anlegen: der Aufbau
    des ersten Bilds (hier 300 ms) fraß die ganze Bewegung. Gegenprobe:
    ohne `abErstemBild` steht die Fläche in WebKit im ersten Bild schon am
    Ziel (Fortschritt 1), und die Bewegung wartet in keiner Maschine.
  */
  test('eine Bewegung beginnt mit dem ersten gezeichneten Bild, auch wenn dessen Aufbau lange dauert', async ({ page }) => {
    await oeffnen(page, '/invoices');
    const ersterStand = page.evaluate(() => new Promise<{ wartet: boolean; fortschritt: number }>((fertig) => {
      new MutationObserver((_, b) => {
        const fahrt = document.querySelector('main .segment-gleiter')?.getAnimations()[0];
        if (!fahrt) return;
        b.disconnect();
        const wartet = fahrt.playState === 'paused';
        requestAnimationFrame(() => fertig({ wartet, fortschritt: Number(fahrt.effect!.getComputedTiming().progress) }));
        const ende = performance.now() + 300;
        while (performance.now() < ende); // der Aufbau einer großen Liste
      }).observe(document.querySelector('main')!, { childList: true, subtree: true });
    }));
    await page.locator('main .segment > button').filter({ hasText: 'Alle' }).first().tap();
    expect(await ersterStand).toEqual({ wartet: true, fortschritt: 0 });
    // Und sie wartet nicht für immer.
    await expect(page.locator('main .segment-gleiter')).toHaveCount(0);
  });

  /* Gegenprobe: mit dem Stand davor beginnt die zweite Fahrt am zweiten Feld (≈ 110 px neben der Fläche), und zwei Flächen fahren zugleich. */
  test('mitten in der Fahrt neu getippt fährt die Fläche von dort weiter, wo sie steht', async ({ page }) => {
    await oeffnen(page, '/admin-projects');
    const felder = page.locator('main .segment > button');
    await expect(felder.nth(2)).toBeVisible();
    // Die erste Fahrt auf halbem Weg anhalten, damit „mitten drin“ nicht vom Rechner abhängt.
    await page.evaluate(() => {
      new MutationObserver((_, b) => {
        const fahrt = document.querySelector('main .segment-gleiter')?.getAnimations()[0];
        if (!fahrt) return;
        b.disconnect();
        fahrt.play = () => undefined;
        fahrt.pause();
        fahrt.currentTime = Number(fahrt.effect!.getTiming().duration) * 0.3;
      }).observe(document.querySelector('main')!, { childList: true, subtree: true });
    });
    await felder.nth(2).tap();
    const gleiter = page.locator('main .segment-gleiter');
    await expect(gleiter).toHaveCount(1);
    const mitte = (await gleiter.boundingBox())!;
    const neu = page.evaluate(() => new Promise<{ links: number; anzahl: number }>((fertig) => {
      const alt = document.querySelector('main .segment-gleiter');
      new MutationObserver((_, b) => {
        const g = [...document.querySelectorAll('main .segment-gleiter')].find((x) => x !== alt);
        const fahrt = g?.getAnimations()[0];
        if (!g || !fahrt) return;
        b.disconnect();
        fahrt.pause();
        fahrt.currentTime = 0;
        fertig({ links: g.getBoundingClientRect().left, anzahl: document.querySelectorAll('main .segment-gleiter').length });
        fahrt.play();
      }).observe(document.querySelector('main')!, { childList: true, subtree: true });
    }));
    await felder.nth(1).tap();
    const start = await neu;
    expect(start.anzahl).toBe(1);
    expect(Math.abs(start.links - mitte.x)).toBeLessThan(4);
    await expect(gleiter).toHaveCount(0);
    await expect(felder.nth(1)).toHaveClass(/segment-an/);
  });

  /* Die Leiste entsteht hier mit der Seite neu („Woche“ → „Tag“ wechselt die Adresse). Gegenprobe: davor blendete die ganze Seite samt Segment ein. */
  test('wechselt die Auswahl die Adresse, bleibt sie stehen und gleitet trotzdem', async ({ page }) => {
    await oeffnen(page, '/assignments/woche');
    const tag = page.locator('main .segment > button').filter({ hasText: /^Tag$/ }).first();
    await expect(tag).toBeVisible();
    await mitschreiben(page);
    await tag.tap();
    await expect(tag).toHaveClass(/segment-an/);
    await expect.poll(async () => (await fahrten(page)).some((f) => f.wer.includes('segment-gleiter'))).toBe(true);
    const f = await fahrten(page);
    expect(f.filter((x) => x.traegtLeiste)).toEqual([]);
    expect(f.some((x) => x.art === 'opacity' && x.folgt)).toBe(true);
    expect(f.filter((x) => x.art === 'color').length).toBe(2);
  });

  /* Gegenprobe: davor sprang die Fläche des Tages in einem Bild. */
  test('der Tag im Wochenplan: die Fläche gleitet zum neuen Tag', async ({ page }) => {
    await oeffnen(page, '/assignments/woche');
    const tage = page.locator('main .tagwahl > button');
    await expect(tage.first()).toBeVisible();
    const ziel = page.locator('main .tagwahl > button:not([aria-pressed="true"])').first();
    await mitschreiben(page);
    await ziel.tap();
    await expect.poll(async () => (await fahrten(page)).filter((f) => f.wer.includes('tagwahl-gleiter') && f.art === 'transform').length).toBe(1);
    await expect(page.locator('main .tagwahl-gleiter')).toHaveCount(0);
  });

  /*
    REITER EINES BEREICHS (V11: jeder ist eine eigene Seite). Gegenprobe: mit
    dem Stand davor blendet `.inhalt` samt Kopf und Leiste ein — der Strich
    fuhr unsichtbar.
  */
  test('Reiter eines Bereichs: Leiste und Ortszeile bleiben stehen, der Strich ist zu sehen, der Rest blendet ein — hin und zurück', async ({ page }) => {
    await oeffnen(page, '/invoices');
    const reiter = page.locator('.bereichs-reiter a');
    await mitschreiben(page);
    await reiter.nth(1).tap();
    await expect(reiter.nth(1)).toHaveAttribute('aria-current', 'page');
    await expect.poll(async () => (await fahrten(page)).some((f) => STRICH.test(f.wer) && f.art === 'transform')).toBe(true);
    let f = await fahrten(page);
    expect(f.filter((x) => x.traegtLeiste || /seitenkopf-ort/.test(x.wer))).toEqual([]);
    expect(f.some((x) => x.art === 'opacity' && x.folgt)).toBe(true);
    await expect(page.locator('[data-unterlinie]')).toHaveCount(0);
    await mitschreiben(page);
    // Die Vorschau führt die Adresse im Speicher (kein „Zurück“ des Browsers); den Weg ohne Tipp prüft `seitenwechsel.test.ts`.
    await reiter.nth(0).tap();
    await expect(reiter.nth(0)).toHaveAttribute('aria-current', 'page');
    f = await fahrten(page);
    expect(f.filter((x) => x.traegtLeiste)).toEqual([]);
    expect(f.some((x) => x.art === 'opacity' && x.folgt)).toBe(true);
  });

  /* Gegenprobe: davor kam der Bereich ohne jede Bewegung (`hidden` fällt weg, nichts wird eingesetzt). */
  test('Reiter einer Akte: der Bereich blendet ein', async ({ page }) => {
    await oeffnen(page, '/customers/k1');
    await mitschreiben(page);
    await page.getByRole('tab').nth(1).tap();
    await expect(page.getByRole('tab').nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect.poll(async () => (await fahrten(page)).filter((f) => f.wer.includes('akten-bereich') && f.art === 'opacity').length).toBe(1);
  });

  /* Gegenprobe: davor stand der Inhalt einer aufgeklappten Karte hart da (ihr Körper ist immer im Bild, `aufklappen.ts` sah nichts Neues). */
  test('eine Karte, die aufklappt, blendet ihren Inhalt ein', async ({ page }) => {
    await oeffnen(page, '/invoices');
    const knopf = page.locator('.karte-klappe-knopf').first();
    await expect(knopf).toBeVisible();
    if (await knopf.getAttribute('aria-expanded') === 'true') await knopf.click();
    await expect(knopf).toHaveAttribute('aria-expanded', 'false');
    await page.waitForTimeout(400);
    await mitschreiben(page);
    await knopf.click();
    await expect.poll(async () => (await fahrten(page)).filter((f) => f.art === 'transform+opacity').length).toBeGreaterThan(0);
  });

  /* Gegenprobe: davor sprang ein Inhalt nach 160 ms hart auf die leere Fläche. Die Uhr wird gestellt statt gewartet: unter Last wären es 250 ms. */
  test('kommt der Inhalt, bevor der Platzhalter zu sehen war, aber nach dem Seitenwechsel, blendet nur er ein', async ({ page }) => {
    await zeitenOeffnen(page);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await mitschreiben(page);
    const geist = await page.evaluate(async () => {
      const ul = [...document.querySelectorAll('ul')].find((u) => u.querySelectorAll(':scope > li.zeile').length >= 4)!;
      const eltern = ul.parentElement!;
      const platz = document.createElement('div');
      platz.className = 'lade-liste';
      platz.innerHTML = '<div class="skeleton h-4"></div>';
      const uhr = performance.now.bind(performance);
      const start = uhr();
      performance.now = () => start;
      eltern.replaceChild(platz, ul);
      await new Promise((f) => queueMicrotask(() => f(0)));
      performance.now = () => start + 160;
      eltern.replaceChild(ul, platz);
      await new Promise((f) => queueMicrotask(() => f(0)));
      performance.now = uhr;
      return !!document.querySelector('.platzhalter-geist');
    });
    expect(geist).toBe(false);
    expect((await fahrten(page)).filter((f) => f.wer.startsWith('ul.') && f.art === 'opacity').length).toBe(1);
  });

  /* Gegenprobe: davor war alles im nächsten Bild weg, kein Abbild. */
  test('Menü, Suche und Meldung gehen weich — als stummes Abbild, der Fokus ist sofort zurück', async ({ page }) => {
    await oeffnen(page, '/invoices');
    await page.evaluate(() => {
      const w = window as unknown as { gingen: string[] };
      w.gingen = [];
      new MutationObserver((l) => { for (const e of l) for (const n of e.addedNodes) {
        if (!(n instanceof HTMLElement) || !n.matches('.lot-menue[data-geist], .schleier[data-geist]')) continue;
        w.gingen.push(`${n.classList[0]} stumm=${n.inert && n.getAttribute('aria-hidden') === 'true'} rollen=${n.matches('[role]') || !!n.querySelector('[role], [id], [aria-modal]')}`);
      } }).observe(document.body, { childList: true, subtree: true });
    });
    const mehr = page.locator('main button[aria-haspopup="menu"]').first();
    await mehr.click();
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(mehr).toBeFocused();
    await page.locator('.kopfzeile-suche').click();
    await expect(page.getByRole('dialog', { name: 'Suchen oder springen' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Suchen oder springen' })).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { gingen: string[] }).gingen)).toEqual([
      'lot-menue stumm=true rollen=false', 'schleier stumm=true rollen=false',
    ]);
    await page.goto(pfad('/', 'Mitarbeiter') + '&module=zeiterfassung.timer');
    await beobachterBereit(page);
    const vorher = await page.evaluate(() => {
      const w = window as unknown as { gingen: string[] };
      w.gingen = [];
      new MutationObserver((l) => { for (const e of l) for (const n of e.addedNodes) if (e.target === document.body && n instanceof HTMLElement && n.matches('.meldung[data-geist]')) w.gingen.push(n.className); })
        .observe(document.body, { childList: true, subtree: true });
      return w.gingen.length;
    });
    expect(vorher).toBe(0);
    await page.getByRole('button', { name: 'Arbeitstag starten' }).click();
    await expect(page.locator('.meldungen .meldung')).toHaveCount(1);
    await expect(page.locator('.meldungen .meldung')).toHaveCount(0, { timeout: 12_000 });
    expect(await page.evaluate(() => (window as unknown as { gingen: string[] }).gingen.length)).toBe(1);
    await expect(page.locator('[data-geist]')).toHaveCount(0);
  });

  /*
    DER TAKTGEBER MISST MIT (`takt.ts`): er liest die Oberkante jedes Blatts
    samt laufender Verschiebung. Ein Blatt, das in einem Aufklapper steckt,
    blendet deshalb nur; und nirgends ändert eine Bewegung einen Abstand, den
    er schon gesetzt hat. Gegenprobe: ohne die Regel in `bewegen` bekommt das
    Blatt 8 px falschen Abstand und behält ihn.
  */
  /*
    DAS FENSTER SPRINGT NICHT NACH (Rückmeldung am iPhone, 25.12.2026: „erscheint
    sehr sperrig und springt nach dem Laden noch einmal nach“). Oberkante, Höhe
    und Textlänge des Fensters je Bild, vom Tipp bis es wieder weg ist.
  */
  const fensterSpur = (page: Page) => page.evaluate(() => {
    const w = window as unknown as { __spur: Array<{ oben: number; hoehe: number; text: number }>; __aus: boolean };
    w.__spur = [];
    w.__aus = false;
    const bild = () => {
      const f = document.querySelector<HTMLElement>('.lot-overlay > [data-lot-inhalt]');
      if (f) { const r = f.getBoundingClientRect(); w.__spur.push({ oben: Math.round(r.top), hoehe: Math.round(r.height), text: f.innerText.length }); }
      if (!w.__aus) requestAnimationFrame(bild);
    };
    requestAnimationFrame(bild);
  });
  const spurHolen = (page: Page) => page.evaluate(() => {
    const w = window as unknown as { __spur: Array<{ oben: number; hoehe: number; text: number }>; __aus: boolean };
    w.__aus = true;
    return w.__spur;
  });

  test('Artikel im Lager: kommen die Bewegungen später, steht das Fenster schon in seiner Höhe — und fährt so auch hinaus', async ({ page }) => {
    // Gegenprobe: ohne `useBlattHoehe` wächst es beim Eintreffen, ohne `useBeimSchliessen` fällt es beim Schließen auf seinen Kopf zusammen.
    await page.route(/vorschau\/db\/(pg\/)?materials\.ts/, async (r) => {
      const a = await r.fetch();
      const quelle = await a.text();
      await r.fulfill({ response: a, body: quelle.replace(/A\([\w$]+\.lagerbewegungen\)/g, (m) => `new Promise((f) => setTimeout(() => f(${m}), 700))`) });
    });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/lager'));
    const zeile = page.getByRole('button', { name: 'Kupferrohr 22 mm, Stange 5 m, hart' });
    await expect(zeile).toBeVisible();
    await beobachterBereit(page);
    await fensterSpur(page);
    await zeile.click();
    const fenster = page.locator('.lot-overlay:not([data-geist]) > [data-lot-inhalt]');
    await expect(fenster.locator('.lade-liste')).toHaveCount(1);
    await expect(fenster.getByText('Wareneingang +8 Stk')).toBeVisible();
    // Der Platzhalter blendet noch aus und zählt so lange mit; auf einem vollen Rechner dauert das länger als eine feste Frist.
    await expect(fenster.locator('.platzhalter-geist')).toHaveCount(0);
    const textOffen = await fenster.evaluate((f: HTMLElement) => f.innerText.length);
    await fenster.getByRole('button', { name: 'Schließen' }).click();
    await expect(page.locator('.lot-overlay')).toHaveCount(0);
    const spur = await spurHolen(page);
    expect([...new Set(spur.map((b) => b.hoehe))], 'eine Höhe, von der ersten bis zur letzten Aufnahme').toHaveLength(1);
    expect(spur[spur.length - 1].text, 'im letzten Bild steht noch alles darin').toBe(textOffen);
    // Es fährt nur herein und danach nur hinaus: dazwischen kein zweiter Weg.
    const tiefster = spur.reduce((n, b, i) => (b.oben < spur[n].oben ? i : n), 0);
    const herein = spur.slice(0, tiefster + 1).map((b) => b.oben);
    expect(herein.every((o, i) => i === 0 || o <= herein[i - 1])).toBe(true);
    expect(spur.length).toBeGreaterThan(4);
  });

  test('wächst ein Blatt sonst, gleitet seine Oberkante an die neue Stelle', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/lager'));
    await expect(page.locator('.seitenkopf')).toBeVisible();
    await beobachterBereit(page);
    await page.locator('.seitenkopf').getByRole('button', { name: /Hilfe/ }).click();
    const fenster = page.locator('.lot-overlay:not([data-geist]) > [data-lot-inhalt]');
    await expect(fenster).toBeVisible();
    await page.waitForTimeout(700);
    const m = await fenster.evaluate(async (f: HTMLElement) => {
      const bild = () => new Promise<void>((los) => { requestAnimationFrame(() => los()); });
      const steht = async () => { do await bild(); while (f.getAnimations().length > 0); };
      const oben = () => f.getBoundingClientRect().top;
      // Bei jedem Text gleich: das Blatt zuerst klein machen, dann einmal wachsen lassen.
      const inhalt = f.querySelector<HTMLElement>('.fenster-inhalt')!;
      inhalt.style.maxHeight = '160px';
      await bild();
      await steht();
      const vorher = oben();
      inhalt.style.maxHeight = '300px';
      const ziel = oben();
      // Der Beobachter meldet sich nach diesem Bild und vor seinem Zeichnen; das nächste zeigt den Anfang des Wegs.
      await bild();
      await bild();
      const anfang = oben();
      await steht();
      return { vorher, ziel, anfang, ende: oben() };
    });
    expect(m.vorher - m.ziel).toBeGreaterThan(80);
    // Gegenprobe: ohne den Beobachter steht schon das nächste Bild am Ziel.
    expect(Math.abs(m.anfang - m.vorher)).toBeLessThan(1);
    expect(Math.abs(m.ende - m.ziel)).toBeLessThan(1);
  });

  test('ein Fenster, das mit seinem Gegenstand verschwindet, fährt trotzdem hinaus — gerollt, wie es stand', async ({ page }) => {
    // Rechnung, Termin, Einsatz, Anforderung: der Aufrufer nimmt das Fenster aus dem Baum. Vorher war es im nächsten Bild weg.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(pfad('/invoices'));
    await expect(page.locator('.zeile-ziel').first()).toBeVisible();
    await beobachterBereit(page);
    await page.locator('.zeile-ziel').first().click();
    const fenster = page.locator('.lot-overlay:not([data-geist]) > [data-lot-inhalt]');
    await expect(fenster).toBeVisible();
    await page.waitForTimeout(500);
    await fenster.locator('.fenster-inhalt').evaluate((i) => { i.scrollTop = 60; });
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      const w = window as unknown as { __geist: Array<{ stumm: boolean; rolle: string | null; gerollt: number; weg: string }> };
      w.__geist = [];
      new MutationObserver((ein) => { for (const e of ein) for (const n of e.addedNodes) if (n instanceof HTMLElement && n.matches('.lot-overlay[data-geist]')) requestAnimationFrame(() => {
        const i = n.querySelector<HTMLElement>('[data-lot-inhalt]')!;
        w.__geist.push({ stumm: n.inert && n.getAttribute('aria-hidden') === 'true', rolle: i.getAttribute('role'), gerollt: Math.round(n.querySelector('.fenster-inhalt')!.scrollTop), weg: getComputedStyle(i).animationName });
      }); }).observe(document.body, { childList: true, subtree: true });
    });
    await fenster.getByRole('button', { name: 'Schließen' }).click();
    await expect(page.locator('.lot-overlay')).toHaveCount(0);
    const geister = await page.evaluate(() => (window as unknown as { __geist: unknown[] }).__geist);
    expect(geister).toEqual([{ stumm: true, rolle: null, gerollt: 60, weg: 'blatt-hinaus' }]);
  });

  test('ein Blatt in einem Aufklapper wird nicht verschoben und liegt danach auf der Rasterlinie', async ({ page }) => {
    await oeffnen(page, '/invoices');
    await page.evaluate(() => {
      const d = document.createElement('details');
      d.id = 'probe';
      d.innerHTML = '<summary>Mehr</summary><div id="probe-inhalt"><section class="karte" id="probe-blatt">Ein Blatt</section></div>';
      document.querySelector('.inhalt')!.append(d);
      document.querySelector<HTMLElement>('.inhalt')!.style.setProperty('padding-bottom', '20rem');
    });
    await mitschreiben(page);
    // Ein Blatt, das während der Bewegung kommt: der Taktgeber misst mitten im Weg.
    await page.evaluate(() => new MutationObserver((_, b) => { b.disconnect(); requestAnimationFrame(() => document.querySelector('.inhalt')!.append(document.createElement('div'))); })
      .observe(document.querySelector('#probe')!, { attributes: true }));
    await page.locator('#probe > summary').click();
    await expect.poll(async () => (await fahrten(page)).length).toBeGreaterThan(0);
    expect((await fahrten(page)).filter((f) => f.wer.startsWith('div.') && f.art !== 'opacity')).toEqual([]);
    await page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === 'running'));
    const rest = await page.evaluate(() => {
      const main = document.querySelector<HTMLElement>('main')!;
      const flaeche = [main, ...main.querySelectorAll<HTMLElement>('*')].find((x) => x.style.getPropertyValue('--takt-breite') && !x.matches('.inhalt')) ?? main;
      const y = parseFloat(getComputedStyle(flaeche).backgroundPosition.split(' ')[1]) || 0;
      const lage = document.querySelector('#probe-blatt')!.getBoundingClientRect().top - flaeche.getBoundingClientRect().top - y;
      return Math.min(((lage % 24) + 24) % 24, 24 - (((lage % 24) + 24) % 24));
    });
    expect(rest).toBeLessThan(0.6);
  });

  for (const [wo, name, tipp] of [['/invoices', 'Reiter', '.bereichs-reiter a:not([aria-current])'], ['/invoices', 'Karte klappt', '.karte-klappe-knopf'], ['/accounting', 'Segment', '.segment > button:not(.segment-an)'], ['/customers/k1', 'Reiter der Akte', '[role="tab"][aria-selected="false"]']] as const) {
    test(`auf ${wo} misst der Taktgeber während der Bewegung dasselbe wie danach (${name})`, async ({ page }) => {
      await oeffnen(page, wo);
      const verlauf = page.evaluate(() => new Promise<{ letzte: string; danach: string; blaetter: number }>((fertig) => {
        const stand = () => [...document.querySelectorAll<HTMLElement>('.inhalt [data-takt-oben]')].filter((b) => b.getClientRects().length && !b.closest('[data-geist]')).map((b) => `${b.dataset.taktOben}/${b.dataset.taktUnten}`).join(' ');
        document.addEventListener('click', () => {
          const bild = () => {
            const laeuft = document.getAnimations().some((a) => a.playState !== 'finished' && a.effect instanceof KeyframeEffect && !!a.effect.target?.closest('.inhalt, main'));
            if (laeuft || performance.now() - t0 < 700) { requestAnimationFrame(bild); return; }
            const letzte = stand();
            // Alles steht: noch einmal von vorn messen lassen. Bliebe etwas aus der Bewegung hängen, stünde jetzt etwas anderes da.
            window.dispatchEvent(new Event('resize'));
            setTimeout(() => fertig({ letzte, danach: stand(), blaetter: stand().split(' ').length }), 300);
          };
          const t0 = performance.now();
          requestAnimationFrame(bild);
        }, { once: true, capture: true });
      }));
      await page.locator(`main ${tipp}`).first().click();
      const v = await verlauf;
      expect(v.blaetter).toBeGreaterThan(0);
      expect(v.letzte).not.toBe('');
      expect(v.letzte).toBe(v.danach);
    });
  }

  /*
    DRÜCKEN (style.md V11, § 1: „Alles Antippbare gibt beim Drücken nach“).
    Gegenprobe: davor antworteten acht der zehn Stellen gar nicht.
  */
  for (const reduziert of [false, true]) test(`alles Antippbare antwortet, solange der Finger liegt${reduziert ? ' — reduziert: nur mit der Deckkraft' : ''}`, async ({ page }) => {
    await oeffnen(page, '/invoices', reduziert ? 'reduce' : 'no-preference');
    // Auch, was es noch gar nicht gibt: ein Knopf ohne jede Klasse.
    await page.evaluate(() => { const k = document.createElement('button'); k.id = 'kuenftig'; k.textContent = 'Künftiger Knopf'; document.querySelector('main')!.prepend(k); });
    const stellen: Array<[string, string, 'leiser' | 'kleiner']> = [
      ['künftiger Knopf', '#kuenftig', 'leiser'],
      ['Reiter', '.bereichs-reiter a:not([aria-current])', 'leiser'],
      ['Segment', '.segment > button:not(.segment-an)', 'leiser'],
      ['Hilfe', '.seitenkopf-hilfe', 'leiser'],
      ['Zeile', 'main li.zeile .zeile-ziel', 'leiser'],
      ['⋯', 'main button[aria-haspopup="menu"]', 'kleiner'],
      ['Suche im Kopf', '.kopfzeile-suche', 'kleiner'],
      ['Punkt der Fußleiste', '.unten a:not([aria-current]) > .unten-symbol', 'kleiner'],
    ];
    for (const [name, sel, wie] of stellen) {
      const el = page.locator(sel).first();
      await el.scrollIntoViewIfNeeded();
      const r = (await el.boundingBox())!;
      const stand = () => el.evaluate((e) => { const s = getComputedStyle(e); return { deck: Number(s.opacity), mass: s.scale === 'none' ? 1 : Number(s.scale) }; });
      expect(await stand(), name).toEqual({ deck: 1, mass: 1 });
      await page.mouse.move(r.x + Math.min(r.width / 2, 40), r.y + r.height / 2);
      await page.mouse.down();
      if (wie === 'leiser') await expect.poll(async () => (await stand()).deck, { message: name }).toBeLessThan(0.65);
      else if (!reduziert) await expect.poll(async () => (await stand()).mass, { message: name }).toBeLessThan(0.95);
      else { await page.waitForTimeout(150); expect((await stand()).mass, name).toBe(1); }
      // Daneben loslassen: nichts wird ausgelöst, und es kommt zurück.
      await page.mouse.move(2, 400);
      await page.mouse.up();
      await expect.poll(stand, { message: name }).toEqual({ deck: 1, mass: 1 });
    }
  });

  /*
    „BEWEGUNG REDUZIEREN“ GILT FÜR JEDE DIESER BEWEGUNGEN: keine einzige wird
    angelegt, kein Abbild, alles steht sofort am Ziel. Gegenprobe: ohne die
    Frage in `kannBewegen` sind es Dutzende.
  */
  test('mit reduzierter Bewegung steht alles sofort am Ziel', async ({ page }) => {
    await oeffnen(page, '/invoices', 'reduce');
    await mitschreiben(page);
    await page.evaluate(() => {
      const w = window as unknown as { geister: number };
      w.geister = 0;
      new MutationObserver((l) => { for (const e of l) for (const n of e.addedNodes) if (n instanceof HTMLElement && n.matches('[data-geist], [data-unterlinie], .platzhalter-geist, .unten-gleiter')) w.geister++; })
        .observe(document.body, { childList: true, subtree: true });
    });
    /** Bewegungen aus dem Stil: höchstens die 0,01 ms der Grundregel (`index.css`). */
    const ausDemStil = () => page.evaluate(() => Math.max(0, ...document.getAnimations().map((a) => Number(a.effect!.getTiming().duration))));
    await page.locator('main .segment > button').filter({ hasText: 'Alle' }).first().tap();
    expect(await ausDemStil()).toBeLessThan(1);
    await page.locator('.bereichs-reiter a').nth(1).tap();
    await expect(page.locator('.bereichs-reiter a').nth(1)).toHaveAttribute('aria-current', 'page');
    expect(await page.locator('.inhalt').evaluate((e) => getComputedStyle(e).opacity)).toBe('1');
    await page.locator('.kopfzeile-suche').click();
    expect(await ausDemStil()).toBeLessThan(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('.suchfenster')).toHaveCount(0);
    await page.locator('.unten button').filter({ hasText: 'Mehr' }).click();
    expect(await ausDemStil()).toBeLessThan(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('.blatt')).toHaveCount(0);
    expect(await fahrten(page)).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { geister: number }).geister)).toBe(0);
  });
});
