/**
 * DIE BLÖCKE DER STARTSEITE FRAGEN GLEICHZEITIG (Ladezeit, 19.10.2026).
 *
 * Mannschaft, Buchhaltung und Leitung fragten in sich nacheinander: die
 * Urlaubsanträge erst nach den Buchungstagen, die Sonderurlaube erst nach den
 * Urlaubsanträgen, die Scheine erst nach den Rechnungen, die Wartungen erst
 * nach dem Budget. Keiner wartet auf den anderen; jeder Weg durchs Netz kam
 * so obendrauf.
 *
 * Gegenprobe: gegen den Stand davor ist jede zweite Frage erst gestellt, wenn
 * die erste geantwortet hat — `vi.waitFor` läuft dann ab (rot). Gleich
 * bleibt: was herauskommt.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const offen: Record<string, (w: unknown) => void> = {};
const gefragt: string[] = [];
const spaeter = <T>(name: string) => () => {
  gefragt.push(name);
  return new Promise<T>((r) => { offen[name] = r as (w: unknown) => void; });
};

vi.mock('@/lib/db/users', () => ({
  getUserByUid: vi.fn(async () => null),
  listUsers: vi.fn(async () => []),
}));
vi.mock('@/lib/db/timeEntries', () => ({
  listOwnEntriesSince: vi.fn(async () => []),
  listOwnEntriesInRange: vi.fn(async () => []),
  buchungstage: vi.fn(spaeter('buchungstage')),
}));
vi.mock('@/lib/db/vacations', () => ({
  listOpenVacations: vi.fn(spaeter('urlaub')),
  listAbwesendInRange: vi.fn(async () => []),
}));
vi.mock('@/lib/db/freistellungen', () => ({ listOffeneFreistellungen: vi.fn(spaeter('freistellungen')) }));
vi.mock('@/lib/db/forderungen', () => ({ startseiteForderungen: vi.fn(spaeter('forderungen')) }));
vi.mock('@/lib/db/invoices', () => ({
  listUnpaidInvoiceKoepfe: vi.fn(spaeter('unbezahlt')),
  listUnpaidInvoices: vi.fn(spaeter('ganzeRechnungen')),
  listInvoicesByIds: vi.fn(spaeter('rechnungenDerZahlungen')),
  listGarantienEndenIn: vi.fn(async () => []),
  rueckgabenNachRechnung: vi.fn(async () => []),
  // „Nicht verrechnet“ über alle Scheine (P3): seit L22 nur Zahl und Alte, gezählt in der Datenbank.
  scheineUnverrechnetStand: vi.fn(spaeter('scheine')),
}));
vi.mock('@/lib/db/zahlungen', () => ({
  listZahlungenImZeitraum: vi.fn(async () => [{ id: 'z1', invoiceId: 'r1', betrag: 100, art: 'Überweisung', datum: '2026-10-10' }]),
}));
vi.mock('@/lib/db/workSheets', () => ({
  listOwnWorkSheetsSince: vi.fn(async () => []),
  listRecentWorkSheets: vi.fn(spaeter('ganzeScheine')),
  scheineOhneBuchung: vi.fn((heute: string, ab: number, anzahl: number) => spaeter(`ohneBuchung ${heute} ${ab} ${anzahl}`)()),
}));
vi.mock('@/lib/db/projects', () => ({
  startseiteBaustellen: vi.fn(spaeter('projekte')),
  startseiteBudget: vi.fn(spaeter('budget')),
  listProjectsByNumbers: vi.fn(async () => []),
}));
// Seit 15.11.2026 die Zahl und die ersten aus der Datenbank (`wartungen_faellig_stand`) — gleich mit den Vorschlägen.
vi.mock('@/lib/db/wartungen', () => ({ wartungenFaelligStand: vi.fn(spaeter('wartungen')), wartungErledigtVorschlaege: vi.fn(async () => []) }));

const { team, buchhaltung, leitung } = await import('@/features/dashboard/start/laden');
const k = { user: { uid: 'gf', companyId: 'c1', role: 'Geschäftsführung' as const, name: 'Chefin' }, company: null, heute: '2026-10-10' };

/** Eine Baustelle, über Budget — was `startseite_baustellen` und `startseite_budget` melden. */
const BAUSTELLEN = { aktiv: 1, ende: { anzahl: 0, zeilen: [] }, ohneLeitung: { anzahl: 0, zeilen: [] } };
const BUDGET = { ueber: 1, nah: 0, zeilen: [{ projectNumber: 'B-1', customerName: 'Huber', estimatedHours: 10, minuten: 660, pct: 110 }] };

/** Die Belegschaft der Attrappe ist leer: außer der Chefin entscheidet niemand. */
const KEINE_ANDEREN = { urlaub: false, unbezahlt: false, sonderurlaub: false };

beforeEach(() => {
  gefragt.length = 0;
  for (const n of Object.keys(offen)) delete offen[n];
});

