/**
 * EIN WORT JE SACHE, UND WER WEN WIE ANSPRICHT (Durchsicht 23.11.2026, Paket
 * 10: D1-B14, D2-B4 bis B6, D3-B5 bis B10, D4-B3, D4-B10; Anrede D3-T22 mit
 * der Entscheidung E-D). Die Wörterliste mit den Gründen steht in
 * `docs/design/v10/woerter.md`.
 *
 * DIE LISTEN SIND DER STAND VON HEUTE, NICHT DIE REGEL. Umbenannt wird mit der
 * Seite (Stufe C; welche: `seitenpaket` in `sichtbareTexte.ts`) — dabei gehen
 * die Prüfungen mit, die den Knopf beim Namen suchen, und der alte Name kommt
 * mit Grund in `docs/ui-umbau/v10-entfernt.json`. Die Zahlen gelten genau.
 *
 * Die Schreibweise selbst (ß, Anführungszeichen) prüft `schreibweise.test.ts`.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { navForRole, unterseitenFuer } from '@/app/navigation';
import { abweichungen, quelldateien, stelle, texte, type Bleibt, type Textstelle } from './sichtbareTexte';

interface Wortregel {
  /** Das Wort, das gilt. */
  sagt: string;
  /** Woran das andere zu erkennen ist. */
  trifft: (t: Textstelle) => boolean;
  heute: Record<string, number>;
  bleibt?: Bleibt;
  /** Gegenprobe: das fällt auf, … */
  falsch: string[];
  /** … und das nicht. */
  richtig: string[];
}

const muster = (m: RegExp, nur?: RegExp) => (t: Textstelle) => m.test(t.text) && (!nur || nur.test(t.datei));

/** Steht der Text in einem `Zustand`, als `wort` neben einem `stand` oder als `text` einer Filterwahl (neben `wert`)? */
function istZustandswort(n: ts.Node): boolean {
  for (let k: ts.Node | undefined = n.parent; k; k = k.parent) {
    if (ts.isPropertyAssignment(k)) {
      const neben = (name: string) => (k as ts.PropertyAssignment).parent.properties.some((p) => p.name?.getText() === name);
      return (k.name.getText() === 'wort' && neben('stand')) || (k.name.getText() === 'text' && neben('wert'));
    }
    if (ts.isJsxAttribute(k) || ts.isStatement(k)) return false;
    if (ts.isJsxElement(k)) return k.openingElement.tagName.getText() === 'Zustand';
  }
  return false;
}

const VERAENDERUNG = 'eine Veränderung („alt → neu“, „von → nach“), kein Verweis';
const ANNEHMEN = '„Annehmen → Baustelle“ bleibt als Wort (Vorgabe zu D2-B6): der Knopf sagt, was entsteht';

