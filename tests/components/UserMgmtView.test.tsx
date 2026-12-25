import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { AppUser } from '@/types';
import UserMgmtView from '@/features/users/UserMgmtView';
import { istBenutzerkonto, kunstadresse } from '@shared/benutzername';
import { leseZahl } from '@/lib/zahl';
import { zurueckhalten } from './zurueckhalten';

/**
 * Benutzerverwaltung — wer im Betrieb was darf, und wer noch hinein kommt.
 *
 * Zwei Dinge machen diese Ansicht heikel, und beide sind still: eine falsch
 * vergebene Rolle merkt niemand, bis jemand etwas sieht, das er nicht sehen
 * soll; und eine falsch gesetzte Zahl im Zeitkonto steht am Monatsende auf
 * dem Lohnzettel, ohne dass irgendwo eine Meldung erschienen wäre.
 *
 * GEPRÜFT WIRD DIE VERDRAHTUNG. Ob die Grenzen serverseitig HALTEN, sagen die
 * Regeltests gegen den Emulator — hier steht, ob die Oberfläche dieselbe
 * Grenze zieht. Beides zusammen ist der Punkt: eine Oberfläche, die etwas
 * anbietet, das der Server ablehnt, ist ein Knopf, der nichts tut.
 */

function person(p: Partial<AppUser> & { uid: string }): AppUser {
  return {
    id: p.uid, companyId: 'perl', name: 'Max Mustermann', email: 'max@perl.at',
    role: 'Mitarbeiter', active: true, weeklyTargetHours: 40,
    yearlyVacationDays: 25, workDays: [1, 2, 3, 4, 5],
    ...p,
  } as AppUser;
}

let leute: AppUser[] = [];
let ladefehler: string | null = null;
let mailGeht = true;
let wiederaufnahme = false;

const profilAendern = vi.fn();
const anlegen = vi.fn();
const passwortMail = vi.fn();

vi.mock('@/lib/db/users', () => ({
  DEFAULT_WEEKLY_HOURS: 40,
  DEFAULT_VACATION_DAYS: 25,
  DEFAULT_WORK_DAYS: [1, 2, 3, 4, 5],
  listUsers: vi.fn(async () => {
    if (ladefehler) throw new Error(ladefehler);
    return leute;
  }),
  updateUserProfile: (...a: unknown[]) => profilAendern(...a),
}));

vi.mock('@/lib/auth/provisionUser', () => ({
  provisionUser: async (...a: unknown[]) => {
    await anlegen(...a);
    // Wie das Original: eine Kunstadresse bekommt keine Mail.
    const benutzerkonto = istBenutzerkonto((a[1] as { email?: string })?.email);
    return Promise.resolve({
      mailSent: mailGeht && !benutzerkonto, tempPassword: wiederaufnahme ? '' : 'Kupfer-7742-Rohr', benutzerkonto,
      uid: 'angefangen', startpasswortNoetig: wiederaufnahme,
    });
  },
  resendPasswordReset: (...a: unknown[]) => {
    passwortMail(...a);
    return Promise.resolve();
  },
}));

let angemeldet = {
  uid: 'gf1', companyId: 'perl', name: 'Chefin', role: 'Geschäftsführung' as AppUser['role'],
};
/*
  Der Betrieb kommt mit: an ihm hängt der Beginn des Urlaubsjahres, und davon
  hängt der aliquote Vorschlag beim Neueintritt ab.
*/
let betrieb: Record<string, unknown> = { id: 'perl', name: 'Perl Installationen' };
/** Gesetzt, wenn der Senklot-Support den Betrieb mitbearbeitet. */
let einblick: { stufe: string } | null = null;
vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: angemeldet, company: betrieb, einblick }),
}));

/** Zeigt die Adresse an, damit Filter in der Adresse prüfbar sind. */
function Adresse() {
  const ort = useLocation();
  return <output data-testid="adresse">{ort.pathname + ort.search}</output>;
}

function zeige(adresse = '/user-mgmt') {
  return render(
    // Die Liste verweist in die Akte — ohne Router wirft jeder `Link`.
    <MemoryRouter initialEntries={[adresse]}>
      <ToastProvider>
        <Routes>
          <Route path="/user-mgmt" element={<><UserMgmtView /><Adresse /></>} />
          <Route path="/user-mgmt/:uid" element={<Adresse />} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>,
  );
}

/**
 * Das Anlege-Formular aufklappen.
 *
 * SEIT DEM 18.09. STEHT ES NICHT MEHR OFFEN. Gemessen am Telefon begann die
 * Benutzerliste bei 932 px — eineinhalb Bildschirme unter der Kante. Ein
 * Benutzer wird ein paarmal im Jahr angelegt und dauernd nachgesehen.
 */
async function formOeffnen(resturlaub: string | null = '25') {
  // Die Hauptaktion heisst seit dem Umbau auf „Lot“ wie der Knopf im Formular.
  await userEvent.click(await screen.findByRole('button', { name: 'Benutzer anlegen' }));
  /*
    BEIM UMSTIEG IST DER RESTURLAUB PFLICHT (Testbericht 30.09.2026, M4) —
    die Vorgabe des Formulars ist der Umstieg. Wer das Pflichtfeld selbst
    prüfen will, übergibt `null`.
  */
  if (resturlaub !== null) {
    await userEvent.type(await screen.findByLabelText(/Resturlaub beim Umstieg/), resturlaub);
  }
}

beforeEach(() => {
  leute = [];
  ladefehler = null;
  mailGeht = true;
  wiederaufnahme = false;
  angemeldet = { uid: 'gf1', companyId: 'perl', name: 'Chefin', role: 'Geschäftsführung' };
  betrieb = { id: 'perl', name: 'Perl Installationen' };
  einblick = null;
  profilAendern.mockReset().mockResolvedValue(undefined);
  anlegen.mockReset();
  passwortMail.mockReset();
  // Die Ansicht scrollt beim Wechsel in den Bearbeitungsmodus nach oben;
  // jsdom kennt das nicht.
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});


