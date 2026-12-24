import { describe, it, expect } from 'vitest';
import { quelldateien } from './quelltext';

/*
  WÄCHTER ÜBER DEN QUELLTEXT (Durchsicht 23.11.2026, Paket 9 Schritt 9).

  Eine Tabelle, eine Feldbeschriftung oder eine große Schrift, die an den
  Bausteinen vorbei gebaut wird, sieht zuerst richtig aus und weicht dann ab
  (V-7, V-8, V-11, V-12). Jeder Wächter vergleicht GENAU: kommt eine Stelle
  dazu, ist er rot; ist eine berichtigt, muss sie aus der Liste — das Paket
  der Seite streicht seinen Eintrag.

  GEWOLLT steht mit Grund da und bleibt. OFFEN nennt das Paket, das die Stelle
  berichtigt.
*/
type Liste = Record<string, string>;
const GEWOLLT = (grund: string) => `gewollt: ${grund}`;
const OFFEN = (paket: number, befund: string) => `offen: Paket ${paket} (${befund})`;

/** Je Datei die Zahl der Fundstellen als „Datei ×n“ — eine zweite Stelle in derselben Datei fällt so auch auf. */
const zaehlen = (muster: RegExp, dateien = quelldateien()) =>
  dateien.map((d) => ({ pfad: d.pfad, n: [...d.text.matchAll(muster)].length })).filter((d) => d.n > 0).map((d) => `${d.pfad} ×${d.n}`).sort();
const soll = (l: Liste) => Object.keys(l).sort();

/* `<table>` nur mit der Klasse `tabelle` (V-8, D3-B11): sonst fehlen Kopf als Marke und Zahlen in Mono. */
const TABELLE = /<table\b(?![^>]*className="tabelle[\s"])[^>]*>/g;
const TABELLEN: Liste = {
  'src/features/assignments/WochenRaster.tsx ×2': GEWOLLT('Planungsraster mit eigener Klasse, Köpfe 13 px (E97: dichte Raster)'),
  'src/features/accounting/ProjectSummary.tsx ×1': OFFEN(19, 'V-8'),
  'src/features/invoices/InvoicesView.tsx ×1': GEWOLLT('Positionen einer Rechnung: Eingabefelder in den Zellen, bis 1.199 px gestapelt; Kopf und Beträge in der Rolle, das Polster von `.tabelle` verschöbe die Felder gegen den Kopf (G2)'),
  'src/features/settings/SettingsView.tsx ×1': OFFEN(20, 'V-8: Beispielrechnung'),
};

/* `<label>` mit `text-meta` nur in `Field` (V-11): Farbe, Abstand und Pflichtstern kommen von dort. */
const ETIKETT = /<label\b[^>]*className="[^"]*\btext-meta\b[^"]*"/g;
const ETIKETTEN: Liste = {
  'src/components/Field.tsx ×1': GEWOLLT('der Baustein selbst'),
  'src/features/quotes/AnnahmeLink.tsx ×1': GEWOLLT('Etikett eines Felds nur zum Kopieren'),
  'src/features/assignments/KalenderAboKarte.tsx ×1': GEWOLLT('Etikett eines Felds nur zum Kopieren'),
  'src/components/ProblemMelden.tsx ×1': OFFEN(14, 'V-11'),
  'src/features/customers/KundenakteView.tsx ×1': OFFEN(14, 'V-11: „Notiz“'),
  'src/features/materials/KatalogImport.tsx ×1': OFFEN(14, 'V-11'),
  'src/features/time/TimeForm.tsx ×1': OFFEN(14, 'V-11, D1-A4: Kennzeichen'),
};

/* Freie Tailwind-Stufen über der Skala (V-7, V-12): Titel haben Klassen (`titel-karte`, `fenster-titel`, Seitenkopf). */
const STUFE = /(?<![\w-])text-(?:lg|xl|2xl|3xl)(?![\w-])/g;
const STUFEN: Liste = {
  'src/components/RowMenu.tsx ×1': GEWOLLT('Größe des Zeichens ⋯'),
  'src/components/IconButton.tsx ×1': GEWOLLT('Größe des Zeichens'),
  'src/features/users/UserMgmtView.tsx ×1': GEWOLLT('Startpasswort zum Abschreiben, absichtlich groß'),
  'src/features/users/BenutzerakteView.tsx ×1': GEWOLLT('Startpasswort zum Abschreiben, absichtlich groß'),
  'src/app/App.tsx ×2': GEWOLLT('Willkommen und Zwei-Faktor: Seiten ohne Seitenkopf'),
  'src/features/auth/LoginPage.tsx ×1': GEWOLLT('Anmeldung: Seite ohne Seitenkopf'),
  'src/features/muster/MusterView.tsx ×2': GEWOLLT('zeigt die Titelschrift'),
  'src/features/muster/MusterSchreibweise.tsx ×3': GEWOLLT('zeigt die Titelskala: Seite, Fenster, Blatt'),
  'src/app/ErrorBoundary.tsx ×1': OFFEN(20, 'V-7: Fehlertafel'),
  'src/app/guards.tsx ×2': OFFEN(20, 'D4-A3: „Kein Zugriff“'),
  'src/features/angebotAnnahme/AngebotAnnahmeSeite.tsx ×2': OFFEN(18, 'V-12: Kundenseite der Annahme'),
  'src/features/maintenance/WartungenView.tsx ×1': OFFEN(18, 'V-12: Titel im Wartungsfenster'),
  'src/features/plattform/Rechtstexte.tsx ×1': OFFEN(20, 'V-10: Titel in der Vorschau der Rechtstexte'),
};

describe('Bausteine statt Handarbeit', () => {
  it.each([
    ['<table> nur mit Klasse `tabelle`', TABELLE, TABELLEN],
    ['<label> mit `text-meta` nur in `Field`', ETIKETT, ETIKETTEN],
    ['`text-lg` bis `text-3xl` nur, wo sie benannt sind', STUFE, STUFEN],
  ] as [string, RegExp, Liste][])('%s — genau die benannten Stellen', (_name, muster, liste) => {
    expect(zaehlen(muster)).toEqual(soll(liste));
  });

  it('jeder Eintrag nennt seinen Grund oder das Paket, das ihn streicht', () => {
    for (const l of [TABELLEN, ETIKETTEN, STUFEN]) for (const g of Object.values(l)) expect(g).toMatch(/^(gewollt: .{10,}|offen: Paket 1[3-9]|offen: Paket 20)/);
  });

  it('ein <th> steht nur in einer Tabelle derselben Datei oder im Planungsraster', () => {
    const ohne = quelldateien().filter((d) => /<th\b/.test(d.text) && !/<table\b/.test(d.text)).map((d) => d.pfad);
    expect(ohne).toEqual(['src/features/assignments/PlanRaster.tsx']);
  });

  it('Gegenprobe: jede Art von neuer Stelle fällt auf, der Baustein nicht', () => {
    const neu = (text: string) => [{ pfad: 'src/x.tsx', text }];
    expect(zaehlen(TABELLE, neu('<table className="w-full">'))).toEqual(['src/x.tsx ×1']);
    expect(zaehlen(TABELLE, neu('<table className="tabelle tabelle-eng">'))).toEqual([]);
    expect(zaehlen(ETIKETT, neu('<label\n  htmlFor="a"\n  className="text-meta font-normal"\n>'))).toEqual(['src/x.tsx ×1']);
    expect(zaehlen(STUFE, neu('<p className="mt-2 text-xl">'))).toEqual(['src/x.tsx ×1']);
    expect(zaehlen(STUFE, neu('<p className="titel-karte">'))).toEqual([]);
  });
});
