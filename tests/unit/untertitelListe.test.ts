/**
 * DIE UNTERTITEL DER SEITENKÖPFE (Textregel 1 in `docs/design/v10/style.md`,
 * „Text und Punkte“; Paket 11 der Durchsicht vom 23.11.2026).
 *
 * Ein Untertitel ist entweder eine AUSKUNFT, die sich ändert, oder eine
 * BESCHREIBUNG der Seite; die Beschreibung gehört in „Hilfe zu dieser Seite“.
 * Seit V11 (E101, 24.12.2026) steht sie auf jeder Breite nur dort — `PageHeader`
 * nimmt dafür jeden bloßen Text in `subtitle`. Diese Liste hält jeden
 * Untertitel mit seiner Art fest: ein neuer kommt nicht unbemerkt dazu, und
 * was eine Auskunft ist, verschwindet nicht in der Hilfe.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { attribut, elemente, ergebnisse, tagName, tsxDateien } from './bedienregelnQuelle';

type Art =
  /** Beschreibt die Seite — steht in der Hilfe (V11). */
  | 'Beschreibung'
  /** Beschreibt die Seite; der Wortlaut ist ein Fund des Betriebs (E25) und bleibt — seit V11 in der Hilfe. */
  | 'Beschreibung, E25'
  /** Ändert sich mit dem Inhalt oder schränkt ein — als `auskunft`, sonst verschwände sie in der Hilfe. */
  | 'Auskunft'
  /** Sagt, was gerade zu tun oder geschehen ist. */
  | 'Zustand'
  /** Bausteine statt Text (Name, Adresse, Zustand) — steht auf jeder Breite. */
  | 'Angaben';

