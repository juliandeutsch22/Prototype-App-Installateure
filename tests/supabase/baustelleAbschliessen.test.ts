/**
 * BAUSTELLE GEFÜHRT ABSCHLIESSEN (Durchsicht 15.11.2026, A11 / F1).
 *
 * Ohne `20261116044000` gibt es `baustelle_abschluss_lage` und
 * `baustelle_abschliessen` nicht — „Abgeschlossen“ war ein Auswahlfeld ohne
 * Prüfung.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { admin, betriebAnlegen, buchung, einblickBeginnen, konto, plattformkonto, type Konto } from './helfer';

const A = 'a11-abschluss';
let chefin: Konto;
let pl: Konto;
let monteur: Konto;
let lauf = 0;

async function baustelle(extra: Record<string, unknown> = {}) {
  lauf += 1;
  const nummer = `AB-${Date.now()}-${lauf}`;
  const { data, error } = await admin.from('projects').insert({
    company_id: A, project_number: nummer, customer_name: 'Familie Ende', status: 'Aktiv', billing_mode: 'Regie', ...extra,
  }).select('id').single();
  if (error) throw new Error(error.message);
  return { id: (data as { id: string }).id, nummer };
}
const heute = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' });
const tagPlus = (n: number) => {
  const d = new Date(`${heute()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const lage = (id: string, wer: Konto = chefin) => wer.client.rpc('baustelle_abschluss_lage', { p_projekt: id });
const abschliessen = (id: string, wer: Konto = chefin) => wer.client.rpc('baustelle_abschliessen', { p_projekt: id });

beforeAll(async () => {
  await betriebAnlegen(A, 'Abschluss Installationen');
  chefin = await konto(A, 'Geschäftsführung', 'a11-chefin');
  pl = await konto(A, 'Projektleiter', 'a11-pl');
  monteur = await konto(A, 'Mitarbeiter', 'a11-monteur');
}, 60_000);

describe('Was vor dem Abschließen offen ist', () => {
  it('zählt Einsätze ab heute, Entwürfe, Anforderungen und unverrechnete Zeit', async () => {
    const b = await baustelle();
    await admin.from('assignments').insert([
      { company_id: A, date: tagPlus(3), project_number: b.nummer, project_id: b.id, user_id: monteur.uid, user_name: 'M' },
      { company_id: A, date: tagPlus(-3), project_number: b.nummer, project_id: b.id, user_id: monteur.uid, user_name: 'M' },
    ]);
    await admin.from('work_sheets').insert({
      id: crypto.randomUUID(), company_id: A, project_id: b.id, project_number: b.nummer, customer_name: 'Familie Ende',
      datum: tagPlus(-3), status: 'Entwurf', abrechnung: 'Regie', erstellt_von_uid: monteur.uid, erstellt_von_name: 'M',
    });
    expect((await admin.from('material_orders').insert({
      id: crypto.randomUUID(), company_id: A, project_id: b.id, project_number: b.nummer, material_name: 'Rohr', quantity: 2, status: 'Offen',
      transaction_type: 'order', user_id: monteur.uid, user_name: 'M',
    })).error).toBeNull();
    const t = await admin.from('time_entries').insert(buchung(monteur, tagPlus(-3), { project_number: b.nummer, project_id: b.id }));
    expect(t.error).toBeNull();
    const { data, error } = await lage(b.id);
    expect(error).toBeNull();
    expect(data).toMatchObject({
      status: 'Aktiv', kommende_einsaetze: 1, naechster_einsatz: tagPlus(3), schein_entwuerfe: 1, offene_anforderungen: 1,
      unverrechnete_scheine: 0, offene_rechnungen: 0,
    });
    expect((data as { unverrechnete_minuten: number }).unverrechnete_minuten).toBeGreaterThan(0);
  });

  it('die Projektleitung einer fremden Baustelle sieht nichts zu Rechnungen — null, nicht 0', async () => {
    const b = await baustelle();
    const { data } = await lage(b.id, pl);
    expect(data).toMatchObject({ unverrechnete_scheine: null, unverrechnete_minuten: null, unverrechnetes_material: null, offene_rechnungen: null });
    const eigene = await baustelle({ project_managers: [pl.uid] });
    expect((await lage(eigene.id, pl)).data).toMatchObject({ offene_rechnungen: 0, unverrechnetes_material: null });
  });

  it('nur die Führung', async () => {
    const b = await baustelle();
    expect((await lage(b.id, monteur)).error).not.toBeNull();
    expect((await abschliessen(b.id, monteur)).error).not.toBeNull();
  });
});

describe('Abschließen', () => {
  it('kommende Einsätze halten es auf — die Meldung nennt den Tag', async () => {
    const b = await baustelle();
    await admin.from('assignments').insert({ company_id: A, date: tagPlus(2), project_number: b.nummer, project_id: b.id, user_id: monteur.uid, user_name: 'M' });
    const { error } = await abschliessen(b.id);
    expect(error?.message).toMatch(/noch ein Einsatz ab dem .* geplant — erst im Einsatzplan umplanen oder entfernen/);
    expect((await admin.from('projects').select('status').eq('id', b.id).single()).data).toEqual({ status: 'Aktiv' });
  });

  it('sonst wird abgeschlossen — auch mit Entwurf (die Oberfläche hat vorher gefragt)', async () => {
    const b = await baustelle();
    await admin.from('assignments').insert({ company_id: A, date: tagPlus(-1), project_number: b.nummer, project_id: b.id, user_id: monteur.uid, user_name: 'M' });
    const { data, error } = await abschliessen(b.id);
    expect(error).toBeNull();
    expect(data).toMatchObject({ status: 'Abgeschlossen', kommende_einsaetze: 0 });
    expect((await admin.from('projects').select('status').eq('id', b.id).single()).data).toEqual({ status: 'Abgeschlossen' });
  });

  it('bleibt gleich: wieder öffnen geht über den Stand wie bisher', async () => {
    const b = await baustelle({ status: 'Abgeschlossen' });
    expect((await chefin.client.from('projects').update({ status: 'Aktiv' }).eq('id', b.id)).error).toBeNull();
  });
});

/*
  DER ABSCHLUSS ZÄHLT „NICHT VERRECHNET“ WIE DIE RECHNUNGSANSICHT (A-1, P-10,
  N-S-2, Entscheidung E-B2 — Durchsicht 23.11.2026).

  `app.baustelle_abschluss_zaehlen` zählte Scheine nur über die Abdeckung einer
  Rechnung und Stunden nur über `is_billed`. Der gemeinsame Kern
  (`app.scheine_verrechnet_kern`, Startseite, Rechnungen, Scheinliste) kennt
  dazu: Ersatzscheine verrechneter Scheine, alles auf einer Pauschal-/
  Einheitspreisbaustelle mit gültiger Schlussrechnung, Scheine ohne Material
  im abgerechneten Zeitraum. Der Abschluss warnte deshalb „nicht verrechnet“,
  wo die Rechnungsansicht nichts offen sah — oder sagte nach einer
  Schlussrechnung nichts mehr über Zusatzarbeit. E-B2: er zählt wie die
  Rechnungsansicht und nennt auf einer Pauschalbaustelle in einer eigenen
  Zeile, was NACH der Schlussrechnung dazukam (`nach_schlussrechnung`).

  GEGENPROBE: ohne `20261130014000_baustelle_abschluss_wie_rechnung.sql` sind
  die drei Fälle aus P-10, „nach der Schlussrechnung“ und die Fälle des
  Supportzugangs mit „mitarbeiten“ rot; „wirklich offener Schein mit
  Material“, „Pauschale nur mit Anzahlung“, „ansehen bleibt abgewiesen“ und
  die Projektleitung fremder Baustellen sind in beiden Fassungen grün.
*/
describe('Der Abschluss zählt wie die Rechnungsansicht (A-1, P-10, E-B2)', () => {
  let rechnungLauf = 0;

  async function schein(b: { id: string; nummer: string }, extra: Record<string, unknown> = {}, material = false) {
    const id = crypto.randomUUID();
    const kopf: Record<string, unknown> = {
      id, company_id: A, project_id: b.id, project_number: b.nummer, customer_name: 'Familie Ende',
      datum: tagPlus(-10), status: 'Unterschrieben', abrechnung: 'Regie', erstellt_von_uid: monteur.uid,
      erstellt_von_name: 'M', unterschrieben_am: new Date().toISOString(), ...extra,
    };
    // Mit Material: erst als Entwurf (die Positionen eines unterschriebenen Scheins sind eingefroren).
    const { error } = await admin.from('work_sheets').insert(material ? { ...kopf, status: 'Entwurf', storno_grund: null } : kopf);
    if (error) throw new Error(error.message);
    if (material) {
      const m = await admin.from('work_sheet_material').insert({
        company_id: A, work_sheet_id: id, position: 0, name: 'Eckventil', menge: 2,
      });
      if (m.error) throw new Error(m.error.message);
      if (kopf.status === 'Storniert') {
        const u0 = await admin.from('work_sheets').update({ status: 'Unterschrieben' }).eq('id', id);
        if (u0.error) throw new Error(u0.error.message);
      }
      const u = await admin.from('work_sheets').update({ status: kopf.status, storno_grund: kopf.storno_grund ?? null }).eq('id', id);
      if (u.error) throw new Error(u.error.message);
    }
    return id;
  }

  async function rechnung(b: { id: string; nummer: string }, art: string, abdeckung: Array<{ art: string; ziel_id: string }> = [],
    zeitraum: { von?: string; bis?: string } = {}) {
    const id = crypto.randomUUID();
    rechnungLauf += 1;
    const { error } = await admin.from('invoices').insert({
      id, company_id: A, project_id: b.id, invoice_number: `AB-RE-${Date.now()}-${rechnungLauf}`, project_number: b.nummer,
      customer_name: 'Familie Ende', invoice_date: tagPlus(-5), due_date: tagPlus(9), total_netto: 100, total_vat: 20,
      total_brutto: 120, payment_status: 'Bezahlt', art, leistung_von: zeitraum.von ?? tagPlus(-20), leistung_bis: zeitraum.bis ?? tagPlus(-5),
    });
    if (error) throw new Error(error.message);
    if (abdeckung.length) {
      const c = await admin.from('invoice_coverage').insert(abdeckung.map((x) => ({ company_id: A, invoice_id: id, ...x })));
      if (c.error) throw new Error(c.error.message);
    }
    return id;
  }

  const stunden = async (b: { id: string; nummer: string }, tag: string, extra: Record<string, unknown> = {}) => {
    const id = crypto.randomUUID();
    const { error } = await admin.from('time_entries').insert(buchung(monteur, tag, {
      id, project_number: b.nummer, project_id: b.id, start_time: '07:00', end_time: '15:30', break_duration: 0, ...extra,
    }));
    if (error) throw new Error(error.message);
    return id;
  };

  const zahlen = async (id: string, wer: Konto = chefin) => {
    const { data, error } = await lage(id, wer);
    if (error) throw new Error(error.message);
    return data as Record<string, unknown>;
  };

  it('P-10 (1), Regel 3: ein Regie-Schein ohne Material im abgerechneten Zeitraum ist verrechnet (Altrechnung ohne Verknüpfung)', async () => {
    const b = await baustelle();
    await schein(b);
    const t = await stunden(b, tagPlus(-10), { is_billed: true });
    await rechnung(b, 'einzel', [{ art: 'time_entry', ziel_id: t }]);
    expect(await zahlen(b.id)).toMatchObject({ unverrechnete_scheine: 0 });
  });

  it('P-10 (2): der Ersatzschein eines verrechneten, stornierten Scheins ist verrechnet', async () => {
    const b = await baustelle();
    const alt = await schein(b, { status: 'Storniert', storno_grund: 'falsche Menge' }, true);
    await rechnung(b, 'einzel', [{ art: 'work_sheet', ziel_id: alt }]);
    await schein(b, { ersetzt: alt }, true);
    expect(await zahlen(b.id)).toMatchObject({ unverrechnete_scheine: 0 });
  });

  it('P-10 (3), A-1: Pauschalbaustelle mit Schlussrechnung — 0 Scheine, 0 Minuten, 0 Material; danach Dazugekommenes in eigener Zeile', async () => {
    const b = await baustelle({ billing_mode: 'Pauschal' });
    // In der Pauschale: vor der Schlussrechnung, von ihr verknüpft bzw. im Zeitraum.
    const vorher = await schein(b, { unterschrieben_am: new Date(Date.now() - 86_400_000).toISOString() }, true);
    await stunden(b, tagPlus(-10));
    await rechnung(b, 'schluss', [{ art: 'work_sheet', ziel_id: vorher }]);
    expect(await zahlen(b.id)).toMatchObject({
      unverrechnete_scheine: 0, unverrechnete_minuten: 0, unverrechnetes_material: 0,
      nach_schlussrechnung: { scheine: 0, minuten: 0 },
    });
    // Nach der Schlussrechnung: ein Schein und 8,5 h (Zusatzarbeit?) — der Kern rechnet beides der Pauschale zu.
    await schein(b, { datum: tagPlus(-2) }, true);
    await stunden(b, tagPlus(-2));
    expect(await zahlen(b.id)).toMatchObject({
      unverrechnete_scheine: 0, unverrechnete_minuten: 0,
      nach_schlussrechnung: { scheine: 1, minuten: 510 },
    });
  });

  it('bleibt gleich: eine Regiebaustelle mit wirklich offenem Schein (Material, keine Rechnung) zählt wie bisher', async () => {
    const b = await baustelle();
    await schein(b, {}, true);
    const z = await zahlen(b.id);
    expect(z).toMatchObject({ unverrechnete_scheine: 1 });
    expect(z.nach_schlussrechnung ?? null).toBeNull();
  });

  it('bleibt gleich: eine Pauschale nur mit Anzahlung zählt weiter', async () => {
    const b = await baustelle({ billing_mode: 'Pauschal' });
    await schein(b, {}, true);
    await stunden(b, tagPlus(-3));
    await rechnung(b, 'anzahlung');
    const z = await zahlen(b.id);
    expect(z).toMatchObject({ unverrechnete_scheine: 1, unverrechnete_minuten: 510 });
    expect(z.nach_schlussrechnung ?? null).toBeNull();
  });

  it('bleibt gleich: die Projektleitung einer fremden Baustelle sieht auch die neue Zeile nicht — null', async () => {
    const b = await baustelle({ billing_mode: 'Pauschal' });
    await rechnung(b, 'schluss');
    const z = await zahlen(b.id, pl);
    expect(z).toMatchObject({
      unverrechnete_scheine: null, unverrechnete_minuten: null, unverrechnetes_material: null, offene_rechnungen: null,
    });
    expect(z.nach_schlussrechnung ?? null).toBeNull();
  });

  it('bleibt gleich: Material zählt für die Spitze — die Projektleitung der eigenen Baustelle sieht es nicht (null)', async () => {
    const b = await baustelle({ project_managers: [pl.uid] });
    expect((await admin.from('material_orders').insert({
      id: crypto.randomUUID(), company_id: A, project_id: b.id, project_number: b.nummer, material_name: 'Rohr', quantity: 2,
      status: 'Erledigt', transaction_type: 'order', user_id: monteur.uid, user_name: 'M',
    })).error).toBeNull();
    expect(await zahlen(b.id)).toMatchObject({ unverrechnetes_material: 1 });
    expect(await zahlen(b.id, pl)).toMatchObject({ unverrechnetes_material: null, offene_rechnungen: 0 });
  });
});

