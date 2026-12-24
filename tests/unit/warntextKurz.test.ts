/**
 * LANGE WARNTEXTE: EIN SATZ PLUS „ANZEIGEN“ (U9, Durchsicht 15.11.2026).
 *
 * Auf einer Seite steht von einer Warnung der eine Satz, der sagt, was los
 * ist; was ihn erklärt oder aufzählt, steht in `einzelheiten` der
 * `Hinweiszeile` und kommt erst auf „Anzeigen“ (Regel „eine Hilfe pro
 * Seite“). Der Wächter misst den festen Text einer Warn- oder Fehlerzeile
 * ohne `einzelheiten`: mehr als 160 Zeichen gelten als lang.
 *
 * In einem Fenster gilt das nicht: dort ist die Warnung oft die Entscheidung
 * selbst (eine Rückfrage nennt, was sie nach sich zieht), und das Fenster hat
 * nur diese eine Aufgabe. Fenster erkennt der Wächter am Baustein in derselben
 * Datei; Teile, die nur in einem Fenster stehen, nennt `IM_FENSTER`.
 *
 * Ebenso wenig für eine Warnung, die einen Knopf trägt: ihr Text sagt, was
 * die Handlung daneben bewirkt („Eigene Änderungen gehen dabei verloren“) —
 * das muss vor dem Tipp dastehen, wie in einer Rückfrage.
 *
 * SEIT PAKET 11 DER DURCHSICHT VOM 23.11.2026 misst die Datei auch die übrigen
 * Texte: was ohne Warnstufe länger als 20 Wörter offen dasteht, steht unten in
 * `LANG_OFFEN` mit seinem Grund (Textregel 3 in `style.md`).
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { attribut, baum, elemente, hatKlasse, ort, tagName, tsxDateien } from './bedienregelnQuelle';

export const GRENZE = 160;

const FENSTER = new Set(['BottomSheet', 'ConfirmDialog', 'AktenBearbeiten', 'FormularFenster', 'NeuFormular']);

/** Dateien, deren Hinweise nur in einem Fenster stehen — oder die etwas zeigen, das man nicht wegklappen darf. */
const IM_FENSTER: Record<string, string> = {
  'src/features/accounting/PersonFenster.tsx': 'Inhalt des Fensters „Person im Monat“',
  'src/features/belegMail/BelegMailDialog.tsx': 'Inhalt des Fensters „Per Mail senden“',
  'src/features/nachrichten/NachrichtAktionen.tsx': 'Rückfrage „Nachricht melden“: die Zusage, wer die Meldung sieht (K1), muss vor dem Absenden dastehen',
  'src/features/orders/RetoureFenster.tsx': 'Inhalt des Fensters „Rückgabe“',
  'src/features/plattform/BetriebVerwalten.tsx': 'Rückfrage „Betrieb löschen“: was endgültig gelöscht wird, muss vor der Bestätigung dastehen',
  'src/features/plattform/NotzugangPasswort.tsx': 'zeigt ein Startpasswort, das nur jetzt zu sehen ist — darf nicht weggeklappt sein',
  'src/features/users/BenutzerakteView.tsx': 'Hinweis mit Startpasswort, das nur jetzt zu sehen ist — darf nicht weggeklappt sein',
  'src/features/users/UserMgmtView.tsx': 'Hinweis mit Zugangsdaten nach dem Anlegen — dürfen nicht weggeklappt sein',
  'src/features/assignments/EinsatzFormular.tsx': 'Inhalt des Fensters „Einsatz“',
  'src/features/assignments/RuestlistePlanen.tsx': 'Teil des Fensters „Einsatz“',
  'src/features/time/TimeForm.tsx': 'Formular der Zeitbuchung — am Handy ein Blatt (E90), die Warnung erklärt, warum der Tag gesperrt ist',
  'src/features/quotes/AnnahmeLink.tsx': 'Inhalt des Fensters „Annahme-Link“',
};

