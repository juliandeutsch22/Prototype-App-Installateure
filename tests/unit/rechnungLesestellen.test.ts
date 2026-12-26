/**
 * „ÜBERFÄLLIG“ ENTSTEHT BEIM LESEN (N-G-6, E-B7) — an JEDER Lesestelle.
 *
 * Gespeichert steht oft noch „Offen“, obwohl das Ziel vorbei ist. Eine
 * Abfrage auf die Rechnungen, die den Stand ungerechnet weitergibt, brächte
 * den alten Fehler an genau einer Stelle zurück: Liste und Akte sagten
 * wieder Verschiedenes. Deshalb hält dieser Wächter jede Funktion fest, die
 * Rechnungen lädt — und dass die App das Wort nicht mehr schreibt.
 *
 * Gegenprobe (unten): eine Abfrage ohne Umrechnung wird gefunden.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { mitStandHeute } from '@/lib/db/pg/invoices';
import { istUeberfaellig, standHeute, type Invoice } from '@shared/forderungen';

const ORDNER = 'src/lib/db/pg';

/** Eine Funktion auf oberster Ebene: vom `function` bis zur schließenden Klammer am Zeilenanfang. */
function funktionen(quelle: string): { name: string; text: string }[] {
  return [...quelle.matchAll(/^(?:export )?(?:async )?function (\w+)[\s\S]*?^\}/gm)].map((m) => ({ name: m[1], text: m[0] }));
}

