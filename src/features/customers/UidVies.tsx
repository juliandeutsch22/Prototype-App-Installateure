import type { Customer, UidPruefung } from '@/types';
import { beiViesPruefbar } from '@shared/vies';
import { uidFehler, uidNormalisieren } from '@/lib/uid';
import Angaben, { Nummer } from '@/components/Angaben';
import Button from '@/components/Button';
import { Zustand } from '@/components/Badge';
import useUidVies, { type UidViesStand } from './useUidVies';

/** „02.10.2026, 22:15“ in Wiener Zeit. */
function zeitpunkt(ms: number): string {
  return new Date(ms).toLocaleString('de-AT', {
    timeZone: 'Europe/Vienna', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

/**
 * Warum eine Abfrage keine Abfrage-ID hat (Runde 3, G21). Seit dem
 * 06.10.2026 steht der Grund an der Abfrage; für ältere leitet er sich aus
 * der mitgeschickten eigenen UID ab — ohne sie vergibt VIES keine ID.
 */
function ohneIdGrund(p: Pick<UidPruefung, 'ohneIdGrund' | 'eigeneUid'>): string {
  if (p.ohneIdGrund) return p.ohneIdGrund;
  return p.eigeneUid
    ? 'VIES hat keine vergeben.'
    : 'Die eigene UID-Nummer ging nicht mit — sie fehlt in den Firmendaten, oder VIES kennt sie nicht.';
}

/**
 * DIE UID DES KUNDEN BEI VIES PRÜFEN — in der Kundenakte, unter den
 * Stammdaten (Entscheidung vom 02.10.2026; offene Punkte E2).
 *
 * Geprüft wird die GESPEICHERTE UID: der Nachweis gilt für die Nummer am
 * Kunden, nicht für das, was gerade im Feld steht. Wer sie ändert, speichert
 * zuerst.
 *
 * Gezeigt wird die letzte Abfrage zu dieser UID mit Ergebnis, Zeitpunkt laut
 * VIES und Abfrage-ID; frühere stehen eingeklappt darunter. Eine Abfrage zu
 * einer früheren UID des Kunden gilt nicht für die heutige und steht nur
 * dort.
 */
export default function UidVies({
  kunde, uidGeaendert, darfPruefen, stand,
}: {
  kunde: Customer & { id: string };
  stand?: UidViesStand;
  /** Im Formular steht eine andere UID als gespeichert. */
  uidGeaendert: boolean;
  /** Der Supportzugang liest mit, prüft aber nicht — die Abfrage schreibt in den Betrieb. */
  darfPruefen: boolean;
}) {
  const uid = uidNormalisieren(kunde.vatId);
  const eigenerStand = useUidVies(kunde, !stand);
  const { liste, laeuft, fehler, hinweis, pruefen } = stand ?? eigenerStand;

  /*
    OHNE PRÜFBARE UID BLEIBT DER BEREICH MEIST WEG — eine Privatperson hat
    keine. Bei einem Unternehmen sagt er, warum es nichts zu prüfen gibt
    (Runde 3, G21): vorher erschien er erst, wenn eine UID in richtiger Form
    gespeichert war, und niemand wusste, wo die Prüfung zu finden ist.
  */
  if (!uid) {
    return kunde.kundenart === 'unternehmen' ? (
      <Rahmen>
        <p className="text-meta text-ink-muted">Mit einer gespeicherten UID-Nummer lässt sie sich hier bei VIES prüfen.</p>
      </Rahmen>
    ) : null;
  }
  if (uidFehler(uid)) {
    return (
      <Rahmen>
        <p className="text-meta text-ink-muted">
          Die gespeicherte UID-Nummer hat nicht die richtige Form: {uidFehler(uid)} Geprüft wird sie, sobald sie stimmt.
        </p>
      </Rahmen>
    );
  }
  if (!beiViesPruefbar(uid)) {
    return (
      <Rahmen>
        <p className="text-meta text-ink-muted">
          Eine UID-Nummer außerhalb der EU lässt sich bei VIES nicht prüfen.
        </p>
      </Rahmen>
    );
  }

  const zurUid = (liste ?? []).filter((p) => p.uid === uid);
  const letzte = zurUid[0];
  const fruehere = zurUid.slice(1);

  return (
    <Rahmen>
      {liste === null ? (
        <p className="text-fliess text-ink-muted">Lädt …</p>
      ) : letzte ? (
        /*
          EINE ZEILE FÜR DEN ALLTAG, DER NACHWEIS EINEN TIPP DARUNTER (D2-T8,
          Durchsicht 23.11.2026). Abfrage-ID, Name und Anschrift laut VIES
          braucht die Betriebsprüfung, nicht der Anruf. FEHLT die ID, bleibt
          das offen: dann ist der Nachweis unvollständig.
        */
        <div className="space-y-0.5 text-fliess">
          <p className="flex flex-wrap items-center gap-x-2">
            <Zustand stand={letzte.gueltig ? 'erledigt' : 'schlecht'}>{letzte.gueltig ? 'Gültig' : 'Nicht gültig'}</Zustand>
            <span className="text-ink">laut VIES am {zeitpunkt(letzte.abgefragtAm)}</span>
          </p>
          {!letzte.abfrageId && <p className="text-ink-muted">{`ohne Abfrage-ID: ${ohneIdGrund(letzte)}`}</p>}
          {(letzte.abfrageId || letzte.durchName || letzte.name || letzte.adresse) && (
            <details>
              <summary className="weiteres-kopf">Nachweis anzeigen</summary>
              <div className="mt-1 space-y-0.5 text-ink-muted">
                {letzte.abfrageId && <p>Abfrage-ID <span className="nr">{letzte.abfrageId}</span></p>}
                {letzte.durchName && <p>gefragt von {letzte.durchName}</p>}
                {(letzte.name || letzte.adresse) && <p className="whitespace-pre-line">{[letzte.name, letzte.adresse].filter(Boolean).join('\n')}</p>}
              </div>
            </details>
          )}
        </div>
      ) : (
        <p className="text-meta text-ink-muted">Noch nicht bei VIES geprüft.</p>
      )}

      {hinweis && <p className="text-meta text-ink-muted">{hinweis}</p>}
      {fehler && <p role="alert" className="text-meta text-danger">{fehler}</p>}

      {darfPruefen && (
        uidGeaendert ? (
          <p className="text-meta text-ink-muted">Erst speichern — geprüft wird die gespeicherte UID-Nummer.</p>
        ) : (
          <Button variant="secondary" loading={laeuft} onClick={() => void pruefen()}>
            {letzte ? 'Erneut bei VIES prüfen' : 'Bei VIES prüfen'}
          </Button>
        )
      )}

      {fruehere.length > 0 && (
        <details className="text-fliess">
          <summary className="weiteres-kopf">Frühere Abfragen ({fruehere.length})</summary>
          <ul className="mt-1 space-y-0.5 text-ink-muted">
            {fruehere.map((p) => (
              <li key={p.id}>
                <Angaben teile={[zeitpunkt(p.abgefragtAm), p.gueltig ? 'gültig' : 'nicht gültig', p.abfrageId && <Nummer>{p.abfrageId}</Nummer>]} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </Rahmen>
  );
}

/** Unter den Stammdaten, abgesetzt wie die Notiz. */
function Rahmen({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-4 space-y-2 border-t border-line pt-3">
      <p className="teil-titel">Prüfung bei VIES</p>
      {children}
    </div>
  );
}
