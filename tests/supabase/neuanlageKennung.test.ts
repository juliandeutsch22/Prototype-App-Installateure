/**
 * NEUANLAGE IM BÜRO: DIE KENNUNG KOMMT VOM GERÄT (Prüfung 24.12.2026,
 * Material, Fund 9).
 *
 * Kam die Antwort auf das Anlegen nicht an, bat die Maske um einen zweiten
 * Versuch, und derselbe Eintrag entstand zweimal. Jetzt trägt jedes geöffnete
 * Formular eine Kennung; der zweite Versuch trifft dieselbe Zeile und schreibt,
 * was inzwischen im Formular steht.
 *
 * GEGENPROBE (gesehen, am Code von vorher, der die Kennung nicht kennt):
 * überall zwei Zeilen, bei der Baustelle „duplicate key“.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { createCustomer, type NewCustomer } from '@/lib/db/pg/customers';
import { createProject, type NewProject } from '@/lib/db/pg/projects';
import { createWartung, type NewWartung } from '@/lib/db/pg/wartungen';
import { terminAnlegen } from '@/lib/db/pg/termine';
import { eingangAnlegen } from '@/lib/db/pg/auftragseingaenge';
import { grosshaendlerSpeichern, lagerPostenAnlegen } from '@/lib/db/pg/einkauf';
import { lieferantAnlegen } from '@/lib/db/pg/datanorm';
import { beteiligterAnlegen, liegenschaftAnlegen, topAnlegen } from '@/lib/db/pg/liegenschaften';
import { kontoAnlegen } from '@/lib/db/pg/konten';
import { dokumentHochladen } from '@/lib/db/pg/baustellenDokumente';
import { createVacation, type NewVacation } from '@/lib/db/pg/vacations';

const A = 'neuanlage-kennung';
const B = 'neuanlage-kennung-b';
let chefin: Konto;
let fremd: Konto;
let kunde = '';
let haus = '';
let baustelle = '';

beforeAll(async () => {
  await betriebAnlegen(A);
  await betriebAnlegen(B);
  chefin = await konto(A, 'Geschäftsführung', 'nakchef');
  fremd = await konto(B, 'Geschäftsführung', 'nakfremd');
  const { data, error } = await admin.from('customers').insert({ company_id: A, name: 'Familie Huber' }).select('id').single();
  if (error) throw new Error(error.message);
  kunde = data.id as string;
  // Ein zweiter Lauf auf demselben Stapel zählt sonst die Zeilen des ersten mit.
  for (const t of ['vacations', 'buchungskonten']) await admin.from(t).delete().eq('company_id', A);
  await admin.from('companies').update({ modules: { 'kunden.liegenschaften': true } }).eq('id', A);
  clientEinreichen(chefin.client);
  haus = await liegenschaftAnlegen(A, { bezeichnung: 'Haus', strasse: 'Weg 1', plz: '1010', ort: 'Wien', aktiv: true });
  baustelle = await createProject(A, { projectNumber: `NAKD-${nr}`, customerId: kunde, customerName: 'Familie Huber', status: 'Aktiv' } as NewProject);
}, 120_000);
afterAll(() => clientEinreichen(null));

const nr = Date.now().toString(36);
/** Je Weg: anlegen mit einem Text und einer Kennung; und wo der Text danach steht. */
const wege: [string, string, string, (text: string, id?: string) => Promise<string>][] = [
  ['Kunde', 'customers', 'notes', (t, id) =>
    createCustomer(A, { name: `Kunde ${nr}`, notes: t } as NewCustomer, id)],
  ['Baustelle', 'projects', 'description', (t, id) =>
    createProject(A, { projectNumber: `NAK-${nr}`, customerId: kunde, customerName: 'Familie Huber', status: 'Aktiv', description: t } as NewProject, id)],
  ['Wartung', 'wartungen', 'hinweis', (t, id) =>
    createWartung(A, { customerId: kunde, customerName: 'Familie Huber', anlage: 'Therme', intervallMonate: 12, faelligAm: '2027-06-01', aktiv: true, hinweis: t } as NewWartung, id)],
  ['Termin', 'termine', 'notiz', (t, id) =>
    terminAnlegen(A, { art: 'Kundentermin', datum: '2027-06-01', zeitVon: '', zeitBis: '', projectNumber: null, customerId: kunde, teilnehmer: [], notiz: t }, id)],
  ['Auftragseingang', 'auftragseingaenge', 'anliegen', (t, id) =>
    eingangAnlegen(A, { quelle: 'telefon', customerId: kunde, ort: 'Wien', anliegen: t, dringlichkeit: 'normal', wunschtermin: null, eingegangenAm: Date.now() }, id)],
  ['Posten fürs Lager', 'einkauf_posten', 'notiz', (t, id) =>
    lagerPostenAnlegen(A, { materialId: null, materialName: 'Rohr', menge: 3, einheit: 'm', supplierId: null, notiz: t, angelegtVonUid: chefin.uid, angelegtVonName: 'Chefin' }, id)],
  ['Großhändler (Einkaufsliste)', 'suppliers', 'contact_line', (t, id) =>
    grosshaendlerSpeichern(A, null, { name: `Holter ${nr}`, contactLine: t }, id)],
  ['Großhändler (Katalogimport)', 'suppliers', 'name', (t, id) => lieferantAnlegen(A, t, undefined, id)],
  ['Liegenschaft', 'liegenschaften', 'notiz', (t, id) =>
    liegenschaftAnlegen(A, { bezeichnung: `WHA ${nr}`, strasse: 'Weg 2', plz: '1010', ort: 'Wien', notiz: t, aktiv: true }, id)],
  // Eine Bezeichnung je Liegenschaft: bisher hieß der zweite Versuch „gibt es schon“.
  ['Top', 'liegenschaft_tops', 'notiz', (t, id) => topAnlegen(A, haus, { bezeichnung: id ? `Top ${id}` : 'Top', notiz: t, aktiv: true }, id)],
  ['Beteiligte', 'liegenschaft_beteiligte', 'name', (t, id) => beteiligterAnlegen(A, haus, { rolle: 'nutzer', name: t }, id)],
];