function text(n: ts.Node): string {
  let s = '';
  const gehen = (k: ts.Node) => {
    if (ts.isJsxText(k)) s += k.text.replace(/\s+/g, ' ');
    else if (ts.isStringLiteral(k) || ts.isNoSubstitutionTemplateLiteral(k)) s += k.text;
    else if (ts.isTemplateExpression(k)) { s += k.head.text; k.templateSpans.forEach((sp) => { s += `X${sp.literal.text}`; }); return; }
    else if (ts.isConditionalExpression(k)) { const a = text(k.whenTrue); const b = text(k.whenFalse); s += a.length > b.length ? a : b; return; }
    else if (ts.isJsxAttributes(k)) return;
    if ((ts.isJsxElement(k) || ts.isJsxSelfClosingElement(k)) && /^(Button|KnopfLink|Link|InfoHint)$/.test(tagName(k))) return;
    ts.forEachChild(k, gehen);
  };
  // Beim Knoten selbst beginnen: ein Kind, das selbst Text ist (oder ein Zweig `a ? 'Satz' : …`), zählt mit.
  gehen(n);
  return s.replace(/\s+/g, ' ').trim();
}

function traegtKnopf(e: ts.Node): boolean {
  let ja = false;
  const gehen = (n: ts.Node) => {
    if ((ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) && /^(Button|KnopfLink)$/.test(tagName(n))) ja = true;
    ts.forEachChild(n, gehen);
  };
  gehen(e);
  return ja;
}

export function langeWarntexte(datei: string, quelltext?: string): string[] {
  if (IM_FENSTER[datei]) return [];
  return elemente(datei, quelltext).filter((e) => {
    if (tagName(e) !== 'Hinweiszeile' || !ts.isJsxElement(e)) return false;
    const st = attribut(e, 'stufe');
    if (!st || st === true) return false;
    if (attribut(e, 'einzelheiten')) return false;
    // Bleibt mit Grund offen (`offenWeil`): die Zahlen der Warnung sind die Auskunft selbst.
    const weil = attribut(e, 'offenWeil');
    if (weil && weil !== true && weil.getText().length > 25) return false;
    if (traegtKnopf(e)) return false;
    for (let n: ts.Node | undefined = e.parent; n; n = n.parent) {
      if ((ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) && FENSTER.has(tagName(n))) return false;
    }
    return e.children.map(text).join(' ').length > GRENZE;
  }).map((e) => `${ort(e)}: ${(e as ts.JsxElement).children.map(text).join(' ').slice(0, 60)}…`);
}

/* ── Lange Texte offen auf der Seite (Textregel 3, Paket 11 der Durchsicht vom 23.11.2026) ── */

/** Mehr Wörter gelten als langer Text — dieselbe Grenze wie in der Vermessung. */
export const WOERTER = 20;
const woerter = (s: string) => (s.match(/[\p{L}\p{N}][\p{L}\p{N}.,:/–-]*/gu) ?? []).length;

/** Attribute, deren Text nicht offen auf der Seite steht: Hilfe, „Anzeigen“, Rückfrage. */
const NICHT_OFFEN = new Set(['hint', 'hilfe', 'einzelheiten', 'message']);

/** Läuft im Satz mit — ihr Text gehört zum Absatz. Andere Elemente stehen für sich und werden für sich gemessen. */
const IM_SATZ = new Set(['span', 'b', 'strong', 'em', 'small', 'time', 'i', 'a', 'Link']);

/** Der feste Text, der zugleich dasteht: der längere Zweig einer Bedingung, „…“ für jeden eingesetzten Wert. */
function festerText(n: ts.Node | undefined, ganz: boolean): string {
  if (!n) return '';
  if (ts.isJsxText(n) || ts.isStringLiteralLike(n)) return n.text;
  if (ts.isJsxExpression(n) || ts.isParenthesizedExpression(n)) return festerText(n.expression, ganz);
  if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((sp) => (festerText(sp.expression, ganz) || '…') + sp.literal.text).join('');
  const laenger = (a: string, b: string) => (a.length > b.length ? a : b);
  if (ts.isConditionalExpression(n)) return laenger(festerText(n.whenTrue, ganz), festerText(n.whenFalse, ganz));
  if (ts.isBinaryExpression(n)) {
    const op = n.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return festerText(n.right, ganz);
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) return laenger(festerText(n.left, ganz), festerText(n.right, ganz));
    if (op === ts.SyntaxKind.PlusToken) return festerText(n.left, ganz) + festerText(n.right, ganz);
    return '';
  }
  if (ts.isJsxFragment(n)) return n.children.map((k) => festerText(k, ganz)).join(' ');
  if (ts.isJsxElement(n)) {
    if (/^(Button|KnopfLink|InfoHint)$/.test(tagName(n))) return '';
    // Ein `span` als Block (`block`, `flex`) beginnt eine eigene Zeile und wird für sich gemessen.
    const eigeneZeile = hatKlasse(n, 'block') || hatKlasse(n, 'flex');
    return ganz || (IM_SATZ.has(tagName(n)) && !eigeneZeile) ? n.children.map((k) => festerText(k, ganz)).join(' ') : '';
  }
  return ts.isJsxOpeningLikeElement(n) ? '' : '…';
}

