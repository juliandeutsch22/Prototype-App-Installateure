import { useEffect, useState } from 'react';
import Angaben from '@/components/Angaben';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import { InputField } from '@/components/Field';
import { ErrorState, SkeletonList } from '@/components/States';
import { sammelrechnungAuswahl, type SammelBaustelle } from '@/lib/db/invoices';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import { MAX_BAUSTELLEN } from './sammelrechnung';

const zahl = (n: number, eins: string, viele: string) => (n > 0 ? `${n} ${n === 1 ? eins : viele}` : '');

/** Was auf der Baustelle offen ist — oder warum sie nicht dazu kann. */
function sammelAngaben(b: SammelBaustelle): string[] {
  if (b.anzahlung) return [`${b.anzahlung} ist noch nicht abgezogen — sie braucht ihre eigene Schlussrechnung`];
  if (b.verrechnet) return [`schon verrechnet mit ${b.verrechnet}`];
  const offen = [
    b.pauschale ? 'vereinbarter Preis' : '',
    zahl(b.scheine, 'Schein', 'Scheine'), zahl(b.stunden, 'Zeitbuchung', 'Zeitbuchungen'),
    zahl(b.material, 'Materialausgabe', 'Materialausgaben'), zahl(b.wartungen, 'Wartung', 'Wartungen'),
  ].filter(Boolean);
  return [offen.join(', ') || 'nichts offen', b.zuletzt ? `zuletzt ${datumAT(b.zuletzt)}` : ''].filter(Boolean);
}

/**
 * WEITERE BAUSTELLEN AUF DIESELBE RECHNUNG (E-F5). Angeboten wird, was
 * ohnehin an denselben Empfänger geht; ohne Suche, was dort offen ist. Was
 * nicht geht, steht mit seinem Grund dabei, statt still zu fehlen.
 */
export default function SammelAuswahlFenster({ open, empfaenger, empfaengerName, ohne, anfang, gewaehlt, onUebernehmen, onClose }: {
  open: boolean;
  empfaenger: string;
  empfaengerName: string;
  /** Die Baustelle der Rechnung — sie steht schon darauf. */
  ohne: string;
  /** Die Baustellen mit offener Leistung, geladen vor dem Öffnen: das Fenster kommt fertig und wächst nicht nach. */
  anfang: readonly SammelBaustelle[];
  gewaehlt: readonly SammelBaustelle[];
  onUebernehmen: (liste: SammelBaustelle[]) => void;
  onClose: () => void;
}) {
  const [wahl, setWahl] = useState<SammelBaustelle[]>([]);
  const [suche, setSuche] = useState('');
  const [antwort, setAntwort] = useState<{ fuer: string; liste: SammelBaustelle[] } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [versuch, setVersuch] = useState(0);
  useEffect(() => {
    if (!open) return;
    setWahl([...gewaehlt]);
    setSuche('');
    setAntwort(null);
    setFehler(null);
    // Nur beim Öffnen: die Auswahl im Fenster gehört bis „Übernehmen“ dem Fenster.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const wort = suche.trim();
  useEffect(() => {
    if (!open || !wort) return;
    let weg = false;
    setFehler(null);
    // Kurz warten: nicht bei jedem Tastendruck eine Abfrage.
    const t = setTimeout(() => {
      sammelrechnungAuswahl(empfaenger, wort)
        .then((liste) => { if (!weg) setAntwort({ fuer: wort, liste }); })
        .catch((e: unknown) => { if (!weg) setFehler(grundAus(e, 'Die Baustellen konnten nicht geladen werden.')); });
    }, 300);
    return () => { weg = true; clearTimeout(t); };
  }, [open, empfaenger, wort, versuch]);

  const da = new Set(wahl.map((b) => b.projectNumber));
  // Beim Weitertippen bleibt stehen, was da ist, bis die neue Antwort kommt.
  const treffer = (wort ? antwort?.liste ?? [] : anfang).filter((b) => b.projectNumber !== ohne);
  // Gewählte, die die Suche gerade nicht zeigt, bleiben sichtbar — sonst übernähme man, was man nicht sieht.
  const zeigen = [...wahl.filter((b) => !treffer.some((t) => t.projectNumber === b.projectNumber)), ...treffer];
  const moeglich = treffer.filter((b) => b.offen && !b.anzahlung && !b.verrechnet && !da.has(b.projectNumber));
  // Die Baustelle der Rechnung zählt mit. Hier gesagt, nicht erst nach dem Zusammenstellen.
  const frei = MAX_BAUSTELLEN - 1 - wahl.length;
  const umschalten = (b: SammelBaustelle) =>
    setWahl((alt) => (alt.some((x) => x.projectNumber === b.projectNumber) ? alt.filter((x) => x.projectNumber !== b.projectNumber) : [...alt, b]));

  return (
    <ConfirmDialog
      open={open}
      title="Weitere Baustellen"
      message={`Auf eine Rechnung kommen nur Baustellen, deren Rechnungen an ${empfaengerName} gehen.`}
      confirmLabel={wahl.length > 0 ? `Übernehmen (${wahl.length})` : 'Übernehmen'}
      confirmTone="primary"
      gesperrt={frei < 0}
      onCancel={onClose}
      onConfirm={() => { onUebernehmen(wahl); onClose(); }}
    >
      <div className="space-y-3">
        <InputField id="sammel-suche" label="Baustelle suchen" type="search" tastatur="suche" autoComplete="off"
          placeholder="Nummer, Kunde, Bezeichnung oder Anschrift" value={suche} onChange={(e) => setSuche(e.target.value)} />
        {fehler && wort ? (
          <ErrorState message={fehler} onRetry={() => setVersuch((n) => n + 1)} />
        ) : wort && !antwort ? (
          <SkeletonList rows={3} />
        ) : zeigen.length === 0 ? (
          <p className="text-meta text-ink-muted" role="status">
            {wort ? 'Keine Baustelle dieses Empfängers passt dazu.' : 'Auf keiner anderen Baustelle dieses Empfängers ist etwas offen.'}
          </p>
        ) : (
          <>
            <ul className="divide-y divide-line">
              {zeigen.map((b) => {
                const gesperrt = !!b.anzahlung || !!b.verrechnet;
                return (
                  <li key={b.projectNumber}>
                    <label htmlFor={`sammel-${b.projectNumber}`} className={`flex min-h-touch items-center gap-3 py-2 text-fliess text-ink ${gesperrt ? '' : 'cursor-pointer'}`}>
                      <input id={`sammel-${b.projectNumber}`} type="checkbox" className="checkbox" checked={da.has(b.projectNumber)}
                        disabled={gesperrt} onChange={() => umschalten(b)} />
                      <span className="min-w-0">
                        <span className="block">
                          <span className="nr">{b.projectNumber}</span>
                          {[b.bezeichnung, b.customerName].filter(Boolean).map((t) => ` · ${t}`).join('')}
                        </span>
                        <span className="block text-meta text-ink-muted"><Angaben teile={[b.address, ...sammelAngaben(b)]} /></span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            {frei > 0 && moeglich.length > 1 && (
              <Button variant="secondary" groesse="klein" onClick={() => setWahl((alt) => [...alt, ...moeglich.slice(0, frei)])}>
                {moeglich.length > frei ? `Die ersten ${frei} offenen wählen` : `Alle ${moeglich.length} offenen wählen`}
              </Button>
            )}
            {frei <= 0 && <p className="text-meta text-ink-muted" role="status">Eine Sammelrechnung fasst höchstens {MAX_BAUSTELLEN} Baustellen.</p>}
          </>
        )}
      </div>
    </ConfirmDialog>
  );
}
