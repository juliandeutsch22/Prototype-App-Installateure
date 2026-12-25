import { describe, expect, it } from 'vitest';
import { uebertragsRegel, urlaubsjahrZeitraum, urlaubsStand, type UrlaubsPosten } from '@/lib/time';
import { mitHinweisen, nichtVerjaehrt } from '@/lib/urlaubsregeln';
import { anspruchstage, anspruchszeitraum, urlaubsjahrVon, type BeginnJePerson } from '@shared/urlaubsjahr';
import { textUrlaubHinweis } from '@shared/notifyLogic';
import { baldVerjaehrt, erinnerung, hinweisText, offeneJahrgaenge, ungelesen } from '@/features/vacations/urlaubHinweise';
import { aliquoterAnspruch } from '@/features/users/benutzerEntwurf';
import { rumpfjahrVorschlag } from '@/features/users/rumpfjahr';
import type { AppUser, Company, UrlaubHinweis, UrlaubsanspruchAnpassung } from '@/types';

/**
 * ARBEITSJAHR JE PERSON (Z-11) UND VERJÄHRUNG NUR MIT HINWEIS (Z-12).
 * Kein Fall hängt am Tagesdatum: der Bezugstag steht überall dabei.
 */
const ARBEITSJAHR = { urlaubsjahrVerlauf: [{ ab: null, art: 'arbeitsjahr' as const }] };
const UMGESTELLT = {
  urlaubJahresbeginn: '01-01',
  urlaubsjahrVerlauf: [{ ab: null, art: 'fest' as const, tag: '01-01' }, { ab: '2027-02-10', art: 'arbeitsjahr' as const }],
};
const person = (eintritt: string | null, start = '2025-01-01') =>
  ({ yearlyVacationDays: 25, initialVacationDays: null, appStartDate: start, eintritt }) as unknown as AppUser;
const stand = (betrieb: Partial<Company>, p: AppUser, am: string, posten: UrlaubsPosten[] = [], hinweise: number[] = []) => {
  const regel = mitHinweisen(uebertragsRegel(betrieb, p), hinweise.map((urlaubsjahr) => ({ urlaubsjahr, rechtzeitig: true })));
  return urlaubsStand(p, urlaubsjahrVon(am, regel.jahresbeginn!), posten, regel, [], am);
};

describe('Z-11: das Arbeitsjahr beginnt am Jahrestag des Eintritts', () => {
  const p = person('2026-05-18', '2026-05-18');

  it('der neue Anspruch entsteht am Jahrestag, nicht am 1. Jänner', () => {
    expect(stand(ARBEITSJAHR, p, '2027-01-01').rest).toBe(25);
    expect(stand(ARBEITSJAHR, p, '2027-05-17').rest).toBe(25);
    expect(stand(ARBEITSJAHR, p, '2027-05-18').rest).toBe(50);
    // Gegenprobe: mit dem Kalenderjahr wären es am 1. Jänner schon 50.
    expect(stand({}, p, '2027-01-01').rest).toBe(50);
  });

  it('das laufende Urlaubsjahr heißt bis zum Tag vor dem Jahrestag', () => {
    const beginn = uebertragsRegel(ARBEITSJAHR, p).jahresbeginn!;
    expect(urlaubsjahrZeitraum(2026, beginn)).toEqual({ von: '2026-05-18', bis: '2027-05-17', kalenderjahr: false });
  });

  it('zwei Personen haben verschiedene Jahre, ohne Eintritt gilt der feste Tag', () => {
    expect(stand(ARBEITSJAHR, person('2025-01-01'), '2026-06-01').rest).toBe(50);
    expect(stand(ARBEITSJAHR, person('2025-09-01', '2025-09-01'), '2026-06-01').rest).toBe(25);
    expect(uebertragsRegel({ ...ARBEITSJAHR, urlaubJahresbeginn: '07-01' }, person(null)).jahresbeginn).toBe('07-01');
  });

  it('ein 29. Februar gilt in jedem Jahr als 28.', () => {
    const b: BeginnJePerson = { eintritt: '2024-02-29', tag: '01-01', verlauf: ARBEITSJAHR.urlaubsjahrVerlauf };
    expect([2024, 2025, 2028].map((j) => anspruchstage(j, b))).toEqual([['2024-02-28'], ['2025-02-28'], ['2028-02-28']]);
  });

  it('wer mitten im Kalenderjahr eintritt, bekommt den vollen Anspruch vorgeschlagen', () => {
    const beginn = uebertragsRegel(ARBEITSJAHR, p).jahresbeginn!;
    expect(aliquoterAnspruch(25, '2026-05-18', beginn, 'taggenau').tage).toBe(25);
    expect(aliquoterAnspruch(25, '2026-05-18', '01-01', 'taggenau').tage).toBeLessThan(25);
  });
});

