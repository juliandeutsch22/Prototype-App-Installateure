import { test, expect } from '@playwright/test';
import { admin, ARTIKEL, BAUSTELLE, BETRIEB, BUERO, CHEFIN, MONTEUR } from './aufbau';
import { anmelden, keineFehlermeldung } from './helfer';

/**
 * Aus gebuchter Arbeitszeit wird eine Rechnung.
 *
 * DER WEG, AN DEM GELD HÄNGT. Er ist der längste der fünf und der einzige,
 * der etwas SPERRT: die Zeiteinträge, die auf die Rechnung wandern, werden
 * als verrechnet markiert und können nicht ein zweites Mal darauf. Bricht das
 * in der Mitte, steht dieselbe Stunde entweder zweimal auf einer Rechnung
 * oder gar nicht.
 *
 * DIE ZEITBUCHUNG KOMMT HIER AUS DER DATENBANK, nicht aus der Oberfläche.
 * Eine Prüfung, die erst den Monteur-Weg nachspielt, prüfte zwei Dinge auf
 * einmal und sagte bei Rot nicht, welches gemeint ist — und `zeitBuchen.spec`
 * prüft den Teil ohnehin schon.
 */
test.beforeEach(async () => {
  /*
    AB WERK OHNE RECHNUNGSARTEN. Der erste Weg unten ist der Alltag: eine
    Rechnung aus einer Baustelle. Dass die Auswahl dort gar nicht auftaucht,
    ist Teil der Zusage — der zweite Weg schaltet sie ausdrücklich ein.
  */
  await admin.from('companies').update({ rechnungsarten: false }).eq('id', BETRIEB);
  await admin.from('invoices').delete().eq('company_id', BETRIEB);
  await admin.from('time_entries').delete().eq('company_id', BETRIEB);
  /*
    SEIT DEM 23.10.2026 SCHLÄGT DIE RECHNUNG AUSGEGEBENES MATERIAL VOR — auch
    das, was andere Durchläufe auf dieser Baustelle angefordert oder
    eingeladen haben. Ohne Aufräumen hinge der Leistungszeitraum hier am
    Datum fremder Prüfungen.
  */
  await admin.from('material_orders').delete().eq('company_id', BETRIEB).eq('project_number', BAUSTELLE.nummer);
  await admin.from('einsatz_material').delete().eq('company_id', BETRIEB).eq('project_number', BAUSTELLE.nummer);
  /*
    AUCH DIE SCHEINE FREMDER WEGE (29.11.2026). Seit die Geldwege auch in
    Safari laufen (L-11), laufen sie im selben Durchgang NACH den Wegen des
    Monteurs — `scheinUnterschreiben` lässt einen unterschriebenen Schein von
    heute auf dieser Baustelle, und der stand in der Vorschau („Leistung bis“
    heute statt 15.09.). Nachgestellt mit webkit-telefon vor webkit-buero.
  */
  const { error: scheineWeg } = await admin.from('work_sheets').delete()
    .eq('company_id', BETRIEB).eq('project_number', BAUSTELLE.nummer);
  if (scheineWeg) throw new Error(scheineWeg.message);

  const { data: leute } = await admin
    .from('users').select('id').eq('email', MONTEUR.email).single();

  const { error } = await admin.from('time_entries').insert({
    // DIE KENNUNG KOMMT VOM GERÄT, nicht aus der Datenbank — die Spalte hat
    // bewusst keine Vorgabe (das ist die Bedingung fürs Nachsenden ohne
    // Empfang). Wer hier eine vergisst, bekommt genau diesen Fehler.
    id: crypto.randomUUID(),
    company_id: BETRIEB,
    user_id: leute!.id,
    user_name: MONTEUR.name,
    date: '2026-09-01',
    status: 'Anwesend',
    start_time: '07:00',
    end_time: '16:00',
    break_duration: 30,
    project_number: BAUSTELLE.nummer,
    source: 'manual',
  });
  if (error) throw new Error(error.message);
});

