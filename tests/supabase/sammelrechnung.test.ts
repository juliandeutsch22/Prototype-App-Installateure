/**
 * SAMMELRECHNUNG (E-F5, M13) — gegen die Datenbank.
 *
 * Mehrere Baustellen desselben Empfängers auf einer Rechnung. Die Abnahme aus
 * M13: „Eine Quelle landet nie in zwei Rechnungen“, „Sammelrechnung mit
 * Storno einer Einzelquelle“ und „Jede bestehende Rechnungsart läuft
 * unverändert“. Gegenprobe: ohne `20270302020000_sammelrechnung.sql` gibt es
 * weder Auswahl noch Spalten — alles hier außer „bleibt gleich“ ist rot.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client } from 'pg';
import { admin, betriebAnlegen, buchung, konto, type Konto } from './helfer';
import * as rechnungen from '@/lib/db/pg/invoices';
import { clientEinreichen, type WithId } from '@/lib/db/pg/kern';
import { ausgegebenesMaterial, createReturn, retoureAnnehmen } from '@/lib/db/pg/materialOrders';
import { rechnungAusgestellt } from './rechnungFuerPruefung';
import type { Invoice, SammelTeil } from '@/types';

const BETRIEB = 'e-f5-sammel';
const FREMD = 'e-f5-fremd';
const TAG = '2026-11-10';
let buch: Konto;
let chefin: Konto;
let max: Konto;
let leitung: Konto;
let fremd: Konto;
let hv: string;
let mieter: string;
let muffe: string;
let lauf = 0;

async function eins<T = string>(tabelle: string, werte: Record<string, unknown>, feld = 'id'): Promise<T> {
  const { data, error } = await admin.from(tabelle).insert({ company_id: BETRIEB, ...werte }).select(feld).single();
  if (error) throw new Error(`${tabelle}: ${error.message}`);
  return (data as unknown as Record<string, T>)[feld];
}

/** Eine Baustelle des Mieters, deren Rechnungen an die Hausverwaltung gehen. */
async function baustelle(extra: Record<string, unknown> = {}): Promise<{ id: string; nr: string }> {
  const nr = `B-EF5-${++lauf}`;
  return { id: await eins('projects', { project_number: nr, customer_id: mieter, customer_name: 'Mia Mieter', status: 'Aktiv', rechnung_an: hv, address: 'Ring 5, 1010 Wien', ...extra }), nr };
}
async function stunde(nr: string, datum = TAG): Promise<string> {
  const z = buchung(max, datum, { project_number: nr });
  const { error } = await admin.from('time_entries').insert(z);
  if (error) throw new Error(error.message);
  return z.id;
}
const schein = (nr: string, datum = TAG) => eins('work_sheets', {
  id: crypto.randomUUID(), project_number: nr, customer_name: 'Mia Mieter', datum, status: 'Unterschrieben', abrechnung: 'Regie', erstellt_von_uid: max.uid, erstellt_von_name: 'Max',
});
const ausgabe = (nr: string, menge = 2) => eins('material_orders', {
  id: crypto.randomUUID(), material_id: muffe, material_name: 'Muffe', quantity: menge, status: 'Erledigt', transaction_type: 'order',
  user_id: max.uid, user_name: 'Max', project_number: nr, erledigt_am: `${TAG}T08:00:00Z`,
});

