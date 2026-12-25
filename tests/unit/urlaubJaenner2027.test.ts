import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  reichtUeberJahr,
  uebertragsRegel,
  urlaubsStand,
  VERJAEHRUNG_JAHRE,
  type UebertragRegel,
  type UrlaubsPosten,
} from '@/lib/time';
import { calcMonthStats } from '@/lib/monatsauswertung';
import { antragNachUrlaubsjahr, erinnerungstag } from '@/lib/urlaubsregeln';
import { resturlaubAus } from '@/features/dashboard/start/eigeneKonten';
import { buildMonthCsv, buildUserCsv } from '@/features/accounting/export';
import { tagesAnteil, urlaubsTage } from '@shared/feiertage';
import type { AppUser, Company, Vacation } from '@/types';

const rpc = vi.fn();
vi.mock('@/lib/db/pg/kern', () => ({ derClient: () => ({ rpc }), abfragen: vi.fn(), anlegen: vi.fn(), loeschen: vi.fn() }));
const { mitGebuchtenTeilen } = await import('@/lib/db/pg/vacations');

/**
 * RESTURLAUB AB DEM 1. JÄNNER 2027 (Prüfung 24.12.2026, Funde 2 bis 4 und der
 * Verdacht zur Lohn-CSV).
 *
 * Kein Fall hängt am Tagesdatum: der Bezugstag steht überall dabei.
 */
const person = { yearlyVacationDays: 25, initialVacationDays: null, appStartDate: '2026-01-01' };
const pia = {
  id: 'p', uid: 'p', companyId: 'perl', name: 'Pia', email: 'p@perl.at', role: 'Mitarbeiter', active: true,
  weeklyTargetHours: 40, workDays: [1, 2, 3, 4, 5], ...person,
} as unknown as AppUser;
const MO_FR = [1, 2, 3, 4, 5];
/** Ein Betrieb mit dem früheren Verfallstag 31. März — seit Z-11 ein Tag zum Erinnern. */
const BIS_MAERZ = { urlaubUebertrag: 'stichtag' as const, urlaubStichtag: '03-31' };
const VERJAEHRUNG: UebertragRegel = {};
const stand = (jahr: number, posten: UrlaubsPosten[], regel: UebertragRegel, am: string) =>
  urlaubsStand(person, jahr, posten, regel, [], am);

/** 2026 wurden 20 von 25 Tagen genommen. */
const ZWANZIG: UrlaubsPosten[] = [{ von: '2026-07-06', tage: 20 }];

/*
  FUND 2 IST ÜBERHOLT (Z-11, Kanzlei-Recherche K-9): der Übertrag verfiel erst
  am 1. Jänner, dann richtig am 31. März — seither gar nicht mehr an einem
  vereinbarten Tag (§ 12 UrlG). Geblieben ist die Frage dahinter: Startseite,
  Urlaubsseite und Lohn-CSV sagen dieselbe Zahl.
*/
describe('Der frühere Verfallstag zieht nichts mehr ab', () => {
  const regel = uebertragsRegel(BIS_MAERZ, null);

  it('vor dem 31. März, an ihm und danach bleiben 30 Tage, 5 davon aus dem Vorjahr', () => {
    for (const am of ['2027-01-02', '2027-03-31', '2027-04-01', '2027-12-31']) {
      expect(stand(2027, ZWANZIG, regel, am), am).toMatchObject({ rest: 30, anspruch: 30, uebertrag: 5, verfallen: 0 });
    }
  });

  it('er ist der Tag zum Erinnern: der nächste ab heute, am Tag selbst noch derselbe', () => {
    expect(erinnerungstag(BIS_MAERZ, '2027-01-02')).toBe('2027-03-31');
    expect(erinnerungstag(BIS_MAERZ, '2027-03-31')).toBe('2027-03-31');
    expect(erinnerungstag(BIS_MAERZ, '2027-04-01')).toBe('2028-03-31');
    expect(erinnerungstag({ urlaubUebertrag: 'verjaehrung', urlaubStichtag: null }, '2027-01-02')).toBeNull();
    expect(erinnerungstag({ ...BIS_MAERZ, urlaubsjahrVerlauf: [{ ab: null, art: 'arbeitsjahr' }] }, '2027-01-02')).toBeNull();
  });

  it('Lohn-CSV: 30 im Jänner und im April', () => {
    const csv = (monat: number) => {
      const stats = calcMonthStats(pia, [], [], 2027, monat, true, { regel, verlauf: ZWANZIG });
      return { stats, person: buildUserCsv(pia, [], stats, 2027, monat, true),
        alle: buildMonthCsv([{ user: pia, monthEntries: [], stats }], 2027, monat, true) };
    };
    for (const monat of [0, 2, 3]) {
      expect(csv(monat).stats.urlaubRest).toBe(30);
      expect(csv(monat).person).toMatch(/Rest am Monatsende.*30 Tage/);
      expect(csv(monat).alle).toMatch(/;"?30(,0+)?"?(;|\r?\n)/);
    }
  });

  it('Startseite, Urlaubsseite und Lohn-CSV sagen dieselbe Zahl', () => {
    const company = BIS_MAERZ as unknown as Company;
    const antraege = [
      { id: 'a', userId: 'p', art: 'Urlaub', status: 'Genehmigt', von: '2026-07-06', bis: '2026-07-31', tage: 20 },
      { id: 'b', userId: 'p', art: 'Urlaub', status: 'Genehmigt', von: '2027-03-30', bis: '2027-04-09', tage: 9 },
    ] as Vacation[];
    antraege[1] = { ...antraege[1], tage: urlaubsTage(MO_FR, '2027-03-30', '2027-04-09').length };
    const verlauf = antraege.flatMap((a) => urlaubsTage(MO_FR, a.von, a.bis).map((t) => ({ von: t, tage: 1 })));
    for (const [monat, letzter] of [[0, '2027-01-31'], [3, '2027-04-30'], [11, '2027-12-31']] as const) {
      const s = calcMonthStats(pia, [], [], 2027, monat, true, { regel, verlauf });
      expect(resturlaubAus(antraege, pia, company, [], [], letzter).rest, letzter).toBe(s.urlaubRest - s.urlaubVerplant);
    }
  });
});

