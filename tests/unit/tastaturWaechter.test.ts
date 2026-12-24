/**
 * JEDES FELD ÖFFNET DIE TASTATUR, DIE ES BRAUCHT (Durchsicht 23.11.2026,
 * D1-A22). Die Arten stehen in `src/lib/tastatur.ts`, die Regel in
 * `docs/design/v10/style.md`, „Tastaturen“. Geprüft wird am Quelltext: welche
 * Angaben ein Feld nach seiner Beschriftung tragen müsste.
 *
 * DIE LISTE IST DER STAND VON HEUTE, NICHT DIE REGEL: berichtigt wird mit der
 * Seite (Stufe C). Ein Eintrag nennt die Datei und wie viele Felder darin
 * gegen eine Regel stehen.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { attribut, elemente, ort, tagName, tsxDateien } from './bedienregelnQuelle';
import { abweichungen } from './sichtbareTexte';

type Element = ts.JsxElement | ts.JsxSelfClosingElement;

/** Der Wert eines Attributs als Quelltext ohne Anführungszeichen; `''`, wenn es fehlt. */
function wert(e: Element, name: string): string {
  const v = attribut(e, name);
  if (v === undefined) return '';
  return v === true ? 'true' : v.getText().replace(/^["']|["']$/g, '');
}

/** Welche `TASTATUR` das Feld nimmt — als Eigenschaft oder ausgebreitet. */
function tastatur(e: Element): string {
  const attribute = ts.isJsxElement(e) ? e.openingElement.attributes : e.attributes;
  const verstreut = attribute.properties.filter(ts.isJsxSpreadAttribute).map((s) => /TASTATUR\.(\w+)/.exec(s.getText())?.[1]).find(Boolean);
  return wert(e, 'tastatur') || verstreut || '';
}

const KENNUNG = /Kennzeichen(?! des Fuhrparks)|UID-Nummer|\bIBAN\b|\bBIC\b|z\. B\. (W-)?12345A/;
const FREMDER_NAME = /^(Name des Helfers|Mitarbeiter$|Ansprechpartner|.*\(Name in Druckbuchstaben\))/;
/** Ganze Zahlen ohne Vorzeichen — an der Beschriftung erkannt (wie `zahleneingabeQuelle.test.ts`). */
const GANZ = /\((Tage|Wochen|Min\.|Minuten[^)]*|%|1–24|Arbeitstage|Kalendertage[^)]*)\)|\s%$|Tagen|Urlaubstage|^PLZ$|^Code |Höchstens Zeichen|^Urlaubsjahr$|mitWiederherstellung|kennzeichen/;

/** Was an diesem Feld nicht stimmt; leer, wenn es passt. */
export function feldfehler(e: Element): string[] {
  const name = tagName(e);
  if (name !== 'InputField' && name !== 'input') return [];
  const typ = wert(e, 'type');
  if (/checkbox|radio|file|date|time|month|color|hidden|range|password/.test(typ)) return [];
  const beschriftung = wert(e, 'label') || wert(e, 'aria-label') || wert(e, 'placeholder');
  const modus = wert(e, 'inputMode');
  const art = tastatur(e);
  const aus: string[] = [];
  if (typ === 'number' && !modus && !art) aus.push('Zahlenfeld ohne `tastatur` — das iPhone zeigt Ziffern mit Satzzeichen');
  if ((typ === 'search' || /such/i.test(beschriftung)) && art !== 'suche') aus.push('Suchfeld ohne `tastatur="suche"`');
  if (KENNUNG.test(beschriftung) && art !== 'kennung') aus.push('Kennung ohne `tastatur="kennung"` — das iPhone berichtigt sie');
  if (FREMDER_NAME.test(beschriftung) && art !== 'person') aus.push('Name eines anderen ohne `tastatur="person"`');
  if (/^Telefon/.test(beschriftung) && typ !== 'tel') aus.push('Telefon ohne `type="tel"`');
  if (/E-Mail/.test(beschriftung) && typ !== 'email' && modus !== 'email') aus.push('E-Mail ohne `type="email"`');
  if (/Minus|:Min\)/.test(beschriftung) && (/numeric|decimal/.test(modus) || art === 'ganz' || art === 'komma')) {
    aus.push('braucht Minus oder Doppelpunkt — beides fehlt der Zifferntastatur des iPhones');
  } else if ((modus === 'numeric' || art === 'ganz') && !GANZ.test(beschriftung)) {
    aus.push('nur Ziffern: ist das sicher eine ganze Zahl? Sonst `komma`');
  }
  return aus;
}

