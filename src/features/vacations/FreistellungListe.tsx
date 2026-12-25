import { useState } from 'react';
import type { Freistellung } from '@/types';
import type { AnlassEinstellung } from '@shared/freistellung';
import { freistellungZurueckziehen, nachweisEntfernen, nachweisHochladen } from '@/lib/db/freistellungen';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import { List, ListRow } from '@/components/ListRow';
import { Zustand, type Stand } from '@/components/Badge';
import { useToast } from '@/components/Toast';
import { grundAus } from '@/lib/fehlerGrund';
import { ablehnungVermerk, anrechnungVermerk, entschiedenWort, freistellungWas, freistellungZeitraum, nachweisVermerk, ueberVermerk } from './freistellungText';
import { NachweisWahl } from './FreistellungFormular';
import { SonderurlaubFenster } from './AntragFenster';
import { AntragKnoepfe, AntragStand, AntragZeitraum } from './AntragZeile';

const STAND: Record<Freistellung['status'], Stand> = {
  Bestätigt: 'erledigt',
  Beantragt: 'achtung',
  Abgelehnt: 'storniert',
  Storniert: 'storniert',
};

/**
 * DIE EIGENEN ANTRÄGE AUF SONDERURLAUB UND ARZTBESUCHE — Stand, Entscheidung und Vermerk.
 * Solange offen: Nachweis nachreichen oder herausnehmen, zurückziehen.
 */
export default function FreistellungListe({
  antraege,
  companyId,
  uid,
  anlaesse,
  onGeaendert,
}: {
  antraege: Freistellung[];
  companyId: string;
  uid: string;
  anlaesse?: AnlassEinstellung | null;
  onGeaendert: () => void;
}) {
  const toast = useToast();
  const [arbeitet, setArbeitet] = useState<string | null>(null);
  const [zurueck, setZurueck] = useState<Freistellung | null>(null);
  /** Der Antrag im Seitenfenster — als Id: nach dem Neuladen zeigt es den frischen Stand. */
  const [offenId, setOffenId] = useState<string | null>(null);
  const offen = offenId ? antraege.find((f) => f.id === offenId) ?? null : null;

  /*
    DIE HANDGRIFFE EINES OFFENEN ANTRAGS — in der Zeile und im Seitenfenster
    dieselben. Zurückziehen schliesst das Fenster zuerst: die Rückfrage
    gehört allein in den Vordergrund.
  */
  function knoepfe(f: Freistellung, ausFenster: boolean) {
    if (f.status !== 'Beantragt') return null;
    const art = ausFenster ? 'secondary' : 'ghost';
    return (
      <>
        {f.art !== 'unbezahlt' && (
          f.nachweisPfad ? (
            <Button variant={art} loading={arbeitet === f.id} onClick={() => void entfernen(f)}>
              Nachweis entfernen
            </Button>
          ) : (
            <NachweisWahl
              id={ausFenster ? `nachweis-fenster-${f.id}` : `nachweis-${f.id}`}
              laedt={arbeitet === f.id}
              onWahl={(d) => void hochladen(f, d)}
            />
          )
        )}
        <Button
          variant={art}
          loading={arbeitet === f.id}
          onClick={() => {
            if (ausFenster) setOffenId(null);
            setZurueck(f);
          }}
        >
          Zurückziehen
        </Button>
      </>
    );
  }

  async function hochladen(f: Freistellung, datei: File) {
    setArbeitet(f.id);
    try {
      await nachweisHochladen(companyId, uid, f.id, datei);
      toast.success('Nachweis hochgeladen');
      onGeaendert();
    } catch (e) {
      toast.error(grundAus(e, 'Der Nachweis konnte nicht hochgeladen werden.'));
    } finally {
      setArbeitet(null);
    }
  }

  async function entfernen(f: Freistellung) {
    setArbeitet(f.id);
    try {
      await nachweisEntfernen(f);
      toast.success('Nachweis entfernt');
      onGeaendert();
    } catch (e) {
      toast.error(grundAus(e, 'Der Nachweis konnte nicht entfernt werden.'));
    } finally {
      setArbeitet(null);
    }
  }

  return (
    <>
      <List>
        {antraege.map((f) => {
          const vermerk = nachweisVermerk(f);
          const ueber = f.status === 'Bestätigt' ? ueberVermerk(f) : null;
          // Arztbesuch (E35): angerechnete Zeit oder was aus der Ablehnung wurde.
          const arzt = anrechnungVermerk(f) ?? ablehnungVermerk(f);
          return (
            <ListRow
              key={f.id}
              title={
                <>
                  <AntragZeitraum>{freistellungZeitraum(f)}</AntragZeitraum>
                  {/* Die Zeile öffnet den Antrag mit seinem Verlauf (Seitenfenster). */}
                  <span className="sr-only"> – Verlauf anzeigen</span>
                </>
              }
              onOeffnen={() => setOffenId(f.id)}
              ausgewaehlt={offenId === f.id}
              subtitle={
                <>
                  <span className="block">{freistellungWas(f, anlaesse)}</span>
                  {f.notiz && <span className="block">{f.notiz}</span>}
                  {f.entschiedenVonName && (
                    <span className="mt-1 block text-meta text-ink-muted">
                      {entschiedenWort(f)} von {f.entschiedenVonName}
                      {f.grund ? ` — ${f.grund}` : ''}
                    </span>
                  )}
                  {vermerk && <span className="mt-1 block text-meta text-ink-muted">{vermerk}</span>}
                  {ueber && <span className="mt-1 block text-meta text-ink-muted">{ueber}</span>}
                  {arzt && <span className="mt-1 block text-meta text-ink-muted">{arzt}</span>}
                  {f.status === 'Beantragt' && f.nachweisPfad && (
                    <span className="mt-1 block text-meta text-ink-muted">Nachweis liegt bei — wird nach der Entscheidung gelöscht.</span>
                  )}
                </>
              }
            >
              <AntragKnoepfe>{knoepfe(f, false)}</AntragKnoepfe>
              <AntragStand><Zustand stand={STAND[f.status]}>{f.status}</Zustand></AntragStand>
            </ListRow>
          );
        })}
      </List>

      <SonderurlaubFenster
        antrag={offen}
        anlaesse={anlaesse}
        stand={offen && <Zustand stand={STAND[offen.status]}>{offen.status}</Zustand>}
        onClose={() => setOffenId(null)}
      >
        {offen ? knoepfe(offen, true) : null}
      </SonderurlaubFenster>

      <ConfirmDialog
        open={!!zurueck}
        title="Antrag zurückziehen?"
        message={zurueck ? `${freistellungWas(zurueck, anlaesse)}, ${freistellungZeitraum(zurueck)} — der Antrag wird gelöscht, ein Nachweis mit ihm.` : undefined}
        confirmLabel="Zurückziehen"
        onCancel={() => setZurueck(null)}
        onConfirm={async () => {
          if (!zurueck) return;
          await freistellungZurueckziehen(zurueck);
          setZurueck(null);
          toast.success('Antrag zurückgezogen');
          onGeaendert();
        }}
      />
    </>
  );
}
