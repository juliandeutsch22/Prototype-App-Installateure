/**
 * KEIN ROHES `e.message` IN EINER ANSICHT (Durchsicht 23.11.2026, D3-17).
 *
 * Was der Server ablehnt, geht durch `grundAus` (`src/lib/fehlerGrund.ts`):
 * die deutschen Gründe der Datenbank kommen wörtlich an, Maschinentext weicht
 * dem Satz der Stelle. Eine Ansicht, die `e.message` selbst zeigt, zeigt eines
 * Tages „genannt is not iterable“.
 *
 * DIE LISTE IST DER STAND VON HEUTE, NICHT DIE REGEL. Umgestellt wird mit der
 * Seite (Stufe C, welche: `seitenpaket`); wer eine Seite umbaut, senkt ihre Zahl.
 * Nicht gezählt wird, was niemand liest: ein Vergleich (`/…/.test(e.message)`),
 * eine Meldung, die schon durch `grundAus` geht.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { abweichungen, quelldateien, type Bleibt } from './sichtbareTexte';

const HEUTE: Record<string, number> = {
  'src/app/AuthContext.tsx': 1,
  'src/features/accounting/AccountingView.tsx': 2,
  'src/features/accounting/ArbeitszeitGrenzenKarte.tsx': 2,
  'src/features/accounting/useArbeitszeitGrenzen.ts': 1,
  'src/features/angebotAnnahme/AngebotAnnahmeSeite.tsx': 3,
  'src/features/assignments/AssignmentsView.tsx': 2,
  'src/features/assignments/MyScheduleView.tsx': 1,
  'src/features/assignments/useWochenDaten.ts': 1,
  'src/features/auth/PasswortAendern.tsx': 1,
  'src/features/auth/ZweiFaktorEinrichten.tsx': 2,
  'src/features/auth/ZweiFaktorSeite.tsx': 1,
  'src/features/costing/NachkalkulationView.tsx': 1,
  'src/features/customers/KundenImport.tsx': 2,
  'src/features/invoices/EbInterfaceDialog.tsx': 1,
  'src/features/invoices/InvoicesView.tsx': 1,
  'src/features/maintenance/WartungenView.tsx': 6,
  'src/features/materials/KatalogImport.tsx': 6,
  'src/features/materials/Lieferantenvergleich.tsx': 1,
  'src/features/materials/OffeneLieferantenartikel.tsx': 1,
  'src/features/orders/AdminOrdersView.tsx': 3,
  'src/features/orders/MaterialCatalog.tsx': 1,
  'src/features/orders/OrderView.tsx': 1,
  'src/features/orders/StockView.tsx': 1,
  'src/features/plattform/BasiszinsZentral.tsx': 2,
  'src/features/plattform/BetriebVerwalten.tsx': 1,
  'src/features/plattform/NotzugangPasswort.tsx': 2,
  'src/features/plattform/NotzugangZweiFaktor.tsx': 2,
  'src/features/plattform/PlattformView.tsx': 5,
  'src/features/plattform/Rechtstexte.tsx': 2,
  'src/features/projects/AdminProjectsView.tsx': 1,
  'src/features/projects/MyProjectsView.tsx': 1,
  'src/features/quotes/QuotesView.tsx': 1,
  'src/features/recht/Datenauskunft.tsx': 2,
  'src/features/recht/RechtSeite.tsx': 1,
  'src/features/recht/RechtstextHinweis.tsx': 1,
  'src/features/settings/KontenrahmenView.tsx': 2,
  'src/features/settings/SicherungView.tsx': 3,
  'src/features/settings/SupportzugangView.tsx': 3,
  'src/features/settings/ZweiFaktorKarte.tsx': 2,
  'src/features/time/TimeView.tsx': 1,
  'src/features/users/GeburtsdatumKarte.tsx': 1,
  'src/features/users/UserMgmtView.tsx': 1,
  'src/features/worksheets/WorkSheetsListView.tsx': 3,
};

const BLEIBT: Bleibt = {
  'src/app/ErrorBoundary.tsx': [1, 'steht zugeklappt unter „Technische Details“ — dort ist der rohe Text der Zweck'],
  'src/components/Toast.tsx': [1, '`message` ist hier das Feld der Meldung selbst, kein Fehler'],
  'src/features/invoices/KontoauszugView.tsx': [1, 'eigener Fehler `AuszugUnlesbar` mit deutschem Satz; alles andere geht durch `grundAus`'],
  'src/features/settings/FirmendatenView.tsx': [1, 'eigener Fehler `LogoFehler` mit deutschem Satz; alles andere weicht dem festen Satz'],
  'src/features/users/anlegeFehler.ts': [1, 'die Übersetzung selbst: liest die Meldung und gibt deutsche Sätze zurück'],
  'src/features/worksheets/WorkSheetView.tsx': [1, 'nur die Frage, ob es am Netz lag (`istNetzfehler`) — gezeigt wird der Text nicht'],
};

/** Läuft der Text durch `grundAus`, oder wird er nur geprüft (Muster, Vergleich)? */
function erlaubt(n: ts.Node): boolean {
  for (let k: ts.Node = n; k.parent && !ts.isStatement(k); k = k.parent) {
    const e = k.parent;
    if (ts.isCallExpression(e) && e.arguments.includes(k as ts.Expression)) {
      const f = e.expression;
      if (ts.isIdentifier(f) && f.text === 'grundAus') return true;
      if (ts.isPropertyAccessExpression(f) && /^(test|match|includes|startsWith)$/.test(f.name.text)) return true;
    }
    if (ts.isPropertyAccessExpression(e) && /^(includes|startsWith|match|endsWith)$/.test(e.name.text) && e.expression === k) return true;
    if (ts.isBinaryExpression(e) && /^[!=]==?$/.test(e.operatorToken.getText())) return true;
  }
  return false;
}