const REGELN: Record<string, Wortregel> = {
  'Ändern endet mit „Speichern“ (D2-B4)': {
    sagt: 'Speichern',
    trifft: muster(/^Änderung(en)? speichern$/),
    heute: {
      'src/features/auftragseingang/EingangFormular.tsx': 1,
      'src/features/customers/CustomersView.tsx': 1,
      'src/features/liegenschaften/BeteiligterFormular.tsx': 1,
      'src/features/liegenschaften/LiegenschaftFormular.tsx': 1,
      'src/features/liegenschaften/TopFormular.tsx': 1,
      'src/features/orders/MaterialCatalog.tsx': 1,
      'src/features/quotes/QuotesView.tsx': 1,
      'src/features/termine/TerminFormular.tsx': 1,
      'src/features/time/TimeForm.tsx': 1,
    },
    falsch: ['Änderung speichern', 'Änderungen speichern'],
    richtig: ['Speichern', 'Sperrfrist speichern'],
  },
  'Anlegen nennt die Sache (D2-B4, D2-B6)': {
    sagt: '„Baustelle anlegen“',
    trifft: muster(/^(Anlegen|Eingang erfassen)$/),
    heute: {
      'src/features/auftragseingang/EingangFormular.tsx': 2,
      'src/features/maintenance/WartungenView.tsx': 1,
      'src/features/materials/OffeneLieferantenartikel.tsx': 1,
      'src/features/projects/AdminProjectsView.tsx': 1,
      'src/features/vacations/BetriebsurlaubReiter.tsx': 1,
    },
    falsch: ['Anlegen', 'Eingang erfassen'],
    richtig: ['Baustelle anlegen', 'Neue Baustelle'],
  },
  'Ein Schein wird geschrieben (D2-B6)': {
    sagt: '„Schein schreiben“; das leere Formular der Liste „Neuer Schein“',
    trifft: muster(/^(Handwerksschein schreiben|Schein nachtragen)$/),
    heute: {
      'src/features/projects/AdminProjectsView.tsx': 1,
      'src/features/projects/BaustellenakteView.tsx': 1,
    },
    falsch: ['Handwerksschein schreiben', 'Schein nachtragen'],
    richtig: ['Schein schreiben', 'Neuer Schein'],
  },
  'Ein vorhandenes Dokument: „PDF laden“ (D2-B5)': {
    sagt: '„PDF laden“; „PDF erstellen“ nur, wo erst gerechnet wird',
    trifft: muster(/^(PDF|PDF herunterladen|Als PDF|Als PDF speichern)$/),
    heute: {
      'src/features/angebotAnnahme/AngebotAnnahmeSeite.tsx': 2,
      'src/features/invoices/RechnungDetail.tsx': 1,
      'src/features/orders/Einkaufsliste.tsx': 1,
      'src/features/quotes/AngebotView.tsx': 1,
      'src/features/worksheets/NichtAngekommen.tsx': 1,
      'src/features/worksheets/WorkSheetsListView.tsx': 1,
    },
    bleibt: {
      'src/features/projects/dokumentKuerzel.ts': [1, 'die Art einer Datei („PDF“, „JPG“), kein Knopf'],
    },
    falsch: ['PDF', 'PDF herunterladen', 'Als PDF'],
    richtig: ['PDF laden', 'PDF erstellen', 'Bitte das PDF laden und selbst senden.'],
  },
  'Was der Monteur will, ist eine Anforderung (D3-B6)': {
    sagt: '„Anforderung“; „Bestellung“ nur für das, was beim Großhändler bestellt ist',
    trifft: muster(/Bestellung/, /orders\/(AdminOrdersView|OrderView)\.tsx$|^neu/),
    heute: {
      'src/features/orders/AdminOrdersView.tsx': 5,
      'src/features/orders/OrderView.tsx': 1,
    },
    bleibt: {
      'src/features/orders/AdminOrdersView.tsx': [1, '„Bestellung storniert“ im Verlauf: die Bestellung beim Großhändler (M4)'],
    },
    falsch: ['Offene Bestellungen', 'Aktuell keine offenen Bestellungen.'],
    richtig: ['Offene Anforderungen', 'Beim Großhändler bestellt'],
  },
  'Zählliste und Bestand berichtigen (D3-B7)': {
    sagt: '„Zählliste“ für das Zählen vieler, „Bestand berichtigen“ für einen Artikel',
    trifft: muster(/Inventur(?!protokoll)/),
    heute: {
      'src/features/orders/LagerDialoge.tsx': 1,
      'src/features/orders/MaterialCatalog.tsx': 3,
      'src/features/orders/StockView.tsx': 5,
      'src/features/orders/ZaehllisteView.tsx': 4,
      'src/features/recht/auskunftDatei.ts': 1,
      'src/lib/module.ts': 1,
    },
    bleibt: {
      'src/features/orders/bewegungsprotokoll.ts': [1, 'die Art der Bewegung im ausgeführten Protokoll — Export, bleibt Byte für Byte'],
      'src/features/orders/inventur.ts': [1, 'Vorschlag für den Namen einer Zählliste zum Stichtag; er wird gespeichert'],
      'src/features/orders/LagerDialoge.tsx': [2, 'Beispiel für einen Grund („Inventur 31.12.“): so heißt der Anlass, nicht die Funktion'],
      'src/features/orders/ZaehllisteView.tsx': [1, 'Beispiel für einen Grund („Inventur 31.12.“): so heißt der Anlass, nicht die Funktion'],
      'src/features/orders/Zaehllisten.tsx': [1, 'Beispiel „Jahresinventur 2026“: so heißt der Anlass, nicht die Funktion'],
    },
    falsch: ['Inventur', 'Inventur …', 'Zur Inventur'],
    richtig: ['Zähllisten', 'Bestand berichtigen …', 'Inventurprotokoll'],
  },
  '„ganztags“ (D4-B10)': {
    sagt: '„ganztags“ — auch im Vorlesetext',
    trifft: muster(/^ganzer Tag(, ohne Uhrzeit)?$/i),
    heute: {
      'src/features/assignments/EinsatzFormular.tsx': 1,
      'src/features/assignments/monatsVorschau.ts': 1,
      'src/features/assignments/wochenTermine.ts': 1,
      'src/features/termine/TerminFenster.tsx': 1,
    },
    falsch: ['ganzer Tag', 'Ganzer Tag', 'ganzer Tag, ohne Uhrzeit'],
    richtig: ['ganztags', 'Ein ganzer Tag kostet das Tagessoll.'],
  },
  '„(freiwillig)“ (D3-B9)': {
    sagt: '„(freiwillig)“',
    trifft: muster(/\(optional\)|, optional\)|^optional$/i),
    heute: {
      'src/features/accounting/ArbeitszeitGrenzenKarte.tsx': 1,
      'src/features/assignments/EinsatzFormular.tsx': 2,
      'src/features/invoices/InvoicesView.tsx': 1,
      'src/features/maintenance/WartungenView.tsx': 1,
      'src/features/orders/LagerDialoge.tsx': 1,
      'src/features/orders/LagerorteFenster.tsx': 1,
      'src/features/orders/OrderView.tsx': 1,
      'src/features/orders/RetoureFenster.tsx': 1,
      'src/features/orders/ZaehllisteView.tsx': 1,
      'src/features/orders/Zaehllisten.tsx': 3,
      'src/features/quotes/QuotesView.tsx': 1,
      'src/features/settings/FahrzeugeView.tsx': 1,
      'src/features/settings/ZeitfelderView.tsx': 3,
      'src/features/time/TimeForm.tsx': 4,
      'src/features/worksheets/LeistungszeitErfassen.tsx': 2,
    },
    falsch: ['Notiz (optional)', 'optional', 'Pause (Minuten, optional)'],
    richtig: ['Notiz (freiwillig)'],
  },
  'Mahnen heißt bis zum Abschluss „Mahnung erzeugen“ (D3-B8)': {
    sagt: '„Mahnung erzeugen“',
    trifft: muster(/^Erzeugen$/),
    heute: {
      'src/features/invoices/Mahnen.tsx': 1,
    },
    falsch: ['Erzeugen'],
    richtig: ['Mahnung erzeugen', 'Link erzeugen'],
  },
  'Die Seite heißt „Firmendaten“ (D3-B10)': {
    sagt: '„Einstellungen › Firmendaten“',
    trifft: muster(/Einstellungen [›→] Betrieb/),
    heute: {
      'src/features/invoices/ebinterface.ts': 4,
    },
    falsch: ['Sie fehlt (Einstellungen › Betrieb).'],
    richtig: ['Sie fehlt (Einstellungen › Firmendaten).'],
  },
  'Die Seite heißt „Datensicherung“ (D4-B10)': {
    sagt: '„Datensicherung“',
    trifft: muster(/^Sicherung$/),
    heute: {
      'src/features/settings/einrichtungZusatz.ts': 1,
    },
    falsch: ['Sicherung'],
    richtig: ['Datensicherung', 'Nächtliche Sicherung'],
  },
  'Ein Verweis trägt „›“, nicht „→“ (D3-B10, D4-B3)': {
    sagt: '„›“ — an einem Verweis über `.link-weiter`, in einem Pfad als Zeichen',
    trifft: muster(/→/),
    heute: {
      'src/features/assignments/KalenderAboKarte.tsx': 1,
      'src/features/assignments/RuestlisteAbhaken.tsx': 1,
      'src/features/costing/NachkalkulationView.tsx': 1,
      'src/features/customers/KundenImport.tsx': 1,
      'src/features/dashboard/start/Handlungsbedarf.tsx': 2,
      'src/features/dashboard/start/HeuteListe.tsx': 1,
      'src/features/invoices/Mahnen.tsx': 1,
      'src/features/plattform/PlattformView.tsx': 1,
      'src/features/quotes/AnnahmeLink.tsx': 1,
      'src/features/settings/MonatsabschlussEinstellung.tsx': 1,
      'src/features/users/BenutzerakteView.tsx': 1,
    },
    bleibt: {
      'src/features/customers/KundenImport.tsx': [1, 'welche Spalte zu welchem Feld wird („Firma → Name“), kein Verweis'],
      'src/features/materials/KatalogImport.tsx': [1, VERAENDERUNG],
      'src/features/materials/OffeneLieferantenartikel.tsx': [1, VERAENDERUNG],
      'src/features/muster/MusterMonat.tsx': [1, VERAENDERUNG],
      'src/features/orders/LagerDialoge.tsx': [1, VERAENDERUNG],
      'src/features/orders/ZaehllisteView.tsx': [1, VERAENDERUNG],
      'src/features/quotes/AngebotView.tsx': [1, ANNEHMEN],
      'src/features/quotes/QuotesView.tsx': [2, ANNEHMEN],
      'src/features/time/verlaufText.ts': [2, VERAENDERUNG],
      'src/features/verlauf/objektVerlaufText.ts': [1, VERAENDERUNG],
    },
    falsch: ['und 2 weitere →', 'Einstellungen → Module'],
    richtig: ['und 2 weitere', 'Einstellungen › Module'],
  },
  'Ein Zustandswort beginnt groß (D3-B5)': {
    sagt: 'groß wie im `StatusBadge`: „Knapp“, „Zugeordnet“, „Deaktiviert“',
    trifft: (t) => /^\p{Ll}/u.test(t.text) && istZustandswort(t.knoten),
    heute: {
      'src/features/accounting/ImDienst.tsx': 1,
      'src/features/costing/NachkalkulationDetail.tsx': 1,
      'src/features/costing/NachkalkulationView.tsx': 1,
      'src/features/customers/KundenZusammenfuehren.tsx': 2,
      'src/features/customers/KundenakteView.tsx': 3,
      'src/features/customers/UidVies.tsx': 2,
      'src/features/invoices/KontoauszugView.tsx': 6,
      'src/features/liegenschaften/LiegenschaftView.tsx': 4,
      'src/features/liegenschaften/LiegenschaftenView.tsx': 1,
      'src/features/maintenance/WartungenView.tsx': 2,
      'src/features/materials/Lieferantenvergleich.tsx': 3,
      'src/features/materials/OffeneLieferantenartikel.tsx': 2,
      'src/features/nachrichten/Gespraech.tsx': 1,
      'src/features/nachrichten/NachrichtenEinstellungen.tsx': 2,
      'src/features/orders/LagerorteFenster.tsx': 2,
      'src/features/orders/StockView.tsx': 3,
      'src/features/papierkorb/PapierkorbView.tsx': 1,
      'src/features/projects/AdminProjectsView.tsx': 3,
      'src/features/projects/BaustellenScheine.tsx': 1,
      'src/features/quotes/AngebotView.tsx': 2,
      'src/features/quotes/QuotesView.tsx': 1,
      'src/features/settings/EinstellungenUebersicht.tsx': 8,
      'src/features/settings/FahrzeugeView.tsx': 1,
      'src/features/settings/ZeitfelderView.tsx': 1,
      'src/features/settings/einrichtungZusatz.ts': 8,
      'src/features/time/NochNichtGesendet.tsx': 1,
      'src/features/time/TimeView.tsx': 1,
      'src/features/time/ZeitfeldAngaben.tsx': 1,
      'src/features/users/BenutzerakteView.tsx': 3,
      'src/features/users/UserMgmtView.tsx': 1,
      'src/features/vacations/VacationsView.tsx': 2,
    },
    falsch: [],
    richtig: [],
  },
};

