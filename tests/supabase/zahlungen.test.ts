/**
 * Zahlungseingänge — gegen eine echte Datenbank.
 *
 * WARUM DIESE PRÜFUNGEN HIER STEHEN UND NICHT BEI DEN RECHENREGELN: das
 * Entscheidende an Stufe 10.1 ist kein Rechenweg im Browser, sondern eine
 * Zusage der Datenbank. Der Zahlungsstand einer Rechnung ergibt sich aus
 * ihren Eingängen, und von Hand lässt er sich nicht mehr setzen. Eine
 * Nachbildung könnte das bestätigen, ohne dass es stimmt.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { ANON, API, admin, betriebAnlegen, konto, type Konto } from './helfer';
import * as rechnungen from '@/lib/db/pg/invoices';
import { rechnungAnlegen } from './rechnungFuerPruefung';
import * as zahlungen from '@/lib/db/pg/zahlungen';
import { clientEinreichen, type WithId } from '@/lib/db/pg/kern';
import type { Invoice } from '@/types';

const BETRIEB = 'zahl-a';
const FREMD = 'zahl-b';

let buch: Konto;
let monteur: Konto;
let fremdBuch: Konto;

beforeAll(async () => {
  await betriebAnlegen(BETRIEB);
  await betriebAnlegen(FREMD);
  buch = await konto(BETRIEB, 'Buchhaltung', 'zbuch');
  monteur = await konto(BETRIEB, 'Mitarbeiter', 'zmonteur');
  fremdBuch = await konto(FREMD, 'Buchhaltung', 'zfremd');
  clientEinreichen(buch.client);
}, 180_000);

afterAll(() => clientEinreichen(null));
afterEach(() => clientEinreichen(buch.client));


/** Eine frische Rechnung über 1.000 €, fällig in der Vergangenheit. */
async function rechnung(brutto = 1000, extra: Partial<Invoice> = {}): Promise<string> {
  // Seit N-G-1 über `rechnung_ausstellen` — die Nummer zieht die Datenbank.
  return rechnungAnlegen(BETRIEB, {
    projectNumber: 'B-100',
    customerName: 'Familie Huber',
    address: 'Hauptplatz 1, 8200 Gleisdorf',
    invoiceDate: '2026-04-30', leistungVon: '2026-04-30', leistungBis: '2026-04-30',
    dueDate: '2026-05-14',
    totalNetto: Math.round((brutto / 1.2) * 100) / 100,
    totalVat: Math.round((brutto - brutto / 1.2) * 100) / 100,
    totalBrutto: brutto,
    vatRate: 0.2,
    paymentStatus: 'Offen',
    // Ohne Positionen legt die Datenbank keine Rechnung an (Prüflauf
    // 25.09.2026, P2-10).
    positions: [{
      label: 'Leistung', qty: 1, unit: 'Pauschale',
      unitPrice: Math.round((brutto / 1.2) * 100) / 100,
      netto: Math.round((brutto / 1.2) * 100) / 100,
    }],
    ...extra,
  });
}

/*
  Storno und Storno-Aufhebung laufen über Datenbankfunktionen und brauchen von
  der Rechnung nur ihre Kennung — der Rest des Datensatzes stünde hier als
  Beiwerk, das beim nächsten neuen Feld nachgezogen werden müsste.
*/
const nurKennung = (id: string) => ({ id } as unknown as WithId<Invoice>);

/** Stand der Rechnung, direkt aus der Datenbank gelesen. */
async function stand(id: string) {
  const { data } = await admin
    .from('invoices')
    .select('payment_status, bezahlt_betrag')
    .eq('id', id)
    .single();
  return { status: data!.payment_status as string, bezahlt: Number(data!.bezahlt_betrag) };
}

