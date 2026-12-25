import { useCallback, useEffect, useRef, useState } from 'react';
import PageHeader from '@/components/PageHeader';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Hinweiszeile from '@/components/Hinweiszeile';
import RechtLinks from '@/components/RechtLinks';
import SignaturePad, { type SignaturePadHandle } from '@/components/SignaturePad';
import { CheckboxField, InputField, TextareaField } from '@/components/Field';
import { ErrorState, LoadingState } from '@/components/States';
import { SeitenHilfeProvider } from '@/components/SeitenHilfe';
import { Kurzzeile } from '@/components/LotBausteine';
import { Zustand } from '@/components/Badge';
import { taktHalten } from '@/lib/takt';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import { euro } from '@/lib/betrag';
import { mitAussteller } from '@/lib/aussteller';
import { istZeichenbar } from '@/lib/pdfBriefkopf';
import { annahmeAgb, annahmeAnfrage, type AnnahmeAntwort, type AnnahmeStand } from '@/lib/db/angebotAnnahme';
import { GRUND_MAX, NAME_MAX, SCHLUESSEL_FORM, ablehnungFehler, annahmeFehler } from '@shared/angebotLink';
import {
  brauchtGelesen, gelesenText, rechtFehler, rechtstexteBloecke, verlangenText, widerrufFehler, zusammenfassung, type Recht,
} from '@shared/annahmeRecht';
import { textPdf } from '@shared/textPdf';
import PositionenTabelle from '@/features/quotes/PositionenTabelle';
import { zeitpunkt } from '@/features/quotes/annahmeLink';
import { downloadAngebotPdf } from '@/features/quotes/angebotPdf';
import type { Company } from '@/types';

/**
 * DIE SEITE DES ANNAHME-LINKS (M02a, A06) — für den Kunden, ohne Anmeldung.
 *
 * DER SCHLÜSSEL STEHT IM FRAGMENT (`/angebot/annehmen#<schlüssel>`). Das
 * Fragment schickt kein Browser an einen Server: es steht weder im Protokoll
 * der Auslieferung (Firebase Hosting liefert für jede Adresse dieselbe
 * `index.html`) noch im `Referer` einer anderen Seite. Die Seite liest es
 * selbst und schickt den Schlüssel im Rumpf an die Edge Function — die
 * liegt auf der Supabase-Adresse, die die Inhaltsregel ohnehin erlaubt.
 * Deshalb springt „Zur Annahme ↓“ mit `scrollIntoView` und nicht mit `#…`:
 * ein anderes Fragment wäre ein anderer Schlüssel.
 *
 * WIE IMPRESSUM UND DATENSCHUTZ: ohne Hülle der App, das Raster als
 * Zeichentisch, das Angebot als Blatt darauf (E44). Handy zuerst — so wird
 * ein Link aus einer Mail meistens geöffnet.
 *
 * LESEN VOR UNTERSCHREIBEN (D2-C13, K-8 — für alle Kunden): Summe und
 * Gültigkeit, Angaben, Positionen, Rechtstexte, unmittelbar vor der
 * Erklärung die Zusammenfassung (§ 8 Abs 1 FAGG), dann das Annahme-Blatt mit
 * „Zahlungspflichtig annehmen“ (§ 8 Abs 2: allein der Wortlaut des Knopfs
 * zählt). Rechtstexte, Kästchen, E-Mail und „Vertrag widerrufen“ stehen nur,
 * wenn der Stand sie trägt (`recht`, ab `fassung: 2`); ein alter Link zeigt
 * sich ohne sie.
 *
 * NICHTS IM SPEICHER DES BROWSERS: kein `localStorage`, kein Cookie. Name,
 * E-Mail und Unterschrift leben nur im Formular, bis sie abgeschickt sind.
 */

type Seite =
  | { zustand: 'laedt' }
  | { zustand: 'ungueltig' }
  | { zustand: 'neuere_fassung'; firma: string; angebot: string }
  | { zustand: 'zu_viele'; grund: string }
  | { zustand: 'fehler'; grund: string }
  | MitStand;

/** Eine Antwort mit dem Stand des Angebots: offen oder entschieden. */
type MitStand = Extract<AnnahmeAntwort, { stand: AnnahmeStand }>;