/* `mitarbeiter-anlegen` weist den Support ab — vorher erst nach dem ganzen Formular (N-S-4). */
describe('Im Einblick des Supports', () => {
  it('bietet die Seite „Benutzer anlegen“ nicht an, die Liste bleibt', async () => {
    einblick = { stufe: 'mitarbeiten' };
    angemeldet = { uid: 'plattform', companyId: 'perl', name: 'Senklot Support', role: 'Administrator' };
    zeige();
    expect(await screen.findByRole('heading', { name: 'Benutzerverwaltung' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Benutzer anlegen' })).not.toBeInTheDocument();
  });

  it('bleibt gleich: der Betrieb selbst hat den Knopf', async () => {
    zeige();
    expect(await screen.findByRole('button', { name: 'Benutzer anlegen' })).toBeInTheDocument();
  });
});

/* „Benutzer (0)“ stand da, solange die Liste lud (Analyse 10.10.2026). */
describe('Die Zahl der Benutzer', () => {
  it('steht erst mit der Liste da', async () => {
    const { listUsers } = await import('@/lib/db/users');
    const liste = zurueckhalten<unknown>();
    vi.mocked(listUsers).mockImplementationOnce(liste.antwort as never);
    zeige();
    expect(await screen.findByText('Benutzer')).toBeInTheDocument();
    await waitFor(() => expect(liste.gefragt).toBe(true));
    expect(screen.queryByRole('heading', { name: /Benutzer \(0\)/ })).not.toBeInTheDocument();
    await act(async () => liste.liefern(leute));
    expect(await screen.findByRole('heading', { name: `Benutzer (${leute.length})` })).toBeInTheDocument();
  });

  it('V11: die Rollen tragen den Achskreis, das Blatt darüber nur seinen Titel (Gegenprobe: vorher auch er)', async () => {
    leute = [person({ uid: 'u2', name: 'Erna Beispiel' })];
    zeige();
    const kopf = await screen.findByRole('heading', { name: 'Benutzer (1)' });
    expect(kopf.querySelector('.achskreis')).toBeNull();
    expect(document.querySelector('.abschnitt .achskreis')).toHaveTextContent('1');
  });
});

describe('Benutzerverwaltung — das Zeitkonto', () => {
  it('nimmt eine eingetragene NULL als Null, nicht als Vorgabe', async () => {
    /**
     * DER TEUERSTE FEHLER DIESER ANSICHT, und er war unsichtbar.
     * `Number(x) || VORGABE` faellt bei einer eingegebenen 0 auf die Vorgabe
     * zurueck — in JavaScript ist die Null unwahr. Beide Felder erlauben
     * ausdruecklich `min="0"`. Wer null Wochenstunden eintraegt
     * (geringfuegig, ruhendes Dienstverhaeltnis), bekam vierzig, und jeder
     * Monat produzierte danach rund 170 Minusstunden — auf dem Lohnzettel.
     */
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Aushilfe');
    await userEvent.type(screen.getByRole('textbox', { name: /Mail/ }), 'aushilfe@perl.at');
    await userEvent.click(screen.getByRole('button', { name: /Zeitkonto-Einstellungen/ }));

    const stunden = await screen.findByRole('textbox', { name: /Wochenstunden/ });
    await userEvent.clear(stunden);
    await userEvent.type(stunden, '0');
    const urlaub = screen.getByRole('textbox', { name: /Urlaubstage/ });
    await userEvent.clear(urlaub);
    await userEvent.type(urlaub, '0');

    await userEvent.click(screen.getByRole('button', { name: /Anlegen|Benutzer anlegen/ }));

    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][1]).toMatchObject({
      weeklyTargetHours: 0,
      yearlyVacationDays: 0,
    });
  });

  it('faellt bei einem LEER gelassenen Feld auf die Vorgabe zurueck', async () => {
    // Der Rueckfall selbst ist richtig — leer heisst „nicht entschieden",
    // und ein Zeitkonto ohne Sollstunden rechnet gar nicht.
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Neu');
    await userEvent.type(screen.getByRole('textbox', { name: /Mail/ }), 'neu@perl.at');
    await userEvent.click(screen.getByRole('button', { name: /Zeitkonto-Einstellungen/ }));
    await userEvent.clear(await screen.findByRole('textbox', { name: /Wochenstunden/ }));
    await userEvent.click(screen.getByRole('button', { name: /Anlegen|Benutzer anlegen/ }));

    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][1].weeklyTargetHours).toBe(40);
  });

  it('nimmt einen negativen Start-Saldo mit', async () => {
    // Wer mit Minusstunden uebernommen wird, startet mit Minusstunden. Ein
    // verschluckter Start-Saldo verschenkt oder erfindet Arbeitszeit.
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Uebernahme');
    await userEvent.type(screen.getByRole('textbox', { name: /Mail/ }), 'ue@perl.at');
    await userEvent.click(screen.getByRole('button', { name: /Zeitkonto-Einstellungen/ }));
    const saldo = await screen.findByRole('textbox', { name: /Start-Saldo/ });
    await userEvent.clear(saldo);
    await userEvent.type(saldo, '-12.5');
    await userEvent.click(screen.getByRole('button', { name: /Anlegen|Benutzer anlegen/ }));

    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][1].initialOvertime).toBe(-12.5);
  });
});

