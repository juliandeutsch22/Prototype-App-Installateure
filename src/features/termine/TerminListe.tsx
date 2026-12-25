import type { ReactNode } from 'react';
import type { AppUser, Termin } from '@/types';
import { AdresseLink } from '@/components/Kontakt';
import { List, ListRow } from '@/components/ListRow';
import Angaben, { Nummer } from '@/components/Angaben';
import { tagKurz } from '@/lib/datum';
import { artName, bezugText, terminZeit } from './terminText';

/**
 * Termine untereinander: Uhrzeit, Art, woran er hängt, wer teilnimmt, die
 * Notiz. Eine Liste für alle Orte — Tag, Tag-Fenster, Akten, Einsatzplan.
 *
 * EIN TERMIN ÖFFNET ÜBERALL GLEICH (Paket 17, D4-B13): die ganze Zeile, mit
 * Pfeil. Vorher in der Woche die Kachel, im Tag-Fenster die Zeile ohne
 * Zeichen, hier Stift und Papierkorb. Ändern und Löschen stehen im Fenster.
 *
 * DIE UHRZEIT IN IHRER SPALTE (D4-P4): „Lieferung (Aviso) · 08:00–10:00“ ließ
 * sich untereinander nicht vergleichen. Nicht in Listen über mehrere Tage:
 * dort steht der Tag vorne, und beides nebeneinander ist am Handy zu breit.
 */
export default function TerminListe({
  termine,
  personen,
  mitDatum = false,
  ohneBezug = false,
  mitAdresse = false,
  onOeffnen,
  zustandVon,
}: {
  termine: Termin[];
  personen: Pick<AppUser, 'uid' | 'name'>[];
  /** In Listen über mehrere Tage steht der Tag vorne. */
  mitDatum?: boolean;
  /** In der Baustellenakte ist die Baustelle klar. */
  ohneBezug?: boolean;
  /** Für den, der hinfährt: die Adresse, antippbar. */
  mitAdresse?: boolean;
  /** Öffnet das Fenster „Termin“; ohne ihn ist die Zeile nur zum Lesen. */
  onOeffnen?: (t: Termin) => void;
  /**
   * Was an diesem Termin fehlt, etwa „niemand dort“ an einer Lieferung: unter
   * der Art, nicht rechts — neben der Zeitspalte blieben der Art am Handy
   * sonst 100 px, und „Lieferung (Aviso)“ brach um.
   */
  zustandVon?: (t: Termin) => ReactNode;
}) {
  const name = (uid: string) => personen.find((p) => p.uid === uid)?.name;
  const mitZeit = !mitDatum && termine.some(terminZeit);
  return (
    <List>
      {termine.map((t) => {
        const namen = t.teilnehmer.map(name).filter(Boolean);
        const bezug = !ohneBezug ? bezugText(t) : '';
        const adresse = mitAdresse && t.ortAdresse;
        const zustand = zustandVon?.(t);
        const unten = !!zustand || !!bezug || !!adresse || namen.length > 0 || !!t.notiz;
        return (
          <ListRow
            key={t.id}
            onOeffnen={onOeffnen && (() => onOeffnen(t))}
            pfeil={!!onOeffnen}
            title={mitZeit ? (
              <span className="termin-titel">
                {/* Das Leerzeichen trennt für Vorlesehilfe und Kopieren; die Breite gibt die Spalte. */}
                <span className="termin-spalte">{terminZeit(t) ? <Nummer>{terminZeit(t)}</Nummer> : 'ganztags'}</span>{' '}
                <span>{artName(t.art)}</span>
              </span>
            ) : (
              <span>
                <Angaben teile={[
                  mitDatum && <span className="nr">{tagKurz(t.datum)}</span>,
                  artName(t.art),
                  terminZeit(t) && <Nummer>{terminZeit(t)}</Nummer>,
                ]} />
              </span>
            )}
            subtitle={
              unten ? (
                <span className={mitZeit ? 'termin-unter' : 'block'}>
                  {zustand && <span className="block">{zustand}</span>}
                  {/* Die Baustellennummer bricht nicht um (E76): am Handy stand „B-“ am Zeilenende und „2026-0147“ darunter. */}
                  {bezug && <span className="block">{t.projectNumber ? <>{t.ortName} <span className="zeile-nr">{t.projectNumber}</span></> : bezug}</span>}
                  {adresse && <AdresseLink adresse={t.ortAdresse} className="relative z-[1] text-fliess" />}
                  {namen.length > 0 && <span className="block">Teilnehmer: {namen.join(', ')}</span>}
                  {t.notiz && <span className="block whitespace-pre-line text-ink">{t.notiz}</span>}
                </span>
              ) : undefined
            }
          />
        );
      })}
    </List>
  );
}
