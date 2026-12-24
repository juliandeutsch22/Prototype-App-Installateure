/**
 * Die Push-Meldungen — vom Trigger bis zur Edge Function.
 *
 * WAS HIER GEPRÜFT WIRD UND WAS NICHT. Geprüft ist die ganze Kette bis
 * unmittelbar vor Google: der Trigger erkennt das Ereignis, stösst die
 * Function an, die trägt die Empfänger zusammen und sagt, was sie verschicken
 * würde. Ungeprüft bleibt genau eine Runde — die zu Firebase Cloud Messaging,
 * denn dafür braucht es ein Dienstkonto, das hier niemand hat.
 *
 * DASS SIE BIS DORTHIN KOMMT, IST DAS ENTSCHEIDENDE. Eine Push-Meldung, die
 * nicht ankommt, merkt niemand: es erscheint keine Fehlermeldung, es kommt
 * nur nichts. Deshalb gibt die Function `geplant` zurück — wer wie viele
 * bekommen hätte —, und deshalb steht das hier auf dem Prüfstand statt
 * „läuft durch".
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Client } from 'pg';
import { admin, API, SERVICE, betriebAnlegen, konto, type Konto } from './helfer';

const FUNKTION = `${API}/functions/v1/push-melden`;

/**
 * Dieselbe Function, aus Sicht der DATENBANK.
 *
 * `pg_net` läuft im Postgres-Container; `127.0.0.1` ist dort nicht der
 * Stapel, sondern der Container selbst. Der Trigger braucht deshalb die
 * containerinterne Adresse — im Projekt ist das schlicht die öffentliche
 * URL, hier der Name des Torwächters im Docker-Netz.
 *
 * Die Unterscheidung fällt sonst erst auf, wenn `net._http_response`
 * „Couldn't connect to server" enthält und niemand hinsieht — was bei einer
 * Push-Meldung heisst: es kommt einfach nichts.
 */
const FUNKTION_INTERN =
  'http://supabase_kong_Prototype-App-Installateure:8000/functions/v1/push-melden';
const BETRIEB = 'push-b';
const BAUSTELLE = 'B-2026-0001';

let monteur: Konto;
let verwaltung: Konto;
let leitung: Konto;
let buchhaltung: Konto;
let db: Client;

async function anstossen(ereignis: unknown, token = SERVICE) {
  const antwort = await fetch(FUNKTION, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(ereignis),
  });
  return { status: antwort.status, daten: await antwort.json() };
}

const anforderung = (rest: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  company_id: BETRIEB,
  material_name: 'Kupferrohr 15mm',
  quantity: '8.000',
  project_number: BAUSTELLE,
  status: 'Offen',
  transaction_type: 'order',
  is_urgent: false,
  user_id: monteur.uid,
  user_name: 'Max Mustermann',
  ...rest,
});

