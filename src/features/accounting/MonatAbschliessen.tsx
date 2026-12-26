import { useEffect, useState } from 'react';
import ConfirmDialog from '@/components/ConfirmDialog';
import { List, ListRow } from '@/components/ListRow';
import { SkeletonList, TeilFehler } from '@/components/States';
import Schalter from '@/components/Schalter';
import ZahlFeld from '@/components/ZahlFeld';
import {
  listZeitkontoBuchungen, monatAbschliessen, monatStand, zeitkontoBuchungEintragen, type MonatOffen,
} from '@/lib/db/zeitkonto';
import { monatsLetzter } from '@/lib/time';
import { leseZahl, zahlAlsText } from '@/lib/zahl';
import { grundAus } from '@/lib/fehlerGrund';
import { ZIEL } from '@/features/dashboard/start/ziele';

/** Wie eine Art heißt, eine und mehrere. „Freistellung“ ohne Anlass: den kennt, wer sie entscheidet. */
const ART: Record<Exclude<MonatOffen['art'], 'arbeitstag'>, [string, string]> = {
  korrektur: ['Korrekturantrag offen', 'Korrekturanträge offen'],
  urlaub: ['Urlaubsantrag offen', 'Urlaubsanträge offen'],
  zeitausgleich: ['Antrag auf Zeitausgleich offen', 'Anträge auf Zeitausgleich offen'],
  freistellung: ['Antrag auf Sonderurlaub offen', 'Anträge auf Sonderurlaub offen'],
};

/** „Anna Huber (2), Max Moser“ */
const namen = (z: readonly MonatOffen[]) => z.map((o) => (o.anzahl > 1 ? `${o.name} (${o.anzahl})` : o.name)).join(', ');

/**
 * MONAT FERTIG MACHEN (Z-7, D4-C4 — Durchsicht 23.11.2026).
 *
 * Die Rückfrage vor dem Abschließen trug nur einen festen Text. Was offen
 * blieb, fiel erst danach auf: ein Antrag auf Zeitausgleich ließ sich nicht
 * mehr genehmigen, ein gestoppter Arbeitstag nicht mehr buchen. Jetzt steht
 * es da, je Zeile mit dem Weg dorthin. Abschließen bleibt möglich — ob ein
 * offener Antrag wartet, entscheidet das Büro.
 *
 * ZWEI QUELLEN: Anträge und Arbeitstage zählt die Datenbank; Tage ohne
 * Buchung und Arbeitszeitgrenzen hat die Seite schon gerechnet, und eine
 * zweite Rechnung in SQL könnte eines Tages etwas anderes sagen.
 */
