import { useState, useEffect, useRef } from 'react';
import type { AppUser } from '@/types';
import Button from '@/components/Button';
import { InputField, FormGrid } from '@/components/Field';
import { localDateStr } from '@/lib/time';
import { grundAus } from '@/lib/fehlerGrund';
import { useFokusFalle } from '@/components/fokusFalle';
import { useHintergrundSperre } from '@/components/hintergrundSperre';

interface Props {
  user: AppUser;
  /** Vorbelegung: der aktuell gewählte Monat der Übersicht. */
  year: number;
  month: number;
  onClose: () => void;
  onExportPdf: (from: string, to: string) => Promise<void> | void;
  onExportProjectCsv: (from: string, to: string) => Promise<void> | void;
}

/**
 * Zeitraum-Auswahl für die Mitarbeiter-Exporte (Legacy:8195-8242). Der
 * Stundennachweis geht an die Lohnverrechnung und braucht deshalb einen frei
 * wählbaren Zeitraum statt nur den Monatsfilter. Für Kunden ist er nicht
 * gedacht (Z8): er zeigt auch Krankenstand und andere Kunden — der Dialog
 * verweist auf den Nachweis der Baustelle (F12).
 */
export default function ExportDialog({
  user,
  year,
  month,
  onClose,
  onExportPdf,
  onExportProjectCsv,
}: Props) {
  const [from, setFrom] = useState(() => localDateStr(new Date(year, month, 1)));
  const [to, setTo] = useState(() => localDateStr(new Date(year, month + 1, 0)));
  const [busy, setBusy] = useState<'pdf' | 'csv' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  // Modal heisst: der Fokus kommt herein, bleibt drin und geht beim
  // Schliessen an den Auslöser zurück (Prüflauf 25.09.2026, P4-05).
  useFokusFalle(dialog, true, { hineinHolen: 'behaelter', zurueckGeben: true });
  // Die Seite dahinter steht still, solange der Dialog offen ist.
  useHintergrundSperre(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const invalid = !from || !to || from > to;

  async function run(kind: 'pdf' | 'csv') {
    if (invalid) {
      setMessage('Bitte einen gültigen Zeitraum wählen (Von ≤ Bis).');
      return;
    }
    setMessage(null);
    setBusy(kind);
    try {
      if (kind === 'pdf') await onExportPdf(from, to);
      else await onExportProjectCsv(from, to);
      onClose();
    } catch (e) {
      setMessage(grundAus(e, 'Der Export ist fehlgeschlagen.'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      ref={dialog}
      className="schleier-dialog lot-overlay focus-visible:outline-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-title"
      tabIndex={-1}
      onClick={onClose}
    >
      <div
        className="dialog max-h-[92vh] overflow-y-auto overscroll-contain"
        data-lot-inhalt=""
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="export-title" className="titel-karte">
          Bericht exportieren
        </h2>
        <p className="mt-1 text-meta text-ink-muted">{user.name}</p>
        <p className="mt-1 text-meta text-ink-muted">
          Für die Lohnverrechnung — mit allen Buchungen der Person. Für einen Kunden: „Stundennachweis“ im ⋯
          der Baustellen- oder Kundenakte.
        </p>

        <div className="mt-4">
          <FormGrid>
            <InputField
              id="export-from"
              label="Von"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
            <InputField
              id="export-to"
              label="Bis"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </FormGrid>
          {invalid && (
            <p className="mt-2 text-meta font-normal text-danger" role="alert">
              Bitte einen gültigen Zeitraum wählen (Von ≤ Bis).
            </p>
          )}
        </div>

        <div className="mt-4 flex flex-col gap-2">
          <Button
            variant="primary"
            className="w-full justify-center"
            loading={busy === 'pdf'}
            disabled={invalid || busy !== null}
            onClick={() => void run('pdf')}
          >
            Stundennachweis (PDF)
          </Button>
          {/*
            EINE HAUPTAKTION (V10, 14.11.2026): ohne `variant` war auch die
            CSV gefüllt — zwei Akzentknöpfe untereinander, keiner war
            erkennbar der nächste Schritt. Der Stundennachweis ist es.
          */}
          <Button
            variant="secondary"
            className="w-full justify-center"
            loading={busy === 'csv'}
            disabled={invalid || busy !== null}
            onClick={() => void run('csv')}
          >
            Projektauswertung (CSV)
          </Button>
        </div>

        {message && (
          <p className="mt-3 text-center text-meta text-danger" role="alert">
            {message}
          </p>
        )}

        <Button variant="ghost" className="mt-3 w-full justify-center" onClick={onClose}>
          Schließen
        </Button>
      </div>
    </div>
  );
}
