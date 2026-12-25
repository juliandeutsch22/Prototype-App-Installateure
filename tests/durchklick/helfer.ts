import { expect, type Locator, type Page } from '@playwright/test';
import { getAustrianHolidayName } from '../../shared/feiertage';
import { PASSWORT } from './aufbau';

/**
 * Anmelden wie ein Mensch: über die Maske, nicht über eine untergeschobene
 * Sitzung.
 *
 * WARUM NICHT ABGEKÜRZT. Ein Token in den Speicher zu legen spart zehn
 * Sekunden je Prüfung — und überspringt genau den Weg, der beim Umzug auf
 * Supabase Auth neu gebaut wurde. Was dabei bricht, bricht für jeden
 * Benutzer beim ersten Aufruf des Tages.
 */
export async function anmelden(page: Page, email: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('E-Mail').fill(email);
  await page.getByLabel('Passwort').fill(PASSWORT);
  await page.getByRole('button', { name: 'Anmelden' }).click();

  // Angekommen ist man, wenn die Anmeldemaske weg ist — nicht, wenn irgendein
  // Text erscheint. Ein `waitForTimeout` an dieser Stelle wäre der Anfang
  // einer Prüfung, die auf einem langsamen Rechner flattert.
  await expect(page.getByRole('button', { name: 'Anmelden' })).toHaveCount(0, {
    timeout: 20_000,
  });
  /*
    UND DIE STARTRUNDE ABWARTEN (02.10.2026). Nach dem Anmelden läuft die App
    noch ihre Startrunde — Anmeldung prüfen, Startseite aufbauen. Ein
    `page.goto` mitten hinein brach WebKit mit „Frame load interrupted“ ab;
    an zwei Wegen nacheinander, deshalb hier und nicht je Prüfung. Angekommen
    ist man, wenn das Netz ruht und die Startseite ihre Überschrift zeigt.
  */
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 20_000 });
}

/**
 * Kein Fehler auf der Seite, keine abgelehnte und keine gescheiterte Anfrage.
 *
 * WEBKIT MELDET ABGEBROCHENES ALS VERBOTENES (25.12.2026, nachgestellt).
 * Verlässt die Seite sich selbst, während Voranfragen noch in der
 * Warteschlange stehen, schreibt es „… due to access control checks“ — als
 * Seitenfehler, obwohl nichts hinausging und nichts ausfiel. Denselben Satz
 * schreibt es bei einer wirklich verbotenen oder abgerissenen Verbindung.
 * Auf den Satz ist also kein Verlass; gezählt wird stattdessen jede Anfrage,
 * die hinausging und an etwas anderem als einem Abbruch scheiterte.
 */
export function ohneFehler(page: Page): string[] {
  const fehler: string[] = [];
  page.on('pageerror', (e) => { if (!/ due to access control checks\.$/.test(e.message)) fehler.push(e.message); });
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().includes('/rest/v1/')) fehler.push(`${r.status()} ${r.url()}`);
  });
  page.on('requestfailed', (r) => {
    const grund = r.failure()?.errorText ?? 'ohne Grund';
    if (/\/(rest|auth|functions|storage)\/v1\//.test(r.url()) && !/cancelled|ERR_ABORTED/i.test(grund)) fehler.push(`${grund} ${r.url()}`);
  });
  return fehler;
}

/**
 * Keine Fehlermeldung auf dem Bildschirm.
 *
 * Der rote Kasten ist die Stelle, an der die App sagt, dass etwas nicht
 * geklappt hat. Eine Prüfung, die nur schaut, ob ihr Knopf da ist, geht an
 * einem Bildschirm voller Fehler fröhlich vorbei.
 */
export async function keineFehlermeldung(page: Page): Promise<void> {
  /*
    ALLE TEXTE AUF EINMAL, nicht erst zählen und dann einzeln lesen: eine
    Erfolgsmeldung („gebucht“) verschwindet von selbst. Verschwand sie
    zwischen Zählen und Lesen, wartete `nth(i)` bis zum Zeitlimit auf ein
    Element, das es nicht mehr gab (10.10.2026, lokal nachgestellt).
  */
  const texte = await page.getByRole('alert').allTextContents();
  for (const text of texte) {
    expect(text, `Fehlermeldung auf dem Bildschirm: ${text}`).not.toMatch(
      /konnte nicht|fehlgeschlagen|Fehler|nicht geladen/i,
    );
  }
}

