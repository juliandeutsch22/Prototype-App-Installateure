import type { ReactNode } from 'react';
import Angaben, { Nummer } from '@/components/Angaben';
import { Zustand } from '@/components/Badge';
import Button from '@/components/Button';
import type { WithId } from '@/lib/db/core';
import { menge } from '@/lib/menge';
import { datumAT } from '@/lib/datum';
import { fmtDauer } from '@/lib/time';
import type { WorkSheet } from '@/types';
import Fotostreifen from './Fotostreifen';
import { SCHEIN_STAND } from './scheinStand';

/**
 * Die Einzelheiten eines Scheins im Seitenfenster — dieselben in der
 * Scheinliste und in der Baustellenakte (D2-B9); was man damit tun kann,
 * geben die Seiten als `aktionen` mit.
 */
export default function ScheinEinzelheiten({
  schein: s,
  aktionen,
  onNeuLaden,
}: {
  schein: WithId<WorkSheet>;
  aktionen: ReactNode;
  onNeuLaden: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Zustand stand={SCHEIN_STAND[s.status]}>{s.status}</Zustand>
        </p>
        {/* Je Wert sein Wort (D1-P14) — als Kette aus Datum, Regie, Nummer und Stunden musste man raten, was was ist. */}
        <dl className="beleg-angaben grid grid-cols-2 gap-x-6 gap-y-3 py-2">
          <Angabe wort="Datum"><Nummer>{datumAT(s.datum)}</Nummer></Angabe>
          <Angabe wort="Abrechnung">{s.abrechnung}</Angabe>
          <Angabe wort="Baustelle"><Nummer>{s.projectNumber}</Nummer></Angabe>
          <Angabe wort="Stunden"><Nummer>{fmtDauer(s.zeiten.reduce((n, z) => n + z.minuten, 0))}</Nummer></Angabe>
        </dl>
        {s.unterschriften?.kunde && (
          <p className="text-meta text-ink-muted">Unterschrieben von {s.unterschriften.kunde.name}</p>
        )}
        {s.status === 'Verworfen' && (
          <p className="text-meta text-ink-muted">
            Verworfen{s.verworfenVonName ? ` von ${s.verworfenVonName}` : ''} — nicht
            weiterbearbeitet, nicht gelöscht.
          </p>
        )}
        {s.stornoGrund && (
          <p className="text-meta text-danger">
            Storno: {s.stornoGrund}
            {s.storniertVonName ? ` (${s.storniertVonName})` : ''}
          </p>
        )}
      </div>

      {s.zeiten.length > 0 && (
        <div>
          <h3 className="section-label">Zeiten</h3>
          <ul className="mt-1 space-y-1">
            {s.zeiten.map((z, i) => (
              <li key={i} className="text-fliess text-ink">
                {/* OHNE UHRZEIT KEIN PLATZHALTER (14.11.2026): Zeiten dürfen als
                    reine Dauer erfasst sein; „Max · — · 08:30 Std“ las sich wie
                    ein Anzeigefehler. Dann steht nur die Dauer hinter dem Namen. */}
                <Angaben teile={[
                  `${z.mitarbeiter}${z.helfer ? ' (Helfer)' : ''}`,
                  z.von && z.bis && <Nummer>{z.von}–{z.bis}</Nummer>,
                  <Nummer>{fmtDauer(z.minuten)}</Nummer>,
                  z.taetigkeit,
                ]} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {s.material.length > 0 && (
        <div>
          <h3 className="section-label">Material</h3>
          <ul className="mt-1 space-y-1">
            {s.material.map((m, i) => (
              <li key={i} className="text-fliess text-ink">
                {m.name}, {menge(m.menge, m.einheit)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {s.notizen && (
        <div>
          <h3 className="section-label">Anmerkungen</h3>
          <p className="mt-1 text-fliess text-ink">{s.notizen}</p>
        </div>
      )}
      {/*
        DIE FOTOS werden erst mit dem Fenster geholt — eine Liste, die beim
        Öffnen zwanzig Bilder nachlädt, ist auf einer Baustelle keine Liste mehr.
      */}
      {s.fotos && s.fotos.length > 0 && (
        <div>
          <h3 className="section-label">Fotos ({s.fotos.length})</h3>
          <Fotostreifen fotos={s.fotos} />
        </div>
      )}
      {/*
        DIE PRÜFSUMME — der eigentliche Manipulationsschutz: mit ihr lässt sich
        belegen, dass ein vorgelegtes PDF genau das ist, was unterschrieben
        wurde. Sie entsteht serverseitig kurz NACH dem Unterschreiben, offline
        erst beim Übertragen; statt die Zeile wegzulassen, sagt sie, dass noch
        etwas aussteht. Am Entwurf steht nichts aus — er hat keine (D1-T15).
      */}
      {(s.inhaltHash || s.status === 'Unterschrieben' || s.status === 'Storniert') && <div>
        <h3 className="section-label">Prüfsumme</h3>
        {s.inhaltHash ? (
          <p className="mt-1 break-all font-mono text-xs text-ink-muted">{s.inhaltHash}</p>
        ) : (
          <p className="mt-1 flex flex-wrap items-center gap-2 text-meta text-ink-muted">
            Wird berechnet — bei fehlender Verbindung erst nach der Übertragung.
            <Button variant="ghost" onClick={onNeuLaden}>
              Neu laden
            </Button>
          </p>
        )}
      </div>}

      {aktionen}
    </div>
  );
}

function Angabe({ wort, children }: { wort: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-meta text-ink-muted">{wort}</dt>
      <dd className="mt-0.5 text-fliess text-ink">{children}</dd>
    </div>
  );
}
