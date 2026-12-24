import { useEffect, useState } from 'react';
import Icon from './Icon';
import { useAuth } from '@/app/AuthContext';
import { freigaben, istOffen } from '@/lib/db/support';

/**
 * Ein Band über dem Inhalt, solange der Support Einblick hat.
 *
 * WARUM ES JEDER SIEHT UND NICHT NUR DIE CHEFIN. Gewährt hat den Zugang die
 * Führung; betroffen ist der ganze Betrieb. Ein Monteur, dessen Schein
 * gerade jemand von aussen ansieht, soll das wissen können, ohne jemanden zu
 * fragen. Genau das ist der Unterschied zwischen einem Supportzugang und
 * einem Generalschlüssel: der eine ist sichtbar.
 *
 * NACHGESEHEN WIRD IM TAKT UND NICHT ÜBER EIN ABONNEMENT. Ein Supportfenster
 * dauert Stunden; eine Minute Verzug ist bedeutungslos, und ein weiteres
 * Live-Abonnement wäre eine Verbindung mehr, die im Funkloch wieder aufgebaut
 * werden will. Beim Öffnen der App wird sofort gefragt, danach jede Minute.
 *
 * SCHEITERT DIE ABFRAGE, ERSCHEINT NICHTS. Ein Band, das bei jedem Wackler
 * „Support sieht mit" behauptete, wäre schlimmer als keines.
 *
 * AUF DEM EIGENEN GERÄT GILT DER TAKT NICHT. Wer gerade selbst „Zugang
 * sofort beenden" gedrückt hat, darf nicht bis zu einer Minute lang weiter
 * lesen, der Support sehe mit — das ist genau der Moment, in dem jemand
 * Gewissheit braucht. Die Supportseite meldet ihre Änderung deshalb sofort
 * über ein Fensterereignis; die anderen Geräte im Betrieb erfahren es beim
 * nächsten Takt, und dort ist eine Minute wirklich bedeutungslos.
 */
const TAKT_MS = 60_000;

/** Gewährt oder beendet — bitte sofort nachsehen. */
export const SUPPORT_GEAENDERT = 'senklot:supportzugang';

export default function Supportband() {
  const { user, einblick } = useAuth();
  const [grund, setGrund] = useState<string | null>(null);
  const [notzugang, setNotzugang] = useState(false);
  const [schreibt, setSchreibt] = useState(false);
  /** Am Telefon einzeilig; „Details“ klappt den ganzen Satz auf (Nachtest 01.10.2026, U17). */
  const [details, setDetails] = useState(false);

  useEffect(() => {
    if (!user?.companyId) return undefined;
    let wach = true;

    async function nachsehen() {
      try {
        const offen = (await freigaben(user!.companyId, 10)).find((f) => istOffen(f));
        if (!wach) return;
        setGrund(offen ? offen.grund : null);
        setNotzugang(!!offen?.notzugang);
        setSchreibt(offen?.stufe === 'mitarbeiten');
      } catch {
        // Siehe oben: lieber kein Band als ein erfundenes.
      }
    }

    void nachsehen();
    const uhr = window.setInterval(() => void nachsehen(), TAKT_MS);
    const sofort = () => void nachsehen();
    window.addEventListener(SUPPORT_GEAENDERT, sofort);
    return () => {
      wach = false;
      window.clearInterval(uhr);
      window.removeEventListener(SUPPORT_GEAENDERT, sofort);
    };
  }, [user]);

  /*
    WÄHREND EINER SUPPORTSITZUNG NICHT. Der Support hat sein eigenes Band
    (`Supportsitzung`), das sagt, wo er ist. Dieses hier richtet sich an den
    Betrieb; ihm beides übereinander zu zeigen, hiesse dieselbe Nachricht
    zweimal in zwei Rollen.
  */
  if (einblick) return null;
  if (!grund) return null;

  return (
    <div
      role="status"
      className={[
        // V10: neutrale Fläche mit Linie darunter; Farbe nur in Text und Zeichen.
        'flex flex-wrap items-center justify-center gap-x-2 gap-y-1 border-b border-line px-4 py-2 text-center text-meta',
        // „Er kann auch ändern" ist eine andere Nachricht als „er sieht zu"
        // und bekommt deshalb eine andere Farbe. Eine Warnfarbe für beides
        // hiesse: die eine stumpft die andere ab.
        schreibt ? 'bg-danger-bg font-semibold text-danger' : 'bg-warning-bg font-normal text-warning',
      ].join(' ')}
    >
      {/*
        AM TELEFON EINE ZEILE (U17): das Band nahm auf jeder Seite zwei bis
        drei Zeilen ein. Kurz steht da, dass der Support mitsieht und ob er
        ändern kann; „Details“ zeigt Grund und ganzen Satz. Am Schreibtisch
        steht wie bisher alles. Farbe und Inhalt bleiben gleich.
      */}
      <Icon name="warnung" size={16} className="shrink-0" />
      <span className={details ? 'hidden' : 'md:hidden'}>
        {notzugang ? 'Notzugang: ' : ''}Support sieht mit — {schreibt ? 'kann ändern' : 'lesend'}
      </span>
      <button
        type="button"
        aria-expanded={details}
        onClick={() => setDetails((d) => !d)}
        className="min-h-touch min-w-touch -my-2 underline underline-offset-2 md:hidden"
      >
        {details ? 'Weniger' : 'Details'}
      </button>
      <span className={details ? 'w-full' : 'hidden md:inline'}>
        {notzugang ? 'Notzugang: ' : ''}Der Support hat gerade Einblick in den Betrieb —{' '}
        {schreibt ? 'er kann auch ändern' : 'lesend'}. Grund: {grund}
      </span>
    </div>
  );
}
