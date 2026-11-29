import { useEffect, useState } from 'react';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import { useNavigate } from 'react-router-dom';
import Card from '@/components/Card';
import Button from '@/components/Button';
import BottomSheet from '@/components/BottomSheet';
import ConfirmDialog from '@/components/ConfirmDialog';
import Fensteraktionen from '@/components/Fensteraktionen';
import { Zustand } from '@/components/Badge';
import { List, ListRow } from '@/components/ListRow';
import { ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';
import { getWorkSheet, restoreWorkSheetDraft } from '@/lib/db/workSheets';
import {
  SCHEIN_GESICHERT, alsSchein, gesicherteScheine, gesichertEntfernen, inhaltAus, unterschriftenAus, type GesicherterSchein,
} from '@/lib/scheinSicherung';
import { grundAus } from '@/lib/fehlerGrund';
import { datumAT } from '@/lib/datum';
import { fmtDauer, localDateStr } from '@/lib/time';
import type { Company, WorkSheet } from '@/types';
import type { WithId } from '@/lib/db/core';
import { buildWorkSheetPdf, shareOrDownloadPdf } from './worksheetPdf';

/**
 * NICHT ANGEKOMMEN (Durchsicht 23.11.2026, P-1): Handwerksscheine, die der
 * Server endgültig abgelehnt hat — gesichert auf diesem Gerät, samt den
 * Unterschriften, die vor Ort geleistet wurden (`lib/scheinSicherung.ts`).
 *
 * DIE HANDGRIFFE, und warum genau diese:
 *
 *   ANSEHEN — Inhalt, Grund, Unterschriften. Für jeden Fall, auch für die,
 *   in denen der Schein nicht mehr gesendet werden kann (zweiter Ersatz
 *   desselben Stornos, Rolle gewechselt; Prüfbericht 3, 3.3).
 *
 *   ALS PDF AUSGEBEN — als „Kopie vom Gerät“ gekennzeichnet, mit dem Grund.
 *   So lässt sich der Stand jemandem übergeben, der ihn senden kann.
 *
 *   ENTWURF WIEDER AUFNEHMEN — unter der ALTEN Kennung: unter ihr liegen die
 *   schon hochgeladenen Fotos, und ein verworfener Entwurf wird dabei
 *   zurückgeholt. Die Unterschriften gehen nicht mit: die Unterschrift des
 *   Kunden gilt dem Inhalt, den er gesehen hat, zur Gerätezeit der
 *   Unterschrift. Im Formular kann sich der Inhalt ändern — also wird neu
 *   unterschrieben (Prüfbericht 3, 3.3).
 *
 *   NICHT GEBAUT: „unverändert erneut senden“ mit den vorhandenen
 *   Unterschriften. Ob eine so gesendete Unterschrift als Beleg trägt, fragt
 *   K-7 die Kanzlei; bis zur Antwort gilt das nicht als entschieden.
 *
 * DIE SCHUTZREGEL DES FACHS: nur unter der eigenen Anmeldung zu sehen;
 * beim Abmelden fragt die App nach (`Layout`). „Vom Gerät löschen“ nimmt ihn
 * weg — mit Rückfrage, denn danach gibt es die Unterschrift nirgends mehr.
 */
export default function NichtAngekommen({ uid, darfSchreiben, company }: {
  uid: string;
  /** Darf diese Rolle Scheine schreiben? Sonst nur ansehen und PDF (Rolle gewechselt). */
  darfSchreiben: boolean;
  company: Company | null;
}) {
  const toast = useToast();
  const navigate = useNavigate();
  const [liste, setListe] = useState<GesicherterSchein[]>([]);
  const [offen, setOffen] = useState<GesicherterSchein | null>(null);
  const [loeschen, setLoeschen] = useState<GesicherterSchein | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  /*
    Die Liste liegt auf dem Gerät; neu gelesen wird, wenn sich die Sicherung
    ändert (`SCHEIN_GESICHERT`) und bei „jetzt aktualisieren“ — wie jede Liste.
  */
  const [runde, setRunde] = useState(0);
  useBeiAktualisieren(() => setRunde((n) => n + 1));
  useEffect(() => {
    let weg = false;
    const laden = () => {
      void gesicherteScheine(uid)
        .then((l) => { if (!weg) setListe(l); })
        .catch(() => undefined);
    };
    laden();
    window.addEventListener(SCHEIN_GESICHERT, laden);
    return () => {
      weg = true;
      window.removeEventListener(SCHEIN_GESICHERT, laden);
    };
  }, [uid, runde]);

  if (liste.length === 0) return null;

  function zu() {
    setOffen(null);
    setFehler(null);
  }

  /** Der Stand vom Server, wo es ihn gibt — ohne Netz oder ohne Zeile: keiner. */
  async function vomServer(kennung: string): Promise<WithId<WorkSheet> | undefined> {
    try {
      return await getWorkSheet(kennung);
    } catch {
      return undefined;
    }
  }

  async function pdf(g: GesicherterSchein) {
    setLaeuft(true);
    setFehler(null);
    try {
      const schein = alsSchein(g, await vomServer(g.kennung));
      if (!schein) throw new Error('Vom Schein liegt auf diesem Gerät nur die Unterschrift; der übrige Inhalt ließ sich nicht laden.');
      const blob = await buildWorkSheetPdf(schein, {
        name: company?.name ?? 'Installateur',
        addressLine: company?.addressLine,
        contactLine: company?.contactLine,
        logoUrl: company?.logoUrl,
      }, { grund: g.grund });
      const art = await shareOrDownloadPdf(blob, `Handwerksschein_${schein.projectNumber}_${schein.datum}_nicht-angekommen.pdf`);
      toast.success(art === 'geteilt' ? 'Schein geteilt' : 'PDF gespeichert');
    } catch (err) {
      setFehler(grundAus(err, 'Das PDF konnte nicht erzeugt werden.'));
    } finally {
      setLaeuft(false);
    }
  }

  /*
    WIEDER AUFNEHMEN braucht den Stand vom Server: ist der Schein inzwischen
    anderswo unterschrieben oder storniert, wird er nicht überschrieben
    (Grenze E49 — ein eingefrorener Beleg). Ohne Netz lässt sich das nicht
    feststellen; dann wartet der Handgriff auf Empfang.
  */
  async function wiederAufnehmen(g: GesicherterSchein) {
    setLaeuft(true);
    setFehler(null);
    try {
      let server: WithId<WorkSheet> | undefined;
      try {
        server = await getWorkSheet(g.kennung);
      } catch (err) {
        throw new Error(`Ohne Verbindung lässt sich nicht prüfen, wie der Schein auf dem Server steht — bitte mit Empfang noch einmal versuchen. (${grundAus(err, 'kein Netz')})`);
      }
      const inhalt = inhaltAus(g);
      if (server && server.status !== 'Entwurf' && server.status !== 'Verworfen') {
        throw new Error(`Der Schein ist inzwischen ${server.status.toLowerCase()} und wird nicht überschrieben. Der Stand vom Gerät lässt sich ansehen und als PDF ausgeben.`);
      }
      if (!server && inhalt?.kopf?.ersetzt) {
        throw new Error('Dieser Schein sollte einen stornierten ersetzen, für den es inzwischen einen anderen Ersatz gibt. Er lässt sich ansehen und als PDF ausgeben — wieder aufnehmen lässt er sich nicht.');
      }
      if (!server && !(inhalt?.kopf && inhalt.zeiten && inhalt.material)) {
        throw new Error('Vom Schein liegt auf diesem Gerät nur die Unterschrift, auf dem Server gibt es ihn nicht. Er lässt sich nur ansehen.');
      }
      if (server?.status === 'Verworfen') await restoreWorkSheetDraft(g.kennung);
      navigate(`/worksheet?entwurf=${g.kennung}&gesichert=1`);
    } catch (err) {
      setFehler(grundAus(err, 'Der Entwurf ließ sich nicht wieder aufnehmen.'));
    } finally {
      setLaeuft(false);
    }
  }

  const offenInhalt = offen ? inhaltAus(offen) : undefined;
  const offenUnterschriften = offen ? unterschriftenAus(offen) : {};

  return (
    <>
      <Card
        title={`Nicht angekommen (${liste.length})`}
        hint={
          'Diese Handwerksscheine hat der Server nicht angenommen — etwa weil der Entwurf inzwischen im Büro ' +
          'verworfen wurde. Sie liegen samt Unterschriften nur auf diesem Gerät und nur unter deiner Anmeldung. ' +
          'Ansehen und als PDF ausgeben geht immer. „Entwurf wieder aufnehmen“ öffnet den Schein unter seiner ' +
          'bisherigen Kennung (mit seinen Fotos); er wird dann neu unterschrieben, denn die Unterschriften galten ' +
          'dem Inhalt von damals. Ist der Schein inzwischen anderswo unterschrieben, wird er nicht überschrieben.'
        }
        buendig
      >
        <List>
          {liste.map((g) => {
            const inhalt = inhaltAus(g);
            const tag = inhalt?.kopf?.datum;
            return (
              <ListRow
                key={g.schluessel}
                title={inhalt?.kopf?.customerName ?? 'Handwerksschein'}
                nummer={inhalt?.kopf?.projectNumber}
                zustand={<Zustand stand="achtung">Nicht angekommen</Zustand>}
                onOeffnen={() => { setFehler(null); setOffen(g); }}
                ausgewaehlt={offen?.schluessel === g.schluessel}
                subtitle={`${tag ? `${datumAT(tag)} · ` : ''}${g.grund}`}
              />
            );
          })}
        </List>
      </Card>

      <BottomSheet
        open={!!offen}
        onClose={zu}
        label="Nicht angekommener Handwerksschein"
        auchBreit
        titel={offenInhalt?.kopf?.customerName ?? 'Handwerksschein'}
      >
        {offen && (
          <div className="space-y-4">
            <div className="space-y-1">
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Zustand stand="achtung">Nicht angekommen</Zustand>
                <span className="text-meta text-ink-muted">
                  gesichert am {datumAT(localDateStr(new Date(offen.gesichertAm)))}
                </span>
              </p>
              <p className="text-fliess text-ink">Grund: {offen.grund}</p>
              {offenInhalt?.kopf?.projectNumber && (
                <p className="text-meta text-ink-muted">
                  Baustelle <span className="nr">{offenInhalt.kopf.projectNumber}</span>
                  {offenInhalt.kopf.datum ? ` · ${datumAT(offenInhalt.kopf.datum)}` : ''}
                </p>
              )}
              {!offenInhalt?.kopf && (
                <p className="text-meta text-ink-muted">
                  Auf dem Gerät liegt nur die Unterschrift; den übrigen Inhalt kennt der Server (für das PDF wird er geladen).
                </p>
              )}
            </div>
            {offenInhalt?.zeiten && offenInhalt.zeiten.length > 0 && (
              <div>
                <h3 className="section-label">Zeiten</h3>
                <ul className="mt-1 space-y-1">
                  {offenInhalt.zeiten.map((z, i) => (
                    <li key={i} className="text-fliess text-ink">
                      {z.mitarbeiter}{z.helfer ? ' (Helfer)' : ''} · {z.von && z.bis ? `${z.von}–${z.bis} · ` : ''}{fmtDauer(z.minuten)}
                      {z.taetigkeit ? ` · ${z.taetigkeit}` : ''}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {offenInhalt?.material && offenInhalt.material.length > 0 && (
              <div>
                <h3 className="section-label">Material</h3>
                <ul className="mt-1 space-y-1">
                  {offenInhalt.material.map((m, i) => (
                    <li key={i} className="text-fliess text-ink">{m.menge}× {m.name}{m.einheit ? ` ${m.einheit}` : ''}</li>
                  ))}
                </ul>
              </div>
            )}
            {offenInhalt?.kopf?.notizen && (
              <div>
                <h3 className="section-label">Anmerkungen</h3>
                <p className="mt-1 text-fliess text-ink">{offenInhalt.kopf.notizen}</p>
              </div>
            )}
            {(offenUnterschriften.monteur || offenUnterschriften.kunde) && (
              <div>
                <h3 className="section-label">Unterschriften vor Ort</h3>
                <ul className="mt-1 space-y-2">
                  {([['Monteur', offenUnterschriften.monteur], ['Kunde', offenUnterschriften.kunde]] as const).map(([rolle, u]) => u && (
                    <li key={rolle} className="text-fliess text-ink">
                      {u.bild && <img src={u.bild} alt={`Unterschrift ${rolle}: ${u.name}`} className="block h-16 w-auto max-w-full bg-white" />}
                      <span className="block">{rolle}: {u.name} · {new Date(u.geraetZeit).toLocaleString('de-AT')}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {fehler && <ErrorState message={fehler} />}
            <Fensteraktionen
              about={`nicht angekommener Schein ${offenInhalt?.kopf?.projectNumber ?? ''}`.trim()}
              haupt={darfSchreiben && (
                <Button loading={laeuft} onClick={() => void wiederAufnehmen(offen)}>Entwurf wieder aufnehmen</Button>
              )}
              zweit={<Button variant="secondary" loading={laeuft} onClick={() => void pdf(offen)}>PDF</Button>}
              weitere={[{ label: 'Vom Gerät löschen', danger: true, onSelect: () => { setLoeschen(offen); setOffen(null); } }]}
            />
          </div>
        )}
      </BottomSheet>

      <ConfirmDialog
        open={!!loeschen}
        title="Vom Gerät löschen?"
        message={
          'Der Schein ist beim Betrieb nicht angekommen. Nach dem Löschen gibt es diesen Stand — und die ' +
          'Unterschriften darauf — nirgends mehr. Wer ihn noch braucht, gibt ihn vorher als PDF aus.'
        }
        confirmLabel="Löschen"
        onConfirm={async () => {
          if (loeschen) await gesichertEntfernen(loeschen);
          setLoeschen(null);
        }}
        onCancel={() => setLoeschen(null)}
      />
    </>
  );
}
