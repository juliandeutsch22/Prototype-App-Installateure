/**
 * Mehrere Tage, Kopieren und die Meldung an den Monteur (B4, B6, F2, E85).
 *
 * Geprüft wird, was der Planer nach dem Speichern liest und was der Monteur
 * im Sperrbildschirm sieht — beides muss stimmen, ohne dass jemand die
 * Datenbank fragt.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { entferntBericht, folgeBericht, naechsterWerktag, tagDanach, tageEinschliesslich, FOLGETAGE_HOECHSTENS } from '@/features/assignments/folgetage';
import type { FolgeTag } from '@/lib/db/assignments';
import { textEinsatzplan, textNotfall, willMeldung } from '@shared/notifyLogic';

const tag = (datum: string, ergebnis: FolgeTag['ergebnis'], mehr: Partial<FolgeTag> = {}): FolgeTag => ({
  datum, ergebnis, eingeteilt: [], abwesend: [], anderswo: [], entfernt: [], ...mehr,
});

describe('Kalendertage', () => {
  it('rechnet über Monats- und Jahresgrenzen ohne Zeitzone', () => {
    expect(tagDanach('2026-11-30')).toBe('2026-12-01');
    expect(tagDanach('2026-12-31')).toBe('2027-01-01');
    // Umstellung auf Sommerzeit: der Tag bleibt ein Tag.
    expect(tagDanach('2027-03-27')).toBe('2027-03-28');
    expect(tagDanach('2027-03-28')).toBe('2027-03-29');
    expect(tageEinschliesslich('2026-11-12', '2026-11-12')).toBe(1);
    expect(tageEinschliesslich('2027-03-27', '2027-04-02')).toBe(7);
  });

  // Weicht das Formular von der Datenbank ab, weist sie ab, was das Formular eben noch anbot (Grenze 23).
  it('das Formular lässt so viele Tage zu wie die Datenbank', () => {
    const sql = readFileSync('supabase/migrations/20261226030000_einsatz_folgetage_ein_jahr.sql', 'utf8');
    expect(sql).toContain(`Der Zeitraum geht über höchstens ${FOLGETAGE_HOECHSTENS} Tage'],`);
    expect(FOLGETAGE_HOECHSTENS).toBe(366);
  });
});

describe('Nächster Werktag beim Kopieren', () => {
  it('Freitag kopiert auf Montag', () => {
    expect(naechsterWerktag('2026-11-13')).toBe('2026-11-16');
  });
  it('vor einem Feiertag auf den Tag danach (7.12. vor dem 8.12.)', () => {
    expect(naechsterWerktag('2026-12-07')).toBe('2026-12-09');
  });
  it('über Weihnachten: 23.12. → 28.12.', () => {
    // 24.12. ist ein Werktag (kein gesetzlicher Feiertag), 25./26. sind Feiertage.
    expect(naechsterWerktag('2026-12-23')).toBe('2026-12-24');
    expect(naechsterWerktag('2026-12-24')).toBe('2026-12-28');
  });
  it('ein gewöhnlicher Dienstag kopiert auf Mittwoch', () => {
    expect(naechsterWerktag('2026-11-10')).toBe('2026-11-11');
  });
});

describe('Bericht nach dem Speichern über mehrere Tage', () => {
  it('nur Tage, an denen etwas anders lief, stehen im Bericht', () => {
    const b = folgeBericht([
      tag('2026-11-16', 'geplant', { eingeteilt: ['Anna'] }),
      tag('2026-11-17', 'geplant', { eingeteilt: ['Anna'] }),
    ]);
    expect(b.geplant).toBe(2);
    expect(b.zeilen).toEqual([]);
  });

  it('Feiertag, Betriebsurlaub, alle abwesend, ergänzt, Abwesende und Doppelte werden genannt', () => {
    const b = folgeBericht([
      tag('2026-12-08', 'feiertag'),
      tag('2026-12-28', 'betriebsurlaub', { abwesend: ['Weihnachten'] }),
      tag('2026-11-18', 'alle_abwesend', { abwesend: ['Anna', 'Ben'] }),
      tag('2026-11-19', 'ergaenzt', { eingeteilt: ['Ben'] }),
      tag('2026-11-20', 'geplant', { eingeteilt: ['Ben'], abwesend: ['Anna'], anderswo: ['Ben'] }),
    ]);
    expect(b.geplant).toBe(2);
    expect(b.zeilen).toHaveLength(5);
    expect(b.zeilen[0]).toMatch(/Feiertag — ausgelassen/);
    expect(b.zeilen[1]).toMatch(/Betriebsurlaub \(„Weihnachten“\) — ausgelassen/);
    expect(b.zeilen[2]).toMatch(/alle abwesend — niemand eingeteilt/);
    // Bei „alle abwesend“ nicht noch einmal jede Person einzeln.
    expect(b.zeilen[2]).not.toMatch(/Anna, Ben abwesend/);
    expect(b.zeilen[3]).toMatch(/war schon geplant — ergänzt/);
    expect(b.zeilen[4]).toMatch(/Anna abwesend, nicht eingeteilt; Ben auch auf einer anderen Baustelle/);
  });

  it('ein ausgelassenes Wochenende ist die Wahl selbst und steht nicht da', () => {
    const b = folgeBericht([tag('2026-11-13', 'geplant'), tag('2026-11-16', 'geplant')]);
    expect(b.zeilen).toEqual([]);
  });
});

describe('Push bei geändertem Einsatzplan', () => {
  it('zeigt den Plan für heute und morgen, wie er jetzt ist — mit Kundennamen, wenn der Betrieb es einschaltet', () => {
    const m = textEinsatzplan({
      uid: 'u1',
      heute: [{ nr: '2026-014', kunde: 'Huber', von: '07:00' }, { nr: '2026-015', kunde: 'Maier', von: null }],
      morgen: [],
      kundenname: true,
    });
    expect(m.title).toBe('Dein Einsatzplan hat sich geändert');
    expect(m.body).toBe('Heute: 07:00 Huber, Maier · Morgen: kein Einsatz');
    expect(m.link).toBe('/my-schedule');
    // Eine Kennung je Person: die neue Meldung ersetzt die alte im Sperrbildschirm.
    expect(m.tag).toBe('einsatzplan-u1');
  });

  it('ohne Kundennamen steht die Baustellennummer', () => {
    const m = textEinsatzplan({ uid: 'u1', heute: [], morgen: [{ nr: '2026-020', kunde: '' }], kundenname: true });
    expect(m.body).toBe('Heute: kein Einsatz · Morgen: 2026-020');
  });

  /*
    K-6 (Kanzlei-Recherche 29.11.2026): die Meldung steht auf dem gesperrten
    Bildschirm. GEGENPROBE (gesehen): mit `textEinsatzplan` von vorher stehen
    „Huber“ und „Gruber“ im Text — die ersten beiden Fälle rot.
  */
  it('K-6: ab Werk ohne Kundennamen — Uhrzeit, Baustellennummer, Ort ohne Straße', () => {
    const m = textEinsatzplan({
      uid: 'u1',
      heute: [{ nr: '2026-014', kunde: 'Huber', von: '07:00', ort: 'Graz' }, { nr: '2026-015', kunde: 'Maier', von: null, ort: null }],
      morgen: [],
      termine_morgen: [{ art: 'Besichtigung', wo: 'Gruber', von: '14:00', nr: '2026-016', ort: 'Leoben' }],
      kundenname: false,
    });
    expect(m.body).toBe('Heute: 07:00 2026-014 in Graz, 2026-015 · Morgen: Besichtigung 14:00 2026-016 in Leoben');
    expect(m.body).not.toMatch(/Huber|Maier|Gruber/);
  });

  it('K-6: fehlt die Einstellung (ältere Datenbank), bleibt der Name ebenso weg', () => {
    const m = textEinsatzplan({ uid: 'u1', heute: [{ nr: '2026-014', kunde: 'Huber', von: '07:00' }], morgen: [] });
    expect(m.body).toBe('Heute: 07:00 2026-014 · Morgen: kein Einsatz');
  });

  it('bleibt gleich: Titel, Ziel und Kennung hängen nicht an der Einstellung', () => {
    const ohne = textEinsatzplan({ uid: 'u1', heute: [], morgen: [] });
    const mit = textEinsatzplan({ uid: 'u1', heute: [], morgen: [], kundenname: true });
    expect({ ...ohne, body: '' }).toEqual({ ...mit, body: '' });
    expect(ohne.body).toBe(mit.body);
  });

  /*
    P-7 (Durchsicht 23.11.2026): am Freitag reicht die Meldung bis Montag.
    GEGENPROBE (gesehen): mit `textEinsatzplan` von vorher fehlen die
    weiteren Tage — die ersten drei Fälle rot.
  */
  it('P-7: nennt den Wochentag, wenn der nächste Arbeitstag nicht morgen ist', () => {
    const m = textEinsatzplan({
      uid: 'u1', stand: '2027-01-08',
      heute: [{ nr: '2026-014', kunde: 'Huber', von: '07:00', ort: 'Graz' }], morgen: [],
      weitere: [{
        datum: '2027-01-11',
        einsaetze: [{ nr: '2026-020', kunde: 'Maier', von: '06:30', ort: 'Leoben' }],
        termine: [{ art: 'Besichtigung', wo: 'Gruber', von: '14:00', nr: '', ort: 'Wien' }],
      }],
    });
    expect(m.body).toBe('Heute: 07:00 2026-014 in Graz · Morgen: kein Einsatz · Montag: 06:30 2026-020 in Leoben, Besichtigung 14:00 in Wien');
    expect(m.body).not.toMatch(/Huber|Maier|Gruber/);
  });

  it('P-7: mit eingeschalteten Kundennamen auch an den weiteren Tagen; ein leerer Arbeitstag steht da', () => {
    const m = textEinsatzplan({
      uid: 'u1', stand: '2027-01-08', heute: [], morgen: [], kundenname: true,
      weitere: [
        { datum: '2027-01-10', einsaetze: [{ nr: '2026-020', kunde: 'Maier', von: '10:00', ort: 'Leoben' }], termine: [] },
        { datum: '2027-01-11', einsaetze: [], termine: [] },
      ],
    });
    expect(m.body).toBe('Heute: kein Einsatz · Morgen: kein Einsatz · Sonntag: 10:00 Maier · Montag: kein Einsatz');
  });

  it('P-7: ab einer Woche Abstand (Betriebsurlaub) steht das Datum dabei', () => {
    const am = (datum: string) => textEinsatzplan({
      uid: 'u1', stand: '2026-12-23', heute: [], morgen: [], weitere: [{ datum, einsaetze: [], termine: [] }],
    }).body.split(' · ')[2];
    expect(am('2026-12-29')).toBe('Dienstag: kein Einsatz');
    expect(am('2026-12-30')).toBe('Mittwoch, 30.12.: kein Einsatz');
    expect(am('2027-01-07')).toBe('Donnerstag, 07.01.: kein Einsatz');
  });

  it('P-7, bleibt gleich: ist der nächste Arbeitstag morgen, steht dasselbe da wie vorher', () => {
    const e = { uid: 'u1', heute: [{ nr: '2026-014', kunde: 'Huber', von: '07:00' }], morgen: [{ nr: '2026-020', kunde: 'Maier' }] };
    expect(textEinsatzplan({ ...e, stand: '2027-01-11', weitere: [] })).toEqual(textEinsatzplan(e));
    expect(textEinsatzplan(e).body).toBe('Heute: 07:00 2026-014 · Morgen: 2026-020');
  });

  it('abschaltbar je Person, ab Werk an', () => {
    expect(willMeldung({}, 'notifyEinsaetze')).toBe(true);
    expect(willMeldung({ notifyEinsaetze: false }, 'notifyEinsaetze')).toBe(false);
    expect(willMeldung(undefined, 'notifyEinsaetze')).toBe(false);
  });
});

