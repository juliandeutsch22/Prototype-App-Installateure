import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '@/app/AuthContext';
import Card from '@/components/Card';
import Button from '@/components/Button';
import Hinweiszeile from '@/components/Hinweiszeile';
import Speicherleiste from '@/components/Speicherleiste';
import { ErrorState } from '@/components/States';
import { TextareaField } from '@/components/Field';
import { useToast } from '@/components/Toast';
import { updateCompany } from '@/lib/db/company';
import { annahmeAgbKopf, annahmeAgbSpeichern } from '@/lib/db/angebotLinks';
import { grundAus } from '@/lib/fehlerGrund';
import { useInhaltUebernehmen } from '@/lib/useInhaltUebernehmen';
import { base64 } from '@shared/smtp';
import {
  AGB_PDF_MAX_BYTES, AGB_TEXT_MAX, BELEHRUNG_MAX, MUSTER_BELEHRUNG, MUSTER_FASSUNG, MUSTER_FORMULAR,
  PLATZHALTER_UNTERNEHMER, PFLICHTSATZ_ONLINE, belehrungVeraltet, mitTelefon, textFuellen, unternehmerAngabe,
} from '@shared/annahmeRecht';

/**
 * RECHTSTEXTE DER ANNAHME PER LINK — JE BETRIEB (K-4, A-9).
 *
 * Geschäftsbedingungen als Text und/oder PDF: Senklot bringt dafür KEINEN
 * Mustertext mit — was in den AGB steht, ist Vertragsgestaltung des Betriebs
 * (benannte Grenze, Grund: liegt beim Betrieb). Die Rücktrittsbelehrung ist
 * mit dem Muster nach Anhang I FAGG vorbelegt; der Betrieb darf ergänzen,
 * „Auf Muster zurücksetzen“ stellt den Wortlaut wieder her. Gespeichert wird
 * nur eine Abweichung — gleich dem Muster heißt „Muster“, und ein
 * berichtigtes Muster erreicht den Betrieb dann von selbst.
 *
 * Was hier steht, gilt für NEUE Links: ein schon erzeugter Link trägt die
 * Texte von damals im Schnappschuss (Prüfsumme).
 */
/** Die Bytes einer Datei — über `FileReader`, den jeder Browser kennt, auch ältere Safari (wie das Belegarchiv). */
function dateiBytes(datei: Blob): Promise<Uint8Array> {
  return new Promise((fertig, fehler) => {
    const leser = new FileReader();
    leser.onload = () => fertig(new Uint8Array(leser.result as ArrayBuffer));
    leser.onerror = () => fehler(leser.error);
    leser.readAsArrayBuffer(datei);
  });
}

