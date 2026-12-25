import { useState, type FormEvent } from 'react';
import { useAuth } from '@/app/AuthContext';
import Card from '@/components/Card';
import Speicherleiste from '@/components/Speicherleiste';
import { ErrorState } from '@/components/States';
import { InputField, TextareaField } from '@/components/Field';
import { useToast } from '@/components/Toast';
import { updateCompany } from '@/lib/db/company';
import { grundAus } from '@/lib/fehlerGrund';
import { useInhaltUebernehmen } from '@/lib/useInhaltUebernehmen';
import {
  PLATZHALTER, STANDARD_VORLAGEN, adresseFehler, betreffFehler, unbekanntePlatzhalter, type BelegArt, type MailVorlagen,
} from '@shared/belegMail';

/**
 * BELEGE PER MAIL — JE BETRIEB (F16): die Antwortadresse und die Vorlagen für
 * Betreff und Text. Abgesendet wird über die Adresse der Plattform (damit
 * die Mail nicht als gefälscht im Spam landet); der Name des Betriebs steht
 * als Absender, Antworten und die Kopie gehen an die Antwortadresse.
 *
 * Eine leere Vorlage heißt „Standard“ — gespeichert wird dann nichts, und
 * eine bessere Standardvorlage erreicht den Betrieb später von selbst.
 */

const ARTEN: { art: BelegArt; titel: string }[] = [
  { art: 'rechnung', titel: 'Rechnung' },
  { art: 'angebot', titel: 'Angebot' },
  { art: 'mahnung', titel: 'Mahnung' },
  { art: 'bestellung', titel: 'Bestellung' },
];