describe('Fund 3: zu viel genommener Urlaub wird nicht geschenkt', () => {
  /** 28 von 25 genommen, danach zwei Jahre alles verbraucht. */
  const ZUVIEL: UrlaubsPosten[] = [{ von: '2026-07-06', tage: 28 }];

  it('gesetzliche Verjährung: die Schuld ist 2027 abgetragen und kommt 2029 nicht zurück', () => {
    const posten = [...ZUVIEL, { von: '2027-07-05', tage: 22 }, { von: '2028-07-03', tage: 25 }];
    expect(stand(2027, posten, VERJAEHRUNG, '2027-12-31').rest).toBe(0);
    expect(stand(2028, posten, VERJAEHRUNG, '2028-12-31').rest).toBe(0);
    expect(stand(2029, posten, VERJAEHRUNG, '2029-06-01').rest).toBe(25);
  });
});

describe('Fund 4: gezählt werden die gebuchten Tage', () => {
  const URLAUB = { von: '2026-12-28', bis: '2027-01-08', tage: 7.5 };

  it('krank vom 4. bis 8. Jänner: 3,5 Tage bleiben 2026, 2027 bekommt keinen', () => {
    const krankTage = ['04', '05', '07', '08'].map((t) => ({ tag: `2027-01-${t}` }));
    const posten = antragNachUrlaubsjahr({ ...URLAUB, tage: 3.5, krankTage }, MO_FR, true);
    expect(posten).toEqual([{ von: '2026-12-28', tage: 3.5 }]);
    expect(stand(2027, posten, VERJAEHRUNG, '2027-01-20').genommen).toBe(0);
  });

  it('übersprungene Tage: der Betriebsurlaub zählt, wo er gebucht ist', () => {
    // 4.–8.1. war schon eigener Urlaub; gebucht sind nur die vier Tage im Dezember.
    const antrag = { von: '2026-12-24', bis: '2027-01-08', tage: 4, gebucht: [{ von: '2026-12-24', tage: 4 }] };
    expect(antragNachUrlaubsjahr(antrag, MO_FR, true)).toEqual([{ von: '2026-12-24', tage: 4 }]);
  });

  it('fallen die Tage in den Dezember, zählt alles 2027', () => {
    const antrag = { ...URLAUB, tage: 4, gebucht: [{ von: '2027-01-04', tage: 4 }] };
    expect(antragNachUrlaubsjahr(antrag, MO_FR, true)).toEqual([{ von: '2027-01-04', tage: 4 }]);
  });

  describe('beim Laden', () => {
    beforeEach(() => { rpc.mockReset(); });
    const bu = { id: 'bu', art: 'Urlaub', status: 'Genehmigt', von: '2026-12-24', bis: '2027-01-08', tage: 4 } as Vacation & { id: string };

    it('hängt die gebuchten Teile an, je Urlaub', async () => {
      rpc.mockResolvedValue({ data: [{ vacation_id: 'bu', von: '2026-12-24', tage: '4.0' }], error: null });
      const [v] = await mitGebuchtenTeilen([bu], 'p', VERJAEHRUNG);
      expect(rpc).toHaveBeenCalledWith('urlaub_teile', { p_user: 'p' });
      expect(antragNachUrlaubsjahr(v, MO_FR, true)).toEqual([{ von: '2026-12-24', tage: 4 }]);
    });

    it('fragt nicht, wenn kein genehmigter Urlaub über eine Grenze reicht', async () => {
      const andere = [{ ...bu, status: 'Beantragt' }, { ...bu, art: 'Zeitausgleich' }, { ...bu, von: '2027-01-04' }] as (Vacation & { id: string })[];
      expect(await mitGebuchtenTeilen(andere, 'p', VERJAEHRUNG)).toBe(andere);
      expect(rpc).not.toHaveBeenCalled();
    });

    it('verschweigt einen Fehler nicht', async () => {
      rpc.mockResolvedValue({ data: null, error: { message: 'keine Verbindung' } });
      await expect(mitGebuchtenTeilen([bu], 'p', VERJAEHRUNG)).rejects.toThrow('keine Verbindung');
    });
  });

  it('nachgefragt wird nur für Urlaube über eine Grenze', () => {
    expect(reichtUeberJahr(URLAUB, VERJAEHRUNG)).toBe(true);
    expect(reichtUeberJahr({ von: '2027-03-29', bis: '2027-04-02' }, VERJAEHRUNG)).toBe(false);
    expect(reichtUeberJahr({ von: '2027-03-29', bis: '2027-04-02' }, { jahresbeginn: '04-01' })).toBe(true);
  });
});