describe('Der Zahlungsstand ergibt sich aus den Eingängen', () => {
  it('rechnet von offen über teilbezahlt bis überzahlt — und wieder zurück', async () => {
    const id = await rechnung();
    expect(await stand(id)).toEqual({ status: 'Offen', bezahlt: 0 });

    await zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-10', betrag: 400, art: 'Überweisung',
    });
    expect(await stand(id)).toEqual({ status: 'Teilbezahlt', bezahlt: 400 });

    const rest = await zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-20', betrag: 600, art: 'Überweisung',
    });
    expect(await stand(id)).toEqual({ status: 'Bezahlt', bezahlt: 1000 });

    /*
      ZWEIMAL ÜBERWIESEN IST KEIN SELTENER FALL, und „Bezahlt" wäre dafür die
      falsche Auskunft: es steht eine Rückzahlung aus, und die fällt sonst nur
      dem Kunden auf.
    */
    const zuviel = await zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-21', betrag: 50, art: 'Bar',
    });
    expect(await stand(id)).toEqual({ status: 'Überzahlt', bezahlt: 1050 });

    /* Die Rückzahlung ist derselbe Vorgang mit umgekehrtem Vorzeichen. */
    await zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-22', betrag: -50, art: 'Überweisung',
      hinweis: 'Zuviel überwiesen, zurück',
    });
    expect(await stand(id)).toEqual({ status: 'Bezahlt', bezahlt: 1000 });

    /* Und ein gelöschter Eingang zieht den Stand mit. */
    await zahlungen.deleteZahlung(rest);
    expect(await stand(id)).toEqual({ status: 'Teilbezahlt', bezahlt: 400 });
    void zuviel;
  }, 60_000);

  it('nimmt keinen Eingang über null Euro an', async () => {
    const id = await rechnung();
    await expect(zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-10', betrag: 0, art: 'Bar',
    })).rejects.toThrow();
  });

  /*
    DER HAKEN VON HAND IST WEG, und zwar in der Datenbank. Stünde er nur in
    der Oberfläche nicht mehr zur Verfügung, wäre er beim nächsten Formular
    wieder da — und dann behaupten zwei Quellen denselben Stand.
  */
  it('lässt sich nicht von Hand auf „Bezahlt" stellen', async () => {
    const id = await rechnung();
    const { error } = await buch.client
      .from('invoices').update({ payment_status: 'Bezahlt' }).eq('id', id);
    expect(error).not.toBeNull();
    expect((await stand(id)).status).toBe('Offen');
  });

  it('lässt den bezahlten Betrag nicht von Hand setzen', async () => {
    const id = await rechnung();
    const { error } = await buch.client
      .from('invoices').update({ bezahlt_betrag: 999 }).eq('id', id);
    expect(error).not.toBeNull();
    expect((await stand(id)).bezahlt).toBe(0);
  });

  it('lässt „Überfällig" weiterhin zu — das hängt am Datum, nicht am Geld', async () => {
    const id = await rechnung();
    await rechnungen.updateInvoiceStatus(id, 'Überfällig');
    expect((await stand(id)).status).toBe('Überfällig');
  });

  /*
    EINE TEILZAHLUNG HEILT DEN VERZUG NICHT. Wer auf eine überfällige Rechnung
    etwas anzahlt, ist weiter in Verzug; „Teilbezahlt" ist die genauere
    Auskunft, und sie bleibt mahnbar, weil `app.mahnung_faellig` am
    Fälligkeitsdatum hängt.
  */
  it('macht aus einer überfälligen Rechnung mit Teilzahlung „Teilbezahlt"', async () => {
    const id = await rechnung();
    await rechnungen.updateInvoiceStatus(id, 'Überfällig');
    await zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-20', betrag: 300, art: 'Überweisung',
    });
    expect((await stand(id)).status).toBe('Teilbezahlt');
    const offen = await rechnungen.listUnpaidInvoices(BETRIEB);
    expect(offen.map((r) => r.id)).toContain(id);
  }, 30_000);
});

describe('Storno und Zahlung', () => {
  it('behält die Zahlungen — das Geld ist da, die Forderung nicht mehr', async () => {
    const id = await rechnung();
    await zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-10', betrag: 1000, art: 'Überweisung',
    });
    await rechnungen.cancelInvoice(nurKennung(id), 'Falscher Kunde');

    const nachher = await stand(id);
    expect(nachher.status).toBe('Storniert');
    /*
      DIE ZAHL BLEIBT STEHEN. Sie auf null zu setzen wäre der naheliegende
      Griff und der teuerste: der Betrieb schuldet dem Kunden 1.000 €, und
      eine Rückzahlung, an die nichts mehr erinnert, findet nicht statt.
    */
    expect(nachher.bezahlt).toBe(1000);
    expect(await zahlungen.listZahlungen(BETRIEB, id)).toHaveLength(1);
  }, 60_000);

  it('nimmt auch nach dem Storno noch eine Zahlung an, ohne den Status zu drehen', async () => {
    const id = await rechnung();
    await rechnungen.cancelInvoice(nurKennung(id), 'Storno');
    await zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-25', betrag: 200, art: 'Überweisung',
    });
    expect(await stand(id)).toEqual({ status: 'Storniert', bezahlt: 200 });
  }, 60_000);

  /*
    DER FEHLER, DEN DAS VERHINDERT. `rechnung_storno_aufheben` setzte den
    Status hart auf „Offen". Bei einer längst bezahlten Rechnung hätte das
    Aufheben eines Fehlstornos die Forderung wieder aufgemacht — und der
    Mahnlauf hätte einen Kunden gemahnt, der bezahlt hat.
  */
  it('stellt beim Aufheben den abgeleiteten Stand her, nicht „Offen"', async () => {
    const id = await rechnung();
    await zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-10', betrag: 1000, art: 'Überweisung',
    });
    await rechnungen.cancelInvoice(nurKennung(id), 'Versehen');
    await rechnungen.reactivateInvoice(nurKennung(id));
    expect(await stand(id)).toEqual({ status: 'Bezahlt', bezahlt: 1000 });
  }, 60_000);
});