const alle = () => quelldateien().flatMap((d) => texte(d));
const ausText = (text: string) => texte('neu.tsx', `export const X = () => <Button>{${JSON.stringify(text)}}</Button>;`);

describe('Wörterliste: ein Wort je Sache', () => {
  for (const [name, r] of Object.entries(REGELN)) {
    it(name, () => {
      const funde = alle().filter(r.trifft).map((t) => ({ datei: t.datei, ort: stelle(t) }));
      expect(abweichungen(funde, r.heute, r.bleibt), `gilt: ${r.sagt}`).toEqual([]);
    }, 60_000);
  }

  it('Gegenprobe: jede Regel findet das andere Wort und lässt das richtige stehen', () => {
    for (const [name, r] of Object.entries(REGELN)) {
      for (const t of r.falsch) expect(ausText(t).some(r.trifft), `${name}: „${t}“`).toBe(true);
      for (const t of r.richtig) expect(ausText(t).some(r.trifft), `${name}: „${t}“`).toBe(false);
    }
  });

  it('Gegenprobe: das Zustandswort wird im `Zustand` und neben `stand` erkannt, sonst nicht', () => {
    const { trifft } = REGELN['Ein Zustandswort beginnt groß (D3-B5)'];
    const zahl = (q: string) => texte('neu.tsx', q).filter(trifft).length;
    expect(zahl('export const X = () => <Zustand stand="offen">knapp</Zustand>;')).toBe(1);
    expect(zahl("export const X = () => <Zustand stand={s}>{a ? 'aktiv' : 'Ruht'}</Zustand>;")).toBe(1);
    expect(zahl("const S = { stand: 'gut', wort: 'zugeordnet' };")).toBe(1);
    expect(zahl("const F = [{ wert: 'knapp', text: 'knapp' }];")).toBe(1);
    expect(zahl('export const X = () => <Zustand stand="offen">Knapp</Zustand>;')).toBe(0);
    expect(zahl("const S = { schluessel: 'gut', wort: 'zugeordnet' };")).toBe(0);
    expect(zahl('export const X = () => <Card title={<Zustand stand="offen">Offen</Zustand>}><p>heute frei</p></Card>;')).toBe(0);
  });

  it('jede Regel steht in der Wörterliste', () => {
    const liste = readFileSync('docs/design/v10/woerter.md', 'utf8');
    const punkte = [...new Set(Object.keys(REGELN).flatMap((n) => n.match(/D\d-B\d+/g) ?? [])), 'D1-B14', 'D3-T22'];
    expect(punkte.filter((p) => !liste.includes(p))).toEqual([]);
  });

  /*
    „MEIN KONTO“ (D1-B14). Seite, Unterseite und Profil heißen so. Für eine
    Rolle, die darunter nur ihr Konto hat, heißt der Menüpunkt noch
    „Einstellungen“ — berichtigt Paket 13 mit der Hülle, samt Suchfenster, das
    beide Namen listet. Dann dreht sich die letzte Zeile auf „Mein Konto“.
  */
  it('„Mein Konto“: die Unterseite heißt so; Leitung und Buchhaltung sehen „Einstellungen“', () => {
    const menue = (rolle: 'Administrator' | 'Buchhaltung' | 'Mitarbeiter') => navForRole(rolle).find((i) => i.path === '/settings')?.label;
    expect(unterseitenFuer('/settings', 'Mitarbeiter').map((u) => u.label)).toEqual(['Mein Konto']);
    expect(menue('Administrator')).toBe('Einstellungen');
    expect(menue('Buchhaltung')).toBe('Einstellungen');
    expect(menue('Mitarbeiter')).toBe('Einstellungen');
  });
});