/*
  V13 (Durchsicht 15.11.2026): mehrtägig ändern und entfernen. Gegenprobe:
  vorher gab es weder 'geaendert' noch `entfernt` noch das Entfernen über
  mehrere Tage.
*/
describe('Mehrtägig ändern und entfernen (V13)', () => {
  it('der Bericht zählt geänderte Tage mit und nennt, wer herausgenommen wurde', () => {
    const b = folgeBericht([
      tag('2026-10-06', 'geaendert', { entfernt: ['Bernd'] }),
      tag('2026-10-07', 'geaendert'),
      tag('2026-10-08', 'unveraendert'),
    ]);
    expect(b.geplant).toBe(2);
    expect(b.zeilen).toEqual(['Di., 06.10.2026: Bernd herausgenommen']);
  });

  it('die Meldung nach dem Entfernen nennt Tage und Rüstlisten', () => {
    expect(entferntBericht([])).toBe(' · an den folgenden Tagen war nichts mehr zu entfernen');
    expect(entferntBericht([
      { datum: '2026-10-07', entfernt: 1, ruestliste: null, inArbeit: 0 },
      { datum: '2026-10-08', entfernt: 2, ruestliste: 'behalten', inArbeit: 0 },
      { datum: '2026-10-09', entfernt: 2, ruestliste: 'aufgeloest', inArbeit: 0 },
    ])).toBe(' · dazu an 3 weiteren Tagen; eine Rüstliste aufgelöst; eine Rüstliste bleibt ohne Mannschaft stehen');
  });
});