test('Das Büro stellt aus der gebuchten Zeit eine Rechnung', async ({ page, browser }) => {
  await anmelden(page, BUERO.email);

  await page.getByRole('link', { name: 'Rechnungen' }).first().click();
  // Seit der Linie „Lot“ öffnet die Hauptaktion im Seitenkopf das Formular.
  await page.getByRole('button', { name: 'Neue Rechnung' }).first().click();
  // Zwei Baustellen-Auswahlen auf der Seite: die Rechnung und daneben der
  // Zeitraum-Auszug. Gemeint ist die im Kasten „Neue Rechnung aus Baustelle".
  await page.locator('#invproj').selectOption(BAUSTELLE.nummer);
  /*
    UND DIE AUSWAHL DER ART IST GAR NICHT DA. Für einen Betrieb, der keine
    Anzahlungen stellt, sieht diese Maske aus wie vor Stufe 10.2 — das ist
    keine Kosmetik, sondern die Zusage, die den Schalter rechtfertigt.
  */
  await expect(page.locator('#inv-art')).toHaveCount(0);
  await page.getByRole('button', { name: 'Positionen zusammenstellen' }).click();

  await page.getByRole('button', { name: /Rechnung erstellen/ }).click();

  await expect(async () => {
    const { data } = await admin
      .from('invoices').select('invoice_number, project_number, total_netto, payment_status')
      .eq('company_id', BETRIEB);
    expect(data ?? []).toHaveLength(1);
    const r = (data ?? [])[0];
    expect(r.project_number).toBe(BAUSTELLE.nummer);
    expect(r.payment_status).toBe('Offen');
    // Nicht null: eine Rechnung über nichts wäre formal eine Rechnung und
    // fachlich ein Fehler — die gebuchten achteinhalb Stunden müssen drauf.
    expect(Number(r.total_netto)).toBeGreaterThan(0);
  }).toPass({ timeout: 25_000 });

  /*
    UND DIE STUNDE IST GESPERRT. Ohne diese Zeile prüfte der Durchlauf nur,
    dass eine Rechnung entsteht — die Doppelverrechnung, vor der die Sperre
    schützt, bliebe unbemerkt.
  */
  const { data: zeiten, error: zeitenFehler } = await admin
    .from('time_entries').select('is_billed, invoice_number').eq('company_id', BETRIEB);
  expect(zeitenFehler).toBeNull();
  expect(zeiten ?? []).toHaveLength(1);
  expect((zeiten ?? [])[0].is_billed).toBe(true);
  expect((zeiten ?? [])[0].invoice_number).toBeTruthy();

  /*
    UND JETZT KOMMT DAS GELD — der zweite Teil desselben Arbeitsablaufs.

    Eine Rechnung zu stellen ist erst die Hälfte; erledigt ist sie, wenn sie
    bezahlt ist. Genau diese Naht war bis Stufe 10.1 ein Haken ohne Beleg, und
    genau sie prüft kein Ansichtstest: dass der Eintrag im Dialog bis in die
    Datenbank durchgeht UND dort den Zahlungsstand der Rechnung ableitet.

    Gezahlt wird die HÄLFTE, nicht alles. „Teilbezahlt" ist der Zustand, den
    es vorher gar nicht geben konnte — und der, wegen dem der Mahnlauf früher
    den vollen Betrag forderte.
  */
  const { data: vorher } = await admin
    .from('invoices').select('id, total_brutto').eq('company_id', BETRIEB).single();
  const haelfte = Math.round((Number(vorher!.total_brutto) / 2) * 100) / 100;

  // Die Zeile öffnet das Seitenfenster der Rechnung; dort stehen die Handlungen (Linie „Lot“).
  await page.getByRole('button', { name: / RE-\d{4}-\d+$/ }).first().click();
  await page.getByRole('button', { name: 'Zahlung erfassen' }).click();

  const betrag = page.getByLabel(/^Betrag/);
  await betrag.fill(String(haelfte));
  await page.getByRole('button', { name: 'Zahlung eintragen' }).click();

  await expect(async () => {
    const { data } = await admin
      .from('invoices').select('payment_status, bezahlt_betrag').eq('company_id', BETRIEB).single();
    expect(data!.payment_status).toBe('Teilbezahlt');
    expect(Number(data!.bezahlt_betrag)).toBe(haelfte);
  }).toPass({ timeout: 25_000 });

  /*
    DIE RECHNUNG ANSEHEN — am Schreibtisch, wo dieser Lauf steht. Das Blatt
    dafür war bis zum 05.10.2026 ab Tablet-Breite ausgeblendet: der Menüpunkt
    und die Nummer öffneten es unsichtbar, und kein Ansichtstest sah das,
    weil jsdom kein CSS kennt.
  */
  // Der Zahlungsdialog bleibt nach dem Eintragen offen — er zeigt, was eingegangen ist.
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await page.getByRole('button', { name: / RE-\d{4}-\d+$/ }).first().click();
  const ansicht = page.getByRole('dialog', { name: /Rechnung RE-/ });
  await expect(ansicht).toBeVisible();
  // Nicht der Zahlungsstand: den zieht die Liste erst kurz nach der Datenbank nach.
  await expect(ansicht.getByRole('button', { name: 'PDF laden' })).toBeVisible();
  // „Schließen“ im Kopf des Seitenfensters.
  await ansicht.getByRole('button', { name: 'Schließen' }).last().click();
  await expect(ansicht).toHaveCount(0);

  // Und wieder auf, diesmal mit Esc zu.
  await page.getByRole('button', { name: / RE-\d{4}-\d+$/ }).first().click();
  await expect(ansicht).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ansicht).toHaveCount(0);

  await keineFehlermeldung(page);

  /*
    UND DIE RECHNUNG STEHT IM BELEGARCHIV (seit 05.10.2026) — als PDF, aus
    dem echten Browser. Erst hier läuft die PDF-Erzeugung mit der echten
    Tabellen-Bibliothek; der Ansichtstest ersetzt sie.
  */
  const { data: gestellt } = await admin
    .from('invoices').select('invoice_number').eq('company_id', BETRIEB).single();
  const chefin = await browser.newPage();
  await anmelden(chefin, CHEFIN.email);
  await chefin.goto('/settings/sicherung');
  const laden = chefin.waitForEvent('download');
  await chefin.getByRole('button', { name: 'Belegarchiv herunterladen' }).click();
  const datei = await laden;
  expect(datei.suggestedFilename()).toMatch(/Belegarchiv.*\.zip$/);
  const zip = await (await datei.createReadStream()).toArray();
  const inhalt = Buffer.concat(zip).toString('latin1');
  // Die Namen stehen unverschlüsselt im Verzeichnis, das PDF ungepackt dahinter.
  expect(inhalt).toContain(`Rechnungen/${gestellt!.invoice_number}.pdf`);
  expect(inhalt).toContain('%PDF');
  expect(inhalt).toContain('Rechnungsausgangsbuch_');
  await expect(chefin.getByText(/Im Archiv: 1 Rechnung, 0 Stornorechnungen/)).toBeVisible();
  await keineFehlermeldung(chefin);
  await chefin.close();
});