export default function BelegMailEinstellungen({ bearbeiten }: { bearbeiten: boolean }) {
  const { user, company, reloadCompany } = useAuth();
  const toast = useToast();
  const [antwort, setAntwort] = useState('');
  const [vorlagen, setVorlagen] = useState<Record<BelegArt, { betreff: string; text: string }>>({
    rechnung: { betreff: '', text: '' }, angebot: { betreff: '', text: '' }, mahnung: { betreff: '', text: '' },
    bestellung: { betreff: '', text: '' },
  });
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  const gespeichert = () => {
    const v = company?.belegMailVorlagen ?? {};
    return {
      antwort: company?.belegMailAntwort ?? '',
      vorlagen: {
        rechnung: { betreff: v.rechnung?.betreff ?? '', text: v.rechnung?.text ?? '' },
        angebot: { betreff: v.angebot?.betreff ?? '', text: v.angebot?.text ?? '' },
        mahnung: { betreff: v.mahnung?.betreff ?? '', text: v.mahnung?.text ?? '' },
        bestellung: { betreff: v.bestellung?.betreff ?? '', text: v.bestellung?.text ?? '' },
      },
    };
  };
  const uebernehmen = (g = gespeichert()) => {
    setAntwort(g.antwort);
    setVorlagen(g.vorlagen);
  };
  // Nur, wenn sich diese Werte geändert haben: auch andere Karten der Seite laden den Betrieb neu.
  useInhaltUebernehmen(gespeichert(), uebernehmen);

  if (!bearbeiten) {
    return (
      <Card title="Belege per Mail" hint="Antwortadresse und Vorlagen pflegt die Geschäftsführung.">
        <p className="text-fliess text-ink">
          {company?.belegMailAntwort
            ? `Antworten und die Kopie gehen an ${company.belegMailAntwort}.`
            : 'Noch keine Antwortadresse eingetragen — bis dahin gehen keine Belege per Mail hinaus.'}
        </p>
      </Card>
    );
  }

  const adressGrund = antwort.trim() ? adresseFehler(antwort) : null;
  const vorlagenGrund = ARTEN.map(({ art, titel }) => {
    const v = vorlagen[art];
    if (v.betreff.trim() && betreffFehler(v.betreff)) return `${titel}: ${betreffFehler(v.betreff)}`;
    if (v.text.length > 10_000) return `${titel}: Der Text ist zu lang (höchstens 10.000 Zeichen).`;
    const unbekannt = unbekanntePlatzhalter(art, `${v.betreff}\n${v.text}`);
    return unbekannt.length > 0 ? `${titel}: unbekannte Platzhalter ${unbekannt.map((p) => `{${p}}`).join(', ')}` : null;
  }).find(Boolean) ?? null;

  async function speichern(e: FormEvent) {
    e.preventDefault();
    if (!user || adressGrund || vorlagenGrund) return;
    setLaeuft(true);
    setFehler(null);
    const neu: MailVorlagen = {};
    for (const { art } of ARTEN) {
      const v = vorlagen[art];
      const teil = { ...(v.betreff.trim() ? { betreff: v.betreff.trim() } : {}), ...(v.text.trim() ? { text: v.text } : {}) };
      if (Object.keys(teil).length > 0) neu[art] = teil;
    }
    try {
      await updateCompany(user.companyId, {
        belegMailAntwort: antwort.trim() || null,
        belegMailVorlagen: Object.keys(neu).length > 0 ? neu : null,
      });
      await reloadCompany();
      toast.success('Einstellungen für Belege per Mail gespeichert');
    } catch (err) {
      setFehler(grundAus(err, 'Die Einstellungen für Belege per Mail konnten nicht gespeichert werden.'));
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <form onSubmit={speichern} className="space-y-6">
      <Card
        title="Belege per Mail"
        hint={
          <>
            Rechnungen, Mahnungen und Angebote gehen aus der App per Mail an den Kunden, Bestellungen an den Großhändler — mit dem PDF im Anhang. Abgesendet wird
            über die Adresse von Senklot mit dem Namen des Betriebs; Antworten gehen an die Antwortadresse, und
            dorthin geht auf Wunsch die Kopie. Leere Vorlagen heißen „Standard“. Platzhalter: bei der Rechnung{' '}
            {PLATZHALTER.rechnung.map((p) => `{${p}}`).join(', ')}; beim Angebot {PLATZHALTER.angebot.map((p) => `{${p}}`).join(', ')};
            bei der Mahnung {PLATZHALTER.mahnung.map((p) => `{${p}}`).join(', ')} — {'{titel}'} ist „Zahlungserinnerung“,
            „Mahnung“ oder „Letzte Mahnung“; bei der Bestellung {PLATZHALTER.bestellung.map((p) => `{${p}}`).join(', ')}.
            Eine Zeile mit {'{link}'} fällt weg, wenn kein Annahme-Link mitgeht; ebenso jede andere Zeile, deren Angabe fehlt.
          </>
        }
      >
        <div className="formular space-y-4">
          <div>
            <InputField
              id="beleg-mail-antwort"
              label="Antwortadresse"
              type="email"
              autoComplete="email"
              value={antwort}
              onChange={(e) => setAntwort(e.target.value)}
              aria-invalid={!!adressGrund || undefined}
              aria-describedby="beleg-mail-antwort-hinweis"
            />
            <p id="beleg-mail-antwort-hinweis" className={`mt-1 text-meta ${adressGrund ? 'text-danger' : 'text-ink-muted'}`}>
              {adressGrund ?? 'Ohne Antwortadresse geht kein Beleg per Mail hinaus — sonst landeten die Antworten bei Senklot.'}
            </p>
          </div>
          {ARTEN.map(({ art, titel }) => (
            <fieldset key={art} className="space-y-3 border-t border-line pt-4">
              <legend className="section-label">{`Vorlage ${titel}`}</legend>
              <InputField
                id={`beleg-mail-${art}-betreff`}
                label="Betreff"
                placeholder={STANDARD_VORLAGEN[art].betreff}
                value={vorlagen[art].betreff}
                onChange={(e) => setVorlagen((v) => ({ ...v, [art]: { ...v[art], betreff: e.target.value } }))}
              />
              <TextareaField
                id={`beleg-mail-${art}-text`}
                label="Text"
                rows={8}
                placeholder={STANDARD_VORLAGEN[art].text}
                value={vorlagen[art].text}
                onChange={(e) => setVorlagen((v) => ({ ...v, [art]: { ...v[art], text: e.target.value } }))}
              />
            </fieldset>
          ))}
          {vorlagenGrund && <p role="alert" className="text-meta text-danger">{vorlagenGrund}</p>}
        </div>
      </Card>
      {fehler && <ErrorState message={fehler} />}
      {/* Die Speicherleiste erscheint erst bei einer Änderung (U1). */}
      <Speicherleiste
        geaendert={JSON.stringify({ antwort, vorlagen }) !== JSON.stringify(gespeichert())}
        speichert={laeuft}
        gesperrt={!!adressGrund || !!vorlagenGrund}
        onVerwerfen={() => { setFehler(null); uebernehmen(); }}
        speichernText="Belege per Mail speichern"
      />
    </form>
  );
}