interface Teil { nr: string; netto: number; nachlass?: number; belege?: SammelTeil['belege']; von?: string; bis?: string }
/** Was die App schickt: je Baustelle ihre Zeile, eine Position und ihr Teil. */
function vorlage(teile: Teil[], extra: Partial<rechnungen.NewInvoice> = {}): Omit<rechnungen.NewInvoice, 'invoiceNumber'> {
  const summe = teile.reduce((s, t) => s + t.netto, 0);
  const nachlass = teile.reduce((s, t) => s + (t.nachlass ?? 0), 0);
  const netto = summe - nachlass;
  const vat = Math.round(netto * 20) / 100;
  const alle = (art: 'time_entry' | 'work_sheet' | 'material_order') => teile.flatMap((t) => t.belege?.[art] ?? []);
  return {
    projectNumber: teile[0].nr, customerId: hv, customerName: 'Muster Hausverwaltung', address: 'Ring 1, 1010 Wien',
    invoiceDate: '2026-11-30', dueDate: '2026-12-14', art: 'einzel',
    leistungVon: teile.map((t) => t.von ?? TAG).sort()[0], leistungBis: teile.map((t) => t.bis ?? TAG).sort().reverse()[0],
    positions: teile.flatMap((t) => [
      { art: 'baustelle' as const, label: `Baustelle ${t.nr}`, qty: 0, unit: '', unitPrice: 0, netto: 0 },
      { label: `Leistung ${t.nr}`, qty: 1, unit: 'Pauschale', unitPrice: t.netto, netto: t.netto },
    ]),
    baustellen: teile.map((t) => ({
      projectNumber: t.nr, netto: t.netto - (t.nachlass ?? 0), nachlass: t.nachlass ?? 0, leistungVon: t.von ?? TAG, leistungBis: t.bis ?? TAG,
      nachAufwand: true, ...(t.nachlass ? { rabatt: { mode: 'amount' as const, value: t.nachlass } } : {}), ...(t.belege ? { belege: t.belege } : {}),
    })),
    linkedEntries: alle('time_entry'), linkedWorkSheets: alle('work_sheet'), linkedOrders: alle('material_order'),
    subtotalNetto: summe, ...(nachlass ? { discount: { mode: 'amount' as const, value: nachlass }, discountAmount: nachlass } : {}),
    totalNetto: netto, totalVat: vat, totalBrutto: netto + vat, vatRate: 0.2, paymentStatus: 'Offen',
    ...extra,
  };
}
const einzeln = (nr: string, netto: number, extra: Partial<rechnungen.NewInvoice> = {}) => ({
  projectNumber: nr, customerId: hv, customerName: 'Muster Hausverwaltung', address: 'Ring 1, 1010 Wien', invoiceDate: '2026-11-30', dueDate: '2026-12-14',
  leistungVon: TAG, leistungBis: TAG, positions: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unitPrice: netto, netto }],
  subtotalNetto: netto, totalNetto: netto, totalVat: netto * 0.2, totalBrutto: netto * 1.2, vatRate: 0.2, paymentStatus: 'Offen' as const, ...extra,
});
const ausstellen = (teile: Teil[], extra: Partial<rechnungen.NewInvoice> = {}) => rechnungAusgestellt(BETRIEB, vorlage(teile, extra));
const lesen = async (id: string) => (await rechnungen.listInvoicesByIds(BETRIEB, [id]))[0] as WithId<Invoice>;
const verrechnet = async (id: string) => (await admin.from('time_entries').select('is_billed, invoice_number').eq('id', id).single()).data!;
const zaehlen = async () => (await admin.from('invoices').select('id', { count: 'exact', head: true }).eq('company_id', BETRIEB)).count;

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  await betriebAnlegen(FREMD);
  buch = await konto(BETRIEB, 'Buchhaltung', 'ef5buch');
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'ef5chef');
  max = await konto(BETRIEB, 'Mitarbeiter', 'ef5max');
  leitung = await konto(BETRIEB, 'Projektleiter', 'ef5pl');
  fremd = await konto(FREMD, 'Buchhaltung', 'ef5fremd');
  const { error } = await admin.from('users').update({ rechnungen_lesen: true }).eq('id', leitung.uid);
  if (error) throw new Error(error.message);
  const adresse = { strasse: 'Ring 1', plz: '1010', ort: 'Wien' };
  hv = await eins('customers', { name: 'Muster Hausverwaltung', kundenart: 'unternehmen', ...adresse });
  mieter = await eins('customers', { name: 'Mia Mieter', kundenart: 'privat', ...adresse });
  muffe = await eins('materials', { name: 'Muffe', unit: 'Stk', stock: 0, lagerartikel: true });
  clientEinreichen(buch.client);
}, 120_000);

afterAll(() => clientEinreichen(null));