/*
  DIE ANREDE. „du“ gilt in der Bedienoberfläche: dort arbeitet der Betrieb.
  Mit „Sie“ spricht die App den KUNDEN des Betriebs an — auf der Annahmeseite,
  in jeder Mail und auf jedem Beleg. Beide Seiten werden geprüft.

  „Sie“ am Satzanfang kann auch die Rechnung sein („Sie läuft von selbst.“).
  Als Anrede gilt deshalb die Großschreibung MITTEN im Satz („lagern Sie“,
  „nach Ihrer Bestätigung“), am Satzanfang nur „Sie können/haben/müssen …“,
  und „Ihr Name“ nur am Anfang eines Textes, also als Beschriftung.
*/
const MITTEN = /[\p{L}\p{N},;–—(„}…] (?:Sie|Ihnen|Ihr(?:e[mnrs]?)?)(?![\p{L}-])/u;
const AM_ANFANG = /(?:^|[.!?:] )Sie (?:können|haben|müssen|sollten|möchten|wollen|erhalten|finden|nehmen|brauchen)|^Ihr(?:e[mnrs]?)? \p{Lu}/u;
const DU = /(?<![\p{L}-])(?:du|dich|dir|dein(?:e[mnrs]?)?)(?![\p{L}-])/iu;
const siezt = (t: string) => MITTEN.test(t) || AM_ANFANG.test(t);

