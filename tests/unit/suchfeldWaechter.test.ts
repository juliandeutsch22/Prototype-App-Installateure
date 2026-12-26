import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { quelldateien } from './quelltext';

/*
  `type="search"` NUR IM SUCHBAUSTEIN (Paket 9, Schritt 9; V-6, V-B4). Wer ein
  eigenes Suchfeld baut, verliert Lupe, Rahmen als Tastfläche und die Farbe des
  Platzhalters — so stand die Personensuche der Mitarbeiterübersicht mit
  2,5 : 1 da.

  Gegenprobe: am Stand davor meldet die Prüfung `AccountingView`,
  `EinstellungenUebersicht`, `Postfach`, `NeueNachricht`, `PlanungsAblage` und
  `LotBausteine`.
*/

/** Auswahlfelder: sie wählen etwas in ein Formular (Beschriftung, Trefferliste) — kein Suchfeld einer Seite. */
const AUSWAHL: Record<string, string> = {
  'src/app/Suchfenster.tsx': '„Suchen oder springen“: das Feld ist der Kopf eines eigenen Fensters, mit Lupe und Trefferliste',
  'src/components/BaustellenSuche.tsx': 'Baustelle wählen',
  'src/components/KundenAuswahl.tsx': 'Kunde wählen',
  'src/components/PersonPicker.tsx': 'Personen wählen',
  'src/features/assignments/RuestlistePlanen.tsx': 'Artikel für die Rüstliste wählen',
  'src/features/invoices/SammelAuswahlFenster.tsx': 'Baustellen für die Sammelrechnung wählen',
  'src/features/liegenschaften/LiegenschaftAuswahl.tsx': 'Liegenschaft wählen',
  'src/features/materials/OffeneLieferantenartikel.tsx': 'eigenen Artikel zum Lieferantenartikel wählen',
  'src/features/muster/MusterSchreibweise.tsx': 'Musterseite: Tastatur eines Auswahlfelds',
  'src/features/muster/MusterV10.tsx': 'Musterseite: Auswahlfeld im Formular',
  'src/features/orders/FahrzeugAuffuellen.tsx': 'Artikel in die Bestückung des Fahrzeugs wählen',
  'src/features/orders/RetoureFenster.tsx': 'Artikel zum Zurückgeben wählen',
  'src/features/orders/StockView.tsx': 'Artikel für Wareneingang und Umbuchung wählen',
  'src/features/orders/ZaehllisteView.tsx': 'Artikel in die Zählliste aufnehmen',
  'src/features/quotes/KatalogSuche.tsx': 'Artikel in die Position wählen',
  'src/features/worksheets/MaterialErfassen.tsx': 'Material auf den Schein wählen',
};
const SUCHE = /type=(?:"search"|\{'search'\})/;
const fundstellen = (dateien: { pfad: string; text: string }[]) => dateien.filter((d) => SUCHE.test(d.text)).map((d) => d.pfad).filter((p) => p !== 'src/components/LotBausteine.tsx').sort();

describe('Ein Suchfeld für jede Suche', () => {
  it('nur der Baustein und die benannten Auswahlfelder tragen `type="search"`', () => {
    expect(fundstellen(quelldateien())).toEqual(Object.keys(AUSWAHL).sort());
    // In der Datei des Bausteins genau das eine Feld.
    expect(readFileSync('src/components/LotBausteine.tsx', 'utf8').match(/type="search"/g)).toHaveLength(1);
  });

  it('kein Rahmen des Suchfelds von Hand', () => {
    const vonHand = quelldateien().filter((d) => d.pfad !== 'src/components/LotBausteine.tsx' && /className="[^"]*\blistenleiste-suche\b/.test(d.text)).map((d) => d.pfad);
    expect(vonHand).toEqual([]);
  });

  it('der Platzhalter hat eine Grundfarbe für jedes Feld (V-6)', () => {
    const css = readFileSync('src/index.css', 'utf8');
    expect(css).toMatch(/\ninput::placeholder,\ntextarea::placeholder \{\s*color: var\(--text-placeholder\);\s*\}/);
  });

  it('Gegenprobe: ein neues Suchfeld von Hand fällt auf', () => {
    expect(fundstellen([{ pfad: 'src/features/x/Neu.tsx', text: '<input type="search" className="ue-suche" />' }])).toEqual(['src/features/x/Neu.tsx']);
  });
});
