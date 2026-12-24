import { useState } from 'react';
import type { AppUser, Assignment } from '@/types';
import type { WithId } from '@/lib/db/core';
import { einsatzUmplanen } from '@/lib/db/assignments';
import { grundAus } from '@/lib/fehlerGrund';
import Angaben from '@/components/Angaben';
import BottomSheet from '@/components/BottomSheet';
import Button from '@/components/Button';
import { useToast } from '@/components/Toast';
import { List, ListRow } from '@/components/ListRow';
import { EmptyState } from '@/components/States';
import Hinweiszeile from '@/components/Hinweiszeile';
import Schalter from '@/components/Schalter';
import { stufeImEinsatz } from './stufeImEinsatz';
import { tagLang } from './wochenTermine';
import { tagKurz } from './planTypen';

/** Wer da ist, einspringen kann, und was an dem Tag noch zu ihm zu sagen ist („abwesend 13:00–17:00“). */
export interface Freier {
  person: AppUser;
  zusatz?: string | null;
}

/** Ein weiterer Tag, an dem dieselbe Person auf derselben Baustelle steht und fehlt. */
export interface WeitererFehltag {
  einsatz: WithId<Assignment>;
  /** Ist diese Person an dem Tag frei? */
  frei: (uid: string) => boolean;
}

/**
 * „ERSETZEN“ (D4-C1, Durchsicht 23.11.2026): einer fällt aus, ein anderer
 * übernimmt. Bis dahin hieß das: „Einsatz bearbeiten“ öffnen, zwei Haken in
 * der Mitarbeiterliste umsetzen, bis zum Speichern rollen. Hier stehen die
 * Freien des Tages, und ein Tipp tauscht.
 *
 * ÜBER `einsatz_umplanen`, NICHT LÖSCHEN UND ANLEGEN: Aufgabe, Uhrzeit und
 * Rüstliste bleiben am Einsatz, und die Datenbank prüft noch einmal, ob der
 * Neue da ist.
 *
 * OHNE „RÜCKGÄNGIG“: zurück hieße, jemanden einzuteilen, der nicht da ist —
 * das weist die Datenbank ab. Wer sich vertippt, ersetzt über „Verschieben …“.
 */
export default function ErsatzFenster({
  einsatz,
  titel,
  fehlt,
  freie,
  weitere = [],
  onClose,
}: {
  einsatz: WithId<Assignment>;
  titel: string;
  fehlt: { name: string; person?: AppUser; grund: string | null };
  freie: Freier[];
  weitere?: WeitererFehltag[];
  onClose: () => void;
}) {
  const toast = useToast();
  const [auchWeitere, setAuchWeitere] = useState(false);
  const [laeuft, setLaeuft] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  const stufe = (u: AppUser) => stufeImEinsatz(false, u);
  // Wer dieselbe Einstufung hat, steht oben: meistens ist genau der gesucht.
  const gesucht = fehlt.person ? stufe(fehlt.person) : null;
  const sortiert = [...freie].sort((a, b) =>
    Number(stufe(b.person) === gesucht) - Number(stufe(a.person) === gesucht)
    || a.person.name.localeCompare(b.person.name, 'de'));

  async function ersetzen(neu: AppUser) {
    if (laeuft) return;
    setLaeuft(neu.uid);
    setFehler(null);
    try {
      await einsatzUmplanen(einsatz.id, einsatz.date, neu.uid, false);
    } catch (e) {
      setFehler(grundAus(e, 'Der Einsatz ließ sich nicht umplanen.'));
      setLaeuft(null);
      return;
    }
    const auch: string[] = [];
    const offen: string[] = [];
    for (const w of auchWeitere ? weitere : []) {
      const tag = tagText(w.einsatz.date);
      if (!w.frei(neu.uid)) {
        offen.push(`${tag} (${neu.name} ist da nicht frei)`);
        continue;
      }
      try {
        await einsatzUmplanen(w.einsatz.id, w.einsatz.date, neu.uid, false);
        auch.push(tag);
      } catch (e) {
        offen.push(`${tag} (${grundAus(e, 'ließ sich nicht umplanen')})`);
      }
    }
    const text = `${neu.name} statt ${fehlt.name}: ${titel}, ${[tagLang(einsatz.date), ...auch].join(', ')}`;
    // Was offen blieb, muss jemand noch lösen — dann keine reine Erfolgsmeldung.
    if (offen.length > 0) toast.info(`${text}. Nicht ersetzt: ${offen.join('; ')}`);
    else toast.success(text);
    onClose();
  }

  return (
    <BottomSheet open onClose={onClose} label="Einsatz ersetzen" titel="Einsatz ersetzen" auchBreit>
      <div className="space-y-3">
        <p className="fenster-ueber">{titel} · {tagLang(einsatz.date)}</p>
        <Hinweiszeile stufe="warn">
          <p>
            <strong>{fehlt.name}</strong> fehlt an diesem Tag{fehlt.grund && fehlt.grund !== 'abwesend' ? ` (${fehlt.grund})` : ''}.
            Aufgabe, Uhrzeit und Rüstliste bleiben am Einsatz.
          </p>
        </Hinweiszeile>
        {fehler && <p role="alert" className="text-meta text-danger">{fehler}</p>}
        {weitere.length > 0 && freie.length > 0 && (
          <Schalter
            id="ersatz-weitere"
            label={
              weitere.length <= 4
                ? `Auch am ${weitere.map((w) => tagText(w.einsatz.date)).join(', ')}`
                : `Auch an den ${weitere.length} weiteren Fehltagen bis ${tagText(weitere[weitere.length - 1].einsatz.date)}`
            }
            an={auchWeitere}
            onChange={setAuchWeitere}
          />
        )}
        {sortiert.length === 0 ? (
          <EmptyState>
            An diesem Tag ist niemand frei. Wer schon auf einer anderen Baustelle steht, lässt sich über
            „Verschieben …“ oder „Einsatz bearbeiten“ dazu einteilen.
          </EmptyState>
        ) : (
          <>
            <h3 className="text-meta text-ink-muted">Frei an diesem Tag</h3>
            <List>
              {sortiert.map(({ person, zusatz }) => (
                <ListRow
                  key={person.uid}
                  title={person.name}
                  subtitle={<Angaben teile={[person.role === 'Projektleiter' ? 'Projektleitung' : stufe(person), zusatz]} />}
                >
                  {/* Ein Knopf, nicht die ganze Zeile: der Tipp tauscht sofort, ohne „Rückgängig“. */}
                  <Button
                    variant="secondary"
                    aria-label={`${person.name} einteilen`}
                    disabled={laeuft !== null}
                    onClick={() => void ersetzen(person)}
                  >
                    {laeuft === person.uid ? 'Wird eingeteilt …' : 'Einteilen'}
                  </Button>
                </ListRow>
              ))}
            </List>
          </>
        )}
      </div>
    </BottomSheet>
  );
}

/** „Do. 03.09.“ */
function tagText(iso: string): string {
  const { wochentag, datum } = tagKurz(iso);
  return `${wochentag} ${datum}`;
}