beforeAll(async () => {
  db = new Client({ connectionString:
    process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' });
  await db.connect();

  await betriebAnlegen(BETRIEB, 'Perl Installationen');
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'push-monteur');
  verwaltung = await konto(BETRIEB, 'Verwaltung', 'push-verwaltung');
  leitung = await konto(BETRIEB, 'Projektleiter', 'push-leitung');
  buchhaltung = await konto(BETRIEB, 'Buchhaltung', 'push-buch');

  const { error } = await admin.from('projects').insert({
    id: crypto.randomUUID(), company_id: BETRIEB, project_number: BAUSTELLE,
    customer_name: 'Familie Huber', status: 'Aktiv',
    project_managers: [leitung.uid],
  });
  if (error) throw new Error(error.message);

  // Gerätekanäle: ohne sie gäbe es niemanden zu benachrichtigen.
  for (const k of [monteur, verwaltung, leitung]) {
    await admin.from('user_prefs').insert({
      user_id: k.uid, company_id: BETRIEB, push_tokens: [`geraet-${k.uid}`],
      notify_new_order: true, notify_order_ready: true, notify_urgent_delivery: true,
    });
  }
}, 240_000);

afterAll(async () => { await db.end(); });

describe('Wer von einer neuen Anforderung erfährt', () => {
  it('die Verwaltung — aber nicht der Besteller selbst', async () => {
    /*
      Er hat sie gerade abgeschickt; ihn darüber zu benachrichtigen wäre der
      klassische Fall einer Meldung, die nur stört.
    */
    const { status, daten } = await anstossen({ art: 'neu', nachher: anforderung() });
    expect(status).toBe(503); // ohne Dienstkonto wird nicht verschickt
    expect(daten.geplant).toEqual([{ art: 'notifyNewOrder', empfaenger: 1, geraete: 1 }]);
  }, 120_000);

  it('auch dann nicht, wenn der Besteller SELBST zu den Empfängern zählt', async () => {
    /*
      DER FALL, DEN DIE ERSTE FASSUNG DIESER PRÜFUNG ÜBERSAH. Bestellt ein
      Monteur, fällt er ohnehin aus dem Empfängerkreis — er hat keine der
      drei Rollen. Bestellt die VERWALTUNG selbst Material, steht sie in
      beiden Listen: als Bestellerin und als Empfängerin.

      Ohne den Ausschluss bekäme sie eine Meldung über ihre eigene Bestellung,
      und zwar genau in dem Moment, in dem sie auf „Absenden" gedrückt hat.
      Eine Mutation hat gezeigt, dass das vorher niemand gemerkt hätte.
    */
    const { daten } = await anstossen({
      art: 'neu',
      nachher: anforderung({ user_id: verwaltung.uid, user_name: 'Die Verwaltung' }),
    });
    expect(daten.geplant).toEqual([{ art: 'notifyNewOrder', empfaenger: 0, geraete: 0 }]);
  }, 120_000);

  it('bei einer Eilzustellung zusätzlich die Projektleitung', async () => {
    const { daten } = await anstossen({
      art: 'neu', nachher: anforderung({ is_urgent: true }),
    });
    expect(daten.geplant).toEqual([
      { art: 'notifyNewOrder', empfaenger: 1, geraete: 1 },
      { art: 'notifyUrgentDelivery', empfaenger: 1, geraete: 1 },
    ]);
  }, 120_000);

  it('eine Eilzustellung OHNE Baustelle hat keine Projektleitung', async () => {
    // Ohne sie gibt es niemanden zu verständigen — die Baustellenverwaltung
    // weist beim Anlegen darauf hin.
    const { daten } = await anstossen({
      art: 'neu', nachher: anforderung({ is_urgent: true, project_number: null }),
    });
    expect(daten.geplant).toEqual([{ art: 'notifyNewOrder', empfaenger: 1, geraete: 1 }]);
  }, 120_000);

  it('eine Retoure meldet niemand — dafür muss keiner laufen', async () => {
    const { daten } = await anstossen({
      art: 'neu', nachher: anforderung({ transaction_type: 'return' }),
    });
    // Gar kein Auftrag, nicht ein Auftrag ohne Empfänger: `notifyLogic`
    // entscheidet, dass hier nichts zu melden ist.
    expect(daten.geplant).toEqual([]);
    expect(daten.gesendet).toBe(0);
  }, 120_000);
});

describe('Wer vom Abholbereit erfährt', () => {
  it('der Monteur, der sie gestellt hat', async () => {
    const { daten } = await anstossen({
      art: 'geaendert',
      vorher: anforderung({ status: 'In Bearbeitung' }),
      nachher: anforderung({ status: 'Abholbereit' }),
    });
    expect(daten.geplant).toEqual([{ art: 'notifyOrderReady', empfaenger: 1, geraete: 1 }]);
  }, 120_000);

  it('bei Eilzustellung auch die Projektleitung — sie nimmt es mit', async () => {
    // Der Besteller sitzt auf der Baustelle und kann ohnehin nicht fahren.
    const { daten } = await anstossen({
      art: 'geaendert',
      vorher: anforderung({ status: 'Offen', is_urgent: true }),
      nachher: anforderung({ status: 'Abholbereit', is_urgent: true }),
    });
    expect(daten.geplant).toEqual([
      { art: 'notifyOrderReady', empfaenger: 1, geraete: 1 },
      { art: 'notifyUrgentDelivery', empfaenger: 1, geraete: 1 },
    ]);
  }, 120_000);

  it('ein Status, der sich NICHT auf Abholbereit bewegt, meldet nichts', async () => {
    const { daten } = await anstossen({
      art: 'geaendert',
      vorher: anforderung({ status: 'Offen' }),
      nachher: anforderung({ status: 'In Bearbeitung' }),
    });
    expect(daten.geplant).toEqual([]);
    expect(daten.gesendet).toBe(0);
  }, 120_000);

  it('und ein zweites Speichern auf demselben Status auch nicht', async () => {
    // Sonst bekäme der Monteur bei jedem Klick in der Verwaltung dieselbe
    // Meldung noch einmal.
    const { daten } = await anstossen({
      art: 'geaendert',
      vorher: anforderung({ status: 'Abholbereit' }),
      nachher: anforderung({ status: 'Abholbereit' }),
    });
    expect(daten.geplant).toEqual([]);
  }, 120_000);
});

describe('Wer die Function anstossen darf', () => {
  it('nur der Dienst — ein angemeldeter Mensch nicht', async () => {
    /*
      Sie liest die Gerätekanäle des ganzen Betriebs und verschickt in seinem
      Namen. Der Weg dorthin führt über den Trigger, nicht über einen Browser.
    */
    const { status } = await anstossen({ art: 'neu', nachher: anforderung() }, monteur.token);
    expect(status).toBe(401);
    /*
      DIESE PRÜFUNG IST ZWEIMAL AUF DEM CI-LÄUFER UMGEFALLEN, und zwar mit
      einer Zeitüberschreitung statt einer falschen Behauptung. Beim ersten
      Mal hatte sie als einzige im Haus die halbe Frist; die wurde
      angeglichen. Beim zweiten Mal fiel sie auch mit 120 Sekunden — die
      Frist war es also nicht.

      GESUCHT UND GEFUNDEN wurde etwas anderes: drei Prüfungen im Haus lasen
      den Rumpf ihrer Antwort nie aus. `fetch` in Node hält die Verbindung
      offen, solange der Rumpf weder gelesen noch verworfen ist; in einem Lauf
      mit sechshundert Prüfungen gegen dieselbe Adresse wartet irgendwann eine
      Anfrage auf eine Verbindung, die nie frei wird. Dass es diese hier traf,
      ist Zufall — sie ruft dieselbe Adresse wie alle anderen. Siehe
      `nurStatus` in `helfer.ts`.

      OB DAS DIE URSACHE WAR, IST DAMIT NICHT BEWIESEN: örtlich liess sich der
      Ausfall nie nachstellen, auch nicht im vollen Lauf. Belegt ist nur, dass
      die Verbindungen jetzt sauber freigegeben werden. Fällt sie wieder um,
      liegt es woanders — und dann gehört es erneut gesucht, nicht die Frist
      noch einmal erhöht.
    */
  }, 120_000);

  it('und die Buchhaltung bekommt gar keine Materialmeldungen', async () => {
    // Sie steht nicht in den Empfängerrollen — geprüft wird das hier, weil
    // ein zu weiter Kreis niemandem auffiele.
    await admin.from('user_prefs').insert({
      user_id: buchhaltung.uid, company_id: BETRIEB,
      push_tokens: ['geraet-buch'], notify_new_order: true,
    });
    const { daten } = await anstossen({ art: 'neu', nachher: anforderung() });
    expect(daten.geplant).toEqual([{ art: 'notifyNewOrder', empfaenger: 1, geraete: 1 }]);
  }, 120_000);

  it('wer die Meldungsart abgeschaltet hat, bekommt kein Gerät gezählt', async () => {
    /*
      DIE ZWEITE HÄLFTE DER ENTSCHEIDUNG. Empfänger zu sein heisst noch nicht,
      etwas zu bekommen: jeder kann die einzelnen Meldungsarten abschalten,
      und das ist eine Einstellung, die jemand bewusst getroffen hat.

      Eine Mutation, die `willMeldung` ganz entfernte, blieb unbemerkt —
      deshalb steht in `geplant` jetzt auch die Zahl der GERÄTE. „Ein
      Empfänger, null Geräte" heisst: niemand merkt etwas.
    */
    await admin.from('user_prefs')
      .update({ notify_new_order: false }).eq('user_id', verwaltung.uid);
    const { daten } = await anstossen({ art: 'neu', nachher: anforderung() });
    expect(daten.geplant).toEqual([{ art: 'notifyNewOrder', empfaenger: 1, geraete: 0 }]);

    await admin.from('user_prefs')
      .update({ notify_new_order: true }).eq('user_id', verwaltung.uid);
  }, 120_000);
});

/*
  DIE ANTWORTEN SEIT EINEM ZEITPUNKT, nicht alle (24.12.2026): `pg_net` räumt
  alte selbst weg. Fiel das zwischen zwei Zählungen, waren es danach weniger
  als vorher, und die Prüfung war rot, obwohl die neue Antwort da war.
*/
const uhrDerDatenbank = async () => (await db.query('select clock_timestamp()::text as t')).rows[0].t as string;
const antwortenSeit = async (ab: string) => (await db.query('select count(*)::int as n from net._http_response where created > $1::timestamptz', [ab])).rows[0].n as number;

describe('Der Trigger stösst wirklich an', () => {
  it('eine neue Anforderung ruft die Function', async () => {
    /*
      DIE NAHT ZWISCHEN DATENBANK UND FUNCTION. Bis hierher war jede Prüfung
      ein direkter Aufruf; dass der TRIGGER ihn auslöst, ist eine eigene
      Frage — und die mit den meisten stillen Fehlschlägen: `pg_net` wartet
      nicht auf die Antwort, ein falscher Tresoreintrag fiele nirgends auf.

      `net._http_response` hält fest, was zurückkam. Genau dort wird
      nachgesehen.
    */
    await db.query(
      `select vault.create_secret($1, 'push_url'), vault.create_secret($2, 'push_schluessel')`,
      [FUNKTION_INTERN, SERVICE],
    ).catch(() => undefined); // beim zweiten Lauf gibt es sie schon

    const ab = await uhrDerDatenbank();
    await admin.from('material_orders').insert(anforderung());

    // pg_net arbeitet im Hintergrund; ein paar Sekunden sind realistisch.
    let nachher = 0;
    for (let i = 0; i < 30 && nachher === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      nachher = await antwortenSeit(ab);
    }
    expect(nachher).toBeGreaterThan(0);

    const letzte = await db.query(
      'select status_code, content from net._http_response order by created desc limit 1',
    );
    // 503: die Function ist erreicht worden und hat mangels Dienstkonto nicht
    // verschickt. Genau das soll hier zu sehen sein.
    expect(letzte.rows[0].status_code).toBe(503);
    expect(JSON.parse(letzte.rows[0].content).geplant)
      .toEqual([{ art: 'notifyNewOrder', empfaenger: 1, geraete: 1 }]);
  }, 180_000);

  it('und eine gescheiterte Meldung reisst die Anforderung NICHT mit', async () => {
    /*
      DIE WICHTIGSTE EIGENSCHAFT DES AUSLÖSERS. Eine Push-Meldung, die nicht
      hinausgeht, ist ärgerlich. Eine Materialanforderung, die deshalb nicht
      angelegt wird, ist ein Betriebsstillstand.
    */
    await db.query(`select vault.update_secret(id, 'http://127.0.0.1:1/gibtesnicht')
                      from vault.secrets where name = 'push_url'`);
    const zeile = anforderung();
    const { error } = await admin.from('material_orders').insert(zeile);
    expect(error).toBeNull();

    const { data } = await admin.from('material_orders').select('id').eq('id', zeile.id).single();
    expect(data!.id).toBe(zeile.id);

    await db.query(`select vault.update_secret(id, $1)
                      from vault.secrets where name = 'push_url'`,
      [FUNKTION_INTERN]);
  }, 180_000);
});

/*
  NACHTRÄGLICH EILIG (17 F, 12.10.2026): dieselbe Eilmeldung wie beim
  Anlegen an die Projektleitung, dazu das Lager — nicht an den, der es
  gerade selbst gesetzt hat. Gegenprobe: ohne das Ereignis „eil“ in Trigger
  und Function plant niemand etwas (rot).
*/
describe('Nachträglich eilig', () => {
  const eil = (von: string, vorher: Record<string, unknown> = {}, nachher: Record<string, unknown> = {}) => {
    const a = anforderung();
    return anstossen({
      art: 'eil', von,
      vorher: { ...a, ...vorher },
      nachher: { ...a, is_urgent: true, ...nachher },
    });
  };

  it('vom Besteller gesetzt: das Lager und die Projektleitung', async () => {
    const { daten } = await eil(monteur.uid);
    expect(daten.geplant).toEqual([
      { art: 'notifyNewOrder', empfaenger: 1, geraete: 1 },
      { art: 'notifyUrgentDelivery', empfaenger: 1, geraete: 1 },
    ]);
  }, 120_000);

  it('vom Lager gesetzt: nur die Projektleitung — das Lager weiss es schon', async () => {
    const { daten } = await eil(verwaltung.uid);
    expect(daten.geplant).toEqual([
      { art: 'notifyNewOrder', empfaenger: 0, geraete: 0 },
      { art: 'notifyUrgentDelivery', empfaenger: 1, geraete: 1 },
    ]);
  }, 120_000);

  it('war sie schon eilig, oder hat sie keine Baustelle: nichts', async () => {
    expect((await eil(monteur.uid, { is_urgent: true })).daten.geplant).toEqual([]);
    expect((await eil(monteur.uid, { project_number: null }, { project_number: null })).daten.geplant).toEqual([]);
  }, 120_000);

  it('der Trigger stösst an, wenn der Besteller sie über die App eilig macht', async () => {
    const zeile = anforderung();
    expect((await admin.from('material_orders').insert(zeile)).error).toBeNull();
    // Die Meldung zur neuen Anforderung abwarten, damit sie nicht mitgezählt wird.
    await new Promise((r) => setTimeout(r, 3000));
    const ab = await uhrDerDatenbank();

    const { error } = await monteur.client.rpc('anforderung_eilig_setzen', { p_id: zeile.id, p_eilig: true });
    expect(error).toBeNull();

    let nachher = 0;
    for (let i = 0; i < 30 && nachher === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      nachher = await antwortenSeit(ab);
    }
    expect(nachher).toBe(1);
    const letzte = await db.query('select content from net._http_response order by created desc limit 1');
    expect(JSON.parse(letzte.rows[0].content).geplant).toEqual([
      { art: 'notifyNewOrder', empfaenger: 1, geraete: 1 },
      { art: 'notifyUrgentDelivery', empfaenger: 1, geraete: 1 },
    ]);
  }, 180_000);
});

/*
  ABWESENHEITEN: der neue Antrag an die Genehmigenden, die Entscheidung an
  den Antragsteller, die Krankmeldung ans Büro. Im Betrieb dieser Prüfung
  ist niemand als Genehmigender festgelegt — also entscheidet das Büro, hier
  die Buchhaltung.
*/
describe('Abwesenheiten melden', () => {
  const zeile = (rest: Record<string, unknown> = {}) => ({
    id: crypto.randomUUID(), company_id: BETRIEB, user_id: monteur.uid, user_name: 'Max Mustermann',
    von: '2026-10-27', bis: '2026-10-29', art: 'Urlaub', status: 'Beantragt', ...rest,
  });

  it('ein neuer Antrag geht an die, die entscheiden — nicht an die Projektleitung', async () => {
    const { daten } = await anstossen({ quelle: 'abwesenheit', art: 'antrag', zeile: zeile() });
    expect(daten.geplant).toEqual([{ art: 'notifyAbwesenheit', empfaenger: 1, geraete: 1 }]);
  }, 120_000);

  it('die Entscheidung geht an den Antragsteller', async () => {
    const { daten } = await anstossen({
      quelle: 'abwesenheit', art: 'entschieden', zeile: zeile({ status: 'Genehmigt' }),
    });
    expect(daten.geplant).toEqual([{ art: 'notifyAbwesenheit', empfaenger: 1, geraete: 1 }]);
  }, 120_000);

  it('eine Krankmeldung geht ans Büro — nicht an Verwaltung oder Projektleitung', async () => {
    const { daten } = await anstossen({
      quelle: 'abwesenheit', art: 'krank', zeile: { ...zeile(), art: undefined, status: undefined },
    });
    expect(daten.geplant).toEqual([{ art: 'notifyAbwesenheit', empfaenger: 1, geraete: 1 }]);
  }, 120_000);

  /*
    SONDERURLAUB (Plan 10.3): der neue Antrag geht an die, die bestätigen —
    hier die Buchhaltung; den unbezahlten entscheidet nur die Spitze, und die
    gibt es in diesem Betrieb nicht. Die Entscheidung geht an die Person.
  */
  it('ein neuer Sonderurlaub geht ans Büro, ein unbezahlter nur an die Spitze', async () => {
    const frei = (art: string) => ({ ...zeile(), art, status: 'Beantragt' });
    const sonder = await anstossen({ quelle: 'abwesenheit', art: 'freistellung-antrag', zeile: frei('dienstverhinderung') });
    expect(sonder.daten.geplant).toEqual([{ art: 'notifyAbwesenheit', empfaenger: 1, geraete: 1 }]);
    const unbezahlt = await anstossen({ quelle: 'abwesenheit', art: 'freistellung-antrag', zeile: frei('unbezahlt') });
    expect(unbezahlt.daten.geplant).toEqual([{ art: 'notifyAbwesenheit', empfaenger: 0, geraete: 0 }]);
  }, 120_000);

  it('die Entscheidung über Sonderurlaub geht an die Person', async () => {
    const { daten } = await anstossen({
      quelle: 'abwesenheit', art: 'freistellung-entschieden', zeile: { ...zeile(), art: 'pflegefreistellung', status: 'Bestätigt' },
    });
    expect(daten.geplant).toEqual([{ art: 'notifyAbwesenheit', empfaenger: 1, geraete: 1 }]);
  }, 120_000);

  it('wer „Abwesenheiten" abgeschaltet hat, bekommt kein Gerät gezählt', async () => {
    await admin.from('user_prefs').update({ notify_abwesenheit: false }).eq('user_id', monteur.uid);
    const { daten } = await anstossen({
      quelle: 'abwesenheit', art: 'entschieden', zeile: zeile({ status: 'Abgelehnt' }),
    });
    expect(daten.geplant).toEqual([{ art: 'notifyAbwesenheit', empfaenger: 1, geraete: 0 }]);
    await admin.from('user_prefs').update({ notify_abwesenheit: true }).eq('user_id', monteur.uid);
  }, 120_000);

  it('der Trigger stösst beim neuen Antrag an', async () => {
    const ab = await uhrDerDatenbank();
    const { error } = await monteur.client.from('vacations').insert({
      company_id: BETRIEB, user_id: monteur.uid, user_name: 'Max Mustermann',
      von: '2026-11-02', bis: '2026-11-03', tage: 2, status: 'Beantragt',
    });
    expect(error).toBeNull();
    let nachher = 0;
    for (let i = 0; i < 30 && nachher === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      nachher = await antwortenSeit(ab);
    }
    expect(nachher).toBeGreaterThan(0);
    const letzte = await db.query(
      'select content from net._http_response order by created desc limit 1',
    );
    expect(JSON.parse(letzte.rows[0].content).geplant)
      .toEqual([{ art: 'notifyAbwesenheit', empfaenger: 1, geraete: 1 }]);
  }, 180_000);

  it('der Trigger stösst auch beim neuen Sonderurlaub an — ohne Anlass und Notiz in der Nachricht', async () => {
    const ab = await uhrDerDatenbank();
    const { error } = await monteur.client.rpc('freistellung_beantragen', {
      p_art: 'dienstverhinderung', p_anlass: 'tod_eltern', p_ereignis: '2026-11-09',
      p_von: '2026-11-10', p_bis: '2026-11-10', p_notiz: 'Begräbnis in Linz',
    });
    expect(error).toBeNull();
    let nachher = 0;
    for (let i = 0; i < 30 && nachher === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      nachher = await antwortenSeit(ab);
    }
    expect(nachher).toBeGreaterThan(0);
    const letzte = await db.query(
      'select content from net._http_response order by created desc limit 1',
    );
    expect(JSON.parse(letzte.rows[0].content).geplant)
      .toEqual([{ art: 'notifyAbwesenheit', empfaenger: 1, geraete: 1 }]);
    // Was der Trigger verschickt hat, enthält den Anlass nicht.
    const anfrage = await db.query(`select body from net.http_request_queue order by id desc limit 1`).catch(() => ({ rows: [] }));
    for (const r of anfrage.rows as Array<{ body: string }>) {
      expect(String(r.body)).not.toMatch(/tod_eltern|Linz/);
    }
  }, 180_000);

  /*
    TRÄGT DAS BÜRO EIN (Z-9), geht genau eine Meldung hinaus: an die Person.
    „Neuer Antrag“ ans Büro entfällt, und der Name eines eigenen Anlasses
    bleibt in der Datenbank. Gelesen am Trigger selbst: was er anstößt.
  */
  it('ein Eintrag des Büros stößt keinen „neuen Antrag“ an, und kein Anlass geht hinaus', async () => {
    const { rows } = await db.query(
      `select prosrc from pg_proc where oid = 'app.push_bei_freistellung()'::regprocedure`,
    );
    const quelle = String(rows[0].prosrc);
    expect(quelle).toMatch(/new\.status = 'Beantragt' and not new\.vom_buero/);
    expect(quelle.match(/to_jsonb\(new\) - 'anlass' - 'anlass_name' - 'notiz'/g)).toHaveLength(2);
  });
});

/*
  K2 (Durchsicht 15.11.2026): WER DEAKTIVIERT IST, BEKOMMT NICHTS — auch als
  Projektleitung einer Baustelle und als Besteller. Die Anmeldungen werden
  beim Deaktivieren inzwischen abgeräumt; hier stehen sie absichtlich wieder
  drin, so wie bei einem Konto, das vor dieser Änderung deaktiviert wurde.

  GEGENPROBE (Erwartung): mit dem alten `tokensFuer` (direkt aus
  `user_prefs`) zählt der Versand je ein Gerät — beide Fälle rot.
*/
describe('Deaktivierte bekommen keine Meldung', () => {
  // Je Lauf eine eigene Nummer: die Nummer ist je Betrieb eindeutig, und der Prüfstapel wird nicht geleert.
  const BAUSTELLE_WEG = `B-2026-${crypto.randomUUID().slice(0, 6)}`;

  async function deaktiviertMitGeraet(k: Konto) {
    await admin.from('users').update({ active: false }).eq('id', k.uid);
    const { error } = await admin.from('user_prefs').upsert({
      user_id: k.uid, company_id: BETRIEB, push_tokens: [`geraet-${k.uid}`],
      notify_new_order: true, notify_order_ready: true, notify_urgent_delivery: true,
    });
    if (error) throw new Error(error.message);
  }

  it('eine deaktivierte Projektleitung bekommt keine Eilmeldung', async () => {
    const plWeg = await konto(BETRIEB, 'Projektleiter', 'push-pl-weg');
    const { error } = await admin.from('projects').insert({
      id: crypto.randomUUID(), company_id: BETRIEB, project_number: BAUSTELLE_WEG,
      customer_name: 'Familie Weg', status: 'Aktiv', project_managers: [plWeg.uid],
    });
    if (error) throw new Error(error.message);
    await deaktiviertMitGeraet(plWeg);

    const { daten } = await anstossen({
      art: 'neu', nachher: anforderung({ is_urgent: true, project_number: BAUSTELLE_WEG }),
    });
    expect(daten.geplant).toEqual([
      { art: 'notifyNewOrder', empfaenger: 1, geraete: 1 },
      { art: 'notifyUrgentDelivery', empfaenger: 1, geraete: 0 },
    ]);
  }, 120_000);

  it('ein deaktivierter Besteller bekommt kein „abholbereit“', async () => {
    const weg = await konto(BETRIEB, 'Mitarbeiter', 'push-besteller-weg');
    await deaktiviertMitGeraet(weg);
    const { daten } = await anstossen({
      art: 'geaendert',
      vorher: anforderung({ status: 'In Bearbeitung', user_id: weg.uid }),
      nachher: anforderung({ status: 'Abholbereit', user_id: weg.uid }),
    });
    expect(daten.geplant).toEqual([{ art: 'notifyOrderReady', empfaenger: 1, geraete: 0 }]);
  }, 120_000);
});

/*
  STORNO AN DEN BESTELLER (M11, 16.11.2026): storniert das Lager die
  Bestellung beim Händler, erfährt es der Monteur mit Grund — vorher kam
  nichts, und er wartete auf Ware, die nicht kam. Gegenprobe: ohne den Block
  „storno“ im Trigger (20261116060900) und in der Function plant niemand
  etwas (rot); dass ein erneutes Speichern mit demselben Storno still bleibt,
  prüft ein eigener Test.
*/
describe('Storno einer Bestellung', () => {
  const STORNO = '2026-11-16T09:00:00+00:00';

  it('erfährt der Besteller — nur er', async () => {
    const { daten } = await anstossen({
      art: 'storno',
      vorher: anforderung({ status: 'In Bearbeitung' }),
      nachher: anforderung({
        status: 'In Bearbeitung', bestellung_storniert_am: STORNO,
        bestellung_storno_grund: 'Großhändler kann nicht liefern',
      }),
    });
    expect(daten.geplant).toEqual([{ art: 'notifyOrderReady', empfaenger: 1, geraete: 1 }]);
  }, 120_000);

  it('derselbe Storno noch einmal gespeichert: nichts', async () => {
    const zeile = { status: 'In Bearbeitung', bestellung_storniert_am: STORNO, bestellung_storno_grund: 'x' };
    const { daten } = await anstossen({
      art: 'storno', vorher: anforderung(zeile), nachher: anforderung(zeile),
    });
    expect(daten.geplant).toEqual([]);
  }, 120_000);

  it('der Trigger stösst an, wenn das Lager über die App storniert', async () => {
    const zeile = anforderung({
      status: 'In Bearbeitung', beschaffung: 'einkauf', bestellt_am: new Date().toISOString(),
    });
    expect((await admin.from('material_orders').insert(zeile)).error).toBeNull();
    await new Promise((r) => setTimeout(r, 3000));
    const ab = await uhrDerDatenbank();

    const { data, error } = await verwaltung.client.rpc('einkauf_stornieren', {
      p_ids: [zeile.id], p_grund: 'Großhändler kann nicht liefern',
    });
    expect(error).toBeNull();
    expect(data).toBe(1);

    let nachher = 0;
    for (let i = 0; i < 30 && nachher === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      nachher = await antwortenSeit(ab);
    }
    expect(nachher).toBe(1);
    const letzte = await db.query('select content from net._http_response order by created desc limit 1');
    expect(JSON.parse(letzte.rows[0].content).geplant).toEqual([
      { art: 'notifyOrderReady', empfaenger: 1, geraete: 1 },
    ]);
  }, 180_000);
});
