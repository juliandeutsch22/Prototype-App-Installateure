/**
 * Was die Kanzlei schon hat (Durchsicht 23.11.2026, G-9): Vermerk, Nachträge,
 * Rechte. Ohne `20261227080000_export_uebergaben.sql` gibt es nichts davon,
 * und eine Zahlung aus einem übergebenen Monat verschwindet spurlos.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { rechnungAusgestellt } from './rechnungFuerPruefung';
import { createZahlung, deleteZahlung, guthabenUmbuchen, listZahlungen } from '@/lib/db/pg/zahlungen';
import { exportStandLaden, exportUebergeben, exportUebergabeZuruecknehmen, zahlungsstapelMitTag } from '@/lib/db/pg/exportUebergaben';
import { clientEinreichen } from '@/lib/db/pg/kern';

const LAUF = crypto.randomUUID().slice(0, 6);
const BETRIEB = `export-${LAUF}`;
const FREMD = `export-fremd-${LAUF}`;
const heute = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date());
const JAHR = Number(heute.slice(0, 4)) - 1;
const VON = `${JAHR}-09-01`;
const BIS = `${JAHR}-09-30`;

let chefin: Konto;
let buch: Konto;
let fremd: Konto;

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  await betriebAnlegen(FREMD);
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'expchef');
  buch = await konto(BETRIEB, 'Buchhaltung', 'expbuch');
  fremd = await konto(FREMD, 'Geschäftsführung', 'expfremd');
  clientEinreichen(buch.client);
}, 120_000);
afterAll(() => clientEinreichen(null));

const neueRechnung = async (tag = VON) => (await rechnungAusgestellt(BETRIEB, {
  projectNumber: `B-${crypto.randomUUID().slice(0, 6)}`, customerName: 'Familie Huber', address: 'Hauptplatz 1, 8200 Gleisdorf',
  invoiceDate: tag, leistungVon: tag, leistungBis: tag, dueDate: tag, subtotalNetto: 1000, totalNetto: 1000, totalVat: 200,
  totalBrutto: 1200, vatRate: 0.2, paymentStatus: 'Offen',
  positions: [{ label: 'Leistung', qty: 1, unit: 'Pauschale', unitPrice: 1000, netto: 1000 }],
})).id;
const zahle = async (invoiceId: string, betrag: number, datum: string) => {
  await createZahlung(BETRIEB, { invoiceId, datum, betrag, art: 'Überweisung', erfasstVonName: 'Buchhaltung' });
  return (await listZahlungen(BETRIEB, invoiceId)).find((z) => z.betrag === betrag && z.datum === datum)!.id;
};
const imZeitraum = async (von = VON, bis = BIS) =>
  ((await admin.from('zahlungseingaenge').select('betrag').eq('company_id', BETRIEB).gte('datum', von).lte('datum', bis).throwOnError()).data ?? []) as { betrag: number }[];
const zahlungenUebergeben = async (von = VON, bis = BIS) =>
  exportUebergeben({ dateien: { zahlungen: [] }, von, bis, zahlungen: await imZeitraum(von, bis) });

describe('Vermerken', () => {
  it('hält Datei, Zeitraum und Person fest — einmal je Zeitraum', async () => {
    await exportUebergeben({ dateien: { ausgangsbuch: [], buchungen: [] }, von: `${JAHR}-01-01`, bis: `${JAHR}-01-31`, zahlungen: null });
    const { uebergaben } = await exportStandLaden(BETRIEB);
    expect(uebergaben.filter((u) => u.von === `${JAHR}-01-01`).map((u) => u.art).sort()).toEqual(['ausgangsbuch', 'buchungen']);
    expect(uebergaben[0]).toMatchObject({ uebergebenVon: buch.uid, uebergebenVonName: expect.any(String) });
    await expect(exportUebergeben({ dateien: { buchungen: [] }, von: `${JAHR}-01-01`, bis: `${JAHR}-01-31`, zahlungen: null }))
      .rejects.toThrow(/schon als übergeben vermerkt/);
  });

  it('nicht für einen laufenden Zeitraum, nicht ohne Datei', async () => {
    await expect(exportUebergeben({ dateien: { buchungen: [] }, von: VON, bis: heute, zahlungen: null })).rejects.toThrow(/läuft noch/);
    await expect(exportUebergeben({ dateien: {}, von: VON, bis: BIS, zahlungen: null })).rejects.toThrow(/welche Dateien/);
  });

  it('passt der Export nicht mehr zum Bestand, wird nichts vermerkt', async () => {
    const id = await neueRechnung(`${JAHR}-02-01`);
    const stand = await imZeitraum(`${JAHR}-02-01`, `${JAHR}-02-28`);
    await zahle(id, 100, `${JAHR}-02-10`);
    await expect(exportUebergeben({ dateien: { buchungen: [], zahlungen: [] }, von: `${JAHR}-02-01`, bis: `${JAHR}-02-28`, zahlungen: stand }))
      .rejects.toThrow(/bei den Zahlungen etwas geändert/);
    // Die Rechnung ist nicht storniert — ihre Gegenbuchung stand in keiner Datei.
    await expect(exportUebergeben({ dateien: { buchungen: [id] }, von: `${JAHR}-02-01`, bis: `${JAHR}-02-28`, zahlungen: null }))
      .rejects.toThrow(/bei den Storni etwas geändert/);
    expect((await exportStandLaden(BETRIEB)).uebergaben.filter((u) => u.von === `${JAHR}-02-01`)).toEqual([]);
  });
});

describe('Nachträge', () => {
  it('erfassen, löschen und umbuchen in einem übergebenen Zeitraum; der nächste Vermerk nimmt sie mit', async () => {
    const id = await neueRechnung();
    const alt = await zahle(id, 300, `${JAHR}-09-12`);
    await zahlungenUebergeben();
    expect((await zahlungsstapelMitTag(BETRIEB, `${JAHR}-09-12`))?.von).toBe(VON);
    expect(await zahlungsstapelMitTag(BETRIEB, `${JAHR}-10-01`)).toBeNull();

    await expect(deleteZahlung(alt)).rejects.toThrow(/schon an die Kanzlei übergeben — bitte einen Grund/);
    expect(await listZahlungen(BETRIEB, id)).toHaveLength(1);
    await deleteZahlung(alt, 'Doppelt erfasst');
    await zahle(id, 80, `${JAHR}-09-28`);
    const offen = (await exportStandLaden(BETRIEB)).nachtraege;
    expect(offen.map((n) => [n.vorgang, n.alt?.betrag ?? null, n.neu?.betrag ?? null, n.grund ?? null, n.uebergabeId ?? null, n.erfasstVon]))
      .toEqual([['geloescht', 300, null, 'Doppelt erfasst', null, buch.uid], ['erfasst', null, 80, null, null, buch.uid]]);

    await zahlungenUebergeben(`${JAHR}-10-01`, `${JAHR}-10-31`);
    const stand = await exportStandLaden(BETRIEB);
    const oktober = stand.uebergaben.find((u) => u.von === `${JAHR}-10-01`)!;
    expect(stand.nachtraege.every((n) => n.uebergabeId === oktober.id)).toBe(true);

    // Zurückgenommen: die Kanzlei hat sie doch nicht — sie sind wieder offen.
    await expect(exportUebergabeZuruecknehmen(oktober.id, ' ')).rejects.toThrow(/Grund/);
    await exportUebergabeZuruecknehmen(oktober.id, 'Falscher Monat');
    const danach = await exportStandLaden(BETRIEB);
    expect(danach.uebergaben.some((u) => u.id === oktober.id)).toBe(false);
    expect(danach.nachtraege.every((n) => !n.uebergabeId)).toBe(true);
    // Die Zeile bleibt, mit Grund und Person; der Zeitraum lässt sich neu vermerken.
    expect((await admin.from('export_uebergaben').select('zurueckgenommen_grund, zurueckgenommen_von').eq('id', oktober.id).single()).data)
      .toEqual({ zurueckgenommen_grund: 'Falscher Monat', zurueckgenommen_von: buch.uid });
    await zahlungenUebergeben(`${JAHR}-10-01`, `${JAHR}-10-31`);
  });

  it('eine ältere App-Fassung löscht direkt: das geht weiter und steht ohne Grund da', async () => {
    const id = await neueRechnung();
    const z = await zahle(id, 55, `${JAHR}-09-15`);
    const { error } = await buch.client.from('zahlungseingaenge').delete().eq('id', z);
    expect(error).toBeNull();
    const zeilen = (await exportStandLaden(BETRIEB)).nachtraege.filter((n) => n.invoiceId === id);
    expect(zeilen.map((n) => [n.vorgang, n.grund ?? null])).toEqual([['erfasst', null], ['geloescht', null]]);
  });

  it('bleibt gleich: außerhalb eines Vermerks löscht man ohne Grund, und nichts entsteht', async () => {
    const id = await neueRechnung(`${JAHR}-11-01`);
    const z = await zahle(id, 120, `${JAHR}-11-12`);
    await deleteZahlung(z);
    expect(await listZahlungen(BETRIEB, id)).toEqual([]);
    expect((await exportStandLaden(BETRIEB)).nachtraege.filter((n) => n.invoiceId === id)).toEqual([]);
    expect((await admin.from('invoices').select('payment_status, bezahlt_betrag').eq('id', id).single()).data)
      .toMatchObject({ bezahlt_betrag: 0 });
  });

  it('bleibt gleich: eine Umbuchung fällt weiter ganz oder gar nicht', async () => {
    const quelle = await neueRechnung(`${JAHR}-11-02`);
    const ziel = await neueRechnung(`${JAHR}-11-02`);
    await zahle(quelle, 1300, `${JAHR}-11-12`);
    await guthabenUmbuchen(quelle, ziel, 100, crypto.randomUUID());
    const [haelfte] = await listZahlungen(BETRIEB, ziel);
    await deleteZahlung(haelfte.id);
    expect(await listZahlungen(BETRIEB, ziel)).toEqual([]);
    expect((await listZahlungen(BETRIEB, quelle)).map((x) => x.betrag)).toEqual([1300]);
  });
});

describe('Rechte und Mandantentrennung', () => {
  it('fremder Betrieb und Mitarbeiter sehen und schreiben nichts; niemand schreibt an den Funktionen vorbei', async () => {
    const monteur = await konto(BETRIEB, 'Mitarbeiter', 'expmont');
    const eine = (await admin.from('export_uebergaben').select('id').eq('company_id', BETRIEB).is('zurueckgenommen_am', null).limit(1).single()).data!.id as string;
    for (const k of [fremd, monteur]) {
      expect((await k.client.from('export_uebergaben').select('id').eq('company_id', BETRIEB)).data).toEqual([]);
      expect((await k.client.from('export_nachtraege').select('id').eq('company_id', BETRIEB)).data).toEqual([]);
    }
    expect((await monteur.client.rpc('export_uebergeben', { p_dateien: { buchungen: [] }, p_von: `${JAHR}-03-01`, p_bis: `${JAHR}-03-31`, p_zahlungen: null, p_zahlungen_summe: null })).error?.code).toBe('42501');
    expect((await fremd.client.rpc('export_uebergabe_zuruecknehmen', { p_uebergabe: eine, p_grund: 'x' })).error?.code).toBe('P0002');
    const id = await neueRechnung(`${JAHR}-11-03`);
    const z = await zahle(id, 40, `${JAHR}-11-13`);
    expect((await fremd.client.rpc('zahlung_loeschen', { p_zahlung: z })).error?.code).toBe('P0002');
    expect((await monteur.client.rpc('zahlung_loeschen', { p_zahlung: z })).error?.code).toBe('42501');
    for (const tabelle of ['export_uebergaben', 'export_nachtraege']) {
      expect((await chefin.client.from(tabelle).delete().eq('company_id', BETRIEB)).error?.code).toBe('42501');
    }
  }, 60_000);

  it('die Datenauskunft nennt Übergaben und Nachträge der Person und die Nachträge an der Rechnung', async () => {
    const { data, error } = await chefin.client.rpc('person_auskunft', { p_art: 'mitarbeiter', p_id: buch.uid });
    expect(error).toBeNull();
    const text = JSON.stringify(data);
    expect(text).toMatch(/"exporte_uebergeben": ?[1-9]/);
    expect(text).toMatch(/"export_nachtraege": ?[1-9]/);
  });
});