describe('Ausstellen', () => {
  it('EINE Nummer; Beträge, Zeitraum und Belege stehen je Baustelle, jede Zeile bei ihrer', async () => {
    const [a, b] = [await baustelle(), await baustelle()];
    const [z1, z2] = [await stunde(a.nr), await stunde(b.nr, '2026-11-20')];
    const s2 = await schein(b.nr);
    const { id, invoiceNumber } = await ausstellen([
      { nr: a.nr, netto: 520, nachlass: 52, belege: { time_entry: [z1] } },
      { nr: b.nr, netto: 1000, belege: { time_entry: [z2], work_sheet: [s2] }, bis: '2026-11-20' },
    ]);
    expect(await verrechnet(z1)).toEqual({ is_billed: true, invoice_number: invoiceNumber });
    expect(await verrechnet(z2)).toEqual({ is_billed: true, invoice_number: invoiceNumber });
    const r = await lesen(id);
    expect(r).toMatchObject({
      projectNumber: a.nr, weitereBaustellen: b.nr, totalNetto: 1468, leistungVon: TAG, leistungBis: '2026-11-20',
      baustellen: [
        { projectId: a.id, projectNumber: a.nr, netto: 468, nachlass: 52, belege: { time_entry: [z1] } },
        { projectId: b.id, projectNumber: b.nr, netto: 1000, nachlass: 0, leistungBis: '2026-11-20', belege: { time_entry: [z2], work_sheet: [s2] } },
      ],
    });
    expect(r.positions!.map((p) => p.projectNumber)).toEqual([a.nr, a.nr, b.nr, b.nr]);
    expect([...r.linkedEntries!].sort()).toEqual([z1, z2].sort());
  });

  it('bleibt gleich: eine gewöhnliche Rechnung trägt nichts davon', async () => {
    const { nr } = await baustelle();
    const r = await lesen((await rechnungAusgestellt(BETRIEB, einzeln(nr, 100))).id);
    expect(r.baustellen ?? null).toBeNull();
    expect(r.weitereBaustellen ?? null).toBeNull();
    expect(r.positions!.every((p) => !p.projectNumber)).toBe(true);
  });

  it('weist ab, was nicht zusammenpasst — und verbraucht nichts', async () => {
    const [a, b] = [await baustelle(), await baustelle()];
    const anders = await baustelle({ rechnung_an: null });
    const beide = [{ nr: a.nr, netto: 100 }, { nr: b.nr, netto: 200 }];
    const vorher = await zaehlen();
    const v = vorlage(beide);
    const faelle: [string, Partial<rechnungen.NewInvoice> | Teil[], RegExp][] = [
      ['nur eine Baustelle', [beide[0]], /2 bis 200/],
      ['zweimal dieselbe', [beide[0], beide[0]], /steht zweimal/],
      ['anderer Empfänger', [beide[0], { nr: anders.nr, netto: 50 }], /anderen Empfänger/],
      ['unbekannte Nummer', [beide[0], { nr: 'B-GIBTESNICHT', netto: 50 }], /gibt es nicht/],
      ['ohne Betrag', [beide[0], { nr: b.nr, netto: 50, nachlass: 50 }], /entfällt kein Betrag/],
      ['verdrehter Zeitraum', [beide[0], { nr: b.nr, netto: 50, von: '2026-11-12', bis: '2026-11-11' }], /Leistungszeitraum/],
      ['Teilrechnung', { art: 'teil' }, /zieht nichts ab/],
      ['ohne Kunden im Stamm', { customerId: undefined }, /Empfänger/],
      ['Zeile vor der ersten Baustelle', { positions: v.positions!.slice(1) }, /beginnt mit der Zeile/],
      ['ein Block fehlt', { positions: [v.positions![0], v.positions![1], { ...v.positions![3] }] }, /passen nicht/],
      ['falscher Gesamtzeitraum', { leistungBis: '2026-11-30' }, /umfasst nicht/],
      ['Blöcke ohne Baustellen', { baustellen: undefined }, /nur auf einer Sammelrechnung/],
    ];
    for (const [was, wie, satz] of faelle) {
      await expect(rechnungAusgestellt(BETRIEB, Array.isArray(wie) ? vorlage(wie) : { ...v, ...wie }), was).rejects.toThrow(satz);
    }
    // Belege neben den Baustellen schickt die App nie — die Datenbank nähme sie auch nicht.
    const daneben = await buch.client.rpc('rechnung_ausstellen', {
      p_kopf: {
        project_number: a.nr, customer_id: hv, customer_name: 'HV', address: 'Ring 1, 1010 Wien', invoice_date: heute(), due_date: heute(), art: 'einzel',
        leistung_von: TAG, leistung_bis: TAG, subtotal_netto: 300, total_netto: 300, total_vat: 60, total_brutto: 360, vat_rate: 0.2, payment_status: 'Offen',
        material_je_ausgabe: true, baustellen: v.baustellen,
      },
      p_positionen: v.positions!.map((z) => ({ art: z.art ?? null, label: z.label, qty: z.qty, unit: z.unit, unit_price: z.unitPrice, netto: z.netto })),
      p_belege: { time_entry: [await stunde(a.nr)] }, p_praefix: 'RE',
    });
    expect(daneben.error?.message).toMatch(/gehören zu ihren Baustellen/);
    expect(await zaehlen()).toBe(vorher);
    // Gegenprobe: dieselben zwei gehen.
    await expect(rechnungAusgestellt(BETRIEB, v)).resolves.toBeTruthy();
  });

  it('eine Baustelle mit offener Anzahlung braucht ihre eigene Schlussrechnung (§ 11 Abs 1 Z 4 UStG)', async () => {
    const [a, b] = [await baustelle(), await baustelle()];
    const anzahlung = await rechnungAusgestellt(BETRIEB, einzeln(b.nr, 200, { art: 'anzahlung' }));
    await expect(ausstellen([{ nr: a.nr, netto: 100 }, { nr: b.nr, netto: 200 }])).rejects.toThrow(new RegExp(`${anzahlung.invoiceNumber} noch nicht abgezogen`));
    // Storniert ist sie nicht mehr offen.
    await rechnungen.cancelInvoice({ id: anzahlung.id } as WithId<Invoice>, 'Prüfung');
    await expect(ausstellen([{ nr: a.nr, netto: 100 }, { nr: b.nr, netto: 200 }])).resolves.toBeTruthy();
  });
});

