// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bewegen } from '@/lib/bewegung';
import { seitenwechselZeigen } from '@/lib/seitenwechsel';

/*
  DER WEG OHNE TIPP (Zurück-Geste des iPhones, 25.12.2026): die Vorschau der
  Browserprüfung führt die Adresse im Speicher und kennt kein „Zurück“ des
  Browsers. Was dabei blendet und was stehen bleibt, steht deshalb hier.
*/
const angelegt: Array<{ wer: string; bilder: Keyframe[] }> = [];
const echt = Element.prototype.animate;
beforeEach(() => {
  angelegt.length = 0;
  Element.prototype.animate = function (this: Element, bilder) {
    angelegt.push({ wer: this.id, bilder: bilder as Keyframe[] });
    return { pause: vi.fn(), play: vi.fn(), playState: 'paused' } as unknown as Animation;
  };
});
afterEach(() => { Element.prototype.animate = echt; document.body.innerHTML = ''; });

const seite = () => {
  document.body.innerHTML = `
    <div class="inhalt" id="seite">
      <header id="kopf"><p class="seitenkopf-ort" id="ort">Geld</p><h1 id="titel">Rechnungen</h1><div class="daumen" id="plus"></div></header>
      <div id="huelle"><nav class="reiterleiste" id="leiste"><a href="/invoices">Rechnungen</a><a href="/kontoauszug">Kontoauszug</a></nav><p id="satz"></p></div>
      <section id="liste"></section>
    </div>`;
  return document.getElementById('seite')!;
};
const wer = () => angelegt.map((a) => a.wer);

describe('Seitenwechsel', () => {
  it('zurück auf einen Reiter desselben Bereichs, ohne Tipp: Ort, Leiste und Hauptaktion bleiben stehen, der Rest blendet', () => {
    seitenwechselZeigen(seite(), '/kontoauszug', 'quer');
    expect(wer()).toEqual(['titel', 'satz', 'liste']);
    expect(angelegt.every((a) => a.bilder.every((b) => !b.transform))).toBe(true);
  });
  it('gleich geblieben: ein anderer Bereich blendet als Ganzes ein', () => {
    seitenwechselZeigen(seite(), '/customers', 'quer');
    expect(wer()).toEqual(['seite']);
  });
  it('gleich geblieben: tiefer kommt von rechts, zurück von links, und die Hauptaktion wartet', () => {
    const s = seite();
    seitenwechselZeigen(s, '/customers', 'tiefer');
    seitenwechselZeigen(s, '/customers/k1', 'zurueck');
    expect(angelegt.map((a) => a.bilder[0].transform)).toEqual(['translateX(3rem)', 'translateX(-3rem)']);
    expect(s.hasAttribute('data-seitenwechsel')).toBe(true);
  });
});

describe('Regel 2: kein Blatt wird senkrecht verschoben (`takt.ts` misst die Oberkante mit)', () => {
  const runter: Keyframe[] = [{ opacity: 0, transform: 'translateY(-0.5rem)' }, { opacity: 1, transform: 'none' }];
  const mach = (html: string) => { document.body.innerHTML = `<div class="inhalt">${html}</div>`; return document.getElementById('x')!; };
  it('was ein Blatt ist oder trägt, blendet nur', () => {
    bewegen(mach('<div id="x"><section class="karte"></section></div>'), runter);
    bewegen(mach('<section id="x" class="karte"></section>'), runter);
    expect(angelegt.map((a) => a.bilder)).toEqual([[{ opacity: 0 }, { opacity: 1 }], [{ opacity: 0 }, { opacity: 1 }]]);
  });
  it('wäre es nur verschoben, bleibt es stehen', () => {
    expect(bewegen(mach('<section id="x" class="karte"></section>'), [{ transform: 'translateY(9px)' }, { transform: 'none' }])).toBeNull();
    expect(angelegt).toEqual([]);
  });
  it('gleich geblieben: was IN einem Blatt liegt, das Abbild und ein Weg quer behalten ihre Verschiebung', () => {
    bewegen(mach('<section class="karte"><p id="x"></p></section>'), runter);
    bewegen(mach('<div id="x" data-geist><section class="karte"></section></div>'), runter);
    bewegen(mach('<div id="x"><section class="karte"></section></div>'), [{ transform: 'translateX(3rem)' }, { transform: 'none' }]);
    expect(angelegt.map((a) => a.bilder[0].transform)).toEqual(['translateY(-0.5rem)', 'translateY(-0.5rem)', 'translateX(3rem)']);
  });
});
