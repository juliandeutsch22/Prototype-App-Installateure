import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import ConfirmDialog from '@/components/ConfirmDialog';
import { useToast } from '@/components/Toast';
import { baustelleVerwendung, deleteProject } from '@/lib/db/projects';
import { grundAus } from '@/lib/fehlerGrund';
import { baustellenTitel } from '@/lib/baustellenTitel';
import type { WithId } from '@/lib/db/core';
import type { Project } from '@/types';
import { aufzaehlen, loeschWeg, type LoeschWeg } from './baustelleVerwendung';

/**
 * EINE BAUSTELLE LÖSCHEN — dieselbe Rückfrage aus dem ⋯ der Liste und aus dem
 * ⋯ der Akte (D2-B7). Bis hierher ging es nur aus der Liste: wer in der Akte
 * sah, dass sie doppelt angelegt war, musste sie dort wieder suchen.
 *
 * WAS IM WEG STEHT, BEVOR GEFRAGT WIRD (A1). Der Dialog sagte einmal „wird
 * entfernt“ und scheiterte danach mit „an ihr hängen schon Buchungen,
 * Scheine, Rechnungen oder Pläne“ — auch bei einer leeren Baustelle, an der
 * nur ihr angenommenes Angebot hing. Jetzt nennt er vorher den wahren Grund
 * und den Weg, aus der Zählung der Datenbank (`baustelle_verwendung`).
 */
export default function BaustelleLoeschen({ projekt, onClose, onAbschliessen, onGeloescht }: {
  projekt: WithId<Project> | null;
  onClose: () => void;
  /** Es hängt etwas daran: geführt abschließen statt löschen (A11). */
  onAbschliessen: (p: WithId<Project>) => void;
  onGeloescht?: () => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const [lage, setLage] = useState<{ id: string; weg: LoeschWeg } | 'laedt' | 'fehler' | null>(null);
  const id = projekt?.id;
  useEffect(() => {
    if (!id) {
      setLage(null);
      return;
    }
    let weg = false;
    setLage('laedt');
    baustelleVerwendung(id)
      .then((v) => { if (!weg) setLage({ id, weg: loeschWeg(v) }); })
      .catch(() => { if (!weg) setLage('fehler'); });
    return () => {
      weg = true;
    };
  }, [id]);
  /*
    ABGESCHLOSSEN UND NICHT LÖSCHBAR: zu tun ist nichts mehr. Aus der Liste
    führt der Knopf zur Baustelle; in ihrer eigenen Akte führte er auf dieselbe
    Seite — dort bleibt nur „Schließen“.
  */
  const inDerAkte = useLocation().pathname === `/admin-projects/${id}`;
  const jetzt = lage && typeof lage === 'object' && lage.id === id ? lage.weg : null;

  const abgeschlossen = projekt?.status === 'Abgeschlossen';
  return (
    <ConfirmDialog
      open={!!projekt}
      title="Baustelle löschen?"
      nurSchliessen={inDerAkte && jetzt?.art === 'abschliessen' && abgeschlossen}
      message={
        !projekt
          ? ''
          : !jetzt
            ? lage === 'fehler'
              ? `${baustellenTitel(projekt)} (${projekt.projectNumber}) wird entfernt — sofern nichts an ihr hängt; was daran hängt, ließ sich gerade nicht nachsehen.`
              : 'Wird nachgesehen, was an der Baustelle hängt …'
            : jetzt.art === 'frei'
              ? `${baustellenTitel(projekt)} (${projekt.projectNumber}) wird entfernt.${jetzt.mitgehend.length ? ` Mit ihr gehen ${aufzaehlen(jetzt.mitgehend)}.` : ''}`
              : jetzt.art === 'angebot'
                ? `An ${projekt.projectNumber} hängt das angenommene Angebot ${jetzt.angebot.nummer}, sonst nichts. Gelöscht wird sie über das Angebot: „Annahme zurücknehmen“ öffnet es wieder und nimmt die Baustelle mit.`
                : `An ${projekt.projectNumber} ${jetzt.grund.length === 1 && /^1 /.test(jetzt.grund[0]) ? 'hängt' : 'hängen'} ${aufzaehlen(jetzt.grund)} — die bleiben nachvollziehbar. ${abgeschlossen
                  ? 'Deshalb bleibt sie stehen; abgeschlossen fehlt sie in den Auswahllisten.'
                  : 'Statt sie zu löschen, schließt man sie ab; dann fällt sie aus den Auswahllisten.'}`
      }
      confirmLabel={!jetzt || jetzt.art === 'frei' ? 'Löschen' : jetzt.art === 'angebot' ? 'Zum Angebot' : abgeschlossen ? 'Zur Baustelle' : 'Abschließen …'}
      confirmTone={!jetzt || jetzt.art === 'frei' ? 'danger' : 'primary'}
      gesperrt={lage === 'laedt'}
      onCancel={onClose}
      onConfirm={async () => {
        const weg = projekt;
        if (!weg) return;
        if (jetzt?.art === 'angebot') {
          onClose();
          navigate(`/quotes/${jetzt.angebot.id}`);
          return;
        }
        if (jetzt?.art === 'abschliessen') {
          onClose();
          // A11: der geführte Abschluss statt eines Auswahlfelds in der Akte.
          if (weg.status === 'Abgeschlossen') navigate(`/admin-projects/${weg.id}`);
          else onAbschliessen(weg);
          return;
        }
        /*
          SCHEITERN WIRD GESAGT — mit dem Grund. Zwischen Nachsehen und
          Löschen kann jemand anders etwas gebucht haben; dann bleibt der
          Dialog offen und nennt neu nachgesehen, was jetzt daran hängt.
        */
        try {
          await deleteProject(weg.id);
        } catch (e) {
          const neu = await baustelleVerwendung(weg.id).then(loeschWeg).catch(() => null);
          if (neu && neu.art !== 'frei') {
            setLage({ id: weg.id, weg: neu });
            throw new Error(`${weg.projectNumber} lässt sich nicht mehr löschen — inzwischen hängt etwas an ihr.`);
          }
          throw new Error(grundAus(e, `${weg.projectNumber} konnte nicht gelöscht werden.`));
        }
        onClose();
        toast.success('Baustelle gelöscht');
        onGeloescht?.();
      }}
    />
  );
}