describe('Benutzerverwaltung — die Rolle Administrator', () => {
  it('bietet der Geschaeftsfuehrung die Rolle Administrator NICHT an', async () => {
    /**
     * Dieselbe Grenze steht in `firestore.rules` und ist dort die Wahrheit.
     * Hier wird sie sichtbar gemacht — sonst waere es ein Knopf, der
     * serverseitig scheitert, ohne dass jemand versteht warum.
     */
    zeige();
    await formOeffnen();
    const rolle = await screen.findByRole('combobox', { name: /Rolle/ });
    expect(within(rolle).queryByRole('option', { name: 'Administrator' })).not.toBeInTheDocument();
    expect(within(rolle).getByRole('option', { name: 'Geschäftsführung' })).toBeInTheDocument();
  });

  it('bietet sie einem Administrator schon an', async () => {
    angemeldet = { uid: 'ad1', companyId: 'perl', name: 'Admin', role: 'Administrator' };
    zeige();
    await formOeffnen();
    const rolle = await screen.findByRole('combobox', { name: /Rolle/ });
    expect(within(rolle).getByRole('option', { name: 'Administrator' })).toBeInTheDocument();
  });

  /*
    „laesst die Geschaeftsfuehrung einen Administrator nicht anfassen" steht
    jetzt in `BenutzerakteView.test.tsx`. Hier stand dazu ein „nur durch
    Administrator" OHNE Weg zur Person — eine Sackgasse. Die Liste führt
    jetzt auch dorthin; wer nicht ändern darf, erfährt es in der Akte.
  */
  it('führt auch zu einem Administrator, den man nicht ändern darf', async () => {
    leute = [person({ uid: 'ad1', name: 'Root Person', role: 'Administrator' })];
    zeige();

    // Seit dem Umbau auf „Lot“ ist die ganze Zeile der Weg in die Akte —
    // geschützt bleibt, dass er auch zu einem Administrator führt.
    const zeile = (await screen.findByText('Root Person')).closest('li') as HTMLElement;
    expect(within(zeile).getByRole('link', { name: 'Root Person' })).toHaveAttribute(
      'href', '/user-mgmt/ad1',
    );
  });
});

describe('Benutzerverwaltung — anlegen und bearbeiten', () => {
  /*
    „uebernimmt beim Bearbeiten die bestehenden Werte" und „aendert das
    Profil statt einen zweiten Zugang anzulegen" stehen jetzt in
    `BenutzerakteView.test.tsx` — dort wird bearbeitet. Was HIER bleibt, ist
    die Grenze zwischen den beiden Ansichten.
  */
  it('legt aus diesem Formular nur an — ändern kann es nicht mehr', async () => {
    leute = [person({ uid: 'u2', name: 'Erna Beispiel' })];
    zeige();
    await formOeffnen();

    await screen.findByText('Erna Beispiel');
    expect(screen.getByText('Neuen Benutzer anlegen')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bearbeiten' })).not.toBeInTheDocument();

    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), 'Neu Person');
    await userEvent.type(screen.getByRole('textbox', { name: /E-Mail/ }), 'neu@perl.at');
    await userEvent.click(screen.getByRole('button', { name: 'Benutzer anlegen' }));

    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(profilAendern).not.toHaveBeenCalled();
  });

  it('zeigt das Startpasswort, wenn die Willkommens-Mail nicht rausging', async () => {
    /**
     * Ohne diesen Weg haette der neue Mitarbeiter KEINEN Zugang und niemand
     * wuesste es: das Konto steht in der Liste, die Anmeldung ist unmoeglich.
     * Das Passwort wird nur dieses eine Mal angezeigt.
     */
    mailGeht = false;
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Neuling');
    await userEvent.type(screen.getByRole('textbox', { name: /Mail/ }), 'neuling@perl.at');
    await userEvent.click(screen.getByRole('button', { name: /Anlegen|Benutzer anlegen/ }));

    const hinweis = await screen.findByRole('alert');
    expect(within(hinweis).getByText('Kupfer-7742-Rohr')).toBeInTheDocument();
  });

  it('führt nach wiederhergestelltem Profil zur Passwortvergabe statt ein falsches Passwort anzuzeigen', async () => {
    mailGeht = false;
    wiederaufnahme = true;
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Neuling');
    await userEvent.type(screen.getByRole('textbox', { name: /Mail/ }), 'neuling@perl.at');
    await userEvent.click(screen.getByRole('button', { name: /Anlegen|Benutzer anlegen/ }));
    expect(await screen.findByRole('link', { name: 'Zur Mitarbeiterakte' })).toHaveAttribute('href', '/user-mgmt/angefangen');
    expect(screen.queryByTestId('startpasswort')).not.toBeInTheDocument();
  });

  it('zeigt es NICHT, wenn die Mail durchging', async () => {
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Neuling');
    await userEvent.type(screen.getByRole('textbox', { name: /Mail/ }), 'neuling@perl.at');
    await userEvent.click(screen.getByRole('button', { name: /Anlegen|Benutzer anlegen/ }));

    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(screen.queryByText('Kupfer-7742-Rohr')).not.toBeInTheDocument();
  });

  it('nennt eine doppelte Mailadresse beim Namen', async () => {
    // „Konnte nicht angelegt werden" schickt den Benutzer auf die Suche. Der
    // Grund ist bekannt, also gehoert er auch hin.
    anlegen.mockImplementation(() => {
      throw new Error('auth/email-already-in-use');
    });
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Doppelt');
    await userEvent.type(screen.getByRole('textbox', { name: /Mail/ }), 'max@perl.at');
    await userEvent.click(screen.getByRole('button', { name: /Anlegen|Benutzer anlegen/ }));

    expect(await screen.findByText(/E-Mail ist bereits vergeben/)).toBeInTheDocument();
  });
});

