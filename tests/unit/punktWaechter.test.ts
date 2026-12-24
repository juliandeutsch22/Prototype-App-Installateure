/**
 * DER PUNKT-WÄCHTER IM QUELLTEXT (Punktregel in `docs/design/v10/style.md`,
 * „Text und Punkte“; Paket 11 der Durchsicht vom 23.11.2026).
 *
 * Höchstens ein „·“ je sichtbarer Textzeile. Im Quelltext heißt das: kein
 * `join(' · ')` außerhalb des Verbinders `Angaben` und kein Text, in dem zwei
 * Punkte zugleich dastehen können (`punktQuelle.ts`). Was wirklich in einer
 * Zeile steht, misst `tests/links/punkte.spec.ts` im Browser.
 *
 * DIE LISTE IST DER STAND VON HEUTE, NICHT DIE REGEL. Umgestellt wird mit der
 * Seite (Stufe C); das Paket daneben sagt, mit welcher. Wer eine Seite
 * umbaut, senkt ihre Zahl oder streicht die Zeile — die Zahlen gelten genau,
 * damit eine gesunkene nicht unbemerkt wieder steigt. Neues kommt nicht dazu:
 * eine Begleitzeile setzt `Angaben`.
 */
import { describe, it, expect } from 'vitest';
import { punktFunde, quelldateien, type Fund } from './punktQuelle';

