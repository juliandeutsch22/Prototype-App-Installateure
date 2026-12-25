import { useEffect, useState } from 'react';
import Button from '@/components/Button';
import Angaben from '@/components/Angaben';
import ConfirmDialog from '@/components/ConfirmDialog';
import Fensteraktionen from '@/components/Fensteraktionen';
import Hinweiszeile from '@/components/Hinweiszeile';
import { InputField } from '@/components/Field';
import { ErrorState, SkeletonList } from '@/components/States';
import { LotVerlauf } from '@/components/LotBausteine';
import { datumAusMs } from '@/lib/datum';
import {
  betriebAktivieren, betriebDeaktivieren, betriebLoeschen, betriebProtokoll, betriebUebergabe,
  loeschungAbbrechen, loeschungPlanen, testbetriebSetzen,
  type BetriebProtokollEintrag, type PlattformBetrieb, type Uebergabe,
} from '@/lib/db/plattform';
import { grundAus } from '@/lib/fehlerGrund';

/**
 * EINEN BETRIEB DEAKTIVIEREN UND LÖSCHEN (Nachtest 01.10.2026, Paket D).
 *
 * Die Schritte stehen in der Reihenfolge, in der sie gelten, und nur der
 * jeweils nächste ist zu drücken: aktiv → deaktiviert → Übergabe → Löschung
 * geplant → nach der Frist löschen. Jeder Schritt braucht einen Grund; er
 * steht im Protokoll der Plattform. Was erlaubt ist, entscheidet die
 * Datenbank — diese Maske zeigt nur den Weg und reicht ihre Gründe weiter.
 */

const AKTION: Record<BetriebProtokollEintrag['aktion'], string> = {
  deaktiviert: 'Deaktiviert',
  aktiviert: 'Wieder aktiviert',
  testbetrieb: 'Testbetrieb geändert',
  export: 'Übergabe erstellt',
  loeschung_geplant: 'Löschung geplant',
  loeschung_abgebrochen: 'Löschung abgebrochen',
  geloescht: 'Gelöscht',
};

