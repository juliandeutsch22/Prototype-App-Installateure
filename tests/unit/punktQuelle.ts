/**
 * TRENNPUNKTE AM QUELLTEXT LESEN (Punktregel in `docs/design/v10/style.md`,
 * Abschnitt „Text und Punkte“; Paket 11 der Durchsicht vom 23.11.2026).
 *
 * Gesucht wird, was eine KETTE macht — zwei und mehr „·“ in einem Text:
 *
 *   join    `….join(' · ')` — wie viele Teile es werden, weiß erst der
 *           Bildschirm; genau dafür gibt es den Verbinder `Angaben`.
 *   Kette   eine Zeichenkette, eine Vorlage oder ein Stück JSX, in dem zwei
 *           Punkte zugleich dastehen können.
 *
 * GEZÄHLT WIRD, WAS GLEICHZEITIG DASTEHT: von den Zweigen einer Bedingung der
 * größere, `a && b` zählt `b`, ein Vergleich nichts. Ein Suchmuster über den
 * Text sah in `x ? 'a · b' : 'c · d'` zwei Punkte, auf dem Bildschirm steht
 * einer.
 *
 * Nicht gezählt: `title` am HTML-Element, `aria-*` und `<option>` (Text ohne
 * Satzbild — dort trägt nur ein Zeichen die Trennung) sowie Kommentare.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

export type Fund = { art: 'join' | 'kette'; ort: string; text: string };

export function quelldateien(ordner = 'src'): string[] {
  return readdirSync(ordner).flatMap((name) => {
    const pfad = join(ordner, name);
    if (statSync(pfad).isDirectory()) return quelldateien(pfad);
    return /\.tsx?$/.test(pfad) && !pfad.endsWith('.d.ts') ? [pfad] : [];
  });
}

const punkte = (s: string) => (s.match(/[·•]/g) ?? []).length;

/** Elemente, die im Satz mitlaufen — ihr Text steht in derselben Zeile wie der davor. */
const IM_SATZ = new Set(['span', 'b', 'strong', 'em', 'small', 'time', 'i', 'a', 'Link', 'Nummer', 'OhneUmbruch']);

type JsxStueck = ts.JsxElement | ts.JsxFragment;
const istStueck = (n: ts.Node): n is JsxStueck => ts.isJsxElement(n) || ts.isJsxFragment(n);

function imSatz(e: ts.JsxElement): boolean {
  if (!IM_SATZ.has(e.openingElement.tagName.getText())) return false;
  // Ein `span` als Block (`block`, `flex`) beginnt eine eigene Zeile.
  const klasse = e.openingElement.attributes.properties.find((a) => ts.isJsxAttribute(a) && a.name.getText() === 'className');
  return !klasse || !/(^|[\s"'`])(block|flex)($|[\s"'`])/.test(klasse.getText());
}

function inhalt(e: JsxStueck): number {
  return e.children.reduce((s, k) => s + zugleich(k), 0);
}

/** So viele Punkte können an dieser Stelle gleichzeitig dastehen. */
function zugleich(n: ts.Node | undefined): number {
  if (!n) return 0;
  if (ts.isJsxText(n) || ts.isStringLiteralLike(n)) return punkte(n.text);
  if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n)) return zugleich(n.expression);
  if (ts.isJsxExpression(n)) return zugleich(n.expression);
  if (ts.isTemplateExpression(n)) {
    return punkte(n.head.text) + n.templateSpans.reduce((s, t) => s + punkte(t.literal.text) + zugleich(t.expression), 0);
  }
  if (ts.isConditionalExpression(n)) return Math.max(zugleich(n.whenTrue), zugleich(n.whenFalse));
  if (ts.isBinaryExpression(n)) {
    const op = n.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return zugleich(n.right);
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) return Math.max(zugleich(n.left), zugleich(n.right));
    if (op === ts.SyntaxKind.PlusToken) return zugleich(n.left) + zugleich(n.right);
    return 0;
  }
  if (ts.isJsxFragment(n)) return inhalt(n);
  if (ts.isJsxElement(n)) return imSatz(n) ? inhalt(n) : 0;
  return 0;
}

const istPunktJoin = (n: ts.Node): boolean => ts.isCallExpression(n)
  && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'join'
  && !!n.arguments[0] && ts.isStringLiteralLike(n.arguments[0]) && punkte(n.arguments[0].text) > 0;

/** Text ohne Satzbild: Werkzeugtipp, Vorlesetext, Eintrag eines Auswahlfelds des Geräts. */
function ohneSatzbild(n: ts.Node): boolean {
  if (ts.isJsxAttribute(n)) {
    const name = n.name.getText();
    if (name.startsWith('aria-')) return true;
    // `title` ist nur am HTML-Element der Werkzeugtipp; an `ListRow`, `Card` … ist er die Überschrift.
    return name === 'title' && /^[a-z]/.test((n.parent.parent as ts.JsxOpeningLikeElement).tagName.getText());
  }
  return ts.isJsxElement(n) && n.openingElement.tagName.getText() === 'option';
}

/** Alle `join(' · ')` und Ketten einer Datei. */
export function punktFunde(datei: string, quelltext?: string): Fund[] {
  const text = quelltext ?? readFileSync(datei, 'utf8');
  if (!/[·•]/.test(text)) return [];
  const q = ts.createSourceFile(datei, text, ts.ScriptTarget.Latest, true, datei.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const funde: Fund[] = [];
  const melden = (art: Fund['art'], n: ts.Node) => funde.push({
    art, ort: `${datei}:${q.getLineAndCharacterOfPosition(n.getStart()).line + 1}`, text: n.getText().replace(/\s+/g, ' ').slice(0, 90),
  });
  /* `inKette`: der Text darüber ist schon gemeldet; seine Teile sind keine zweite Fundstelle. */
  const gehen = (n: ts.Node, inKette: boolean): void => {
    if (ohneSatzbild(n)) return;
    let kette = inKette;
    if (istPunktJoin(n)) melden('join', n);
    else if (!inKette && (istStueck(n) || ts.isTemplateExpression(n) || ts.isStringLiteralLike(n) || ts.isBinaryExpression(n))) {
      const anzahl = istStueck(n) ? inhalt(n) : zugleich(n);
      if (anzahl >= 2) { melden('kette', n); kette = true; }
    }
    ts.forEachChild(n, (k) => gehen(k, kette && !(ts.isJsxElement(k) && !imSatz(k))));
  };
  gehen(q, false);
  return funde;
}