describe.each(wege)('%s', (_name, tabelle, feld, anlegen) => {
  const zeilen = async (texte: string[]) => {
    const { data, error } = await admin.from(tabelle).select(`id, ${feld}`).eq('company_id', A).in(feld, texte);
    if (error) throw new Error(error.message);
    return (data as unknown as Record<string, string>[]).map((z) => [z.id, z[feld]]);
  };

  it('ein zweiter Versuch mit derselben Kennung trifft dieselbe Zeile — mit dem, was jetzt im Formular steht', async () => {
    const id = randomUUID();
    const [eins, zwei] = [`erster ${id}`, `zweiter ${id}`];
    expect(await anlegen(eins, id)).toBe(id);
    expect(await anlegen(eins, id)).toBe(id);
    expect(await zeilen([eins, zwei])).toEqual([[id, eins]]);
    expect(await anlegen(zwei, id)).toBe(id);
    expect(await zeilen([eins, zwei])).toEqual([[id, zwei]]);
  });

  it('bleibt gleich: ein anderer Betrieb trifft mit derselben Kennung nichts', async () => {
    const { data } = await admin.from(tabelle).select('id').eq('company_id', A).limit(1).single();
    const id = (data as { id: string }).id;
    const vorher = (await admin.from(tabelle).select('*').eq('id', id).single()).data;
    const { error, count } = await fremd.client.from(tabelle).update({ [feld]: 'fremd' }, { count: 'exact' }).eq('id', id);
    expect(error !== null || count === 0).toBe(true);
    expect((await admin.from(tabelle).select('*').eq('id', id).single()).data).toEqual(vorher);
  });
});

it('bleibt gleich: ohne Kennung legt jeder Aufruf einen neuen Eintrag an', async () => {
  const termin = wege[3][3];
  const [a, b] = [await termin('ohne'), await termin('ohne')];
  expect(a).not.toBe(b);
});

/*
  EIN KONTO JE ZWECK UND SATZ: doppelt entstehen konnte es nie. Aber nach einer
  verlorenen Antwort hieß jeder weitere Versuch „duplicate key“, und die übrigen
  Konten der Seite ließen sich nicht mehr speichern.
*/
it('Buchungskonto: der zweite Versuch geht durch und trägt die Nummer von jetzt', async () => {
  const id = randomUUID();
  await kontoAnlegen(A, { zweck: 'bank', ustSatz: null, konto: '2800', steuercode: null }, undefined, id);
  await kontoAnlegen(A, { zweck: 'bank', ustSatz: null, konto: '2801', steuercode: null }, undefined, id);
  const { data } = await admin.from('buchungskonten').select('id, konto').eq('company_id', A).eq('zweck', 'bank');
  expect(data).toEqual([{ id, konto: '2801' }]);
});