/** Trägt das Element selbst Text — oder ordnet es nur andere an? */
const eigenerText = (e: ts.JsxElement) => e.children.some((k) => !ts.isJsxElement(k) && !ts.isJsxFragment(k)
  && woerter(festerText(k, false)) > 0 && !(ts.isJsxExpression(k) && k.expression && traegtNurElemente(k.expression)));

/** Ein Ausdruck, der Elemente liefert und keinen Text — sein Text steht in ihnen. */
function traegtNurElemente(n: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(n)) return traegtNurElemente(n.expression);
  if (ts.isConditionalExpression(n)) return traegtNurElemente(n.whenTrue) && traegtNurElemente(n.whenFalse);
  if (ts.isBinaryExpression(n)) return traegtNurElemente(n.right);
  return ts.isJsxElement(n) || ts.isJsxFragment(n) || ts.isJsxSelfClosingElement(n) || n.kind === ts.SyntaxKind.NullKeyword;
}

/**
 * Die langen Texte einer Datei, die ohne einen Tipp dastehen: jeder Absatz,
 * jede neutrale `Hinweiszeile`, jeder Leersatz mit mehr als 20 Wörtern festem
 * Text. Warnungen haben ihre eigene Grenze (U9, oben), Fenster ihre Ausnahme.
 */
export function langeTexte(datei: string, quelltext?: string): string[] {
  if (IM_FENSTER[datei]) return [];
  const gemeldet = new Set<ts.Node>();
  return elemente(datei, quelltext).flatMap((e) => {
    if (!ts.isJsxElement(e)) return [];
    const zeile = tagName(e) === 'Hinweiszeile';
    if (!zeile && !eigenerText(e)) return [];
    if (tagName(e) === 'InfoHint') return [];
    if (zeile && attribut(e, 'stufe')) { gemeldet.add(e); return []; }
    for (let n: ts.Node | undefined = e.parent; n; n = n.parent) {
      if (gemeldet.has(n)) return [];
      if (ts.isJsxAttribute(n) && NICHT_OFFEN.has(n.name.getText())) return [];
      if ((ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) && (FENSTER.has(tagName(n)) || tagName(n) === 'InfoHint')) return [];
    }
    const t = e.children.map((k) => festerText(k, zeile)).join(' ').replace(/\s+/g, ' ').trim();
    if (woerter(t) <= WOERTER) return [];
    gemeldet.add(e);
    return [t.slice(0, 48).trim()];
  });
}

/** Die Beschreibungen der Module stehen als Daten in `lib/module.ts` und offen in der Liste unter „Module“. */
function langeModultexte(): string[] {
  const funde: string[] = [];
  const gehen = (n: ts.Node) => {
    if (ts.isPropertyAssignment(n) && n.name.getText() === 'zweck' && woerter(text(n.initializer)) > WOERTER) funde.push(text(n.initializer).slice(0, 48).trim());
    ts.forEachChild(n, gehen);
  };
  gehen(baum('src/lib/module.ts'));
  return funde;
}

/**
 * WAS HEUTE LANG UND OFFEN DASTEHT — jede Stelle mit ihrem Grund.
 *
 * `bleibt`: der Text trägt eine Entscheidung, schützt vor Schaden, begründet
 * eine Sperre oder ist die ganze Auskunft eines Bildschirms (Textregel 3;
 * Plan, Abschnitt 6.4). `Paket N`: die Seite wird dort umgebaut und prüft
 * dabei, was in die Hilfe gehört. Neues kommt nicht dazu.
 */