const HEUTE: Record<string, { join: number; ketten: number; paket: number }> = {
  'src/app/Suchfenster.tsx': { join: 2, ketten: 0, paket: 13 },
  'src/components/BaustellenSuche.tsx': { join: 1, ketten: 0, paket: 18 },
  'src/features/accounting/ImDienst.tsx': { join: 0, ketten: 1, paket: 19 },
  'src/features/accounting/PersonFenster.tsx': { join: 1, ketten: 1, paket: 19 },
  'src/features/accounting/ProjectSummary.tsx': { join: 0, ketten: 1, paket: 19 },
  'src/features/accounting/tagesauswertung.ts': { join: 1, ketten: 0, paket: 19 },
  'src/features/accounting/useArbeitszeitGrenzen.ts': { join: 1, ketten: 0, paket: 19 },
  'src/features/assignments/EinsatzFormular.tsx': { join: 2, ketten: 0, paket: 17 },
  'src/features/assignments/Einsatzaktionen.tsx': { join: 0, ketten: 1, paket: 14 },
  'src/features/assignments/Einsatzplanung.tsx': { join: 0, ketten: 1, paket: 17 },
  'src/features/assignments/MonatsAnsicht.tsx': { join: 1, ketten: 1, paket: 17 },
  'src/features/assignments/RuestlistePlanen.tsx': { join: 1, ketten: 1, paket: 17 },
  'src/features/assignments/TagFenster.tsx': { join: 4, ketten: 0, paket: 17 },
  'src/features/assignments/VerschiebenFenster.tsx': { join: 0, ketten: 1, paket: 17 },
  'src/features/assignments/WochenEintraege.tsx': { join: 1, ketten: 0, paket: 17 },
  'src/features/auftragseingang/EingaengeView.tsx': { join: 1, ketten: 0, paket: 18 },
  'src/features/auftragseingang/EingangView.tsx': { join: 2, ketten: 0, paket: 18 },
  'src/features/costing/NachkalkulationDetail.tsx': { join: 1, ketten: 0, paket: 15 },
  'src/features/customers/KundenakteView.tsx': { join: 1, ketten: 0, paket: 18 },
  'src/features/customers/UidVies.tsx': { join: 0, ketten: 1, paket: 18 },
  'src/features/customers/kundenCsv.ts': { join: 1, ketten: 0, paket: 18 },
  'src/features/dashboard/DashboardView.tsx': { join: 1, ketten: 1, paket: 13 },
  'src/features/dashboard/start/HeuteLeitung.tsx': { join: 1, ketten: 0, paket: 13 },
  'src/features/dashboard/start/aufbau.ts': { join: 2, ketten: 1, paket: 13 },
  'src/features/dashboard/start/regeln.ts': { join: 10, ketten: 0, paket: 13 },
  // Export und Zahlungen kamen mit Paket 7 aus der Rechnungsansicht — dieselben Stellen.
  'src/features/invoices/BuchhaltungsExport.tsx': { join: 0, ketten: 1, paket: 15 },
  'src/features/invoices/InvoicesView.tsx': { join: 4, ketten: 3, paket: 15 },
  'src/features/invoices/ZahlungFenster.tsx': { join: 0, ketten: 2, paket: 15 },
  'src/features/invoices/KontoauszugView.tsx': { join: 1, ketten: 1, paket: 15 },
  'src/features/invoices/RechnungDetail.tsx': { join: 1, ketten: 0, paket: 15 },
  'src/features/invoices/RechnungenLesen.tsx': { join: 0, ketten: 1, paket: 15 },
  'src/features/liegenschaften/KundenLiegenschaften.tsx': { join: 2, ketten: 0, paket: 18 },
  'src/features/liegenschaften/LiegenschaftView.tsx': { join: 5, ketten: 0, paket: 18 },
  'src/features/liegenschaften/LiegenschaftVorschlaege.tsx': { join: 1, ketten: 0, paket: 18 },
  'src/features/liegenschaften/liegenschaftText.ts': { join: 1, ketten: 0, paket: 18 },
  'src/features/maintenance/WartungenView.tsx': { join: 0, ketten: 1, paket: 18 },
  'src/features/materials/KatalogImport.tsx': { join: 0, ketten: 2, paket: 16 },
  'src/features/materials/OffeneLieferantenartikel.tsx': { join: 3, ketten: 0, paket: 16 },
  'src/features/materials/datanorm.ts': { join: 1, ketten: 0, paket: 16 },
  'src/features/nachrichten/NachrichtenEinstellungen.tsx': { join: 1, ketten: 0, paket: 20 },
  'src/features/nachrichten/NachrichtenView.tsx': { join: 2, ketten: 0, paket: 14 },
  'src/features/orders/AdminOrdersView.tsx': { join: 0, ketten: 1, paket: 16 },
  'src/features/orders/Einkaufsliste.tsx': { join: 4, ketten: 0, paket: 25 },
  'src/features/orders/LagerDialoge.tsx': { join: 2, ketten: 2, paket: 16 },
  'src/features/orders/MaterialCatalog.tsx': { join: 1, ketten: 0, paket: 16 },
  'src/features/orders/OrderView.tsx': { join: 5, ketten: 1, paket: 14 },
  'src/features/orders/RetoureFenster.tsx': { join: 2, ketten: 0, paket: 14 },
  'src/features/orders/StockView.tsx': { join: 3, ketten: 0, paket: 16 },
  'src/features/orders/ZaehllisteView.tsx': { join: 3, ketten: 1, paket: 16 },
  'src/features/orders/Zaehllisten.tsx': { join: 1, ketten: 0, paket: 16 },
  'src/features/orders/bestellvorschlag.ts': { join: 1, ketten: 0, paket: 25 },
  'src/features/orders/inventur.ts': { join: 1, ketten: 0, paket: 16 },
  'src/features/papierkorb/PapierkorbView.tsx': { join: 1, ketten: 1, paket: 20 },
  'src/features/plattform/FehlerListe.tsx': { join: 0, ketten: 3, paket: 20 },
  'src/features/plattform/Rechtstexte.tsx': { join: 1, ketten: 1, paket: 20 },
  'src/features/projects/BaustellenUebersicht.tsx': { join: 0, ketten: 1, paket: 18 },
  'src/features/projects/MyProjectsView.tsx': { join: 0, ketten: 1, paket: 14 },
  'src/features/projects/PlaeneListe.tsx': { join: 1, ketten: 0, paket: 18 },
  'src/features/quotes/AngebotView.tsx': { join: 2, ketten: 0, paket: 18 },
  'src/features/quotes/KatalogSuche.tsx': { join: 1, ketten: 0, paket: 18 },
  'src/features/quotes/QuotesView.tsx': { join: 0, ketten: 3, paket: 18 },
  'src/features/quotes/annahmeLink.ts': { join: 1, ketten: 0, paket: 18 },
  'src/features/settings/SupportzugangView.tsx': { join: 1, ketten: 1, paket: 20 },
  'src/features/settings/ZeitfelderView.tsx': { join: 1, ketten: 0, paket: 20 },
  'src/features/termine/terminText.ts': { join: 1, ketten: 0, paket: 17 },
  'src/features/time/AufteilenDialog.tsx': { join: 0, ketten: 1, paket: 14 },
  'src/features/time/NochNichtGesendet.tsx': { join: 1, ketten: 0, paket: 14 },
  'src/features/time/TimeForm.tsx': { join: 1, ketten: 0, paket: 14 },
  'src/features/time/TimeView.tsx': { join: 2, ketten: 3, paket: 14 },
  'src/features/time/ZeitfeldAngaben.tsx': { join: 1, ketten: 0, paket: 14 },
  'src/features/time/ZeitsitzungPanel.tsx': { join: 0, ketten: 2, paket: 14 },
  'src/features/users/ArbeitszeitVerlaufKarte.tsx': { join: 2, ketten: 1, paket: 19 },
  'src/features/users/BenutzerakteView.tsx': { join: 1, ketten: 1, paket: 19 },
  'src/features/users/KontoUmstellen.tsx': { join: 0, ketten: 1, paket: 19 },
  'src/features/vacations/AntragFenster.tsx': { join: 2, ketten: 0, paket: 19 },
  'src/features/vacations/BetriebsurlaubReiter.tsx': { join: 1, ketten: 0, paket: 19 },
  'src/features/vacations/FreistellungenBestaetigen.tsx': { join: 0, ketten: 1, paket: 19 },
  'src/features/vacations/Krankmeldungen.tsx': { join: 1, ketten: 0, paket: 19 },
  'src/features/vacations/VacationsView.tsx': { join: 1, ketten: 0, paket: 19 },
  'src/features/verlauf/objektVerlaufText.ts': { join: 1, ketten: 0, paket: 18 },
  'src/features/worksheets/MaterialErfassen.tsx': { join: 2, ketten: 0, paket: 14 },
  'src/features/worksheets/NichtAngekommen.tsx': { join: 0, ketten: 1, paket: 18 },
  'src/features/worksheets/WorkSheetView.tsx': { join: 0, ketten: 1, paket: 14 },
  'src/features/worksheets/WorkSheetsListView.tsx': { join: 0, ketten: 4, paket: 18 },
};