/** In welchem Bereich eine Seite wohnt und wie ihr Reiter heißt (V11, `NAV_GROUPS` in `src/app/navigation.ts`). */
const WOHNT: Record<string, { bereich: RegExp; reiter: string }> = {
  Handwerksscheine: { bereich: /^Aufträge/, reiter: 'Scheine' },
  Baustellen: { bereich: /^Aufträge/, reiter: 'Baustellen' },
  Auftragseingang: { bereich: /^Aufträge/, reiter: 'Eingang' },
  Wartungen: { bereich: /^Aufträge/, reiter: 'Wartungen' },
  Rechnungen: { bereich: /^Geld/, reiter: 'Rechnungen' },
  Kunden: { bereich: /^Kunden/, reiter: 'Kunden' },
  Liegenschaften: { bereich: /^Kunden/, reiter: 'Liegenschaften' },
  // Wer von einem Bereich nur die eigene Seite sieht, liest dort deren Namen.
  Zeiterfassung: { bereich: /^(Team|Zeit)/, reiter: 'Zeiten' },
  Urlaub: { bereich: /^(Team|Zeit)/, reiter: 'Urlaub' },
  'Material anfordern': { bereich: /^(Lager|Material)/, reiter: 'Anfordern' },
  Lager: { bereich: /^Lager/, reiter: 'Bestand' },
  Benutzerverwaltung: { bereich: /^Team/, reiter: 'Personen' },
  Einsatzplanung: { bereich: /^Planung/, reiter: 'Wochenplan' },
  'Mein Einsatzplan': { bereich: /^Planung/, reiter: 'Mein Plan' },
};

/**
 * Zu einer Seite, so wie man es auf DIESEM Gerät tut: den Bereich antippen —
 * am Schreibtisch und Tablet in der Seitenleiste, am Handy in der Fußinsel
 * oder unter „Mehr“ — und dort den Reiter, wenn der Bereich mehrere hat.
 */
export async function menue(page: Page, name: string): Promise<void> {
  const ort = WOHNT[name] ?? { bereich: new RegExp(`^${name}`), reiter: name };
  const leiste = page.getByRole('navigation', { name: /^(Hauptnavigation|Nachrichten und Einstellungen)$/ }).locator('visible=true');
  await leiste.first().waitFor({ timeout: 20_000 });
  const punkt = leiste.getByRole('link', { name: ort.bereich }).locator('visible=true');
  if (!await punkt.count()) {
    // „Mehr“ nennt jede Seite der übrigen Bereiche mit ihrem vollen Namen.
    await page.getByRole('button', { name: /^Mehr/ }).click();
    await page.getByRole('navigation', { name: 'Weitere Bereiche' }).getByRole('link', { name }).first().click();
    return;
  }
  await punkt.first().click();
  await expect(punkt.first()).toHaveAttribute('aria-current', /page|true/);
  const reiter = page.locator('nav.bereichs-reiter').getByRole('link', { name: ort.reiter }).locator('visible=true');
  if (await reiter.count() && await reiter.first().getAttribute('aria-current') !== 'page') await reiter.first().click();
}

/**
 * Das Zeitformular öffnen, wo es nicht schon auf der Seite steht: am Handy
 * kommt es seit C6 (E90) als Blatt über „Neuer Eintrag“. Wartet, bis eines
 * von beiden da ist — das Formular auf der Seite oder der Knopf.
 */
export async function zeitFormularOeffnen(page: Page): Promise<void> {
  const neu = page.getByRole('button', { name: 'Neuer Eintrag' });
  const feld = page.locator('#comment');
  await expect(neu.or(feld).first()).toBeVisible({ timeout: 20_000 });
  if (await neu.isVisible()) await neu.click();
  await expect(feld).toBeVisible();
}