const LISTE: Record<string, [text: string, art: Art][]> = {
  'src/features/accounting/AccountingView.tsx': [
    ['Buchungen prüfen und Zeitkonten vergleichen.', 'Beschreibung'],
  ],
  'src/features/angebotAnnahme/AngebotAnnahmeSeite.tsx': [
    ['<Bausteine>', 'Angaben'],
  ],
  'src/features/assignments/MyScheduleView.tsx': [
    ['Deine geplanten Einsätze', 'Beschreibung'],
  ],
  'src/features/assignments/PlanungsKopf.tsx': [
    ['Wer ist wann auf welcher Baustelle?', 'Beschreibung'],
  ],
  'src/features/assignments/TeamWoche.tsx': [
    ['Wer ist diese Woche wo', 'Beschreibung'],
  ],
  'src/features/auftragseingang/EingaengeView.tsx': [
    ['Anfragen und Aufträge, bevor sie Baustelle oder Angebot werden', 'Beschreibung'],
  ],
  'src/features/auftragseingang/EingangView.tsx': [
    ['<Bausteine>', 'Angaben'],
  ],
  'src/features/auth/ZweiFaktorSeite.tsx': [
    ['Für dieses Konto ist ein zweiter Faktor Pflicht. Richte ihn jetzt ein — danach geht es weiter.', 'Zustand'],
    ['Gib einen deiner Wiederherstellungscodes ein. Er gilt einmal; danach richtest du den zweiten Faktor neu ein.', 'Zustand'],
    ['Gib den sechsstelligen Code aus deiner Authenticator-App ein.', 'Zustand'],
  ],
  'src/features/costing/NachkalkulationView.tsx': [
    ['Erlös gegen Personal- und Materialkosten — je Baustelle', 'Beschreibung, E25'],
  ],
  'src/features/customers/CustomersView.tsx': [
    ['Ansprechpartner, Baustellen und Belege', 'Beschreibung'],
  ],
  'src/features/customers/KundenakteView.tsx': [
    ['<Bausteine>', 'Angaben'],
  ],
  'src/features/dashboard/DashboardView.tsx': [
    ['<Bausteine>', 'Angaben'],
  ],
  'src/features/invoices/InvoicesView.tsx': [
    ["{...(nurLesen ? { auskunft: 'Die Rechnungen deiner Baustellen — zum Lesen' } : { subtitle: 'Aus Baustellen erzeugen, Zahlung verfolgen, stornieren' })}", 'Auskunft'],
  ],
  'src/features/invoices/KontoauszugView.tsx': [
    // Der Dateiname steht auch am Handy (E86); ohne Datei die Beschreibung, dort unter der Hilfe.
    ["{...(daten ? { auskunft: daten.datei } : { subtitle: 'Eingänge der Bank den offenen Rechnungen zuordnen' })}", 'Auskunft'],
  ],
  'src/features/invoices/RechnungenLesen.tsx': [
    ['Die Rechnungen deiner Baustellen — nur lesen.', 'Auskunft'],
  ],
  'src/features/liegenschaften/LiegenschaftView.tsx': [
    ['<Bausteine>', 'Angaben'],
  ],
  'src/features/liegenschaften/LiegenschaftenView.tsx': [
    ['Häuser und Anlagen mit ihren Tops und Beteiligten', 'Beschreibung'],
  ],
  'src/features/maintenance/WartungenView.tsx': [
    ['Wiederkehrende Wartungen', 'Beschreibung'],
  ],
  'src/features/modules/ModulesView.tsx': [
    ['Welche Bereiche dieser Betrieb benutzt', 'Beschreibung'],
  ],
  'src/features/muster/MusterView.tsx': [
    // Der Schalter unter „Begleitzeilen“ zeigt beide Arten am selben Kopf.
    ["{...(auskunft ? { auskunft: 'Stand: 13.11.2026' } : { subtitle: 'Jeder Baustein der Designlinie V10 einmal' })}", 'Beschreibung'],
  ],
  'src/features/nachrichten/NachrichtenEinstellungen.tsx': [
    ['Aufbewahrung und gemeldete Nachrichten', 'Beschreibung'],
  ],
  'src/features/nachrichten/NachrichtenView.tsx': [
    ['<Bausteine>', 'Angaben'],
    ['Baustellen-Threads, Direktnachrichten und Runden', 'Beschreibung'],
    ['Die Threads der Baustellen', 'Beschreibung'],
  ],
  'src/features/orders/AdminOrdersView.tsx': [
    ['Anforderungen bearbeiten, Rückgaben sichten', 'Beschreibung'],
  ],
  'src/features/orders/OrderView.tsx': [
    ['Anfordern, Lieferung verfolgen, zurückgeben', 'Beschreibung'],
  ],
  'src/features/orders/StockView.tsx': [
    ['Bestände führen und den Materialkatalog pflegen', 'Beschreibung'],
  ],
  'src/features/orders/ZaehllisteView.tsx': [
    ['<Bausteine>', 'Angaben'],
    ['<Bausteine>', 'Angaben'],
  ],
  'src/features/papierkorb/PapierkorbView.tsx': [
    ['Verworfene Entwürfe wiederherstellen oder löschen', 'Beschreibung'],
  ],
  'src/features/plattform/PlattformView.tsx': [
    ['Einrichten und verwalten – ohne Einblick in Betriebsinhalte.', 'Beschreibung'],
    ['Betrieb und ersten Administrator gemeinsam einrichten.', 'Beschreibung'],
    ['Gelöschte Betriebe und dauerhaft gesperrte Kennungen.', 'Beschreibung'],
    // „Den ersten Zugang jetzt an den Administrator weitergeben.“ — was zu tun ist, steht offen da.
    ['<Bausteine>', 'Angaben'],
    ['Nur ausdrücklich freigegebene oder protokollierte Zugänge.', 'Beschreibung'],
    ['Meldungen und technische Vorfälle der letzten 14 Tage.', 'Beschreibung'],
    ['Zentral je Halbjahr – für alle Betriebe.', 'Beschreibung'],
    ['Passwort und Zwei-Faktor-Anmeldung des Plattformkontos.', 'Beschreibung'],
  ],
  'src/features/plattform/Rechtstexte.tsx': [
    ['Impressum und Datenschutzerklärung — für alle Betriebe und jeden Besucher.', 'Beschreibung'],
    ['Entwurf vom … — es gilt …', 'Auskunft'],
    ['Es gilt Fassung … vom …', 'Auskunft'],
    ['Noch keine Fassung', 'Auskunft'],
  ],
  'src/features/projects/AdminProjectsView.tsx': [
    ['Anlegen und suchen — geändert wird in der Akte', 'Beschreibung'],
  ],
  'src/features/projects/BaustellenakteView.tsx': [
    ['<Bausteine>', 'Angaben'],
  ],
  'src/features/projects/MyProjectsView.tsx': [
    ['Aus deinem Team und aus deiner Einteilung', 'Beschreibung'],
  ],
  'src/features/quotes/AngebotView.tsx': [
    ['<Bausteine>', 'Angaben'],
  ],
  'src/features/quotes/QuotesView.tsx': [
    // Die Zahl der offenen ist eine Auskunft, die Beschreibung steht in der Hilfe.
    ["{...(zahlen ? { auskunft: `${zahlen.offen} ${zahlen.offen === 1 ? 'offenes Angebot' : 'offene Angebote'}` } : { subtitle: 'Kalkulieren, versenden, in einen Auftrag überführen' })}", 'Auskunft'],
  ],
  'src/features/recht/RechtSeite.tsx': [
    ['Stand: …', 'Auskunft'],
  ],
  'src/features/settings/EinstellungenUebersicht.tsx': [
    ['Was den Betrieb einrichtet — und dein Konto', 'Beschreibung'],
  ],
  'src/features/settings/FahrzeugeView.tsx': [
    ['Kennzeichen, Standardfahrer und je Fahrzeug ein Fahrzeuglager', 'Beschreibung'],
  ],
  'src/features/settings/FirmendatenView.tsx': [
    ['Was auf den Belegen steht', 'Beschreibung'],
    ['Briefkopf für Rechnung, Bericht und Schein', 'Beschreibung'],
  ],
  'src/features/settings/KontenrahmenView.tsx': [
    ['Welche Konten die Buchhaltung bebucht', 'Beschreibung'],
    ['Welche Konten die Buchhaltung bebucht', 'Beschreibung'],
  ],
  'src/features/settings/NotificationSettings.tsx': [
    ['Benachrichtigungen, Anmeldung und Passwort', 'Beschreibung'],
  ],
  'src/features/settings/SettingsView.tsx': [
    ['Stundensätze, Zuschläge und Kostensätze', 'Beschreibung'],
    ['Zahlungsziel, Skonto, Mahnspesen und Basiszinssatz', 'Beschreibung'],
    ['Vorsätze der Nummern und Kennzeichen', 'Beschreibung'],
    ['Urlaubsjahr, Genehmigung und Wochenplan', 'Beschreibung'],
  ],
  'src/features/settings/SicherungView.tsx': [
    ['An einem zweiten Ort — und zum Herunterladen', 'Beschreibung'],
  ],
  'src/features/settings/SupportzugangView.tsx': [
    ['Einblick gewähren — befristet und widerrufbar', 'Beschreibung'],
  ],
  'src/features/settings/ZeitfelderView.tsx': [
    ['Standardfelder und eigene Angaben je Buchung', 'Beschreibung'],
  ],
  'src/features/time/TimeView.tsx': [
    ['Deine gebuchten Zeiten und dein Saldo', 'Beschreibung'],
    ['Deine gebuchten Zeiten', 'Beschreibung'],
  ],
  'src/features/users/BenutzerakteView.tsx': [
    ['<Bausteine>', 'Angaben'],
  ],
  'src/features/users/UserMgmtView.tsx': [
    ['Benutzer anlegen, Rollen und Zeitkonten pflegen', 'Beschreibung'],
  ],
  'src/features/vacations/SonderurlaubView.tsx': [
    ['Sonderurlaub, Arztbesuch, Pflegefreistellung und unbezahlter Urlaub', 'Beschreibung, E25'],
  ],
  'src/features/vacations/VacationsView.tsx': [
    ['Urlaub, Zeitausgleich, Sonderurlaub und Krankmeldung', 'Beschreibung, E25'],
  ],
  'src/features/worksheets/WorkSheetView.tsx': [
    ['Konnte nicht geöffnet werden', 'Auskunft'],
    ['Ergänzen und unterschreiben lassen', 'Beschreibung'],
    ['Zeiten, Material und Unterschrift vor Ort', 'Beschreibung'],
  ],
  'src/features/worksheets/WorkSheetsListView.tsx': [
    ['Leistungsnachweise der Baustellen, auch Entwürfe', 'Beschreibung, E25'],
  ],
};