describe('Eine Quelle landet nie in zwei Rechnungen', () => {
  it('weder nacheinander noch gleichzeitig, einzeln wie gesammelt', async () => {
    const [a, b] = [await baustelle(), await baustelle()];
    const z = await stunde(b.nr);
    const sammel = vorlage([{ nr: a.nr, netto: 100 }, { nr: b.nr, netto: 200, belege: { time_entry: [z] } }]);
    const einzelne = einzeln(b.nr, 200, { linkedEntries: [z] });
    const lauf1 = await Promise.allSettled([rechnungAusgestellt(BETRIEB, sammel), rechnungAusgestellt(BETRIEB, einzelne), rechnungAusgestellt(BETRIEB, sammel)]);
    expect(lauf1.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    await expect(rechnungAusgestellt(BETRIEB, sammel)).rejects.toThrow(/inzwischen verrechnet/);
    await expect(rechnungAusgestellt(BETRIEB, einzelne)).rejects.toThrow(/inzwischen verrechnet/);
  });

  it('auch nicht in zwei Baustellen derselben Rechnung, und kein Schein zweimal', async () => {
    const [a, b] = [await baustelle(), await baustelle()];
    const s = await schein(a.nr);
    await expect(ausstellen([{ nr: a.nr, netto: 100, belege: { work_sheet: [s] } }, { nr: b.nr, netto: 200, belege: { work_sheet: [s] } }])).rejects.toThrow();
    await ausstellen([{ nr: a.nr, netto: 100, belege: { work_sheet: [s] } }, { nr: b.nr, netto: 200 }]);
    expect(await rechnungen.scheineAufRechnung(BETRIEB, [s])).toEqual([s]);
    await expect(rechnungAusgestellt(BETRIEB, einzeln(a.nr, 100, { linkedWorkSheets: [s] }))).rejects.toThrow();
  });

  it('eine Pauschale in der Sammelrechnung ist verrechnet — keine zweite daneben', async () => {
    const [a, b] = [await baustelle(), await baustelle({ billing_mode: 'Pauschal' })];
    await ausstellen([{ nr: a.nr, netto: 100 }, { nr: b.nr, netto: 5000 }]);
    await expect(rechnungAusgestellt(BETRIEB, einzeln(b.nr, 5000))).rejects.toThrow(/[Pp]auschal/);
    await expect(ausstellen([{ nr: a.nr, netto: 100 }, { nr: b.nr, netto: 5000 }])).rejects.toThrow(/[Pp]auschal/);
  });
});

describe('Storno und Ersatz', () => {
  it('der Storno gibt die Belege jeder Baustelle frei; aufheben nimmt sie zurück', async () => {
    const [a, b] = [await baustelle(), await baustelle()];
    const [z1, z2] = [await stunde(a.nr), await stunde(b.nr)];
    const { id } = await ausstellen([{ nr: a.nr, netto: 100, belege: { time_entry: [z1] } }, { nr: b.nr, netto: 200, belege: { time_entry: [z2] } }]);
    await rechnungen.cancelInvoice({ id } as WithId<Invoice>, 'Prüfung');
    expect([(await verrechnet(z1)).is_billed, (await verrechnet(z2)).is_billed]).toEqual([false, false]);
    // Ist eine Quelle inzwischen anderswo verrechnet, bleibt es beim Storno.
    const andere = await rechnungAusgestellt(BETRIEB, einzeln(b.nr, 200, { linkedEntries: [z2] }));
    await expect(rechnungen.reactivateInvoice({ id } as WithId<Invoice>)).rejects.toThrow();
    expect((await verrechnet(z1)).is_billed).toBe(false);
    await rechnungen.cancelInvoice({ id: andere.id } as WithId<Invoice>, 'Prüfung');
    await rechnungen.reactivateInvoice({ id } as WithId<Invoice>);
    expect([(await verrechnet(z1)).is_billed, (await verrechnet(z2)).is_billed]).toEqual([true, true]);
  });

  it('aufheben geht nicht, wenn seither eine Anzahlung dazukam — sie zöge niemand ab', async () => {
    const [a, b] = [await baustelle(), await baustelle()];
    const { id } = await ausstellen([{ nr: a.nr, netto: 100 }, { nr: b.nr, netto: 200 }]);
    await rechnungen.cancelInvoice({ id } as WithId<Invoice>, 'Prüfung');
    const anzahlung = await rechnungAusgestellt(BETRIEB, einzeln(b.nr, 50, { art: 'anzahlung' }));
    await expect(rechnungen.reactivateInvoice({ id } as WithId<Invoice>)).rejects.toThrow(new RegExp(`${anzahlung.invoiceNumber} noch nicht abgezogen`));
    // Gegenprobe: ohne sie geht es.
    await rechnungen.cancelInvoice({ id: anzahlung.id } as WithId<Invoice>, 'Prüfung');
    await rechnungen.reactivateInvoice({ id } as WithId<Invoice>);
    expect((await lesen(id)).paymentStatus).not.toBe('Storniert');
  });

  it('neu ausstellen ohne eine Baustelle: ihre Belege sind frei, die der anderen auf der neuen', async () => {
    const [a, b, c] = [await baustelle(), await baustelle(), await baustelle()];
    const z = [await stunde(a.nr), await stunde(b.nr), await stunde(c.nr)];
    const teile = [a, b, c].map((x, i) => ({ nr: x.nr, netto: 100, belege: { time_entry: [z[i]] } }));
    const alt = await ausstellen(teile);
    const neu = await rechnungen.rechnungErsetzen(BETRIEB, { id: alt.id, grund: 'Ohne Top 2' }, { ...vorlage([teile[0], teile[2]]), invoiceDate: heute(), dueDate: heute() }, { praefix: 'RE' });
    expect((await Promise.all(z.map(verrechnet))).map((x) => x.invoice_number ?? null)).toEqual([neu.invoiceNumber, null, neu.invoiceNumber]);
    expect((await lesen(alt.id)).paymentStatus).toBe('Storniert');
  });
});
const heute = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date());

