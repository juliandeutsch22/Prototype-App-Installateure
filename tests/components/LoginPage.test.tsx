import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type React from 'react';
import type { CurrentUser } from '@/types';
import { AnmeldeFehler } from '@/lib/auth/kern';

/**
 * DER KREISEL AUF DEM ANMELDEKNOPF.
 *
 * Bei einer geglückten Anmeldung endet er dadurch, dass diese Seite
 * VERSCHWINDET: `user` ist gesetzt, der Verweis führt ins Dashboard. Für den
 * Weg, der nicht dorthin führt, war nie ein Ende vorgesehen — scheitert das
 * Laden des Profils, steht die Meldung darüber, und der Knopf dreht sich
 * weiter.
 *
 * Zu sehen war das auf dem ersten Bild des Plattform-Fehlers am 09.09.2026:
 * rote Meldung, darunter der laufende Kreisel. Und es trifft nicht nur den
 * globalen Administrator, sondern JEDE gescheiterte Anmeldung — auch den
 * Monteur, dessen Profil im Funkloch nicht geladen werden konnte.
 */

const anmelden = vi.fn<(...args: unknown[]) => Promise<undefined>>(async () => undefined);
const zuruecksetzen = vi.fn<(a0: string) => Promise<undefined>>(async () => undefined);
const hilfe = vi.fn<(a0: string) => Promise<undefined>>(async () => undefined);
let authFehler: string | null = null;
let angemeldet: CurrentUser | null = null;

vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({
    signIn: anmelden,
    user: angemeldet,
    error: authFehler,
    resetPassword: zuruecksetzen,
    passwortHilfe: hilfe,
  }),
}));
/*
  `BrandLogo` wurde hier bis zur Marke Senklot weggemockt, weil es ein Bild
  des MANDANTEN lud — vor der Anmeldung gibt es den nicht. Die Anmeldemaske
  zeigt jetzt die Produktmarke, und die ist gezeichnetes SVG mit echtem Text:
  sie braucht keine Attrappe und gehört mitgeprüft.
*/

/*
  Die Startseite wird während der Anmeldung schon geholt (Analyse 09.10.2026,
  Maßnahme 8). Hier nur eine Attrappe, die meldet, DASS sie geholt wurde.
*/
const vorgeladen = vi.hoisted(() => ({ wert: false }));
vi.mock('@/features/dashboard/DashboardView', () => {
  vorgeladen.wert = true;
  return { default: () => null };
});

const { default: LoginPage, RUECKSETZ_HINWEIS, BITTE_AN_LEITUNG } = await import('@/features/auth/LoginPage');

function zeige() {
  return render(
    <MemoryRouter>
      <LoginPage />
    </MemoryRouter>,
  );
}

const knopf = () => screen.getByRole('button', { name: /Anmelden/ });

async function anmeldeversuch() {
  const nutzer = userEvent.setup();
  await nutzer.type(screen.getByLabelText(/E-Mail/), 'petra@perl.at');
  await nutzer.type(screen.getByLabelText(/Passwort/), 'geheim');
  await nutzer.click(knopf());
}

beforeEach(() => {
  anmelden.mockClear();
  zuruecksetzen.mockClear();
  hilfe.mockReset().mockResolvedValue(undefined);
  authFehler = null;
  angemeldet = null;
});