/** Der Untertitel als Text; Bausteine und Ausdrücke mit ihrem Anfang. */
function lesbar(n: ts.Node): string {
  if (ts.isStringLiteralLike(n)) return n.text;
  if (ts.isJsxElement(n) || ts.isJsxFragment(n) || ts.isJsxSelfClosingElement(n)) return '<Bausteine>';
  if (ts.isTemplateExpression(n)) return n.head.text + n.templateSpans.map((s) => `…${s.literal.text}`).join('');
  return `{${n.getText()}}`;
}

/** Die vier Texte, die `SettingsView` je Unterseite aus `KOPF` nimmt. */
function unterAusKopf(datei: string): string[] {
  return [...readFileSync(datei, 'utf8').matchAll(/titel: '[^']+', unter: '([^']+)'/g)].map((m) => m[1]);
}

/** Alle Untertitel und Auskünfte, die Seitenköpfe einer Datei zeigen können. */
export function untertitel(datei: string, quelltext?: string, nur?: 'subtitle'): string[] {
  return elemente(datei, quelltext).flatMap((e) => {
    const name = tagName(e);
    // `AktenKopf` reicht `meta` durch; geprüft wird die Akte, die es setzt.
    if (name !== 'PageHeader' && name !== 'AktenKopf') return [];
    if (datei === 'src/components/AktenKopf.tsx') return [];
    const attribute = ts.isJsxElement(e) ? e.openingElement.attributes : e.attributes;
    // Ein Spread kann einen Untertitel tragen, den hier niemand sieht.
    const verstreut = attribute.properties.filter(ts.isJsxSpreadAttribute).map((s) => `{...${s.expression.getText().replace(/\s+/g, ' ')}}`);
    const werte = (nur ? [nur] : name === 'AktenKopf' ? ['meta'] : ['subtitle', 'auskunft']).flatMap((a) => {
      const wert = attribut(e, a);
      if (!wert || wert === true) return [];
      if (ts.isStringLiteral(wert)) return [wert.text];
      const moeglich = ergebnisse(wert);
      if (!moeglich.length) return [`{${wert.getText()}}`];
      return moeglich.flatMap((n) => (n.getText() === 'KOPF[teil].unter' ? unterAusKopf(datei) : [lesbar(n)]));
    });
    return nur ? werte : [...verstreut, ...werte];
  });
}

describe('Textregel 1 · jeder Untertitel steht mit seiner Art in der Liste', () => {
  it('kein Untertitel mehr und keiner weniger', () => {
    const ist = Object.fromEntries(tsxDateien().map((d) => [d, untertitel(d).sort()]).filter(([, t]) => t.length));
    const soll = Object.fromEntries(Object.entries(LISTE).map(([d, t]) => [d, t.map(([text]) => text).sort()]));
    expect(ist).toEqual(soll);
  }, 60_000);

  it('V11: als bloßer `subtitle` steht nur, was die Seite beschreibt — eine Auskunft verschwände in der Hilfe', () => {
    const falsch = Object.entries(LISTE).flatMap(([d, t]) => {
      const alsText = untertitel(d, undefined, 'subtitle').filter((x) => x !== '<Bausteine>');
      return t.filter(([text, art]) => !art.startsWith('Beschreibung') && alsText.includes(text)).map(([text]) => `${d}: ${text}`);
    });
    expect(falsch).toEqual([]);
  }, 60_000);

  it('die vier Seiten aus E25 stehen als solche da — und nur sie', () => {
    const e25 = Object.entries(LISTE).filter(([, t]) => t.some(([, art]) => art === 'Beschreibung, E25')).map(([d]) => d.split('/').pop());
    expect(e25.sort()).toEqual(['NachkalkulationView.tsx', 'SonderurlaubView.tsx', 'VacationsView.tsx', 'WorkSheetsListView.tsx']);
  });

  it('Bausteine heißen Angaben, bloßer Text nie', () => {
    for (const [datei, eintraege] of Object.entries(LISTE)) {
      for (const [text, art] of eintraege) expect(text === '<Bausteine>', `${datei}: ${text}`).toBe(art === 'Angaben');
    }
  });

  it('keine Beschreibung ist lang: höchstens zwölf Wörter, sie steht in einer Zeile', () => {
    const lang = Object.entries(LISTE).flatMap(([d, t]) => t.filter(([text, art]) => art.startsWith('Beschreibung') && text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length > 12).map(([text]) => `${d}: ${text}`));
    expect(lang).toEqual([]);
  });

  it('Gegenprobe: ein neuer Untertitel wird gelesen — als Text, je Zweig, aus einer Variablen, als Auskunft und verstreut', () => {
    const lesen = (q: string) => untertitel('neu.tsx', q);
    expect(lesen('export const X = () => <PageHeader title="A" subtitle="Beschreibt die Seite" />;')).toEqual(['Beschreibt die Seite']);
    expect(lesen("export const X = () => <PageHeader title=\"A\" subtitle={a ? 'Eins' : `${n} offen`} />;")).toEqual(['Eins', '… offen']);
    expect(lesen("const u = 'Aus der Variablen'; export const X = () => <PageHeader title=\"A\" subtitle={u} />;")).toEqual(['Aus der Variablen']);
    expect(lesen('export const X = () => <PageHeader title="A" auskunft={daten.datei} />;')).toEqual(['{daten.datei}']);
    expect(lesen('export const X = () => <AktenKopf title="A" meta={<span>Adresse</span>} />;')).toEqual(['<Bausteine>']);
    expect(lesen('export const X = () => <PageHeader title="A" {...rest} />;')).toEqual(['{...rest}']);
    expect(lesen('export const X = () => <PageHeader title="A" />;')).toEqual([]);
  });
});