export function roheMeldungen(datei: string, quelltext?: string): { datei: string; ort: string }[] {
  const quelle = quelltext ?? readFileSync(datei, 'utf8');
  // Ohne das Wort lohnt der Parser nicht — gut die Hälfte der Dateien.
  if (!quelle.includes('.message')) return [];
  const sf = ts.createSourceFile(datei, quelle, ts.ScriptTarget.Latest, true,
    datei.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const funde: { datei: string; ort: string }[] = [];
  const gehen = (n: ts.Node) => {
    if (ts.isPropertyAccessExpression(n) && n.name.text === 'message' && !erlaubt(n)) {
      const zeile = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
      funde.push({ datei, ort: `${datei}:${zeile} ${n.parent.getText().replace(/\s+/g, ' ').slice(0, 90)}` });
    }
    ts.forEachChild(n, gehen);
  };
  gehen(sf);
  return funde;
}

const ANSICHTEN = () => quelldateien('src/app', 'src/components', 'src/features');

describe('Fehlertexte in den Ansichten', () => {
  it('kein rohes `e.message` außer den aufgelisteten Stellen', () => {
    expect(abweichungen(ANSICHTEN().flatMap((d) => roheMeldungen(d)), HEUTE, BLEIBT)).toEqual([]);
  }, 60_000);

  it('Gegenprobe: die verbotenen Formen fallen auf', () => {
    const zahl = (q: string) => roheMeldungen('neu.tsx', q).length;
    expect(zahl('f().catch((e: Error) => setFehler(e.message));')).toBe(1);
    expect(zahl('toast.error((e as Error).message);')).toBe(1);
    expect(zahl("setFehler(e instanceof Error ? e.message : 'Das ging nicht.');")).toBe(1);
    expect(zahl('setFehler(`Nicht verworfen: ${(e as Error).message}`);')).toBe(1);
    expect(zahl('const grund = e.message; toast.error(grund);')).toBe(1);
  });

  it('Gegenprobe: `grundAus` und ein bloßer Vergleich bleiben still', () => {
    const still = (q: string) => expect(roheMeldungen('gut.tsx', q), q).toEqual([]);
    still("setFehler(grundAus(e, 'Das ging nicht.'));");
    still("setFehler(grundAus(new Error(antwort.message), 'Das ging nicht.'));");
    still("if (/abgelaufen/.test(e.message)) neu();");
    still("if (e.message.includes('abgelaufen') || e.message === 'x') neu();");
  });
});