const zeit = (iso: string) =>
  new Date(iso).toLocaleString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function BetriebVerwalten({
  betrieb, geaendert, notzugangOeffnen, onGeloescht,
}: {
  betrieb: PlattformBetrieb;
  notzugangOeffnen?: () => void;
  onGeloescht?: (meldung: string) => void;
  /** Nach jedem Schritt: die Liste neu laden. */
  geaendert: () => Promise<void> | void;
}) {
  const k = betrieb.kennung;
  const [grund, setGrund] = useState('');
  const [tage, setTage] = useState(betrieb.testbetrieb ? '0' : '30');
  const [bestaetigung, setBestaetigung] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [deaktivierenFragen, setDeaktivierenFragen] = useState(false);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [uebergabe, setUebergabe] = useState<Uebergabe | null>(null);
  const [protokoll, setProtokoll] = useState<BetriebProtokollEintrag[] | null>(null);

  async function protokollLaden() {
    try {
      setProtokoll(await betriebProtokoll(k, 10));
    } catch {
      setProtokoll([]);
    }
  }
  useEffect(() => {
    void protokollLaden();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k]);

  useEffect(() => {
    setTage(betrieb.testbetrieb ? '0' : '30');
  }, [betrieb.testbetrieb]);

  /*
    DIE FRIST LÄUFT AUCH OHNE NEULADEN AB (Runde 3, G12). Bei einer Frist
    von 0 Tagen setzt die Datenbank den Zeitpunkt auf „jetzt“ — nach der Uhr
    des Servers. Geht die Uhr des Geräts ein paar Sekunden nach, stand danach
    „Vor Ablauf der Frist …“, bis jemand neu lud. Jetzt zeichnet die Maske
    sich zum Ablauf selbst neu.
  */
  const [, setUhr] = useState(0);
  const geplantAb = betrieb.loeschungGeplantFuer ? new Date(betrieb.loeschungGeplantFuer).getTime() : null;
  useEffect(() => {
    if (geplantAb === null) return;
    const rest = geplantAb - Date.now();
    if (rest < 0) return;
    // Höchstens einen Tag warten: längere Zeitgeber laufen in Browsern über.
    const t = setTimeout(() => setUhr((n) => n + 1), Math.min(rest + 250, 86_400_000));
    return () => clearTimeout(t);
  });

  async function schritt(tun: () => Promise<string | void>) {
    setFehler(null);
    setMeldung(null);
    setLaeuft(true);
    try {
      const text = await tun();
      if (text) setMeldung(text);
      setGrund('');
      setBestaetigung('');
      await geaendert();
      await protokollLaden();
    } catch (e) {
      setFehler(grundAus(e, 'Das ging nicht.'));
    } finally {
      setLaeuft(false);
    }
  }

  const ohneGrund = grund.trim() === '';
  const deaktiviert = !!betrieb.deaktiviertAm;
  const geplant = betrieb.loeschungGeplantFuer;
  const fristUm = !!geplant && new Date(geplant).getTime() <= Date.now();
  const exportFehlt = !betrieb.testbetrieb && !betrieb.exportAm;

  return (
    // Ohne eigenen Rahmen: die Schritte stehen seit dem Umbau auf „Lot“ im Seitenfenster.
    <div className="plattform-verwaltung space-y-3" aria-label={`${betrieb.name} verwalten`}>
      <p className="text-fliess text-ink">
        {deaktiviert ? (
          <>
            <strong>Deaktiviert</strong> seit {zeit(betrieb.deaktiviertAm!)}
            {betrieb.deaktiviertGrund ? ` — ${betrieb.deaktiviertGrund}` : ''}. Kein Konto meldet sich an,
            Push und Nachtlauf ruhen, die Daten sind unverändert.
          </>
        ) : (
          <strong>Aktiv{betrieb.testbetrieb && '.'}</strong>
        )}
        {betrieb.testbetrieb && ' Als Testbetrieb gekennzeichnet: löschbar ohne Übergabe und ohne Frist.'}
      </p>
      {/* Stand vorher in jeder Zeile der Liste (D4-T17); gebraucht wird es hier. */}
      <p className="text-meta text-ink-muted">
        <Angaben teile={[
          `angelegt am ${datumAusMs(Date.parse(betrieb.angelegtAm))}`,
          `${betrieb.leitungskonten} ${betrieb.leitungskonten === 1 ? 'Leitungskonto' : 'Leitungskonten'}${betrieb.leitungskonten > 0 ? `, ${betrieb.leitungMitMail} mit E-Mail` : ''}`,
        ]} />
      </p>

      {notzugangOeffnen && <Button variant="ghost" onClick={notzugangOeffnen}>Notzugang öffnen</Button>}
      {deaktiviert && (
        <ol className="plattform-lebenszyklus" aria-label="Schritte bis zur Löschung">
          <li>Deaktiviert</li>
          <li aria-current={exportFehlt ? 'step' : undefined}>Übergabe{betrieb.testbetrieb && <span>Nicht erforderlich</span>}</li>
          <li aria-current={!exportFehlt && (!geplant || !fristUm) ? 'step' : undefined}>Frist<span>{betrieb.testbetrieb ? 'Ab 0 Tagen' : geplant ? zeit(geplant) : 'Mindestens 7 Tage'}</span></li>
          <li aria-current={fristUm ? 'step' : undefined}>Löschen<span>{fristUm ? 'Möglich' : 'Noch gesperrt'}</span></li>
        </ol>
      )}
      {geplant && <p className="text-meta text-ink-muted">Wieder aktivieren bricht die geplante Löschung ab.</p>}
      <InputField
        id={`grund-${k}`}
        label="Grund (steht im Protokoll)"
        value={grund}
        onChange={(e) => setGrund(e.target.value)}
        placeholder="z. B. Kündigung zum 31.10., Antrag vom 01.10."
      />

      {/*
        DER ABSCHLUSS NACH DER REGEL DER FENSTER (D4-B8): das Seltene links, die
        Hauptaktion rechts — beide unter dem Grund, den jeder Schritt braucht.
        „Deaktivieren“ bleibt ein Knopf und wandert nicht ins ⋯ (E-B20).
      */}
      <Fensteraktionen
        about={betrieb.name}
        haupt={!deaktiviert ? (
          <Button
            variant="secondary"
            groesse="klein"
            disabled={laeuft || ohneGrund}
            onClick={() => setDeaktivierenFragen(true)}
          >
            Deaktivieren
          </Button>
        ) : (
          <Button
            variant="secondary"
            groesse="klein"
            disabled={laeuft || ohneGrund}
            onClick={() => void schritt(async () => {
              await betriebAktivieren(k, grund.trim());
              return geplant
                ? 'Wieder aktiv. Die geplante Löschung ist damit abgebrochen.'
                : 'Wieder aktiv. Wer in der Belegschaft aktiv ist, meldet sich wieder an.';
            })}
          >
            Wieder aktivieren
          </Button>
        )}
        /*
          NACHTRÄGLICH NUR OHNE ECHTE DATEN (Runde 3, H1): ein Testbetrieb ist
          ohne Übergabe und Frist löschbar. Die Datenbank weist es ab; die
          Maske bietet es dann gar nicht erst an. „Kein Testbetrieb“ geht
          immer.
        */
        zweit={(betrieb.testbetrieb || !betrieb.echteDaten) && (
          <Button
            variant="ghost"
            groesse="klein"
            disabled={laeuft || ohneGrund}
            onClick={() => void schritt(async () => {
              await testbetriebSetzen(k, !betrieb.testbetrieb, grund.trim());
              return betrieb.testbetrieb && geplant
                ? 'Kein Testbetrieb mehr. Die geplante Löschung ist abgebrochen — sie braucht jetzt Übergabe und Frist.'
                : undefined;
            })}
          >
            {betrieb.testbetrieb ? 'Kein Testbetrieb' : 'Als Testbetrieb kennzeichnen'}
          </Button>
        )}
      />
      {/* Die Folgen stehen dort, wo sie entscheiden: in der Rückfrage, nicht als Absatz über jedem aktiven Betrieb (D4-T17). */}
      <ConfirmDialog
        open={deaktivierenFragen}
        title={`${betrieb.name} deaktivieren?`}
        message="Alle Konten sind sofort gesperrt, offene Sitzungen enden. Push und Nachtlauf ruhen, die Daten bleiben unverändert. Jederzeit rückgängig."
        confirmLabel="Betrieb deaktivieren"
        confirmTone="primary"
        onCancel={() => setDeaktivierenFragen(false)}
        onConfirm={async () => {
          setDeaktivierenFragen(false);
          await schritt(async () => {
            await betriebDeaktivieren(k, grund.trim());
            return 'Deaktiviert. Alle Konten sind gesperrt, offene Sitzungen beendet.';
          });
        }}
      />
      {/* Runde 3, G13: gesperrte Knöpfe sagen, was fehlt. */}
      {ohneGrund && (
        <p className="text-meta text-ink-muted">Für jeden Schritt zuerst oben einen Grund eintragen.</p>
      )}
      {!betrieb.testbetrieb && betrieb.echteDaten && (
        <p className="text-meta text-ink-muted">
          Kein Testbetrieb: {betrieb.echteDaten}. Gelöscht wird er nur mit Übergabe und Frist.
        </p>
      )}

      {deaktiviert && (
        <div className="space-y-2 border-t border-line pt-3">
          <p className="text-meta font-normal text-ink">Übergabe</p>
          <p className="text-meta text-ink-muted">
            Alle Tabellen als ein Stand (bei großen Betrieben in mehreren Teilen) und ein Verzeichnis aller Scheinfotos und Baustellendokumente,
            je mit Link, eine Woche gültig — für den Betrieb vor der Löschung. Belege als PDF erzeugt
            die App im Browser; der Stand enthält ihre Daten vollständig.
            {betrieb.exportAm ? ` Zuletzt erstellt am ${zeit(betrieb.exportAm)}.` : ''}
          </p>
          <Button
            variant="secondary"
            groesse="klein"
            disabled={laeuft || ohneGrund}
            onClick={() => void schritt(async () => {
              const u = await betriebUebergabe(k, grund.trim());
              setUebergabe(u);
              return `Übergabe erstellt: ${u.zeilen} Zeilen, ${u.dateien} Dateien.`;
            })}
          >
            Übergabe erstellen
          </Button>
          {uebergabe && (
            <ul className="space-y-1 text-fliess">
              {(uebergabe.datenLinks?.length ?? 0) > 1
                ? uebergabe.datenLinks!.map((link, i, alle) => link && (
                  <li key={link}>
                    <a className="link" href={link} target="_blank" rel="noreferrer">
                      Daten (JSON-Zeilen), Teil {i + 1} von {alle.length}
                    </a>
                  </li>
                ))
                : uebergabe.datenLink && (
                  <li><a className="link" href={uebergabe.datenLink} target="_blank" rel="noreferrer">Daten (JSON-Zeilen)</a></li>
                )}
              {uebergabe.dateienLink && (
                <li><a className="link" href={uebergabe.dateienLink} target="_blank" rel="noreferrer">Verzeichnis der Dateien</a></li>
              )}
              <li className="text-ink-muted">Gültig bis {zeit(uebergabe.gueltigBis)}.</li>
            </ul>
          )}
        </div>
      )}

      {deaktiviert && (
        <div className="space-y-2 border-t border-line pt-3">
          <p className="text-meta font-normal text-ink">Löschen</p>
          {!geplant ? (
            <>
              <p className="text-meta text-ink-muted">
                Nie sofort: zuerst mit Frist planen (vorgeschlagen 30 Tage, mindestens 7; ein Testbetrieb
                ab sofort). Bis dahin lässt sich alles abbrechen.
                {exportFehlt && ' Vorher braucht der Betrieb seine Übergabe.'}
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <InputField
                  id={`tage-${k}`}
                  label="Frist"
                  einheit="Tage"
                  type="number"
                  inputMode="numeric"
                  min={betrieb.testbetrieb ? 0 : 7}
                  max={365}
                  value={tage}
                  onChange={(e) => setTage(e.target.value)}
                  className="w-32"
                />
                <Button
                  variant="secondary"
                  groesse="klein"
                  disabled={laeuft || ohneGrund || exportFehlt || tage.trim() === ''}
                  onClick={() => void schritt(async () => {
                    const ab = await loeschungPlanen(k, grund.trim(), Number(tage));
                    return `Löschung geplant — ausführbar ab ${zeit(ab)}.`;
                  })}
                >
                  Löschung planen
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-fliess text-ink">
                Löschung geplant — ausführbar ab <strong>{zeit(geplant)}</strong>.
              </p>
              <Button
                variant="ghost"
                groesse="klein"
                disabled={laeuft || ohneGrund}
                onClick={() => void schritt(async () => {
                  await loeschungAbbrechen(k, grund.trim());
                  return 'Löschung abgebrochen. Der Betrieb bleibt deaktiviert.';
                })}
              >
                Löschung abbrechen
              </Button>
              {fristUm ? (
                <div className="space-y-2">
                  <Hinweiszeile stufe="warn">
                    <p>
                      Endgültig: alle Daten, Dateien, Anmeldekonten und Push-Geräte dieses Betriebs werden
                      gelöscht. Es bleibt ein Löschprotokoll ohne Inhalte; die Kennung „{k}“ wird nie
                      wieder vergeben. Ältere Stände in der Sicherung außer Haus laufen über deren
                      Ablaufregel aus.
                    </p>
                  </Hinweiszeile>
                  <InputField
                    id={`bestaetigung-${k}`}
                    label={`Zur Bestätigung die Kennung eintippen: ${k}`}
                    autoComplete="off"
                    value={bestaetigung}
                    onChange={(e) => setBestaetigung(e.target.value)}
                  />
                  <Button
                    variant="danger"
                    groesse="klein"
                    disabled={laeuft || ohneGrund || bestaetigung.trim() !== k}
                    onClick={() => void schritt(async () => {
                      const r = await betriebLoeschen(k, bestaetigung, grund.trim());
                      const ergebnis = r.kontenOffen.length
                        ? `Gelöscht: ${r.zeilen} Zeilen, ${r.dateien} Dateien. ${r.kontenOffen.length} ${r.kontenOffen.length === 1 ? 'Anmeldekonto ließ' : 'Anmeldekonten ließen'} sich nicht entfernen, gesperrt und ohne Betrieb. Unter „Löschprotokoll“ lässt sich das fortsetzen.`
                        : `Gelöscht: ${r.zeilen} Zeilen, ${r.dateien} Dateien, ${r.konten} Anmeldekonten.`;
                      // Der Betrieb verschwindet nach dem Neuladen samt Fenster; das Ergebnis bleibt auf der Übersicht.
                      onGeloescht?.(ergebnis);
                      return ergebnis;
                    })}
                  >
                    Endgültig löschen
                  </Button>
                  {(ohneGrund || bestaetigung.trim() !== k) && (
                    <p className="text-meta text-ink-muted">
                      {ohneGrund ? 'Zum Löschen oben einen Grund eintragen' : 'Zum Löschen die Kennung genau eintippen'}
                      {ohneGrund && bestaetigung.trim() !== k ? ' und die Kennung genau eintippen.' : '.'}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-meta text-ink-muted">Vor Ablauf der Frist lässt sich nicht löschen.</p>
              )}
            </>
          )}
        </div>
      )}

      {fehler && <ErrorState message={fehler} />}
      {meldung && <p className="text-fliess text-ink" role="status">{meldung}</p>}

      {/*
        DAS PROTOKOLL ALS LOT (Linie „Lot“, Regel 7). Die Datenbank liefert die
        letzten zehn Schritte, den jüngsten zuerst; gezeigt wird von alt nach
        neu, und der jüngste ist der Stand, an dem der Betrieb gerade steht.

        SEIN PLATZ STEHT VON ANFANG AN (`useBlattHoehe`): am Handy wurde das
        Blatt sonst höher, sobald das Protokoll kam, und die Knöpfe rutschten
        unter dem Finger weg — der Tipp auf „Übergabe erstellen“ ging verloren.
      */}
      {(!protokoll || protokoll.length > 0) && (
        <div className="border-t border-line pt-3">
          <p className="mb-2 text-fliess font-semibold text-ink-deep">Protokoll</p>
          {!protokoll ? <SkeletonList rows={3} /> : (
          <LotVerlauf
            name={`Protokoll ${betrieb.name}`}
            punkte={[...protokoll].reverse().map((p, i, alle) => ({
              titel: AKTION[p.aktion] ?? p.aktion,
              zeit: zeit(p.am),
              text: p.grund || undefined,
              jetzt: i === alle.length - 1,
            }))}
          />
          )}
        </div>
      )}
    </div>
  );
}