describe('Wer an Zahlungen darf', () => {
  it('der Monteur sieht keine und schreibt keine', async () => {
    const id = await rechnung();
    await zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-10', betrag: 100, art: 'Bar',
    });

    clientEinreichen(monteur.client);
    const { data } = await monteur.client.from('zahlungseingaenge').select('*');
    expect(data ?? []).toHaveLength(0);

    const { error } = await monteur.client.from('zahlungseingaenge').insert({
      company_id: BETRIEB, invoice_id: id, datum: '2026-05-11', betrag: 1, art: 'Bar',
    });
    expect(error).not.toBeNull();
  }, 30_000);

  /*
    DER FREMDSCHLÜSSEL ALLEIN REICHT NICHT. Er sagt nur, dass es die Rechnung
    GIBT. Ohne den Wächter könnte ein Betrieb seine eigene Kennung eintragen
    und die Rechnung eines anderen — die Zeile wäre für beide unsichtbar und
    stünde trotzdem in der Summe eines fremden Belegs.
  */
  it('nimmt keine Zahlung auf die Rechnung eines fremden Betriebs an', async () => {
    const id = await rechnung();
    clientEinreichen(fremdBuch.client);
    const { error } = await fremdBuch.client.from('zahlungseingaenge').insert({
      company_id: FREMD, invoice_id: id, datum: '2026-05-11', betrag: 1, art: 'Bar',
    });
    expect(error).not.toBeNull();
    expect(error!.message).toMatch(/anderen Betrieb/);
  }, 30_000);
});

/*
  TESTBERICHT 30.09.2026, M21 — ein Guthaben lässt sich zurückzahlen, und
  danach ist es erledigt. Zurück geht höchstens, was eingegangen ist.
*/
describe('Rückzahlung eines Guthabens', () => {
  it('erledigt das Guthaben der stornierten Rechnung — der Fall RE-2026-1500', async () => {
    const id = await rechnung();
    await rechnungen.cancelInvoice(nurKennung(id), 'Storno');
    await zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-25', betrag: 200, art: 'Überweisung',
    });
    await zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-28', betrag: -200, art: 'Überweisung', hinweis: 'Rückzahlung des Guthabens',
    });
    expect(await stand(id)).toEqual({ status: 'Storniert', bezahlt: 0 });
  }, 60_000);

  it('nimmt keine Rückzahlung über das Eingegangene hinaus', async () => {
    const id = await rechnung();
    await rechnungen.cancelInvoice(nurKennung(id), 'Storno');
    await zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-25', betrag: 200, art: 'Überweisung',
    });
    await expect(zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-28', betrag: -250, art: 'Überweisung',
    })).rejects.toThrow(/höchstens, was eingegangen ist: 200/);
    expect(await stand(id)).toEqual({ status: 'Storniert', bezahlt: 200 });
  }, 60_000);

  it('Gegenprobe: eine Rücklastschrift bis zum Eingegangenen bleibt möglich', async () => {
    const id = await rechnung();
    await zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-10', betrag: 1000, art: 'Überweisung',
    });
    await zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-12', betrag: -1000, art: 'Sonstiges', hinweis: 'Rücklastschrift',
    });
    expect(await stand(id)).toEqual({ status: 'Offen', bezahlt: 0 });
  }, 60_000);
});