const LANG_OFFEN: Record<string, [beginn: string, grund: string][]> = {
  'src/app/ErrorBoundary.tsx': [
    ['Die Ansicht konnte nicht nachgeladen werden — me', 'bleibt: ganze Auskunft der Fehlertafel, samt der Zusage, dass nichts verloren ist'],
  ],
  'src/app/guards.tsx': [
    ['Der Betrieb benutzt diesen Bereich zurzeit nicht', 'bleibt: begründet die Sperre und ist der einzige Text der Seite'],
  ],
  'src/components/NeueFassung.tsx': [
    ['Die Verbindung reicht gerade nicht, um sie zu la', 'bleibt: warnt vor dem Verlust nicht gespeicherter Eingaben'],
  ],
  'src/components/Supportsitzung.tsx': [
    ['MITARBEITEN in … — deine Änderungen treffen echt', 'bleibt: der Support arbeitet in echten Daten eines Betriebs'],
  ],
  'src/components/Verbindungsband.tsx': [
    ['Keine Verbindung. Neue Daten können gerade nicht', 'Paket 13 (D1-T22): kürzer, der zweite Satz bleibt dem Sinn nach'],
  ],
  'src/features/accounting/AccountingView.tsx': [
    ['Kein Konto erscheint in dieser Auswertung. Hier', 'bleibt: der einzige Text der leeren Seite — ohne die Begründung las der Betrieb, es gebe keine Mitarbeiter (gemeldet)'],
  ],
  'src/features/angebotAnnahme/AngebotAnnahmeSeite.tsx': [
    ['Zu diesem Angebot (…) hat der Betrieb inzwischen', 'bleibt: der Kunde hat keine Hilfe — der Text ist die ganze Seite'],
    ['Dieser Link ist nicht (mehr) gültig. Er kann abg', 'bleibt: der Kunde hat keine Hilfe — der Text ist die ganze Seite'],
    ['Sie haben dieses Angebot am … angenommen. … führ', 'bleibt: Nachweis der Annahme gegenüber dem Kunden'],
  ],
  'src/features/auth/LoginPage.tsx': [
    ['E-Mail-Adresse eingeben — du bekommst einen Link', 'bleibt: erklärt vor der Anmeldung den Weg ohne E-Mail-Adresse; dort gibt es keine Hilfe'],
  ],
  'src/features/auth/ZweiFaktorEinrichten.tsx': [
    ['Wiederherstellungscodes — nur jetzt zu sehen. Oh', 'bleibt: schützt vor dem Aussperren, die Codes erscheinen nie wieder'],
  ],
  'src/features/auth/ZweiFaktorSeite.tsx': [
    ['Weder Telefon noch Code? Die Geschäftsführung od', 'bleibt: der einzige Ausweg, wenn beides fehlt; dort gibt es keine Hilfe'],
  ],
  'src/features/dashboard/DashboardView.tsx': [
    ['Kein Eintrittsdatum hinterlegt — Ohne Eintrittsd', 'Paket 13: umformulieren, nicht streichen (Plan, Muster 5)'],
  ],
  'src/features/invoices/BuchhaltungsExport.tsx': [
    ['In diesem Zeitraum wurde keine Rechnung geschrie', 'Paket 15: Leersatz des Exports'],
    ['Beide BMD-Stapel sind vorgebaut: Das endgültige', 'Paket 15: Erklärung des Formats'],
  ],
  'src/features/invoices/InvoicesView.tsx': [
    ['Auf … sind … schon bezahlt. Nach dem Storno ist', 'bleibt: trägt die Entscheidung, ob das Guthaben umgebucht wird'],
    ['Ersetzt … . Beim Erstellen wird … storniert (Gru', 'bleibt: sagt vor dem Erstellen, dass die alte Rechnung storniert wird'],
    ['Eine Anzahlung verrechnet noch keine Leistung: s', 'Paket 15: Erklärung der Rechnungsart'],
    ['Einheitspreisbaustelle: Positionen und Einheitsp', 'Paket 15: die Bitte um das Aufmaß bleibt, der Rest gehört in die Hilfe'],
    ['Die bisherigen Rechnungen dieser Baustelle konnt', 'bleibt: begründet die Sperre — sonst wäre die Schlussrechnung falsch'],
    ['Nicht abziehbar, weil mit Übergang der Steuersch', 'bleibt: begründet die Sperre des Abzugs'],
    ['Nicht abziehbar, weil mit anderem Steuersatz aus', 'bleibt: begründet die Sperre des Abzugs'],
    ['Die Abzüge übersteigen die Gesamtleistung um … .', 'bleibt: begründet, warum sich die Rechnung nicht anlegen lässt'],
    ['In den Firmendaten fehlt … — bei einer GmbH, KG,', 'bleibt: Pflichtangabe nach § 14 UGB, steht nur, wenn sie fehlt'],
    ['Die Anschrift „ … “ lässt sich nicht in Straße,', 'bleibt: schützt vor einer abgewiesenen E-Rechnung, steht nur im Fehlerfall'],
  ],
  'src/features/invoices/KontoauszugView.tsx': [
    ['Noch keine Datei gewählt. Senklot liest camt.053', 'Paket 15: Leersatz als Anleitung — die Formate in die Hilfe'],
  ],
  'src/features/materials/KatalogImport.tsx': [
    ['Bei einem Artikel bringt der Katalog eine andere', 'Paket 16: Ergebnis des Einspielens mit dem Weg zur Lösung'],
    ['… Artikel stehen mit Listenpreis im Katalog, abe', 'Paket 16: Ergebnis des Einspielens'],
    ['… Artikel dieses Katalogs tragen eine Nummer, di', 'Paket 16: Ergebnis des Einspielens mit dem Weg zur Lösung'],
  ],
  'src/features/materials/Lieferantenvergleich.tsx': [
    ['Für diesen Artikel liegt von keinem Großhändler', 'Paket 16: Leersatz'],
  ],
  'src/features/muster/MusterUebersicht.tsx': [
    ['Als „heute“ gilt hier … — Darüberfahren zeigt de', 'bleibt: Anleitung der Musterseite zum Ausprobieren'],
  ],
  'src/features/nachrichten/Gespraech.tsx': [
    ['… Anhänge der abgelehnten Nachricht liegen schon', 'bleibt: sagt, was mit hochgeladenen Dateien geschieht und bis wann'],
  ],
  'src/features/orders/Einkaufsliste.tsx': [
    ['Nichts auf der Einkaufsliste. Fehlt ein Artikel', 'Paket 25: Leersatz mit nächstem Schritt'],
  ],
  'src/features/plattform/PlattformView.tsx': [
    ['Diesen Link an den Administrator weitergeben — e', 'bleibt: der Link steht nur jetzt da'],
  ],
  'src/features/plattform/Rechtstexte.tsx': [
    ['Ändern und speichern, so oft es nötig ist. Den E', 'Paket 20: Erklärung neben dem Entwurf'],
    ['Die Geschäftsführung und die Administration jede', 'bleibt: sagt vor dem Veröffentlichen, wen der Text erreicht (Art. 28 DSGVO)'],
  ],
  'src/features/quotes/QuotesView.tsx': [
    ['… bleibt, wie es beim Kunden liegt. Diese Fassun', 'bleibt: sagt vor dem Speichern, dass der offene Annahme-Link erlischt'],
  ],
  'src/features/recht/Datenauskunft.tsx': [
    ['Zuerst deaktivieren. Gelöscht wird nur ein deakt', 'bleibt: begründet, warum sich das Konto nicht löschen lässt'],
  ],
  'src/features/settings/FirmendatenView.tsx': [
    ['Bereit für den ersten Beleg? Name und Anschrift', 'bleibt, solange der Briefkopf unvollständig ist (Plan 6.4, D4-T15)'],
    ['Hier steht eine Adresse statt eines Bildes. Für', 'bleibt: ohne die Datei fehlt das Logo auf jedem Beleg; steht nur im Fehlerfall'],
  ],
  'src/features/settings/LaufStatus.tsx': [
    ['Der Stand liegt im selben Projekt wie die Daten.', 'bleibt: nennt die Grenze der Sicherung'],
  ],
  'src/features/settings/SettingsView.tsx': [
    ['Noch nicht hinterlegt. Solange beide Felder leer', 'Paket 20: Erklärung der Kostensätze'],
    ['Der Rest wird übertragen und verjährt zwei Jahre', 'bleibt: Text zur Verjährung (§ 4 Abs 5 UrlG), trägt die Wahl (Plan 6.4)'],
    ['So rechnet der Vorschlag beim Anlegen einer Pers', 'Paket 20: Erklärung'],
    ['Mahnspesen gelten je Kundenart; Skonto steht mit', 'Paket 20: Erklärung'],
  ],
  'src/features/settings/SupportzugangView.tsx': [
    ['Er sieht den Betrieb wie ein Administrator und k', 'bleibt: Grundlage der Wahl „Nur ansehen“ (Plan 6.4)'],
    ['Er kann auch ändern — wie ein Administrator. Zei', 'bleibt: Grundlage der Wahl „Mitarbeiten“ (Plan 6.4)'],
  ],
  'src/features/time/ZeitsitzungPanel.tsx': [
    ['Die Sitzung liegt noch nicht auf dem Server. Mod', 'Paket 14: Bürosprache beim Monteur (Plan, Muster 5)'],
  ],
  'src/features/users/EinstufungFelder.tsx': [
    ['Heute im … . Lehrjahr · Lehrzeit bis … . Die Ein', 'Paket 19: die erste Hälfte ist Auskunft, die zweite gehört als `hint` ans Feld'],
  ],
  'src/features/users/KontoUmstellen.tsx': [
    ['… wird überall abgemeldet und meldet sich danach', 'bleibt: Folge des Umstellens, steht erst nach „… umstellen“ da, vor dem Bestätigen'],
    ['Danach meldet sich dein Konto mit dieser Adresse', 'bleibt: Folge des Umstellens, steht erst nach „… umstellen“ da, vor dem Bestätigen'],
  ],
  'src/features/users/ZweiterFaktorZuruecksetzen.tsx': [
    ['Für den Fall, dass … Telefon und Wiederherstellu', 'bleibt: Folge des Zurücksetzens, steht erst nach „… zurücksetzen“ da, vor dem Bestätigen'],
  ],
  'src/features/worksheets/Fotostreifen.tsx': [
    ['Mindestens ein Bild liegt nicht mehr dort, wo de', 'bleibt: der Beleg ist nicht mehr vollständig belegbar; steht nur im Fehlerfall'],
  ],
  'src/features/worksheets/WorkSheetsListView.tsx': [
    ['Geprüft über die letzten … Tage (… unterschriebe', 'bleibt: Geltungsbereich der Prüfung (Plan 6.4, D2-T6)'],
  ],
  'src/lib/module.ts': [
    ['Private Gespräche zu zweit oder in einer kleinen', 'Paket 20: Beschreibung in der Modulliste; der Hinweis auf §§ 96, 96a ArbVG bleibt'],
    ['Häuser und Anlagen mit Wohnungen bzw. Einheiten', 'Paket 20: Beschreibung in der Modulliste'],
  ],
};

