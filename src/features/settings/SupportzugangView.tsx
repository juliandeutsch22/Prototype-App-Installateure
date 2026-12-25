import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '@/app/AuthContext';
import {
  freigabeGeben,
  freigabeWiderrufen,
  freigaben,
  istOffen,
  bereiche,
  notzugangKenntnis,
  type SupportFreigabe,
  type SupportBereich,
  type SupportStufe,
} from '@/lib/db/support';
import type { WithId } from '@/lib/db/core';
import { grundAus } from '@/lib/fehlerGrund';
import Angaben from '@/components/Angaben';
import Card from '@/components/Card';
import Button from '@/components/Button';
import PageHeader from '@/components/PageHeader';
import { LotVerlauf } from '@/components/LotBausteine';
import { InputField, SelectField } from '@/components/Field';
import { Marke, Warnung } from '@/components/Badge';
import { useToast } from '@/components/Toast';
import { ErrorState, SkeletonList } from '@/components/States';
import { SUPPORT_GEAENDERT } from '@/components/Supportband';

/**
 * Einblick gewähren — und wieder beenden.
 *
 * WARUM ES DIESE SEITE GIBT. Ruft der Betrieb an, weil eine Rechnung nicht
 * stimmt, muss jemand nachsehen können. Der einzige Weg dafür war bisher der
 * Dienstschlüssel: er umgeht jeden Zeilenschutz, erreicht jeden Mandanten und
 * hinterlässt keine Spur. Was hier entsteht, ist das Gegenteil davon —
 * befristet, begründet, widerrufbar und protokolliert — in der Vorgabe nur
 * lesend; Mitarbeiten muss der Betrieb eigens wählen, und es endet nach einem Tag.
 *
 * DIE SEITE IST BEWUSST NÜCHTERN. Sie ist keine Einladung: wer sie öffnet,
 * hat einen konkreten Anlass. Deshalb steht oben, was gerade gilt, und nicht
 * ein Formular, das zum Ausfüllen einlädt.
 */

/**
 * Wie lange — in Stunden.
 *
 * MITARBEITEN ENDET NACH EINEM TAG. Eine Woche Schreibrecht ist kein
 * Supportfall mehr, sondern ein zweiter Administrator, den niemand auf der
 * Gehaltsliste hat. Dieselbe Grenze steht in der Datenbank; hier steht sie,
 * damit niemand eine Dauer wählt, die gleich darauf abgewiesen wird.
 */
const DAUERN: Array<[number, string, SupportStufe[]]> = [
  [4, '4 Stunden', ['ansehen', 'mitarbeiten']],
  [24, '1 Tag', ['ansehen', 'mitarbeiten']],
  [72, '3 Tage', ['ansehen']],
  [168, '7 Tage', ['ansehen']],
];

const zeit = (ms: number) =>
  new Date(ms).toLocaleString('de-AT', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });

