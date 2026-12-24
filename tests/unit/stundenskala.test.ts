import { describe, it, expect } from 'vitest';
import type { PlanPerson } from '@/features/dashboard/start/regeln';
import { lage, marken, reihen, skala } from '@/features/dashboard/start/stundenskala';
import { aktuellerEinsatz, nachBeginn } from '@/features/assignments/aktuellerEinsatz';

const e = (id: string, von: string | null, bis: string | null): PlanPerson['einsaetze'][number] => ({ id, projectNumber: `B-${id}`, customerName: id, von, bis });
const person = (...einsaetze: PlanPerson['einsaetze']): PlanPerson => ({ uid: 'u', name: 'Max', einsaetze });

describe('die Stundenskala der Tagesleiste', () => {
  it('zeigt 7 bis 17 Uhr und zieht sich nur auf, wenn jemand früher anfängt oder später fertig ist', () => {
    expect(skala([])).toEqual({ von: 7, bis: 17 });
    expect(skala([person(e('a', '08:00', '12:00'))])).toEqual({ von: 7, bis: 17 });
    expect(skala([person(e('a', '05:30', '18:15'))])).toEqual({ von: 5, bis: 19 });
    expect(marken({ von: 7, bis: 17 })).toEqual([7, 9, 11, 13, 15, 17]);
  });

  it('ein Einsatz ohne Uhrzeit reicht über den ganzen Tag, ohne Ende bis zum Abend', () => {
    const s = { von: 7, bis: 17 };
    expect(reihen([e('a', null, null)], s, 9)[0][0]).toMatchObject({ links: 0, breite: 100, spaeter: false });
    expect(reihen([e('a', '12:00', null)], s, 9)[0][0]).toMatchObject({ links: 50, breite: 50, spaeter: true });
  });

  it('was sich überschneidet, liegt untereinander; was folgt, daneben', () => {
    const s = { von: 7, bis: 17 };
    const r = reihen([e('mittag', '12:00', '15:00'), e('tag', null, null), e('frueh', '07:00', '12:00')], s, 13);
    expect(r.map((reihe) => reihe.map((b) => b.id))).toEqual([['tag'], ['frueh', 'mittag']]);
  });

  it('nichts ragt über die Leiste hinaus', () => {
    const s = { von: 7, bis: 17 };
    const [b] = reihen([e('a', '05:00', '20:00')], s, 9)[0];
    expect([b.links, b.breite]).toEqual([0, 100]);
    expect(lage(12, s)).toBe(50);
  });
});

describe('welcher Einsatz jetzt gilt', () => {
  const tag = [{ bis: '10:00' }, { bis: '13:00' }, { bis: '17:00' }];
  it('der laufende oder der nächste, nach dem letzten der letzte', () => {
    expect(aktuellerEinsatz(tag, '08:00')).toBe(0);
    expect(aktuellerEinsatz(tag, '10:00')).toBe(1);
    expect(aktuellerEinsatz(tag, '18:00')).toBe(2);
  });
  it('ohne Ende gilt er bis zum Abend; ohne Einsatz die erste Stelle', () => {
    expect(aktuellerEinsatz([{ bis: '10:00' }, { bis: null }, { bis: '17:00' }], '20:00')).toBe(1);
    expect(aktuellerEinsatz([], '08:00')).toBe(0);
  });
  it('„ab 07:00“ gilt, bis der nächste beginnt — nicht den ganzen Tag', () => {
    const offen = [{ von: '07:00' }, { von: '10:00', bis: '12:00' }, { von: '14:00' }];
    expect(aktuellerEinsatz(offen, '09:59')).toBe(0);
    expect(aktuellerEinsatz(offen, '10:00')).toBe(1);
    expect(aktuellerEinsatz(offen, '19:00')).toBe(2);
  });
  it('gereiht nach Beginn: „ab 07:00“ vor „08:00–12:00“, „bis“ zuerst, ohne Uhrzeit zuletzt', () => {
    const tag2 = [{ n: 'ganztags' }, { n: '16', von: '16:00', bis: '18:00' }, { n: 'ab 7', von: '07:00' }, { n: '8', von: '08:00', bis: '12:00' }, { n: 'bis 9', bis: '09:00' }];
    expect([...tag2].sort(nachBeginn).map((e) => e.n)).toEqual(['bis 9', 'ab 7', '8', '16', 'ganztags']);
  });
});