describe('Z-11: Wechsel vom festen Tag auf das Arbeitsjahr', () => {
  // Umgestellt am 10. Februar 2027.
  it('laufende Ansprüche bleiben; der nächste volle kommt am Jahrestag im selben Jahr', () => {
    const p = person('2020-07-01', '2027-01-01');
    expect(stand(UMGESTELLT, p, '2027-02-09').rest).toBe(25);
    expect(stand(UMGESTELLT, p, '2027-06-30').rest).toBe(25);
    expect(stand(UMGESTELLT, p, '2027-07-01').rest).toBe(50);
    expect(stand(UMGESTELLT, p, '2028-01-01').rest).toBe(50);
    expect(stand(UMGESTELLT, p, '2028-07-01').rest).toBe(75);
  });

  it('liegt der Jahrestag schon hinter der Umstellung, kommt vorher noch der 1. Jänner', () => {
    const p = person('2020-01-20', '2027-01-01');
    expect(stand(UMGESTELLT, p, '2027-12-31').rest).toBe(25);
    // 1. Jänner nach der alten Regel und 20. Jänner nach der neuen: die Überschneidung kommt der Person zugute.
    expect(stand(UMGESTELLT, p, '2028-01-01').rest).toBe(50);
    expect(stand(UMGESTELLT, p, '2028-01-20').rest).toBe(75);
  });

  it('das Umstellungsjahr endet mit seinem zweiten Anspruch — keiner verjährt zu früh', () => {
    const p = person('2020-07-01', '2027-01-01');
    const beginn = uebertragsRegel(UMGESTELLT, p).jahresbeginn!;
    expect(anspruchstage(2027, beginn)).toEqual(['2027-01-01', '2027-07-01']);
    expect(urlaubsjahrZeitraum(2027, beginn)).toMatchObject({ von: '2027-01-01', bis: '2028-06-30' });
    expect(anspruchszeitraum('2027-03-01', beginn)).toEqual({ von: '2027-01-01', bis: '2028-01-01' });
    expect(anspruchszeitraum('2028-03-01', beginn)).toEqual({ von: '2027-07-01', bis: '2028-07-01' });
    expect(stand(UMGESTELLT, p, '2030-06-30', [], [2027]).verfallen).toBe(0);
    expect(stand(UMGESTELLT, p, '2030-07-01', [], [2027]).verfallen).toBe(50);
  });

  it('wer nach der Umstellung eintritt, hat nur sein Arbeitsjahr', () => {
    const p = person('2027-09-06', '2027-09-06');
    expect(stand(UMGESTELLT, p, '2028-09-05').rest).toBe(25);
    expect(stand(UMGESTELLT, p, '2028-09-06').rest).toBe(50);
  });
});

describe('Z-11: Wechsel vom Arbeitsjahr auf einen festen Tag', () => {
  const betrieb = {
    urlaubJahresbeginn: '01-01', urlaubsjahrGrundlage: 'betriebsvereinbarung' as const,
    urlaubsjahrVerlauf: [{ ab: null, art: 'arbeitsjahr' as const }, { ab: '2027-10-04', art: 'fest' as const, tag: '01-01' }],
  };
  const p = person('2024-07-01', '2026-07-01');

  it('der neue Anspruch kommt am festen Tag, gekürzt wird nichts von selbst', () => {
    expect(stand(betrieb, p, '2027-12-31').rest).toBe(50);
    expect(stand(betrieb, p, '2028-01-01').rest).toBe(75);
    expect(stand(betrieb, p, '2028-07-01').rest).toBe(75);
  });

  it('vorgeschlagen wird der Unterschied zum aliquoten Teil des Arbeitsjahres', () => {
    // 1.7.–31.12.2027 sind 184 von 366 Tagen: 12,57 statt 25.
    expect(rumpfjahrVorschlag(betrieb, p, [])).toEqual({ urlaubsjahr: 2027, tage: -12.43, von: '2027-07-01', neuerBeginn: '2028-01-01' });
  });

  it('kein Vorschlag bei Einzelvereinbarung, für später Eintretende, nach der Übernahme und ohne Umstellung', () => {
    expect(rumpfjahrVorschlag({ ...betrieb, urlaubsjahrGrundlage: 'einzelvereinbarung' }, p, [])).toBeNull();
    expect(rumpfjahrVorschlag(betrieb, person('2028-02-01', '2028-02-01'), [])).toBeNull();
    expect(rumpfjahrVorschlag(betrieb, p, [{ urlaubsjahr: 2027, tage: -12.43, grund: 'Umstellung des Urlaubsjahres zum 01.01.2028' } as UrlaubsanspruchAnpassung])).toBeNull();
    expect(rumpfjahrVorschlag(UMGESTELLT, p, [])).toBeNull();
    expect(rumpfjahrVorschlag({ urlaubJahresbeginn: '07-01' }, p, [])).toBeNull();
  });
});