/**
 * BLEIBT GLEICH. Die Rechnung von vor dem 24.12.2026, hier festgehalten: wo
 * nie jemand im Minus war, darf sich keine Zahl ändern.
 */
function bisher(jahr: number, posten: readonly UrlaubsPosten[]) {
  let g: { jahr: number; offen: number }[] = [];
  let minus = false;
  let verfallen = 0;
  for (let j = 2024; j <= jahr; j += 1) {
    verfallen = g.filter((x) => x.jahr < j - VERJAEHRUNG_JAHRE).reduce((s, x) => s + Math.max(0, x.offen), 0);
    g = g.filter((x) => x.jahr >= j - VERJAEHRUNG_JAHRE);
    g.push({ jahr: j, offen: 25 });
    for (const p of posten.filter((x) => Number(x.von.slice(0, 4)) === j)) {
      let rest = p.tage;
      for (const x of g) { const n = Math.min(rest, Math.max(0, x.offen)); x.offen -= n; rest -= n; }
      if (rest > 0) { g[g.length - 1].offen -= rest; minus = true; }
    }
  }
  return { rest: g.reduce((s, x) => s + x.offen, 0), verfallen, minus };
}

describe('Bleibt gleich', () => {
  it('2.000 Verläufe ohne Minus: Rest und Verfallenes wie bisher, in jedem Jahr', () => {
    // Fester Zufall, damit ein Fehlschlag wiederkommt.
    let saat = 20261224;
    const zufall = (n: number) => { saat = (saat * 1103515245 + 12345) % 2147483648; return Math.floor((saat / 2147483648) * n); };
    const p = { yearlyVacationDays: 25, initialVacationDays: null, appStartDate: '2024-01-01' };
    let verglichen = 0;
    let mitMinus = 0;
    for (let i = 0; i < 2000; i += 1) {
      const posten: UrlaubsPosten[] = [];
      for (let j = 2024; j <= 2029; j += 1) {
        for (const monat of ['01', '03', '05', '08', '11']) {
          const tage = zufall(17) / 2;
          if (tage > 0) posten.push({ von: `${j}-${monat}-15`, tage });
        }
      }
      for (let j = 2024; j <= 2029; j += 1) {
        const alt = bisher(j, posten);
        if (alt.minus) { mitMinus += 1; continue; }
        const neu = urlaubsStand(p, j, posten, VERJAEHRUNG, [], `${j}-12-31`);
        expect({ rest: neu.rest, verfallen: neu.verfallen }, `${i}/${j}`).toEqual({ rest: alt.rest, verfallen: alt.verfallen });
        verglichen += 1;
      }
    }
    expect(verglichen).toBeGreaterThan(3000);
    expect(mitMinus).toBeGreaterThan(0);
  });

  it('die gesetzliche Verjährung hängt nicht am Bezugstag', () => {
    const posten = [...ZWANZIG, { von: '2027-07-05', tage: 10 }];
    for (const am of ['2027-01-01', '2027-03-31', '2027-04-01', '2027-12-31']) {
      expect(stand(2027, posten, VERJAEHRUNG, am)).toMatchObject({ rest: 20, uebertrag: 5, verfallen: 0 });
    }
  });

  it('28.12.–8.1. ohne Krankheit: 3,5 und 4 — aus dem Kalender wie aus den gebuchten Tagen', () => {
    const erwartet = [{ von: '2026-12-28', tage: 3.5 }, { von: '2027-01-04', tage: 4 }];
    const antrag = { von: '2026-12-28', bis: '2027-01-08', tage: 7.5 };
    const gebucht = [{ von: '2026-12-28', tage: 3.5 }, { von: '2027-01-04', tage: 4 }];
    expect(antragNachUrlaubsjahr(antrag, MO_FR, true)).toEqual(erwartet);
    expect(antragNachUrlaubsjahr({ ...antrag, gebucht }, MO_FR, true)).toEqual(erwartet);
    expect(antragNachUrlaubsjahr({ ...antrag, krankTage: [] }, MO_FR, true)).toEqual(erwartet);
    expect(urlaubsTage(MO_FR, antrag.von, antrag.bis).reduce((s, t) => s + tagesAnteil(t, true), 0)).toBe(7.5);
  });
});