describe('Benutzerverwaltung — die Liste', () => {
  it('unterscheidet einen leeren Betrieb von einer erfolglosen Suche', async () => {
    zeige();
    expect(await screen.findByText(/Noch keine Benutzer/)).toBeInTheDocument();
  });

  it('sagt bei erfolgloser Suche, wonach gesucht wurde', async () => {
    leute = Array.from({ length: 8 }, (_, i) =>
      person({ uid: `u${i}`, name: `Person ${i}`, email: `p${i}@perl.at` }),
    );
    zeige();
    await userEvent.type(await screen.findByRole('searchbox', { name: /Suche/ }), 'Wasserhahn');
    expect(await screen.findByText(/Gesucht wurde „.+“ in Name, E-Mail und Benutzername\./)).toBeInTheDocument();
  });

  it('blendet deaktivierte Konten aus der Vorgabeansicht aus', async () => {
    leute = [
      person({ uid: 'u2', name: 'Erna Beispiel' }),
      person({ uid: 'u3', name: 'Ausgeschieden', active: false }),
    ];
    zeige();

    expect(await screen.findByText('Erna Beispiel')).toBeInTheDocument();
    expect(screen.queryByText('Ausgeschieden')).not.toBeInTheDocument();
  });

  it('nennt deaktivierte Konten im Filter und an der Zeile „deaktiviert“ (Runde 3, G5)', async () => {
    leute = [
      person({ uid: 'u2', name: 'Erna Beispiel' }),
      person({ uid: 'u3', name: 'Ausgeschieden', active: false }),
    ];
    zeige();
    // Der Filter steht seit dem Umbau auf „Lot“ als Segmente da; geschützt
    // bleibt das Wort „Deaktivierte“ mit der Zahl.
    const filter = await screen.findByRole('group', { name: 'Benutzer nach Status filtern' });
    expect(within(filter).getByRole('button', { name: 'Deaktivierte 1' })).toBeInTheDocument();
    await userEvent.click(within(filter).getByRole('button', { name: 'Alle' }));
    expect(await screen.findByText('Ausgeschieden')).toBeInTheDocument();
    expect(screen.getByText('Deaktiviert')).toBeInTheDocument();
    expect(screen.queryByText(/inaktiv/i)).not.toBeInTheDocument();
  });

  it('trägt „deaktiviert“ mit dem Zeichen „storniert“, ein aktives Konto keines (Planlinie B3)', async () => {
    leute = [
      person({ uid: 'u2', name: 'Erna Beispiel' }),
      person({ uid: 'u3', name: 'Ausgeschieden', active: false }),
    ];
    zeige();
    const filter = await screen.findByRole('group', { name: 'Benutzer nach Status filtern' });
    await userEvent.click(within(filter).getByRole('button', { name: 'Alle' }));
    expect(await screen.findByText('Deaktiviert')).toHaveClass('stand', 'stand-storniert');
    // Gegenprobe: an der aktiven Zeile steht kein Zeichen — „aktiv“ ist der Normalfall und kein Wort wert.
    const erna = screen.getByText('Erna Beispiel').closest('li, a') as HTMLElement;
    expect(erna.querySelector('.stand')).toBeNull();
  });

  it('führt mit der ganzen Zeile in die Akte (Linie „Lot“)', async () => {
    leute = [person({ uid: 'u2', name: 'Erna Beispiel' })];
    zeige();
    await userEvent.click(await screen.findByRole('link', { name: 'Erna Beispiel' }));
    expect(screen.getByTestId('adresse')).toHaveTextContent('/user-mgmt/u2');
  });

  it('zeigt die Suche auch bei wenigen Benutzern', async () => {
    // Gegenprobe zur früheren Schwelle von acht Benutzern: jede Liste hat eine Suche.
    leute = [person({ uid: 'u2', name: 'Erna Beispiel' })];
    zeige();
    expect(await screen.findByRole('searchbox', { name: /Suche/ })).toBeInTheDocument();
  });

  it('hält Filter und Suche in der Adresse und liest sie von dort', async () => {
    leute = [
      person({ uid: 'u2', name: 'Erna Beispiel' }),
      person({ uid: 'u3', name: 'Ausgeschieden', active: false }),
    ];
    zeige('/user-mgmt?status=inaktiv');
    expect(await screen.findByText('Ausgeschieden')).toBeInTheDocument();
    expect(screen.queryByText('Erna Beispiel')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deaktivierte 1' })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(screen.getByRole('button', { name: 'Aktive' }));
    // Die Vorgabe steht nicht in der Adresse — ein Lesezeichen bleibt kurz.
    expect(screen.getByTestId('adresse')).toHaveTextContent(/^\/user-mgmt$/);
    await userEvent.type(screen.getByRole('searchbox', { name: /Suche/ }), 'Erna');
    expect(screen.getByTestId('adresse')).toHaveTextContent('/user-mgmt?suche=Erna');
  });

  it('zeigt je Gruppe höchstens 20 Zeilen, dann „und N weitere anzeigen“', async () => {
    leute = Array.from({ length: 23 }, (_, i) =>
      person({ uid: `u${i}`, name: `Person ${String(i).padStart(2, '0')}`, email: `p${i}@perl.at` }),
    );
    zeige();
    await screen.findByText('Person 00');
    expect(screen.getByText('Person 19')).toBeInTheDocument();
    expect(screen.queryByText('Person 20')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'und 3 weitere anzeigen' }));
    expect(screen.getByText('Person 22')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /weitere anzeigen/ })).not.toBeInTheDocument();
  });

  it('zeigt die Liste zuerst, nicht die leere Maske', async () => {
    // Gemessen: 932 px bis zur ersten Zeile. Ein Benutzer wird ein paarmal im
    // Jahr angelegt und dauernd nachgesehen.
    zeige();
    await screen.findByRole('button', { name: 'Benutzer anlegen' });
    expect(screen.queryByRole('textbox', { name: /^Name/ })).not.toBeInTheDocument();
  });

  it('zeigt den Ladefehler AUCH bei zugeklapptem Formular', async () => {
    /*
      DIE VERSCHLECHTERUNG, DIE BEIM ZUKLAPPEN FAST ENTSTANDEN WÄRE. Der
      Ladefehler der LISTE stand im Anlege-Formular; solange das immer offen
      war, fiel das nicht auf. Zugeklappt wäre er unsichtbar geworden — die
      Liste bliebe leer, und niemand erführe, warum.
    */
    ladefehler = 'Fehlende Berechtigung';
    zeige();
    expect(await screen.findByText(/Fehlende Berechtigung/)).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /^Name/ })).not.toBeInTheDocument();
  });

  it('zeigt den Ladefehler, statt „keine Benutzer“ zu behaupten', async () => {
    ladefehler = 'Fehlende Berechtigung';
    zeige();
    expect(await screen.findByText(/Fehlende Berechtigung/)).toBeInTheDocument();
  });
});