export default function AnnahmeRechtstexte({ bearbeiten }: { bearbeiten: boolean }) {
  const { user, company, reloadCompany } = useAuth();
  const toast = useToast();
  const [agbText, setAgbText] = useState('');
  const [belehrung, setBelehrung] = useState(MUSTER_BELEHRUNG);
  const [pdf, setPdf] = useState<{ name: string; bytes: number } | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [laedtHoch, setLaedtHoch] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const dateiFeld = useRef<HTMLInputElement>(null);

  const gespeichert = () => ({ agbText: company?.annahmeAgbText ?? '', belehrung: company?.annahmeBelehrung ?? MUSTER_BELEHRUNG });
  const uebernehmen = (g = gespeichert()) => {
    setAgbText(g.agbText);
    setBelehrung(g.belehrung);
  };
  // Nur, wenn sich die Texte selbst geändert haben: das PDF und die Karte „Belege per Mail“ laden den Betrieb neu.
  useInhaltUebernehmen(gespeichert(), uebernehmen);

  useEffect(() => {
    let weg = false;
    const sha = company?.annahmeAgbPdf;
    if (!sha) {
      setPdf(null);
      return;
    }
    annahmeAgbKopf(sha)
      .then((k) => { if (!weg) setPdf(k); })
      .catch(() => { if (!weg) setPdf({ name: 'AGB.pdf', bytes: 0 }); });
    return () => { weg = true; };
  }, [company?.annahmeAgbPdf]);

  const unternehmer = unternehmerAngabe(company ?? {}, company?.belegMailAntwort);
  const ohneAntwort = !company?.belegMailAntwort;

  if (!bearbeiten) {
    return (
      <Card title="Annahme per Link: Rechtstexte" hint="Geschäftsbedingungen und Rücktrittsbelehrung pflegt die Geschäftsführung.">
        <p className="text-fliess text-ink">
          {company?.annahmeAgbText || company?.annahmeAgbPdf ? 'Geschäftsbedingungen hinterlegt.' : 'Keine Geschäftsbedingungen hinterlegt.'}{' '}
          {company?.annahmeBelehrung ? 'Rücktrittsbelehrung ergänzt.' : 'Rücktrittsbelehrung nach dem Muster.'}
        </p>
      </Card>
    );
  }

  const agbGrund = Array.from(agbText).length > AGB_TEXT_MAX ? `Höchstens ${AGB_TEXT_MAX.toLocaleString('de-AT')} Zeichen.` : null;
  const belehrungGrund = Array.from(belehrung).length > BELEHRUNG_MAX ? `Höchstens ${BELEHRUNG_MAX.toLocaleString('de-AT')} Zeichen.` : null;
  const istMuster = belehrung.trim() === '' || belehrung.trim() === MUSTER_BELEHRUNG.trim();
  const veraltet = !istMuster && belehrungVeraltet(belehrung);

  async function speichern(e: FormEvent) {
    e.preventDefault();
    if (!user || agbGrund || belehrungGrund) return;
    setLaeuft(true);
    setFehler(null);
    try {
      await updateCompany(user.companyId, {
        annahmeAgbText: agbText.trim() ? agbText : null,
        annahmeBelehrung: istMuster ? null : belehrung,
      });
      await reloadCompany();
      toast.success('Rechtstexte gespeichert — sie gelten für neue Annahme-Links');
    } catch (err) {
      setFehler(grundAus(err, 'Die Rechtstexte konnten nicht gespeichert werden.'));
    } finally {
      setLaeuft(false);
    }
  }

  async function hochladen(datei: File | undefined) {
    if (!datei) return;
    setFehler(null);
    if (datei.size > AGB_PDF_MAX_BYTES) {
      setFehler('Die Datei ist größer als 2 MB.');
      return;
    }
    setLaedtHoch(true);
    try {
      const inhalt = await dateiBytes(datei);
      const r = await annahmeAgbSpeichern(datei.name, base64(inhalt));
      setPdf({ name: r.name, bytes: r.bytes });
      await reloadCompany();
      toast.success('Geschäftsbedingungen (PDF) gespeichert');
    } catch (err) {
      setFehler(grundAus(err, 'Die Datei konnte nicht gespeichert werden.'));
    } finally {
      setLaedtHoch(false);
    }
  }

  async function pdfEntfernen() {
    if (!user) return;
    setFehler(null);
    try {
      await updateCompany(user.companyId, { annahmeAgbPdf: null });
      await reloadCompany();
      toast.success('Das PDF gilt für neue Links nicht mehr');
    } catch (err) {
      setFehler(grundAus(err, 'Das PDF ließ sich nicht entfernen.'));
    }
  }

  return (
    <form onSubmit={speichern} className="space-y-6">
      <Card
        title="Annahme per Link: Rechtstexte"
        hint={
          <>
            Die Texte stehen auf der Annahmeseite vor der Erklärung, gehen in den Stand jedes neuen Links ein (von der
            Prüfsumme gedeckt) und in die Bestätigung an den Kunden. Verbraucher — Kundenart „privat“, oder ohne Angabe
            und ohne UID — sehen dazu die Rücktrittsbelehrung, das Muster-Widerrufsformular und „Vertrag widerrufen“;
            ihre Annahme braucht eine E-Mail-Adresse. Unternehmer sehen nur die Geschäftsbedingungen. Schon erzeugte
            Links behalten ihre Texte. Muster-AGB und Zusatzblätter für Verbrauchergeschäfte stellt die Bundesinnung
            ihren Mitgliedern auf wko.at bereit.
          </>
        }
      >
        <div className="formular space-y-4">
          {ohneAntwort && (
            <Hinweiszeile stufe="warn">
              <p>
                Ohne Antwortadresse unter „Belege per Mail“ geht die Bestätigung an Verbraucher nicht hinaus — sie
                ist nach dem FAGG nötig. Bitte dort eine Adresse eintragen.
              </p>
            </Hinweiszeile>
          )}
          {!mitTelefon(company?.contactLine) && (
            <Hinweiszeile
              stufe="warn"
              einzelheiten={<p>
                Die Rücktrittsbelehrung muss Name, Anschrift, Telefonnummer und E-Mail-Adresse nennen. Eine Ergänzung gilt
                für neue Links.
              </p>}
            >
              <p>In den Firmendaten fehlt unter „Kontakt (eine Zeile)“ eine Telefonnummer.</p>
            </Hinweiszeile>
          )}
          <div>
            <TextareaField
              id="annahme-agb-text"
              label="Geschäftsbedingungen (Text)"
              rows={8}
              value={agbText}
              onChange={(e) => setAgbText(e.target.value)}
              aria-invalid={!!agbGrund || undefined}
              aria-describedby="annahme-agb-hinweis"
            />
            <p id="annahme-agb-hinweis" className={`mt-1 text-meta ${agbGrund ? 'text-danger' : 'text-ink-muted'}`}>
              {agbGrund ?? 'Leer: keine Geschäftsbedingungen als Text. Senklot bringt keinen Mustertext mit — die Bedingungen sind Sache des Betriebs.'}
            </p>
          </div>
          <div className="space-y-2">
            <p className="text-meta text-ink-muted">Geschäftsbedingungen (PDF, höchstens 2 MB)</p>
            {pdf ? (
              <p className="text-fliess text-ink">
                {pdf.name}{pdf.bytes ? ` · ${(pdf.bytes / 1024).toLocaleString('de-AT', { maximumFractionDigits: 0 })} KB` : ''}
              </p>
            ) : (
              <p className="text-fliess text-ink-muted">Kein PDF hinterlegt.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <input
                ref={dateiFeld}
                id="annahme-agb-pdf"
                type="file"
                accept="application/pdf,.pdf"
                className="sr-only"
                aria-label="Geschäftsbedingungen als PDF auswählen"
                onChange={(e) => {
                  const datei = e.target.files?.[0];
                  // Zurücksetzen, damit dieselbe Datei ein zweites Mal gewählt werden kann.
                  e.target.value = '';
                  void hochladen(datei);
                }}
              />
              <Button type="button" variant="secondary" loading={laedtHoch} onClick={() => dateiFeld.current?.click()}>
                {pdf ? 'Anderes PDF hochladen' : 'PDF hochladen'}
              </Button>
              {pdf && <Button type="button" variant="ghost" onClick={() => void pdfEntfernen()}>PDF entfernen</Button>}
            </div>
          </div>
          <div>
            <TextareaField
              id="annahme-belehrung"
              label="Rücktrittsbelehrung für Verbraucher"
              rows={12}
              value={belehrung}
              onChange={(e) => setBelehrung(e.target.value)}
              aria-invalid={!!belehrungGrund || undefined}
              aria-describedby="annahme-belehrung-hinweis"
            />
            <p id="annahme-belehrung-hinweis" className={`mt-1 text-meta ${belehrungGrund ? 'text-danger' : 'text-ink-muted'}`}>
              {belehrungGrund ?? `${istMuster ? MUSTER_FASSUNG : veraltet ? 'Eigener Text' : `Ergänzt — ${MUSTER_FASSUNG}`}. ${PLATZHALTER_UNTERNEHMER} wird zu: ${unternehmer || '(Firmendaten fehlen)'}.`}
            </p>
            {veraltet && (
              <Hinweiszeile
                stufe="warn"
                einzelheiten={<p>
                  Es fehlt der Satz zum Widerruf über die Seite des Angebots („{PFLICHTSATZ_ONLINE} …“). Auf das Muster
                  zurücksetzen und die Ergänzung wieder anfügen.
                </p>}
              >
                <p>Dieser Text beruht nicht auf dem Muster, das seit 1.10.2026 gilt.</p>
              </Hinweiszeile>
            )}
            {!istMuster && (
              <Button type="button" variant="ghost" onClick={() => setBelehrung(MUSTER_BELEHRUNG)}>Auf Muster zurücksetzen</Button>
            )}
          </div>
          <div>
            <p className="text-meta text-ink-muted">Muster-Widerrufsformular (Anhang I Teil B, mit den Firmendaten)</p>
            <p className="mt-1 whitespace-pre-line text-meta text-ink">{textFuellen(MUSTER_FORMULAR, unternehmer)}</p>
          </div>
        </div>
      </Card>
      {fehler && <ErrorState message={fehler} />}
      <Speicherleiste
        geaendert={JSON.stringify({ agbText, belehrung: istMuster ? null : belehrung })
          !== JSON.stringify({ agbText: gespeichert().agbText, belehrung: company?.annahmeBelehrung ?? null })}
        speichert={laeuft}
        gesperrt={!!agbGrund || !!belehrungGrund}
        onVerwerfen={() => { setFehler(null); uebernehmen(); }}
        speichernText="Rechtstexte speichern"
      />
    </form>
  );
}