export default function SupportzugangView() {
  const { user } = useAuth();
  const toast = useToast();
  const betrieb = user?.companyId ?? '';

  const [liste, setListe] = useState<WithId<SupportFreigabe>[] | null>(null);
  const [gesehen, setGesehen] = useState<SupportBereich[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [grund, setGrund] = useState('');
  const [stunden, setStunden] = useState('24');
  const [stufe, setStufe] = useState<SupportStufe>('ansehen');
  const [laeuft, setLaeuft] = useState(false);

  async function laden() {
    if (!betrieb) return;
    const [f, b] = await Promise.all([freigaben(betrieb), bereiche(betrieb)]);
    setListe(f);
    setGesehen(b);
  }

  useEffect(() => {
    laden().catch((e) => {
      setFehler(grundAus(e, 'Die Supportzugänge konnten nicht geladen werden.'));
      setListe([]);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [betrieb]);

  const offen = (liste ?? []).find((f) => istOffen(f));

  async function gewaehren(e: FormEvent) {
    e.preventDefault();
    if (!user || grund.trim() === '') return;
    setLaeuft(true);
    setFehler(null);
    try {
      await freigabeGeben(betrieb, user.uid, grund, Number(stunden), stufe);
      setGrund('');
      setStufe('ansehen');
      await laden();
      /* Das Band auf DIESEM Geraet nicht bis zum naechsten Takt warten
         lassen — siehe `Supportband`. */
      window.dispatchEvent(new Event(SUPPORT_GEAENDERT));
      toast.success('Einblick gewährt');
    } catch (err) {
      setFehler(grundAus(err, 'Der Einblick wurde nicht gewährt.'));
    } finally {
      setLaeuft(false);
    }
  }

  /** Einen beendeten Notzugang zur Kenntnis nehmen (S-4) — dann verschwindet er von der Startseite. */
  async function zurKenntnis(id: string) {
    setLaeuft(true);
    setFehler(null);
    try {
      await notzugangKenntnis(id);
      await laden();
    } catch (err) {
      setFehler(grundAus(err, 'Das ließ sich nicht festhalten. Bitte noch einmal versuchen.'));
    } finally {
      setLaeuft(false);
    }
  }

  async function beenden(id: string) {
    if (!user) return;
    setLaeuft(true);
    setFehler(null);
    try {
      await freigabeWiderrufen(id, user.uid);
      await laden();
      window.dispatchEvent(new Event(SUPPORT_GEAENDERT));
      toast.success('Zugang beendet');
    } catch (err) {
      setFehler(grundAus(err, 'Der Zugang wurde nicht beendet.'));
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader ort="Einstellungen" title="Supportzugang" subtitle="Einblick gewähren — befristet und widerrufbar" />

      {fehler && <ErrorState message={fehler} />}

      <Card
        title={offen ? 'Ein Zugang ist offen' : 'Einblick gewähren'}
        action={offen ? <Warnung>offen bis {zeit(offen.giltBis)}</Warnung> : undefined}
        hint={
          <>
            Der Support kommt an deine Daten <strong>nur, wenn du es erlaubst</strong>, und
            nur so weit, wie du es erlaubst. <strong>Ansehen</strong> heißt lesen und sonst
            nichts. <strong>Mitarbeiten</strong> heißt: er ändert für höchstens einen Tag
            fast alles, was ein Administrator bei dir ändern kann — frag ihn deshalb vorher, was
            er vorhat. Er schreibt aber keine Rechnungen und keine Scheine, bearbeitet keine
            Auftragseingänge, plant keine Einsätze um, legt keine Benutzer an und macht niemanden
            zum Administrator.
            <br />
            <br />
            <strong>In beiden Stufen verschlossen:</strong> Zeitbuchungen, Urlaube und Fotos von
            Baustellen. Dort stehen Kranken- und Urlaubstage deiner Mitarbeiter und Aufnahmen aus
            Kundenwohnungen; kein Supportfall braucht sie.
            <br />
            <br />
            Was in einem Zugang geöffnet wurde, steht unten bei diesem Zugang — und solange
            einer offen ist, sieht jeder in deinem Betrieb ein Band über der App.
            <br />
            <br />
            <strong>Notzugang:</strong> kann bei dir niemand mehr freigeben, öffnet der Support
            selbst einen Zugang zum Ansehen, höchstens 24 Stunden. Die Geschäftsführung und die
            Administration bekommen dann eine Meldung auf jedes Gerät, auf dem Meldungen eingeschaltet sind. Er
            steht außerdem auf ihrer Startseite, bis jemand von ihnen ihn hier zur Kenntnis nimmt.
          </>
        }
      >
        {liste === null ? (
          <SkeletonList rows={2} />
        ) : offen ? (
          <div className="formular space-y-4">
            <div>
              <p className="text-fliess">
                <strong>Grund:</strong> {offen.grund}
              </p>
              <p className="mt-1 text-meta text-ink-muted">
                <Angaben teile={[
                  offen.notzugang
                    ? 'Notzugang — vom Support geöffnet, weil der Betrieb nicht selbst freigeben konnte.'
                    : 'Vom Betrieb gewährt',
                  offen.stufe === 'mitarbeiten'
                    ? 'Mitarbeiten — er kann auch ändern'
                    : 'Ansehen — er kann nichts ändern',
                  `gilt bis ${zeit(offen.giltBis)}`,
                ]} />
              </p>
            </div>
            <div className="flex justify-end">
              <Button variant="danger" loading={laeuft} onClick={() => void beenden(offen.id)}>
                Zugang sofort beenden
              </Button>
            </div>
          </div>
        ) : (
          <form className="formular space-y-4" onSubmit={(e) => void gewaehren(e)}>
            <InputField
              id="sup-grund"
              label="Wofür"
              placeholder="z. B. Rechnung RE-2026-0042 stimmt nicht"
              value={grund}
              onChange={(e) => setGrund(e.target.value)}
              pflicht
            />
            {/*
              DIE STUFE STEHT VOR DER DAUER, und zwar als ausgeschriebene Wahl
              statt als Auswahlliste: sie ist die folgenreichere der beiden
              Fragen, und eine zugeklappte Liste mit „Ansehen" darin liest
              niemand. Wer nichts tut, gibt das Leserecht — die harmlosere
              Antwort ist die Vorgabe.
            */}
            <fieldset>
              <legend className="section-label mb-1">Wie weit?</legend>
              <div className="flex flex-col gap-2">
                <label className="flex min-h-touch items-start gap-3 py-1">
                  <input
                    type="radio"
                    name="sup-stufe"
                    className="mt-1 h-5 w-5 shrink-0 accent-[color:var(--accent-deep)]"
                    checked={stufe === 'ansehen'}
                    onChange={() => setStufe('ansehen')}
                  />
                  <span className="text-fliess">
                    <strong className="text-ink">Nur ansehen</strong>
                    <span className="mt-1 block text-ink-muted">
                      Er sieht den Betrieb wie ein Administrator und kann nichts ändern.
                      Ausgenommen bleiben Zeitbuchungen, Urlaube, Krankenstände, Angebote und
                      Scheinfotos — die sieht er nicht. Bis zu sieben Tage.
                    </span>
                  </span>
                </label>
                <label className="flex min-h-touch items-start gap-3 py-1">
                  <input
                    type="radio"
                    name="sup-stufe"
                    className="mt-1 h-5 w-5 shrink-0 accent-[color:var(--accent-deep)]"
                    checked={stufe === 'mitarbeiten'}
                    onChange={() => {
                      setStufe('mitarbeiten');
                      // Sieben Tage gibt es für diese Stufe nicht; eine
                      // stehengebliebene Auswahl wäre gleich darauf abgewiesen
                      // worden.
                      if (Number(stunden) > 24) setStunden('24');
                    }}
                  />
                  <span className="text-fliess">
                    <strong className="text-ink">Mitarbeiten</strong>
                    <span className="mt-1 block text-ink-muted">
                      Er kann auch ändern — fast alles wie ein Administrator, nur keine
                      Rechnungen, Scheine und Auftragseingänge. Zeitbuchungen, Urlaube,
                      Krankenstände und Scheinfotos bleiben auch hier verschlossen. Höchstens
                      einen Tag, und jede Änderung trägt seine Kennung.
                    </span>
                  </span>
                </label>
              </div>
            </fieldset>

            <SelectField
              id="sup-dauer"
              label="Wie lange"
              value={stunden}
              onChange={(e) => setStunden(e.target.value)}
            >
              {DAUERN.filter(([, , fuer]) => fuer.includes(stufe)).map(([h, text]) => (
                <option key={h} value={h}>
                  {text}
                </option>
              ))}
            </SelectField>
            {/* Der Hauptknopf steht rechts am Ende des Formulars, wie überall (D4-B7). */}
            <div className="fuss-aktionen">
              <Button type="submit" loading={laeuft} disabled={grund.trim() === ''}>
                Einblick gewähren
              </Button>
            </div>
          </form>
        )}
      </Card>

      <Card
        title="Bisherige Zugänge" anzahl={(liste ?? []).length}
        hint="Je Zugang steht hier, WOFÜR er gewährt wurde, WIE LANGE er galt — und welche Bereiche darin geöffnet wurden. Gezählt wird jeder einzelne Aufruf; angehängt wird, geändert nie. Auch wir können hier nichts nachbessern."
      >
        {(liste ?? []).length === 0 ? (
          <p className="text-fliess text-ink-muted">
            Noch nie Einblick gewährt. Hier steht später jeder Zugang mit dem, was darin
            angesehen wurde.
          </p>
        ) : (
          /*
            EINE ZEILE JE ZUGANG, NICHT JE KLICK.

            Hier standen zwei Karten: eine Aufzählung der einzelnen Aufrufe
            („Baustellen 20:58", „Rechnungen 20:58", „Baustellen 20:58" …) und
            darunter getrennt die Liste der Freigaben. Zwei Minuten Support
            ergaben vierzehn Zeilen; nach einem halben Jahr liest die niemand
            mehr, und eine Liste, die niemand liest, ist keine Kontrolle.

            Der Betrieb fragt nicht „welche Klicks", sondern „was hat der
            Support in diesem Zugang gesehen". Genau das steht jetzt unter dem
            Zugang, zu dem es gehört — gezählt, nicht aufgezählt.
          */
          /*
            ALS LOT (Linie „Lot“, Regel 7): das Protokoll ist ein Verlauf, und
            ein offener Zugang ist der Punkt, an dem es gerade steht — als Ring.
            Inhalt und Reihenfolge der Zeilen sind dieselben wie zuvor.
          */
          <LotVerlauf
            name="Bisherige Zugänge"
            punkte={(liste ?? []).map((f) => {
              const dazu = gesehen
                .filter((b) => b.freigabe_id === f.id)
                .sort((a, b) => b.anzahl - a.anzahl);
              const zugangLaeuft = istOffen(f);
              return {
                jetzt: zugangLaeuft,
                titel: (
                  <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    {f.notzugang ? <Warnung>Notzugang</Warnung> : null}
                    {f.stufe === 'mitarbeiten' ? (
                      <Warnung>mitarbeiten</Warnung>
                    ) : (
                      <Marke>ansehen</Marke>
                    )}
                    {zugangLaeuft ? <Marke>läuft</Marke> : null}
                    <span className="font-semibold text-ink">{f.grund}</span>
                  </span>
                ),
                zeit: (
                  <>
                    {f.createdAt ? `${zeit(f.createdAt)} · ` : ''}
                    {f.widerrufenAm
                      ? `beendet am ${zeit(f.widerrufenAm)}`
                      : zugangLaeuft
                        ? `läuft bis ${zeit(f.giltBis)}`
                        : `abgelaufen am ${zeit(f.giltBis)}`}
                  </>
                ),
                /*
                  „Nichts angesehen" ist eine eigene Aussage und die
                  beruhigendste von allen: gewährt, aber nie benutzt. Sie
                  wegzulassen hiesse, sie mit „noch nicht geladen" zu
                  verwechseln.
                */
                text: (
                  <>
                    <p>
                      {dazu.length === 0
                        ? 'Nichts angesehen.'
                        : `Angesehen: ${dazu
                            .map((b) => `${b.bereich} ${b.anzahl}×`)
                            .join(', ')} — zuletzt ${zeit(
                            Math.max(...dazu.map((b) => Date.parse(b.zuletzt))),
                          )}`}
                    </p>
                    {f.notzugang && !zugangLaeuft && !f.kenntnisAm && (
                      <Button variant="secondary" groesse="klein" className="mt-2" loading={laeuft} onClick={() => void zurKenntnis(f.id)}>
                        Zur Kenntnis genommen
                      </Button>
                    )}
                  </>
                ),
              };
            })}
          />
        )}
      </Card>
    </div>
  );
}
