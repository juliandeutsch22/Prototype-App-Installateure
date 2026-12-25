import { useState, type FormEvent } from 'react';
import { useAuth } from '@/app/AuthContext';
import Card from '@/components/Card';
import Speicherleiste from '@/components/Speicherleiste';
import { ErrorState } from '@/components/States';
import { TextareaField } from '@/components/Field';
import { useToast } from '@/components/Toast';
import { updateCompany } from '@/lib/db/company';
import { grundAus } from '@/lib/fehlerGrund';
import { menge } from '@/lib/menge';
import { useInhaltUebernehmen } from '@/lib/useInhaltUebernehmen';
import {
  ANGEBOTSTEXT_MAX, ANGEBOT_EINLEITUNG, ANGEBOT_SCHLUSS, BEDINGUNGEN_MAX, fremdePlatzhalter,
} from '@/features/quotes/angebotTexte';

/**
 * TEXTE DES ANGEBOTS — JE BETRIEB (Durchsicht 23.11.2026, A-8).
 *
 * Einleitung und Schlusstext sind mit den Sätzen von Senklot vorbelegt;
 * gespeichert wird nur eine Abweichung. Die Bedingungen sind eine Vorgabe:
 * jedes neue Angebot beginnt mit ihnen, geändert werden sie dort. Für
 * Zahlungs- und Ausführungsbedingungen bringt Senklot keinen Mustertext mit —
 * das ist Vertragsgestaltung des Betriebs, wie bei den AGB.
 */
export default function AngebotTexte({ bearbeiten }: { bearbeiten: boolean }) {
  const { user, company, reloadCompany } = useAuth();
  const toast = useToast();
  const gespeichert = () => ({
    einleitung: company?.angebotEinleitung ?? ANGEBOT_EINLEITUNG,
    schluss: company?.angebotSchluss ?? ANGEBOT_SCHLUSS,
    bedingungen: company?.angebotBedingungen ?? '',
  });
  const [texte, setTexte] = useState(gespeichert);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  // Nur, wenn sich diese Texte geändert haben: auch andere Karten der Seite laden den Betrieb neu.
  useInhaltUebernehmen(gespeichert(), (g = gespeichert()) => setTexte(g));

  if (!bearbeiten) {
    return (
      <Card title="Texte des Angebots" hint="Einleitung, Schlusstext und Bedingungen pflegt die Geschäftsführung.">
        <p className="text-fliess text-ink">
          {company?.angebotBedingungen ? 'Bedingungen für neue Angebote hinterlegt.' : 'Keine Bedingungen für neue Angebote hinterlegt.'}
        </p>
      </Card>
    );
  }

  const grund = (text: string, hoechstens: number) => {
    if (Array.from(text).length > hoechstens) return `Höchstens ${menge(hoechstens, 'Zeichen')}.`;
    const fremd = fremdePlatzhalter(text);
    return fremd.length > 0 ? `Unbekannter Platzhalter ${fremd.join(', ')} — es gibt nur {gueltig_bis}.` : null;
  };
  const gruende = {
    einleitung: grund(texte.einleitung, ANGEBOTSTEXT_MAX),
    schluss: grund(texte.schluss, ANGEBOTSTEXT_MAX),
    // Bedingungen stehen am Angebot und werden nicht gefüllt — dort gibt es gar keinen Platzhalter.
    bedingungen: Array.from(texte.bedingungen).length > BEDINGUNGEN_MAX ? `Höchstens ${menge(BEDINGUNGEN_MAX, 'Zeichen')}.` : null,
  };
  const gesperrt = Object.values(gruende).some(Boolean);

  async function speichern(e: FormEvent) {
    e.preventDefault();
    if (!user || gesperrt) return;
    setLaeuft(true);
    setFehler(null);
    const eigener = (text: string, vorgabe: string) => (text.trim() && text.trim() !== vorgabe ? text.trim() : null);
    try {
      await updateCompany(user.companyId, {
        angebotEinleitung: eigener(texte.einleitung, ANGEBOT_EINLEITUNG),
        angebotSchluss: eigener(texte.schluss, ANGEBOT_SCHLUSS),
        angebotBedingungen: eigener(texte.bedingungen, ''),
      });
      await reloadCompany();
      toast.success('Texte des Angebots gespeichert — Entwürfe und neue Angebote tragen sie');
    } catch (err) {
      setFehler(grundAus(err, 'Die Texte des Angebots konnten nicht gespeichert werden.'));
    } finally {
      setLaeuft(false);
    }
  }

  const feld = (name: keyof typeof texte, label: string, rows: number, hinweis: string) => (
    <div>
      <TextareaField
        id={`angebot-text-${name}`}
        label={label}
        rows={rows}
        value={texte[name]}
        onChange={(e) => setTexte((t) => ({ ...t, [name]: e.target.value }))}
        aria-invalid={!!gruende[name] || undefined}
        aria-describedby={`angebot-text-${name}-hinweis`}
      />
      <p id={`angebot-text-${name}-hinweis`} className={`mt-1 text-meta ${gruende[name] ? 'text-danger' : 'text-ink-muted'}`}>
        {gruende[name] ?? hinweis}
      </p>
    </div>
  );

  return (
    <form onSubmit={speichern} className="space-y-6">
      <Card
        title="Texte des Angebots"
        hint={
          <>
            Einleitung und Schlusstext stehen auf dem PDF jedes Angebots; ein versendetes behält die Texte seines Versands.
            Der Platzhalter {'{gueltig_bis}'} wird zum Ende der Bindefrist. Die Bedingungen — etwa Anzahlung, Zahlungsziel,
            Ausführungszeitraum oder der Verweis auf die AGB — stehen in jedem neuen Angebot schon da und lassen sich dort je
            Auftrag ändern. Der Kunde sieht sie auf dem PDF und auf der Seite des Annahme-Links.
          </>
        }
      >
        <div className="formular space-y-4">
          {feld('einleitung', 'Einleitung', 3, 'Über den Positionen. Leer: der Satz von Senklot.')}
          {feld('schluss', 'Schlusstext', 3, 'Am Ende des Angebots. Leer: der Satz von Senklot.')}
          {feld('bedingungen', 'Bedingungen für neue Angebote', 5, 'Leer: keine. Senklot bringt keinen Mustertext mit — die Bedingungen sind Sache des Betriebs.')}
        </div>
      </Card>
      {fehler && <ErrorState message={fehler} />}
      <Speicherleiste
        geaendert={JSON.stringify(texte) !== JSON.stringify(gespeichert())}
        speichert={laeuft}
        gesperrt={gesperrt}
        onVerwerfen={() => { setFehler(null); setTexte(gespeichert()); }}
        speichernText="Texte des Angebots speichern"
      />
    </form>
  );
}
