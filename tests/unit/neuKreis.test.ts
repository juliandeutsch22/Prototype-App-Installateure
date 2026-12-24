/**
 * „NEU IN DIESER LISTE“ IST DER KREIS (E76, E-N, D3-B15, Durchsicht
 * 23.11.2026): im Kopf eines Blatts legt der Petrol-Kreis mit Plus
 * (`NeuKnopf`) etwas an, nicht ein Wortknopf — und ein „+“ als Zeichen im
 * Wort gibt es nirgends. Dieselbe Handlung stand sonst je Blatt anders da.
 *
 * Nicht gemeint: die Hauptaktion der Seite (Wort im Seitenkopf), Wege auf eine
 * andere Seite („Nachtrag anlegen“ als `KnopfLink`) und Knöpfe im Formular
 * („Position hinzufügen“ unter der Liste).
 *
 * Die Ausnahmen stellt das Paket ihrer Seite um und streicht dann den
 * Eintrag; ist er unnötig geworden, wird die Prüfung rot.
 */
import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import { attribut, elemente, ergebnisse, ort, tagName, tsxDateien } from './bedienregelnQuelle';

const AUSNAHMEN: Record<string, string> = {
  '+ Material': 'src/features/orders/Einkaufsliste.tsx — Paket 16',
  // Beim Bau gefunden; E-N nennt sie nicht, dieselbe Regel gilt.
  'Neue Zählliste': 'src/features/orders/Zaehllisten.tsx — Paket 16',
  '+ Anzahlungskonto': 'src/features/settings/KontenrahmenView.tsx — Paket 20',
  '+ Steuersatz': 'src/features/settings/KontenrahmenView.tsx — Paket 20',
};
/** Steht unter seiner Liste und trägt kein „+“: die Regel sieht ihn nicht, umgestellt wird er trotzdem (E-N). */
const OHNE_WAECHTER = { datei: 'src/features/settings/MaterialaufschlagFelder.tsx', text: 'Warengruppe hinzufügen' };

const NEU_WORT = /^(Neue[rns]?\s)|\s(anlegen|hinzufügen|erfassen|eintragen)$/;
const beschriftung = (e: ts.Node) => ts.isJsxElement(e) ? e.children.map((k) => k.getText()).join(' ').replace(/\s+/g, ' ').trim() : '';

export function neuAlsWort(datei: string, text?: string): { ort: string; text: string }[] {
  const funde = new Map<ts.Node, string>();
  for (const e of elemente(datei, text)) {
    if (tagName(e) === 'Button' && /^\+/.test(beschriftung(e))) funde.set(e, beschriftung(e));
    if (tagName(e) !== 'Card') continue;
    const aktion = attribut(e, 'action');
    if (!aktion || aktion === true) continue;
    for (const r of ergebnisse(aktion)) {
      if (ts.isJsxElement(r) && tagName(r) === 'Button' && NEU_WORT.test(beschriftung(r))) funde.set(r, beschriftung(r));
    }
  }
  return [...funde].map(([e, t]) => ({ ort: ort(e), text: t }));
}

describe('„Neu in dieser Liste“ ist der Kreis (E76, E-N)', () => {
  it('kein Wortknopf im Blattkopf legt etwas an, kein „+“ im Wort — außer den gelisteten Stellen', () => {
    const funde = tsxDateien().flatMap((d) => neuAlsWort(d));
    expect(funde.filter((f) => !AUSNAHMEN[f.text]?.startsWith(f.ort.split(':')[0]))).toEqual([]);
    expect(funde.map((f) => f.text).sort()).toEqual(Object.keys(AUSNAHMEN).sort());
  }, 60_000);

  it('die Stelle, die der Wächter nicht sieht, gibt es noch', () => {
    expect(elemente(OHNE_WAECHTER.datei).some((e) => tagName(e) === 'Button' && beschriftung(e) === OHNE_WAECHTER.text)).toBe(true);
  });

  it('Gegenprobe: ein neuer Wortknopf fällt auf, Kreis, Verweis und Knopf im Formular nicht', () => {
    expect(neuAlsWort('x.tsx', 'export const X = () => <Card title="Tops" action={a ? <Button>Top anlegen</Button> : undefined} />;')).toHaveLength(1);
    expect(neuAlsWort('x.tsx', 'export const X = () => <div><Button variant="ghost">+ Zeile</Button></div>;')).toHaveLength(1);
    expect(neuAlsWort('x.tsx', `export const X = () => <div>
      <Card title="Tops" action={<NeuKnopf label="Top anlegen" onClick={f} />} />
      <Card title="Nachträge" action={<KnopfLink to="/n">Nachtrag anlegen</KnopfLink>} />
      <Card title="Datei" action={<Button>Andere Datei wählen</Button>} />
      <PageHeader title="B" action={<Button>Neue Baustelle</Button>} />
      <Button variant="ghost">Position hinzufügen</Button>
    </div>;`)).toEqual([]);
  });
});