const HEUTE: Record<string, number> = {
  'src/app/Suchfenster.tsx': 1,
  'src/features/accounting/AccountingView.tsx': 1,
  'src/features/assignments/PlanungsAblage.tsx': 1,
  'src/features/assignments/RuestlistePlanen.tsx': 1,
  'src/features/auftragseingang/EingangFormular.tsx': 1,
  'src/features/customers/CustomersView.tsx': 2,
  'src/features/customers/KundenakteView.tsx': 1,
  'src/features/invoices/InvoicesView.tsx': 5,
  'src/features/liegenschaften/LiegenschaftAuswahl.tsx': 1,
  'src/features/materials/OffeneLieferantenartikel.tsx': 1,
  'src/features/nachrichten/NeueNachricht.tsx': 1,
  'src/features/nachrichten/Postfach.tsx': 1,
  'src/features/orders/RetoureFenster.tsx': 1,
  'src/features/orders/StockView.tsx': 1,
  'src/features/orders/ZaehllisteView.tsx': 1,
  'src/features/plattform/PlattformView.tsx': 1,
  'src/features/projects/AdminProjectsView.tsx': 1,
  'src/features/projects/BaustellenakteView.tsx': 1,
  'src/features/quotes/KatalogSuche.tsx': 1,
  'src/features/quotes/QuotesView.tsx': 1,
  'src/features/settings/EinstellungenUebersicht.tsx': 1,
  'src/features/settings/FahrzeugeView.tsx': 1,
  'src/features/settings/FirmendatenView.tsx': 3,
  'src/features/settings/SettingsView.tsx': 4,
  'src/features/settings/TimerEinstellungen.tsx': 1,
  'src/features/time/TimeForm.tsx': 4,
  'src/features/users/BenutzerakteView.tsx': 1,
  'src/features/users/UrlaubsanspruchKarte.tsx': 1,
  'src/features/vacations/FreistellungenBestaetigen.tsx': 1,
  'src/features/worksheets/LeistungszeitErfassen.tsx': 1,
  'src/features/worksheets/MaterialErfassen.tsx': 1,
  'src/features/worksheets/WorkSheetView.tsx': 2,
};

describe('Tastaturen der Felder (D1-A22)', () => {
  it('jedes Feld trägt die Angaben seiner Art — außer an den aufgelisteten Stellen', () => {
    const funde = tsxDateien().flatMap((d) => elemente(d).flatMap((e) =>
      feldfehler(e).map((f) => ({ datei: d, ort: `${ort(e)} „${wert(e, 'label') || wert(e, 'aria-label') || wert(e, 'placeholder')}“: ${f}` }))));
    expect(abweichungen(funde, HEUTE)).toEqual([]);
  }, 60_000);

  it('Gegenprobe: jede Regel findet ihr Feld', () => {
    const fehler = (q: string) => elemente('neu.tsx', `export const X = () => ${q};`).flatMap(feldfehler).length;
    expect(fehler('<InputField id="x" label="Pause (Min.)" type="number" min={0} />')).toBe(1);
    expect(fehler('<InputField id="x" label="Material" type="search" />')).toBe(1);
    expect(fehler('<input aria-label="Suchen oder springen" />')).toBe(1);
    expect(fehler('<InputField id="x" label="Kennzeichen" />')).toBe(1);
    expect(fehler('<InputField id="x" label="Name des Helfers (optional)" />')).toBe(1);
    expect(fehler('<InputField id="x" label="Telefon" />')).toBe(1);
    expect(fehler('<InputField id="x" label="E-Mail" />')).toBe(1);
    expect(fehler('<InputField id="x" label="Tage (weniger mit Minus)" inputMode="decimal" />')).toBe(1);
    expect(fehler('<InputField id="x" label="Angerechnet (Std:Min)" inputMode="numeric" />')).toBe(1);
    // „numeric“ hat am iPhone kein Komma: nie an einem Feld mit Nachkommastellen.
    expect(fehler('<InputField id="x" label="Menge" tastatur="ganz" />')).toBe(1);
  });

  it('Gegenprobe: richtig beschriebene Felder bleiben still', () => {
    const still = (q: string) => expect(elemente('gut.tsx', `export const X = () => ${q};`).flatMap(feldfehler), q).toEqual([]);
    still('<InputField id="x" label="Pause (Min.)" type="number" min={0} tastatur="ganz" />');
    still('<InputField id="x" label="Material" type="search" tastatur="suche" />');
    still('<input aria-label="Suchen oder springen" {...TASTATUR.suche} enterKeyHint="go" />');
    still('<InputField id="x" label="Menge" inputMode="decimal" />');
    still('<InputField id="x" label="E-Mail" type="email" />');
    still('<InputField id="x" label="Notiz" />');
  });
});
