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
import { lagerPostenAnlegen } from '@/lib/db/pg/einkauf';

const A = 'neuanlage-kennung';
const B = 'neuanlage-kennung-b';
let chefin: Konto;
let fremd: Konto;
let kunde = '';

beforeAll(async () => {
  await betriebAnlegen(A);
  await betriebAnlegen(B);
  chefin = await konto(A, 'Geschäftsführung', 'nakchef');
  fremd = await konto(B, 'Geschäftsführung', 'nakfremd');
  const { data, error } = await admin.from('customers').insert({ company_id: A, name: 'Familie Huber' }).select('id').single();
  if (error) throw new Error(error.message);
  kunde = data.id as string;
  clientEinreichen(chefin.client);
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
