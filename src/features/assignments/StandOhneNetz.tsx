import { useEffect, useRef } from 'react';
import Hinweiszeile from '@/components/Hinweiszeile';

/**
 * „Stand von 06:42 — ohne Verbindung“ über den gemerkten Einsätzen (P-8).
 *
 * SOBALD ES WIEDER GEHT, ZÄHLT NUR DER FRISCHE STAND: beim Wiederverbinden und
 * zusätzlich jede Minute — das Telefon meldet den Wechsel nicht immer
 * (Balken da, aber kein Durchkommen).
 */
export default function StandOhneNetz({ text, onErneut, children }: { text: string; onErneut: () => void; children?: string }) {
  const erneut = useRef(onErneut);
  erneut.current = onErneut;
  useEffect(() => {
    const los = () => { if (document.visibilityState === 'visible') erneut.current(); };
    const takt = window.setInterval(los, 60_000);
    window.addEventListener('online', los);
    return () => {
      window.clearInterval(takt);
      window.removeEventListener('online', los);
    };
  }, []);
  return (
    <Hinweiszeile role="status">
      {text}. {children && `${children} `}
      <button type="button" className="link-hinweis -my-3 inline-flex min-h-touch items-center" onClick={onErneut}>
        Erneut versuchen
      </button>
    </Hinweiszeile>
  );
}