describe('Z-12: verjährt wird nur mit rechtzeitigem Hinweis', () => {
  const p = person(null);

  it('ohne Hinweis bleibt der Jahrgang und wird genannt, mit Hinweis verjährt er', () => {
    const ohne = stand({}, p, '2028-01-01');
    expect(ohne).toMatchObject({ rest: 100, verfallen: 0 });
    expect(nichtVerjaehrt(ohne, 2028)).toEqual([{ jahr: 2025, offen: 25 }]);
    const mit = stand({}, p, '2028-01-01', [], [2025]);
    expect(mit).toMatchObject({ rest: 75, verfallen: 25 });
    expect(nichtVerjaehrt(mit, 2028)).toEqual([]);
  });

  it('ein zu später Hinweis zählt nicht', () => {
    const regel = mitHinweisen(uebertragsRegel({}, p), [{ urlaubsjahr: 2025, rechtzeitig: false }]);
    expect(urlaubsStand(p, 2028, [], regel, [], '2028-01-01').verfallen).toBe(0);
  });

  it('ein stehen gebliebener Jahrgang wird zuerst verbraucht', () => {
    const s = stand({}, p, '2028-06-01', [{ von: '2028-03-01', tage: 10 }]);
    expect(s.jahrgaenge[0]).toEqual({ jahr: 2025, offen: 15 });
  });

  it('bleibt gleich: solange nichts verjährt, zählt jeder Jahrgang wie bisher — für jeden festen Tag', () => {
    let saat = 4711;
    const zufall = (n: number) => { saat = (saat * 1103515245 + 12345) % 2147483648; return Math.floor((saat / 2147483648) * n); };
    for (let i = 0; i < 500; i += 1) {
      const tag = ['01-01', '04-01', '07-01'][zufall(3)];
      const posten = Array.from({ length: 6 }, () => ({ von: `202${5 + zufall(3)}-0${1 + zufall(9)}-15`, tage: zufall(20) / 2 }));
      const q = person(`20${10 + zufall(15)}-0${1 + zufall(9)}-1${zufall(9)}`);
      for (const am of ['2026-03-01', '2027-02-28']) {
        const gesetz = urlaubsStand(q, urlaubsjahrVon(am, tag), posten, { jahresbeginn: tag }, [], am);
        // Ein Betrieb ohne Umstellung — und einer, dessen Umstellung noch bevorsteht.
        expect(stand({ urlaubJahresbeginn: tag }, q, am, posten)).toEqual(gesetz);
        expect(stand({ urlaubJahresbeginn: tag, urlaubsjahrVerlauf: [{ ab: null, art: 'fest', tag }, { ab: '2028-06-01', art: 'arbeitsjahr' }] }, q, am, posten)).toEqual(gesetz);
      }
    }
  });
});

