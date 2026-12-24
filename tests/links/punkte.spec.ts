import { test, expect, type Page } from '@playwright/test';
// @ts-expect-error — reines ESM-Skript ohne Typen
import { punkteMessen } from '../../tools/vorschau/messungen.mjs';

/*
  DIE PUNKTREGEL IM BROWSER (`docs/design/v10/style.md`, „Text und Punkte“;
  Paket 11 der Durchsicht vom 23.11.2026): höchstens ein „·“ je sichtbarer
  Textzeile. Den Quelltext prüft `tests/unit/punktWaechter.test.ts`; ob zwei
  Punkte wirklich in EINER Zeile landen, weiß erst der Browser — das hängt an
  der Breite und an der Länge der Namen. Gemessen wird deshalb an drei Breiten:
  dem kleinsten Handy, dem Tablet und dem Schreibtisch. `title`, `aria-*`,
  Vorlesetext und `<option>` zählen nicht.

  DIE LISTE IST DER STAND VON HEUTE: wer die Seite umbaut (Stufe C), streicht
  ihren Eintrag. Ein Muster statt des Wortlauts, weil Datum und Betrag darin
  mit dem Tag wechseln. Ein Eintrag, den keine Breite mehr trifft, macht die
  Prüfung rot — außer er hängt am Tag (`jeNachTag`).

  Gegenprobe: ohne die Liste ist die Prüfung an genau diesen Zeilen rot, an
  allen mit einem einzelnen Punkt grün.
*/

const A = 'Administrator', M = 'Mitarbeiter', B = 'Buchhaltung';
const SEITEN: [string, string][] = [
  ['/', A], ['/', M], ['/', B], ['/time', M], ['/time', A], ['/material', M], ['/anforderungen', A], ['/lager', A],
  ['/my-schedule/mein', M], ['/my-projects', M], ['/vacations', A], ['/vacations', M], ['/sonderurlaub', A],
  ['/worksheets', A], ['/worksheet', M], ['/quotes', A], ['/quotes/q1', A], ['/eingaenge', A], ['/customers', A],
  ['/customers/k1', A], ['/liegenschaften', A], ['/wartungen', A], ['/admin-projects', A], ['/admin-projects/p1', A],
  ['/assignments/tag', A], ['/assignments/woche', A], ['/assignments/monat', A], ['/nachrichten', A],
  ['/nachrichten/k-direkt', A], ['/user-mgmt', A], ['/user-mgmt/u1', A], ['/settings/meldungen', A],
  ['/settings/firma', A], ['/settings/saetze', A], ['/settings/nummern', A], ['/settings/personal', A],
  ['/settings/konten', A], ['/settings/support', A], ['/settings/module', A], ['/settings/sicherung', A],
  ['/costing', A], ['/invoices', A], ['/invoices/kontoauszug', A], ['/accounting', A], ['/impressum', A], ['/datenschutz', A],
  ['/_muster', A],
];
const BREITEN = [375, 834, 1440];
const pfad = (route: string, rolle: string) => `./?pfad=${encodeURIComponent(route)}&rolle=${rolle}`;

type Ausnahme = { muster: RegExp; was: string; jeNachTag?: true };
/** Termin in Kürze: „Fr, 25.12. · Lieferung (Aviso) · 07:00–09:00“. */
const TERMIN: Ausnahme = { muster: /^\p{Lu}\p{Ll}, \d\d\.\d\d\. · [^·]+ · \d\d:\d\d–\d\d:\d\d/u, was: 'Terminzeile (Paket 14, 17, 18)', jeNachTag: true };
const WIE_ZULETZT: Ausnahme = { muster: /Wie zuletzt buchen\d\d:\d\d–\d\d:\d\d · \d+ min Pause · /, was: 'Knopf „Wie zuletzt buchen“ (Paket 14)' };

const HEUTE: Record<string, Ausnahme[]> = {
  '/': [
    WIE_ZULETZT,
    { muster: /^\p{L}+, \d\d\.\d\d\.\d{4} · Rolle: [^·]+ · /u, was: 'Seitenkopf an einem Feiertag: Tag, Rolle, Name des Feiertags (Paket 13)', jeNachTag: true },
  ],
  // Bis zu vier Punkte: am 24. und 31.12. kommt „24./31.12. ab 12 Uhr“ dazu, bei Überschneidung „beides“.
  '/time': [{ muster: /Nacht \d\d:\d\d · Notdienst \d\d:\d\d · .*letzte 3 Monate/, was: 'Zusatz der Kennzahl „Zuschlag“ (Paket 14)' }],
  '/my-schedule/mein': [TERMIN],
  '/my-projects': [{ muster: /^B-[\d-]+ · \d\d\.\d\d\.\d{4} · \d+ h kalkuliert/, was: 'Meta-Zeile der Baustelle (Paket 14)' }],
  '/quotes': [{ muster: /^\d\d\.\d\d\.\d{4} · gültig bis \d\d\.\d\d\.\d{4} · /, was: 'Untertitel der Angebotszeile (Paket 18, D2-P5)' }],
  '/eingaenge': [{ muster: / · (Telefon|E-Mail|Hausverwaltung|Versicherung|Persönlich|Sonstige)/, was: 'Untertitel des Eingangs: Ort, Anliegen, Quelle (Paket 18, D2-T3)' }],
  '/wartungen': [{ muster: / · alle \d+ Monate · Termin /, was: 'Untertitel der Wartung mit fünf Angaben (Paket 18, D2-T2)' }],
  '/customers/k1': [
    TERMIN,
    { muster: / · B-[\d-]+€ [\d ]+,\d\d brutto · /, was: 'Belegzeile der Akte: links Datum und Nummer, rechts Betrag und Stand — bleibt (E99, E-R3)' },
  ],
  '/admin-projects/p1': [TERMIN],
  '/_muster': [
    { muster: /Kostenstelle: [^·]+ · Kilometer Firmenauto/, was: 'freie Zeitfelder, Baustein der Zeitliste (Paket 14)' },
    { muster: /^M-\d+ · \d\d\.\d\d\. – \d\d\.\d\d\. · \d+ Einsatztage?/, was: 'Vorschau des Monats, Baustein der Planung (Paket 17)', jeNachTag: true },
  ],
};