/**
 * WARTET, BIS EIN FENSTER STEHT. Ein Blatt fährt von unten herein und ist für
 * `toBeVisible` schon sichtbar, solange es noch ganz unter dem Rand liegt;
 * `networkidle` wartet hier auf nichts mehr, es gilt je Seitenaufruf. Wer
 * danach die Lage misst, misst auf einem beschäftigten Rechner die Fahrt statt
 * das Fenster (25.12.2026: „Zeit buchen“ bei 1.214 px statt im Bild).
 */
export async function fensterSteht(fenster: Locator): Promise<void> {
  await expect(fenster).toBeVisible();
  await expect.poll(
    () => fenster.evaluate((el) => el.getAnimations().filter((a) => a.playState !== 'finished').length),
    { message: 'das Fenster fährt noch' },
  ).toBe(0);
}

/**
 * EIN EINTRAG IM ⋯ EINES FENSTERS ODER EINER AKTE (U4, Durchsicht 15.11.2026).
 * Fenster tragen seit U4 eine Hauptaktion und höchstens eine zweite als
 * Knopf, alles Weitere und alles Unumkehrbare steht im ⋯ (`Fensteraktionen`).
 * Öffnet das ⋯ in `im` — es muss genau eines geben — und gibt den Eintrag
 * zurück; der Klick darauf löst die Handlung aus. Das Menü hängt am Ende von
 * `body`, also außerhalb des Fensters: wer es von hier aus bedient, prüft
 * gleich mit, dass das Fenster dabei nicht zugeht.
 */
export async function imMenue(page: Page, im: Locator, eintrag: string | RegExp): Promise<Locator> {
  await im.getByRole('button', { name: /^Weitere Aktionen für / }).click();
  const menue = page.getByRole('menu');
  await expect(menue).toBeVisible();
  return menue.getByRole('menuitem', typeof eintrag === 'string' ? { name: eintrag, exact: true } : { name: eintrag });
}

/**
 * AM HANDY? Nach der Breite, wie die App selbst: Handy bis 759 px
 * (CLAUDE.md, „Breiten“). Entschieden wird nach der Regel, nicht danach,
 * was gerade zu sehen ist: so prüft der Weg mit, dass am Handy wirklich die
 * Handy-Bedienung steht — und ein Knopf, der zu spät kommt, wird nicht mit
 * „steht im ⋯“ verwechselt.
 */
export function amHandy(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1280) < 760;
}

/**
 * EINE AKTION DES SEITENKOPFS (U1, Durchsicht 15.11.2026): ab dem Tablet ein
 * Knopf. Am Handy trägt eine Akte höchstens ihre eine Hauptaktion als Knopf
 * (beim Kunden steht dafür „Anrufen“ gefüllt unter dem Titel), alles Weitere
 * steht im ⋯, auch „Bearbeiten“. Gibt den Knopf bzw. den
 * Eintrag des geöffneten Menüs zurück; der Klick darauf löst die Handlung aus.
 * Gewartet wird auf das ⋯: es steht im selben Seitenkopf wie die Hauptaktion
 * und erscheint mit ihr — danach ist sicher, ob es den Knopf gibt.
 */
export async function seitenAktion(page: Page, name: string): Promise<Locator> {
  const knopf = page.locator('main').getByRole('button', { name, exact: true });
  if (!amHandy(page)) return knopf;
  const mehr = page.locator('main').getByRole('button', { name: /^Weitere Aktionen für / }).first();
  await expect(mehr).toBeVisible({ timeout: 20_000 });
  if (await knopf.locator('visible=true').count()) return knopf.locator('visible=true').first();
  await mehr.click();
  const menue = page.getByRole('menu');
  await expect(menue).toBeVisible();
  return menue.getByRole('menuitem', { name, exact: true });
}

/**
 * WERKTAGE EINER KOMMENDEN WOCHE, NICHT FESTE DATEN (18.11.2026).
 *
 * Der Aufbau legt den Monteur bei jedem Lauf neu an, und die Datenbank setzt
 * seinen Eintritt auf den Tag der Anlage — also heute. Feste Daten liefen
 * damit ab: Sonderurlaub am 16.–18.11.2026 schlug am 18.11. fehl („Vor dem
 * Eintritt … lässt sich nicht buchen“), der Arztbesuch am 25.11. wäre eine
 * Woche später gefolgt, der Nachweis im Dezember. Jetzt rechnet jeder Weg
 * Montag bis Freitag einer Woche `wochenVoraus` Wochen nach der laufenden;
 * eine Woche mit Feiertag wird übersprungen. Verschiedene Wege nehmen
 * verschiedene Wochen und kommen sich nicht in die Quere.
 */
