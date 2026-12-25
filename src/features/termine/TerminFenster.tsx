import { useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import { darfTermineSchreiben } from '@/lib/permissions';
import { terminLoeschen } from '@/lib/db/termine';
import { todayStr } from '@/lib/time';
import type { AppUser, Termin } from '@/types';
import BottomSheet from '@/components/BottomSheet';
import ConfirmDialog from '@/components/ConfirmDialog';
import { AdresseLink } from '@/components/Kontakt';
import { useToast } from '@/components/Toast';
import TerminFormular, { type TerminVorgabe } from './TerminFormular';
import { artName, bezugText, datumKurz, terminKopf, terminZeit } from './terminText';

/**
 * EIN TERMIN IM SEITENFENSTER — „Termin anlegen“, „Termin ändern“ und, wer nur
 * sehen darf, dieselben Angaben als Text. Seit Paket 17 (D4-B13) überall
 * dasselbe: aus dem Raster, dem Tageskopf und dem Monat der Einsatzplanung
 * (Runde 4, Auftrag 4.4) wie aus der Karte „Termine“ in Tag, Baustellen- und
 * Kundenakte. Ein Fenster, ein Schreibweg, ein Löschen mit Rückfrage.
 *
 * WER NUR SEHEN DARF, SIEHT NUR (Auftrag 1.5): ohne Speichern und ohne
 * Löschen. Was jemand sieht, entscheidet wie überall der Zeilenschutz der
 * Datenbank.
 */
export default function TerminFenster({
  open = true,
  termin,
  vorgabe,
  personen,
  onClose,
  onGeaendert,
}: {
  open?: boolean;
  /** Der Termin zum Ändern bzw. Lesen; ohne ihn wird angelegt. */
  termin: Termin | null;
  /** Woran der Termin hängt: der Tag, die Baustelle oder der Kunde. */
  vorgabe: TerminVorgabe;
  personen: AppUser[];
  onClose: () => void;
  /** Gespeichert oder gelöscht — die Seite lädt die Termine neu. */
  onGeaendert: () => void;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const [loeschFrage, setLoeschFrage] = useState(false);
  if (!user) return null;

  const darf = darfTermineSchreiben(user.role);
  const name = (uid: string) => personen.find((p) => p.uid === uid)?.name;

  const loeschen = termin && (
    <ConfirmDialog
      open={loeschFrage}
      title="Termin löschen?"
      message={`${terminKopf(termin)} am ${datumKurz(termin.datum)} wird entfernt.`}
      onCancel={() => setLoeschFrage(false)}
      onConfirm={async () => {
        setLoeschFrage(false);
        try {
          await terminLoeschen(termin.id);
          toast.success('Termin gelöscht');
          onGeaendert();
          onClose();
        } catch {
          toast.error('Der Termin konnte nicht gelöscht werden.');
        }
      }}
    />
  );

  if (darf) {
    return (
      <>
        <TerminFormular
          open={open}
          companyId={user.companyId}
          vorgabe={vorgabe}
          termin={termin ?? undefined}
          personen={personen}
          heute={todayStr()}
          onGespeichert={() => {
            onGeaendert();
            onClose();
          }}
          onSchliessen={onClose}
          // Das Unumkehrbare im ⋯ (U4), nicht als roter Knopf; die Rückfrage folgt.
          weitere={termin ? [{ label: 'Termin löschen', danger: true, onSelect: () => setLoeschFrage(true) }] : []}
        />
        {loeschen}
      </>
    );
  }

  return (
    <BottomSheet open={open} onClose={onClose} label="Termin" auchBreit titel="Termin">
      {termin ? (
        /* LESEANSICHT: dieselben Angaben wie im Formular, als Text. */
        <dl className="termin-lesen">
          <dt className="termin-lesen-name">Art</dt>
          <dd className="termin-lesen-wert">{artName(termin.art)}</dd>
          <dt className="termin-lesen-name">Tag</dt>
          <dd className="termin-lesen-wert">{datumKurz(termin.datum)}</dd>
          <dt className="termin-lesen-name">{termin.art === 'Lieferung' ? 'Zeitfenster' : 'Uhrzeit'}</dt>
          <dd className="termin-lesen-wert">{terminZeit(termin) || 'ganzer Tag, ohne Uhrzeit'}</dd>
          <dt className="termin-lesen-name">Wo</dt>
          <dd className="termin-lesen-wert">
            {bezugText(termin)}
            {termin.ortAdresse && (
              <span className="block">
                <AdresseLink adresse={termin.ortAdresse} className="text-fliess" />
              </span>
            )}
          </dd>
          <dt className="termin-lesen-name">Teilnehmer</dt>
          <dd className="termin-lesen-wert">
            {termin.teilnehmer.map(name).filter(Boolean).join(', ') || 'keine'}
          </dd>
          {termin.notiz && (
            <>
              <dt className="termin-lesen-name">Notiz</dt>
              <dd className="termin-lesen-notiz">{termin.notiz}</dd>
            </>
          )}
        </dl>
      ) : null}
    </BottomSheet>
  );
}
