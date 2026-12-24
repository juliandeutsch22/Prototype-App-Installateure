import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import '@fontsource/dm-sans/latin-400.css';
import '@fontsource/dm-sans/latin-500.css';
import '@fontsource/dm-sans/latin-600.css';
import '@fontsource/source-serif-4/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@/index.css';
import { darstellungAnwenden } from '@/lib/darstellung';
import { fassungSetzen } from '@/lib/fassung';
import { vorladenAbschalten } from '@/lib/ansichten';
import App from '@/app/App';
import { ToastProvider } from '@/components/Toast';
import NeueFassung from '@/components/NeueFassung';
import { meldeVerbindung } from '@/lib/liveVerbindung';
import { fall } from './faelle';

/*
 * `MemoryRouter` und nicht `BrowserRouter`: so laesst sich jede Route ueber
 * `?pfad=/invoices` aufrufen, ohne dass der Vite-Server fuer jeden Pfad eine
 * Umschreibung braucht.
 */
const pfad = new URLSearchParams(location.search).get('pfad') ?? '/';

// Wie in src/main.tsx: die Fassung setzt der Einstieg.
declare const __FASSUNG__: string | undefined;
fassungSetzen(typeof __FASSUNG__ === 'string' ? __FASSUNG__ : undefined);
// Wie in src/main.tsx: hell, ausser dieses Gerät hat dunkel gewählt.
darstellungAnwenden();
// Jede Seite wird hier frisch geladen; Vorladen holte jedes Mal alle Ansichten.
vorladenAbschalten();

/*
  ZUSTÄNDE DER HÜLLE (Paket 8, `?fall=…`, siehe `faelle.ts`): Verbindungsband
  und „Neue Fassung“-Leiste entstehen nur ohne Netz bzw. nach einer neuen
  Auslieferung — in der Vorschau nie. Hier werden genau diese Auslöser
  nachgestellt, nicht die Bausteine: das Band und die Leiste sind die echten.
*/
if (fall('offline')) {
  // Wie ein Gerät ohne Empfang: das Band liest `navigator.onLine` beim ersten Zeichnen.
  Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false });
}
if (fall('live-weg')) {
  // Wie ein abgerissenes Abo: die Live-Verbindung meldet sich als unterbrochen.
  meldeVerbindung('vorschau', false);
}
const mitNeuerFassung = fall('neue-fassung');
if (mitNeuerFassung) {
  /*
    Der Server meldet eine andere Fassung (`/fassung.txt`). Der Merker der
    stillen Übernahme ist gesetzt, damit die Leiste kommt statt eines
    Neustarts — so, wie sie jeder sieht, der schon tippt.
  */
  try { sessionStorage.setItem('senklot:stillUebernommen', '1'); } catch { /* ohne Speicher fragt die Leiste ohnehin */ }
  const echt = window.fetch.bind(window);
  window.fetch = (eingabe, init) =>
    String(eingabe instanceof Request ? eingabe.url : eingabe).endsWith('/fassung.txt')
      ? Promise.resolve(new Response('vorschau-neu', { status: 200 }))
      : echt(eingabe, init);
}

createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={[pfad]}>
    <ToastProvider>
      <App />
      {/* Wie in src/main.tsx — nur mit `?fall=neue-fassung`, sonst fragte jede Aufnahme den Server. */}
      {mitNeuerFassung && <NeueFassung />}
    </ToastProvider>
  </MemoryRouter>,
);