describe('Neueintritt oder Bestand', () => {
  it('fragt danach, bevor jemand die Zeitkonto-Felder überhaupt aufklappt', async () => {
    /*
      DIE FALLE SASS IM EINGEKLAPPTEN TEIL. Wer ihn nie öffnete, bekam die
      Vorbelegung — für einen Bestandsmitarbeiter richtig, für einen
      Neueintritt der VOLLE Jahresanspruch ab Tag eins.
    */
    zeige();
    await formOeffnen();
    expect(await screen.findByLabelText(/Tritt neu ein/)).toBeInTheDocument();
    // Und die Vorgabe ist der Bestand — also das Verhalten von vorher.
    expect((screen.getByLabelText(/Arbeitet schon im Betrieb/) as HTMLInputElement).checked)
      .toBe(true);
  });

  /*
    Testbericht 30.09.2026, M4: hier stand „legt einen Bestandsmitarbeiter an
    wie bisher: Resturlaub bleibt leer“ — und leer hiess voller Jahresanspruch.
    Beim Umstieg mitten im Jahr stimmte das fast nie.
  */
  it('verlangt beim Umstieg den Resturlaub — leer geht nicht mehr', async () => {
    zeige();
    await formOeffnen(null);
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Berta Bestand');
    await userEvent.type(screen.getByRole('textbox', { name: /Mail/ }), 'berta@perl.at');
    expect(screen.getByLabelText(/Resturlaub beim Umstieg/)).toBeRequired();
    // Am Browser vorbei abgeschickt: die Maske sagt es selbst.
    fireEvent.submit(screen.getByRole('button', { name: /Anlegen|Benutzer anlegen/ }).closest('form')!);
    expect(await screen.findByText(/Bitte den Resturlaub beim Umstieg angeben/)).toBeInTheDocument();
    expect(anlegen).not.toHaveBeenCalled();
  });

  it('nimmt den Resturlaub beim Umstieg mit, auch 0', async () => {
    zeige();
    await formOeffnen('0');
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Berta Bestand');
    await userEvent.type(screen.getByRole('textbox', { name: /Mail/ }), 'berta@perl.at');
    await userEvent.click(screen.getByRole('button', { name: /Anlegen|Benutzer anlegen/ }));
    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][1]).toMatchObject({ initialVacationDays: 0 });
  });

  it('schlägt beim Neueintritt den aliquoten Anspruch vor und zeigt die Rechnung', async () => {
    zeige();
    await formOeffnen();
    await userEvent.click(screen.getByLabelText(/Tritt neu ein/));
    await userEvent.click(screen.getByRole('button', { name: /Zeitkonto-Einstellungen/ }));

    const eintritt = await screen.findByLabelText('Eintrittsdatum');
    await userEvent.clear(eintritt);
    await userEvent.type(eintritt, '2026-10-15');

    // Taggenau (M3): 25 × 78 Kalendertage ÷ 365 = 5,34 — und die Rechnung steht daneben.
    expect((screen.getByLabelText(/Urlaub im ersten Jahr/) as HTMLInputElement).value).toBe('5,34');
    expect(screen.getByText(/× 78 Kalendertage ab dem Eintritt ÷ 365/)).toBeInTheDocument();
  });

  it('schreibt den Vorschlag österreichisch: TT.MM.JJJJ und Dezimalkomma (Runde 3, G1)', async () => {
    // Gesehen: „Vorschlag für 2026-10-06: 5.96 Tage“ — Datum und Zahl wie aus der Datenbank.
    zeige();
    await formOeffnen();
    await userEvent.click(screen.getByLabelText(/Tritt neu ein/));
    await userEvent.click(screen.getByRole('button', { name: /Zeitkonto-Einstellungen/ }));

    const eintritt = await screen.findByLabelText('Eintrittsdatum');
    await userEvent.clear(eintritt);
    await userEvent.type(eintritt, '2026-10-15');

    const satz = screen.getByText(/Vorschlag für/).textContent ?? '';
    expect(satz).toMatch(/^Vorschlag für 15\.10\.2026: 5,34 Tage/);
    expect(satz).not.toMatch(/2026-10-15|5\.34/);
  });

  it('trägt den Vorschlag sofort beim Umschalten ein, nicht erst beim Datum', async () => {
    /*
      SONST BLIEBE DAS FELD LEER — und leer heisst in `alsProfil` „nicht
      angegeben", also voller Jahresanspruch. Genau die Falle, die diese Wahl
      schliessen soll, wäre damit zurück: wer auf „tritt neu ein" klickt und
      das vorbelegte Datum stehen lässt, bekäme wieder 25 Tage.

      Geprüft wird nur, DASS eine Zahl drinsteht — welche, hängt am heutigen
      Tag und gehört in die Rechenprüfung, nicht hierher.
    */
    zeige();
    await formOeffnen();
    await userEvent.click(screen.getByLabelText(/Tritt neu ein/));
    await userEvent.click(screen.getByRole('button', { name: /Zeitkonto-Einstellungen/ }));

    const feld = (await screen.findByLabelText(/Urlaub im ersten Jahr/)) as HTMLInputElement;
    expect(feld.value).not.toBe('');
    expect(leseZahl(feld.value).wert).not.toBeNull();
  });

  it('verlangt beim Neueintritt keinen Überstundensaldo', async () => {
    // Wer eintritt, bringt keine mit. Ein Feld, in das nur eine 0 gehört, ist
    // eine Gelegenheit für einen Tippfehler und sonst nichts.
    zeige();
    await formOeffnen();
    await userEvent.click(screen.getByLabelText(/Tritt neu ein/));
    await userEvent.click(screen.getByRole('button', { name: /Zeitkonto-Einstellungen/ }));

    expect(await screen.findByLabelText('Eintrittsdatum')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Start-Saldo/)).toBeNull();
  });

  it('rechnet den Vorschlag nach dem Urlaubsjahr des Betriebs', async () => {
    /*
      Bei einem Urlaubsjahr ab 1. Juli liegt ein Eintritt im Oktober im
      Urlaubsjahr, das noch 259 Tage läuft — nach dem Kalender gerechnet
      bekäme die Person ein halbes Jahr Urlaub zu wenig.
    */
    betrieb = { id: 'perl', name: 'Perl Installationen', urlaubJahresbeginn: '07-01' };
    zeige();
    await formOeffnen();
    await userEvent.click(screen.getByLabelText(/Tritt neu ein/));
    await userEvent.click(screen.getByRole('button', { name: /Zeitkonto-Einstellungen/ }));

    const eintritt = await screen.findByLabelText('Eintrittsdatum');
    await userEvent.clear(eintritt);
    await userEvent.type(eintritt, '2026-10-15');

    expect((screen.getByLabelText(/Urlaub im ersten Jahr/) as HTMLInputElement).value)
      .toBe('17,74');
  });

  it('rechnet je begonnenem Monat ein Zwölftel, wenn der Betrieb es so eingestellt hat (18.10.2026)', async () => {
    betrieb = { id: 'perl', name: 'Perl Installationen', urlaubEintrittAliquot: 'zwoelftel' };
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Nico Neu');
    await userEvent.type(screen.getByRole('textbox', { name: /Mail/ }), 'nico@perl.at');
    await userEvent.click(screen.getByLabelText(/Tritt neu ein/));
    await userEvent.click(screen.getByRole('button', { name: /Zeitkonto-Einstellungen/ }));

    const eintritt = await screen.findByLabelText('Eintrittsdatum');
    await userEvent.clear(eintritt);
    await userEvent.type(eintritt, '2026-09-30');
    // September bis Dezember: vier begonnene Monate, 25 × 4 ÷ 12.
    expect((screen.getByLabelText(/Urlaub im ersten Jahr/) as HTMLInputElement).value).toBe('8,33');
    expect(screen.getByText(/je begonnenem Monat ein Zwölftel: 25 Tage Jahresanspruch × 4 ÷ 12/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Anlegen|Benutzer anlegen/ }));
    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][1]).toMatchObject({ initialVacationDays: 8.33, appStartDate: '2026-09-30' });
  });

  it('schreibt den Vorschlag auch wirklich in die Anlage', async () => {
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Nico Neu');
    await userEvent.type(screen.getByRole('textbox', { name: /Mail/ }), 'nico@perl.at');
    await userEvent.click(screen.getByLabelText(/Tritt neu ein/));
    await userEvent.click(screen.getByRole('button', { name: /Zeitkonto-Einstellungen/ }));

    const eintritt = await screen.findByLabelText('Eintrittsdatum');
    await userEvent.clear(eintritt);
    await userEvent.type(eintritt, '2026-10-15');
    await userEvent.click(screen.getByRole('button', { name: /Anlegen|Benutzer anlegen/ }));

    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][1]).toMatchObject({
      initialVacationDays: 5.34,
      appStartDate: '2026-10-15',
      initialOvertime: 0,
    });
  });
});

