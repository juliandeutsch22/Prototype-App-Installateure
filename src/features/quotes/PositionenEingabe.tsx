import { useEffect, useRef, type Dispatch, type KeyboardEvent as ReactKeyboardEvent, type SetStateAction } from 'react';
import Button from '@/components/Button';
import { InputField, TextareaField } from '@/components/Field';
import Icon from '@/components/Icon';
import IconButton from '@/components/IconButton';
import Schalter from '@/components/Schalter';
import ZahlFeld from '@/components/ZahlFeld';
import { euro } from '@/lib/betrag';
import { leseZahl, preisAlsText } from '@/lib/zahl';
import {
  LEERE_ZEILE, istLeereZeile, istStundenEinheit, ohnePreis, titelSummenAus, zaehltAlsArbeitszeit, zeilenNetto, type ZeilenEingabe,
} from './positionenEingabe';

/**
 * DIE POSITIONEN IM ANGEBOTSFORMULAR — Paket 18 aus `QuotesView`
 * herausgelöst, Felder und Ablauf unverändert; neu ist die Eingabetaste.
 */
export default function PositionenEingabe({ zeilen, setZeilen, onKatalog }: {
  zeilen: ZeilenEingabe[];
  setZeilen: Dispatch<SetStateAction<ZeilenEingabe[]>>;
  /** Öffnet die Suche im Katalog — sie steht im Seitenfenster der Seite. */
  onKatalog: () => void;
}) {
  const titelSumme = titelSummenAus(zeilen);

  /*
    ENTER IN DER LETZTEN ZEILE LEGT DIE NÄCHSTE AN (D2-I5, Durchsicht
    23.11.2026) — zehn Positionen ohne Maus, wie im Rechnungsformular. Aus
    Menge, Einheit, Preis und Rabatt: in der Bezeichnung tut Enter weiter
    nichts, dort fehlt der Zeile noch alles andere. Und nur, wenn die Zeile
    schon etwas trägt — sonst legte jedes Enter noch eine leere an. Eine
    leere letzte Zeile stört nicht: gespeichert wird sie nicht.
  */
  const liste = useRef<HTMLUListElement>(null);
  const neueZeileFokus = useRef(false);
  function naechstePosition(e: ReactKeyboardEvent<HTMLUListElement>) {
    if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.nativeEvent.isComposing) return;
    const feld = e.target as HTMLElement;
    const letzte = zeilen[zeilen.length - 1];
    if (!feld.matches('input:not([role="switch"])') || letzte.art !== 'position' || istLeereZeile(letzte)) return;
    if (!e.currentTarget.lastElementChild?.contains(feld) || feld.id === `anqlabel${zeilen.length - 1}`) return;
    e.preventDefault();
    neueZeileFokus.current = true;
    setZeilen((v) => [...v, { ...LEERE_ZEILE }]);
  }
  useEffect(() => {
    if (!neueZeileFokus.current) return;
    neueZeileFokus.current = false;
    liste.current?.lastElementChild?.querySelector('input')?.focus();
  }, [zeilen.length]);

  /** Eine Zeile um eins nach oben oder unten — ein Titel gehört vor seine Positionen. */
  function verschieben(i: number, um: -1 | 1) {
    setZeilen((v) => {
      const j = i + um;
      if (j < 0 || j >= v.length) return v;
      const neu = [...v];
      [neu[i], neu[j]] = [neu[j], neu[i]];
      return neu;
    });
  }

  function zeilenKnoepfe(i: number) {
    const was = zeilen[i].art === 'titel' ? 'Titel' : zeilen[i].art === 'text' ? 'Text' : 'Position';
    return (
      <div className="flex items-center gap-1">
        {i > 0 && (
          <IconButton label={`${was} nach oben`} onClick={() => verschieben(i, -1)}>↑</IconButton>
        )}
        {i < zeilen.length - 1 && (
          <IconButton label={`${was} nach unten`} onClick={() => verschieben(i, 1)}>↓</IconButton>
        )}
        {zeilen.length > 1 && (
          <IconButton
            label={`${was} entfernen`}
            tone="danger"
            onClick={() => setZeilen((v) => v.filter((_, j) => j !== i))}
          >
            <Icon name="papierkorb" size={22} />
          </IconButton>
        )}
      </div>
    );
  }

  return (
    <>
      <h3 className="section-label">Positionen</h3>
      {/* Linien statt Kästen (Linie „Lot“, Regel 1): keine Karte in der Karte. */}
      <ul ref={liste} className="mt-2" onKeyDown={naechstePosition}>
        {zeilen.map((z, i) => z.art !== 'position' ? (
          /*
            TITEL UND TEXT (M18): nur die Bezeichnung. Der Titel zeigt
            die Summe der Positionen bis zum nächsten Titel — so steht
            sie auch auf dem Angebot.
          */
          <li key={i} className="border-t border-line py-3">
            {z.art === 'titel' ? (
              <InputField
                id={`anqlabel${i}`}
                label="Titel"
                placeholder="z. B. Bad, Heizraum"
                value={z.label}
                onChange={(e) => setZeilen((v) => v.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
              />
            ) : (
              <TextareaField
                id={`anqlabel${i}`}
                label="Text"
                rows={2}
                value={z.label}
                onChange={(e) => setZeilen((v) => v.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
              />
            )}
            <div className="mt-2 flex items-center justify-between">
              <span className="text-meta text-ink-muted">
                {z.art === 'titel' ? `Summe ${euro(titelSumme.get(i) ?? 0)}` : 'ohne Preis'}
              </span>
              {zeilenKnoepfe(i)}
            </div>
          </li>
        ) : (
          <li key={i} className="border-t border-line py-3">
            <InputField
              id={`anqlabel${i}`}
              label="Bezeichnung"
              value={z.label}
              onChange={(e) =>
                setZeilen((v) =>
                  v.map((x, j) =>
                    j === i
                      ? {
                          ...x,
                          label: e.target.value,
                          istArbeitszeit: x.hakenVonHand
                            ? x.istArbeitszeit
                            : zaehltAlsArbeitszeit(x.unit, e.target.value),
                        }
                      : x,
                  ),
                )
              }
            />
            {/*
              ZWEI SPALTEN AUCH AM TELEFON: vier kurze Zahlenfelder
              untereinander machten die Position doppelt so lang wie
              nötig (M18 brachte den Rabatt dazu). Ab dem Tablet stehen
              alle vier in einer Reihe — eine Position, eine Zeile.
            */}
            <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-4 md:grid-cols-4">
              <ZahlFeld
                id={`anqqty${i}`}
                label="Menge"
                value={z.qty}
                onChange={(text) =>
                  setZeilen((v) => v.map((x, j) => (j === i ? { ...x, qty: text } : x)))
                }
              />
              <InputField
                id={`anqunit${i}`}
                label="Einheit"
                placeholder="z. B. h, Stk, m"
                value={z.unit}
                // Vorbelegt: beim Hineintippen ersetzen statt anhängen (Testbericht 30.09.2026, G2).
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) =>
                  setZeilen((v) =>
                    v.map((x, j) =>
                      j === i
                        ? {
                            ...x,
                            unit: e.target.value,
                            // Ohne Stunden-Einheit verschwindet der Haken und zählt nicht (G24, `zaehltWirklich`).
                            istArbeitszeit: x.hakenVonHand
                              ? x.istArbeitszeit
                              : zaehltAlsArbeitszeit(e.target.value, x.label),
                          }
                        : x,
                    ),
                  )
                }
              />
              <ZahlFeld
                id={`anqprice${i}`}
                label="Einzelpreis netto"
                value={z.unitPrice}
                onChange={(text) =>
                  setZeilen((v) =>
                    v.map((x, j) => (j === i ? { ...x, unitPrice: text } : x)),
                  )
                }
                // „4,2“ wird beim Verlassen „4,20“ (Runde 3, G8) — ein Preis liest sich in Cent.
                onBlur={() => {
                  const { wert, fehler } = leseZahl(z.unitPrice);
                  if (wert == null || fehler) return;
                  const text = preisAlsText(wert);
                  if (text !== z.unitPrice) {
                    setZeilen((v) => v.map((x, j) => (j === i ? { ...x, unitPrice: text } : x)));
                  }
                }}
              />
              {/* Ein Nachlass auf genau diese Position (M18); leer = keiner. */}
              <ZahlFeld
                id={`anqrabatt${i}`}
                label="Rabatt %"
                placeholder="kein"
                value={z.rabatt}
                onChange={(text) =>
                  setZeilen((v) => v.map((x, j) => (j === i ? { ...x, rabatt: text } : x)))
                }
              />
            </div>
            {/*
              Der Haken entscheidet, was als Stundenbudget in die
              Baustelle wandert. Eine Anfahrtspauschale kann die Einheit
              „h" tragen und ist trotzdem keine Arbeitszeit — würde sie
              mitzählen, bekäme die Baustelle ein zu hohes Budget und die
              Ampel bliebe grün, während der Auftrag längst gerissen ist.
            */}
            {istStundenEinheit(z.unit) && (
              <div className="mt-2">
                <Schalter
                  id={`zeile-${i}-arbeitszeit`}
                  label="Zählt als Arbeitszeit ins Stundenbudget"
                  an={z.istArbeitszeit}
                  onChange={(wert) =>
                    setZeilen((v) =>
                      v.map((x, j) =>
                        j === i ? { ...x, istArbeitszeit: wert, hakenVonHand: true } : x,
                      ),
                    )
                  }
                />
              </div>
            )}
            <div className="mt-2 flex items-center justify-between">
              <span className="text-meta text-ink-muted">
                {euro(zeilenNetto(z))}
                {z.materialId ? <><span className="angaben-abstand"> </span>aus dem Katalog</> : null}
              </span>
              {zeilenKnoepfe(i)}
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 border-t border-line pt-3">
        <Button
          variant="ghost"
          onClick={() => setZeilen((v) => [...v, { ...LEERE_ZEILE }])}
        >
          Position hinzufügen
        </Button>
        <Button variant="ghost" onClick={onKatalog}>
          Aus dem Katalog …
        </Button>
        <Button variant="ghost" onClick={() => setZeilen((v) => [...v, ohnePreis('titel')])}>
          Titel hinzufügen
        </Button>
        <Button variant="ghost" onClick={() => setZeilen((v) => [...v, ohnePreis('text')])}>
          Text hinzufügen
        </Button>
      </div>
    </>
  );
}
