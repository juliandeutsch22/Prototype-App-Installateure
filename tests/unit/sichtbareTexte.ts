/**
 * DIE SICHTBAREN TEXTE AM QUELLTEXT LESEN (Paket 10 der Durchsicht vom
 * 23.11.2026). Grundlage des Wörter- und des Anrede-Wächters.
 *
 * Gelesen wird der Baum, nicht die Zeile: Text in JSX, Zeichenketten und
 * Textbausteine — auch in Hinweisen, Vorlesenamen und Meldungen, denn auch die
 * liest jemand. Kommentare sind kein Text. Was nur Schlüssel oder Klasse ist
 * (`className`, `type`, `import`, ein Vergleich `=== 'pdf'`, ein `case`,
 * ein Eigenschaftsname), bleibt außen vor.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

export interface Textstelle {
  datei: string;
  zeile: number;
  text: string;
  /** Der Knoten — für Wächter, die wissen müssen, worin der Text steht. */
  knoten: ts.Node;
}

/** Attribute, deren Wert kein Mensch liest. */
const KEIN_TEXT = new Set([
  'className', 'id', 'key', 'to', 'href', 'type', 'name', 'role', 'variant', 'htmlFor', 'inputMode', 'autoComplete',
  'autoCapitalize', 'enterKeyHint', 'd', 'viewBox', 'stufe', 'stand', 'tone', 'groesse', 'tastatur',
]);

export function quelldateien(...ordner: string[]): string[] {
  const lesen = (o: string): string[] => readdirSync(o).sort().flatMap((name) => {
    const pfad = join(o, name);
    if (statSync(pfad).isDirectory()) return lesen(pfad);
    return /\.tsx?$/.test(pfad) && !pfad.endsWith('.d.ts') ? [pfad] : [];
  });
  return (ordner.length ? ordner : ['src', 'shared']).flatMap(lesen);
}

function keinText(n: ts.Node): boolean {
  const e = n.parent;
  if (ts.isImportDeclaration(e) || ts.isExportDeclaration(e) || ts.isExternalModuleReference(e)) return true;
  if (ts.isLiteralTypeNode(e) || ts.isCaseClause(e) || ts.isElementAccessExpression(e)) return true;
  if (ts.isPropertyAssignment(e) && e.name === n) return true;
  if (ts.isJsxAttribute(e) && KEIN_TEXT.has(e.name.getText())) return true;
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind;
    if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken) return true;
  }
  // Auch `className={x ? 'a b' : …}` und die Vorlage darin.
  for (let k: ts.Node | undefined = e; k && !ts.isStatement(k); k = k.parent) {
    if (ts.isJsxAttribute(k)) return KEIN_TEXT.has(k.name.getText());
  }
  return false;
}

const baeume = new Map<string, Textstelle[]>();

/** Alle sichtbaren Texte einer Datei; Leerraum zusammengezogen, Eingesetztes als `…`. */
export function texte(datei: string, quelltext?: string): Textstelle[] {
  const bekannt = quelltext === undefined ? baeume.get(datei) : undefined;
  if (bekannt) return bekannt;
  const sf = ts.createSourceFile(datei, quelltext ?? readFileSync(datei, 'utf8'), ts.ScriptTarget.Latest, true,
    datei.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const aus: Textstelle[] = [];
  const dazu = (n: ts.Node, roh: string) => {
    const text = roh.replace(/[ \t\r\n]+/g, ' ').trim();
    if (!/\p{L}|[→›€×]/u.test(text)) return;
    aus.push({ datei, zeile: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, text, knoten: n });
  };
  const gehen = (n: ts.Node) => {
    if (ts.isJsxText(n)) dazu(n, n.text);
    else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) { if (!keinText(n)) dazu(n, n.text); }
    else if (ts.isTemplateExpression(n) && !keinText(n)) dazu(n, n.head.text + n.templateSpans.map((s) => `…${s.literal.text}`).join(''));
    ts.forEachChild(n, gehen);
  };
  gehen(sf);
  if (quelltext === undefined) baeume.set(datei, aus);
  return aus;
}

export const stelle = (t: Textstelle) => `${t.datei}:${t.zeile} „${t.text.slice(0, 90)}“`;

/**
 * WELCHES SEITENPAKET EINE STELLE BERICHTIGT (Plan der Durchsicht, Tabelle
 * 9.3): jede Seite wird genau einmal umgebaut, und dabei gehen ihre Einträge
 * aus den Listen der Wächter. Der längste passende Anfang gilt.
 */