describe('U9 · lange Warntexte: ein Satz plus „Anzeigen“', () => {
  it('keine Warn- oder Fehlerzeile mit mehr als 160 Zeichen offen auf einer Seite', () => {
    expect(tsxDateien().flatMap((d) => langeWarntexte(d))).toEqual([]);
  }, 60_000);

  it('die Hinweiszeile kennt die Einzelheiten — „Anzeigen“ mit aria-expanded', async () => {
    const { readFileSync } = await import('node:fs');
    const q = readFileSync('src/components/Hinweiszeile.tsx', 'utf8');
    expect(q).toContain('einzelheiten?: ReactNode;');
    expect(q).toContain('aria-expanded={offen}');
    expect(q).toContain("{offen ? 'Ausblenden' : 'Anzeigen'}");
  });

  it('Gegenprobe: die alte Warnung der Zeiterfassung über doppelte Buchungen fiele auf', () => {
    const alt = `export const X = () => <Hinweiszeile stufe="fehl" role="alert"><p><strong>{n === 1 ? 'An einem Tag steht dieselbe Buchung zweimal.' : \`An \${n} Tagen steht dieselbe Buchung zweimal.\`}</strong>{' '}
      Der Saldo zählt beide. Betroffen:{' '}{tage.join(', ')} — bitte unten in der Liste den überflüssigen Eintrag löschen. Mehrere Baustellen an einem Tag sind dagegen in Ordnung und stehen hier nicht.</p></Hinweiszeile>;`;
    expect(langeWarntexte('alt.tsx', alt)).toHaveLength(1);
    const neu = `export const X = () => <Hinweiszeile stufe="fehl" role="alert" einzelheiten={<p>Der Saldo zählt beide. Betroffen: … — bitte unten in der Liste den überflüssigen Eintrag löschen. Mehrere Baustellen an einem Tag sind dagegen in Ordnung.</p>}><p><strong>An 10 Tagen steht dieselbe Buchung zweimal.</strong></p></Hinweiszeile>;`;
    expect(langeWarntexte('neu.tsx', neu)).toEqual([]);
  });

  it('Gegenprobe: auch Text direkt in der Zeile und in beiden Zweigen einer Bedingung zählt', () => {
    const lang = 'Der Saldo zählt beide Buchungen, bitte unten in der Liste den überflüssigen Eintrag löschen. ';
    expect(langeWarntexte('direkt.tsx', `export const X = () => <Hinweiszeile stufe="warn">${lang}${lang}</Hinweiszeile>;`)).toHaveLength(1);
    expect(langeWarntexte('zweig.tsx', `export const X = () => <Hinweiszeile stufe="warn"><p>{n ? '${lang}${lang}' : 'kurz'}</p></Hinweiszeile>;`)).toHaveLength(1);
  });
});