/*
  OFFENE ANGEBOTE UND KOMMENDE TERMINE (A-6, P-12, Paket 22), dazu Material
  nach der Schlussrechnung.

  GEGENPROBE: ohne `20261229010000_abschluss_angebote_termine_material.sql`
  fehlen die Schlüssel, und alle Fälle bis auf „bleibt gleich“ sind rot.
*/
describe('Der Abschluss kennt offene Angebote und kommende Termine (A-6, P-12)', () => {
  let angebotLauf = 0;

  async function angebot(b: { id: string; nummer: string }, extra: Record<string, unknown> = {}) {
    angebotLauf += 1;
    const nummer = `AB-AN-${Date.now()}-${angebotLauf}`;
    const { data, error } = await chefin.client.rpc('angebot_speichern', {
      p_id: null,
      p_kopf: {
        quote_number: nummer, customer_name: 'Familie Ende', quote_date: heute(), valid_until: tagPlus(30),
        status: 'Entwurf', subtotal_netto: 100, total_netto: 100, total_vat: 20, total_brutto: 120, vat_rate: 20,
        kalkulierte_stunden: 2, project_number: b.nummer, ...extra,
      },
      p_positionen: [{ label: 'Zusatzheizkörper', qty: 1, unit: 'Stk', unit_price: 100, netto: 100, ist_arbeitszeit: false }],
    });
    if (error) throw new Error(error.message);
    return { id: String(data), nummer };
  }

  const termin = async (b: { nummer: string }, tag: string) => {
    const { error } = await admin.from('termine').insert({
      company_id: A, art: 'Abnahme', datum: tag, project_number: b.nummer, teilnehmer: [monteur.uid], angelegt_von_name: 'M',
    });
    if (error) throw new Error(error.message);
  };

  it('A-6: Entwurf und versendetes Angebot, offener Link; bei genau einem dessen Kennung', async () => {
    const b = await baustelle();
    const a1 = await angebot(b, { status: 'Versendet' });
    expect((await lage(b.id)).data).toMatchObject({
      offene_angebote: { entwuerfe: 0, versendet: 1, link_offen: 0, eines: { id: a1.id, nummer: a1.nummer } },
    });
    const link = await chefin.client.rpc('angebot_link_erzeugen', {
      p_angebot: a1.id, p_gueltig_bis: tagPlus(20), p_abrechnung: 'Pauschal', p_praefix: 'PR',
    });
    expect(link.error).toBeNull();
    await angebot(b);
    expect((await lage(b.id)).data).toMatchObject({
      offene_angebote: { entwuerfe: 1, versendet: 1, link_offen: 1, eines: null },
    });
  });

  it('A-6: angenommen, abgelehnt, verworfen und fremde Baustellen zählen nicht', async () => {
    const b = await baustelle();
    const andere = await baustelle();
    const weg = await angebot(b, { status: 'Versendet' });
    expect((await chefin.client.from('quotes').update({ status: 'Abgelehnt' }).eq('id', weg.id)).error).toBeNull();
    await angebot(andere, { status: 'Versendet' });
    expect((await lage(b.id)).data).toMatchObject({ offene_angebote: { entwuerfe: 0, versendet: 0, link_offen: 0, eines: null } });
  });

  it('P-12: Termine ab heute mit dem nächsten Tag — vergangene nicht; abschließen geht trotzdem', async () => {
    const b = await baustelle();
    await termin(b, tagPlus(9));
    await termin(b, tagPlus(4));
    await termin(b, tagPlus(-4));
    await angebot(b, { status: 'Versendet' });
    expect((await lage(b.id)).data).toMatchObject({ kommende_termine: 2, naechster_termin: tagPlus(4) });
    const fertig = await abschliessen(b.id);
    expect(fertig.error).toBeNull();
    expect(fertig.data).toMatchObject({ status: 'Abgeschlossen', kommende_termine: 2 });
  });

  it('Material nach der Schlussrechnung steht in der eigenen Zeile — Ausgaben ja, Rückgaben und Verrechnetes nein', async () => {
    const b = await baustelle({ billing_mode: 'Pauschal', project_managers: [pl.uid] });
    const ausgabe = async (extra: Record<string, unknown>) => {
      const id = crypto.randomUUID();
      const { error } = await admin.from('material_orders').insert({
        id, company_id: A, project_id: b.id, project_number: b.nummer, material_name: 'Rohr', quantity: 2,
        status: 'Erledigt', transaction_type: 'order', user_id: monteur.uid, user_name: 'M', ...extra,
      });
      if (error) throw new Error(error.message);
      return id;
    };
    const vorher = await ausgabe({ erledigt_am: `${tagPlus(-12)}T09:00:00Z` });
    const re = crypto.randomUUID();
    const r = await admin.from('invoices').insert({
      id: re, company_id: A, project_id: b.id, invoice_number: `AB-REM-${Date.now()}`, project_number: b.nummer,
      customer_name: 'Familie Ende', invoice_date: tagPlus(-5), due_date: tagPlus(9), total_netto: 100, total_vat: 20,
      total_brutto: 120, payment_status: 'Bezahlt', art: 'schluss', leistung_von: tagPlus(-20), leistung_bis: tagPlus(-5),
    });
    expect(r.error).toBeNull();
    expect((await admin.from('invoice_coverage').insert({ company_id: A, invoice_id: re, art: 'material_order', ziel_id: vorher })).error).toBeNull();
    expect((await lage(b.id)).data).toMatchObject({ nach_schlussrechnung: { scheine: 0, minuten: 0, material: 0 } });
    await ausgabe({ erledigt_am: `${tagPlus(-2)}T09:00:00Z` });
    await ausgabe({ transaction_type: 'return' });
    expect((await lage(b.id)).data).toMatchObject({
      unverrechnetes_material: 0, nach_schlussrechnung: { scheine: 0, minuten: 0, material: 1 },
    });
    // Material sieht wie bisher nur Buchhaltung und Spitze.
    expect((await lage(b.id, pl)).data).toMatchObject({ nach_schlussrechnung: { scheine: 0, minuten: 0, material: null } });
  });

  it('bleibt gleich: ohne Angebote und Termine dieselben Zahlen wie bisher', async () => {
    const b = await baustelle();
    expect((await lage(b.id)).data).toMatchObject({
      status: 'Aktiv', kommende_einsaetze: 0, naechster_einsatz: null, schein_entwuerfe: 0, offene_anforderungen: 0,
      unverrechnete_scheine: 0, unverrechnete_minuten: 0, unverrechnetes_material: 0, offene_rechnungen: 0, nach_schlussrechnung: null,
    });
  });
});

