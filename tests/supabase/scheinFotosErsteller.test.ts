/**
 * DIE FOTODATEIEN FOLGEN DEM SCHEIN (Durchsicht 23.11.2026, S-7 und N-S-3) —
 * gegen den echten Speicher, an der App vorbei.
 *
 * GEGENPROBE: ohne `20261225010000_scheinfotos_ersteller.sql` legt, ersetzt
 * und löscht die Buchhaltung am fremden Entwurf, und am unterschriebenen
 * Schein liegt nachher eine Datei mehr. Die Fälle „bleibt gleich“ und „kommt
 * noch an“ sind in beiden Fassungen grün.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';
import { supabaseSender } from '@/lib/sync/supabaseSender';
import type { Sendung } from '@/lib/sync/ausgangsfach';

const BETRIEB = 'foto-ersteller';
let monteur: Konto;
let kollege: Konto;
let buchhaltung: Konto;
let chefin: Konto;

const eimer = (k: Konto) => k.client.storage.from('scheinfotos');
const bild = (inhalt: string) => new Blob([inhalt], { type: 'image/jpeg' });
const alsBild = { contentType: 'image/jpeg' };
const pfadIn = (schein: string) => `scheine/${BETRIEB}/${schein}/${crypto.randomUUID()}.jpg`;

/** Was wirklich im Eimer liegt — mit dem Dienstschlüssel, an jeder Regel vorbei. */
async function inhalt(pfad: string): Promise<string | null> {
  const { data } = await admin.storage.from('scheinfotos').download(pfad);
  return data ? data.text() : null;
}

/** Ein Entwurf des Monteurs, der `pfade` verzeichnet — ob die Dateien schon da sind, ist seine Sache nicht. */
async function entwurf(pfade: string[] = [], id: string = crypto.randomUUID()): Promise<string> {
  const { error } = await monteur.client.from('work_sheets').insert({
    id, company_id: BETRIEB, project_number: 'FE-1', customer_name: 'Familie Bild', datum: '2026-12-01',
    status: 'Entwurf', abrechnung: 'Regie', erstellt_von_uid: monteur.uid, erstellt_von_name: 'Monteur',
  });
  if (error) throw error;
  for (const [position, pfad] of pfade.entries()) {
    const z = await monteur.client.from('work_sheet_photos').insert({
      company_id: BETRIEB, work_sheet_id: id, pfad, hash: 'a'.repeat(64), bytes: 4,
      geraet_zeit: new Date().toISOString(), position,
    });
    if (z.error) throw z.error;
  }
  return id;
}

async function unterschreiben(id: string) {
  const u = { name: 'Unterschrift', bild: 'data:image/png;base64,AAA', geraetZeit: 1776000000000 };
  const { error } = await monteur.client.from('work_sheets').update({
    status: 'Unterschrieben', unterschrieben_am: new Date().toISOString(), unterschrift_monteur: u, unterschrift_kunde: u,
  }).eq('id', id);
  if (error) throw error;
}

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'fe-monteur');
  kollege = await konto(BETRIEB, 'Mitarbeiter', 'fe-kollege');
  buchhaltung = await konto(BETRIEB, 'Buchhaltung', 'fe-buch');
  chefin = await konto(BETRIEB, 'Geschäftsführung', 'fe-chefin');
}, 180_000);

