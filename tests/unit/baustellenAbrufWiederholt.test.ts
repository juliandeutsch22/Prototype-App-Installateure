import { afterEach, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { clientEinreichen } from '@/lib/db/pg/kern';
import { baustellenOhneEinsatzImZeitraum, listActiveProjects, startseiteBaustellen } from '@/lib/db/pg/projects';
import { zuletztAngefordert } from '@/lib/db/pg/materialOrders';

/**
 * EIN AUSSETZER IST KEIN „KONNTE NICHT GELADEN WERDEN“ (Paket 29).
 *
 * Diese vier Abrufe lasen früher Tabellen, und die wiederholt postgrest-js nach
 * einem Aussetzer von selbst — aber nur als GET. GEGENPROBE (gesehen): als POST
 * bleibt es beim ersten Versuch, und jeder der vier wirft.
 */
let aufrufe: { methode: string; adresse: URL }[] = [];

function mitAussetzer(antwort: unknown) {
  aufrufe = [];
  clientEinreichen(createClient('http://daten.test', 'schluessel', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (eingabe, init) => {
        aufrufe.push({ methode: init?.method ?? 'GET', adresse: new URL(String(eingabe)) });
        return aufrufe.length === 1
          ? new Response('{"message":"kurz weg"}', { status: 503, headers: { 'Retry-After': '0' } })
          : new Response(JSON.stringify(antwort), { status: 200, headers: { 'Content-Type': 'application/json' } });
      },
    },
  }));
}
const adresse = () => Object.fromEntries(aufrufe[1].adresse.searchParams);
afterEach(() => clientEinreichen(null));

describe('Baustellen und „zuletzt angefordert“ nach einem Aussetzer', () => {
  it('die Auswahl kommt beim zweiten Versuch — ohne Person steht keine in der Adresse', async () => {
    mitAussetzer([{ id: 'p1', project_number: 'B-1', customer_name: 'Familie Huber' }]);
    expect((await listActiveProjects('perl')).map((p) => p.projectNumber)).toEqual(['B-1']);
    expect(aufrufe.map((a) => a.methode)).toEqual(['GET', 'GET']);
    expect(adresse()).toEqual({ p_anzahl: '50' });
  });

  it('mit Person geht sie mit', async () => {
    mitAussetzer([]);
    await listActiveProjects('perl', 20, 'u-7');
    expect(adresse()).toEqual({ p_anzahl: '20', p_fuer: 'u-7' });
  });

  it('„Noch einzuplanen“, die Startseite und „zuletzt angefordert“ ebenso, mit denselben Angaben wie bisher', async () => {
    mitAussetzer({ gesamt: 3, treffer: 1, zeilen: [] });
    expect(await baustellenOhneEinsatzImZeitraum('2026-12-21', '2026-12-27', 'Bad & Müller', 20)).toEqual({ gesamt: 3, treffer: 1, zeilen: [] });
    expect(adresse()).toEqual({ p_von: '2026-12-21', p_bis: '2026-12-27', p_suche: 'Bad & Müller', p_anzahl: '20' });

    mitAussetzer({ aktiv: 520 });
    expect((await startseiteBaustellen('2026-12-25', 3)).aktiv).toBe(520);

    mitAussetzer({ fuer_baustelle: true, artikel: [{ material_id: 'm1', menge: 2, am: null }] });
    expect(await zuletztAngefordert('', 28, 5)).toEqual({ fuerBaustelle: true, artikel: [{ materialId: 'm1', menge: 2, am: null }] });
    expect(adresse()).toEqual({ p_projekt: '', p_tage: '28', p_anzahl: '5' });
  });
});
