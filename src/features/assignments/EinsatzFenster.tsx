import { useMemo, useState } from 'react';
import { useAuth } from '@/app/AuthContext';
import { deleteAssignment } from '@/lib/db/assignments';
import type { Abwesenheit } from '@/lib/db/vacations';
import type { WithId } from '@/lib/db/core';
import type { AppUser, Assignment, Betriebsurlaub, Project, Termin } from '@/types';
import FormularFenster from '@/components/FormularFenster';
import { useToast } from '@/components/Toast';
import { naechsterWerktag } from './umplanen';
import { wochentagKurz } from './einsatzZeit';
import Button from '@/components/Button';
import { SelectField } from '@/components/Field';
import { useModul } from '@/lib/useModule';
import EinsatzFormular from './EinsatzFormular';
import { fmtDay, useRuestlistenDesTages } from './einsatzDaten';

/** Womit das Fenster geöffnet wird — aus einer Zelle, einer Baustelle oder dem Kopf. */
export interface FensterStart {
  datum: string;
  projectNumber?: string;
  /** Aus der freien Zelle einer Person: sie ist schon gewählt. */
  person?: string;
}

/**
 * Was die Leiste am Einsatz im Raster kann, noch einmal im ⋯ des Fensters
 * (D4-C2): langes Drücken und Überfahren findet nicht jeder. Das Fenster gilt
 * für alle Eingeteilten der Baustelle; sind es mehrere, wählt man die Person
 * im nächsten Schritt.
 */
export interface FensterAktionen {
  onVerschieben: (einsaetze: WithId<Assignment>[], kopierenNach?: string) => void;
  onKopieren: (a: WithId<Assignment>, nach: string) => void;
  onEntfernen: (einsaetze: WithId<Assignment>[]) => void;
}

/**
 * PLANEN UND BEARBEITEN IM SEITENFENSTER (Linie „Lot“, Regel 8 und E2):
 * am Tablet und Schreibtisch rechts, am Handy ein Blatt von unten. Der
 * Wochenplan bleibt dahinter stehen — man sieht, wer frei ist, während man
 * einteilt.
 *
 * DER TAG IST NUR UNTER DEN GELADENEN WÄHLBAR. Das Formular übernimmt die
 * vorhandene Planung aus den Einsätzen des Tages; ein Tag ausserhalb der
 * gezeigten Woche stünde leer da, und Speichern überschriebe, was dort
 * schon geplant ist. Für jeden anderen Tag gibt es „Tag planen“.
 */
