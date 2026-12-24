/**
 * Urlaub und Personendaten — die Datenbankfunde der Prüfung vom 24.12.2026.
 *
 * 1 Betriebsurlaub, in dem jemand austritt · 4 die gebuchten Tage je Abschnitt
 * · 5 Name, Tage und Zeitguthaben aus der Akte · 6 ein offener Nachweis hält
 * die Löschung auf. Je Thema ein eigener Betrieb, feste Tage.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { admin, betriebAnlegen, konto, type Konto } from './helfer';

type Buchung = { date: string; status: string };
const tageVon = async (uid: string, von: string, bis: string) => {
  const { data } = await admin.from('time_entries').select('date, status').eq('user_id', uid)
    .gte('date', von).lte('date', bis).order('date');
  return ((data ?? []) as Buchung[]).filter((t) => t.status === 'Urlaub').map((t) => t.date);
};
const antraegeVon = async (uid: string) => {
  const { data } = await admin.from('vacations').select('id, von, bis, tage').eq('user_id', uid).order('von');
  return (data ?? []).map((v) => ({ ...v, tage: Number(v.tage) })) as { id: string; von: string; bis: string; tage: number }[];
};

describe('Fund 1: Austritt während des Betriebsurlaubs', () => {
  const B = 'dez-austritt';
  const W = { von: '2026-12-24', bis: '2027-01-08' };
  let chef: Konto; let buch: Konto; let bleibt: Konto; let geht: Konto; let weg: Konto; let neu: Konto;
  let kennung = '';

  beforeAll(async () => {
    await betriebAnlegen(B);
    chef = await konto(B, 'Geschäftsführung', 'dachef');
    buch = await konto(B, 'Buchhaltung', 'dabuch');
    bleibt = await konto(B, 'Mitarbeiter', 'dableibt');
    geht = await konto(B, 'Mitarbeiter', 'dageht');
    weg = await konto(B, 'Mitarbeiter', 'daweg');
    neu = await konto(B, 'Mitarbeiter', 'daneu');
    await admin.from('users').update({ austritt: '2026-12-31' }).eq('id', geht.uid);
    await admin.from('users').update({ austritt: '2026-12-18' }).eq('id', weg.uid);
    await admin.from('users').update({ app_start_date: '2027-01-04' }).eq('id', neu.uid);
  }, 120_000);

  it('die Person bekommt Urlaub bis zum letzten Arbeitstag, alle anderen bis zum Ende', async () => {
    const { data, error } = await buch.client.rpc('betriebsurlaub_anlegen', {
      p_von: W.von, p_bis: W.bis, p_bezeichnung: 'Weihnachten', p_abbuchen: true, p_name: 'Büro', p_ausgenommen: [chef.uid, buch.uid],
    });
    expect(error).toBeNull();
    kennung = (data as { id: string }).id;
    // 24., 28.–31.12. mit halbem 24. und 31.
    expect(await antraegeVon(geht.uid)).toMatchObject([{ von: '2026-12-24', bis: '2026-12-31', tage: 4 }]);
    expect(await tageVon(geht.uid, W.von, W.bis)).toEqual(['2026-12-24', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']);
    // Wer vorher austritt, bekommt nichts — und hält niemanden auf.
    expect(await antraegeVon(weg.uid)).toEqual([]);
  });

  it('bleibt gleich: ohne Austritt der ganze Zeitraum, ein Eintritt mitten drin ab dem Eintritt', async () => {
    expect(await antraegeVon(bleibt.uid)).toMatchObject([{ von: W.von, bis: W.bis, tage: 8 }]);
    expect(await antraegeVon(neu.uid)).toMatchObject([{ von: '2027-01-04', bis: W.bis, tage: 4 }]);
  });

  it('wird der Austritt aufgehoben, kommen die Tage danach dazu — keiner doppelt', async () => {
    const { error } = await chef.client.from('users').update({ austritt: null }).eq('id', geht.uid);
    expect(error).toBeNull();
    expect(await antraegeVon(geht.uid)).toMatchObject([
      { von: '2026-12-24', bis: '2026-12-31', tage: 4 }, { von: '2027-01-01', bis: W.bis, tage: 4 }]);
    expect(await tageVon(geht.uid, W.von, W.bis)).toHaveLength(9);
    // Noch einmal speichern ändert nichts; wer nie ausgetreten ist, bekommt nichts dazu.
    await chef.client.from('users').update({ app_start_date: '2026-01-01' }).eq('id', geht.uid);
    await chef.client.from('users').update({ app_start_date: '2026-01-01' }).eq('id', bleibt.uid);
    expect(await antraegeVon(geht.uid)).toHaveLength(2);
    expect(await antraegeVon(bleibt.uid)).toHaveLength(1);
  });

  it('ein abgeschlossener Monat hält das Berichtigen des Austritts nicht auf', async () => {
    await admin.from('companies').update({ zeit_monatsabschluss: true }).eq('id', B);
    const zu = await admin.from('zeit_monatsabschluesse').insert({ company_id: B, monat: '2026-12-01', aktion: 'abgeschlossen', von_name: 'Büro' });
    expect(zu.error).toBeNull();
    const { error } = await chef.client.from('users').update({ austritt: null }).eq('id', weg.uid);
    expect(error).toBeNull();
    expect(await antraegeVon(weg.uid)).toMatchObject([{ von: '2027-01-01', bis: W.bis, tage: 4 }]);
    await admin.from('companies').update({ zeit_monatsabschluss: false }).eq('id', B);
  });

  it('das Löschen nimmt beide Anträge zurück und zählt Personen, nicht Anträge', async () => {
    const { data, error } = await buch.client.rpc('betriebsurlaub_loeschen', { p_id: kennung });
    expect(error).toBeNull();
    expect(data).toMatchObject({ mitarbeiter: 4 });
    expect(await antraegeVon(geht.uid)).toEqual([]);
    expect(await tageVon(geht.uid, W.von, W.bis)).toEqual([]);
  });
});

describe('Fund 4: urlaub_teile — die gebuchten Tage je Abschnitt', () => {
  const B = 'dez-teile';
  let chef: Konto; let buch: Konto; let anna: Konto; let bert: Konto; let entscheider: Konto; let fremd: Konto;
  const teile = async (k: Konto, uid: string) => {
    const { data, error } = await k.client.rpc('urlaub_teile', { p_user: uid });
    expect(error).toBeNull();
    return ((data ?? []) as { von: string; tage: number }[]).map((t) => ({ von: t.von, tage: Number(t.tage) }));
  };

  beforeAll(async () => {
    await betriebAnlegen(B);
    await betriebAnlegen('dez-teile-fremd');
    chef = await konto(B, 'Geschäftsführung', 'dtchef');
    buch = await konto(B, 'Buchhaltung', 'dtbuch');
    anna = await konto(B, 'Mitarbeiter', 'dtanna');
    bert = await konto(B, 'Mitarbeiter', 'dtbert');
    entscheider = await konto(B, 'Mitarbeiter', 'dtentsch');
    fremd = await konto('dez-teile-fremd', 'Geschäftsführung', 'dtfremd');
    await admin.from('companies').update({ vacation_approvers: [entscheider.uid] }).eq('id', B);
    // Eigener Urlaub 4.–8.1. steht schon; der Betriebsurlaub überspringt ihn.
    const eigener = await buch.client.rpc('urlaub_eintragen', { p_user: anna.uid, p_von: '2027-01-04', p_bis: '2027-01-08' });
    expect(eigener.error).toBeNull();
    const zu = await buch.client.rpc('betriebsurlaub_anlegen', {
      p_von: '2026-12-24', p_bis: '2027-01-08', p_bezeichnung: 'Weihnachten', p_abbuchen: true, p_name: 'Büro', p_ausgenommen: [],
    });
    expect(zu.error).toBeNull();
  }, 120_000);

  it('übersprungene Tage zählen nicht: alles im Dezember, nichts im Jänner', async () => {
    expect(await teile(anna, anna.uid)).toEqual([{ von: '2026-12-24', tage: 4 }]);
    expect(await teile(bert, bert.uid)).toEqual([{ von: '2026-12-24', tage: 4 }, { von: '2027-01-04', tage: 4 }]);
  });

  it('mit Verfallstag wird auch dort geteilt, ohne ihn nicht', async () => {
    const r = await buch.client.rpc('urlaub_eintragen', { p_user: bert.uid, p_von: '2027-04-26', p_bis: '2027-05-05' });
    expect(r.error).toBeNull();
    expect(await teile(bert, bert.uid)).toHaveLength(2);
    await admin.from('companies').update({ urlaub_uebertrag: 'stichtag', urlaub_stichtag: '04-30' }).eq('id', B);
    expect((await teile(bert, bert.uid)).filter((t) => t.von >= '2027-04')).toEqual([
      { von: '2027-04-26', tage: 5 }, { von: '2027-05-03', tage: 3 }]);
    await admin.from('companies').update({ urlaub_uebertrag: 'verjaehrung', urlaub_stichtag: null }).eq('id', B);
  });

  it('lesen dürfen es die Person, die Führung, das Büro und wer entscheidet — sonst niemand', async () => {
    for (const k of [chef, buch, entscheider]) expect(await teile(k, bert.uid)).toHaveLength(2);
    expect(await teile(anna, bert.uid)).toEqual([]);
    expect(await teile(fremd, bert.uid)).toEqual([]);
  });
});

describe('Fund 5: Angaben im eigenen Antrag kommen aus der Akte', () => {
  const B = 'dez-angaben';
  let buch: Konto; let max: Konto;

  beforeAll(async () => {
    await betriebAnlegen(B);
    buch = await konto(B, 'Buchhaltung', 'dnbuch');
    max = await konto(B, 'Mitarbeiter', 'dnmax');
    await admin.from('users').update({
      name: 'Max Muster', weekly_target_hours: 38.5, work_days: [1, 2, 3, 4, 5], app_start_date: '2026-12-01',
      tagessoll: { 1: 8, 2: 8, 3: 8, 4: 8, 5: 6.5 },
    }).eq('id', max.uid);
  }, 120_000);

  const anlegen = async (zeile: Record<string, unknown>) => {
    const { data, error } = await max.client.from('vacations').insert({
      company_id: B, user_id: max.uid, user_name: 'Chefin', tage: 0, status: 'Beantragt', saldo_bei_antrag: 999, ...zeile,
    }).select('*').single();
    expect(error).toBeNull();
    return data as Record<string, unknown>;
  };

  it('Urlaub: Name und Tage gerechnet, kein Zeitguthaben', async () => {
    // Do 24.12. halb, Fr/Sa/So frei, Mo 28.–Mi 30.12.
    const z = await anlegen({ von: '2026-12-24', bis: '2026-12-30', art: 'Urlaub' });
    expect(z).toMatchObject({ user_name: 'Max Muster', saldo_bei_antrag: null });
    expect(Number(z.tage)).toBe(3.5);
  });

  it('Zeitausgleich: Tage, Stunden und Guthaben gerechnet — ganztags und stundenweise', async () => {
    const ganz = await anlegen({ von: '2027-02-04', bis: '2027-02-05', art: 'Zeitausgleich', za_stunden: 1 });
    expect(ganz.user_name).toBe('Max Muster');
    expect([Number(ganz.tage), Number(ganz.za_stunden)]).toEqual([2, 14.5]);
    const { data: salden } = await max.client.rpc('zeitkonto_salden', { p_user: max.uid });
    expect(Number(ganz.saldo_bei_antrag)).toBe(Number((salden as { saldo_h: number }[])[0].saldo_h));
    const halb = await anlegen({ von: '2027-02-08', bis: '2027-02-08', art: 'Zeitausgleich', za_von: '13:00', za_bis: '16:20', za_stunden: 0 });
    expect([Number(halb.tage), Number(halb.za_stunden)]).toEqual([1, 3.33]);
  });

  it('der Name am Antrag lässt sich nachher nicht ändern, zurückziehen geht weiter', async () => {
    const z = await anlegen({ von: '2027-03-01', bis: '2027-03-02', art: 'Urlaub' });
    const um = await max.client.from('vacations').update({ user_name: 'Chefin' }).eq('id', z.id as string);
    expect(um.error?.code).toBe('42501');
    expect((await max.client.from('vacations').delete().eq('id', z.id as string)).error).toBeNull();
  });

  it('eigene Zeitbuchung: neu mit dem Namen aus der Akte, nachträglich nicht umzubenennen', async () => {
    const id = crypto.randomUUID();
    const neu = await max.client.from('time_entries').insert({
      id, company_id: B, user_id: max.uid, user_name: 'Fremder Name', date: '2026-12-10', status: 'Anwesend',
      start_time: '07:00', end_time: '12:00', break_duration: 0,
    });
    expect(neu.error).toBeNull();
    const name = async () => (await admin.from('time_entries').select('user_name').eq('id', id).single()).data?.user_name;
    expect(await name()).toBe('Max Muster');
    const um = await max.client.from('time_entries').update({ user_name: 'Fremder Name' }).eq('id', id);
    expect(um.error?.code).toBe('42501');
    // Alles andere an der eigenen Buchung geht wie bisher — auch nach einer Umbenennung der Person.
    await admin.from('users').update({ name: 'Max Neu' }).eq('id', max.uid);
    expect((await max.client.from('time_entries').update({ comment: 'Therme' }).eq('id', id)).error).toBeNull();
    expect(await name()).toBe('Max Muster');
    expect((await max.client.from('time_entries').update({ user_name: 'Max Neu' }).eq('id', id)).error).toBeNull();
    await admin.from('users').update({ name: 'Max Muster' }).eq('id', max.uid);
    // Ein fremder Name geht auch neben bestehenden Buchungen nicht.
    const andere = crypto.randomUUID();
    await max.client.from('time_entries').insert({
      id: andere, company_id: B, user_id: max.uid, user_name: 'Chefin', date: '2026-12-09', status: 'Anwesend',
      start_time: '07:00', end_time: '12:00', break_duration: 0,
    });
    expect((await admin.from('time_entries').select('user_name').eq('id', andere).single()).data?.user_name).toBe('Max Muster');
  });

  it('bleibt gleich: beim Aufteilen einer Buchung von vor einer Umbenennung behält der Tag einen Namen', async () => {
    expect((await admin.from('projects').insert(['N-1', 'N-2'].map((nr) => ({
      company_id: B, project_number: nr, customer_name: nr, status: 'Aktiv',
    })))).error).toBeNull();
    const id = crypto.randomUUID();
    expect((await admin.from('time_entries').insert({
      id, company_id: B, user_id: max.uid, user_name: 'Max Ledig', date: '2026-12-14', status: 'Anwesend',
      start_time: '07:00', end_time: '12:00', break_duration: 0, project_number: 'N-1',
    })).error).toBeNull();
    const r = await max.client.rpc('zeit_aufteilen', { p_id: id, p_teile: [{ project_number: 'N-2', minuten: 60 }] });
    expect(r.error).toBeNull();
    const { data } = await admin.from('time_entries').select('user_name').eq('user_id', max.uid).eq('date', '2026-12-14');
    expect(data).toEqual([{ user_name: 'Max Ledig' }, { user_name: 'Max Ledig' }]);
  });

  it('bleibt gleich: was das Büro für andere einträgt und was der Dienst schreibt', async () => {
    const id = crypto.randomUUID();
    expect((await buch.client.from('time_entries').insert({
      id, company_id: B, user_id: max.uid, user_name: 'Max M.', date: '2026-12-11', status: 'Anwesend',
      start_time: '07:00', end_time: '12:00', break_duration: 0,
    })).error).toBeNull();
    expect((await admin.from('time_entries').select('user_name').eq('id', id).single()).data?.user_name).toBe('Max M.');
    expect((await buch.client.from('time_entries').update({ user_name: 'Max Muster' }).eq('id', id)).error).toBeNull();
    const { data } = await admin.from('vacations').insert({
      company_id: B, user_id: max.uid, user_name: 'Altname', von: '2025-05-05', bis: '2025-05-06', tage: 7, status: 'Beantragt', art: 'Urlaub',
    }).select('user_name, tage').single();
    expect({ ...data, tage: Number(data?.tage) }).toEqual({ user_name: 'Altname', tage: 7 });
  });
});

describe('Fund 6: ein offener Nachweis hält die Löschung auf', () => {
  const B = 'dez-nachweis';
  let chef: Konto; let anna: Konto; let bert: Konto;
  const loeschen = (uid: string, pruefen: boolean) =>
    chef.client.rpc('person_loeschen', { p_art: 'mitarbeiter', p_id: uid, p_nur_pruefen: pruefen });
  let id = '';

  beforeAll(async () => {
    await betriebAnlegen(B);
    chef = await konto(B, 'Geschäftsführung', 'dwchef');
    anna = await konto(B, 'Mitarbeiter', 'dwanna');
    bert = await konto(B, 'Mitarbeiter', 'dwbert');
    const zeile = (k: Konto, pfad: string | null) => ({
      company_id: B, user_id: k.uid, user_name: 'x', art: 'pflegefreistellung', von: '2027-01-11', bis: '2027-01-12',
      status: 'Beantragt', nachweis_pfad: pfad,
    });
    const a = await admin.from('freistellungen').insert(zeile(anna, `${B}/${anna.uid}/x/attest.pdf`)).select('id').single();
    expect(a.error).toBeNull();
    id = a.data!.id as string;
    // Offen, aber ohne Datei: hält nichts auf.
    expect((await admin.from('freistellungen').insert(zeile(bert, null))).error).toBeNull();
    for (const k of [anna, bert]) await admin.from('users').update({ active: false }).eq('id', k.uid);
  }, 120_000);

  it('die Auskunft sagt, dass ein Nachweis gespeichert ist — ohne Pfad', async () => {
    const { data } = await chef.client.rpc('person_auskunft', { p_art: 'mitarbeiter', p_id: anna.uid });
    const text = JSON.stringify(data);
    expect(text).toContain('"nachweis_gespeichert":true');
    expect(text).not.toContain('attest.pdf');
  });

  it('die Vorschau nennt ihn, gelöscht wird erst nach der Entscheidung', async () => {
    const probe = await loeschen(anna.uid, true);
    expect(probe.error).toBeNull();
    expect((probe.data as { vorher: unknown[] }).vorher).toEqual([
      { was: 'Offener Antrag auf Sonderurlaub mit Nachweis', von: '2027-01-11', bis: '2027-01-12' }]);
    const echt = await loeschen(anna.uid, false);
    expect(echt.error?.code).toBe('55000');
    expect(echt.error?.message).toContain('Zuerst über den offenen Sonderurlaub entscheiden');

    const nein = await chef.client.rpc('freistellung_entscheiden', { p_id: id, p_entscheidung: 'Abgelehnt', p_grund: 'Austritt' });
    expect(nein.error).toBeNull();
    expect((nein.data as { nachweis: string }).nachweis).toContain('attest.pdf');
    const danach = await loeschen(anna.uid, false);
    expect(danach.error).toBeNull();
    expect(danach.data).toMatchObject({ geloescht: true, vorher: [] });
  });

  it('bleibt gleich: ein offener Antrag ohne Datei hält die Löschung nicht auf', async () => {
    const { data, error } = await loeschen(bert.uid, false);
    expect(error).toBeNull();
    expect(data).toMatchObject({ geloescht: true, vorher: [] });
  });
});
