import { useState, type ReactNode } from 'react';
import { FormGrid, InputField } from '@/components/Field';
import { ZahlWertFeld } from '@/components/ZahlFeld';
import Card from '@/components/Card';
import Icon from '@/components/Icon';
import IconButton from '@/components/IconButton';
import { NeuKnopf } from '@/components/Symbolknoepfe';
import type { Materialaufschlag } from '@/lib/aufschlag';

interface Zeile { wg: string; prozent: number | null }

function alsZeilen(a?: Materialaufschlag): Zeile[] {
  return Object.entries(a?.warengruppen ?? {}).map(([wg, prozent]) => ({ wg, prozent }));
}

/** Nur vollständige Zeilen werden zum Aufschlag; eine leere Warengruppe gibt es nicht. */
function alsAufschlag(standard: number | null | undefined, zeilen: Zeile[]): Materialaufschlag {
  const warengruppen: Record<string, number> = {};
  for (const z of zeilen) {
    if (z.wg.trim() && z.prozent != null) warengruppen[z.wg.trim()] = z.prozent;
  }
  return {
    ...(standard != null ? { standard } : {}),
    ...(Object.keys(warengruppen).length ? { warengruppen } : {}),
  };
}

/**
 * MATERIALAUFSCHLAG (Testbericht 30.09.2026, M31): ein Standard in Prozent
 * je Betrieb, abweichend je Warengruppe aus DATANORM. Daraus schlägt der
 * Katalog den Verkaufspreis vor — er bleibt überschreibbar: ein Vorschlag,
 * keine Regel, denn der Verkaufspreis ist die Kalkulation des Betriebs.
 */
export default function MaterialaufschlagKarte({
  wert,
  onWert,
  children,
}: {
  wert?: Materialaufschlag;
  onWert: (a: Materialaufschlag) => void;
  /** Unter den Feldern: „Verkaufspreise vorschlagen“. */
  children?: ReactNode;
}) {
  const [zeilen, setZeilen] = useState<Zeile[]>(() => alsZeilen(wert));
  /** Die gerade angelegte Zeile — ihr Feld bekommt den Cursor, weil der Kreis oben im Kopf steht und die Zeile unten. */
  const [neu, setNeu] = useState<number | null>(null);
  const standard = wert?.standard ?? null;

  const zeilenSetzen = (folge: Zeile[]) => {
    setZeilen(folge);
    onWert(alsAufschlag(standard, folge));
  };

  return (
    <Card
      title="Materialaufschlag"
      hint="Prozent auf den Einkaufspreis. Daraus schlägt der Katalog den Verkaufspreis vor; ein von Hand eingetragener Verkaufspreis bleibt, wie er ist. Was die App gerechnet hat, lässt sich nach einem Preisupdate nachziehen — mit Vorschau, nie von selbst. Mit dem Plus legst du einen abweichenden Aufschlag je Warengruppe an."
      action={<NeuKnopf label="Warengruppe hinzufügen" onClick={() => { setNeu(zeilen.length); setZeilen([...zeilen, { wg: '', prozent: null }]); }} />}
    >
      <div className="formular">
        <div className="space-y-3">
          <FormGrid>
            <ZahlWertFeld
              id="aufschlag-standard"
              label="Standard-Aufschlag"
              einheit="%"
              placeholder="leer = kein Vorschlag"
              wert={standard}
              onWert={(n) => onWert(alsAufschlag(n, zeilen))}
            />
          </FormGrid>
          {zeilen.length > 0 && <p className="teil-titel">Abweichend je Warengruppe</p>}
          {zeilen.map((z, i) => (
            <div key={i} className="flex flex-wrap items-end gap-3">
              <div className="min-w-0 flex-1">
                <InputField
                  id={`aufschlag-wg-${i}`}
                  label="Warengruppe"
                  placeholder="z. B. 1201"
                  autoFocus={neu === i}
                  value={z.wg}
                  onChange={(e) => zeilenSetzen(zeilen.map((x, j) => (j === i ? { ...x, wg: e.target.value } : x)))}
                />
              </div>
              <div className="w-32">
                <ZahlWertFeld
                  id={`aufschlag-prozent-${i}`}
                  label="Aufschlag"
                  einheit="%"
                  wert={z.prozent}
                  onWert={(n) => zeilenSetzen(zeilen.map((x, j) => (j === i ? { ...x, prozent: n } : x)))}
                />
              </div>
              <IconButton
                label={`Warengruppe ${z.wg || i + 1} entfernen`}
                tone="danger"
                onClick={() => zeilenSetzen(zeilen.filter((_, j) => j !== i))}
              >
                <Icon name="papierkorb" size={22} />
              </IconButton>
            </div>
          ))}
        </div>
        {children}
      </div>
    </Card>
  );
}