describe('Am Entwurf', () => {
  it('wer ihn nicht schreiben darf, legt nichts dazu, ersetzt nichts und löscht nichts', async () => {
    const id = await entwurf();
    const pfad = pfadIn(id);
    expect((await eimer(monteur).upload(pfad, bild('echt'), alsBild)).error).toBeNull();
    for (const wer of [kollege, buchhaltung]) {
      const neu = pfadIn(id);
      expect((await eimer(wer).upload(neu, bild('fremd'), alsBild)).error).not.toBeNull();
      expect(await inhalt(neu)).toBeNull();
      expect((await eimer(wer).upload(pfad, bild('anders'), { ...alsBild, upsert: true })).error).not.toBeNull();
      await eimer(wer).remove([pfad]);
      expect(await inhalt(pfad)).toBe('echt');
    }
  }, 60_000);

  it('bleibt gleich: wer ihn schrieb und die Leitung legen dazu, ersetzen und löschen; das Büro sieht das Bild', async () => {
    const id = await entwurf();
    for (const wer of [monteur, chefin]) {
      const pfad = pfadIn(id);
      expect((await eimer(wer).upload(pfad, bild('eins'), alsBild)).error).toBeNull();
      expect((await eimer(wer).upload(pfad, bild('zwei'), { ...alsBild, upsert: true })).error).toBeNull();
      expect(await (await eimer(buchhaltung).download(pfad)).data?.text()).toBe('zwei');
      await eimer(wer).remove([pfad]);
      expect(await inhalt(pfad)).toBeNull();
    }
  }, 60_000);

  it('bleibt gleich: die Fotos gehen hoch, bevor es den Schein gibt', async () => {
    const id = crypto.randomUUID();
    const pfad = pfadIn(id);
    expect((await eimer(monteur).upload(pfad, bild('vorher'), alsBild)).error).toBeNull();
    await entwurf([pfad], id);
    // Und die Wiederholung nach einer verlorenen Antwort.
    expect((await eimer(monteur).upload(pfad, bild('vorher'), { ...alsBild, upsert: true })).error).toBeNull();
  }, 60_000);
});

describe('Am unterschriebenen Schein', () => {
  it('nimmt der Ordner nichts Fremdes mehr auf — von niemandem, und nichts wird ersetzt', async () => {
    const id = crypto.randomUUID();
    const pfad = pfadIn(id);
    await entwurf([pfad], id);
    await eimer(monteur).upload(pfad, bild('beleg'), alsBild);
    await unterschreiben(id);
    for (const wer of [monteur, kollege, buchhaltung, chefin]) {
      const neu = pfadIn(id);
      expect((await eimer(wer).upload(neu, bild('untergeschoben'), alsBild)).error).not.toBeNull();
      expect(await inhalt(neu)).toBeNull();
      await eimer(wer).upload(pfad, bild('anders'), { ...alsBild, upsert: true });
      await eimer(wer).remove([pfad]);
    }
    expect(await inhalt(pfad)).toBe('beleg');
  }, 60_000);

  // Ohne Empfang hat jedes Foto seine eigene Reihe und kann also nach der Unterschrift ankommen.
  it('ein verzeichnetes Foto, das erst nach der Unterschrift Empfang hat, kommt noch an', async () => {
    const id = crypto.randomUUID();
    const pfad = pfadIn(id);
    await entwurf([pfad], id);
    await unterschreiben(id);
    // Ein Kollege darf auch diese Lücke nicht füllen.
    expect((await eimer(kollege).upload(pfad, bild('fremd'), alsBild)).error).not.toBeNull();
    const spaet: Sendung = {
      tabelle: 'work_sheet_photos', art: 'hochladen', zeile: pfad, versuche: 0, angelegt: Date.now(),
      daten: { eimer: 'scheinfotos', pfad, inhalt: await bild('spät').arrayBuffer(), inhaltsart: 'image/jpeg', schein: id },
    };
    expect(await supabaseSender(monteur.client)(spaet)).toEqual({ art: 'ok' });
    expect(await inhalt(pfad)).toBe('spät');
    // Ging nur die Antwort verloren, sendet das Fach dasselbe Bild noch einmal: kein „nicht übernommen“.
    expect(await supabaseSender(monteur.client)(spaet)).toEqual({ art: 'ok' });
    expect(await inhalt(pfad)).toBe('spät');
  }, 60_000);

  it('ein vor der Unterschrift herausgenommenes Foto ist kein Verlust — eines am fremden Entwurf wird weiter gemeldet', async () => {
    const senden = async (wer: Konto, schein: string) => {
      const pfad = pfadIn(schein);
      const ergebnis = await supabaseSender(wer.client)({
        tabelle: 'work_sheet_photos', art: 'hochladen', zeile: pfad, versuche: 0, angelegt: Date.now(),
        daten: { eimer: 'scheinfotos', pfad, inhalt: await bild('x').arrayBuffer(), inhaltsart: 'image/jpeg', schein },
      } as Sendung);
      return { art: ergebnis.art, da: await inhalt(pfad) };
    };
    const fertig = await entwurf();
    await unterschreiben(fertig);
    expect(await senden(monteur, fertig)).toEqual({ art: 'ok', da: null });
    expect(await senden(kollege, await entwurf())).toEqual({ art: 'abgelehnt', da: null });
  }, 60_000);
});