describe('Dokument an der Baustelle', () => {
  const plan = () => new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])], 'Plan.pdf', { type: 'application/pdf' });
  const zeilen = async () => (await admin.from('project_documents').select('id, pfad, nur_buero').eq('project_id', baustelle)).data!;
  const dateien = async () =>
    (await admin.storage.from('baustellendokumente').list(`baustellen/${A}/${baustelle}`)).data!.map((d) => d.name).sort();
  afterAll(async () => {
    const pfade = (await zeilen()).map((z) => z.pfad as string);
    if (pfade.length) await admin.storage.from('baustellendokumente').remove(pfade);
  });

  it('derselbe Plan noch einmal: eine Zeile, eine Datei — „nur fürs Büro“ gilt, wie es jetzt gewählt ist', async () => {
    const id = randomUUID();
    await dokumentHochladen(A, baustelle, plan(), 'Chefin', false, id);
    const zweiter = await dokumentHochladen(A, baustelle, plan(), 'Chefin', true, id);
    expect(zweiter).toMatchObject({ id, nurBuero: true });
    expect(await zeilen()).toEqual([{ id, pfad: zweiter.pfad, nur_buero: true }]);
    expect(await dateien()).toEqual([`${id}.pdf`]);
  });

  it('kam nur die Datei an, nicht die Zeile: der zweite Versuch trägt sie nach', async () => {
    const id = randomUUID();
    const { error } = await chefin.client.storage.from('baustellendokumente')
      .upload(`baustellen/${A}/${baustelle}/${id}.pdf`, plan(), { contentType: 'application/pdf' });
    expect(error).toBeNull();
    await dokumentHochladen(A, baustelle, plan(), 'Chefin', false, id);
    expect((await zeilen()).map((z) => z.id)).toContain(id);
  });

  /*
    Ohne Antwort auf die Zeile ist offen, ob sie steht. Bis 24.12.2026 nahm die
    App die Datei dann weg — und der Plan in der Liste ließ sich nie öffnen.
  */
  it('bleibt die Antwort auf die Zeile aus, bleibt die Datei liegen; bei einer Absage geht sie mit (bleibt gleich)', async () => {
    const mitFehler = (message: string) => ({
      storage: chefin.client.storage,
      from: () => ({ upsert: () => ({ select: async () => ({ data: null, error: { message } }) }) }),
    }) as unknown as typeof chefin.client;
    try {
      for (const [message, liegt] of [['TypeError: Failed to fetch', true], ['new row violates row-level security policy', false]] as const) {
        const id = randomUUID();
        clientEinreichen(mitFehler(message));
        await expect(dokumentHochladen(A, baustelle, plan(), 'Chefin', false, id)).rejects.toThrow(message);
        expect((await dateien()).includes(`${id}.pdf`)).toBe(liegt);
      }
    } finally {
      clientEinreichen(chefin.client);
    }
  });

  it('bleibt gleich: ohne Kennung ist jedes Hochladen ein eigenes Dokument', async () => {
    const vorher = (await zeilen()).length;
    await dokumentHochladen(A, baustelle, plan(), 'Chefin');
    await dokumentHochladen(A, baustelle, plan(), 'Chefin');
    expect(await zeilen()).toHaveLength(vorher + 2);
  });
});

/*
  URLAUB: Zeitraum und Umfang eines eingereichten Antrags sind fest
  (20261224008000). Der zweite Versuch ändert ihn deshalb nicht, sondern
  erkennt ihn — oder sagt, was schon eingereicht ist.
*/
describe('Urlaub und Zeitausgleich', () => {
  const antrag = (von: string, bis: string, rest: Partial<NewVacation> = {}): NewVacation => ({
    userId: chefin.uid, userName: 'Chefin', von, bis, tage: 5, status: 'Beantragt', art: 'Urlaub', notiz: '', ...rest,
  });
  const zeilen = async (von: string) =>
    (await admin.from('vacations').select('id, von, bis, notiz').eq('company_id', A).gte('von', von).lte('von', `${von.slice(0, 7)}-28`)).data!;

  it('derselbe Antrag noch einmal: einer, mit der Notiz von jetzt', async () => {
    const id = randomUUID();
    await createVacation(A, antrag('2027-03-01', '2027-03-05'), id);
    expect(await createVacation(A, antrag('2027-03-01', '2027-03-05', { notiz: 'Skikurs' }), id)).toBe(id);
    expect(await zeilen('2027-03-01')).toEqual([{ id, von: '2027-03-01', bis: '2027-03-05', notiz: 'Skikurs' }]);
  });

  it('ebenso ein stundenweiser Zeitausgleich', async () => {
    const id = randomUUID();
    const za = antrag('2027-04-06', '2027-04-06', { art: 'Zeitausgleich', tage: 1, zaVon: '13:00', zaBis: '15:00', zaStunden: 2, saldoBeiAntrag: null });
    await createVacation(A, za, id);
    await createVacation(A, za, id);
    expect(await zeilen('2027-04-06')).toHaveLength(1);
  });

  it('inzwischen ein anderer Zeitraum im Formular: der erste Antrag bleibt, und es steht da, welcher', async () => {
    const id = randomUUID();
    await createVacation(A, antrag('2027-05-03', '2027-05-07'), id);
    await expect(createVacation(A, antrag('2027-05-10', '2027-05-14'), id)).rejects.toMatchObject({
      code: 'SL409', message: expect.stringMatching(/03\.05\.2027 – 07\.05\.2027.*schon eingereicht/),
    });
    expect((await zeilen('2027-05-03')).map((z) => z.von)).toEqual(['2027-05-03']);
  });

  it('bleibt gleich: ohne Kennung ist jeder Antrag ein eigener', async () => {
    await createVacation(A, antrag('2027-06-07', '2027-06-08'));
    await createVacation(A, antrag('2027-06-09', '2027-06-10'));
    expect(await zeilen('2027-06-07')).toHaveLength(2);
  });
});