describe('Der Anmeldeknopf', () => {
  it('dreht sich, solange die Anmeldung läuft', async () => {
    // Ohne das wüsste niemand, ob der Druck angekommen ist.
    let loesen: () => void = () => undefined;
    anmelden.mockImplementation(() => new Promise<undefined>((gut) => {
      loesen = () => gut(undefined);
    }));
    zeige();
    await anmeldeversuch();

    expect(knopf()).toBeDisabled();
    loesen();
  });

  it('hört auf, sobald das Laden des Profils scheitert', async () => {
    /*
      DER GEMELDETE FEHLER. Vorher lief der Kreisel weiter, obwohl über ihm
      die Meldung stand — ein zweiter Versuch sah aus wie der erste, und
      niemand wusste, ob die App noch arbeitet oder längst aufgegeben hat.
    */
    const { rerender } = zeige();
    await anmeldeversuch();
    expect(knopf()).toBeDisabled();

    // Was danach passiert: der Auth-Kontext meldet den Fehlschlag.
    authFehler = 'Die Anmeldedaten konnten nicht geladen werden.';
    rerender(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );

    await waitFor(() => expect(knopf()).not.toBeDisabled());
  });

  it('dreht sich beim ZWEITEN Versuch wieder, obwohl die Meldung verschwindet', async () => {
    /*
      Der Auth-Kontext raeumt seine Meldung zu Beginn jedes Durchlaufs weg
      (`setError(null)`). Endete der Kreisel bei JEDER Aenderung dieser
      Meldung statt nur bei einer neuen, hoerte er also genau dann auf, wenn
      der zweite Versuch gerade erst beginnt — und der Knopf saehe untaetig
      aus, waehrend er arbeitet.
    */
    const zeichne = (r: (u: React.ReactElement) => void) =>
      r(
        <MemoryRouter>
          <LoginPage />
        </MemoryRouter>,
      );

    const { rerender } = zeige();
    await anmeldeversuch();

    authFehler = 'Die Anmeldedaten konnten nicht geladen werden.';
    zeichne(rerender);
    await waitFor(() => expect(knopf()).not.toBeDisabled());

    // Zweiter Anlauf: die alte Meldung faellt weg, die Anmeldung laeuft.
    let loesen: () => void = () => undefined;
    anmelden.mockImplementation(() => new Promise<undefined>((gut) => {
      loesen = () => gut(undefined);
    }));
    await userEvent.setup().click(knopf());
    authFehler = null;
    zeichne(rerender);

    expect(knopf()).toBeDisabled();
    loesen();
  });

  it('hört auch auf, wenn Kennwort oder Adresse falsch sind', async () => {
    // Dieser Weg ging schon vorher — er darf nicht mit verloren gehen.
    anmelden.mockRejectedValue(new Error('auth/wrong-password'));
    zeige();
    await anmeldeversuch();

    expect(await screen.findByText(/Benutzername und Passwort prüfen/)).toBeInTheDocument();
    expect(knopf()).not.toBeDisabled();
  });
});

/*
  K5 (Durchsicht 15.11.2026): VORHER HIESS JEDE ABLEHNUNG „PASSWORT PRÜFEN“
  — auch ohne Netz und nach zu vielen Versuchen. Die Einordnung kommt aus
  der Anmeldeschicht (`tests/unit/anmeldeAblehnung.test.ts`); hier, was die
  Maske daraus macht.
  Gegenprobe: mit dem alten `catch` steht in allen drei Fällen „Passwort
  prüfen“ — rot.
*/
describe('Die Maske nennt den Grund, soweit er nichts verrät', () => {
  it('ohne Netz: keine Verbindung — nicht „Passwort prüfen“', async () => {
    anmelden.mockRejectedValue(new AnmeldeFehler('netz', 'Failed to fetch'));
    zeige();
    await anmeldeversuch();
    const meldung = await screen.findByRole('alert');
    expect(meldung).toHaveTextContent('Keine Verbindung zum Anmeldedienst');
    expect(meldung).not.toHaveTextContent('Passwort prüfen');
    expect(knopf()).not.toBeDisabled();
  });

  it('zu viele Versuche: warten — nicht „Passwort prüfen“', async () => {
    anmelden.mockRejectedValue(new AnmeldeFehler('zuViele', 'Request rate limit reached'));
    zeige();
    await anmeldeversuch();
    const meldung = await screen.findByRole('alert');
    expect(meldung).toHaveTextContent('Zu viele Anmeldeversuche');
    expect(meldung).not.toHaveTextContent('Passwort prüfen');
  });

  it('Störung des Anmeldedienstes: später noch einmal', async () => {
    anmelden.mockRejectedValue(new AnmeldeFehler('dienst', 'Database error querying schema'));
    zeige();
    await anmeldeversuch();
    expect(await screen.findByRole('alert')).toHaveTextContent('Der Anmeldedienst ist gerade gestört');
  });

  it('Zugangsdaten (auch ein gesperrtes Konto): ein Satz für alle — nennt die Möglichkeit „deaktiviert“, nie „gibt es nicht“', async () => {
    anmelden.mockRejectedValue(new AnmeldeFehler('zugangsdaten', 'User is banned'));
    zeige();
    await anmeldeversuch();
    const meldung = await screen.findByRole('alert');
    expect(meldung).toHaveTextContent('Anmeldung fehlgeschlagen. E-Mail bzw. Benutzername und Passwort prüfen.');
    expect(meldung).toHaveTextContent('vielleicht deaktiviert');
    expect(meldung.textContent).not.toMatch(/gibt es nicht|existiert|unbekannt|ist deaktiviert/i);
  });
});

