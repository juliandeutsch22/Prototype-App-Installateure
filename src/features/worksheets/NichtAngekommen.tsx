import { useEffect, useState } from 'react';
import { useBeiAktualisieren } from '@/lib/aktualisieren';
import { useNavigate } from 'react-router-dom';
import Card from '@/components/Card';
import Angaben, { Nummer } from '@/components/Angaben';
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
  SCHEIN_GESICHERT, alsSchein, ausKlaerfall, enthaeltAlles, erneutSendbar, gesicherteScheine, gesicherterSchein, gesichertEntfernen,
  gesichertPdfVermerken, inhaltAus, unterschriftenAus, type GesicherterSchein,
} from '@/lib/scheinSicherung';
import { klaerfallErledigen, offeneKlaerfaelle, type Klaerfall } from '@/lib/db/pg/scheinKlaerfach';
import { unveraendertErneutSenden } from '@/lib/db/pg/scheinErneut';
import { menge } from '@/lib/menge';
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
 *   UNVERÄNDERT ERNEUT SENDEN (K-7, Kanzlei-Recherche 29.11.2026) — nur
 *   lesend, mit den vorhandenen Unterschriften, und nur, wenn das Gerät beim
 *   Unterschreiben die Prüfsumme festgehalten hat: die Datenbank rechnet nach
 *   und nimmt ihn nur unverändert an (`lib/db/pg/scheinErneut.ts`). Ältere
 *   Sicherungen haben keine (Altdaten) — dann sagt das Fenster, warum es nur
 *   ansehen, PDF und neu unterschreiben gibt.
 *
 * WO ER LIEGT (K-6): zuerst auf dem Gerät, sobald Netz da ist im Klärfach
 * des Betriebs (`lib/db/pg/scheinKlaerfach.ts`). Die Liste zeigt beides: die
 * Kopien auf diesem Gerät und die offenen Fälle, die diese Anmeldung lesen
 * darf — die eigenen, im Büro und in der Führung alle des Betriebs, mit dem
 * Namen, wer ihn gemeldet hat. Ein Fall im Klärfach wird nie gelöscht, nur
 * „als erledigt abgelegt“. Senden und wieder aufnehmen kann nur, wer ihn
 * gemeldet hat: die Vorgänge tragen sein Konto.
 *
 * DIE SCHUTZREGEL DES FACHS: die Kopie auf dem Gerät nur unter der eigenen
 * Anmeldung; beim Abmelden fragt die App nach (`Layout`). „Vom Gerät
 * löschen“ nimmt sie weg — mit Rückfrage, denn danach gibt es die
 * Unterschrift nirgends mehr.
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
  /** Die Fälle aus dem Klärfach, nach Kennung des Falls — für Kopf und Namen, wo die Vorgänge keinen tragen. */
  const [faelle, setFaelle] = useState<Map<string, Klaerfall>>(new Map());
  const [offen, setOffen] = useState<GesicherterSchein | null>(null);
  const [loeschen, setLoeschen] = useState<GesicherterSchein | null>(null);
  const [ablegen, setAblegen] = useState<GesicherterSchein | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  /*
    Gelesen wird vom Gerät und aus dem Klärfach; neu, wenn sich die Sicherung
    ändert (`SCHEIN_GESICHERT`, auch nach dem Hochladen ins Klärfach) und bei
    „jetzt aktualisieren“ — wie jede Liste. Ohne Netz (oder gegen eine
    Datenbank ohne Klärfach) bleibt es bei den Kopien auf dem Gerät. Liegt
    derselbe STAND an beiden Orten, gilt der Fall im Klärfach — eine Kopie,
    die mehr trägt als der Fall (eine Unterschrift vom Gerät, während der Fall
    von einer anderen Person stammt), steht daneben, statt verdeckt zu sein.
  */
  const [runde, setRunde] = useState(0);
  useBeiAktualisieren(() => setRunde((n) => n + 1));
  useEffect(() => {
    let weg = false;
    const laden = () => {
      void Promise.all([
        gesicherteScheine(uid).catch(() => [] as GesicherterSchein[]),
        offeneKlaerfaelle().catch(() => [] as Klaerfall[]),
      ]).then(([amGeraet, ausDemFach]) => {
        if (weg) return;
        setFaelle(new Map(ausDemFach.map((f) => [f.id, f])));
        const imFach = ausDemFach.map(ausKlaerfall);
        setListe([...amGeraet.filter((g) => !imFach.some((f) => f.kennung === g.kennung && enthaeltAlles(f, g))), ...imFach]);
      });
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

  /** Gemeldet von dieser Anmeldung (oder eine Kopie auf diesem Gerät, die gehört ohnehin ihr)? */
  const eigen = (g: GesicherterSchein) => !g.klaerfallId || g.uid === uid;
  /** Kopf aus den Vorgängen, sonst aus dem Fall im Klärfach (dort aus dem Speichern oder dem Schein). */
  const kopfVon = (g: GesicherterSchein) => {
    const k = inhaltAus(g)?.kopf;
    const f = g.klaerfallId ? faelle.get(g.klaerfallId) : undefined;
    return {
      kunde: k?.customerName ?? f?.kundeName ?? undefined,
      baustelle: k?.projectNumber ?? f?.baustelle ?? undefined,
      datum: k?.datum ?? f?.datum ?? undefined,
    };
  };

  /** Nach dem Erledigen: derselbe Stand auch vom Gerät, falls dort noch eine Kopie lag — nie mehr als der Fall trug. */
  async function auchVomGeraet(g: GesicherterSchein) {
    if (!g.klaerfallId) {
      await gesichertEntfernen(g);
      return;
    }
    const kopie = await gesicherterSchein(uid, g.kennung).catch(() => undefined);
    if (kopie && enthaeltAlles(g, kopie)) await gesichertEntfernen(kopie);
  }

  async function erneutSenden(g: GesicherterSchein) {
    setLaeuft(true);
    setFehler(null);
    try {
      const ergebnis = await unveraendertErneutSenden(g);
      // Angekommen schließt die Datenbank den Fall selbst; war er schon da, legt ihn dieser Handgriff ab.
      if (ergebnis === 'schon-da' && g.klaerfallId) await klaerfallErledigen(g.klaerfallId, 'erneut_gesendet');
      await auchVomGeraet(g);
      toast.success(
        ergebnis === 'angekommen'
          ? 'Unverändert erneut gesendet — der Schein ist beim Betrieb angekommen'
          : ergebnis === 'vorgemerkt'
            ? 'Unverändert erneut gesendet — er geht hinaus, sobald Empfang da ist'
            : 'Der Schein war mit genau diesen Unterschriften schon angekommen',
      );
      setOffen(null);
      setRunde((n) => n + 1);
    } catch (err) {
      setFehler(grundAus(err, 'Der Schein ließ sich nicht erneut senden.'));
    } finally {
      setLaeuft(false);
    }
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
      // K-6: erst ein ausgegebener Stand darf nach 30 Tagen von selbst vom Gerät gehen.
      await gesichertPdfVermerken(g).catch(() => undefined);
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
      navigate(`/worksheet?entwurf=${g.kennung}&gesichert=1${g.klaerfallId ? `&fall=${g.klaerfallId}` : ''}`);
    } catch (err) {
      setFehler(grundAus(err, 'Der Entwurf ließ sich nicht wieder aufnehmen.'));
    } finally {
      setLaeuft(false);
    }
  }

  const offenInhalt = offen ? inhaltAus(offen) : undefined;
  const offenUnterschriften = offen ? unterschriftenAus(offen) : {};
  const offenKopf = offen ? kopfVon(offen) : undefined;
  const offenEigen = offen ? eigen(offen) : false;
  const offenPlan = offen ? erneutSendbar(offen) : undefined;
  const offenSendbar = darfSchreiben && offenEigen && offenPlan?.ja === true;

  return (
    <>
      <Card
        title="Nicht angekommen" anzahl={liste.length}
        hint={
          'Diese Handwerksscheine hat der Server nicht angenommen — etwa weil der Entwurf inzwischen im Büro ' +
          'verworfen wurde. Zuerst liegen sie samt Unterschriften auf diesem Gerät, sobald Netz da ist im ' +
          'Klärfach des Betriebs; dort sehen sie auch Buchhaltung und Führung. Ansehen und als PDF ausgeben geht ' +
          'immer. „Unverändert erneut senden“ schickt den Schein genau so, wie er unterschrieben wurde — die ' +
          'Datenbank prüft das an einer Prüfsumme vom Gerät und nimmt ihn nur unverändert an; die Zeit der ' +
          'Unterschrift bleibt, der Eingang wird getrennt vermerkt. „Entwurf wieder aufnehmen“ öffnet den Schein ' +
          'unter seiner bisherigen Kennung (mit seinen Fotos); er wird dann neu unterschrieben. Ist der Schein ' +
          'inzwischen anderswo unterschrieben, wird er nicht überschrieben. Eine Kopie, die nur auf dem Gerät ' +
          'liegt, erinnert ab dem siebten Tag; nach 30 Tagen geht sie nur, wenn sie als PDF ausgegeben wurde.'
        }
        buendig
      >
        <List>
          {liste.map((g) => {
            const kopf = kopfVon(g);
            const von = g.klaerfallId && !eigen(g) && `gemeldet von ${g.gemeldetVonName ?? 'unbekannt'}`;
            return (
              <ListRow
                key={g.schluessel}
                title={kopf.kunde ?? 'Handwerksschein'}
                nummer={kopf.baustelle}
                zustand={<Zustand stand="achtung">Nicht angekommen</Zustand>}
                onOeffnen={() => { setFehler(null); setOffen(g); }}
                ausgewaehlt={offen?.schluessel === g.schluessel}
                subtitle={<Angaben teile={[von, kopf.datum && datumAT(kopf.datum), g.grund]} />}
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
        titel={offenKopf?.kunde ?? 'Handwerksschein'}
      >
        {offen && (
          <div className="space-y-4">
            <div className="space-y-1">
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Zustand stand="achtung">Nicht angekommen</Zustand>
                <span className="text-meta text-ink-muted">
                  {offen.klaerfallId
                    ? `im Klärfach des Betriebs seit ${datumAT(localDateStr(new Date(offen.gesichertAm)))}`
                      + (offenEigen ? '' : ` · gemeldet von ${offen.gemeldetVonName ?? 'unbekannt'}`)
                    : `nur auf diesem Gerät, gesichert am ${datumAT(localDateStr(new Date(offen.gesichertAm)))}`}
                </span>
              </p>
              <p className="text-fliess text-ink">Grund: {offen.grund}</p>
              {offenKopf?.baustelle && (
                <p className="text-meta text-ink-muted">
                  <Angaben teile={['Baustelle', <Nummer>{offenKopf.baustelle}</Nummer>, offenKopf.datum && datumAT(offenKopf.datum)]} />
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
            {offenInhalt?.material && offenInhalt.material.length > 0 && (
              <div>
                <h3 className="section-label">Material</h3>
                <ul className="mt-1 space-y-1">
                  {offenInhalt.material.map((m, i) => (
                    <li key={i} className="text-fliess text-ink">{m.name}, {menge(m.menge, m.einheit)}</li>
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
            {/*
              Warum es kein „unverändert erneut senden“ gibt — nur wo jemand es
              erwarten würde: ein vor Ort unterschriebener eigener Schein.
            */}
            {darfSchreiben && offenEigen && offenPlan && !offenPlan.ja && (offenUnterschriften.monteur || offenUnterschriften.kunde) && (
              <p className="text-meta text-ink-muted">Unverändert erneut senden geht hier nicht. {offenPlan.grund}</p>
            )}
            {fehler && <ErrorState message={fehler} />}
            <Fensteraktionen
              about={`nicht angekommener Schein ${offenKopf?.baustelle ?? ''}`.trim()}
              haupt={darfSchreiben && offenEigen && (offenSendbar
                ? <Button loading={laeuft} onClick={() => void erneutSenden(offen)}>Unverändert erneut senden</Button>
                : <Button loading={laeuft} onClick={() => void wiederAufnehmen(offen)}>Entwurf wieder aufnehmen</Button>)}
              zweit={<Button variant="secondary" loading={laeuft} onClick={() => void pdf(offen)}>PDF laden</Button>}
              weitere={[
                ...(offenSendbar ? [{ label: 'Entwurf wieder aufnehmen', onSelect: () => void wiederAufnehmen(offen) }] : []),
                offen.klaerfallId
                  ? { label: 'Als erledigt ablegen', onSelect: () => { setAblegen(offen); setOffen(null); } }
                  : { label: 'Vom Gerät löschen', danger: true, onSelect: () => { setLoeschen(offen); setOffen(null); } },
              ]}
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

      <ConfirmDialog
        open={!!ablegen}
        title="Als erledigt ablegen?"
        message={
          'Der Fall verschwindet aus „Nicht angekommen“. Gelöscht wird er nicht: er bleibt im Klärfach des ' +
          'Betriebs, mit Zeitpunkt und deinem Namen, samt den Unterschriften. Wer den Stand noch braucht, gibt ' +
          'ihn vorher als PDF aus.'
        }
        confirmLabel="Ablegen"
        onConfirm={async () => {
          const g = ablegen;
          setAblegen(null);
          if (!g?.klaerfallId) return;
          try {
            await klaerfallErledigen(g.klaerfallId, 'abgelegt');
            await auchVomGeraet(g);
            setRunde((n) => n + 1);
          } catch (err) {
            toast.error(grundAus(err, 'Der Fall ließ sich nicht ablegen.'));
          }
        }}
        onCancel={() => setAblegen(null)}
      />
    </>
  );
}
