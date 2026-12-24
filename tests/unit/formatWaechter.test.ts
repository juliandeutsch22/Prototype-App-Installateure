/**
 * ZAHL, TAG, DAUER, MENGE UND BETRAG KOMMEN AUS EINER QUELLE (Durchsicht
 * 23.11.2026, Paket 10: D1-B5, D1-B6, D3-B2, D3-B3, D3-B4). Die Formatierer
 * liegen in `src/lib/` — `betrag.ts`, `zahl.ts`, `menge.ts`, `datum.ts`,
 * `time.ts` (`fmtDauer`, `fmtStunden`) —, die Regel steht in
 * `docs/design/v10/style.md`, „Zahlen, Zeiten und Mengen“. Eine Ansicht, die
 * selbst formatiert, schreibt es über kurz oder lang anders.
 *
 * DIE LISTEN SIND DER STAND VON HEUTE, NICHT DIE REGEL: umgestellt wird mit der
 * Seite (Stufe C). Belege, Exporte und Schnittstellen schreiben ihre eigene,
 * festgehaltene Form (`belegReferenz.test.ts`) und stehen unter „bleibt“.
 *
 * Nicht Teil dieser Prüfung: Zeitpunkte mit Uhrzeit („09.11.2026 13:42“) — ein
 * gemeinsamer Helfer dafür ist zurückgestellt (I-L5, E-F26).
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { abweichungen, quelldateien, stelle, texte, type Bleibt } from './sichtbareTexte';

type Art = 'zahl' | 'tag' | 'dauer';
interface Fund { art: Art; datei: string; ort: string }

/** Eine gebuchte Dauer, der die Ansicht ihre Einheit selbst anhängt. */
const DAUER_VON_HAND = /^(fmtMin|fmtStd|kurzeZeit|vorzeichen)\(/;
const EINHEIT = /^\s*(Std|h)(?![\p{L}])/u;

export function formate(datei: string, quelltext?: string): Fund[] {
  const quelle = quelltext ?? readFileSync(datei, 'utf8');
  if (!/toFixed|toLocale|NumberFormat|DateTimeFormat|String\(|fmtMin|fmtStd|kurzeZeit|vorzeichen/.test(quelle)) return [];
  const sf = ts.createSourceFile(datei, quelle, ts.ScriptTarget.Latest, true, datei.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const funde: Fund[] = [];
  const dazu = (art: Art, n: ts.Node) => {
    const zeile = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
    funde.push({ art, datei, ort: `${datei}:${zeile} ${n.getText().replace(/\s+/g, ' ').slice(0, 90)}` });
  };
  const deutsch = (n: ts.CallExpression | ts.NewExpression) => /^['"]de-AT['"]$/.test(n.arguments?.[0]?.getText() ?? '');
  const gehen = (n: ts.Node) => {
    if (ts.isNewExpression(n) && deutsch(n)) {
      if (n.expression.getText() === 'Intl.NumberFormat') dazu('zahl', n);
      // Nur Monatsnamen („November“) sind kein Tag — dafür gibt es keine zweite Schreibweise.
      if (n.expression.getText() === 'Intl.DateTimeFormat' && /day|weekday/.test(n.getText())) dazu('tag', n);
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const { name, expression: worauf } = n.expression;
      const args = n.arguments.map((a) => a.getText()).join(', ');
      if (name.text === 'toFixed') dazu('zahl', n);
      if (name.text === 'replace' && /^String\(/.test(worauf.getText()) && /^['"/]\\?\.['"/]g?, ['"],['"]$/.test(args)) dazu('zahl', n);
      if (name.text === 'toLocaleString' && deutsch(n) && !/Date\(/.test(worauf.getText())) dazu('zahl', n);
      if (name.text === 'toLocaleDateString' && deutsch(n) && /day/.test(args)) dazu('tag', n);
    }
    if (ts.isTemplateSpan(n) && DAUER_VON_HAND.test(n.expression.getText()) && EINHEIT.test(n.literal.text)) dazu('dauer', n);
    if (ts.isJsxExpression(n) && n.expression && DAUER_VON_HAND.test(n.expression.getText())) {
      const geschwister = (n.parent as ts.JsxElement).children;
      const danach = geschwister?.[geschwister.indexOf(n) + 1];
      if (danach && ts.isJsxText(danach) && EINHEIT.test(danach.text)) dazu('dauer', n);
    }
    ts.forEachChild(n, gehen);
  };
  gehen(sf);
  return funde;
}

const BELEG = 'Beleg oder Datei für die Kanzlei — die Form ist festgehalten und bleibt Byte für Byte';
const ANSICHTEN = () => quelldateien('src/app', 'src/components', 'src/features');

const ZAHL_HEUTE: Record<string, number> = {
  'src/features/costing/nachkalkulationText.ts': 1,
  'src/features/invoices/InvoicesView.tsx': 2,
  'src/features/invoices/RechnungDetail.tsx': 2,
  'src/features/invoices/ZahlungFenster.tsx': 1,
  'src/features/invoices/ebinterface.ts': 9,
  'src/features/invoices/konditionen.ts': 1,
  'src/features/materials/datanorm.ts': 1,
  'src/features/nachrichten/text.ts': 1,
  'src/features/orders/MaterialCatalog.tsx': 3,
  'src/features/orders/lagerartikel.ts': 1,
  'src/features/plattform/BasiszinsZentral.tsx': 1,
  'src/features/quotes/AngebotView.tsx': 1,
  'src/features/quotes/PositionenTabelle.tsx': 1,
  'src/features/settings/AnnahmeRechtstexte.tsx': 3,
  'src/features/settings/BasiszinsVerlauf.tsx': 1,
  'src/features/settings/KatalogEinstellungenKarte.tsx': 2,
  'src/features/settings/LagerKnappKarte.tsx': 1,
  'src/features/settings/LaufStatus.tsx': 1,
  'src/features/settings/LohnregelnKarte.tsx': 4,
  'src/features/settings/SettingsView.tsx': 3,
  'src/features/settings/SicherungView.tsx': 1,
  'src/features/users/ArbeitszeitVerlaufKarte.tsx': 2,
  'src/features/users/BenutzerakteView.tsx': 2,
  'src/features/users/TagessollFelder.tsx': 2,
  'src/features/users/benutzerEntwurf.ts': 1,
  'src/features/vacations/abwesenheitText.ts': 1,
  'src/features/verlauf/objektVerlaufText.ts': 1,
  'src/features/worksheets/fotos.ts': 1,
};
const ZAHL_BLEIBT: Bleibt = {
  'src/features/accounting/export.ts': [1, BELEG],
  'src/features/invoices/belegArchiv.ts': [1, BELEG],
  'src/features/invoices/bmdExport.ts': [3, BELEG],
  'src/features/invoices/buchhaltungExport.ts': [2, BELEG],
  'src/features/invoices/ebinterface.ts': [3, 'zwei Zahlenformen der E-Rechnung (XML verlangt den Punkt) und der Rücklass-Text darin'],
  'src/features/invoices/kontoauszugLesen.ts': [1, 'Teil des Schlüssels, der eine Buchung wiedererkennt — nichts davon wird gezeigt'],
  'src/features/invoices/mahnung.ts': [1, 'der Zinssatz, wie ihn auch der Beleg nennt — ein Text für beide'],
  'src/features/invoices/mahnungPdf.ts': [2, BELEG],
  'src/features/invoices/pdf.ts': [3, BELEG],
  'src/features/invoices/totals.ts': [2, 'Beschriftung des Rabatts, wie sie auf dem Beleg steht — ein Text für beide'],
  'src/features/invoices/anzahlung.ts': [1, 'die Rechnungszeile „Anzahlung 30 % auf Angebot …“ — sie steht so auf dem Beleg'],
  'src/features/orders/bewegungsprotokoll.ts': [1, 'die ausgeführte Datei (CSV) — Export, die Form bleibt'],
  'src/features/orders/inventur.ts': [1, 'das Protokoll der Zählung als CSV — Export, die Form bleibt'],
};
const TAG_HEUTE: Record<string, number> = {
  'src/features/accounting/ProjectSummary.tsx': 1,
  'src/features/assignments/MonatsKalender.tsx': 1,
  'src/features/assignments/MyScheduleView.tsx': 1,
  'src/features/assignments/TagFenster.tsx': 4,
  'src/features/assignments/WochenEintraege.tsx': 1,
  'src/features/assignments/eingeteilt.ts': 2,
  'src/features/assignments/einsatzDaten.ts': 1,
  'src/features/assignments/monatsVorschau.ts': 3,
  'src/features/assignments/planTypen.ts': 2,
  'src/features/assignments/planungKopf.ts': 2,
  'src/features/assignments/wochenTermine.ts': 2,
  'src/features/dashboard/DashboardView.tsx': 1,
  'src/features/dashboard/start/regeln.ts': 2,
  'src/features/nachrichten/text.ts': 3,
  'src/features/orders/Einkaufsliste.tsx': 2,
  'src/features/plattform/PlattformView.tsx': 1,
  'src/features/projects/AkteUeberblick.tsx': 1,
  'src/features/projects/BaustellenakteView.tsx': 1,
  'src/features/projects/BetriebsurlaubHinweis.tsx': 1,
  'src/features/projects/MyProjectsView.tsx': 1,
  'src/features/settings/FirmendatenView.tsx': 1,
  'src/features/settings/ZweiFaktorKarte.tsx': 1,
  'src/features/termine/terminText.ts': 2,
  'src/features/time/TimeView.tsx': 1,
  'src/features/vacations/VacationsView.tsx': 1,
  'src/features/vacations/abwesenheitText.ts': 1,
};
const TAG_BLEIBT: Bleibt = {
  'src/components/MonthCalendar.tsx': [1, 'Vorlesename eines Kalendertags, mit ausgeschriebenem Monat („Montag, 23. November“)'],
  'src/features/accounting/baustellenNachweisPdf.ts': [1, BELEG],
  'src/features/accounting/export.ts': [1, BELEG],
  'src/features/accounting/hoursPdf.ts': [1, BELEG],
  'src/features/invoices/buchhaltungExport.ts': [1, BELEG],
  'src/features/invoices/mahnungPdf.ts': [1, BELEG],
  'src/features/invoices/pdf.ts': [2, BELEG],
  'src/features/invoices/summenZeilen.ts': [1, BELEG],
  'src/features/quotes/angebotPdf.ts': [1, BELEG],
};
const DAUER_HEUTE: Record<string, number> = {
  'src/features/accounting/tagesauswertung.ts': 1,
  'src/features/assignments/Einsatzaktionen.tsx': 1,
  'src/features/dashboard/start/aufbau.ts': 1,
  'src/features/projects/BaustellenUebersicht.tsx': 16,
  'src/features/projects/abschlussPunkte.ts': 2,
  'src/features/time/AufteilenDialog.tsx': 1,
  'src/features/time/TimeForm.tsx': 6,
  'src/features/vacations/VacationsView.tsx': 6,
};
const DAUER_BLEIBT: Bleibt = {
  'src/features/costing/NachkalkulationDetail.tsx': [3, 'Nachkalkulation: Stunden mal Satz, in Dezimalstunden wie die Kalkulation (E-F3)'],
  'src/features/projects/AdminProjectsView.tsx': [1, 'der Abstand zum Budget — in Dezimalstunden wie das Budget (E-F3)'],
  'src/features/projects/BaustellenUebersicht.tsx': [3, '„verbleibend“ und „über Budget“: der Abstand zum Budget, in Dezimalstunden wie das Budget (E-F3)'],
};
const EURO_HEUTE: Record<string, number> = {
  'src/features/invoices/InvoicesView.tsx': 3,
  'src/features/invoices/ebinterface.ts': 2,
  'src/features/invoices/empfaengerUid.ts': 1,
  'src/features/materials/datanorm.ts': 1,
  'src/features/projects/BaustellenakteView.tsx': 1,
  'src/features/settings/KontenrahmenView.tsx': 1,
  'src/features/settings/SettingsView.tsx': 5,
};
const EURO_BLEIBT: Bleibt = {
  'src/features/invoices/mahnung.ts': [1, 'der Zinssatz je Abschnitt, wie ihn auch der Beleg nennt — ein Text für beide'],
  'src/features/invoices/mahnungPdf.ts': [11, BELEG],
  'src/features/invoices/pdf.ts': [3, BELEG],
  'src/features/invoices/stornoPdf.ts': [2, BELEG],
};
const MENGE_HEUTE: Record<string, number> = {
  'src/features/dashboard/start/regeln.ts': 2,
  'src/features/orders/AdminOrdersView.tsx': 7,
  'src/features/orders/Einkaufsliste.tsx': 8,
  'src/features/orders/OrderView.tsx': 3,
  'src/features/orders/abschlussText.ts': 1,
  'src/features/worksheets/NichtAngekommen.tsx': 1,
  'src/features/worksheets/WorkSheetsListView.tsx': 1,
};
const MENGE_BLEIBT: Bleibt = {
  'src/components/PersonPicker.tsx': [1, 'das Zeichen am Knopf „entfernen“, keine Menge'],
  'src/features/invoices/ebinterface.ts': [1, 'eine Rechnung im Satz: „Menge × Einzelpreis ergibt …“'],
  'src/features/materials/datanorm.ts': [1, 'die Zeichentabelle der Großhändler-Datei (CP850), kein Text'],
  'src/features/nachrichten/Gespraech.tsx': [1, 'das Zeichen am Knopf „Anhang entfernen“, keine Menge'],
  'src/features/orders/einkauf.ts': [1, 'die Bestellmail an den Großhändler — wie die Bestellung als PDF'],
  'src/features/plattform/FehlerListe.tsx': [1, 'wie oft ein Fehler auftrat („5×“), keine Menge mit Einheit'],
  'src/features/quotes/PositionenTabelle.tsx': [1, 'eine Rechnung in der Zeile: „2 Stk × € 10,00“'],
  'src/features/settings/SupportzugangView.tsx': [1, 'wie oft ein Bereich geöffnet wurde („3×“), keine Menge mit Einheit'],
  'src/features/users/AustrittFolgen.tsx': [1, 'wie viele Tage gebucht sind („3 × Urlaub“), keine Menge mit Einheit'],
  'src/features/users/UrlaubsanspruchKarte.tsx': [1, 'der Rechenweg der Kürzung in der Hilfe, keine Menge'],
  'src/features/users/UserMgmtView.tsx': [2, 'der Rechenweg des anteiligen Urlaubs: „Jahresanspruch × Monate ÷ 12“'],
  'src/features/vacations/FreistellungenBestaetigen.tsx': [1, 'der Rechenweg der Kürzung: „Jahresanspruch × Kalendertage ÷ Tage“'],
};

/** Das Zeichen hinter der Zahl: „32,00 €“, `{betrag} €`. „78,00 €/h“ bleibt — dort ist es Teil der Einheit. */
const EURO_DAHINTER = /[\d…]\)? €(?!\/)|^€(?!\s*[\d…−/-])/;
/** Eine Menge mit Malzeichen statt Einheit: „×12“, „40 × Rohr“, „2× Dichtung“. */
const MAL = /×/;

describe('Eine Quelle für Zahl, Tag und Dauer', () => {
  const je = (art: Art) => ANSICHTEN().flatMap((d) => formate(d)).filter((f) => f.art === art);

  it('keine Ansicht formatiert eine Zahl selbst', () => {
    expect(abweichungen(je('zahl'), ZAHL_HEUTE, ZAHL_BLEIBT)).toEqual([]);
  }, 60_000);

  it('keine Ansicht schreibt Tag oder Wochentag selbst', () => {
    expect(abweichungen(je('tag'), TAG_HEUTE, TAG_BLEIBT)).toEqual([]);
  }, 60_000);

  it('keine Ansicht hängt einer gebuchten Dauer die Einheit selbst an', () => {
    expect(abweichungen(je('dauer'), DAUER_HEUTE, DAUER_BLEIBT)).toEqual([]);
  }, 60_000);

  it('Gegenprobe: jede selbst gebaute Form fällt auf', () => {
    const arten = (q: string) => formate('neu.tsx', q).map((f) => f.art);
    expect(arten("const t = b.toFixed(2);")).toEqual(['zahl']);
    expect(arten("const t = String(menge).replace('.', ',');")).toEqual(['zahl']);
    expect(arten("const t = n.toLocaleString('de-AT');")).toEqual(['zahl']);
    expect(arten("const f = new Intl.NumberFormat('de-AT', { maximumFractionDigits: 3 });")).toEqual(['zahl']);
    expect(arten("const t = d.toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit' });")).toEqual(['tag']);
    expect(arten("const f = new Intl.DateTimeFormat('de-AT', { weekday: 'short' });")).toEqual(['tag']);
    expect(arten('const t = `${fmtMin(m)} Std`;')).toEqual(['dauer']);
    expect(arten('export const X = () => <p>{fmtStd(m)} h gebucht</p>;')).toEqual(['dauer']);
  });

  it('Gegenprobe: die Quellen und technische Formen bleiben still', () => {
    const still = (q: string) => expect(formate('gut.tsx', q), q).toEqual([]);
    still('const t = `${euro(b)} offen, ${fmtDauer(m)}, ${tagKurz(iso)}, ${menge(12, einheit)}`;');
    // Kalkuliert und Budget in Dezimalstunden (E-F3).
    still('const t = `${fmtStunden(h)} h kalkuliert`;');
    // Der ISO-Tag in Wien ist ein Schlüssel, keine Anzeige.
    still("const t = new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' });");
    still("const t = new Date(ms).toLocaleString('de-AT', { day: '2-digit', hour: '2-digit' });");
    still("const t = d.toLocaleDateString('de-AT', { month: 'long' });");
  });
});

describe('Betrag und Menge im Text', () => {
  const alle = () => ANSICHTEN().flatMap((d) => texte(d));

  it('das Eurozeichen steht vor der Zahl', () => {
    const funde = alle().filter((t) => EURO_DAHINTER.test(t.text)).map((t) => ({ datei: t.datei, ort: stelle(t) }));
    expect(abweichungen(funde, EURO_HEUTE, EURO_BLEIBT)).toEqual([]);
  }, 60_000);

  it('eine Menge steht als Zahl und Einheit, nicht mit Malzeichen', () => {
    const funde = alle().filter((t) => MAL.test(t.text)).map((t) => ({ datei: t.datei, ort: stelle(t) }));
    expect(abweichungen(funde, MENGE_HEUTE, MENGE_BLEIBT)).toEqual([]);
  }, 60_000);

  it('Gegenprobe: „32,00 €“ fällt auf, „€ 32,00“ und „78,00 €/h“ nicht', () => {
    for (const t of ['Pauschale 40 €', 'höchstens … € je Rechnung']) expect(EURO_DAHINTER.test(t), t).toBe(true);
    for (const t of ['€ 32,00', '… €/h', 'Betrag (€)', '78,00 €/h']) expect(EURO_DAHINTER.test(t), t).toBe(false);
  });
});