/** Hier spricht die App den Kunden des Betriebs an: Annahmeseite, Mails, Belege. */
const AN_DEN_KUNDEN = [
  'shared/angebotLink.ts',
  'shared/annahmeRecht.ts',
  'shared/belegMail.ts',
  'src/features/angebotAnnahme/',
  'src/features/invoices/ebinterface.ts',
  'src/features/invoices/mahnung.ts',
  'src/features/invoices/mahnungPdf.ts',
  'src/features/invoices/pdf.ts',
  'src/features/invoices/stornoPdf.ts',
  'src/features/quotes/angebotPdf.ts',
  'src/features/quotes/annahmeLink.ts',
  'src/features/worksheets/worksheetPdf.ts',
  'src/lib/belegLayout.ts',
  'supabase/functions/angebot-annahme/',
  'supabase/functions/beleg-mail/',
];
const anKunden = (datei: string) => AN_DEN_KUNDEN.some((p) => datei.startsWith(p));

/** „Sie“ in der Bedienoberfläche, das mit seiner Seite berichtigt wird. */
const SIE_HEUTE: Record<string, number> = {
  'src/features/orders/MeinFahrzeug.tsx': 1,
  'src/features/orders/ZaehllisteView.tsx': 1,
};
const SIE_BLEIBT: Bleibt = {
  'src/features/orders/einkauf.ts': [1, 'die Mail an den Großhändler — wie jede Mail mit „Sie“'],
  'src/features/recht/auskunftDatei.ts': [3, '„Ihr Name an …“ meint die Person, deren Daten gelöscht werden, nicht den Leser'],
};

