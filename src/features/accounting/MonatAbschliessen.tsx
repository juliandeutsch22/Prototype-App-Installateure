import { useEffect, useState } from 'react';
import ConfirmDialog from '@/components/ConfirmDialog';
import { List, ListRow } from '@/components/ListRow';
import { SkeletonList, TeilFehler } from '@/components/States';
import { monatAbschliessen, monatStand, type MonatOffen } from '@/lib/db/zeitkonto';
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
  open, monat, monatsName, tageOhneBuchung, grenzenOhneGrund, urlaubAn, onTage, onGrenzen, onPerson, onCancel, onFertig,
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
      onCancel={onCancel}
      onConfirm={async () => {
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
    </ConfirmDialog>
  );
}