describe('Anlegen mit Benutzername statt E-Mail', () => {
  async function mitBenutzername(name: string) {
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Manfred Huber');
    await userEvent.selectOptions(screen.getByLabelText('Anmeldung mit'), 'benutzername');
    expect(screen.queryByRole('textbox', { name: /E-Mail/ })).not.toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: /Benutzername/ }), name);
    await userEvent.click(screen.getByRole('button', { name: 'Benutzer anlegen' }));
  }

  it('legt das Konto unter der Kunstadresse an — klein geschrieben', async () => {
    await mitBenutzername('Manfred.Huber');
    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect((anlegen.mock.calls[0][1] as { email: string }).email)
      .toBe(kunstadresse('manfred.huber'));
  });

  it('nennt Benutzername und Startpasswort — ohne von einer gescheiterten Mail zu reden', async () => {
    await mitBenutzername('manfred.huber');
    const hinweis = await screen.findByRole('alert');
    expect(within(hinweis).getByText('Kupfer-7742-Rohr')).toBeInTheDocument();
    expect(within(hinweis).getByText('manfred.huber')).toBeInTheDocument();
    expect(within(hinweis).getByText(/Zugangsdaten für Manfred Huber/)).toBeInTheDocument();
    expect(within(hinweis).queryByText(/konnte nicht gesendet/)).not.toBeInTheDocument();
  });

  /*
    S-8 (24.12.2026). GEGENPROBE (gesehen): ohne den Knopf bleibt das
    Formular mit der Meldung stehen.
  */
  it('bietet den freien Namen an, wenn der gewünschte nicht geht — und legt erst mit dem Knopf an', async () => {
    anlegen.mockRejectedValueOnce(Object.assign(new Error('Den Benutzernamen „manfred.huber“ kann Senklot nicht vergeben — bitte einen anderen wählen.'), { vorschlag: 'manfred.huber2' }));
    await mitBenutzername('manfred.huber');
    await userEvent.click(await screen.findByRole('button', { name: '„manfred.huber2“ verwenden' }));
    expect(screen.getByRole('textbox', { name: /Benutzername/ })).toHaveValue('manfred.huber2');
    expect(screen.queryByText(/kann Senklot nicht vergeben/)).not.toBeInTheDocument();
    expect(anlegen).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Benutzer anlegen' }));
    await waitFor(() => expect(anlegen).toHaveBeenCalledTimes(2));
    expect((anlegen.mock.calls[1][1] as { email: string }).email).toBe(kunstadresse('manfred.huber2'));
  });

  it('geht die Adresse nicht, führt der Knopf zum Benutzernamen; die Meldung steht im Formular', async () => {
    anlegen.mockRejectedValueOnce(Object.assign(new Error('Mit m@perl.at lässt sich kein Konto anlegen — bitte eine andere Adresse verwenden.'), { vorschlag: 'manfred.huber' }));
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Manfred Huber');
    await userEvent.type(screen.getByRole('textbox', { name: /E-Mail/ }), 'm@perl.at');
    await userEvent.click(screen.getByRole('button', { name: 'Benutzer anlegen' }));
    const meldung = await screen.findByText(/lässt sich kein Konto anlegen/);
    expect(meldung.closest('form')).not.toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Stattdessen mit Benutzername „manfred.huber“' }));
    expect(screen.getByRole('textbox', { name: /Benutzername/ })).toHaveValue('manfred.huber');
  });

  it('weist einen unbrauchbaren Namen ab, bevor etwas angelegt wird', async () => {
    await mitBenutzername('jürgen');
    expect(await screen.findByText(/„ue“ statt „ü“/)).toBeInTheDocument();
    expect(anlegen).not.toHaveBeenCalled();
  });

  it('zeigt in der Liste den Benutzernamen statt der Kunstadresse', async () => {
    leute = [person({ uid: 'u3', name: 'Hans Helfer', email: kunstadresse('hans') })];
    zeige();
    await screen.findByText('Hans Helfer');
    expect(screen.getByText('hans')).toBeInTheDocument();
    expect(screen.queryByText(/senklot\.invalid/)).not.toBeInTheDocument();
  });
});