const SEITENPAKET: [string, number][] = [
  // Der Text beschreibt das Modul Lager — er geht mit den Seiten des Lagers.
  ['src/lib/module.ts', 16],
  ['src/app/', 13], ['src/app/ErrorBoundary.tsx', 20], ['src/app/guards.tsx', 20],
  ['src/features/accounting/', 19],
  ['src/features/angebotAnnahme/', 18],
  ['src/features/assignments/', 17],
  ['src/features/assignments/Einsatzaktionen.tsx', 14], ['src/features/assignments/KalenderAboKarte.tsx', 14],
  ['src/features/assignments/MyScheduleView.tsx', 14], ['src/features/assignments/RuestlisteAbhaken.tsx', 14],
  ['src/features/assignments/TeamWoche.tsx', 14],
  ['src/features/auftragseingang/', 18],
  ['src/features/auth/', 20],
  ['src/features/belegMail/', 15],
  ['src/features/costing/', 15],
  ['src/features/customers/', 18],
  ['src/features/dashboard/', 13],
  ['src/features/invoices/', 15],
  ['src/features/liegenschaften/', 18],
  ['src/features/maintenance/', 18],
  ['src/features/materials/', 16],
  ['src/features/modules/', 20],
  ['src/features/nachrichten/', 14], ['src/features/nachrichten/NachrichtenEinstellungen.tsx', 20],
  ['src/features/orders/', 16],
  ['src/features/orders/Einkaufsliste.tsx', 25], ['src/features/orders/einkauf.ts', 25],
  ['src/features/orders/MeinFahrzeug.tsx', 14], ['src/features/orders/OrderView.tsx', 14], ['src/features/orders/RetoureFenster.tsx', 14],
  ['src/features/papierkorb/', 20],
  ['src/features/plattform/', 20],
  ['src/features/projects/', 18], ['src/features/projects/MyProjectsView.tsx', 14],
  ['src/features/quotes/', 18],
  ['src/features/recht/', 20],
  ['src/features/settings/', 20],
  ['src/features/termine/', 17],
  ['src/features/time/', 14],
  ['src/features/users/', 19],
  ['src/features/vacations/', 19],
  ['src/features/verlauf/', 18],
  ['src/features/worksheets/', 14],
  ['src/features/worksheets/NichtAngekommen.tsx', 18], ['src/features/worksheets/WorkSheetsListView.tsx', 18],
];

export function seitenpaket(datei: string): number | undefined {
  return SEITENPAKET.filter(([p]) => datei.startsWith(p)).sort((a, b) => b[0].length - a[0].length)[0]?.[1];
}

/** Eine Stelle, die bleibt: wie viele, und warum. */
export type Bleibt = Record<string, [number, string]>;

/**
 * Funde je Datei gegen die Liste von heute (`heute`) und die Stellen, die
 * bleiben (`bleibt`). Die Zahlen gelten genau: eine neue Stelle fällt auf, und
 * eine berichtigte zwingt, die Liste zu senken — sonst stiege sie unbemerkt
 * wieder. In `heute` steht nur, was ein Seitenpaket berichtigt; gemeinsame
 * Bausteine gehören nicht hinein, die berichtigt, wer sie anfasst.
 */
export function abweichungen(funde: { datei: string; ort: string }[], heute: Record<string, number>, bleibt: Bleibt = {}): string[] {
  const je = new Map<string, string[]>();
  for (const f of funde) je.set(f.datei, [...(je.get(f.datei) ?? []), f.ort]);
  const zahlen = [...new Set([...je.keys(), ...Object.keys(heute), ...Object.keys(bleibt)])].sort().flatMap((datei) => {
    const orte = je.get(datei) ?? [];
    const soll = (heute[datei] ?? 0) + (bleibt[datei]?.[0] ?? 0);
    return orte.length === soll ? [] : [`${datei}: ${orte.length} gefunden, ${soll} in der Liste`, ...orte.map((o) => `    ${o}`)];
  });
  const ohnePaket = Object.keys(heute).filter((d) => !seitenpaket(d)).map((d) => `${d}: kein Seitenpaket — hier berichtigen oder mit Grund unter „bleibt“`);
  const ohneGrund = Object.entries(bleibt).filter(([, [, grund]]) => grund.length < 30).map(([d]) => `${d}: ohne Grund`);
  return [...zahlen, ...ohnePaket, ...ohneGrund];
}