describe('Die Marke über dem Formular', () => {
  /*
    WAS HIER SCHIEFGING UND NICHT AUFFIEL. Vor der Anmeldung ist der Mandant
    unbekannt, also sprang eine Vorgabe ein — und die zeigte das Logo des
    ersten Kunden. Bei einem Betrieb sieht das richtig aus; beim zweiten
    meldet sich seine Belegschaft unter fremdem Zeichen an. Ein Bild, das
    niemand prüft, kann jahrelang das Falsche behaupten.
  */
  it('nennt das Produkt und nicht einen Betrieb', () => {
    zeige();
    // Zweimal: auf der Bühne (Schreibtisch) und im Band der Karte (Telefon, Tablet) — je Breite ist eine sichtbar.
    expect(screen.getAllByRole('img', { name: 'Senklot' })).toHaveLength(2);
  });

  it('lädt vor der Anmeldung kein Logo eines Mandanten', () => {
    // Die Gegenprobe zur Zeile darüber: „Senklot" könnte auch NEBEN einem
    // fremden Logo stehen. Vor der Anmeldung gehört gar keines auf die Seite.
    const { container } = zeige();
    const bilder = [...container.querySelectorAll('img')];
    expect(bilder).toHaveLength(2);
    // V10 (13.11.2026): kein dunkles Band mehr über dem Formular — beide Male
    // die Marke für helles Papier, nie die weiße Fassung (die läge unsichtbar auf Papier).
    expect(bilder.map((bild) => bild.getAttribute('src')).sort()).toEqual([
      '/marke/logo.svg', '/marke/logo.svg',
    ]);
  });
});