describe('Z-12: der Hinweis selbst', () => {
  const h = (teil: Partial<UrlaubHinweis>): UrlaubHinweis => ({
    id: 'h1', companyId: 'b', userId: 'u1', urlaubsjahr: 2025, anlass: 'jahr-2026', tage: 5, offen: 5,
    verjaehrtAm: '2027-12-31', erteiltAm: '2026-01-01', rechtzeitig: true, gelesenAm: null, ...teil,
  });

  it('fordert auf und nennt Tage, Jahr, Betrieb, Gesetz und Datum', () => {
    const [j] = ungelesen([h({})], '2026-03-01');
    expect(hinweisText(j, 'Perl Installationen')).toBe(
      'Du hast noch 5 Tage Urlaub aus dem Urlaubsjahr 2025 offen. Bitte vereinbare den Verbrauch rechtzeitig mit Perl Installationen. Nicht verbrauchter Urlaub verjährt nach § 4 Abs 5 Urlaubsgesetz mit Ablauf des 31.12.2027.');
  });

  it('kam er zu spät, droht er mit nichts, was nicht eintritt', () => {
    const [j] = ungelesen([h({ rechtzeitig: false })], '2027-11-01');
    expect(hinweisText(j, undefined)).not.toMatch(/verjährt/);
  });

  it('je Urlaubsjahr einmal, mit dem jüngsten; Verbrauchtes und Vergangenes fehlt', () => {
    const zweiter = h({ id: 'h2', anlass: 'vorlauf', erteiltAm: '2027-09-24', offen: 3 });
    expect(offeneJahrgaenge([zweiter, h({ gelesenAm: 1 })], '2027-10-01').map((j) => j.hinweis.id)).toEqual(['h2']);
    expect(ungelesen([h({ gelesenAm: 1 })], '2026-03-01')).toEqual([]);
    expect(offeneJahrgaenge([h({ offen: 0 })], '2026-03-01')).toEqual([]);
    expect(offeneJahrgaenge([h({})], '2028-01-01')).toEqual([]);
  });

  it('erinnert ab sechs Wochen vor dem Tag des Betriebs, auch nach „Gelesen“', () => {
    const betrieb = { urlaubUebertrag: 'stichtag' as const, urlaubStichtag: '03-31' };
    const gelesen = [h({ gelesenAm: 1 })];
    expect(erinnerung(gelesen, betrieb, '2026-02-16')).toBeNull();
    expect(erinnerung(gelesen, betrieb, '2026-02-17')).toEqual({ bis: '2026-03-31', tage: 5 });
    expect(erinnerung(gelesen, betrieb, '2026-04-01')).toBeNull();
    expect(erinnerung(gelesen, {}, '2026-03-01')).toBeNull();
  });

  it('wer entscheidet, sieht nur, was in der Frist liegt und wirklich verjährt', () => {
    const leute = [{ uid: 'u1', name: 'Pia' }, { uid: 'u2', name: 'Max' }];
    const liste = [
      h({ gelesenAm: 5 }), h({ id: 'h2', anlass: 'vorlauf', erteiltAm: '2027-09-24' }),
      h({ id: 'h3', userId: 'u2' }),
      h({ id: 'h4', userId: 'u2', urlaubsjahr: 2024, anlass: 'vorlauf', rechtzeitig: false }),
      h({ id: 'h5', userId: 'weg', anlass: 'vorlauf' }),
    ];
    expect(baldVerjaehrt(liste, leute, '2027-10-01')).toEqual([
      { id: 'h2', name: 'Pia', urlaubsjahr: 2025, offen: 5, verjaehrtAm: '2027-12-31', gelesen: false },
    ]);
  });

  it('die Push-Meldung nennt alle Jahrgänge in einer Meldung', () => {
    expect(textUrlaubHinweis([
      { urlaubsjahr: 2025, tage: 2.5, verjaehrt_am: '2027-12-31' }, { urlaubsjahr: 2026, tage: 1, verjaehrt_am: '2028-12-31' },
    ])).toEqual({
      title: 'Offener Urlaub aus früheren Jahren',
      body: '2,5 Tage aus 2025, verjährt nach dem 31.12.2027; 1 Tag aus 2026, verjährt nach dem 31.12.2028. Bitte den Verbrauch vereinbaren.',
      link: '/', tag: 'urlaub-hinweis',
    });
    // Zu spät hingewiesen: dann verjährt nichts, und die Meldung sagt es auch nicht.
    expect(textUrlaubHinweis([{ urlaubsjahr: 2025, tage: 3, verjaehrt_am: '2027-12-31', verjaehrt: false }])?.body)
      .toBe('3 Tage aus 2025. Bitte den Verbrauch vereinbaren.');
    expect(textUrlaubHinweis([])).toBeNull();
    expect(textUrlaubHinweis('x')).toBeNull();
  });
});