export function werktageVoraus(wochenVoraus: number): { mo: string; di: string; mi: string; do: string; fr: string } {
  const [j, m, t] = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' }).split('-').map(Number);
  const heute = new Date(j, m - 1, t);
  const montag = new Date(heute);
  montag.setDate(heute.getDate() - ((heute.getDay() + 6) % 7) + 7 * wochenVoraus);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  for (;;) {
    const tage = [0, 1, 2, 3, 4].map((i) => { const d = new Date(montag); d.setDate(montag.getDate() + i); return d; });
    if (tage.every((d) => !getAustrianHolidayName(d))) {
      const [mo, di, mi, dO, fr] = tage.map(iso);
      return { mo, di, mi, do: dO, fr };
    }
    montag.setDate(montag.getDate() + 7);
  }
}

/**
 * DER MONAT MIT HEUTE (30.11.2026). „Monat“ zeigt den Monat, in dem der
 * Donnerstag der gezeigten Woche liegt — wie die KW (`zeitraumWechseln` in
 * `Einsatzplanung.tsx`). An den letzten oder ersten Tagen eines Monats ist das
 * der Nachbarmonat, und „heute“ fehlt im Raster (am Mo 30.11.2026: Dezember).
 * Ein Weg, der „heute“ im Monat braucht, rechnet deshalb selbst aus, ob das so
 * ist, und geht dann über „Zurück zu diesem Monat“ — ohne zu raten, ob der
 * Knopf schon gezeichnet ist (vorher fragte `termine.spec` sofort danach und
 * fand ihn an solchen Tagen nicht).
 */
export async function monatMitHeute(page: Page, jetzt = new Date()): Promise<void> {
  const heute = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(jetzt);
  const d = new Date(`${heute}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 3); // Donnerstag dieser Woche
  if (d.toISOString().slice(0, 7) !== heute.slice(0, 7)) {
    await page.getByRole('button', { name: 'Zurück zu diesem Monat' }).click({ timeout: 15_000 });
  }
}

/** Wirklich auf die Unterschriftsfläche zeichnen — warum, steht im Kopf von `scheinUnterschreiben.spec.ts`. */
export async function unterschreiben(flaeche: Locator, hoehe: number) {
  // ERST IN DIE MITTE DES FENSTERS ROLLEN. Die Maus arbeitet mit Koordinaten
  // des Fensters; liegt das Feld darunter, zeigt der Zeiger ins Leere und es
  // entsteht kein Strich — ohne dass irgendetwas fehlschlägt. Am Telefon
  // liegt unten die Tableiste über dem Inhalt; ein Feld, das nur „irgendwie
  // im Bild" ist, kann darunter stecken. Deshalb mittig.
  await flaeche.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const kasten = await flaeche.boundingBox();
  if (!kasten) throw new Error('Unterschriftsfeld nicht sichtbar');
  const y = kasten.y + kasten.height / 2;
  // Und nachsehen, dass unter dem Zeiger wirklich das Feld liegt — sonst
  // zeichnete die Maus auf die Leiste darüber, und die Prüfung fiele erst
  // Zeilen später mit einer irreführenden Meldung.
  expect(
    await flaeche
      .page()
      .evaluate(
        ([x, yy]) => document.elementFromPoint(x, yy)?.tagName,
        [kasten.x + kasten.width / 2, y] as const,
      ),
  ).toBe('CANVAS');
  await flaeche.page().mouse.move(kasten.x + 20, y);
  await flaeche.page().mouse.down();
  // Mehrere Zwischenschritte: ein einzelner Sprung von A nach B hinterlässt
  // auf manchen Flächen keinen Strich, und dann prüft man ein leeres Bild.
  for (let i = 1; i <= 8; i += 1) {
    await flaeche.page().mouse.move(
      kasten.x + 20 + (kasten.width - 40) * (i / 8),
      y + (i % 2 === 0 ? hoehe : -hoehe),
    );
  }
  await flaeche.page().mouse.up();
}