describe('Startseite: Blöcke fragen gleichzeitig', () => {
  it('Mannschaft: Buchungstage, Urlaubsanträge und Sonderurlaube zugleich', async () => {
    const lauf = team(k, { luecken: true, urlaub: true, freistellungen: true });
    await vi.waitFor(() => expect(gefragt).toEqual(expect.arrayContaining(['buchungstage', 'urlaub', 'freistellungen'])));
    offen.buchungstage([]);
    offen.urlaub([{ id: 'u1' }]);
    offen.freistellungen([{ id: 'f1' }]);
    const d = await lauf;
    // Dazu, wer außer ihr entscheidet (Vier Augen) — in diesem Betrieb niemand.
    expect(d).toEqual({ team: [], antraege: [{ id: 'u1' }], freistellungen: [{ id: 'f1' }], entscheidenAndere: KEINE_ANDEREN });
  });

  it('Mannschaft: fertig erst, wenn jede Frage geantwortet hat', async () => {
    const lauf = team(k, { luecken: false, urlaub: true, freistellungen: true });
    await vi.waitFor(() => expect(gefragt).toEqual(expect.arrayContaining(['urlaub', 'freistellungen'])));
    offen.freistellungen([]);
    // Ohne Antwort auf die Urlaubsanträge ist der Block nicht fertig.
    let fertig = false;
    void lauf.then(() => { fertig = true; });
    await new Promise((r) => setTimeout(r, 20));
    expect(fertig).toBe(false);
    offen.urlaub([]);
    await expect(lauf).resolves.toEqual({ antraege: [], freistellungen: [], entscheidenAndere: KEINE_ANDEREN });
  });

  it('Buchhaltung: Scheine neben den Rechnungen, die Rechnungen hinter den Zahlungen ohne auf die offenen zu warten', async () => {
    const lauf = buchhaltung(k, { rechnungen: true, scheine: true });
    await vi.waitFor(() => expect(gefragt).toEqual(expect.arrayContaining(['forderungen', 'scheine', 'rechnungenDerZahlungen'])));
    offen.forderungen({ mahnungen: { anzahl: 0, zeilen: [] }, ueberfaelligNichtMahnbar: { anzahl: 0, zeilen: [] }, ruecklassBald: { anzahl: 0, summe: 0, zeilen: [] },
      kennzahlen: { offenSumme: 0, offenAnzahl: 0, faelligSumme: 0, ueberAnzahl: 0, aeltesteFaellig: null } });
    offen.rechnungenDerZahlungen([{ id: 'r1', invoiceNumber: 'RE-1', paymentStatus: 'Bezahlt' }]);
    offen.scheine({ anzahl: 1, alt: 1, aeltester: '2026-09-01' });
    const d = await lauf;
    expect(d.bezahltImMonat).toEqual({ summe: 100, anzahl: 1 });
    expect(d.zahlungenHeute?.[0].rechnung).toEqual(expect.objectContaining({ invoiceNumber: 'RE-1' }));
    expect(d.unverrechnet).toEqual({ anzahl: 1, alt: 1 });
  });

  /*
    P-9: die Zahl der Scheine mit Stunden ohne Buchung — ohne die Scheine
    selbst (Seite 0) und gleich mit den anderen Fragen. Ohne Zeiterfassung
    stünde jeder Schein als ungebucht da; dann wird nicht gefragt.
  */
  it('Buchhaltung: fragt die Scheine mit Stunden ohne Buchung gleich mit, nur die Zahlen (P-9)', async () => {
    const lauf = buchhaltung(k, { rechnungen: false, scheine: true, ohneBuchung: true });
    await vi.waitFor(() => expect(gefragt).toEqual(expect.arrayContaining(['scheine', 'ohneBuchung 2026-10-10 0 0'])));
    offen.scheine({ anzahl: 0, alt: 0, aeltester: null });
    offen['ohneBuchung 2026-10-10 0 0']({ anzahl: 3, minuten: 750, zuJung: 1, seite: [] });
    expect((await lauf).ohneBuchung).toEqual({ anzahl: 3, minuten: 750 });
  });

  it('Gegenprobe: ohne Zeiterfassung, im Einblick oder ohne Scheine wird nicht danach gefragt (P-9)', async () => {
    const ohneModul = { ...k, company: { id: 'c1', name: 'C', modules: { zeiterfassung: false } } as never };
    for (const lauf of [
      () => buchhaltung(ohneModul, { rechnungen: false, scheine: false, ohneBuchung: true }),
      () => buchhaltung(k, { rechnungen: false, scheine: false, ohneBuchung: false }),
    ]) expect((await lauf()).ohneBuchung).toBeUndefined();
    expect(gefragt).toEqual([]);
  });

  it('Buchhaltung: für „nicht verrechnet“ nur die Köpfe der Scheine — ohne Stunden, Material und Fotos', async () => {
    const lauf = buchhaltung(k, { rechnungen: false, scheine: true });
    await vi.waitFor(() => expect(gefragt).toContain('scheine'));
    offen.scheine({ anzahl: 0, alt: 0, aeltester: null });
    await lauf;
    expect(gefragt).not.toContain('ganzeScheine');
  });

  /*
    Nachweis mit dreifachem Bestand (19.10.2026): die offenen Rechnungen
    kamen mit Positionen und Abdeckung — eine Anfrage später, auf dem Weg,
    an dem die Startseite steht. Gegenprobe: gegen den Stand davor fragt sie
    die ganzen Rechnungen (rot).
  */
  // Seit 15.11.2026 (B3) wertet die Edge Function `startseite-forderungen` aus; die Startseite fragt sie gleich mit.
  it('Buchhaltung: Summen und Mahnlauf vom Server — weder Köpfe noch ganze Rechnungen im Browser', async () => {
    const lauf = buchhaltung(k, { rechnungen: true, scheine: false });
    await vi.waitFor(() => expect(gefragt).toEqual(expect.arrayContaining(['forderungen', 'rechnungenDerZahlungen'])));
    const stand = { mahnungen: { anzahl: 1, zeilen: [] }, ueberfaelligNichtMahnbar: { anzahl: 0, zeilen: [] }, ruecklassBald: { anzahl: 0, summe: 0, zeilen: [] },
      kennzahlen: { offenSumme: 0, offenAnzahl: 0, faelligSumme: 100, ueberAnzahl: 1, aeltesteFaellig: '2026-09-01' } };
    offen.forderungen(stand);
    offen.rechnungenDerZahlungen([]);
    const d = await lauf;
    expect(d.forderungen).toEqual(stand);
    expect(gefragt).not.toContain('ganzeRechnungen');
    expect(gefragt).not.toContain('unbezahlt');
  });

  it('Leitung: Wartungen und Budgetstand gehen mit den Baustellen los', async () => {
    const lauf = leitung(k, { einsatzplanung: false, wartung: true, budget: true });
    await vi.waitFor(() => expect(gefragt).toEqual(expect.arrayContaining(['projekte', 'wartungen', 'budget'])));
    const stand = { ohne: { anzahl: 1, ueberfaellig: 0, zeilen: [{ id: 'w1' }] }, eingeplant: { anzahl: 0, ueberfaellig: 0, zeilen: [] } };
    offen.wartungen(stand);
    offen.projekte(BAUSTELLEN);
    offen.budget(BUDGET);
    const d = await lauf;
    expect(d.wartungen).toEqual(stand);
    expect(d.budget).toMatchObject({ ueber: 1, nah: 0 });
  });

  /*
    Nachweis mit dreifachem Bestand (19.10.2026): der Budgetstand wartete auf
    den ganzen Block — Belegschaft, Einsätze, Abwesenheiten. Seit P-3 fragt er
    die Datenbank selbst und wartet auch nicht mehr auf die Baustellen.
  */
  it('Leitung: der Budgetstand wartet weder auf die Belegschaft noch auf die Baustellen', async () => {
    const lauf = leitung({ ...k, belegschaft: spaeter('belegschaft') }, { einsatzplanung: false, wartung: false, budget: true });
    await vi.waitFor(() => expect(gefragt).toEqual(expect.arrayContaining(['projekte', 'belegschaft', 'budget'])));
    offen.projekte(BAUSTELLEN);
    offen.budget(BUDGET);
    offen.belegschaft([]);
    expect((await lauf).budget).toMatchObject({ ueber: 1, nah: 0 });
  });

  it('Leitung: scheitert der Budgetstand, fehlt nur er; scheitern die Baustellen, scheitert der Block wie bisher', async () => {
    const budgetFehlt = leitung(k, { einsatzplanung: false, wartung: false, budget: true });
    await vi.waitFor(() => expect(gefragt).toEqual(expect.arrayContaining(['projekte', 'budget'])));
    offen.projekte(BAUSTELLEN);
    offen.budget(Promise.reject(new Error('kein Zugriff')));
    const d = await budgetFehlt;
    expect(d.budget).toBeUndefined();
    expect(d.baustellen).toEqual(BAUSTELLEN);

    const projekte = await import('@/lib/db/projects');
    vi.mocked(projekte.startseiteBaustellen).mockRejectedValueOnce(new Error('kein Netz'));
    vi.mocked(projekte.startseiteBudget).mockResolvedValueOnce(BUDGET);
    await expect(leitung(k, { einsatzplanung: false, wartung: false, budget: true })).rejects.toThrow('kein Netz');
  });

  it('Leitung: ohne Budgetrecht wird der Budgetstand nicht gefragt', async () => {
    const lauf = leitung(k, { einsatzplanung: false, wartung: false, budget: false });
    await vi.waitFor(() => expect(gefragt).toContain('projekte'));
    offen.projekte(BAUSTELLEN);
    expect((await lauf).budget).toBeUndefined();
    expect(gefragt).not.toContain('budget');
  });
});