function schluesselAusAdresse(): string {
  return typeof window === 'undefined' ? '' : decodeURIComponent(window.location.hash.replace(/^#/, ''));
}

/** Die Firmendaten des Angebots für das PDF — nur die des Versands, nichts von heute. */
function firmaAus(stand: AnnahmeStand): Company {
  return mitAussteller({ id: '', name: stand.aussteller.name ?? '' }, stand.aussteller);
}

/** Eine erzeugte Datei im Browser speichern. */
function dateiSpeichern(inhalt: Uint8Array<ArrayBuffer>, name: string) {
  const url = URL.createObjectURL(new Blob([inhalt], { type: 'application/pdf' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function AngebotAnnahmeSeite() {
  const flaeche = useRef<HTMLDivElement>(null);
  useEffect(() => (flaeche.current ? taktHalten(flaeche.current) : undefined), []);

  const [schluessel, setSchluessel] = useState(schluesselAusAdresse);
  const [seite, setSeite] = useState<Seite>({ zustand: 'laedt' });
  const [versuch, setVersuch] = useState(0);

  // Ein anderer Link im selben Fenster (nur das Fragment ändert sich) lädt neu.
  useEffect(() => {
    const neu = () => setSchluessel(schluesselAusAdresse());
    window.addEventListener('hashchange', neu);
    return () => window.removeEventListener('hashchange', neu);
  }, []);

  useEffect(() => {
    let weg = false;
    if (!SCHLUESSEL_FORM.test(schluessel)) {
      // Ein falsch geformter Schlüssel geht gar nicht erst hinaus.
      setSeite({ zustand: 'ungueltig' });
      return;
    }
    setSeite({ zustand: 'laedt' });
    void (async () => {
      try {
        const a = await annahmeAnfrage({ aktion: 'abruf', schluessel });
        if (!weg) setSeite(a);
      } catch (e) {
        if (!weg) setSeite({ zustand: 'fehler', grund: grundAus(e, '').trim() });
      }
    })();
    return () => {
      weg = true;
    };
  }, [schluessel, versuch]);

  const erneut = useCallback(() => setVersuch((v) => v + 1), []);

  return (
    <SeitenHilfeProvider>
      <div ref={flaeche} className="hauptflaeche recht-flaeche">
        <main className="inhalt recht-inhalt">
          <div className="space-y-6">
            {seite.zustand === 'laedt' ? (
              <>
                <PageHeader ort="Angebot" title="Angebot" />
                <LoadingState label="Das Angebot wird geladen …" />
              </>
            ) : seite.zustand === 'neuere_fassung' ? (
              /*
                A4: das Büro hat nach diesem Link eine neuere Fassung erstellt.
                Den überholten Inhalt zeigt die Seite nicht mehr — wer ihn sieht,
                nimmt ihn für gültig. Sie sagt, warum, und wohin.
              */
              <>
                <PageHeader ort={seite.firma || 'Angebot'} title="Es gibt eine neuere Fassung" stempel={seite.angebot || undefined} />
                <Card className="recht-blatt">
                  <p className="pt-6 text-fliess text-ink">
                    Zu diesem Angebot{seite.angebot ? ` (${seite.angebot})` : ''} hat {seite.firma || 'der Betrieb'} inzwischen
                    eine neuere Fassung erstellt. Dieser Link gilt deshalb nicht mehr. Bitte verwenden Sie den Link aus der
                    jüngsten Nachricht des Betriebs oder wenden Sie sich direkt an ihn.
                  </p>
                </Card>
              </>
            ) : seite.zustand === 'ungueltig' ? (
              <>
                <PageHeader ort="Angebot" title="Link nicht gültig" />
                <Card className="recht-blatt">
                  <p className="pt-6 text-fliess text-ink">
                    Dieser Link ist nicht (mehr) gültig. Er kann abgelaufen oder zurückgezogen sein, oder er wurde
                    nicht vollständig kopiert. Bitte wenden Sie sich an den Betrieb, der Ihnen das Angebot geschickt
                    hat.
                  </p>
                </Card>
              </>
            ) : seite.zustand === 'zu_viele' ? (
              <>
                <PageHeader ort="Angebot" title="Angebot" />
                <ErrorState message={seite.grund} onRetry={erneut} />
              </>
            ) : seite.zustand === 'fehler' ? (
              <>
                <PageHeader ort="Angebot" title="Angebot" />
                <ErrorState message={`Das Angebot ließ sich nicht laden. ${seite.grund}`.trim()} onRetry={erneut} />
              </>
            ) : (
              <AngebotMitAntwort seite={seite} schluessel={schluessel} onSeite={setSeite} />
            )}
            <RechtLinks className="recht-fuss" />
          </div>
        </main>
      </div>
    </SeitenHilfeProvider>
  );
}

/** Die Zustandsmarke im Kopf — „Nicht mehr beauftragt“ nach einer Rücknahme (K-8). */
function Marke({ zustand }: { zustand: MitStand['zustand'] }) {
  switch (zustand) {
    case 'angenommen':
      return <Zustand stand="erledigt">Angenommen</Zustand>;
    case 'abgelehnt':
      return <Zustand stand="storniert">Abgelehnt</Zustand>;
    case 'zurueckgenommen':
      return <Zustand stand="storniert">Nicht mehr beauftragt</Zustand>;
    case 'vertrag_widerrufen':
      return <Zustand stand="storniert">Widerrufen</Zustand>;
    default:
      return null;
  }
}

function AngebotMitAntwort({
  seite,
  schluessel,
  onSeite,
}: {
  seite: MitStand;
  schluessel: string;
  onSeite: (s: Seite) => void;
}) {
  const { stand } = seite;
  const q = stand.angebot;
  const firma = stand.aussteller.name ?? '';
  const [pdfLaeuft, setPdfLaeuft] = useState(false);
  const [pdfFehler, setPdfFehler] = useState<string | null>(null);
  const annahmeBlatt = useRef<HTMLDivElement>(null);

  async function pdf() {
    setPdfLaeuft(true);
    setPdfFehler(null);
    try {
      await downloadAngebotPdf({
        company: firmaAus(stand),
        // Der Schnappschuss des Links ist der Empfänger — das PDF zeigt denselben wie diese Seite (A-5).
        quote: { ...q, empfaengerStand: stand.kunde ?? null },
      });
    } catch {
      setPdfFehler('Das PDF konnte nicht erzeugt werden. Bitte erneut versuchen.');
    } finally {
      setPdfLaeuft(false);
    }
  }

  const anschrift = stand.kunde?.address?.trim() || q.address;
  const logo = istZeichenbar(stand.aussteller.logoUrl ?? undefined) ? stand.aussteller.logoUrl! : null;
  const offen = seite.zustand === 'offen';
  const recht = stand.recht;

  return (
    <>
      {/* Von wem das Angebot ist — der Briefkopf des Betriebs, wie auf dem PDF. */}
      <div className="recht-kopf">
        <div className="min-w-0">
          <p className="text-base font-semibold text-ink-deep">{firma}</p>
          {[stand.aussteller.addressLine, stand.aussteller.contactLine].filter(Boolean).map((z) => (
            <p key={z} className="text-meta text-ink-muted">{z}</p>
          ))}
        </div>
        {logo && <img src={logo} alt={`Logo ${firma}`} className="h-12 w-auto max-w-[8rem] shrink-0 object-contain" />}
      </div>

      <PageHeader
        title="Angebot"
        stempel={q.quoteNumber}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{q.customerName}</span>
            <Marke zustand={seite.zustand} />
          </span>
        }
      />

      {/* Entschieden: was jetzt gilt, oben — dort steht auch „Vertrag widerrufen“ gut sichtbar (§ 13a). */}
      {!offen && <Entschieden seite={seite} schluessel={schluessel} onSeite={onSeite} />}

      {/*
        SUMME UND NÄCHSTER SCHRITT IN EINEM BLATT (V11): wer den Link aus der
        Mail öffnet, sieht sofort, worum es geht. „Zur Annahme ↓“ bleibt
        Kontur und führt nur hinunter — gefüllt ist allein „Zahlungspflichtig
        annehmen“, nach allem, was davor zu lesen ist. „PDF laden“ steht hier
        statt im Seitenkopf: dort schwebte es am Handy über dem Angebot.
      */}
      <Card className="recht-blatt">
        <div className="annahme-kopf">
          <dl className="annahme-werte">
            <div className="annahme-summe">
              <dt>Brutto</dt>
              <dd className="mono">{euro(q.totalBrutto)}</dd>
            </div>
            <div>
              <dt>Netto</dt>
              <dd className="mono">{euro(q.totalNetto)}</dd>
            </div>
            <div>
              <dt>Angebot gültig bis</dt>
              <dd className="mono">{datumAT(q.validUntil)}</dd>
            </div>
          </dl>
          <div className="annahme-schritte">
            {offen && (
              <Button
                variant="secondary"
                onClick={() => annahmeBlatt.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              >
                Zur Annahme ↓
              </Button>
            )}
            <Button variant={offen ? 'ghost' : 'secondary'} onClick={() => void pdf()} loading={pdfLaeuft}>
              PDF laden
            </Button>
          </div>
        </div>
      </Card>
      {pdfFehler && <ErrorState message={pdfFehler} />}

      <Card title="Angaben" className="recht-blatt">
        <dl className="beleg-angaben grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
          <Angabe wort="Von">
            {firma}
            {[stand.aussteller.addressLine, stand.aussteller.contactLine].filter(Boolean).map((z) => (
              <span key={z} className="block text-ink-muted">{z}</span>
            ))}
          </Angabe>
          <Angabe wort="Für">
            {stand.kunde?.name || q.customerName}
            {anschrift && <span className="block text-ink-muted">{anschrift}</span>}
          </Angabe>
          {q.address?.trim() && q.address.trim() !== anschrift?.trim() && (
            <Angabe wort="Ort der Leistung">{q.address}</Angabe>
          )}
          {/* Bis wann es gilt, steht im ersten Blatt neben der Summe (D2-T17). */}
          <Angabe wort="Angebotsdatum"><span className="mono">{datumAT(q.quoteDate)}</span></Angabe>
        </dl>
      </Card>

      <Card title="Positionen" anzahl={q.positions.filter((p) => (p.art ?? 'position') === 'position').length} className="recht-blatt">
        <PositionenTabelle q={q} />
      </Card>

      {q.notes?.trim() && (
        <Card title="Anmerkungen" className="recht-blatt">
          <p className="whitespace-pre-line text-fliess text-ink">{q.notes}</p>
        </Card>
      )}

      {/* A-8: Teil des Angebots, das der Kunde annimmt — deshalb vor den Rechtstexten und vor der Erklärung. */}
      {q.bedingungen?.trim() && (
        <Card title="Bedingungen" className="recht-blatt">
          <p className="whitespace-pre-line text-fliess text-ink">{q.bedingungen}</p>
        </Card>
      )}

      {recht && (recht.agb || (recht.verbraucher && recht.belehrung)) && (
        <Rechtstexte recht={recht} firma={firma} nummer={q.quoteNumber} schluessel={schluessel} />
      )}

      {offen && (
        <div ref={annahmeBlatt} className="scroll-mt-4">
          <Antwort seite={seite} schluessel={schluessel} onSeite={onSeite} />
        </div>
      )}

      <p className="text-meta text-ink-muted">
        Prüfsumme dieses Stands: <span className="break-all font-mono">{seite.pruefsumme}</span>
      </p>
    </>
  );
}

/**
 * DIE RECHTSTEXTE (K-4 Nr. 1): vor der Erklärung, aufklappbar, speicherbar
 * (§ 11 ECG) — so, wie sie im Stand des Links stehen und von der Prüfsumme
 * gedeckt sind.
 */
function Rechtstexte({ recht, firma, nummer, schluessel }: { recht: Recht; firma: string; nummer: string; schluessel: string }) {
  const [fehler, setFehler] = useState<string | null>(null);
  const [laedt, setLaedt] = useState(false);
  const belehrung = recht.verbraucher && recht.belehrung;

  function alsPdf() {
    setFehler(null);
    try {
      const bloecke = [{ art: 'titel' as const, text: `Rechtstexte zu Angebot ${nummer}` }, ...rechtstexteBloecke(recht, firma)];
      dateiSpeichern(textPdf(bloecke, { fuss: `Angebot ${nummer}`, titel: `Rechtstexte zu Angebot ${nummer}` }),
        `Rechtstexte_${nummer.replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`);
    } catch {
      setFehler('Das PDF konnte nicht erzeugt werden. Bitte erneut versuchen.');
    }
  }

  async function agbPdf() {
    setFehler(null);
    setLaedt(true);
    try {
      const d = await annahmeAgb(schluessel);
      if (!d) throw new Error();
      dateiSpeichern(d.pdf, d.name);
    } catch {
      setFehler('Die Geschäftsbedingungen ließen sich nicht laden. Bitte erneut versuchen.');
    } finally {
      setLaedt(false);
    }
  }

  return (
    <Card
      title="Rechtstexte"
      className="recht-blatt"
      action={<Button variant="ghost" aria-label="Rechtstexte als PDF laden" onClick={alsPdf}>PDF laden</Button>}
    >
      <div className="space-y-1">
        {recht.agb && (
          <Kurzzeile name={`Geschäftsbedingungen von ${firma || 'dem Betrieb'}`}>
            {recht.agb.text && <p className="whitespace-pre-line text-fliess text-ink">{recht.agb.text}</p>}
            {recht.agb.pdf && (
              <div className="mt-2">
                <Button variant="secondary" loading={laedt} onClick={() => void agbPdf()}>
                  {`„${recht.agb.pdf.name}“ öffnen`}
                </Button>
              </div>
            )}
          </Kurzzeile>
        )}
        {belehrung && (
          <Kurzzeile name="Belehrung über das Rücktrittsrecht">
            <p className="whitespace-pre-line text-fliess text-ink">{recht.belehrung}</p>
          </Kurzzeile>
        )}
        {belehrung && recht.formular && (
          <Kurzzeile name="Muster-Widerrufsformular">
            <p className="whitespace-pre-line text-fliess text-ink">{recht.formular}</p>
          </Kurzzeile>
        )}
      </div>
      {fehler && <ErrorState message={fehler} />}
    </Card>
  );
}

/** Annehmen oder ablehnen — eine Karte, zwei Wege. */
function Antwort({
  seite,
  schluessel,
  onSeite,
}: {
  seite: MitStand;
  schluessel: string;
  onSeite: (s: Seite) => void;
}) {
  const [art, setArt] = useState<'annehmen' | 'ablehnen'>('annehmen');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [gelesen, setGelesen] = useState(false);
  const [verlangt, setVerlangt] = useState(false);
  const [bestaetigt, setBestaetigt] = useState(false);
  const [unterschrieben, setUnterschrieben] = useState(false);
  const [grund, setGrund] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const feld = useRef<SignaturePadHandle>(null);
  const firma = seite.stand.aussteller.name || 'der Betrieb';
  const recht = seite.stand.recht;
  const q = seite.stand.angebot;

  async function senden() {
    setFehler(null);
    let anfrage;
    if (art === 'annehmen') {
      const unterschrift = unterschrieben ? feld.current?.bildLesen() ?? null : null;
      const grundFehlt = annahmeFehler({ name, bestaetigt, unterschrift }) ?? rechtFehler(recht, { email, gelesen });
      if (grundFehlt) {
        setFehler(grundFehlt);
        return;
      }
      anfrage = {
        aktion: 'annehmen' as const, schluessel, name: name.trim(), bestaetigt, unterschrift: unterschrift!,
        // Ein alter Link ohne Rechtstexte schickt genau, was er immer schickte.
        ...(recht ? { email: email.trim(), gelesen, verlangt: recht.verbraucher && verlangt } : {}),
      };
    } else {
      const grundFehlt = ablehnungFehler({ name, grund });
      if (grundFehlt) {
        setFehler(grundFehlt);
        return;
      }
      anfrage = { aktion: 'ablehnen' as const, schluessel, name: name.trim(), grund: grund.trim() };
    }
    setLaeuft(true);
    try {
      const a = await annahmeAnfrage(anfrage);
      if (a.zustand === 'fehler') setFehler(a.grund);
      else onSeite(a);
    } catch (e) {
      setFehler(grundAus(e, 'Das hat nicht geklappt — bitte erneut versuchen.'));
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <Card
      title={art === 'annehmen' ? 'Angebot annehmen' : 'Angebot ablehnen'}
      className="recht-blatt"
      hint={
        <>
          Mit „Zahlungspflichtig annehmen“ nehmen Sie dieses Angebot von {firma} in dem Stand an, den diese Seite zeigt
          (Prüfsumme unten), und verpflichten sich zur Zahlung des Gesamtpreises. Gespeichert werden Ihr Name, Ihre
          Unterschrift{recht?.verbraucher ? ', Ihre E-Mail-Adresse' : ''} und der Zeitpunkt — bei {firma}, als Nachweis
          Ihrer Annahme bzw. Ablehnung. Vom Öffnen dieses Links werden nur Zeitpunkt und Anzahl festgehalten, keine
          IP-Adresse und kein Gerät. Der Link gilt bis {datumAT(seite.gueltigBis)}.
        </>
      }
    >
      <form
        className="formular space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void senden();
        }}
      >
        {art === 'annehmen' && (
          /* Unmittelbar vor der Erklärung, hervorgehoben (§ 8 Abs 1 FAGG, K-8 Nr. 5). */
          <div role="group" aria-label="Zusammenfassung">
            <p className="teil-titel">Sie nehmen an</p>
            <p className="mt-1 text-base text-ink-deep">{zusammenfassung(q)}</p>
          </div>
        )}
        <InputField
          id="annahme-name"
          label="Ihr Name"
          pflicht
          required
          autoComplete="name"
          maxLength={NAME_MAX}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {art === 'annehmen' ? (
          <>
            {recht?.verbraucher && (
              <div>
                <InputField
                  id="annahme-email"
                  type="email"
                  label="Ihre E-Mail-Adresse"
                  pflicht
                  required
                  autoComplete="email"
                  inputMode="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-describedby="annahme-email-hinweis"
                />
                <p id="annahme-email-hinweis" className="mt-1 text-meta text-ink-muted">
                  Dorthin geht die Bestätigung Ihrer Annahme mit den Rechtstexten.
                </p>
              </div>
            )}
            {brauchtGelesen(recht) && recht && (
              <CheckboxField id="annahme-gelesen" label={gelesenText(recht)} checked={gelesen} onChange={(e) => setGelesen(e.target.checked)} />
            )}
            {recht?.verbraucher && (
              <CheckboxField
                id="annahme-verlangt"
                label={<span>{verlangenText(firma)} <span className="text-ink-muted">(freiwillig)</span></span>}
                checked={verlangt}
                onChange={(e) => setVerlangt(e.target.checked)}
              />
            )}
            <CheckboxField
              id="annahme-bestaetigt"
              label="Ich nehme dieses Angebot verbindlich an."
              checked={bestaetigt}
              onChange={(e) => setBestaetigt(e.target.checked)}
            />
            <SignaturePad ref={feld} titel="Ihre Unterschrift" onChange={setUnterschrieben} />
          </>
        ) : (
          <TextareaField
            id="annahme-grund"
            label="Grund (freiwillig)"
            maxLength={GRUND_MAX}
            value={grund}
            onChange={(e) => setGrund(e.target.value)}
          />
        )}
        <p className="text-meta text-ink-muted">
          Gespeichert werden Name{art === 'annehmen' ? `, Unterschrift${recht?.verbraucher ? ', E-Mail' : ''}` : ', Grund'} und
          Zeitpunkt — keine IP-Adresse, kein Gerät.
        </p>
        {fehler && (
          <Hinweiszeile stufe="fehl" role="alert">
            <p>{fehler}</p>
          </Hinweiszeile>
        )}
        {/* Am Handy untereinander, die Hauptaktion oben und beide gleich breit (E72, R7). */}
        <div className="fuss-aktionen">
          {art === 'annehmen' ? (
            <>
              <Button type="button" variant="ghost" onClick={() => { setArt('ablehnen'); setFehler(null); }}>
                Ablehnen …
              </Button>
              <Button type="submit" loading={laeuft}>Zahlungspflichtig annehmen</Button>
            </>
          ) : (
            <>
              <Button type="button" variant="ghost" onClick={() => { setArt('annehmen'); setFehler(null); }}>
                Zurück
              </Button>
              <Button type="submit" variant="danger" loading={laeuft}>Angebot ablehnen</Button>
            </>
          )}
        </div>
      </form>
    </Card>
  );
}

/** Schon entschieden — durch diese Anfrage oder eine frühere; dazu Rücknahme und Widerruf (K-8). */
function Entschieden({ seite, schluessel, onSeite }: { seite: MitStand; schluessel: string; onSeite: (s: Seite) => void }) {
  const am = seite.entschiedenAm ? zeitpunkt(Date.parse(seite.entschiedenAm)) : '';
  const firma = seite.stand.aussteller.name || 'der Betrieb';
  const kontakt = seite.stand.aussteller.contactLine?.trim();

  if (seite.zustand === 'vertrag_widerrufen') {
    const wann = seite.widerrufenAm ? zeitpunkt(Date.parse(seite.widerrufenAm)) : '';
    return (
      <Card title="Widerrufen" className="recht-blatt">
        <div role="status" className="space-y-2 pt-1 text-fliess text-ink">
          <p>
            {/*
              „Gesendet“ steht nur, was gesendet ist (24.12.2026). Ohne Mailversand
              oder Antwortadresse gibt es gar keinen Versandstand — die Seite las
              das als versendet, sobald jemand sie neu lud.
            */}
            {seite.widerrufBestaetigung === 'versendet'
              ? `Sie haben den Vertrag am ${wann} widerrufen. Die Eingangsbestätigung wurde an ${seite.widerrufEmail ?? 'Ihre E-Mail-Adresse'} gesendet.`
              : seite.widerrufBestaetigung === 'laeuft'
                ? `Sie haben den Vertrag am ${wann} widerrufen. Die Eingangsbestätigung wird an ${seite.widerrufEmail ?? 'Ihre E-Mail-Adresse'} gesendet.`
                : `Sie haben den Vertrag am ${wann} widerrufen. Die Eingangsbestätigung an ${seite.widerrufEmail ?? 'Ihre E-Mail-Adresse'} ließ sich nicht sofort senden — ${firma} sendet sie Ihnen nach.`}
          </p>
          {kontakt && <p className="text-meta text-ink-muted">Fragen dazu beantwortet {firma}: {kontakt}</p>}
        </div>
      </Card>
    );
  }

  if (seite.zustand === 'zurueckgenommen') {
    // Der Tag in Wien — ein Zeitpunkt kurz nach Mitternacht gehört zum neuen Tag, nicht zum UTC-Tag davor.
    const tagInWien = (iso?: string) => (iso ? datumAT(new Date(Date.parse(iso)).toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' })) : '');
    const seit = tagInWien(seite.zurueckgenommenAm);
    const tag = tagInWien(seite.entschiedenAm);
    return (
      <Card title="Nicht mehr beauftragt" className="recht-blatt">
        <div role="status" className="space-y-2 pt-1 text-fliess text-ink">
          <p>
            Sie haben dieses Angebot am {tag} angenommen. {firma} führt es seit {seit} nicht mehr als Auftrag. Ihr
            Nachweis der Annahme (Name, Unterschrift, Zeitpunkt) bleibt bei {firma} gespeichert.
            {kontakt ? ` Fragen dazu beantwortet ${firma}: ${kontakt}.` : ` Fragen dazu beantwortet ${firma}.`}
          </p>
          {seite.widerrufBis && <Widerruf seite={seite} schluessel={schluessel} onSeite={onSeite} />}
        </div>
      </Card>
    );
  }

  const angenommen = seite.zustand === 'angenommen';
  return (
    <Card title={angenommen ? 'Angenommen' : 'Abgelehnt'} className="recht-blatt">
      <div role="status" className="space-y-2 pt-1 text-fliess text-ink">
        {seite.neu ? (
          <p>
            {angenommen
              ? `Vielen Dank. Sie haben das Angebot am ${am} verbindlich angenommen${seite.name ? ` (${seite.name})` : ''}.`
              : `Sie haben das Angebot am ${am} abgelehnt${seite.name ? ` (${seite.name})` : ''}.`}
          </p>
        ) : (
          <p>
            {angenommen ? 'Bereits angenommen' : 'Bereits abgelehnt'} am {am}
            {seite.name ? ` von ${seite.name}` : ''}.
          </p>
        )}
        {angenommen && seite.email && (
          <p>
            {seite.bestaetigung === 'versendet'
              ? `Die Bestätigung mit den Rechtstexten wurde an ${seite.email} gesendet.`
              : seite.bestaetigung === 'laeuft'
                ? `Die Bestätigung mit den Rechtstexten wird an ${seite.email} gesendet.`
                : `Die Bestätigung an ${seite.email} ließ sich nicht sofort senden — ${firma} sendet sie Ihnen nach.`}
          </p>
        )}
        <p className="text-meta text-ink-muted">
          {angenommen
            ? 'Bitte bewahren Sie das Angebot als PDF auf. Der Betrieb hat Ihre Annahme erhalten.'
            : 'Der Betrieb hat Ihre Antwort erhalten.'}
        </p>
        {angenommen && seite.widerrufBis && <Widerruf seite={seite} schluessel={schluessel} onSeite={onSeite} />}
      </div>
    </Card>
  );
}

/**
 * DIE RÜCKTRITTSFUNKTION (§ 13a FAGG, K-4 Nr. 6): gut sichtbar, ohne
 * Anmeldung, solange die Frist läuft. „Vertrag widerrufen“ → Name, Angebot,
 * E-Mail → „Widerruf bestätigen“.
 */
function Widerruf({ seite, schluessel, onSeite }: { seite: MitStand; schluessel: string; onSeite: (s: Seite) => void }) {
  const [offen, setOffen] = useState(false);
  const [name, setName] = useState(seite.name ?? '');
  const [email, setEmail] = useState(seite.email ?? '');
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function bestaetigen() {
    setFehler(null);
    const f = widerrufFehler({ name, email });
    if (f) {
      setFehler(f);
      return;
    }
    setLaeuft(true);
    try {
      const a = await annahmeAnfrage({ aktion: 'widerrufen', schluessel, name: name.trim(), email: email.trim() });
      if (a.zustand === 'fehler') setFehler(a.grund);
      else onSeite(a);
    } catch (e) {
      setFehler(grundAus(e, 'Das hat nicht geklappt — bitte erneut versuchen.'));
    } finally {
      setLaeuft(false);
    }
  }

  if (!offen) {
    return (
      <div className="space-y-2 border-t border-line pt-3">
        <p className="text-meta text-ink-muted">
          Sie können den Vertrag bis {datumAT(seite.widerrufBis)} ohne Angabe von Gründen widerrufen.
        </p>
        <Button variant="secondary" onClick={() => setOffen(true)}>Vertrag widerrufen</Button>
      </div>
    );
  }
  return (
    <form
      className="formular space-y-4 border-t border-line pt-3"
      noValidate
      aria-label="Vertrag widerrufen"
      onSubmit={(e) => {
        e.preventDefault();
        void bestaetigen();
      }}
    >
      <p className="teil-titel">Vertrag widerrufen</p>
      <InputField id="widerruf-angebot" label="Angebot" value={seite.stand.angebot.quoteNumber} readOnly />
      <InputField
        id="widerruf-name"
        label="Ihr Name"
        pflicht
        required
        autoComplete="name"
        maxLength={NAME_MAX}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <div>
        <InputField
          id="widerruf-email"
          type="email"
          label="Ihre E-Mail-Adresse"
          pflicht
          required
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-describedby="widerruf-email-hinweis"
        />
        <p id="widerruf-email-hinweis" className="mt-1 text-meta text-ink-muted">Dorthin geht sofort die Eingangsbestätigung.</p>
      </div>
      {fehler && (
        <Hinweiszeile stufe="fehl" role="alert">
          <p>{fehler}</p>
        </Hinweiszeile>
      )}
      <div className="fuss-aktionen">
        <Button type="button" variant="secondary" onClick={() => { setOffen(false); setFehler(null); }}>Abbrechen</Button>
        <Button type="submit" variant="danger" loading={laeuft}>Widerruf bestätigen</Button>
      </div>
    </form>
  );
}

function Angabe({ wort, children }: { wort: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-meta text-ink-muted">{wort}</dt>
      <dd className="mt-0.5 text-fliess text-ink">{children}</dd>
    </div>
  );
}
