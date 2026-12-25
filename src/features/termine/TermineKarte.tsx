import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import { darfTermineSchreiben } from '@/lib/permissions';
import { listTermineDerBaustelle, listTermineDesKunden, listTermineImZeitraum, terminLoeschen } from '@/lib/db/termine';
import { listUsers } from '@/lib/db/users';
import { todayStr } from '@/lib/time';
import type { AppUser, Termin } from '@/types';
import Card from '@/components/Card';
import Button from '@/components/Button';
import BottomSheet from '@/components/BottomSheet';
import ConfirmDialog from '@/components/ConfirmDialog';
import { EmptyState, SkeletonList, TeilFehler } from '@/components/States';
import { useToast } from '@/components/Toast';
import TerminFormular, { type TerminVorgabe } from './TerminFormular';
import TerminListe from './TerminListe';
import { datumKurz, terminKopf } from './terminText';
import type { AktenTerminStand } from '@/components/AktenTerminVorschau';
import { NeuKnopf } from '@/components/Symbolknoepfe';

/**
 * DIE TERMINE AN EINER STELLE — Tagesplanung, Baustellenakte, Kundenakte
 * (Plan 10.4). Liest, was der Zeilenschutz zeigt; anlegen, ändern und
 * löschen nur, wer darf (Leitung, Verwaltung).
 *
 * In den Akten stehen die kommenden Termine oben, die vergangenen klappen
 * auf: wer die Akte öffnet, will wissen, was ansteht.
 */