describe('Filter mit Namen (Prüflauf 25.09.2026, P4-07)', () => {
  it('nennt die Auswahl „Benutzer nach Status filtern“ — ohne Namen hieß sie für die Vorlesehilfe nur „Auswahl“', async () => {
    zeige();
    // Seit „Lot“ eine Gruppe von Segmenten statt einer Auswahlliste — der Name bleibt.
    expect(await screen.findByRole('group', { name: 'Benutzer nach Status filtern' })).toBeInTheDocument();
  });
});

// Analyse 03.10.2026, Paket 1 — die Kennzahlenzeile ist weg, die Liste zeigt die Leute.
describe('Keine Kennzahlenzeile über der Liste', () => {
  it('zeigt die Leute nach Rolle, ohne „Benutzer / Aktiv / Außendienst“', async () => {
    leute = [
      person({ uid: 'm1', name: 'Monteur Eins', role: 'Mitarbeiter' }),
      person({ uid: 'p1', name: 'Projekt Leiter', role: 'Projektleiter' }),
    ];
    zeige();
    expect(await screen.findByText('Monteur Eins')).toBeInTheDocument();
    expect(screen.getByText('Projekt Leiter')).toBeInTheDocument();
    expect(screen.queryByText('Außendienst')).toBeNull();
    expect(screen.queryByText('Aktiv')).toBeNull();
  });
});

describe('Anlage: Lehrbeginn vor dem Eintritt (Runde 3, G18)', () => {
  async function lehrlingMitEintritt(lehrbeginn: string) {
    zeige();
    await formOeffnen();
    await userEvent.selectOptions(screen.getByLabelText('Einstufung'), 'lehrling');
    await userEvent.click(screen.getByLabelText(/Tritt neu ein/));
    await userEvent.click(screen.getByRole('button', { name: /Zeitkonto-Einstellungen/ }));
    const eintritt = await screen.findByLabelText('Eintrittsdatum');
    await userEvent.clear(eintritt);
    await userEvent.type(eintritt, '2026-10-15');
    await userEvent.type(screen.getByLabelText(/^Lehrbeginn/), lehrbeginn);
  }

  it('fragt „Wird Lehrzeit angerechnet?“, sperrt aber nicht', async () => {
    await lehrlingMitEintritt('2025-09-01');
    expect(screen.getByText(/Der Lehrbeginn liegt vor dem Eintritt \(15\.10\.2026\)\. Wird Lehrzeit angerechnet\?/)).toBeInTheDocument();
  });

  it('Gegenprobe: Lehrbeginn am Eintritt — kein Hinweis', async () => {
    await lehrlingMitEintritt('2026-10-15');
    expect(screen.queryByText(/Der Lehrbeginn liegt vor dem Eintritt/)).not.toBeInTheDocument();
  });
});

