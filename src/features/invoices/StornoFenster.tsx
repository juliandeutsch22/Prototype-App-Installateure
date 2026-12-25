import type { Dispatch, SetStateAction } from 'react';
import { cancelInvoice, reactivateInvoice } from '@/lib/db/invoices';
import type { WithId } from '@/lib/db/core';
import type { Company, Invoice } from '@/types';
import ConfirmDialog from '@/components/ConfirmDialog';
import { InputField } from '@/components/Field';
import Hinweiszeile from '@/components/Hinweiszeile';
import { useToast } from '@/components/Toast';
import { euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import KorrekturFenster, { type KorrekturFall } from './KorrekturFenster';
import { offenerRuecklass, ruecklassFaelligAm } from './zahlstand';
import { stornoText, type schlussNachStorno } from './vorrechnungen';

/** Was der Storno an einer Schlussrechnung der Baustelle berührt (Testbericht Runde 6, M7). */
type StornoFolge =
  | { fuer: string; folge: ReturnType<typeof schlussNachStorno<WithId<Invoice>>>; /** Fällig gestellte Deckungsrücklässe, wenn die Schlussrechnung storniert wird (G-3). */ gestellt: WithId<Invoice>[] }
  | { fuer: string; fehler: true };

/**
 * Die Rückfragen rund um den Storno — aufheben, Stornorechnung ausstellen,
 * stornieren, stornieren und neu ausstellen — und die Rechnungskorrektur, aus der
 * Rechnungsansicht herausgelöst (Durchsicht 23.11.2026, L-12). Nur die
 * Darstellung: der Zustand bleibt in `InvoicesView`, weil das Ersetzen das
 * Formular „Neue Rechnung“ füllt und der Storno die offenen Stunden neu lädt.
 */
export default function StornoFenster({
  aufheben,
  setAufheben,
  stornoBeleg,
  setStornoBeleg,
  stornorechnungDrucken,
  toCancel,
  setToCancel,
  cancelNote,
  setCancelNote,
  stornoFolge,
  stornoAbgezogen,
  stornoPrueftNoch,
  setStundenStand,
  ersetzenFrage,
  setErsetzenFrage,
  ersetzenGrund,
  setErsetzenGrund,
  ersetzenVorbereiten,
  korrektur,
  setKorrektur,
  company,
  betriebsSatz,
  praefix,
}: {
  aufheben: WithId<Invoice> | null;
  setAufheben: (inv: null) => void;
  stornoBeleg: WithId<Invoice> | null;
  setStornoBeleg: (inv: null) => void;
  stornorechnungDrucken: (inv: WithId<Invoice>) => Promise<void>;
  toCancel: WithId<Invoice> | null;
  setToCancel: (inv: null) => void;
  cancelNote: string;
  setCancelNote: (grund: string) => void;
  stornoFolge: StornoFolge | null;
  stornoAbgezogen: boolean;
  stornoPrueftNoch: boolean;
  setStundenStand: Dispatch<SetStateAction<number>>;
  ersetzenFrage: WithId<Invoice> | null;
  setErsetzenFrage: (inv: null) => void;
  ersetzenGrund: string;
  setErsetzenGrund: (grund: string) => void;
  ersetzenVorbereiten: (alt: WithId<Invoice>, grund: string) => Promise<void>;
  /** Rechnungskorrektur ausstellen oder aufheben (G-10) — die dritte Art, einen Beleg zu berichtigen, darum hier. */
  korrektur: KorrekturFall | null;
  setKorrektur: (fall: null) => void;
  company: Company | null;
  betriebsSatz: number;
  praefix: string;
}) {
  const toast = useToast();
  /*
    ERST DIE KORREKTUR AUFHEBEN (G-10): der Storno bucht die ganze Rechnung
    zurück; mit der Korrektur daneben wäre die Minderung zweimal abgezogen.
    Die Datenbank weist es ebenso ab (`app.skonto_vor_storno`).
  */
  const korrigiert = (inv: Invoice | null) => (inv && (inv.korrekturBrutto ?? 0) > 0
    ? `Zu ${inv.invoiceNumber} gibt es eine Rechnungskorrektur (${inv.korrekturNummern ?? ''}). Sie zuerst an der Rechnung aufheben, dann stornieren — sonst wäre die Minderung zweimal gebucht.`
    : null);
  const stornoGesperrt = korrigiert(toCancel);
  const ersatzGesperrt = korrigiert(ersetzenFrage);
  const folgeZurKorrektur = korrektur?.art === 'ausstellen' && stornoFolge?.fuer === korrektur.inv.id && 'folge' in stornoFolge
    ? stornoFolge.folge : null;
  /*
    MIT DER SCHLUSSRECHNUNG FÄLLIG GESTELLT (G-3): nach ihrem Storno ist nicht
    mehr abgerechnet, die Deckungsrücklässe blieben aber fällig und wurden
    gemahnt. Genannt werden sie vorher; zurückgenommen wird bewusst, an der
    Teilrechnung — vielleicht folgt die neue Schlussrechnung noch heute.
  */
  const schlussStorno = toCancel?.art === 'schluss' ? toCancel : ersetzenFrage?.art === 'schluss' ? ersetzenFrage : null;
  const gestellt = schlussStorno && stornoFolge?.fuer === schlussStorno.id && 'gestellt' in stornoFolge ? stornoFolge.gestellt : [];
  const gestelltListe = gestellt.map((t) =>
    `${t.invoiceNumber} (${euro(offenerRuecklass(t))}, fällig ${datumAT(ruecklassFaelligAm(t) ?? '')})`).join(', ');
  return (
    <>
      <KorrekturFenster
        fall={korrektur}
        company={company}
        betriebsSatz={betriebsSatz}
        praefix={praefix}
        abgezogenVon={folgeZurKorrektur?.abgezogen ? folgeZurKorrektur.schluss.invoiceNumber : null}
        prueftNoch={korrektur?.art === 'ausstellen' && (korrektur.inv.art === 'anzahlung' || korrektur.inv.art === 'teil') && stornoFolge?.fuer !== korrektur.inv.id}
        onClose={() => setKorrektur(null)}
      />

      <ConfirmDialog
        open={!!aufheben}
        title="Storno aufheben?"
        message={
          aufheben
            ? `${aufheben.invoiceNumber} gilt danach wieder, und ihre Stunden und ihr Material sind wieder verrechnet. Das geht nur heute, am Tag des Stornos.`
            : ''
        }
        confirmLabel="Storno aufheben"
        confirmTone="primary"
        onCancel={() => setAufheben(null)}
        onConfirm={async () => {
          const inv = aufheben;
          setAufheben(null);
          if (!inv) return;
          try {
            await reactivateInvoice(inv);
            toast.success('Storno aufgehoben');
          } catch (err) {
            toast.error(grundAus(err, 'Der Storno konnte nicht aufgehoben werden.'));
          }
        }}
      />

      <ConfirmDialog
        open={!!stornoBeleg}
        title="Stornorechnung ausstellen?"
        message={
          stornoBeleg
            ? `Sie bekommt die nächste Nummer aus dem Rechnungskreis und das heutige Datum. Danach lässt sich der Storno von ${stornoBeleg.invoiceNumber} nicht mehr aufheben.`
            : ''
        }
        confirmLabel="Ausstellen"
        confirmTone="primary"
        onCancel={() => setStornoBeleg(null)}
        onConfirm={async () => {
          if (!stornoBeleg) return;
          await stornorechnungDrucken(stornoBeleg);
          setStornoBeleg(null);
        }}
      />

      <ConfirmDialog
        open={!!toCancel}
        title={stornoAbgezogen || stornoGesperrt ? 'Stornieren nicht möglich' : 'Rechnung stornieren?'}
        message={stornoGesperrt ?? (toCancel && !stornoAbgezogen ? stornoText(toCancel) : '')}
        confirmLabel="Stornieren"
        /*
          GESPERRT, SOLANGE EINE SCHLUSSRECHNUNG SIE ABZIEHT (Testbericht
          Runde 7, R7-G2): der Knopf war aktiv, erst die Datenbank wies ab.
          Bis die Rechnungen der Baustelle da sind, ebenso — sonst ginge der
          Klick schneller als die Prüfung.
        */
        gesperrt={stornoAbgezogen || stornoPrueftNoch || !!stornoGesperrt}
        onCancel={() => setToCancel(null)}
        onConfirm={async () => {
          if (toCancel) {
            /*
              OHNE GRUND KEIN STORNO (Testbericht 30.09.2026, H4). Hier stand
              ein Ersatztext, „Storno ohne Angabe" — er beantwortet bei einer
              Prüfung nicht, warum der Umsatz fehlt. Die Datenbank verlangt
              den Grund ebenso; der Dialog bleibt mit der Meldung offen.
            */
            if (!cancelNote.trim()) {
              throw new Error('Bitte einen Grund angeben — er steht in der Liste, im Ausgangsbuch und im Buchungsstapel.');
            }
            await cancelInvoice(toCancel, cancelNote.trim());
            toast.success('Rechnung storniert');
            // Der Storno gibt die Stunden wieder frei.
            setStundenStand((n) => n + 1);
          }
          setToCancel(null);
        }}
      >
        {toCancel && !stornoGesperrt && stornoFolge?.fuer === toCancel.id && ('fehler' in stornoFolge || stornoFolge.folge) && (
          <div className="mb-3">
            <Hinweiszeile stufe="warn">
              <p>
                {'fehler' in stornoFolge
                  ? toCancel.art === 'schluss'
                    ? 'Ob an Teilrechnungen dieser Baustelle Deckungsrücklässe fällig gestellt sind, ließ sich nicht prüfen. Bitte nach dem Storno an den Teilrechnungen nachsehen.'
                    : 'Ob eine Schlussrechnung dieser Baustelle diese Rechnung abzieht oder berücksichtigt, ließ sich nicht prüfen. Bitte vor dem Storno die Rechnungen der Baustelle ansehen.'
                  : stornoFolge.folge?.abgezogen
                    ? `Die Schlussrechnung ${stornoFolge.folge.schluss.invoiceNumber} zieht ${toCancel.invoiceNumber} ab. Solange der Abzug gilt, lässt sich ${toCancel.invoiceNumber} nicht stornieren — sonst fehlte der Betrag in der Forderung. Zuerst ${stornoFolge.folge.schluss.invoiceNumber} stornieren, dann diese, und die Schlussrechnung neu ausstellen.`
                    : stornoFolge.folge
                      ? `Die Schlussrechnung ${stornoFolge.folge.schluss.invoiceNumber} rechnet nur ab, was nach dieser Teilrechnung kam. Nach dem Storno sind deren Stunden und Scheine wieder offen und gehen auf eine eigene Rechnung — eine zweite Schlussrechnung gibt es nicht. Material, das hier aus dem Lager übernommen wurde, gilt durch den Zeitraum von ${stornoFolge.folge.schluss.invoiceNumber} als abgerechnet und wird nicht mehr vorgeschlagen. Soll alles auf eine Schlussrechnung, zuerst ${stornoFolge.folge.schluss.invoiceNumber} stornieren.`
                      : ''}
              </p>
            </Hinweiszeile>
          </div>
        )}
        {toCancel && !stornoGesperrt && gestellt.length > 0 && (
          <div className="mb-3">
            <Hinweiszeile stufe="warn">
              <p>
                {`Fällig gestellt ${gestellt.length === 1 ? 'ist der Deckungsrücklass' : 'sind die Deckungsrücklässe'} von ${gestelltListe}. Nach dem Storno ist nicht mehr abgerechnet, gemahnt wird trotzdem weiter. Gilt wieder der Tag auf der Teilrechnung, dort „Fälligkeit des Deckungsrücklasses ändern“ wählen und das Datum leeren.`}
              </p>
            </Hinweiszeile>
          </div>
        )}
        {!stornoAbgezogen && !stornoGesperrt && (
          <InputField id="cancelnote" label="Grund (erscheint in der Liste)" required pflicht value={cancelNote}
            onChange={(e) => setCancelNote(e.target.value)} placeholder="z. B. Falscher Kunde" />
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!ersetzenFrage}
        title="Stornieren und neu ausstellen?"
        gesperrt={!!ersatzGesperrt}
        message={ersatzGesperrt ?? (ersetzenFrage
          ? `Die neue Rechnung kommt mit allem aus ${ersetzenFrage.invoiceNumber} vorbelegt — Positionen, Rabatt, Zeitraum und Konditionen lassen sich davor ändern. ${ersetzenFrage.invoiceNumber} wird erst storniert, wenn die neue ausgestellt wird.`
          : '')}
        confirmLabel="Neue Rechnung vorbereiten"
        onCancel={() => setErsetzenFrage(null)}
        onConfirm={async () => {
          if (!ersetzenFrage) return;
          // Ohne Grund kein Storno (H4) — auch nicht in einem Zug.
          if (!ersetzenGrund.trim()) {
            throw new Error('Bitte einen Grund angeben — er steht in der Liste, im Ausgangsbuch und im Buchungsstapel.');
          }
          const alt = ersetzenFrage;
          setErsetzenFrage(null);
          await ersetzenVorbereiten(alt, ersetzenGrund.trim());
        }}
      >
        {!ersatzGesperrt && !toCancel && gestellt.length > 0 && (
          <p className="mb-3 text-fliess text-ink-muted">
            {`Bleibt fällig, weil die neue Schlussrechnung an ihre Stelle tritt: Deckungsrücklass von ${gestelltListe}. Ein anderer Tag lässt sich an der Teilrechnung setzen.`}
          </p>
        )}
        {!ersatzGesperrt && (
          <InputField id="ersetzengrund" label="Grund des Stornos (erscheint in der Liste)" required pflicht value={ersetzenGrund}
            onChange={(e) => setErsetzenGrund(e.target.value)} placeholder="z. B. Falscher Stundensatz" />
        )}
      </ConfirmDialog>
    </>
  );
}
