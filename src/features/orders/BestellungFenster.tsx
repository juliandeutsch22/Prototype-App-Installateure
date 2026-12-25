import { useCallback, useEffect, useState } from 'react';
import type { Company } from '@/types';
import { bestellungLaden, bestellungTerminSetzen, type Bestellung } from '@/lib/db/bestellungen';
import { listBelegVersand, type BelegVersand } from '@/lib/db/belegMail';
import { datumAT, datumAusMs } from '@/lib/datum';
import { menge } from '@/lib/menge';
import { localDateStr } from '@/lib/time';
import { grundAus } from '@/lib/fehlerGrund';
import Angaben, { Nummer } from '@/components/Angaben';
import { Zustand } from '@/components/Badge';
import BottomSheet from '@/components/BottomSheet';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import Fensteraktionen from '@/components/Fensteraktionen';
import { InputField } from '@/components/Field';
import { List, ListRow } from '@/components/ListRow';
import { ErrorState, SkeletonList } from '@/components/States';
import { useToast } from '@/components/Toast';
import BelegMailDialog from '@/features/belegMail/BelegMailDialog';
import { anmerkungText, bestellMail, bestellText, LAGER_KOMMISSION } from './einkauf';
import { belegPdfAngaben, belegZeilen, lieferortText, zeilenStand } from './bestellung';
import { buildBestellungPdf, downloadBestellungPdf } from './bestellungPdf';

/**
 * EINE BESTELLUNG ALS BELEG (M-9): was bestellt wurde, wohin, bis wann, von
 * wem — wie es hinausging. Von hier geht sie per Mail hinaus („Belege per
 * Mail“) oder, wo der Versand nicht eingerichtet ist oder jemand das lieber
 * so macht, über das eigene Mailprogramm. Geliefert und storniert wird je
 * Zeile auf der Einkaufsliste; hier steht der Stand dazu.
 */