/*
  N-S-2: IM SUPPORTZUGANG MIT „MITARBEITEN“ scheiterten Lage und Abschluss an
  „Ausgegebenes Material sieht nur, wer Rechnungen schreibt“ — der Zähler rief
  `public.ausgegebenes_material`, das den Betrieb nur aus dem Token nimmt. Er
  nimmt jetzt den Kern ohne Token-Bezug; der direkte Aufruf bleibt dem Support
  verschlossen („Rechnungen gehen im Supportzugang nicht“, Papier 6).
*/
describe('Abschluss im Supportzugang (N-S-2)', () => {
  let plattform: Konto;

  beforeAll(async () => {
    plattform = await plattformkonto('a11-plattform');
  }, 60_000);

  async function einblick(stufe: 'ansehen' | 'mitarbeiten') {
    const { data, error } = await chefin.client.from('support_freigaben').insert({
      company_id: A, gewaehrt_von: chefin.uid, grund: 'Abschluss klären', stufe,
      gilt_bis: new Date(Date.now() + 3_600_000).toISOString(),
    }).select('id').single();
    if (error) throw new Error(error.message);
    await einblickBeginnen(plattform, A, (data as { id: string }).id);
  }

  async function mitAusgabe() {
    const b = await baustelle();
    expect((await admin.from('material_orders').insert({
      id: crypto.randomUUID(), company_id: A, project_id: b.id, project_number: b.nummer, material_name: 'Rohr', quantity: 2,
      status: 'Erledigt', transaction_type: 'order', user_id: monteur.uid, user_name: 'M',
    })).error).toBeNull();
    return b;
  }

  it('mit „ansehen“ bleiben Lage und Abschluss abgewiesen', async () => {
    const b = await mitAusgabe();
    await einblick('ansehen');
    expect((await lage(b.id, plattform)).error?.code).toBe('42501');
    expect((await abschliessen(b.id, plattform)).error?.code).toBe('42501');
    expect((await admin.from('projects').select('status').eq('id', b.id).single()).data).toEqual({ status: 'Aktiv' });
  });

  it('mit „mitarbeiten“ gehen Lage und Abschluss an einer echten Baustelle — dieselben Zahlen wie die Spitze', async () => {
    const b = await mitAusgabe();
    await einblick('mitarbeiten');
    const { data, error } = await lage(b.id, plattform);
    expect(error).toBeNull();
    expect(data).toEqual((await lage(b.id)).data);
    expect(data).toMatchObject({ unverrechnetes_material: 1 });
    const fertig = await abschliessen(b.id, plattform);
    expect(fertig.error).toBeNull();
    expect((await admin.from('projects').select('status').eq('id', b.id).single()).data).toEqual({ status: 'Abgeschlossen' });
  });

  it('bleibt gleich: der direkte Aufruf von `ausgegebenes_material` bleibt dem Support verschlossen', async () => {
    const b = await mitAusgabe();
    await einblick('mitarbeiten');
    const { error } = await plattform.client.rpc('ausgegebenes_material', { p_baustelle: b.nummer });
    expect(error?.code).toBe('42501');
  });
});