export default function EinsatzFenster({
  start,
  tage,
  einsaetze,
  users,
  staff,
  projects,
  onProjekt,
  urlaube,
  betriebsurlaube,
  termine,
  onNachsehen,
  onErsetzen,
  onClose,
  onTagAnsehen,
  aktionen,
}: {
  start: FensterStart;
  /** Die Tage, deren Einsätze geladen sind. */
  tage: string[];
  einsaetze: WithId<Assignment>[];
  users: AppUser[];
  staff: AppUser[];
  projects: Project[];
  onProjekt: (p: WithId<Project>) => void;
  urlaube: Abwesenheit[];
  betriebsurlaube: Betriebsurlaub[];
  termine: Termin[];
  onNachsehen?: () => void;
  onErsetzen?: (a: WithId<Assignment>) => void;
  onClose: () => void;
  /**
   * „Ganzen Tag ansehen“: das Seitenfenster „Tag“ mit Terminen und allen
   * Einsätzen (Runde 4). Von dort führt „In ‚Tag‘ öffnen“ nach „Tag planen“ —
   * mit Tag und Baustelle, wie vorher der Knopf hier.
   */
  onTagAnsehen: (datum: string, projectNumber?: string) => void;
  /** Nur, wer umplanen darf. */
  aktionen?: FensterAktionen;
}) {
  const toast = useToast();
  const { user } = useAuth();
  const materialAn = useModul('material');
  const [datum, setDatum] = useState(start.datum);
  const [projectNumber, setProjectNumber] = useState(start.projectNumber ?? '');
  const [stand, setStand] = useState({ geaendert: false, speichert: false });

  const { listen: tagesListen, geladen: listenDa } = useRuestlistenDesTages(user?.companyId, datum, materialAn);
  // Gleichbleibend, solange sich nichts ändert: daran hängt das Übernehmen ins Formular.
  const tagesEinsaetze = useMemo(() => einsaetze.filter((a) => a.date === datum), [einsaetze, datum]);
  const termineDesTages = useMemo(() => termine.filter((t) => t.datum === datum), [termine, datum]);

  const hier = projectNumber ? tagesEinsaetze.filter((a) => a.projectNumber === projectNumber) : [];
  const bearbeiten = hier.length > 0;
  const titel = bearbeiten ? 'Einsatz bearbeiten' : 'Einsatz planen';

  /*
    Diese Wege verlassen das Fenster. Ungespeichertes ginge dabei still
    verloren — deshalb zuerst speichern (oder über ✕ bewusst verwerfen).
  */
  function gespeichert(tun: () => void) {
    if (stand.geaendert) toast.error('Im Fenster steht noch Ungespeichertes. Bitte zuerst speichern oder verwerfen.');
    else if (!stand.speichert) tun();
  }
  const nach = naechsterWerktag(datum);
  const weitere = aktionen && bearbeiten
    ? [
      { label: 'Verschieben …', onSelect: () => gespeichert(() => aktionen.onVerschieben(hier)) },
      hier.length === 1
        ? { label: `Auf ${wochentagKurz(nach)} kopieren`, onSelect: () => gespeichert(() => aktionen.onKopieren(hier[0], nach)) }
        : { label: `Auf ${wochentagKurz(nach)} kopieren …`, onSelect: () => gespeichert(() => aktionen.onVerschieben(hier, nach)) },
      { label: 'Entfernen …', danger: true, onSelect: () => gespeichert(() => aktionen.onEntfernen(hier)) },
    ]
    : [];

  return (
    // Auch beim Planen fragt das Schließen: gespeichert wird je Tag und Baustelle, ein Entwurf daneben wäre ein zweiter Stand.
    <FormularFenster
      open titel={titel} art="bearbeiten" geaendert={stand.geaendert} speichert={stand.speichert}
      onSchliessen={onClose} onVerwerfen={onClose}
    >
      <div className="space-y-4">
        {/* Am geplanten Einsatz verschiebt das Feld nichts, es zeigt einen anderen Tag — und heißt auch so (D4-C2). */}
        <SelectField id="fenster-tag" label={bearbeiten ? 'Tag ansehen' : 'Tag'} value={datum} onChange={(e) => setDatum(e.target.value)}>
          {tage.map((t) => (
            <option key={t} value={t}>
              {fmtDay(t)}
            </option>
          ))}
        </SelectField>
        <EinsatzFormular
          date={datum}
          projectNumber={projectNumber}
          onProjectNumber={setProjectNumber}
          startPerson={start.person}
          users={users}
          staff={staff}
          projects={projects}
          onProjekt={onProjekt}
          tagesEinsaetze={tagesEinsaetze}
          urlaube={urlaube}
          betriebsurlaube={betriebsurlaube}
          termineDesTages={termineDesTages}
          tagesListen={tagesListen}
          // Die Einsätze der Woche sind da, sonst stünde das Fenster nicht offen — die Rüstliste lädt je Tag.
          bereit={listenDa}
          onGespeichert={onClose}
          onNachsehen={onNachsehen}
          onErsetzen={onErsetzen}
          onLoeschen={(a, wahl) => deleteAssignment(a.id, wahl)}
          /*
            DER GANZE TAG BLEIBT EINEN TIPP ENTFERNT: Termine, alle Einsätze
            des Tages, wer frei ist — und von dort „Tag planen“.
          */
          fussNeben={
            // Am Handy schmaler: mit ⋯ und „Speichern“ bleibt der Fuß auch bei 360 px eine Zeile (D4-A2).
            <Button variant="secondary" className="max-md:px-2" onClick={() => gespeichert(() => onTagAnsehen(datum, projectNumber || undefined))}>
              Ganzen Tag ansehen
            </Button>
          }
          weitere={weitere}
          onStand={setStand}
        />
      </div>
    </FormularFenster>
  );
}
