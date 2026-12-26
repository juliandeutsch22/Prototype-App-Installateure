/**
 * „ZULETZT ANGEFORDERT“ ÜBER ALLE EIGENEN (Grenze 44, Durchsicht 23.11.2026) —
 * `zuletzt_angefordert` aus `supabase/migrations/20270301020000_zuletzt_angefordert.sql`.
 *
 * Gegenprobe steht im Lauf: die alte Regel über die hundert jüngsten findet
 * die Artikel der älteren Baustelle nicht. „Bleibt gleich“: über alle eigenen
 * gerechnet ist es dieselbe Regel (`tests/faelle/zuletztAngefordert.ts`).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { admin, betriebAnlegen, einblickBeginnen, konto, plattformkonto, type Konto } from './helfer';
import { inPortionen } from './portionen';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { zuletztAngefordert } from '@/lib/db/pg/materialOrders';
import { zuletztAngefordert as alteRegel } from '../faelle/zuletztAngefordert';
import type { MaterialOrder } from '@/types';

const B = 'zuletzt-p29';
const STUNDE = 36e5;
const jetzt = Date.now();
let monteur: Konto;
let kollege: Konto;
let chef: Konto;
const artikel: string[] = [];
let eigene: MaterialOrder[] = [];

beforeAll(async () => {
  await betriebAnlegen(B);
  monteur = await konto(B, 'Mitarbeiter', 'za-mon');
  kollege = await konto(B, 'Mitarbeiter', 'za-kol');
  chef = await konto(B, 'Geschäftsführung', 'za-chef');
  const { data, error } = await admin.from('materials')
    .insert(Array.from({ length: 12 }, (_, i) => ({ company_id: B, name: `Artikel ${i}`, category: 'Test', unit: 'Stk' }))).select('id, name');
  if (error) throw error;
  artikel.push(...(data as { id: string; name: string }[]).sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true })).map((m) => m.id));
  const zeile = (k: Konto, i: number, mehr: Record<string, unknown>) => ({
    id: crypto.randomUUID(), company_id: B, user_id: k.uid, user_name: 'Max', material_id: artikel[i], material_name: `Artikel ${i}`, quantity: i + 1,
    status: 'Offen', transaction_type: 'order', project_number: null, ...mehr,
  });
  const vor = (stunden: number) => new Date(jetzt - stunden * STUNDE).toISOString();
  const zeilen = [
    // Die ältere Baustelle: drei Artikel, einer davon zweimal — vor vielen Monaten.
    zeile(monteur, 0, { project_number: 'ALT-1', quantity: 99, created_at: vor(6001) }),
    zeile(monteur, 0, { project_number: 'ALT-1', quantity: 7, created_at: vor(6000) }),
    zeile(monteur, 1, { project_number: 'ALT-1', created_at: vor(6002) }),
    zeile(monteur, 2, { project_number: 'ALT-1', created_at: vor(6003) }),
    // Danach 150 andere: die hundert jüngsten reichen nicht mehr zurück.
    ...Array.from({ length: 150 }, (_, i) => zeile(monteur, 3 + (i % 7), { project_number: 'NEU-1', created_at: vor(i + 1) })),
    // Eine Retoure und eine frei getippte zählen nicht.
    zeile(monteur, 10, { transaction_type: 'return', condition: 'unbenutzt', project_number: 'ALT-1', created_at: vor(5000) }),
    zeile(monteur, 10, { material_id: null, material_name: 'frei getippt', project_number: 'ALT-1', created_at: vor(5001) }),
    // Der Kollege auf derselben Baustelle, eben erst.
    zeile(kollege, 11, { project_number: 'ALT-1', created_at: vor(0.5) }),
    zeile(kollege, 11, { project_number: 'NUR-KOLLEGE', created_at: vor(0.4) }),
  ];
  await inPortionen('material_orders', zeilen);
  const { data: da, error: e2 } = await admin.from('material_orders').select('*').eq('user_id', monteur.uid);
  if (e2) throw e2;
  eigene = (da as Record<string, unknown>[]).map((z) => ({
    transactionType: z.transaction_type, materialId: z.material_id, projectNumber: z.project_number, quantity: Number(z.quantity), createdAt: Date.parse(z.created_at as string),
  }) as unknown as MaterialOrder);
}, 120_000);

afterAll(async () => {
  await admin.from('material_orders').delete().eq('company_id', B);
  await admin.from('materials').delete().eq('company_id', B);
  for (const t of ['support_zugriffe', 'support_freigaben']) await admin.from(t).delete().eq('company_id', B);
});

const frage = (k: Konto, nummer: string) => {
  clientEinreichen(k.client);
  return zuletztAngefordert(nummer, 28, 5);
};

describe('zuletzt_angefordert', () => {
  it('die Artikel der Baustelle, auch wenn hundert jüngere Anforderungen dazwischen liegen', async () => {
    const d = await frage(monteur, 'ALT-1');
    expect(d.fuerBaustelle).toBe(true);
    expect(d.artikel.map((a) => [a.materialId, a.menge])).toEqual([[artikel[0], 7], [artikel[1], 2], [artikel[2], 3]]);
    // GEGENPROBE: die Regel über die hundert geladenen kennt die Baustelle nicht.
    const hundert = [...eigene].sort((a, b) => b.createdAt! - a.createdAt!).slice(0, 100);
    expect(alteRegel(hundert, 'ALT-1', jetzt).fuerBaustelle).toBe(false);
  });

  it('gleich geblieben: dieselbe Regel, über alle eigenen gerechnet', async () => {
    for (const nummer of ['', 'ALT-1', 'NEU-1', 'GIBT-ES-NICHT']) {
      const d = await frage(monteur, nummer);
      expect(d).toEqual(alteRegel(eigene, nummer, jetzt));
    }
  });

  it('nie die Anforderungen anderer — auch nicht für die Geschäftsführung', async () => {
    for (const nummer of ['ALT-1', 'NUR-KOLLEGE', '']) {
      expect((await frage(monteur, nummer)).artikel.map((a) => a.materialId)).not.toContain(artikel[11]);
      expect(await frage(chef, nummer)).toEqual({ fuerBaustelle: false, artikel: [] });
    }
    expect((await frage(kollege, 'ALT-1')).artikel.map((a) => a.materialId)).toEqual([artikel[11]]);
  });

  it('der Support-Einblick bekommt keine', async () => {
    const support = await plattformkonto('za-platt');
    const { data: f, error } = await chef.client.from('support_freigaben').insert({
      company_id: B, gewaehrt_von: chef.uid, grund: 'Material prüfen', gilt_bis: new Date(Date.now() + STUNDE).toISOString(),
    }).select('id').single();
    if (error) throw error;
    await einblickBeginnen(support, B, (f as { id: string }).id);
    expect(await frage(support, 'ALT-1')).toEqual({ fuerBaustelle: false, artikel: [] });
  });
});