describe('Von der Baustelle aus', () => {
  it('jede findet die Sammelrechnung mit ihrem Anteil', async () => {
    const [a, b] = [await baustelle(), await baustelle()];
    const s = await schein(b.nr);
    const { id } = await ausstellen([{ nr: a.nr, netto: 100 }, { nr: b.nr, netto: 200, belege: { work_sheet: [s] } }]);
    for (const [nr, netto, scheine] of [[a.nr, 100, 0], [b.nr, 200, 1]] as const) {
      const [r, ...mehr] = await rechnungen.listInvoicesForProject(BETRIEB, nr);
      expect(mehr).toEqual([]);
      expect(r).toMatchObject({ id, projectNumber: nr, totalNetto: netto, totalBrutto: 360 });
      expect(r.linkedWorkSheets ?? []).toHaveLength(scheine);
      expect((await rechnungen.listInvoiceKoepfeForProject(BETRIEB, nr)).map((k) => k.id)).toEqual([id]);
    }
    // Über beide gefragt: je Baustelle einmal — zusammen das ganze Netto.
    const beide = await rechnungen.listInvoicesForProjects(BETRIEB, [a.nr, b.nr]);
    expect(beide.map((r) => r.totalNetto).sort()).toEqual([100, 200]);
  });

  it('die Projektleitung sieht sie, wenn EINE ihrer Baustellen darauf steht — sonst nicht', async () => {
    const [a, b] = [await baustelle(), await baustelle({ project_managers: [leitung.uid] })];
    const mit = await ausstellen([{ nr: a.nr, netto: 100 }, { nr: b.nr, netto: 200 }]);
    const [c, d] = [await baustelle(), await baustelle()];
    const ohne = await ausstellen([{ nr: c.nr, netto: 100 }, { nr: d.nr, netto: 200 }]);
    const sichtbar = async (k: Konto) => ((await k.client.from('invoices').select('id').in('id', [mit.id, ohne.id])).data ?? []).map((x) => x.id);
    expect(await sichtbar(leitung)).toEqual([mit.id]);
    expect(await sichtbar(max)).toEqual([]);
    expect(await sichtbar(fremd)).toEqual([]);
  });

  it('auch eine weitere Baustelle behält ihre Nummer', async () => {
    const [a, b, frei] = [await baustelle(), await baustelle(), await baustelle()];
    await ausstellen([{ nr: a.nr, netto: 100 }, { nr: b.nr, netto: 200 }]);
    const um = (p: string, neu: string) => chefin.client.rpc('baustelle_umnummern', { p_projekt: p, p_neu: neu });
    expect((await um(b.id, `${b.nr}-neu`)).error?.message).toMatch(/1 Rechnung/);
    expect((await um(frei.id, `${frei.nr}-neu`)).error).toBeNull();
  });

  it('und keine lässt sich löschen, die erste so wenig wie die weitere', async () => {
    const [a, b, frei] = [await baustelle(), await baustelle(), await baustelle()];
    await ausstellen([{ nr: a.nr, netto: 100 }, { nr: b.nr, netto: 200 }]);
    const weg = async (id: string) => (await chefin.client.from('projects').delete().eq('id', id)).error?.code;
    expect([await weg(a.id), await weg(b.id), await weg(frei.id)]).toEqual(['23503', '23503', undefined]);
  });

  it('wer umnummert, während die Rechnung entsteht, wartet auf sie', async () => {
    const [a, b] = [await baustelle(), await baustelle()];
    const v = vorlage([{ nr: a.nr, netto: 100 }, { nr: b.nr, netto: 200 }]);
    const token = (await buch.client.auth.getSession()).data.session!.access_token;
    const db = new Client({ connectionString: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
    await db.connect();
    try {
      // Eine zweite Sitzung hält die Rechnung mitten im Ausstellen an.
      await db.query('begin');
      await db.query(`select set_config('request.jwt.claims', $1, true)`, [Buffer.from(token.split('.')[1], 'base64url').toString()]);
      await db.query('select app.sammelrechnung_teile($1, $2)', [JSON.stringify({
        project_number: a.nr, customer_id: hv, art: 'einzel', total_netto: 300, leistung_von: TAG, leistung_bis: TAG, baustellen: v.baustellen,
      }), JSON.stringify(v.positions)]);
      let fertig = false;
      const umnummern = chefin.client.rpc('baustelle_umnummern', { p_projekt: b.id, p_neu: `${b.nr}-neu` }).then((r) => { fertig = true; return r; });
      await new Promise((r) => { setTimeout(r, 1500); });
      expect(fertig).toBe(false);
      await db.query('rollback');
      expect((await umnummern).error).toBeNull();
    } finally {
      await db.end();
    }
  });

  it('ein Schein im Zeitraum SEINER Baustelle gilt als abgerechnet — nicht in dem einer anderen', async () => {
    const [a, b] = [await baustelle(), await baustelle()];
    const [sa, sb] = [await schein(a.nr, '2026-11-05'), await schein(b.nr, '2026-11-15')];
    const spaetA = await schein(a.nr, '2026-11-15');
    await ausstellen([
      { nr: a.nr, netto: 100, von: '2026-11-01', bis: '2026-11-10', belege: { work_sheet: [sa] } },
      { nr: b.nr, netto: 200, von: '2026-11-01', bis: '2026-11-30', belege: { work_sheet: [sb] } },
    ]);
    const mitten = await schein(b.nr, '2026-11-20');
    expect((await rechnungen.scheineAufRechnung(BETRIEB, [sa, sb, spaetA, mitten])).sort()).toEqual([sa, sb, mitten].sort());
  });
});

describe('Die Auswahl weiterer Baustellen', () => {
  const suchen = async (nr: string) => (await rechnungen.sammelrechnungAuswahl(hv, nr)).find((x) => x.projectNumber === nr);

  it('nennt, was offen ist — dasselbe wie die Kerne für Scheine und Material', async () => {
    const { nr } = await baustelle({ bezeichnung: 'Top 7' });
    expect(await suchen(nr)).toMatchObject({ offen: false, scheine: 0, stunden: 0, material: 0 });
    expect((await rechnungen.sammelrechnungAuswahl(hv)).some((x) => x.projectNumber === nr)).toBe(false);
    await stunde(nr);
    const [s1, s2] = [await schein(nr), await schein(nr, '2026-11-11')];
    const m = await ausgabe(nr);
    expect((await rechnungen.sammelrechnungAuswahl(hv)).find((x) => x.projectNumber === nr))
      .toMatchObject({ offen: true, scheine: 2, stunden: 1, material: 1, zuletzt: '2026-11-11', bezeichnung: 'Top 7', customerName: 'Mia Mieter' });
    expect(await ausgegebenesMaterial(nr)).toHaveLength(1);
    const { nr: andere } = await baustelle();
    await ausstellen([{ nr: andere, netto: 10 }, { nr, netto: 90, belege: { work_sheet: [s1], material_order: [m] } }]);
    // s2 liegt außerhalb des abgerechneten Tages und bleibt offen; Material ist weg — in beiden Quellen.
    expect(await suchen(nr)).toMatchObject({ scheine: 1, material: 0 });
    expect(await rechnungen.scheineAufRechnung(BETRIEB, [s1, s2])).toEqual([s1]);
    expect(await ausgegebenesMaterial(nr)).toHaveLength(0);
  });

  it('nennt den Grund, warum eine nicht dazu kann', async () => {
    const mitAnzahlung = await baustelle();
    await stunde(mitAnzahlung.nr);
    const a = await rechnungAusgestellt(BETRIEB, einzeln(mitAnzahlung.nr, 100, { art: 'anzahlung' }));
    const pauschal = await baustelle({ billing_mode: 'Pauschal' });
    await stunde(pauschal.nr);
    expect(await suchen(pauschal.nr)).toMatchObject({ offen: true, pauschale: true });
    const p = await rechnungAusgestellt(BETRIEB, einzeln(pauschal.nr, 1000));
    expect(await suchen(mitAnzahlung.nr)).toMatchObject({ anzahlung: a.invoiceNumber });
    expect(await suchen(pauschal.nr)).toMatchObject({ offen: false, pauschale: false, verrechnet: p.invoiceNumber });
  });

  it('nur Baustellen dieses Empfängers, nur wer Rechnungen schreibt, nur der eigene Betrieb', async () => {
    const eigene = await baustelle({ rechnung_an: null });
    await stunde(eigene.nr);
    expect((await rechnungen.sammelrechnungAuswahl(hv, eigene.nr))).toEqual([]);
    expect((await rechnungen.sammelrechnungAuswahl(mieter, eigene.nr)).map((x) => x.projectNumber)).toEqual([eigene.nr]);
    for (const k of [max, leitung]) {
      expect((await k.client.rpc('sammelrechnung_auswahl', { p_empfaenger: hv })).error, k.rolle).not.toBeNull();
    }
    expect((await fremd.client.rpc('sammelrechnung_auswahl', { p_empfaenger: hv })).data).toEqual([]);
  });
});

describe('Rechnungskorrektur je Baustelle (G-10)', () => {
  const mindern = (rechnungId: string, unitPrice: number, projectNumber?: string, retouren: string[] = []) => rechnungen.rechnungskorrekturAusstellen({
    rechnungId, grund: 'Nachlass', praefix: 'RE', versuch: crypto.randomUUID(), retouren, positionen: [{ label: 'Nachlass', qty: 1, unit: 'Pauschale', unitPrice, projectNumber }],
  });

  it('mindert die genannte Baustelle, höchstens um ihr Netto; aufheben stellt sie her', async () => {
    const [a, b] = [await baustelle(), await baustelle()];
    const { id } = await ausstellen([{ nr: a.nr, netto: 100 }, { nr: b.nr, netto: 200 }]);
    await expect(mindern(id, 30)).rejects.toThrow(/Baustelle wählen/);
    await expect(mindern(id, 100.01, a.nr)).rejects.toThrow(new RegExp(`${a.nr} sind noch 100,00`));
    const k = await mindern(id, 30, a.nr);
    expect((await lesen(id)).korrekturBaustellen).toMatchObject({ [a.nr]: 30 });
    expect((await rechnungen.listInvoicesForProject(BETRIEB, a.nr))[0]).toMatchObject({ korrekturNetto: 30 });
    expect((await rechnungen.listInvoicesForProject(BETRIEB, b.nr))[0].korrekturNetto ?? 0).toBe(0);
    await expect(mindern(id, 70.01, a.nr)).rejects.toThrow(/noch 70,00/);
    await rechnungen.rechnungskorrekturAufheben({ korrekturId: k.id, grund: 'doch nicht', praefix: 'RE', versuch: crypto.randomUUID() });
    expect(Object.values((await lesen(id)).korrekturBaustellen ?? {}).every((x) => Number(x) === 0)).toBe(true);
    await expect(mindern(id, 100, a.nr)).resolves.toBeTruthy();
  });

  it('eine Rückgabe nach der Rechnung nennt ihre Baustelle', async () => {
    const [a, b] = [await baustelle(), await baustelle()];
    const m = await ausgabe(b.nr, 4);
    const v = vorlage([{ nr: a.nr, netto: 100 }, { nr: b.nr, netto: 48, belege: { material_order: [m] } }]);
    v.positions![3] = { label: 'Muffe', qty: 4, unit: 'Stk', unitPrice: 12, netto: 48, materialId: muffe };
    const { id } = await rechnungAusgestellt(BETRIEB, v);
    clientEinreichen(max.client);
    const retoure = await createReturn(BETRIEB, { materialId: muffe, materialName: 'Muffe', quantity: 2, condition: 'neu', projectNumber: b.nr, userId: max.uid, userName: 'Max' } as never);
    clientEinreichen(chefin.client);
    await retoureAnnehmen(retoure, 2);
    clientEinreichen(buch.client);
    expect(await rechnungen.rueckgabenNachRechnung(id)).toMatchObject([{ id: retoure, menge: 2, netto: 24, projectNumber: b.nr }]);
    await mindern(id, 24, b.nr, [retoure]);
    expect((await rechnungen.rueckgabenNachRechnung(id)).filter((r) => !r.geklaertAm)).toEqual([]);
  });

  it('bleibt gleich: auf einer gewöhnlichen Rechnung nennt sie keine', async () => {
    const { nr } = await baustelle();
    const { id } = await rechnungAusgestellt(BETRIEB, einzeln(nr, 100));
    const k = await mindern(id, 30);
    expect(k.positionen[0]).not.toHaveProperty('projectNumber');
    expect((await lesen(id)).korrekturBaustellen ?? null).toBeNull();
  });
});
