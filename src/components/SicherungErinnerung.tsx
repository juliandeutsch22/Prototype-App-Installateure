import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '@/components/Toast';
import { useAuth } from '@/app/AuthContext';
import { ERINNERN_AB_TAGEN, HOECHSTENS_TAGE, aufraeumenUndErinnern } from '@/lib/scheinSicherung';
import { localDateStr } from '@/lib/time';

/** Am Tag, an dem schon erinnert wurde — je Konto. Geht beim Abmelden mit (`lib/speicher.ts`). */
export const ERINNERT_MERKER = 'senklot.sicherungErinnert.';
const STUENDLICH = 3_600_000;

/**
 * DIE ERINNERUNG AN NICHT ANGEKOMMENE SCHEINE AUF DEM GERÄT (K-6,
 * Kanzlei-Recherche 29.11.2026).
 *
 * Ein abgelehnter Schein geht ins Klärfach des Betriebs, sobald Netz da ist.
 * Bleibt das Gerät ohne Verbindung, liegt die Kopie samt Unterschrift des
 * Kunden nur hier — und ginge mit dem Gerät verloren. Deshalb:
 *
 *   - ab dem siebten Tag einmal am Tag eine Meldung, die stehen bleibt, mit
 *     dem Weg zu „Nicht angekommen“;
 *   - nach 30 Tagen geht eine Kopie, die als PDF ausgegeben wurde, vom Gerät
 *     — und die App sagt es. Ohne PDF bleibt sie. Nie still.
 *
 * Geprüft wird beim Öffnen und danach stündlich (eine offene App über Nacht).
 * Sie steht neben der Hülle (`App`), nicht in ihr: die Meldungen brauchen den
 * `ToastProvider`, die Hülle lässt sich auch ohne ihn zeigen.
 */
export default function SicherungErinnerung() {
  const toast = useToast();
  const navigate = useNavigate();
  const uid = useAuth().user?.uid;

  useEffect(() => {
    if (!uid) return undefined;
    let weg = false;
    const pruefen = async () => {
      const { erinnern, entfernt } = await aufraeumenUndErinnern(uid).catch(() => ({ erinnern: [], entfernt: [] }));
      if (weg) return;
      if (entfernt.length > 0) {
        toast.info(
          `${entfernt.length === 1 ? 'Ein nicht angekommener Handwerksschein lag' : `${entfernt.length} nicht angekommene Handwerksscheine lagen`} ` +
            `länger als ${HOECHSTENS_TAGE} Tage nur auf diesem Gerät und ${entfernt.length === 1 ? 'ist' : 'sind'} jetzt entfernt — ` +
            `als PDF ${entfernt.length === 1 ? 'war er' : 'waren sie'} ausgegeben.`,
        );
      }
      if (erinnern.length === 0) return;
      const heute = localDateStr(new Date());
      try {
        if (localStorage.getItem(ERINNERT_MERKER + uid) === heute) return;
        localStorage.setItem(ERINNERT_MERKER + uid, heute);
      } catch {
        /* ohne Speicher erinnert sie eben bei jedem Öffnen — lieber zu oft als nie */
      }
      toast.wichtig(
        `${erinnern.length === 1 ? 'Ein Handwerksschein, den der Server nicht angenommen hat, liegt' : `${erinnern.length} Handwerksscheine, die der Server nicht angenommen hat, liegen`} ` +
          `seit über ${ERINNERN_AB_TAGEN} Tagen nur auf diesem Gerät, samt Unterschriften. Mit Empfang gehen sie ins ` +
          'Klärfach des Betriebs — oder als PDF ausgeben, damit nichts verloren geht.',
        { label: 'Ansehen', onClick: () => navigate('/worksheets') },
      );
    };
    void pruefen();
    const takt = window.setInterval(() => { void pruefen(); }, STUENDLICH);
    return () => {
      weg = true;
      window.clearInterval(takt);
    };
    // toast und navigate wechseln ihre Identität nicht mit dem Inhalt — geprüft wird je Konto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);

  return null;
}