/** Bleibt auch nach Stufe C — die Regel selbst nimmt es aus, oder es ist kein Bildschirm. */
const BLEIBT: Record<string, { join: number; ketten: number; grund: string }> = {
  'src/features/accounting/hoursPdf.ts': { join: 1, ketten: 0, grund: 'Stundennachweis als PDF — ein Beleg, kein Bildschirm; geprüft Byte für Byte' },
  'src/features/customers/KundenakteView.tsx': { join: 0, ketten: 1, grund: 'Belegzeile der Akte (E99, E-R3): links Datum und Nummer, rechts Betrag und Stand — zwei Spalten' },
  'src/features/invoices/Mahnen.tsx': { join: 0, ketten: 2, grund: 'Mahnlauf: Summenzeile der zugeklappten Karte (E98) und die Zeile, die in halber Breite steht (Punktregel 5)' },
  'src/features/invoices/ebinterface.ts': { join: 1, ketten: 0, grund: 'E-Rechnung (XML) — Text in einem Datenfeld, kein Bildschirm' },
  'src/features/invoices/pdf.ts': { join: 1, ketten: 0, grund: 'Rechnung als PDF — ein Beleg, kein Bildschirm; geprüft Byte für Byte' },
  'src/lib/baustellenTitel.ts': { join: 2, ketten: 0, grund: 'Eintrag im Auswahlfeld des Geräts (E91): eine Zeichenkette ohne Schrift und Abstand' },
  'src/lib/belegLayout.ts': { join: 1, ketten: 0, grund: 'Absenderzeile im Fenster des Briefs — ein Beleg, kein Bildschirm; geprüft Byte für Byte' },
};

const zaehlen = (funde: Fund[]) => ({ join: funde.filter((f) => f.art === 'join').length, ketten: funde.filter((f) => f.art === 'kette').length });