/**
 * Anzahlung zuerst, Schlussrechnung danach — der lange Weg einer Baustelle.
 *
 * WARUM DAS IM ECHTEN BROWSER STEHT UND NICHT NUR IM ANSICHTSTEST: hier
 * hängen drei Dinge aneinander, die jeweils einzeln geprüft sind und nur
 * zusammen die Steuerfalle vermeiden. Die Anzahlung darf keine Belege
 * verbrauchen, die Schlussrechnung muss sie zur Auswahl bekommen (aus einer
 * eigenen Abfrage, nicht aus der geladenen Liste), und die Datenbank muss die
 * Rechnung nachrechnen. Bricht eines davon, weist der Betrieb dieselbe Steuer
 * zweimal aus und schuldet sie zweimal (§ 11 Abs 12 UStG).
 */
test('Erst die Anzahlung, dann die Schlussrechnung mit Abzug', async ({ page }) => {
  // Dieser Betrieb arbeitet mit Anzahlungen und hat sie eingeschaltet.
  await admin.from('companies').update({ rechnungsarten: true }).eq('id', BETRIEB);

  await anmelden(page, BUERO.email);
  await page.getByRole('link', { name: 'Rechnungen' }).first().click();
  await page.getByRole('button', { name: 'Neue Rechnung' }).first().click();

  // --- Die Anzahlung: ein Betrag, keine Stunden.
  await page.locator('#invproj').selectOption(BAUSTELLE.nummer);
  await page.locator('#inv-art').selectOption('anzahlung');
  await page.getByRole('button', { name: 'Anzahlung vorbereiten' }).click();

  /*
    Klein gewählt, und das ist keine Willkür: die gebuchten achteinhalb
    Stunden sind die ganze Leistung dieser Baustelle. Läge die Anzahlung
    darüber, ginge die Schlussrechnung ins Minus — eine Gutschrift, die es
    hier nicht gibt und die die App zu Recht abweist.
  */
  await page.getByLabel('Einzelpreis Position 1').fill('100');
  await page.getByRole('button', { name: /Rechnung erstellen/ }).click();

  await expect(async () => {
    const { data } = await admin
      .from('invoices').select('id, art, total_brutto').eq('company_id', BETRIEB);
    expect(data ?? []).toHaveLength(1);
    expect((data ?? [])[0].art).toBe('anzahlung');
    expect(Number((data ?? [])[0].total_brutto)).toBe(120);
  }).toPass({ timeout: 25_000 });
  /*
    ERST WENN DIE MASKE FERTIG IST, weiterwählen. Die Rechnung steht in der
    Datenbank, bevor die Maske sich leert; wer dazwischen die nächste
    Baustelle wählt, verliert die Wahl an das Leeren — unter Last einmal
    geschehen, und dann wartete der Test eine Minute auf einen gesperrten Knopf.
  */
  await expect(page.getByText(/^Rechnung .+ erstellt$/)).toBeVisible();

  /*
    UND SIE HAT NICHTS GESPERRT. Das ist die Bedingung für den Abzug: hätte
    sie die Stunden mitgenommen, stünden sie in der Schlussrechnung nicht mehr
    — und der Abzug zöge sie ein zweites Mal ab.
  */
  const { data: zeiten } = await admin
    .from('time_entries').select('is_billed').eq('company_id', BETRIEB);
  expect((zeiten ?? [])[0].is_billed).not.toBe(true);

  // --- Die Schlussrechnung: die ganze Leistung, abzüglich der Anzahlung.
  await page.locator('#invproj').selectOption(BAUSTELLE.nummer);
  await page.locator('#inv-art').selectOption('schluss');
  await page.getByRole('button', { name: 'Positionen zusammenstellen' }).click();

  /*
    DER ABZUG IST GESETZT, OHNE DASS JEMAND KLICKT (Testbericht 30.09.2026,
    K2) — und er lässt sich nicht abwählen. Im Pilotbetrieb ging eine
    Schlussrechnung ohne ihre Anzahlung hinaus, weil das Häkchen fehlte.
  */
  const abzug = page.getByRole('checkbox', { name: /brutto \(davon/ });
  await expect(abzug).toBeChecked();
  await expect(abzug).toBeDisabled();
  await expect(page.getByText('Restforderung brutto')).toBeVisible();

  await page.getByRole('button', { name: /Rechnung erstellen/ }).click();

  await expect(async () => {
    const { data } = await admin
      .from('invoices')
      .select('art, total_brutto, gesamt_brutto, vorrechnungen')
      .eq('company_id', BETRIEB)
      .eq('art', 'schluss');
    expect(data ?? []).toHaveLength(1);
    const r = (data ?? [])[0];
    expect((r.vorrechnungen as unknown[]) ?? []).toHaveLength(1);
    // Gefordert wird der Rest, ausgewiesen die ganze Leistung.
    expect(Number(r.gesamt_brutto) - Number(r.total_brutto)).toBe(120);
  }).toPass({ timeout: 25_000 });

  /*
    UND DIE SUMME DER FORDERUNGEN IST NIE GRÖSSER ALS DIE LEISTUNG. Das ist
    die Zahl, an der es auffiele, wenn die Schlussrechnung die Anzahlung nicht
    abzöge: der Betrieb forderte dann mehr, als er geleistet hat.
  */
  const { data: alle } = await admin
    .from('invoices').select('total_brutto, gesamt_brutto').eq('company_id', BETRIEB);
  const gefordert = (alle ?? []).reduce((sum, r) => sum + Number(r.total_brutto), 0);
  const leistung = (alle ?? []).reduce(
    (groesstes, r) => Math.max(groesstes, Number(r.gesamt_brutto ?? r.total_brutto)),
    0,
  );
  expect(gefordert).toBeLessThanOrEqual(leistung);

  await keineFehlermeldung(page);
});

/**
 * „Leistung bis“ als Stichtag (23.10.2026) — eine Regiebaustelle über Wochen
 * wird in Etappen verrechnet.
 *
 * IM ECHTEN BROWSER, weil erst die Datenbank zeigt, worum es geht: die
 * Buchung nach dem Stichtag bleibt UNVERRECHNET und kommt auf die nächste
 * Rechnung. Ein Ansichtstest sieht nur, was die Seite weiterreicht.
 */
test('Das Büro verrechnet bis zum Stichtag — spätere Zeit bleibt offen', async ({ page }) => {
  const { data: leute } = await admin
    .from('users').select('id').eq('email', MONTEUR.email).single();
  const spaeter = crypto.randomUUID();
  const { error } = await admin.from('time_entries').insert({
    id: spaeter,
    company_id: BETRIEB,
    user_id: leute!.id,
    user_name: MONTEUR.name,
    date: '2026-09-15',
    status: 'Anwesend',
    start_time: '07:00',
    end_time: '12:00',
    break_duration: 0,
    project_number: BAUSTELLE.nummer,
    source: 'manual',
  });
  if (error) throw new Error(error.message);

  await anmelden(page, BUERO.email);
  await page.getByRole('link', { name: 'Rechnungen' }).first().click();
  await page.getByRole('button', { name: 'Neue Rechnung' }).first().click();
  await page.locator('#invproj').selectOption(BAUSTELLE.nummer);
  await page.getByRole('button', { name: 'Positionen zusammenstellen' }).click();

  const bis = page.locator('#leistung-bis');
  await expect(bis).toHaveValue('2026-09-15');
  await bis.fill('2026-09-05');
  await expect(page.getByText(/Ein Beleg \(Stunden, Scheine oder Material\) in dieser Vorschau liegt nach dem 05\.09\.2026/)).toBeVisible();
  await page.getByRole('button', { name: 'Bis 05.09.2026 neu zusammenstellen' }).click();
  await expect(page.getByText(/in dieser Vorschau liegt nach/)).toHaveCount(0);
  await expect(bis).toHaveValue('2026-09-05');

  await page.getByRole('button', { name: /Rechnung erstellen/ }).click();

  await expect(async () => {
    const { data } = await admin
      .from('invoices').select('leistung_von, leistung_bis').eq('company_id', BETRIEB);
    expect(data ?? []).toHaveLength(1);
    expect(data![0].leistung_von).toBe('2026-09-01');
    expect(data![0].leistung_bis).toBe('2026-09-05');
  }).toPass({ timeout: 25_000 });

  const { data: zeiten } = await admin
    .from('time_entries').select('id, date, is_billed, invoice_number').eq('company_id', BETRIEB).order('date');
  expect((zeiten ?? []).map((z) => [z.date, z.is_billed === true, !!z.invoice_number])).toEqual([
    ['2026-09-01', true, true],
    ['2026-09-15', false, false],
  ]);
  expect((zeiten ?? [])[1].id).toBe(spaeter);
  await keineFehlermeldung(page);
});

/**
 * Alte, nicht verrechnete Stunden (23.10.2026) — von der Startseite bis zur
 * Rechnung.
 *
 * Die Buchung vom 01.09. hat keinen Schein. Bis hierher fiel sie nirgends
 * auf, solange niemand von sich aus eine Rechnung schrieb. Jetzt steht die
 * Baustelle auf der Startseite der Buchhaltung, die Zeile öffnet „Neue
 * Rechnung“ mit ihr, und nach dem Verrechnen ist sie aus der Liste.
 */
test('Alte, nicht verrechnete Stunden führen von der Startseite zur Rechnung', async ({ page }) => {
  await anmelden(page, BUERO.email);

  // Seit E22 eine Sammelzeile im Abschnitt „Nicht verrechnet“; bei einer Baustelle nennt sie den Kunden.
  const abschnitt = page.getByRole('region', { name: 'Nicht verrechnet' });
  await expect(abschnitt).toBeVisible();
  await abschnitt.getByRole('link', { name: new RegExp(`mit Stunden nicht verrechnet.*${BAUSTELLE.kunde}`) }).click();

  await expect(page).toHaveURL(/\/invoices$/);
  await expect(page.locator('#invproj')).toHaveValue(BAUSTELLE.nummer);
  await page.getByRole('button', { name: 'Positionen zusammenstellen' }).click();
  await page.getByRole('button', { name: /Rechnung erstellen/ }).click();

  await expect(async () => {
    const { data } = await admin
      .from('time_entries').select('is_billed').eq('company_id', BETRIEB);
    expect((data ?? []).map((z) => z.is_billed)).toEqual([true]);
  }).toPass({ timeout: 25_000 });

  // Die Karte holt die Stunden nach dem Anlegen neu — die Baustelle ist weg.
  await expect(page.getByText(/^Nicht verrechnete Leistung/)).toHaveCount(0);
  await page.goto('/');
  /*
    Die Geldzahlen kommen aus demselben Block wie die Stunden — erst dann ist
    die Antwort da. Gewartet wird auf den fertigen Inhalt der Startseite,
    nicht auf „Überfällig“: ohne überfällige Rechnung steht dieser Eintrag
    seit der Stand-Zeile (E22) gar nicht da.
  */
  await expect(page.locator('.wert-erscheint')).toBeVisible();
  await expect(page.getByRole('link', { name: /mit Stunden nicht verrechnet/ })).toHaveCount(0);
  await keineFehlermeldung(page);
});

/**
 * Ein Schein nur mit Stunden (Gesamtanalyse 12.11.2026, A1 und A2).
 *
 * Nachgestellt in der laufenden App: Schein ohne Material unterschrieben,
 * Rechnung über alle Stunden erstellt — der Schein stand danach weiter unter
 * „Nicht verrechnete Leistung“, weil die Rechnung nur Scheine mit Material
 * verknüpfte. Und vorher stand dieselbe Baustelle dort zweimal: als Schein
 * und als Stunden. Jetzt einmal, und nach der Rechnung gar nicht mehr.
 */
test('Ein Schein nur mit Stunden steht einmal da und ist nach der Rechnung verrechnet', async ({ page }) => {
  const schein = crypto.randomUUID();
  const { data: leute } = await admin.from('users').select('id').eq('email', MONTEUR.email).single();
  // Erst als Entwurf: ein unterschriebener Schein nimmt keine Zeilen mehr an.
  const { error } = await admin.from('work_sheets').insert({
    id: schein, company_id: BETRIEB, project_number: BAUSTELLE.nummer, customer_name: BAUSTELLE.kunde,
    datum: '2026-09-01', status: 'Entwurf', abrechnung: 'Regie',
    erstellt_von_uid: leute!.id, erstellt_von_name: MONTEUR.name,
  });
  if (error) throw new Error(error.message);
  try {
    const { error: z } = await admin.from('work_sheet_hours').insert({
      company_id: BETRIEB, work_sheet_id: schein, position: 0, datum: '2026-09-01',
      mitarbeiter: MONTEUR.name, von: '07:00', bis: '16:00', pause_min: 30, minuten: 510,
    });
    if (z) throw new Error(z.message);
    const { error: u } = await admin.from('work_sheets').update({ status: 'Unterschrieben' }).eq('id', schein);
    if (u) throw new Error(u.message);

    await anmelden(page, BUERO.email);
    await page.getByRole('link', { name: 'Rechnungen' }).first().click();
    // A2: Schein und Stunden derselben Baustelle als eine Zeile.
    await expect(page.getByRole('heading', { name: /^Nicht verrechnete Leistung \(1\)/ })).toBeVisible();
    // Seit E98 zugeklappt: der Titel öffnet die Karte, die Zeile mit dem Alter steht schon.
    await expect(page.getByText('davon 1 über 4 Wochen')).toBeVisible();
    await page.getByRole('button', { name: /^Nicht verrechnete Leistung \(1\)/ }).click();
    await expect(page.getByText(/Schein vom 01\.09\.2026 · 08:30 Std gebucht seit 01\.09\.2026 · Regie/)).toBeVisible();
    await page.getByRole('button', { name: 'Baustelle wählen' }).click();
    await expect(page.locator('#invproj')).toHaveValue(BAUSTELLE.nummer);
    await page.getByRole('button', { name: 'Positionen zusammenstellen' }).click();
    await page.getByRole('button', { name: /Rechnung erstellen/ }).click();

    // A1: die Rechnung verknüpft den Schein …
    await expect(async () => {
      const { data } = await admin
        .from('invoice_coverage').select('art, ziel_id').eq('company_id', BETRIEB).eq('art', 'work_sheet');
      expect((data ?? []).map((d) => d.ziel_id)).toEqual([schein]);
    }).toPass({ timeout: 25_000 });
    // … und danach steht nichts mehr offen — auch nicht nach dem Neuladen.
    await expect(page.getByText(/^Nicht verrechnete Leistung/)).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Rechnungen', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: /RE-/ }).first()).toBeVisible();
    await expect(page.getByText(/^Nicht verrechnete Leistung/)).toHaveCount(0);
    await keineFehlermeldung(page);
  } finally {
    await admin.from('invoices').delete().eq('company_id', BETRIEB);
    await admin.from('work_sheets').delete().eq('id', schein);
  }
});

/**
 * Ausgegebenes Material ohne Schein (23.10.2026) — vom Lager bis auf die
 * Rechnung, und danach nicht noch einmal.
 */
test('Ausgegebenes Material ohne Schein wird übernommen und kommt nicht zweimal', async ({ page }) => {
  const { data: artikel } = await admin
    .from('materials').select('id').eq('company_id', BETRIEB).eq('name', ARTIKEL.name).single();
  await admin.from('materials').update({ verkaufspreis: 4.2 }).eq('id', artikel!.id);
  const { data: leute } = await admin
    .from('users').select('id').eq('email', MONTEUR.email).single();
  const { error } = await admin.from('material_orders').insert([
    { id: crypto.randomUUID(), company_id: BETRIEB, material_id: artikel!.id, material_name: ARTIKEL.name,
      quantity: 10, status: 'Erledigt', transaction_type: 'order', user_id: leute!.id, user_name: MONTEUR.name,
      project_number: BAUSTELLE.nummer },
    { id: crypto.randomUUID(), company_id: BETRIEB, material_id: artikel!.id, material_name: ARTIKEL.name,
      quantity: 3, status: 'Erledigt', transaction_type: 'return', condition: 'neu', user_id: leute!.id,
      user_name: MONTEUR.name, project_number: BAUSTELLE.nummer },
  ]);
  if (error) throw new Error(error.message);

  await anmelden(page, BUERO.email);
  await page.getByRole('link', { name: 'Rechnungen' }).first().click();
  await page.getByRole('button', { name: 'Neue Rechnung' }).first().click();
  await page.locator('#invproj').selectOption(BAUSTELLE.nummer);
  await page.getByRole('button', { name: 'Positionen zusammenstellen' }).click();

  await expect(page.getByText('Ausgegeben, nicht auf einem Schein')).toBeVisible();
  // Zwischen Zahl und Einheit und vor dem Punkt steht ein geschütztes Leerzeichen (`menge`, `Angaben`) — ein Muster gleicht das nicht aus.
  await expect(page.getByText(/ausgegeben 10\sm, zurück 3\s· €\s4,20 je m/)).toBeVisible();
  await page.getByRole('button', { name: 'Übernehmen' }).click();
  await expect(page.getByText('übernommen', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Rechnung erstellen/ }).click();

  await expect(async () => {
    const { data } = await admin
      .from('invoice_lines').select('label, qty, unit, unit_price, material_id').eq('company_id', BETRIEB)
      .eq('label', ARTIKEL.name);
    expect(data ?? []).toEqual([
      { label: ARTIKEL.name, qty: 7, unit: 'm', unit_price: 4.2, material_id: artikel!.id },
    ]);
  }).toPass({ timeout: 25_000 });
  await expect(page.getByText(/^Rechnung .+ erstellt$/)).toBeVisible();

  // Dieselbe Baustelle noch einmal: Stunden und Material sind abgerechnet.
  await page.locator('#invproj').selectOption(BAUSTELLE.nummer);
  await page.getByRole('button', { name: 'Positionen zusammenstellen' }).click();
  // Seit Runde 6 (M9) eine leere Vorschau statt einer Fehlermeldung — eine Rechnung entsteht daraus nicht.
  await expect(page.getByText(/Keine offenen Stunden und kein offenes Material für diese Baustelle\./)).toBeVisible();
  await expect(page.getByRole('button', { name: /Rechnung erstellen/ })).toBeDisabled();
  await keineFehlermeldung(page);
});

/**
 * Die Wartung zum vereinbarten Preis (M01e/W04) — übernommen, verrechnet,
 * und nach dem Umbenennen der Anlage NICHT noch einmal vorgeschlagen.
 *
 * Bis hierher erkannte die Vorschau „schon verrechnet“ am Text der Zeile;
 * eine umbenannte Anlage hiess für sie eine neue Wartung. Jetzt trägt die
 * Rechnung die Kennung der Wartung, und erst der echte Browser zeigt die
 * ganze Naht: Übernehmen, Anlegen über die Datenbank, Abdeckung, und die
 * nächste Vorschau liest sie zurück.
 */
test('Die Wartung kommt über ihre Kennung auf die Rechnung — umbenannt nicht noch einmal', async ({ page }) => {
  const { data: kunde } = await admin
    .from('customers').select('id').eq('company_id', BETRIEB).eq('name', BAUSTELLE.kunde).single();
  const { data: w, error } = await admin.from('wartungen').insert({
    company_id: BETRIEB, customer_id: kunde!.id, customer_name: BAUSTELLE.kunde,
    anlage: 'Gaskessel Heizraum', intervall_monate: 12, faellig_am: '2026-09-01', preis: 180,
    offene_baustelle: BAUSTELLE.nummer,
  }).select('id').single();
  if (error) throw new Error(error.message);

  try {
    await anmelden(page, BUERO.email);
    await page.getByRole('link', { name: 'Rechnungen' }).first().click();
    await page.getByRole('button', { name: 'Neue Rechnung' }).first().click();
    await page.locator('#invproj').selectOption(BAUSTELLE.nummer);
    await page.getByRole('button', { name: 'Positionen zusammenstellen' }).click();

    await expect(page.getByText('Aus der Wartung')).toBeVisible();
    await page.getByRole('button', { name: 'Übernehmen' }).click();
    await expect(page.getByText('übernommen', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /Rechnung erstellen/ }).click();

    await expect(async () => {
      const { data } = await admin
        .from('invoice_coverage').select('art, ziel_id').eq('company_id', BETRIEB).eq('art', 'wartung');
      expect(data ?? []).toEqual([{ art: 'wartung', ziel_id: w!.id }]);
    }).toPass({ timeout: 25_000 });
    await expect(page.getByText(/^Rechnung .+ erstellt$/)).toBeVisible();
    const { data: gestellt } = await admin
      .from('invoices').select('invoice_number').eq('company_id', BETRIEB).single();

    // Die Anlage heisst jetzt anders — der Text der Zeile auf der Rechnung nicht.
    await admin.from('wartungen').update({ anlage: 'Gasbrennwertgerät Keller' }).eq('id', w!.id);

    await page.locator('#invproj').selectOption(BAUSTELLE.nummer);
    await page.getByRole('button', { name: 'Positionen zusammenstellen' }).click();
    await expect(page.getByText('Wartung Gasbrennwertgerät Keller laut Vereinbarung')).toBeVisible();
    await expect(page.getByText(`auf ${gestellt!.invoice_number}`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Übernehmen' })).toHaveCount(0);
    await keineFehlermeldung(page);
  } finally {
    // Die Wartung hält den Kunden fest, den der Aufbau beim nächsten Lauf neu anlegt.
    await admin.from('invoices').delete().eq('company_id', BETRIEB);
    await admin.from('wartungen').delete().eq('id', w!.id);
  }
});