/** Nennt die Funktion Rechnungen, ohne den Stand zu rechnen? */
function ungerechnet(text: string): boolean {
  const abfragen = [...text.matchAll(/abfragen<[\s\S]*?>\((?:RECHNUNGEN|'invoices')[\s\S]*?\n {2,}\}/g)].map((m) => m[0]);
  const mitStand = abfragen.filter((a) => {
    const spalten = /spalten: ([^\n]+)/.exec(a)?.[1];
    // Ohne Angabe kommen alle Spalten; mit Angabe zählt, ob der Stand darunter ist.
    return !spalten || /payment_status|KOPF_SPALTEN|STAND_SPALTEN/.test(spalten);
  });
  const rpc = /rpc\('rechnungen_des_kunden'/.test(text);
  if (mitStand.length === 0 && !rpc) return false;
  return !/mitStandHeute|kopfAlsRechnung|zusammensetzen\(/.test(text);
}

/** Mit Grund ausgenommen. */
const AUSNAHMEN: Record<string, string> = {
  unbezahlteKoepfe: 'gibt Zeilen, keine Rechnungen — beide Aufrufer setzen sie über `kopfAlsRechnung` zusammen',
  koepfeDerBaustellen: 'gibt Zeilen, keine Rechnungen — alle Aufrufer setzen sie über `kopfAlsRechnung` oder `zusammensetzen` zusammen',
  listGarantienEndenIn: 'fragt nur, ob storniert ist; Fälligkeit und Rest lädt sie nicht',
};

const LESEND = readdirSync(ORDNER).filter((d) => d.endsWith('.ts'))
  .flatMap((d) => funktionen(readFileSync(`${ORDNER}/${d}`, 'utf8')).map((f) => ({ ...f, datei: d })));

describe('Lesestellen des Rechnungsstands', () => {
  it('keine gibt das gespeicherte Wort weiter', () => {
    expect(LESEND.filter((f) => ungerechnet(f.text)).map((f) => f.name).sort()).toEqual(Object.keys(AUSNAHMEN).sort());
  });

  it('der Wächter sieht die Lesestellen überhaupt — und die Ausnahme hat ihre Aufrufer', () => {
    const laden = LESEND.filter((f) => /abfragen<[\s\S]*?>\((?:RECHNUNGEN|'invoices')|rechnungen_des_kunden|koepfeDerBaustellen\(|listInvoicesForProjects\(/.test(f.text)).map((f) => f.name);
    expect(laden).toEqual(expect.arrayContaining([
      'subscribeRecentInvoiceKoepfe', 'listInvoicesInRange', 'listInvoicesForProject', 'listInvoiceKoepfeForProject', 'listInvoiceKoepfeForCustomer',
      'listGemahntInRange', 'sucheRechnungen', 'rechnungsKoepfeNachNummer', 'rechnungsKoepfeMitGuthaben',
    ]));
    const rufer = LESEND.filter((f) => /unbezahlteKoepfe\(companyId\)/.test(f.text) && f.name !== 'unbezahlteKoepfe');
    expect(rufer.map((f) => f.name).sort()).toEqual(['listUnpaidInvoiceKoepfe', 'listUnpaidInvoices']);
    const jeBaustelle = LESEND.filter((f) => /await koepfeDerBaustellen\(/.test(f.text));
    expect(jeBaustelle.map((f) => f.name).sort()).toEqual(['listInvoiceKoepfeForProject', 'listInvoicesForProjects']);
    for (const f of [...rufer, ...jeBaustelle]) expect(f.text).toMatch(/kopfAlsRechnung|zusammensetzen\(/);
  });

  it('niemand außerhalb der Datenschicht fragt die Tabelle selbst', () => {
    const lies = (o: string): string[] => readdirSync(o, { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? lies(`${o}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${o}/${e.name}`] : []));
    const fremd = lies('src').filter((d) => !d.startsWith(ORDNER))
      .filter((d) => /from\('invoices'\)|abfragen<[^>]*>\(\s*'invoices'/.test(readFileSync(d, 'utf8')));
    expect(fremd).toEqual([]);
  });

  it('die App schreibt „Überfällig“ nicht mehr', () => {
    const schreibt = LESEND.filter((f) => /aendern\((?:RECHNUNGEN|'invoices')[\s\S]*paymentStatus/.test(f.text));
    expect(schreibt.map((f) => f.name)).toEqual([]);
  });

  it('Gegenprobe: eine Abfrage ohne Umrechnung fällt auf, eine mit nicht', () => {
    const roh = "async function neu(c: string) {\n  return abfragen<KopfZeile>(RECHNUNGEN, c, {\n    wo: [],\n  });\n}";
    expect(ungerechnet(roh)).toBe(true);
    expect(ungerechnet(roh.replace('return abfragen', 'return (await abfragen').replace('});', '})).map(mitStandHeute);'))).toBe(false);
    expect(ungerechnet(roh.replace('wo: [],', "wo: [],\n    spalten: 'id,invoice_number',"))).toBe(false);
  });
});

const HEUTE = '2026-12-24';
const r = (p: Partial<Invoice>) => ({ totalBrutto: 1200, dueDate: '2026-12-01', paymentStatus: 'Offen', ...p }) as Invoice;

describe('standHeute', () => {
  it('rechnet aus Fälligkeit und Rest — gleich, welches der beiden Wörter gespeichert ist', () => {
    for (const paymentStatus of ['Offen', 'Überfällig'] as const) {
      expect(standHeute(r({ paymentStatus }), HEUTE)).toBe('Überfällig');
      expect(standHeute(r({ paymentStatus, dueDate: HEUTE }), HEUTE), 'am Tag des Ziels').toBe('Offen');
      expect(standHeute(r({ paymentStatus, dueDate: '2027-01-10' }), HEUTE)).toBe('Offen');
      expect(istUeberfaellig(r({ paymentStatus, dueDate: '2027-01-10' }), HEUTE)).toBe(false);
    }
  });

  it('bleibt gleich: Teilbezahlt, Bezahlt, Überzahlt und Storniert', () => {
    for (const paymentStatus of ['Teilbezahlt', 'Bezahlt', 'Überzahlt', 'Storniert'] as const) {
      expect(standHeute(r({ paymentStatus, bezahltBetrag: 400 }), HEUTE)).toBe(paymentStatus);
    }
  });

  it('ein Rücklass, der nicht fällig ist, ist kein Verzug', () => {
    const ganz = { ruecklassBetrag: 1200, ruecklassBis: '2029-01-01' };
    expect(standHeute(r(ganz), HEUTE)).toBe('Offen');
    expect(standHeute(r({ ...ganz, ruecklassGarantieAm: '2026-12-10' }), HEUTE)).toBe('Überfällig');
    expect(standHeute(r({ ruecklassBetrag: 120, ruecklassBis: '2029-01-01' }), HEUTE)).toBe('Überfällig');
  });
});

describe('mitStandHeute', () => {
  afterEach(() => void vi.useRealTimers());
  it('nimmt den heutigen Tag: über Nacht wird aus „Offen“ „Überfällig“, ohne dass jemand schreibt', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const zeile = r({ dueDate: '2026-12-24' });
    vi.setSystemTime(new Date('2026-12-24T22:00:00+01:00'));
    expect(mitStandHeute(zeile).paymentStatus).toBe('Offen');
    vi.setSystemTime(new Date('2026-12-25T06:00:00+01:00'));
    expect(mitStandHeute(zeile).paymentStatus).toBe('Überfällig');
    expect(zeile.paymentStatus).toBe('Offen');
  });
});