export default function BestellungFenster({ id, company, onSchliessen, onGeaendert }: {
  /** `null`: geschlossen. */
  id: string | null;
  company: Company;
  onSchliessen: () => void;
  /** Der Liefertermin gilt auch für die Zeilen der Einkaufsliste. */
  onGeaendert: () => void;
}) {
  const toast = useToast();
  const [b, setB] = useState<Bestellung | null>(null);
  const [versand, setVersand] = useState<BelegVersand[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [senden, setSenden] = useState(false);
  const [termin, setTermin] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  const laden = useCallback(async (kennung: string) => {
    setFehler(null);
    try {
      setB(await bestellungLaden(kennung));
    } catch (e) {
      setFehler(grundAus(e, 'Die Bestellung konnte nicht geladen werden.'));
    }
    // Ohne den Verlauf steht der Beleg trotzdem da.
    setVersand(await listBelegVersand(company.id, 'bestellung', kennung).catch(() => []));
  }, [company.id]);

  useEffect(() => {
    setB(null);
    setVersand([]);
    setSenden(false);
    if (id) void laden(id);
  }, [id, laden]);

  const ganzStorniert = !!b && b.zeilen.every((z) => z.storniert >= z.menge);
  const lieferort = b ? lieferortText(b.lieferort, b.lieferortText) : '';
  const mail = b?.lieferantEmail && !ganzStorniert
    ? bestellMail({
        an: b.lieferantEmail,
        betreff: `Bestellung ${b.nummer} von ${company.name}${b.lieferantKundennummer ? ` · Kd.-Nr. ${b.lieferantKundennummer}` : ''}`,
        text: bestellText({
          company, kundennummer: b.lieferantKundennummer, zeilen: belegZeilen(b.zeilen), datum: datumAusMs(b.bestelltAm),
          besteller: b.bestellerName ?? undefined, nummer: b.nummer, lieferort,
          wunschtermin: b.wunschtermin ? datumAT(b.wunschtermin) : undefined,
        }),
      })
    : null;

  async function pdfLaden() {
    if (!b) return;
    setLaeuft(true);
    try {
      await downloadBestellungPdf({ ...await belegPdfAngaben(company, b), isoDatum: localDateStr(new Date(b.bestelltAm)) });
    } catch (e) {
      toast.error(grundAus(e, 'Das PDF konnte nicht erstellt werden.'));
    } finally {
      setLaeuft(false);
    }
  }

  const angabe = (name: string, wert?: string | null, mono = false) => (wert ? (
    <div className="akten-angabe"><dt>{name}</dt><dd>{mono ? <Nummer>{wert}</Nummer> : wert}</dd></div>
  ) : null);

  return (
    <>
      <BottomSheet
        open={!!id && !senden}
        onClose={onSchliessen}
        label={b ? `Bestellung ${b.nummer}` : 'Bestellung'}
        titel="Bestellung"
        stempel={b?.nummer}
        auchBreit
        breit
      >
        {fehler ? <ErrorState message={fehler} onRetry={id ? () => void laden(id) : undefined} /> : !b ? <SkeletonList rows={4} /> : (
          <>
            <dl className="akten-angaben">
              {angabe('Großhändler', b.lieferantName)}
              {angabe('Kundennummer', b.lieferantKundennummer, true)}
              {angabe('Bestellt am', datumAusMs(b.bestelltAm), true)}
              {angabe('Bestellt von', b.bestellerName)}
              {angabe('Lieferung', lieferort)}
              {angabe('Wunschtermin', b.wunschtermin && datumAT(b.wunschtermin), true)}
              {angabe('Liefertermin', b.bestaetigterTermin && datumAT(b.bestaetigterTermin), true)}
              {angabe('Per Mail', versand[0] && (versand[0].zustand === 'versendet'
                ? `${datumAusMs(versand[0].angefragtAm)} an ${versand[0].an.join(', ')}`
                : 'nicht gesendet'))}
            </dl>
            <h3 className="section-label mb-1">Positionen</h3>
            <List>
              {b.zeilen.map((z) => {
                const s = zeilenStand(z);
                return (
                  <ListRow
                    key={z.id}
                    title={z.bezeichnung}
                    subtitle={(
                      <Angaben teile={[
                        z.artikelnummer && <Nummer key="nr">{z.artikelnummer}</Nummer>,
                        ...z.kommissionen.map((k) => (k === LAGER_KOMMISSION ? k : <Nummer key={k}>{k}</Nummer>)),
                        anmerkungText({ anmerkungen: z.anmerkung ? [z.anmerkung] : [] }),
                        z.storniert > 0 && `storniert ${menge(z.storniert, z.einheit)}${z.stornoGrund ? `: ${z.stornoGrund}` : ''}`,
                      ]} />
                    )}
                    zustand={<Zustand stand={s.stand}>{s.text}</Zustand>}
                    wert={menge(z.menge, z.einheit)}
                  />
                );
              })}
            </List>
            {mail && (
              <p className="mt-4 text-meta text-ink-muted">
                Ohne den Versand aus der App:{' '}
                <a href={mail.href} className="link">im Mailprogramm öffnen</a>
                {mail.gekuerzt && ' — die Liste ist für eine E-Mail zu lang, bitte das PDF anhängen'}.
              </p>
            )}
            <Fensteraktionen
              fest
              about={`Bestellung ${b.nummer}`}
              haupt={!ganzStorniert && <Button onClick={() => setSenden(true)}>Per Mail senden …</Button>}
              zweit={<Button variant="secondary" loading={laeuft} onClick={() => void pdfLaden()}>PDF laden</Button>}
              weitere={b.zeilen.some((z) => z.offen > 0)
                ? [{ label: b.bestaetigterTermin ? 'Liefertermin ändern …' : 'Liefertermin eintragen …', onSelect: () => setTermin(b.bestaetigterTermin ?? '') }]
                : []}
            />
          </>
        )}
      </BottomSheet>

      {b && senden && (
        <BelegMailDialog
          open
          art="bestellung"
          belegId={b.id}
          werte={{
            nummer: b.nummer,
            kunde: b.lieferantName,
            grosshaendler: b.lieferantName,
            kundennummer: b.lieferantKundennummer ?? undefined,
            lieferort,
            wunschtermin: b.wunschtermin ? datumAT(b.wunschtermin) : undefined,
          }}
          kundenEmail={b.lieferantEmail ?? undefined}
          pdfErzeugen={async () => (await buildBestellungPdf(await belegPdfAngaben(company, b))).output('blob')}
          pdfLaden={() => void pdfLaden()}
          onClose={(gesendet) => {
            setSenden(false);
            if (gesendet) void laden(b.id);
          }}
        />
      )}

      <ConfirmDialog
        open={termin !== null}
        title="Liefertermin der Bestellung"
        confirmLabel="Speichern"
        confirmTone="primary"
        message="Er gilt für alles, was von dieser Bestellung noch kommt. Weicht eine Zeile ab, dort „Termin ändern“."
        onCancel={() => setTermin(null)}
        onConfirm={async () => {
          if (!b) return;
          await bestellungTerminSetzen(b.id, termin || null);
          setTermin(null);
          toast.success(termin ? `Liefertermin ${datumAT(termin)} eingetragen` : 'Liefertermin entfernt');
          onGeaendert();
          await laden(b.id);
        }}
      >
        <InputField
          id="bestellung-termin"
          label="Liefertermin (leer lassen, um ihn zu entfernen)"
          type="date"
          value={termin ?? ''}
          onChange={(e) => setTermin(e.target.value)}
        />
      </ConfirmDialog>
    </>
  );
}