async function ketten(page: Page): Promise<string[]> {
  return (await page.evaluate(punkteMessen, { ab: 2 }) as { punkte: number; text: string }[]).map((f) => f.text.replace(/\u00a0/g, ' '));
}

async function oeffnen(page: Page, route: string, rolle: string, breite: number): Promise<void> {
  await page.setViewportSize({ width: breite, height: 1000 });
  await page.goto(pfad(route, rolle));
  await page.waitForLoadState('networkidle');
  await expect(page.locator('main')).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  // Die Musterseite zeigt den Ladezustand als Muster — er endet nie.
  if (route !== '/_muster') await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
}

test.describe('Punktregel: höchstens ein „·“ je sichtbarer Textzeile', () => {
  for (const [route, rolle] of SEITEN) {
    test(`${route} als ${rolle}`, async ({ page }) => {
      test.setTimeout(120_000);
      const erlaubt = HEUTE[route] ?? [];
      const getroffen = new Set<Ausnahme>();
      const fehler: string[] = [];
      for (const breite of BREITEN) {
        await oeffnen(page, route, rolle, breite);
        const reiter = page.locator('main [role=tablist] [role=tab]');
        const anzahl = Math.max(1, await reiter.count());
        for (let i = 0; i < anzahl; i++) {
          if (await reiter.count()) await reiter.nth(i).click();
          await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>('main details').forEach((d) => { d.open = true; }));
          await page.waitForTimeout(300);
          for (const text of await ketten(page)) {
            const ausnahme = erlaubt.find((e) => e.muster.test(text));
            if (ausnahme) getroffen.add(ausnahme);
            else fehler.push(`${breite} px${anzahl > 1 ? ` Reiter ${i + 1}` : ''}: „${text}“`);
          }
        }
      }
      expect([...new Set(fehler)]).toEqual([]);
      const ueberholt = erlaubt.filter((e) => !e.jeNachTag && !getroffen.has(e)).map((e) => e.was);
      expect(ueberholt, 'steht nicht mehr da — Eintrag aus der Liste streichen').toEqual([]);
    });
  }

  test('Gegenprobe: eine Kette fällt auf — auch über Schriften hinweg; einzelne Punkte und Vorlesetext nicht', async ({ page }) => {
    await oeffnen(page, '/liegenschaften', A, 834);
    expect(await ketten(page)).toEqual([]);
    await page.evaluate(() => {
      const main = document.querySelector('main')!;
      const p = (html: string) => { const e = document.createElement('p'); e.className = 'zeile-meta block'; e.innerHTML = html; main.prepend(e); };
      p('eins · zwei · drei');
      p('vier · <span class="nummer">B-1 · 07:00</span>');
      p('fünf · sechs<br>sieben · acht');
      p('neun · zehn<span class="sr-only"> · elf · zwölf</span>');
      p('<span aria-hidden="true" title="a · b · c">dreizehn · vierzehn</span>');
    });
    expect((await ketten(page)).sort()).toEqual(['eins · zwei · drei', 'vier · B-1 · 07:00']);
  });

  /*
    AUSKUNFT ODER BESCHREIBUNG (Textregel 1), am Bild des Browsers: am Handy
    verschwindet die Beschreibung aus dem Kopf, die Auskunft bleibt. Ab dem
    Tablet stehen beide da — und der Inhalt beginnt gleich hoch (E31).
  */
  test('Musterseite: die Auskunft im Seitenkopf bleibt am Handy stehen, die Beschreibung nicht; ab dem Tablet gleich hoch', async ({ page }) => {
    for (const breite of BREITEN) {
      await oeffnen(page, '/_muster', A, breite);
      const meta = page.locator('.seitenkopf-meta');
      const kopf = page.locator('.seitenkopf');
      const hoehe = async () => Math.round((await kopf.boundingBox())!.height);
      const vorher = await hoehe();
      if (breite < 760) await expect(meta).toBeHidden(); else await expect(meta).toBeVisible();
      await page.getByRole('switch', { name: 'Seitenkopf oben: Auskunft statt Beschreibung' }).click();
      await expect(meta).toHaveText(/^Stand: /);
      await expect(meta).toBeVisible();
      if (breite >= 760) expect(await hoehe()).toBe(vorher);
    }
  });

  /* D3-T1: der Dateiname ist eine Auskunft in bloßem Text — ab dem Tablet muss er dastehen. */
  test('Kontoauszug: der Name der gelesenen Datei steht ab dem Tablet im Seitenkopf', async ({ page }) => {
    for (const breite of [834, 1440]) {
      await oeffnen(page, '/invoices/kontoauszug', A, breite);
      await page.locator('input[type=file]').first().setInputFiles('tools/vorschau/beispiele/kontoauszug.csv');
      await expect(page.locator('.seitenkopf-meta')).toHaveText('kontoauszug.csv');
      await expect(page.locator('.seitenkopf-meta')).toBeVisible();
    }
  });
});