describe('Anmelden mit Benutzername', () => {
  it('nimmt einen Namen ohne @ an — der Browser weist ihn nicht vorher ab', async () => {
    const nutzer = userEvent.setup();
    zeige();
    const feld = screen.getByLabelText(/E-Mail oder Benutzername/);
    expect(feld).toHaveAttribute('type', 'text');
    await nutzer.type(feld, 'manfred.huber');
    await nutzer.type(screen.getByLabelText(/Passwort/), 'geheim-123');
    await nutzer.click(knopf());
    // Umgesetzt wird der Name in der Anmeldeschicht (`pg/sitzung.ts`).
    expect(anmelden).toHaveBeenCalledWith('manfred.huber', 'geheim-123', true);
  });

  it('bekommt beim Zurücksetzen keinen Link versprochen', async () => {
    /*
      Die übliche Antwort „wenn es ein Konto gibt, ist eine Mail unterwegs"
      wäre hier falsch: es gibt kein Postfach.
    */
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(screen.getByRole('button', { name: 'Passwort vergessen?' }));
    const feld = screen.getByLabelText(/E-Mail/);
    expect(feld).toHaveAttribute('type', 'text');
    await nutzer.type(feld, 'manfred.huber');
    await nutzer.click(screen.getByRole('button', { name: 'Link anfordern' }));

    expect(await screen.findByText(/keinen Link per E-Mail/)).toBeInTheDocument();
    expect(zuruecksetzen).not.toHaveBeenCalled();
  });

  /*
    V14 (Durchsicht 15.11.2026): die Bitte landet bei der Leitung, ohne zu
    verraten, ob es den Namen gibt. GEGENPROBE (Erwartung): mit der alten
    Maske (nur der Hinweis) sind die ersten beiden Fälle rot.
  */
  it('schickt die Bitte an die Leitung und sagt, wohin sie ging — gleich, ob es den Namen gibt', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(screen.getByRole('button', { name: 'Passwort vergessen?' }));
    await nutzer.type(screen.getByLabelText(/E-Mail/), 'manfred.huber');
    await nutzer.click(screen.getByRole('button', { name: 'Link anfordern' }));

    expect(await screen.findByText(BITTE_AN_LEITUNG)).toBeInTheDocument();
    expect(hilfe).toHaveBeenCalledWith('manfred.huber');
    expect(BITTE_AN_LEITUNG).toMatch(/gibt es diesen Benutzernamen/);
  });

  it('kommt die Bitte nicht an (kein Netz), steht das da — ohne etwas über das Konto zu sagen', async () => {
    hilfe.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(screen.getByRole('button', { name: 'Passwort vergessen?' }));
    await nutzer.type(screen.getByLabelText(/E-Mail/), 'manfred.huber');
    await nutzer.click(screen.getByRole('button', { name: 'Link anfordern' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Die Bitte ließ sich nicht senden');
    expect(screen.queryByText(BITTE_AN_LEITUNG)).toBeNull();
  });

  it('schickt für eine Adresse den Link wie bisher', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(screen.getByRole('button', { name: 'Passwort vergessen?' }));
    await nutzer.type(screen.getByLabelText(/E-Mail/), 'petra@perl.at');
    await nutzer.click(screen.getByRole('button', { name: 'Link anfordern' }));

    expect(await screen.findByText(RUECKSETZ_HINWEIS)).toBeInTheDocument();
    expect(zuruecksetzen).toHaveBeenCalledWith('petra@perl.at');
  });

  it('hört auf zu laden, wenn der Mailversand nicht antwortet — und sagt dasselbe wie im Erfolgsfall', async () => {
    /*
      02.11.2026: „beim Anfordern der Passwort-zurücksetzen-Mail lädt es nur
      ewig“. Die Frist in `lib/netzFrist.ts` beendet den Zugriff als Fehler;
      hier steht, dass der Knopf danach aufhört und die Meldung nicht verrät,
      ob es die Adresse gibt.
    */
    zuruecksetzen.mockRejectedValueOnce(new TypeError('Keine Antwort vom Server'));
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(screen.getByRole('button', { name: 'Passwort vergessen?' }));
    await nutzer.type(screen.getByLabelText(/E-Mail/), 'petra@perl.at');
    await nutzer.click(screen.getByRole('button', { name: 'Link anfordern' }));

    expect(await screen.findByText(RUECKSETZ_HINWEIS)).toBeInTheDocument();
    expect(RUECKSETZ_HINWEIS).toMatch(/Büro ein neues Startpasswort/);
    // Kein Kreisel mehr, und der Weg zurück führt auf die Anmeldemaske.
    expect(screen.queryByRole('button', { name: 'Link anfordern' })).toBeNull();
    await nutzer.click(screen.getByRole('button', { name: 'Zurück zur Anmeldung' }));
    expect(knopf()).not.toBeDisabled();
  });
});

describe('Vor der Anmeldung erreichbar', () => {
  it('verlinkt Datenschutz und Impressum — das Impressum verlangt es (§ 5 ECG)', () => {
    zeige();
    expect(screen.getByRole('link', { name: 'Impressum' })).toHaveAttribute('href', '/impressum');
    expect(screen.getByRole('link', { name: 'Datenschutz' })).toHaveAttribute('href', '/datenschutz');
  });
});

describe('Die Startseite vorab', () => {
  it('wird geholt, während die Anmeldemaske steht', async () => {
    zeige();
    await waitFor(() => expect(vorgeladen.wert).toBe(true));
  });
});

/*
  V11 (24.12.2026): das Blatt liegt auf dem Raster der App, auch am Handy.
  Gegenprobe: davor trug nur die Bühne am Schreibtisch das Raster, und auf
  der Zwei-Faktor-Seite stand „Abmelden“ mitten im Absatz.
*/
describe('V11: Anmeldung und Zwei-Faktor-Seite auf dem Raster', () => {
  it('die Anmeldung trägt die Fläche der App und den Satz auf der Bühne', () => {
    const { container } = zeige();
    expect(container.querySelector('.anmelde-seite')).toHaveClass('hauptflaeche');
    expect(container.querySelector('.anmelde-buehne')).toHaveTextContent('Vom Anruf bis zur Rechnung.');
    expect(container.querySelector('.anmelde-buehne .lot-zeichnung-buehne')).not.toBeNull();
  });

  it('die Zwei-Faktor-Seite auch; „Abmelden“ steht in eigener Zeile', async () => {
    const { default: ZweiFaktorSeite } = await import('@/features/auth/ZweiFaktorSeite');
    const { container } = render(<MemoryRouter><ZweiFaktorSeite bedarf="pruefen" onCodes={vi.fn()} onAbmelden={vi.fn()} /></MemoryRouter>);
    expect(container.querySelector('.hauptflaeche .anmelde-karte')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Abmelden' }).closest('p')).toBeNull();
    // Der seltene Ausweg zugeklappt (D4-T18) — vor der Anmeldung da, sein Text vollständig.
    const ausweg = screen.getByText('Weder Telefon noch Code?').closest('details')!;
    expect(ausweg).not.toHaveAttribute('open');
    expect(ausweg).toHaveTextContent(/Rückruf an die Nummer aus dem Firmenbuch\.$/);
  });
});

/*
  PAKET 20 (Durchsicht 23.11.2026). Gegenprobe: am Stand davor stand die
  Antwort als Zeile auf der Anmeldemaske (D4-C7), das Passwort ließ sich nicht
  zeigen, und die Zwischenseiten hatten eine andere Gestalt (D4-B12).
*/
describe('D4-C7: Antwort als eigener Zustand, Passwort anzeigen', () => {
  async function anfordern(kennung: string) {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(screen.getByRole('button', { name: 'Passwort vergessen?' }));
    await nutzer.type(screen.getByLabelText(/E-Mail/), kennung);
    await nutzer.click(screen.getByRole('button', { name: 'Link anfordern' }));
    await screen.findByRole('status');
    return nutzer;
  }

  it('nach „Link anfordern“ steht die Antwort allein da — ohne Anmeldemaske dahinter', async () => {
    const nutzer = await anfordern('petra@perl.at');
    expect(screen.getByRole('heading', { level: 1, name: 'Postfach prüfen' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Passwort/)).toBeNull();
    await nutzer.click(screen.getByRole('button', { name: 'Zurück zur Anmeldung' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Anmelden' })).toBeInTheDocument();
    // Die Adresse bleibt stehen — sie gleich noch einmal zu tippen wäre Schikane.
    expect(screen.getByLabelText(/E-Mail/)).toHaveValue('petra@perl.at');
    expect(screen.queryByText(RUECKSETZ_HINWEIS)).toBeNull();
  });

  it('bleibt gleich: dieselbe Seite, ob es das Konto gibt oder nicht', async () => {
    await anfordern('petra@perl.at');
    const da = document.querySelector('.anmelde-karte')!.textContent;
    document.body.innerHTML = '';
    zuruecksetzen.mockRejectedValueOnce(new Error('user not found'));
    await anfordern('niemand@perl.at');
    expect(document.querySelector('.anmelde-karte')!.textContent).toBe(da);
  });

  it('„Anzeigen“ macht das Passwort lesbar und wieder zu — der Wert bleibt', async () => {
    const nutzer = userEvent.setup();
    zeige();
    const feld = screen.getByLabelText('Passwort');
    await nutzer.type(feld, 'geheim');
    expect(feld).toHaveAttribute('type', 'password');
    await nutzer.click(screen.getByRole('button', { name: /^Anzeigen/ }));
    expect(feld).toHaveAttribute('type', 'text');
    expect(feld).toHaveValue('geheim');
    await nutzer.click(screen.getByRole('button', { name: /^Verbergen.*Passwort$/ }));
    expect(feld).toHaveAttribute('type', 'password');
    expect(anmelden).not.toHaveBeenCalled();
  });

  it('D4-T19: kein Untersatz über der Anmeldung, das Sternchen bleibt', () => {
    const { container } = zeige();
    expect(screen.queryByText(/Mit den Zugangsdaten deines Betriebs/)).toBeNull();
    expect(container.querySelectorAll('.anmelde-karte [aria-hidden="true"].text-danger')).toHaveLength(2);
  });
});

describe('D4-B12: ein Weg, eine Gestalt', () => {
  it('jede Zwischenseite steht in derselben Hülle; „Abmelden“ bleibt auf jeder', async () => {
    const { default: ZweiFaktorTor } = await import('@/features/auth/ZweiFaktorTor');
    const abmelden = vi.fn();
    const nichts = vi.fn();
    for (const bedarf of ['pruefen', 'einrichten'] as const) {
      const { container, unmount } = render(<MemoryRouter><ZweiFaktorTor bedarf={bedarf} codes={null} onCodes={nichts} onCodesFertig={nichts} onAbmelden={abmelden} /></MemoryRouter>);
      expect(container.querySelector('.anmelde-seite .anmelde-buehne')).not.toBeNull();
      expect(container.querySelectorAll('.anmelde-karte h1')).toHaveLength(1);
      expect(container.querySelectorAll('.anmelde-karte .karte')).toHaveLength(0);
      await userEvent.click(screen.getByRole('button', { name: 'Abmelden' }));
      unmount();
    }
    expect(abmelden).toHaveBeenCalledTimes(2);
    const { container } = render(<MemoryRouter><ZweiFaktorTor bedarf="keiner" codes={['AAAA-BBBB']} onCodes={nichts} onCodesFertig={nichts} onAbmelden={abmelden} /></MemoryRouter>);
    expect(container.querySelector('.anmelde-karte')).toHaveTextContent('AAAA-BBBB');
    expect(screen.getByRole('button', { name: 'Codes notiert — weiter' })).toBeInTheDocument();
  });
});