export default function MonatAbschliessen({
  open, monat, monatsName, tageOhneBuchung, grenzenOhneGrund, urlaubAn, ueberstunden = null, companyId, onGebucht,
  onTage, onGrenzen, onPerson, onCancel, onFertig,
}: {
  open: boolean;
  /** 'YYYY-MM' */
  monat: string;
  monatsName: string;
  /** `null`, solange die Seite noch lädt. */
  tageOhneBuchung: { tage: number; personen: number } | null;
  grenzenOhneGrund: number;
  /** Ohne das Modul Urlaub stehen Sonderurlaubsanträge auf ihrer eigenen Seite. */
  urlaubAn: boolean;
  /**
   * Nur im Überstundenmodell „Tagesgrenze“ (Z-3): die Überstunden des Monats
   * je Person. Dort gehen sie mit dem Lohn hinaus und müssen vom Zeitkonto
   * ab, bevor der Monat zu ist. Sonst `null`.
   */
  ueberstunden?: ReadonlyArray<{ uid: string; name: string; minuten: number; tag: string }> | null;
  companyId: string;
  /** Es wurde am Zeitkonto gebucht — die Seite holt ihre Salden neu, auch wenn das Abschließen danach scheitert. */
  onGebucht: () => void;
  onTage: () => void;
  onGrenzen: () => void;
  onPerson: (uid: string) => void;
  onCancel: () => void;
  onFertig: () => void;
}) {
  const [stand, setStand] = useState<MonatOffen[] | 'laedt' | 'fehler'>('laedt');
  const [versuch, setVersuch] = useState(0);
  useEffect(() => {
    if (!open) return;
    let weg = false;
    setStand('laedt');
    monatStand(monat)
      .then((z) => { if (!weg) setStand(z); })
      .catch(() => { if (!weg) setStand('fehler'); });
    return () => { weg = true; };
  }, [open, monat, versuch]);

  /*
    ÜBERSTUNDEN ALS AUSBEZAHLT BUCHEN: nur mit dem Schalter, nie von selbst.
    Vorbelegt ist je Person, was im Monat noch nicht gebucht ist; jede Zahl
    lässt sich ändern, ein leeres Feld bucht nichts. Die Kennung bleibt je
    Person dieselbe — ein zweiter Versuch bucht nicht doppelt.
  */
  const [auszahlen, setAuszahlen] = useState(false);
  const [vorschlag, setVorschlag] = useState<Array<{ uid: string; name: string; tag: string; id: string; stunden: string }> | 'laedt' | 'fehler'>('laedt');
  const angebot = ueberstunden && ueberstunden.length > 0;
  useEffect(() => {
    if (!open) setAuszahlen(false);
    if (!open || !auszahlen || !ueberstunden) return;
    let weg = false;
    setVorschlag('laedt');
    listZeitkontoBuchungen(companyId, { von: `${monat}-01`, bis: monatsLetzter(`${monat}-01`) })
      .then((z) => {
        if (weg) return;
        setVorschlag(ueberstunden.map((u) => {
          const schon = z.filter((b) => b.userId === u.uid && b.art === 'ausbezahlt').reduce((n, b) => n - b.minuten, 0);
          return { uid: u.uid, name: u.name, tag: u.tag, id: crypto.randomUUID(), min: u.minuten - schon };
        }).filter((u) => u.min > 0).map(({ min, ...u }) => ({ ...u, stunden: zahlAlsText(Math.round((min / 60) * 100) / 100) })));
      })
      .catch(() => { if (!weg) setVorschlag('fehler'); });
    return () => { weg = true; };
    // `ueberstunden` rechnet die Seite bei jedem Zeichnen neu; der Vorschlag gilt vom Einschalten an.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, auszahlen, monat, companyId, versuch]);
  const zuBuchen = Array.isArray(vorschlag) ? vorschlag : [];
  const zahlFalsch = auszahlen && zuBuchen.some((v) => !!leseZahl(v.stunden).fehler);

  const offen = Array.isArray(stand) ? stand : [];
  const arbeitstage = offen.filter((o) => o.art === 'arbeitstag');
  const nichtsOffen = Array.isArray(stand) && offen.length === 0 && tageOhneBuchung?.tage === 0 && grenzenOhneGrund === 0;

  return (
    <ConfirmDialog
      open={open}
      title={`${monatsName} abschließen?`}
      confirmLabel="Abschließen"
      confirmTone="primary"
      message="Danach lässt sich in diesem Monat nichts mehr buchen, ändern oder löschen, auch nicht über Urlaub, Krankmeldung oder Timer. Arbeitszeit geht dann nur noch über einen Korrekturantrag. Der Monat lässt sich mit Grund wieder öffnen."
      gesperrt={auszahlen && (!Array.isArray(vorschlag) || zahlFalsch)}
      onCancel={onCancel}
      onConfirm={async () => {
        if (auszahlen) {
          let rest = zuBuchen;
          try {
            for (const v of zuBuchen) {
              const min = Math.round((leseZahl(v.stunden).wert ?? 0) * 60);
              if (min > 0) {
                await zeitkontoBuchungEintragen({
                  id: v.id, userId: v.uid, tag: v.tag, minuten: -min, art: 'ausbezahlt', vermerk: `Überstunden ${monatsName}`,
                });
              }
              rest = rest.filter((x) => x !== v);
            }
          } catch (e) {
            throw new Error(`${rest[0]?.name}: ${grundAus(e, 'Die Auszahlung konnte nicht gebucht werden.')} Der Monat ist noch offen.`);
          } finally {
            // Was gebucht ist, fällt aus der Liste — auch wenn die nächste Person scheitert.
            if (rest.length < zuBuchen.length) { setVorschlag(rest); onGebucht(); }
          }
        }
        try {
          await monatAbschliessen(monat);
        } catch (e) {
          throw new Error(grundAus(e, 'Der Monat konnte nicht abgeschlossen werden.'));
        }
        onFertig();
      }}
    >
      {stand === 'laedt' ? (
        <SkeletonList rows={2} />
      ) : nichtsOffen ? (
        <p className="text-meta text-ink-muted" role="status">In diesem Monat ist nichts mehr offen.</p>
      ) : (
        <>
          {stand === 'fehler' && <TeilFehler was="Offene Anträge und Arbeitstage" onRetry={() => setVersuch((v) => v + 1)} />}
          <List>
            {!!tageOhneBuchung?.tage && (
              <ListRow
                title={`${tageOhneBuchung.tage} ${tageOhneBuchung.tage === 1 ? 'Tag' : 'Tage'} ohne Buchung`}
                subtitle={`bei ${tageOhneBuchung.personen} ${tageOhneBuchung.personen === 1 ? 'Person' : 'Personen'}`}
                onOeffnen={onTage} pfeil
              />
            )}
            {(Object.keys(ART) as Array<keyof typeof ART>).map((art) => {
              const z = offen.filter((o) => o.art === art);
              if (z.length === 0) return null;
              const anzahl = z.reduce((n, o) => n + o.anzahl, 0);
              const ziel = art === 'korrektur' ? ZIEL.zeit : art === 'freistellung' && !urlaubAn ? ZIEL.sonderurlaub : ZIEL.urlaubsantraege;
              return <ListRow key={art} title={`${anzahl} ${ART[art][anzahl === 1 ? 0 : 1]}`} subtitle={namen(z)} to={ziel} pfeil />;
            })}
            {/* Je Person eine Zeile: buchen kann den Arbeitstag nur sie selbst, das Büro trägt ihn in ihrem Fenster nach. */}
            {arbeitstage.map((o) => (
              <ListRow
                key={o.userId}
                title={o.anzahl === 1 ? '1 Arbeitstag nicht gebucht' : `${o.anzahl} Arbeitstage nicht gebucht`}
                subtitle={`${o.name}, aus Start/Stopp`}
                onOeffnen={() => onPerson(o.userId)} pfeil
              />
            ))}
            {grenzenOhneGrund > 0 && (
              <ListRow
                title={`${grenzenOhneGrund} ${grenzenOhneGrund === 1 ? 'Überschreitung' : 'Überschreitungen'} der Arbeitszeitgrenzen ohne Begründung`}
                onOeffnen={onGrenzen} pfeil
              />
            )}
          </List>
        </>
      )}
      {angebot && (
        <div className="mt-4 flex flex-col gap-3">
          <Schalter id="ma-auszahlen" label="Überstunden des Monats als ausbezahlt buchen" an={auszahlen} onChange={setAuszahlen} />
          {auszahlen && (vorschlag === 'laedt' ? <SkeletonList rows={1} />
            : vorschlag === 'fehler' ? <TeilFehler was="Was schon ausbezahlt ist," onRetry={() => setVersuch((v) => v + 1)} />
              : vorschlag.length === 0 ? <p className="text-meta text-ink-muted" role="status">Alles schon gebucht.</p>
                : (
                  <>
                    <p className="text-meta text-ink-muted">Stunden je Person, sie gehen mit dem Monatsletzten vom Zeitkonto ab. Leer lassen, was im Zeitkonto bleibt.</p>
                    {vorschlag.map((v) => (
                      <ZahlFeld
                        key={v.uid} id={`ma-${v.uid}`} label={v.name} value={v.stunden}
                        onChange={(stunden) => setVorschlag(vorschlag.map((x) => (x.uid === v.uid ? { ...x, stunden } : x)))}
                      />
                    ))}
                  </>
                ))}
        </div>
      )}
    </ConfirmDialog>
  );
}