export default function TermineKarte({
  titel,
  vorgabe,
  onTermine,
  onStand,
  anlegen = 0,
  runde = 0,
}: {
  titel: string;
  vorgabe: TerminVorgabe;
  /**
   * Bekommt die geladenen Termine — auch nach jeder Änderung. Die
   * Einsatzplanung zeigt damit am Einsatz, was am selben Tag auf der
   * Baustelle ansteht (Runde 3, G23), ohne ein zweites Mal zu laden.
   */
  onTermine?: (termine: Termin[]) => void;
  /** Eine Aktenvorschau unterscheidet Ladefehler von tatsächlich fehlenden Terminen. */
  onStand?: (stand: AktenTerminStand) => void;
  /**
   * Steigt der Zähler, öffnet die Karte „Termin anlegen“ — für das ⋯ im
   * Seitenkopf der Tagesplanung (20.10.2026). So bleibt es bei einem
   * Fenster und einem Schreibweg, und die Liste lädt nach dem Speichern neu.
   */
  anlegen?: number;
  /** Wächst die Zahl, holt die Karte ihre Termine neu — der offene Tagesplan bleibt damit aktuell (P-4). */
  runde?: number;
}) {
  const { user } = useAuth();
  const toast = useToast();
  const heute = todayStr();
  const [termine, setTermine] = useState<Termin[] | null>(null);
  const [fehler, setFehler] = useState(false);
  const [personen, setPersonen] = useState<AppUser[]>([]);
  const [bearbeite, setBearbeite] = useState<Termin | 'neu' | null>(null);
  const [weg, setWeg] = useState<Termin | null>(null);
  const [fruehere, setFruehere] = useState(false);
  const [versuch, setVersuch] = useState(0);

  const companyId = user?.companyId;
  const darf = !!user && darfTermineSchreiben(user.role);
  const schluessel =
    vorgabe.bezug === 'frei' ? vorgabe.datum
      : vorgabe.bezug === 'baustelle' ? vorgabe.projectNumber
        : `${vorgabe.customerId}|${vorgabe.baustellen.map((b) => b.projectNumber).join(',')}`;

  const laden = useCallback(() => {
    if (!companyId) return Promise.resolve([] as Termin[]);
    if (vorgabe.bezug === 'frei') return listTermineImZeitraum(companyId, vorgabe.datum, vorgabe.datum);
    if (vorgabe.bezug === 'baustelle') return listTermineDerBaustelle(companyId, vorgabe.projectNumber);
    // In seiner Akte unterscheidet nur die Baustelle; sein Name unter jedem Termin wiederholte die Überschrift (D2-T12).
    return listTermineDesKunden(companyId, vorgabe.customerId, vorgabe.baustellen.map((b) => b.projectNumber))
      .then((liste) => liste.map((t) => (t.projectNumber ? { ...t, ortName: '' } : t)));
    // `schluessel` fasst die Vorgabe zusammen — ein neues, gleiches Objekt lädt nicht neu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, schluessel]);

  /*
    Wofür zuletzt eine Antwort kam: scheitert nur das Nachsehen, bleibt der
    Stand stehen. Nach „Erneut versuchen“ oder einem geänderten Termin
    (`versuch`) gilt das nicht — dann ist der Stand bekannt veraltet.
  */
  const gutFuer = useRef<{ laden: typeof laden; versuch: number } | null>(null);
  useEffect(() => {
    let verworfen = false;
    const steht = () => gutFuer.current?.laden === laden && gutFuer.current.versuch === versuch;
    if (!steht()) setFehler(false);
    laden()
      .then((t) => {
        if (verworfen) return;
        gutFuer.current = { laden, versuch };
        setFehler(false);
        setTermine(t);
      })
      .catch(() => {
        if (!verworfen && !steht()) {
          setTermine([]);
          setFehler(true);
        }
      });
    return () => {
      verworfen = true;
    };
  }, [laden, versuch, runde]);

  useEffect(() => {
    if (termine) onTermine?.(termine);
    // Nur bei neuen Terminen melden — ein neuer Rückruf allein ist keine Änderung.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [termine]);

  useEffect(() => { onStand?.({ termine, fehler }); }, [termine, fehler, onStand]);

  useEffect(() => {
    if (anlegen > 0 && darf) setBearbeite('neu');
    // Nur der neue Zählerstand öffnet — nicht ein Wechsel der Rechte.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anlegen]);

  // Die Namen der Teilnehmer — und die Auswahl im Formular.
  useEffect(() => {
    if (!companyId) return;
    listUsers(companyId).then(setPersonen).catch(() => setPersonen([]));
  }, [companyId]);

  if (!user || !companyId) return null;

  const tagesansicht = vorgabe.bezug === 'frei';
  const kommende = (termine ?? []).filter((t) => tagesansicht || t.datum >= heute);
  const vergangene = tagesansicht ? [] : (termine ?? []).filter((t) => t.datum < heute).reverse();

  return (
    <Card
      title={titel}
      action={
        darf && bearbeite === null ? (
          <NeuKnopf label="Termin anlegen" onClick={() => setBearbeite('neu')} />
        ) : undefined
      }
      hint="Termine sind Kundentermine, Besichtigungen, Besprechungen, Abnahmen, Lieferungen (Aviso) und Behördenwege — alles, was kein Einsatz ist. Ein Termin bucht keine Arbeitszeit. Teilnehmer sehen ihn auf der Startseite und in „Mein Einsatzplan“, ebenso wer an diesem Tag auf der Baustelle eingeteilt ist."
    >
      {/*
        ANLEGEN UND ÄNDERN IM SEITENFENSTER (Linie „Lot“, Regel 8): vorher
        klappte das Formular oben in der Karte auf und schob die Liste weg.
        Jetzt bleibt die Liste stehen — am Handy kommt es als Blatt von unten.
      */}
      <BottomSheet
        open={bearbeite !== null}
        onClose={() => setBearbeite(null)}
        label={bearbeite === 'neu' ? 'Termin anlegen' : 'Termin ändern'}
        auchBreit
        titel={bearbeite === 'neu' ? 'Termin anlegen' : 'Termin ändern'}
      >
        {bearbeite !== null && (
          <TerminFormular
            companyId={companyId}
            vorgabe={vorgabe}
            termin={bearbeite === 'neu' ? undefined : bearbeite}
            personen={personen}
            heute={heute}
            onGespeichert={() => {
              setBearbeite(null);
              setVersuch((v) => v + 1);
            }}
            onAbbrechen={() => setBearbeite(null)}
          />
        )}
      </BottomSheet>

      {termine === null ? (
        <SkeletonList rows={1} />
      ) : fehler ? (
        <TeilFehler was="die Termine" onRetry={() => setVersuch((v) => v + 1)} />
      ) : kommende.length === 0 && vergangene.length === 0 ? (
        <EmptyState>{tagesansicht ? 'Keine Termine an diesem Tag.' : 'Keine Termine.'}</EmptyState>
      ) : (
        <>
          {kommende.length > 0 ? (
            <TerminListe
              termine={kommende}
              personen={personen}
              mitDatum={!tagesansicht}
              ohneBezug={vorgabe.bezug === 'baustelle'}
              onAendern={darf ? (t) => setBearbeite(t) : undefined}
              onLoeschen={darf ? (t) => setWeg(t) : undefined}
            />
          ) : (
            <p className="text-fliess text-ink-muted">Nichts geplant.</p>
          )}
          {vergangene.length > 0 && (
            <>
              <Button variant="ghost" className="mt-2" onClick={() => setFruehere((f) => !f)}>
                {fruehere ? 'Frühere ausblenden' : `Frühere zeigen (${vergangene.length})`}
              </Button>
              {fruehere && (
                <TerminListe
                  termine={vergangene}
                  personen={personen}
                  mitDatum
                  ohneBezug={vorgabe.bezug === 'baustelle'}
                  onLoeschen={darf ? (t) => setWeg(t) : undefined}
                />
              )}
            </>
          )}
        </>
      )}

      <ConfirmDialog
        open={!!weg}
        title="Termin löschen?"
        message={weg ? `${terminKopf(weg)} am ${datumKurz(weg.datum)} wird entfernt.` : ''}
        onCancel={() => setWeg(null)}
        onConfirm={async () => {
          const t = weg;
          setWeg(null);
          if (!t) return;
          try {
            await terminLoeschen(t.id);
            toast.success('Termin gelöscht');
            setVersuch((v) => v + 1);
          } catch {
            toast.error('Der Termin konnte nicht gelöscht werden.');
          }
        }}
      />
    </Card>
  );
}
