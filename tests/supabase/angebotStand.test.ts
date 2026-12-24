/**
 * Zwei bearbeiten denselben Angebotsentwurf (Dezember 2026, G3) — gegen eine
 * echte Datenbank. Ohne `20261224019000_angebot_stand.sql` ersetzt der zweite
 * die Positionen des ersten, ohne dass es jemand merkt.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { betriebAnlegen, konto, type Konto } from './helfer';
import { createQuote, getQuote, updateQuote } from '@/lib/db/pg/quotes';
import { clientEinreichen } from '@/lib/db/pg/kern';

const BETRIEB = 'angebot-stand-g3';
let anna: Konto;
let bernd: Konto;
let lauf = 0;

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  anna = await konto(BETRIEB, 'Geschäftsführung', 'g3anna');
  bernd = await konto(BETRIEB, 'Geschäftsführung', 'g3bernd');
}, 120_000);
afterAll(() => clientEinreichen(null));

const position = (label: string, netto: number) => ({ label, qty: 1, unit: 'Stk', unitPrice: netto, netto });
const summe = (netto: number) => ({ subtotalNetto: netto, totalNetto: netto, totalVat: netto * 0.2, totalBrutto: netto * 1.2 });

async function entwurf(): Promise<string> {
  lauf += 1;
  clientEinreichen(anna.client);
  return createQuote(BETRIEB, {
    quoteNumber: `AN-2099-${1000 + lauf}`, customerName: 'Familie Huber', address: 'Gartengasse 4, 8200 Gleisdorf',
    quoteDate: '2099-03-01', validUntil: '2099-03-31', status: 'Entwurf', vatRate: 0.2, kalkulierteStunden: 0,
    positions: [position('Boiler', 1000)], ...summe(1000),
  });
}
const lesen = async (id: string) => (await getQuote(BETRIEB, id))!;

describe('Angebotsentwurf: wer auf überholtem Stand speichert, wird gefragt (G3)', () => {
  it('der zweite überschreibt die Positionen des ersten nicht still', async () => {
    const id = await entwurf();
    const vorher = await lesen(id);
    await updateQuote(id, { positions: [position('Boiler', 1000), position('Pumpe', 300)], ...summe(1300), stand: vorher.updatedAt });
    clientEinreichen(bernd.client);
    await expect(updateQuote(id, { positions: [position('Boiler', 900)], ...summe(900), stand: vorher.updatedAt }))
      .rejects.toMatchObject({ code: 'SL409', message: expect.stringMatching(/inzwischen anderswo geändert/) });
    expect((await lesen(id)).positions.map((p) => p.label)).toEqual(['Boiler', 'Pumpe']);
    // Mit dem neuen Stand — bewusst — geht es.
    await updateQuote(id, { positions: [position('Boiler', 900)], ...summe(900), stand: (await lesen(id)).updatedAt });
    expect((await lesen(id)).totalNetto).toBe(900);
  });

  it('auch wenn beide im selben Augenblick speichern: genau einer kommt durch', async () => {
    const id = await entwurf();
    const stand = (await lesen(id)).updatedAt;
    const speichern = (k: Konto, notes: string) => k.client.rpc('angebot_speichern', {
      p_id: id, p_kopf: { notes }, p_positionen: null, p_stand: new Date(stand!).toISOString(),
    });
    const antworten = await Promise.all([speichern(anna, 'A'), speichern(bernd, 'B')]);
    expect(antworten.map((a) => a.error?.code ?? 'ok').sort()).toEqual(['SL409', 'ok']);
  });

  it('gleich geblieben: ohne Stand (ältere App, Statuswechsel) speichert es wie bisher, ein versendetes nennt seinen Grund', async () => {
    const id = await entwurf();
    const alt = (await lesen(id)).updatedAt;
    await updateQuote(id, { notes: 'eins' });
    const { error } = await anna.client.rpc('angebot_speichern', { p_id: id, p_kopf: { notes: 'zwei' }, p_positionen: null });
    expect(error).toBeNull();
    expect((await lesen(id)).notes).toBe('zwei');
    await updateQuote(id, { status: 'Versendet' });
    await expect(updateQuote(id, { notes: 'drei', stand: alt })).rejects.toThrow(/Nur ein Entwurf lässt sich ändern/);
  });
});