/*
  V8 (Durchsicht 15.11.2026): Termine in der Planmeldung, und die
  Notfall-Meldung. Gegenprobe: vorher kannte die Meldung keine Termine, und
  eine Notfall-Meldung gab es nicht.
*/
describe('Meldungen für Termine und Notfälle (V8)', () => {
  it('Termine stehen im Plan wie Einsätze — Art, Uhrzeit, Ort', () => {
    const m = textEinsatzplan({
      uid: 'u1', heute: [], morgen: [{ nr: '2026-014', kunde: 'Huber', von: '07:00' }],
      termine_heute: [{ art: 'Besichtigung', wo: 'Gruber', von: '14:00' }],
      termine_morgen: [{ art: 'Lieferung', wo: 'Huber', von: null }],
      kundenname: true,
    });
    expect(m.body).toBe('Heute: Besichtigung 14:00 Gruber · Morgen: 07:00 Huber, Lieferung (Aviso) Huber');
  });

  it('bleibt gleich: ohne Termine (ältere Antwort) wie bisher', () => {
    expect(textEinsatzplan({ uid: 'u1', heute: [], morgen: [] }).body).toBe('Heute: kein Einsatz · Morgen: kein Einsatz');
  });

  it('Notfall: Nummer und Ort, nicht der Kunde; eine Kennung je Eingang; abschaltbar', () => {
    const m = textNotfall({ nummer: 'E-2026-0042', ort: 'Wiener Neustadt', empfaenger: ['g1'] });
    expect(m).toEqual({ title: 'Notfall im Auftragseingang', body: 'E-2026-0042 · Wiener Neustadt', link: '/eingaenge', tag: 'notfall-E-2026-0042' });
    expect(textNotfall({ nummer: 'E-1', ort: null, empfaenger: [] }).body).toBe('E-1');
    expect(willMeldung({ notifyNotfall: false }, 'notifyNotfall')).toBe(false);
    expect(willMeldung({}, 'notifyNotfall')).toBe(true);
  });
});