/*
  DEZEMBER 2026, G1 — die Antwort geht verloren, der Eingang ist trotzdem
  gebucht. Der zweite Versuch trägt dieselbe Kennung vom Gerät und bucht
  nichts mehr; eine zweite echte Zahlung (neue Kennung) schon.
*/
describe('Zahlung: der zweite Versuch nach einer verlorenen Antwort (G1)', () => {
  const versuch = () => [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  /** Schreibt wirklich, verliert aber die Antwort auf den ERSTEN Schreibvorgang. */
  const ohneErsteAntwort = () => {
    let verloren = false;
    clientEinreichen(createClient(API, ANON, {
      auth: { persistSession: false },
      global: {
        headers: { Authorization: `Bearer ${buch.token}` },
        fetch: async (ziel, init) => {
          const antwort = await fetch(ziel, init);
          if (init?.method === 'POST' && !verloren) {
            verloren = true;
            throw new TypeError('Failed to fetch');
          }
          return antwort;
        },
      },
    }));
  };
  const eintraege = async (id: string) => {
    const { data } = await admin.from('zahlungseingaenge').select('art, betrag').eq('invoice_id', id).order('betrag');
    return (data ?? []).map((z) => [z.art, Number(z.betrag)]);
  };

  it('bucht die Zahlung einmal, auch wenn die erste Antwort verloren geht', async () => {
    const id = await rechnung();
    ohneErsteAntwort();
    const zahlung = { invoiceId: id, datum: '2026-05-10', betrag: 400, art: 'Überweisung' as const, versuch: versuch() };
    await zahlungen.createZahlung(BETRIEB, zahlung).catch(() => undefined);
    await zahlungen.createZahlung(BETRIEB, zahlung);
    expect(await eintraege(id)).toEqual([['Überweisung', 400]]);
    expect(await stand(id)).toEqual({ status: 'Teilbezahlt', bezahlt: 400 });
  }, 60_000);

  it('auch eine Rückzahlung, die beim zweiten Mal über dem Eingegangenen läge', async () => {
    const id = await rechnung();
    await rechnungen.cancelInvoice(nurKennung(id), 'Storno');
    await zahlungen.createZahlung(BETRIEB, { invoiceId: id, datum: '2026-05-25', betrag: 200, art: 'Überweisung' });
    ohneErsteAntwort();
    const zurueck = { invoiceId: id, datum: '2026-05-28', betrag: -200, art: 'Überweisung' as const, versuch: versuch() };
    await zahlungen.createZahlung(BETRIEB, zurueck).catch(() => undefined);
    await zahlungen.createZahlung(BETRIEB, zurueck);
    expect(await eintraege(id)).toEqual([['Überweisung', -200], ['Überweisung', 200]]);
  }, 60_000);

  it('Zahlung mit Skonto: beide Zeilen einmal', async () => {
    const id = await rechnung(1000, { skontoProzent: 2, skontoBis: '2026-05-14' });
    ohneErsteAntwort();
    const zahlung = { invoiceId: id, datum: '2026-05-10', betrag: 980, art: 'Überweisung' as const, versuch: versuch() };
    await zahlungen.createZahlungMitSkonto(BETRIEB, zahlung, 20).catch(() => undefined);
    await zahlungen.createZahlungMitSkonto(BETRIEB, zahlung, 20);
    expect(await eintraege(id)).toEqual([['Skonto', 20], ['Überweisung', 980]]);
  }, 60_000);

  it('dieselbe Kennung mit anderem Betrag bucht nichts und sagt, was schon da ist', async () => {
    const id = await rechnung();
    const kennungen = versuch();
    const zahlung = { invoiceId: id, datum: '2026-05-10', art: 'Überweisung' as const, versuch: kennungen };
    await zahlungen.createZahlung(BETRIEB, { ...zahlung, betrag: 400 });
    await expect(zahlungen.createZahlung(BETRIEB, { ...zahlung, betrag: 300 }))
      .rejects.toMatchObject({ code: 'SL409', message: expect.stringMatching(/400,00/) });
    expect(await eintraege(id)).toEqual([['Überweisung', 400]]);
  }, 60_000);

  it('gleich geblieben: zwei echte Zahlungen gleicher Höhe am selben Tag gehen beide durch', async () => {
    const id = await rechnung();
    const zahlung = { invoiceId: id, datum: '2026-05-10', betrag: 300, art: 'Überweisung' as const };
    await zahlungen.createZahlung(BETRIEB, { ...zahlung, versuch: versuch() });
    await zahlungen.createZahlung(BETRIEB, { ...zahlung, versuch: versuch() });
    // Und ohne Kennung, wie eine ältere App-Version schreibt.
    await zahlungen.createZahlung(BETRIEB, zahlung);
    expect(await eintraege(id)).toEqual([['Überweisung', 300], ['Überweisung', 300], ['Überweisung', 300]]);
  }, 60_000);

  it('gleich geblieben: weist die Datenbank ab, kommt ihr Grund und nichts ist gebucht', async () => {
    const id = await rechnung();
    await expect(zahlungen.createZahlung(BETRIEB, {
      invoiceId: id, datum: '2026-05-10', betrag: -50, art: 'Überweisung', versuch: versuch(),
    })).rejects.toThrow(/höchstens, was eingegangen ist/);
    expect(await eintraege(id)).toEqual([]);
  }, 60_000);
});