describe('Punktregel im Quelltext', () => {
  it('kein `join(\' · \')` und keine Kette außer den aufgelisteten', () => {
    const abweichung = quelldateien().flatMap((datei) => {
      const funde = punktFunde(datei);
      const ist = zaehlen(funde);
      const soll = { join: (HEUTE[datei]?.join ?? 0) + (BLEIBT[datei]?.join ?? 0), ketten: (HEUTE[datei]?.ketten ?? 0) + (BLEIBT[datei]?.ketten ?? 0) };
      if (ist.join === soll.join && ist.ketten === soll.ketten) return [];
      return [`${datei}: ${ist.join} join (Liste ${soll.join}), ${ist.ketten} Ketten (Liste ${soll.ketten})`, ...funde.map((f) => `    ${f.art} ${f.ort} ${f.text}`)];
    });
    expect(abweichung).toEqual([]);
  }, 60_000);

  it('die Liste nennt nur Dateien, die es gibt, und jede Ausnahme ihren Grund', () => {
    const da = new Set(quelldateien());
    expect([...Object.keys(HEUTE), ...Object.keys(BLEIBT)].filter((d) => !da.has(d))).toEqual([]);
    for (const [datei, e] of Object.entries(HEUTE)) expect(e.join + e.ketten, datei).toBeGreaterThan(0);
    for (const [datei, e] of Object.entries(BLEIBT)) expect(e.grund.length, datei).toBeGreaterThan(30);
  });

  it('die Musterseite und die Bausteine halten die Regel schon — außer der Suche einer Baustelle', () => {
    const funde = quelldateien().filter((d) => d.startsWith('src/features/muster/') || d.startsWith('src/components/')).filter((d) => punktFunde(d).length);
    expect(funde).toEqual(['src/components/BaustellenSuche.tsx']);
  });

  it('Gegenprobe: jede verbotene Form fällt auf', () => {
    const arten = (q: string) => punktFunde('neu.tsx', q).map((f) => f.art);
    expect(arten("const t = [a, b].filter(Boolean).join(' · ');")).toEqual(['join']);
    expect(arten("const t = 'Huber · Regie · offen';")).toEqual(['kette']);
    expect(arten('const t = `${a} · ${b} · ${c}`;')).toEqual(['kette']);
    expect(arten("const t = `${a} · ${b}` + (c ? ` · ${c}` : '');")).toEqual(['kette']);
    expect(arten('export const X = () => <p>{a} · {b}{c && <> · {c}</>}</p>;')).toEqual(['kette']);
    expect(arten('export const X = () => <ListRow title="Huber · Bad · offen" />;')).toEqual(['kette']);
    // Eine Kette ist eine Fundstelle, nicht eine je Teil; ein `join` darin zählt für sich.
    expect(arten("export const X = () => <p>{a} · <span>{b} · {c} · {d}</span></p>;")).toEqual(['kette']);
  });

  it('Gegenprobe: was die Regel erlaubt, bleibt still', () => {
    const still = (q: string) => expect(punktFunde('gut.tsx', q), q).toEqual([]);
    still("const t = `${a} · ${b}`;");
    // Getrennte Zweige: auf dem Bildschirm steht einer davon.
    still("const t = x ? `${a} · ${b}` : `${c} · ${d}`;");
    still('export const X = () => <p>{x ? <> · {a}</> : <> · {b}</>}</p>;');
    // Eigene Zeilen: je Zeile ein Punkt.
    still('export const X = () => <div><p>{a} · {b}</p><p>{c} · {d}</p></div>;');
    still('export const X = () => <p><span className="block">{a} · {b}</span><span className="block">{c} · {d}</span></p>;');
    // Text ohne Satzbild: Werkzeugtipp, Vorlesetext, Auswahlfeld des Geräts.
    still("export const X = () => <button title={[a, b, c].join(' · ')} aria-label={`${a} · ${b} · ${c}`} />;");
    still("export const X = () => <option value={1}>{[a, b, c].join(' · ')}</option>;");
    still("export const X = () => <Angaben teile={[a, b, <Nummer>{c}</Nummer>]} />;");
    // Kommentare sind kein Text.
    still("/* a · b · c */ const t = 1; // d · e · f");
  });
});
