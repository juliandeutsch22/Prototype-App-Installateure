import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import BottomSheet from '@/components/BottomSheet';
import Icon, { type IconName } from '@/components/Icon';
import { useToast } from '@/components/Toast';
import { useBaustelleVorbelegung } from '@/features/projects/useBaustelleVorbelegung';
import { fotoUebergeben } from '@/features/nachrichten/fotoUebergabe';
import { grundAus } from '@/lib/fehlerGrund';
import { kanalBaustelle } from '@/lib/db/nachrichten';
import { listProjectsByNumbers } from '@/lib/db/projects';
import type { Project } from '@/types';
import { useAuth } from './AuthContext';
import { canAccess, zusatzrechte } from './navigation';

/**
 * „WAS MÖCHTEST DU TUN?“ — das Plus in der Mitte der Fußinsel (Linie V11).
 *
 * Unterwegs legt der Monteur fünf Dinge an, und jedes stand auf einer
 * anderen Seite: Schein, Foto, Material, Zeit, Nachricht. Hier stehen sie
 * beisammen, und die Baustelle steht schon da — nach derselben Regel, nach
 * der die Formulare sie vorbelegen (`baustelleVorbelegen`). Ist sie nicht
 * eindeutig, wird nichts behauptet: das Formular fragt.
 *
 * Es ist kein neuer Weg, nur ein kürzerer: die Ziele sind die vorhandenen
 * Seiten, und angeboten wird, was die Rolle mit ihren Modulen darf.
 */
export default function Schnellwahl({ offen, onSchliessen }: { offen: boolean; onSchliessen: () => void }) {
  return (
    <BottomSheet open={offen} onClose={onSchliessen} label="Was möchtest du tun?">
      {offen && <Wege onSchliessen={onSchliessen} />}
    </BottomSheet>
  );
}

function Wege({ onSchliessen }: { onSchliessen: () => void }) {
  const { user, company, einblick } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const kamera = useRef<HTMLInputElement>(null);
  const vorbelegung = useBaustelleVorbelegung();
  const nr = vorbelegung?.nr;
  const [baustelle, setBaustelle] = useState<Project | null>(null);
  const [oeffnet, setOeffnet] = useState(false);

  const betrieb = user?.companyId;
  useEffect(() => {
    if (!nr || !betrieb) return;
    let weg = false;
    listProjectsByNumbers(betrieb, [nr])
      // Ohne den Namen bleiben alle Wege offen — nur die Zeile „Für …“ und das Foto fehlen dann.
      .then((liste) => { if (!weg) setBaustelle(liste.find((p) => p.projectNumber === nr) ?? null); }, () => undefined);
    return () => { weg = true; };
  }, [nr, betrieb]);

  if (!user) return null;
  const zusatz = zusatzrechte(user, company);
  const darf = (pfad: string) => canAccess(user.role, pfad, company?.modules, zusatz);
  const mitNr = (pfad: string) => (nr ? `${pfad}?projekt=${encodeURIComponent(nr)}` : pfad);
  // Im Einblick des Supports kein Gespräch — wie am Einsatz und in der Baustellenakte.
  const nachrichten = !einblick && darf('/nachrichten');

  async function insGespraech(fotos: File[] = []) {
    if (!baustelle) { onSchliessen(); navigate('/nachrichten'); return; }
    setOeffnet(true);
    try {
      const kanal = await kanalBaustelle(baustelle.id);
      if (fotos.length) fotoUebergeben(kanal, fotos);
      onSchliessen();
      navigate(`/nachrichten/${kanal}`);
    } catch (e) {
      toast.error(grundAus(e, 'Das Gespräch der Baustelle konnte nicht geöffnet werden.'));
      setOeffnet(false);
    }
  }

  return (
    <div className="schnellwahl">
      <h2 className="schnellwahl-titel">Was möchtest du tun?</h2>
      <p className="schnellwahl-fuer">
        {baustelle ? `Für ${baustelle.customerName || baustelle.projectNumber}` : vorbelegung === undefined || nr ? '\u00a0' : 'Die Baustelle wählst du im nächsten Schritt.'}
      </p>
      <div className="schnellwahl-liste">
        {darf('/worksheets') && (
          <Weg to={mitNr('/worksheet')} zeichen="pencil" titel="Schein schreiben" unter="Zeiten, Material, Unterschrift" onClick={onSchliessen} />
        )}
        {nachrichten && baustelle && (
          <Knopf zeichen="kamera" titel="Foto machen" unter="Für alle auf dieser Baustelle" gesperrt={oeffnet} onClick={() => kamera.current?.click()} />
        )}
        {darf('/material') && (
          <Weg to={mitNr('/material')} zeichen="package" titel="Material anfordern" unter="Aus dem Lager oder vom Großhändler" onClick={onSchliessen} />
        )}
        {darf('/time') && (
          <Weg to="/time" state={{ vonHand: true, ...(nr ? { projectNumber: nr } : {}) }} zeichen="clock" titel="Zeit nachtragen" unter="Wenn die Uhr nicht mitgelaufen ist" onClick={onSchliessen} />
        )}
        {nachrichten && (
          <Knopf zeichen="nachricht" titel="Nachricht schreiben" unter={baustelle ? 'An alle auf dieser Baustelle' : 'An Kollegen oder eine Baustelle'} gesperrt={oeffnet} onClick={() => void insGespraech()} />
        )}
      </div>
      <input
        ref={kamera}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label="Foto aufnehmen"
        onChange={(e) => {
          const fotos = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (fotos.length) void insGespraech(fotos);
        }}
      />
    </div>
  );
}

function Inhalt({ zeichen, titel, unter }: { zeichen: IconName; titel: string; unter: string }): ReactNode {
  return (
    <>
      <Icon name={zeichen} size={22} className="schnellwahl-zeichen" aria-hidden />
      <span className="schnellwahl-text">
        <span className="schnellwahl-wort">{titel}</span>
        <span className="schnellwahl-unter">{unter}</span>
      </span>
      <Icon name="weiter" size={16} className="mehr-pfeil" aria-hidden />
    </>
  );
}

function Weg({ to, state, onClick, ...inhalt }: { to: string; state?: unknown; zeichen: IconName; titel: string; unter: string; onClick: () => void }) {
  return <Link to={to} state={state} className="schnellwahl-weg" onClick={onClick}><Inhalt {...inhalt} /></Link>;
}

function Knopf({ gesperrt, onClick, ...inhalt }: { zeichen: IconName; titel: string; unter: string; gesperrt: boolean; onClick: () => void }) {
  return (
    <button type="button" className="schnellwahl-weg" disabled={gesperrt} aria-busy={gesperrt || undefined} onClick={onClick}>
      <Inhalt {...inhalt} />
    </button>
  );
}
