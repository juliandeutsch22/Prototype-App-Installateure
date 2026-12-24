import { useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import { useInhaltUebernehmen } from '@/lib/useInhaltUebernehmen';
import { nummernschemaSetzen } from '@/lib/db/company';
import { belegNummer, praefixeVon, schemaIm } from '@/lib/praefixe';
import Card from '@/components/Card';
import { InputField } from '@/components/Field';
import Schalter from '@/components/Schalter';
import Speicherleiste from '@/components/Speicherleiste';
import { ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';
import { grundAus } from '@/lib/fehlerGrund';

/** Wie die Datenbank (`nummernschema_setzen`). */
const HOECHSTENS = 9_999_999;

/**
 * DAS SCHEMA DER RECHNUNGSNUMMER (Durchsicht 23.11.2026, G-12).
 *
 * Eine eigene Karte mit eigenem Speichern: der Vorsatz darüber gilt sofort,
 * das Schema erst, wo ein Kreis neu beginnt. Ab wann, legt die Datenbank fest
 * und sagt es zurück — die Seite rät es nicht aus den geladenen Rechnungen.
 */
export default function RechnungsnummernKarte({ jahr, naechste }: {
  /** Das laufende Jahr des Servers und die Nummer, die er als nächste vergibt; `null`, solange beides fehlt. */
  jahr: number;
  naechste: number | null;
}) {
  const { user, company, reloadCompany } = useAuth();
  const toast = useToast();
  const schemata = company?.nummernschema;
  // Was zuletzt eingestellt wurde — auch, wenn es erst ab dem nächsten Jahr gilt.
  const gespeichert = schemaIm(schemata, Infinity);
  const [durchlaufend, setDurchlaufend] = useState(gespeichert.durchlaufend);
  const [beginn, setBeginn] = useState(String(gespeichert.beginn));
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const uebernehmen = (s: typeof gespeichert) => {
    setDurchlaufend(s.durchlaufend);
    setBeginn(String(s.beginn));
  };
  useInhaltUebernehmen(gespeichert, uebernehmen);

  const heute = schemaIm(schemata, jahr);
  const geplant = (schemata ?? []).find((s) => s.ab > jahr);
  const vorsatz = praefixeVon(company).rechnung;
  const zahl = Number(beginn);
  const gueltig = Number.isInteger(zahl) && zahl >= 1 && zahl <= HOECHSTENS;

  async function speichern() {
    if (!user) return;
    if (!gueltig) {
      setFehler('Die erste Nummer ist eine ganze Zahl ab 1.');
      return;
    }
    setFehler(null);
    setSpeichert(true);
    try {
      const ab = await nummernschemaSetzen(zahl, durchlaufend);
      await reloadCompany();
      toast.success(ab > jahr
        ? `Gespeichert — gilt ab 1. Jänner ${ab}, für ${jahr} gibt es schon Rechnungen`
        : 'Gespeichert — gilt ab der nächsten Rechnung');
    } catch (e) {
      setFehler(grundAus(e, 'Das Schema der Rechnungsnummern konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <Card
      title="Zählung der Rechnungsnummern"
      hint={
        <>
          Ab Werk beginnt der Kreis jedes Jahr bei 1001, mit dem Jahr in der Nummer. Hier stellst du
          die erste Nummer ein oder zählst über die Jahre durch; dann steht kein Jahr in der Nummer.
          Umgestellt wird nie mitten im Kreis: gibt es heuer schon eine Rechnung, gilt die neue Zählung
          ab dem nächsten 1. Jänner und lässt sich bis dahin ändern. Ausgestellte Rechnungen behalten
          ihre Nummer. Stornorechnungen zählen im selben Kreis. Wer umstellt, sagt es der Kanzlei.
        </>
      }
    >
      <div className="formular flex flex-col gap-4">
        <Schalter id="nummernDurchlaufend" label="Über die Jahre durchlaufend zählen" an={durchlaufend} onChange={setDurchlaufend} />
        <InputField
          id="nummernBeginn" type="number" tastatur="ganz" min="1" max={String(HOECHSTENS)}
          label={durchlaufend ? 'Erste Nummer' : 'Erste Nummer jedes Jahr'}
          value={beginn} onChange={(e) => setBeginn(e.target.value)}
        />
        <p className="text-meta text-ink-muted">
          {naechste !== null && <>Nächste Rechnung: <span>{belegNummer(vorsatz, heute.durchlaufend ? null : jahr, naechste)}</span>. </>}
          {geplant && (
            <>Ab 1. Jänner {geplant.ab}: <span>{belegNummer(vorsatz, geplant.durchlaufend ? null : geplant.ab, geplant.beginn)}</span>. </>
          )}
        </p>
        {fehler && <ErrorState message={fehler} />}
        <Speicherleiste
          geaendert={durchlaufend !== gespeichert.durchlaufend || beginn !== String(gespeichert.beginn)}
          speichert={speichert}
          onVerwerfen={() => { setFehler(null); uebernehmen(gespeichert); }}
          onSpeichern={() => void speichern()}
          speichernText="Zählung speichern"
        />
      </div>
    </Card>
  );
}