describe('Anrede (D3-T22, E-D)', () => {
  const mitFunktionen = () => [...quelldateien(), ...quelldateien('supabase/functions/angebot-annahme', 'supabase/functions/beleg-mail')];

  it('die Bedienoberfläche sagt „du“ — außer an den aufgelisteten Stellen', () => {
    const funde = alle().filter((t) => !anKunden(t.datei) && siezt(t.text)).map((t) => ({ datei: t.datei, ort: stelle(t) }));
    expect(abweichungen(funde, SIE_HEUTE, SIE_BLEIBT)).toEqual([]);
  }, 60_000);

  it('Kundenseite der Annahme, Mailtexte und Belege sprechen den Kunden mit „Sie“ an', () => {
    const kunde = mitFunktionen().filter(anKunden).flatMap((d) => texte(d));
    expect(kunde.filter((t) => DU.test(t.text)).map(stelle)).toEqual([]);
    // Es gibt etwas zu prüfen: Seite, Mails und Belege tragen die Anrede wirklich.
    for (const teil of ['src/features/angebotAnnahme/', 'shared/belegMail.ts', 'shared/annahmeRecht.ts', 'src/features/invoices/pdf.ts',
      'src/features/invoices/mahnungPdf.ts', 'src/features/invoices/mahnung.ts', 'src/features/quotes/angebotPdf.ts']) {
      expect(kunde.filter((t) => t.datei.startsWith(teil) && siezt(t.text)).length, teil).toBeGreaterThan(0);
    }
  }, 60_000);

  it('jeder Eintrag der Kundenseite trifft eine Datei', () => {
    const da = mitFunktionen();
    expect(AN_DEN_KUNDEN.filter((p) => !da.some((d) => d.startsWith(p)))).toEqual([]);
  });

  it('Gegenprobe: die Anrede fällt auf, der Satz über eine Sache nicht', () => {
    for (const t of ['verbucht wird erst nach Ihrer Bestätigung.', 'Die Rechnungen Ihrer Baustellen — zum Lesen', 'lagern Sie es zurück',
      'Tippen Sie eine Zeile an', 'Sie können den Vertrag widerrufen.', 'Bitte Ihren Namen angeben', 'Ihr Name']) expect(siezt(t), t).toBe(true);
    for (const t of ['Sie läuft von selbst.', 'Verworfen wird nichts. Sie stehen unten als „über der Frist“.', 'Kollegen trägst du ein. Ihre Zeit buchen sie selbst.',
      'Sie konnten nicht geladen werden.', 'die Baustelle und ihre Pläne']) expect(siezt(t), t).toBe(false);
    for (const t of ['Deine Einsätze', 'Bestätige du es', 'erinnert dich']) expect(DU.test(t), t).toBe(true);
    for (const t of ['Dauer', 'individuell', 'Sie haben angenommen']) expect(DU.test(t), t).toBe(false);
  });
});