describe('Textregel 3 · lange Texte stehen nicht offen auf der Seite', () => {
  it('kein Text über 20 Wörter offen außer den aufgelisteten', () => {
    const ist = Object.fromEntries([
      ...tsxDateien().map((d) => [d, langeTexte(d)] as const),
      ['src/lib/module.ts', langeModultexte()] as const,
    ].filter(([, t]) => t.length).map(([d, t]) => [d, [...t].sort()]));
    const soll = Object.fromEntries(Object.entries(LANG_OFFEN).map(([d, t]) => [d, t.map(([beginn]) => beginn).sort()]));
    expect(ist).toEqual(soll);
  }, 60_000);

  it('jeder Eintrag sagt, ob er bleibt und warum — oder mit welchem Paket er geprüft wird', () => {
    for (const [datei, eintraege] of Object.entries(LANG_OFFEN)) {
      for (const [beginn, grund] of eintraege) expect(grund, `${datei}: ${beginn}`).toMatch(/^(bleibt[:,] .{15,}|Paket \d+(:| \().{3,})/);
    }
  });

  it('Gegenprobe: ein langer Absatz, ein Leersatz und eine neutrale Hinweiszeile fallen auf', () => {
    const lang = 'Diese Seite zeigt alle Baustellen des Betriebs und rechnet daraus zusammen, was noch offen ist und was schon auf einer Rechnung steht, je Kunde und Monat.';
    expect(langeTexte('p.tsx', `export const X = () => <Card><p>${lang}</p></Card>;`)).toHaveLength(1);
    expect(langeTexte('leer.tsx', `export const X = () => <EmptyState>${lang}</EmptyState>;`)).toHaveLength(1);
    expect(langeTexte('zeile.tsx', `export const X = () => <Hinweiszeile><p>${lang}</p></Hinweiszeile>;`)).toHaveLength(1);
    expect(langeTexte('zweig.tsx', `export const X = () => <p>{a ? '${lang}' : 'kurz'}</p>;`)).toHaveLength(1);
    // Zwei kurze Sätze in eigenen Zeilen sind kein langer Text.
    expect(langeTexte('zwei.tsx', `export const X = () => <div><p>${lang.slice(0, 90)}</p><p>${lang.slice(90)}</p></div>;`)).toEqual([]);
  });

  it('Gegenprobe: in der Hilfe, hinter „Anzeigen“ und im Fenster darf er stehen', () => {
    const lang = 'Diese Seite zeigt alle Baustellen des Betriebs und rechnet daraus zusammen, was noch offen ist und was schon auf einer Rechnung steht, je Kunde und Monat.';
    for (const q of [
      `<Card title="A" hint={<p>${lang}</p>}>x</Card>`,
      `<PageHeader title="A" hilfe={<p>${lang}</p>} />`,
      `<p>Kurz <InfoHint about="A">${lang}</InfoHint></p>`,
      `<Hinweiszeile stufe="warn" einzelheiten={<p>${lang}</p>}><p>Kurz.</p></Hinweiszeile>`,
      `<BottomSheet open><p>${lang}</p></BottomSheet>`,
    ]) expect(langeTexte('gut.tsx', `export const X = () => ${q};`), q).toEqual([]);
  });
});