/*
  DAS GEBURTSDATUM BEI DER ANLAGE (A7, 24.10.2026): bei Lehrlingen Pflicht,
  sonst freiwillig; unter 18 mit zu langem Soll dieselbe Rückfrage wie in
  der Akte.
*/
describe('Anlage: Geburtsdatum für den Jugendschutz', () => {
  async function ausfuellen(name: string, mail: string, lehrling: boolean) {
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), name);
    await userEvent.type(screen.getByRole('textbox', { name: /Mail/ }), mail);
    if (lehrling) {
      await userEvent.selectOptions(screen.getByLabelText('Einstufung'), 'lehrling');
      await userEvent.type(screen.getByLabelText(/^Lehrbeginn/), '2026-09-01');
    }
  }
  const anlegenKlicken = () => userEvent.click(screen.getByRole('button', { name: /Anlegen|Benutzer anlegen/ }));

  it('Gegenprobe: ein Lehrling ohne Geburtsdatum wird nicht angelegt', async () => {
    await ausfuellen('Leo Lehrling', 'leo@perl.at', true);
    await anlegenKlicken();
    expect(await screen.findByText(/Bei einem Lehrling ist das Geburtsdatum Pflicht/)).toBeInTheDocument();
    expect(anlegen).not.toHaveBeenCalled();
  });

  it('ein volljähriger Lehrling wird mit seinem Geburtsdatum angelegt', async () => {
    await ausfuellen('Leo Lehrling', 'leo@perl.at', true);
    fireEvent.change(screen.getByLabelText(/^Geburtsdatum/), { target: { value: '2000-03-01' } });
    await anlegenKlicken();
    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][0]).toBe('perl');
    expect(anlegen.mock.calls[0][2]).toBe('2000-03-01');
  });

  it('unter 18 mit 45 Wochenstunden: erst die Rückfrage, dann angelegt', async () => {
    await ausfuellen('Lena Lehrling', 'lena@perl.at', true);
    await userEvent.click(screen.getByRole('button', { name: /Zeitkonto-Einstellungen/ }));
    const stunden = await screen.findByRole('textbox', { name: /Wochenstunden/ });
    await userEvent.clear(stunden);
    await userEvent.type(stunden, '45');
    // Heute minus 16 Jahre — jugendlich, gleich an welchem Tag die Prüfung läuft.
    const jahr = new Date().getFullYear() - 16;
    fireEvent.change(screen.getByLabelText(/^Geburtsdatum/), { target: { value: `${jahr}-01-15` } });
    await anlegenKlicken();
    const frage = await screen.findByRole('dialog', { name: /Lena Lehrling ist unter 18/ });
    expect(frage).toHaveTextContent(/höchstens 40 Std\. in der Woche/);
    expect(anlegen).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Trotzdem anlegen' }));
    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][2]).toBe(`${jahr}-01-15`);
  });

  it('ein Geburtsdatum in der Zukunft wird nicht angenommen', async () => {
    await ausfuellen('Max Neu', 'max@perl.at', false);
    fireEvent.change(screen.getByLabelText(/^Geburtsdatum/), { target: { value: '2099-01-01' } });
    await anlegenKlicken();
    expect(await screen.findByText(/Das Geburtsdatum liegt in der Zukunft/)).toBeInTheDocument();
    expect(anlegen).not.toHaveBeenCalled();
  });

  it('gleich bleibt: ohne Lehre geht die Anlage auch ohne Geburtsdatum', async () => {
    await ausfuellen('Max Neu', 'max@perl.at', false);
    await anlegenKlicken();
    await waitFor(() => expect(anlegen).toHaveBeenCalled());
    expect(anlegen.mock.calls[0][2] ?? null).toBeNull();
  });
});

/*
  EINE HILFE AUCH IN DER LISTE (Testbericht Runde 6, G5): die Erklärungen
  kamen bis dahin nur aus den „i“ des offenen Formulars. Gegenprobe: ohne
  `hilfe` am Seitenkopf fehlt das Zeichen in der Liste.
*/
describe('Benutzerverwaltung — Hilfe zu dieser Seite', () => {
  it('steht in der Liste, ohne dass das Formular offen ist', async () => {
    leute = [person({ uid: 'u1', name: 'Erna Beispiel' })];
    zeige();
    await screen.findByText('Erna Beispiel');
    expect(screen.queryByRole('heading', { name: 'Neuen Benutzer anlegen' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Hilfe zu dieser Seite' }));
    const fenster = await screen.findByRole('dialog', { name: 'Hilfe zu Benutzerverwaltung' });
    expect(within(fenster).getByText(/Gelöscht wird kein Konto/)).toBeInTheDocument();
    expect(within(fenster).getByText(/Eine Zeile öffnet die Akte/)).toBeInTheDocument();
  });
});

/*
  PAKET 19 DER DURCHSICHT VOM 23.11.2026 (D4-A7, D4-C3). GEGENPROBE (gesehen):
  am Stand davor sind alle Fälle rot, die nicht mit „bleibt gleich“ beginnen.
*/
describe('Nach dem Anlegen geht es weiter (D4-C3)', () => {
  async function anlegenMitMail() {
    zeige();
    await formOeffnen();
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Neu Person');
    await userEvent.type(screen.getByRole('textbox', { name: /Mail/ }), 'neu@perl.at');
    await userEvent.click(screen.getByRole('button', { name: 'Benutzer anlegen' }));
  }

  it('die Meldung führt mit „Akte öffnen“ in die neue Akte', async () => {
    await anlegenMitMail();
    expect(await screen.findByText('Neu Person angelegt — Passwort-Mail versendet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Akte öffnen' }));
    expect(screen.getByTestId('adresse')).toHaveTextContent('/user-mgmt/angefangen');
  });

  it('auch ohne Mail — das Startpasswort steht bis dahin weiter in der Liste', async () => {
    mailGeht = false;
    await anlegenMitMail();
    expect(await screen.findByRole('button', { name: 'Akte öffnen' })).toBeInTheDocument();
    expect(screen.getByTestId('startpasswort')).toHaveTextContent('Kupfer-7742-Rohr');
  });

  it('bleibt gleich: nach dem Anlegen steht die Liste da, das Formular ist zu', async () => {
    await anlegenMitMail();
    await screen.findByText('Neu Person angelegt — Passwort-Mail versendet');
    expect(screen.getByTestId('adresse')).toHaveTextContent(/^\/user-mgmt$/);
    expect(screen.queryByRole('textbox', { name: /^Name/ })).not.toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
  });
});

describe('Anlegen: Zusätze unter dem Feld (D4-A7)', () => {
  it('Geburtsdatum, Eintritt und Saldo-Start heißen kurz und tragen den Zusatz als Beschreibung', async () => {
    zeige();
    await formOeffnen();
    await userEvent.click(screen.getByRole('button', { name: /Zeitkonto-Einstellungen/ }));
    expect(screen.getByLabelText('Geburtsdatum')).toHaveAccessibleDescription('für den Jugendschutz');
    expect(screen.getByLabelText('Eintrittsdatum')).toHaveAccessibleDescription('im Betrieb seit');
    expect(screen.getByLabelText('Saldo-Startdatum')).toHaveAccessibleDescription('ab hier rechnet das Zeitkonto');
  });

  it('sagt beim Laden den Grund in Worten statt der Meldung des Browsers', async () => {
    ladefehler = 'Failed to fetch';
    zeige();
    expect(await screen.findByText(/Die Benutzer konnten nicht geladen werden\. Keine Verbindung zum Server/)).toBeInTheDocument();
    expect(screen.queryByText(/Failed to fetch/)).toBeNull();
  });
});
