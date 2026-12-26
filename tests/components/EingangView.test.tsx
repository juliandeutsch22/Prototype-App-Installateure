import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import type { Auftragseingang } from '@/types';

/**
 * EIN EINGANG AUF SEINER SEITE (M02b): was er ist, wohin er führte, und je
 * Stand und Rolle genau die Schritte, die die Datenbank auch annimmt.
 *
 *  - offen, Führung: „Was soll daraus werden?“ mit Baustelle (Abrechnung,
 *    Vorgabe Regie), Angebot, Besichtigung und Ablehnen (V11); im ⋯
 *    Bearbeiten und Löschen;
 *  - offen, übriges Büro: „Bearbeiten“; die Verwaltung wählt Besichtigung
 *    oder Ablehnen, sonst liegt Ablehnen im ⋯; kein Umwandeln, kein Löschen;
 *  - abgelehnt: „Wieder öffnen“, Löschen nur die Führung;
 *  - übernommen: der Weg zur Baustelle; nichts zu ändern.
 *
 * Gegenprobe: ohne `EingangView.tsx` gibt es nichts zu zeigen — rot; mit
 * einem Umwandeln für die Verwaltung der zweite Fall.
 */

const ID = '00000000-0000-4000-8000-000000000001';
const PROJEKT = '00000000-0000-4000-8000-0000000000aa';
const T = new Date(2026, 10, 7, 9, 14).getTime();
const OFFEN: Auftragseingang = {
  id: ID, companyId: 'perl', nummer: 'EG-2026-0001', stand: 'offen', quelle: 'versicherung',
  auftraggeberNummer: 'SCH-77', customerId: 'k1', kundeName: 'Familie Huber', ort: 'Hauptplatz 1, 8010 Graz',
  ansprechpartnerName: 'Hr. Hausmeister', ansprechpartnerTelefon: '0664 1', anliegen: 'Wasserfleck an der Decke',
  dringlichkeit: 'dringend', eingegangenAm: T, erfasstVonName: 'Vera Verwaltung',
};

let eingang: Auftragseingang | null = OFFEN;
const db = {
  getEingang: vi.fn(async () => eingang),
  eingangZuBaustelle: vi.fn(async () => ({ projectId: PROJEKT, projectNumber: 'B-2026-0007', neu: true })),
  eingangZuAngebot: vi.fn(async () => ({ quoteId: 'q1', quoteNumber: 'AN-2026-0042', neu: true })),
  eingangAblehnen: vi.fn(async () => undefined),
  eingangWiederOeffnen: vi.fn(async () => undefined),
  eingangLoeschen: vi.fn(async () => undefined),
  eingangKundeAnlegen: vi.fn(async () => 'k-neu'),
  eingangTerminSetzen: vi.fn(async () => undefined),
  eingangAendern: vi.fn(async () => undefined),
};
/** Die Zahl am Reiter „Eingang“ — nach jedem Schritt, der den Stand wechselt. */
const zahlNeu = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/app/offenePosten', () => ({ postenNeuLaden: zahlNeu }));
vi.mock('@/lib/db/auftragseingaenge', () => ({
  getEingang: () => db.getEingang(),
  eingangZuBaustelle: (...a: unknown[]) => db.eingangZuBaustelle(...(a as [])),
  eingangZuAngebot: (...a: unknown[]) => db.eingangZuAngebot(...(a as [])),
  eingangAblehnen: (...a: unknown[]) => db.eingangAblehnen(...(a as [])),
  eingangWiederOeffnen: (...a: unknown[]) => db.eingangWiederOeffnen(...(a as [])),
  eingangLoeschen: (...a: unknown[]) => db.eingangLoeschen(...(a as [])),
  eingangKundeAnlegen: (...a: unknown[]) => db.eingangKundeAnlegen(...(a as [])),
  eingangTerminSetzen: (...a: unknown[]) => db.eingangTerminSetzen(...(a as [])),
  eingangAendern: (...a: unknown[]) => db.eingangAendern(...(a as [])),
  eingangAnlegen: vi.fn(),
}));
vi.mock('@/lib/db/projects', () => ({ listProjectsByIds: vi.fn(async () => [{ id: PROJEKT, projectNumber: 'B-2026-0007' }]) }));
/* Der Stand des Angebots, auf das ein übernommener Eingang zeigt — „Verworfen“ heißt im Papierkorb. */
let angebotStatus = 'Entwurf';
vi.mock('@/lib/db/quotes', () => ({ getQuote: vi.fn(async () => ({ id: 'q1', quoteNumber: 'AN-2026-0042', status: angebotStatus })) }));
const terminAnlegen = vi.fn(async () => 't1');
vi.mock('@/lib/db/termine', () => ({
  getTermin: vi.fn(async () => null),
  terminAnlegen: (...a: unknown[]) => terminAnlegen(...(a as [])),
  terminAendern: vi.fn(),
}));
vi.mock('@/lib/db/users', () => ({ listUsers: vi.fn(async () => []) }));
/* Kunden mit Namen wie der neue — die Suche läuft auf dem Server (M11); ab Werk keine. */
let gleichnamige: { id: string; companyId: string; name: string; address?: string }[] = [];
const searchCustomers = vi.fn<(c: string, b: string, m?: number) => Promise<typeof gleichnamige>>(async () => gleichnamige);
vi.mock('@/lib/db/customers', () => ({
  listCustomersByIds: vi.fn(async () => []),
  kundenNachNamen: vi.fn(async () => []),
  searchCustomers: (c: string, b: string, m?: number) => searchCustomers(c, b, m),
}));

let rolle = 'Geschäftsführung';
let kundenPflegen = false;
let angeboteSchreiben = false;
let module: Record<string, boolean> = {};
vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'u1', companyId: 'perl', role: rolle, name: 'Carla Chefin', kundenPflegen, angeboteSchreiben },
    company: { id: 'perl', name: 'Perl', praefixBaustelle: 'B', modules: module },
  }),
}));

const { default: EingangView } = await import('@/features/auftragseingang/EingangView');

function Adresse() {
  const l = useLocation();
  const navigate = useNavigate();
  return <><output data-testid="adresse">{l.pathname}{l.search}</output><button type="button" onClick={() => navigate(-1)}>Einen Schritt zurück</button></>;
}
const zeige = () => render(
  <MemoryRouter initialEntries={[`/eingaenge/${ID}`]}>
    <ToastProvider>
      <Routes>
        <Route path="/eingaenge/:id" element={<EingangView />} />
        <Route path="*" element={<Adresse />} />
      </Routes>
    </ToastProvider>
  </MemoryRouter>,
);

const menue = async (nutzer: ReturnType<typeof userEvent.setup>) => {
  await nutzer.click(await screen.findByRole('button', { name: 'Weitere Aktionen für Eingang EG-2026-0001' }));
  return screen.getAllByRole('menuitem').map((m) => m.textContent);
};

/** Die Wege unter „Was soll daraus werden?“ — in ihrer Reihenfolge, das Ablehnen zuletzt. */
const wege = async () => {
  const blatt = (await screen.findByRole('heading', { name: 'Was soll daraus werden?' })).closest('section') as HTMLElement;
  return within(blatt).getAllByRole('button');
};
const weg = async (nutzer: ReturnType<typeof userEvent.setup>, name: string) => {
  await wege();
  await nutzer.click(screen.getByRole('button', { name }));
};

beforeEach(() => {
  eingang = OFFEN;
  module = {};
  angebotStatus = 'Entwurf';
  rolle = 'Geschäftsführung';
  kundenPflegen = false;
  angeboteSchreiben = false;
  for (const f of Object.values(db)) f.mockClear();
  terminAnlegen.mockClear();
  gleichnamige = [];
  searchCustomers.mockClear();
});

describe('Die Angaben', () => {
  it('Nummer, Kunde, Stand, Ort, Ansprechpartner, Quelle mit Nummer des Auftraggebers, Anliegen', async () => {
    zeige();
    expect(await screen.findByText('EG-2026-0001')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Familie Huber' })).toHaveAttribute('href', '/customers/k1');
    expect(screen.getAllByText('Dringend').length).toBeGreaterThan(0);
    expect(screen.getByText('Hauptplatz 1, 8010 Graz')).toBeInTheDocument();
    // Anrufen und hinfahren sind ein Tipp (V11) — vorher standen beide als toter Text da.
    expect(screen.getByText(/^Hr\. Hausmeister/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Hr\. Hausmeister anrufen/ })).toHaveAttribute('href', expect.stringMatching(/^tel:/));
    expect(screen.getByRole('link', { name: /Hauptplatz 1, 8010 Graz/ })).toBeInTheDocument();
    expect(screen.getByText('SCH-77')).toBeInTheDocument();
    expect(screen.getByText('Wasserfleck an der Decke')).toBeInTheDocument();
    expect(screen.getByText(/Versicherung · erfasst von Vera Verwaltung/)).toBeInTheDocument();
  });
});

describe('Offen — die Führung', () => {
  it('„Baustelle anlegen“ mit der Abrechnung (Vorgabe Regie) und dem Vorsatz des Betriebs — dann zur Baustelle', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByRole('button', { name: 'Baustelle anlegen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Baustelle anlegen?' });
    expect(within(dialog).getByLabelText(/Abrechnung der Baustelle/)).toHaveValue('Regie');
    await nutzer.selectOptions(within(dialog).getByLabelText(/Abrechnung der Baustelle/), 'Pauschal');
    await nutzer.click(within(dialog).getByRole('button', { name: 'Baustelle anlegen' }));
    await waitFor(() => expect(db.eingangZuBaustelle).toHaveBeenCalledWith(ID, 'B', 'Pauschal'));
    expect(await screen.findByTestId('adresse')).toHaveTextContent(`/admin-projects/${PROJEKT}`);
  });

  it('„Was soll daraus werden?“: Baustelle, Angebot, Besichtigung, Ablehnen — keiner gefüllt; im ⋯ Bearbeiten und Löschen', async () => {
    const nutzer = userEvent.setup();
    zeige();
    const knoepfe = await wege();
    expect(knoepfe.map((k) => k.getAttribute('aria-label') ?? k.textContent))
      .toEqual(['Baustelle anlegen', 'Angebot anlegen', 'Besichtigung vereinbaren', 'Ablehnen']);
    expect(document.querySelectorAll('button.bg-brand')).toHaveLength(0);
    // Jeder Weg steht genau einmal da, nicht noch einmal im Menü.
    expect(await menue(nutzer)).toEqual(['Bearbeiten', 'Löschen']);
  });

  it('am Handy steht das Anliegen vor der Frage, die Frage vor den Angaben, der Verlauf dahinter', async () => {
    zeige();
    await wege();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Anliegen', 'Was soll daraus werden?', 'Angaben', 'Stand']);
  });

  it('ohne das Modul Angebote kein Weg zum Angebot; ohne Einsatzplanung keine Besichtigung', async () => {
    module = { angebote: false, einsatzplanung: false };
    zeige();
    expect(await wege()).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Angebot anlegen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Besichtigung vereinbaren' })).toBeNull();
  });

  /*
    A-12: vorher landete man auf der Akte und musste „Bearbeiten“ suchen.
    GEGENPROBE (gesehen, am Code von vorher): die beiden ersten Fälle sind rot, der dritte bleibt grün.
  */
  it.each([
    ['neu', true, 'Entwurf', '/quotes?bearbeiten=q1'],
    ['gab es schon, noch Entwurf', false, 'Entwurf', '/quotes?bearbeiten=q1'],
    ['gab es schon und ist versendet: die Akte', false, 'Versendet', '/quotes/q1'],
  ])('„Angebot anlegen“ führt ins Formular, wo es etwas zu schreiben gibt — %s', async (_fall, neu, status, ziel) => {
    const nutzer = userEvent.setup();
    angebotStatus = status;
    db.eingangZuAngebot.mockResolvedValueOnce({ quoteId: 'q1', quoteNumber: 'AN-2026-0042', neu });
    zeige();
    await weg(nutzer, 'Angebot anlegen');
    const dialog = await screen.findByRole('dialog', { name: 'Angebot anlegen?' });
    await nutzer.click(within(dialog).getByRole('button', { name: 'Angebot anlegen' }));
    expect(await screen.findByTestId('adresse')).toHaveTextContent(new RegExp(`${ziel.replace('?', '\\?')}$`));
  });

  /* GEGENPROBE (gesehen): ohne die Akte im Verlauf landet der Schritt zurück wieder im Eingang. */
  it('vom Formular einen Schritt zurück: auf dem neuen Angebot, nicht im übernommenen Eingang', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await weg(nutzer, 'Angebot anlegen');
    await nutzer.click(within(await screen.findByRole('dialog', { name: 'Angebot anlegen?' })).getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(screen.getByTestId('adresse')).toHaveTextContent('/quotes?bearbeiten=q1'));
    await nutzer.click(screen.getByRole('button', { name: 'Einen Schritt zurück' }));
    await waitFor(() => expect(screen.getByTestId('adresse')).toHaveTextContent(/^\/quotes\/q1$/));
  });

  /*
    D2-T10, D2-T18. GEGENPROBE (gesehen, am Code von vorher): „Nummer des Auftraggebers — nicht angegeben“
    stand da, und jeder offene Eingang erklärte sich mit „Wartet darauf …“.
  */
  it('eine freiwillige leere Nummer steht nicht da; worauf er wartet, sagt die Hilfe — ohne Kunden sagt es die Seite', async () => {
    eingang = { ...OFFEN, auftraggeberNummer: undefined };
    const v = zeige();
    await wege();
    expect(screen.queryByText('Nummer des Auftraggebers')).toBeNull();
    expect(screen.queryByText(/Wartet darauf/)).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: /Hilfe/ }));
    expect(await screen.findByText(/wartet darauf, Baustelle oder Angebot zu werden/)).toBeInTheDocument();
    v.unmount();
    eingang = { ...OFFEN, customerId: null, kundeName: undefined };
    zeige();
    expect(await screen.findByText('Ohne Kunden — bitte einen wählen, bevor er übernommen wird.')).toBeInTheDocument();
  });

  it('gleich geblieben: „Angebot anlegen“ ruft die Datenbank mit diesem Eingang', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await weg(nutzer, 'Angebot anlegen');
    const dialog = await screen.findByRole('dialog', { name: 'Angebot anlegen?' });
    await nutzer.click(within(dialog).getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(db.eingangZuAngebot).toHaveBeenCalledWith(ID));
    expect(await screen.findByTestId('adresse')).toHaveTextContent('/quotes');
  });

  it('ein neuer Kunde: die Rückfrage sagt, dass er angelegt wird', async () => {
    const nutzer = userEvent.setup();
    eingang = { ...OFFEN, customerId: null, kundeName: 'Familie Neu', neukundeName: 'Familie Neu' };
    zeige();
    await nutzer.click(await screen.findByRole('button', { name: 'Baustelle anlegen' }));
    expect(await screen.findByText(/Dabei wird der Kunde „Familie Neu“ angelegt/)).toBeInTheDocument();
  });

  it('Ablehnen verlangt einen Grund; Löschen fragt nach — danach zählt der Reiter neu', async () => {
    const nutzer = userEvent.setup();
    zahlNeu.mockClear();
    zeige();
    await weg(nutzer, 'Ablehnen');
    const dialog = await screen.findByRole('dialog', { name: 'Eingang ablehnen?' });
    expect(within(dialog).getByRole('button', { name: 'Ablehnen' })).toBeDisabled();
    await nutzer.type(within(dialog).getByLabelText('Grund'), 'Kein Einsatzgebiet');
    await nutzer.click(within(dialog).getByRole('button', { name: 'Ablehnen' }));
    await waitFor(() => expect(db.eingangAblehnen).toHaveBeenCalledWith(ID, 'Kein Einsatzgebiet'));
    expect(zahlNeu).toHaveBeenCalledTimes(1);

    await menue(nutzer);
    await nutzer.click(screen.getByRole('menuitem', { name: 'Löschen' }));
    const frage = await screen.findByRole('dialog', { name: 'Eingang löschen?' });
    await nutzer.click(within(frage).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(db.eingangLoeschen).toHaveBeenCalledWith(ID));
    await waitFor(() => expect(zahlNeu).toHaveBeenCalledTimes(2));
  });

  it('die Besichtigung: das Terminformular mit Art, Wunschtag und Notiz — der Termin hängt danach am Eingang', async () => {
    const nutzer = userEvent.setup();
    eingang = { ...OFFEN, wunschtermin: '2026-11-12' };
    zeige();
    await weg(nutzer, 'Besichtigung vereinbaren');
    const fenster = await screen.findByRole('dialog', { name: 'Besichtigung vereinbaren' });
    expect(within(fenster).getByLabelText('Art')).toHaveValue('Besichtigung');
    expect(within(fenster).getByLabelText(/^Tag/)).toHaveValue('2026-11-12');
    expect(within(fenster).getByLabelText('Notiz')).toHaveValue(
      'Ort: Hauptplatz 1, 8010 Graz\nVor Ort: Hr. Hausmeister, 0664 1\nWasserfleck an der Decke\nEingang EG-2026-0001');
    await nutzer.click(within(fenster).getByRole('button', { name: 'Termin anlegen' }));
    await waitFor(() => expect(terminAnlegen).toHaveBeenCalledWith('perl', expect.objectContaining({ art: 'Besichtigung', customerId: 'k1', datum: '2026-11-12' }), expect.any(String)));
    await waitFor(() => expect(db.eingangTerminSetzen).toHaveBeenCalledWith(ID, 't1'));
  });
});

/*
  A-13: mit „Angebote schreiben“ macht das Büro aus dem Eingang ein Angebot —
  die Baustelle, das Löschen und der Rest bleiben, wo sie waren.
  GEGENPROBE: solange der Weg an der Führung hängt, sind die ersten drei rot.
*/
describe('Offen — mit „Angebote schreiben“ (A-13)', () => {
  it.each(['Verwaltung', 'Buchhaltung'])('%s: „Angebot anlegen“, aber keine Baustelle und kein Löschen', async (r) => {
    const nutzer = userEvent.setup();
    rolle = r;
    angeboteSchreiben = true;
    zeige();
    await weg(nutzer, 'Angebot anlegen');
    expect(screen.queryByRole('button', { name: 'Baustelle anlegen' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Bearbeiten' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Weitere Aktionen/ })).toBeNull();
    await nutzer.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Angebot anlegen' }));
    await waitFor(() => expect(db.eingangZuAngebot).toHaveBeenCalledWith(ID));
    expect(await screen.findByTestId('adresse')).toHaveTextContent('/quotes?bearbeiten=q1');
  });

  it('ein neuer Kunde ohne „Kunden pflegen“: der Weg ist gesperrt und sagt, was zu tun ist', async () => {
    rolle = 'Verwaltung';
    angeboteSchreiben = true;
    eingang = { ...OFFEN, customerId: null, kundeName: 'Familie Neu', neukundeName: 'Familie Neu' };
    const ohne = zeige();
    expect(await screen.findByRole('button', { name: 'Angebot anlegen' })).toBeDisabled();
    expect(screen.getByText(/zuerst unter „Bearbeiten“ einen vorhandenen Kunden wählen/)).toBeInTheDocument();
    ohne.unmount();
    kundenPflegen = true;
    zeige();
    expect(await screen.findByRole('button', { name: 'Angebot anlegen' })).toBeEnabled();
  });

  it('gleich geblieben: ist das Modul Angebote aus, gibt es den Weg nicht', async () => {
    rolle = 'Verwaltung';
    angeboteSchreiben = true;
    module = { angebote: false };
    zeige();
    expect(await screen.findByRole('button', { name: 'Bearbeiten' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Angebot anlegen' })).toBeNull();
  });
});

describe('Offen — das übrige Büro', () => {
  it('Verwaltung: „Bearbeiten“, zur Wahl Besichtigung und Ablehnen — kein Umwandeln, kein Löschen', async () => {
    rolle = 'Verwaltung';
    zeige();
    expect(await screen.findByRole('button', { name: 'Bearbeiten' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Baustelle anlegen' })).toBeNull();
    expect(await wege()).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Besichtigung vereinbaren' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ablehnen' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Weitere Aktionen/ })).toBeNull();
  });

  it('Buchhaltung: keine Besichtigung (sie plant keine Termine)', async () => {
    const nutzer = userEvent.setup();
    rolle = 'Buchhaltung';
    zeige();
    expect(await menue(nutzer)).toEqual(['Ablehnen']);
  });

  it('ein neuer Kunde: „Kunde anlegen“ nur mit dem Recht „Kunden pflegen“ — sonst ein Satz dazu', async () => {
    const nutzer = userEvent.setup();
    rolle = 'Verwaltung';
    eingang = { ...OFFEN, customerId: null, kundeName: 'Familie Neu', neukundeName: 'Familie Neu' };
    const ohne = zeige();
    expect(await screen.findByText(/Anlegen darf ihn, wer Kunden pflegt/)).toBeInTheDocument();
    expect(await menue(nutzer)).toEqual(['Ablehnen']);
    ohne.unmount();
    kundenPflegen = true;
    zeige();
    expect(await menue(nutzer)).toEqual(['Kunde anlegen', 'Ablehnen']);
    await nutzer.click(screen.getByRole('menuitem', { name: 'Kunde anlegen' }));
    await waitFor(() => expect(db.eingangKundeAnlegen).toHaveBeenCalledWith(ID));
  });
});

describe('Abgelehnt und übernommen', () => {
  it('abgelehnt: „Wieder öffnen“ für das Büro, Löschen nur für die Führung; der Grund steht da', async () => {
    const nutzer = userEvent.setup();
    eingang = { ...OFFEN, stand: 'abgelehnt', abgelehntGrund: 'Kein Einsatzgebiet', abgelehntAm: T, abgelehntVonName: 'Vera Verwaltung' };
    rolle = 'Verwaltung';
    const v = zeige();
    expect(await screen.findByText(/Kein Einsatzgebiet — Vera Verwaltung/)).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Wieder öffnen' }));
    await waitFor(() => expect(db.eingangWiederOeffnen).toHaveBeenCalledWith(ID));
    expect(screen.queryByRole('button', { name: /Weitere Aktionen/ })).toBeNull();
    v.unmount();
    rolle = 'Projektleiter';
    zeige();
    expect(await menue(nutzer)).toEqual(['Löschen']);
  });

  it('übernommen: der Weg zur Baustelle — nichts zu ändern, nichts zu löschen', async () => {
    eingang = { ...OFFEN, stand: 'uebernommen', projectId: PROJEKT, uebernommenAm: T, uebernommenVonName: 'Carla Chefin' };
    zeige();
    expect(await screen.findByRole('link', { name: 'Zur Baustelle' })).toHaveAttribute('href', `/admin-projects/${PROJEKT}`);
    expect(await screen.findByRole('link', { name: 'Baustelle B-2026-0007' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Weitere Aktionen/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Baustelle anlegen' })).toBeNull();
  });

  it('übernommen, aber das Angebot gibt es nicht mehr: wieder öffnen', async () => {
    eingang = { ...OFFEN, stand: 'uebernommen', projectId: null, quoteId: null, uebernommenAm: T };
    zeige();
    expect(await screen.findByRole('button', { name: 'Wieder öffnen' })).toBeInTheDocument();
    expect(screen.getByText(/gibt es nicht mehr/)).toBeInTheDocument();
  });

  /*
    Befund 09.11.2026: liegt das Angebot im Papierkorb, war der Eingang
    weder offen noch wieder zu öffnen. Gegenprobe: ohne die Änderung steht
    „Zum Angebot“ da und kein „Wieder öffnen“.
  */
  it('übernommen, das Angebot liegt im Papierkorb: das steht da, und das Büro öffnet ihn wieder', async () => {
    const nutzer = userEvent.setup();
    eingang = { ...OFFEN, stand: 'uebernommen', projectId: null, quoteId: 'q1', uebernommenAm: T };
    angebotStatus = 'Verworfen';
    rolle = 'Buchhaltung';
    zeige();
    expect(await screen.findByText(/liegt im Papierkorb — der Eingang lässt sich wieder öffnen/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Angebot AN-2026-0042' })).toHaveAttribute('href', '/quotes/q1');
    expect(screen.queryByRole('link', { name: 'Zum Angebot' })).toBeNull();
    await nutzer.click(screen.getByRole('button', { name: 'Wieder öffnen' }));
    await waitFor(() => expect(db.eingangWiederOeffnen).toHaveBeenCalledWith(ID));
  });

  it('gleich geblieben: übernommen als Angebot, das nicht verworfen ist — der Weg zum Angebot, kein Wieder öffnen', async () => {
    eingang = { ...OFFEN, stand: 'uebernommen', projectId: null, quoteId: 'q1', uebernommenAm: T };
    zeige();
    expect(await screen.findByRole('link', { name: 'Zum Angebot' })).toHaveAttribute('href', '/quotes/q1');
    expect(screen.queryByRole('button', { name: 'Wieder öffnen' })).toBeNull();
    expect(screen.queryByText(/Papierkorb/)).toBeNull();
  });

  it('nicht gefunden: ein Satz statt einer leeren Seite', async () => {
    eingang = null;
    zeige();
    expect(await screen.findByText('Diesen Eingang gibt es nicht (mehr).')).toBeInTheDocument();
  });
});

/*
  GLEICHER NAME (M11, seit M02b auch im Eingang): bevor aus den Angaben zum
  neuen Kunden ein Kunde wird — „Kunde anlegen“, Baustelle, Angebot —,
  fragt die Seite den Server nach gleichnamigen. Gibt es welche, nennt die
  Rückfrage sie mit Adresse und bietet an, einen zu übernehmen oder trotzdem
  anzulegen. Gegenprobe: ohne die Rückfrage ginge „Kunde anlegen“ sofort
  durch — der erste Fall wäre rot.
*/
describe('Gleichnamige Kunden', () => {
  const NEU: Auftragseingang = { ...OFFEN, customerId: null, kundeName: 'Familie Huber', neukundeName: 'Familie Huber' };
  const HUBER = { id: 'k9', companyId: 'perl', name: 'FAMILIE HUBER', address: 'Hauptplatz 1, 8010 Graz' };

  it('„Kunde anlegen“: die Rückfrage nennt den vorhandenen mit Adresse — „Trotzdem anlegen“ legt an', async () => {
    const nutzer = userEvent.setup();
    rolle = 'Verwaltung';
    kundenPflegen = true;
    eingang = NEU;
    gleichnamige = [HUBER, { id: 'k8', companyId: 'perl', name: 'Familie Hubertus' }];
    zeige();
    await menue(nutzer);
    await nutzer.click(screen.getByRole('menuitem', { name: 'Kunde anlegen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Gleicher Name — trotzdem anlegen?' });
    expect(searchCustomers).toHaveBeenCalledWith('perl', 'Familie Huber', 50);
    // Nur der gleiche Name (Groß-/Kleinschreibung egal), nicht „Hubertus“.
    expect(dialog).toHaveTextContent('Es gibt schon „FAMILIE HUBER“ (Hauptplatz 1, 8010 Graz).');
    expect(dialog).not.toHaveTextContent('Hubertus');
    expect(db.eingangKundeAnlegen).not.toHaveBeenCalled();
    await nutzer.click(within(dialog).getByRole('button', { name: 'Trotzdem anlegen' }));
    await waitFor(() => expect(db.eingangKundeAnlegen).toHaveBeenCalledWith(ID));
  });

  it('„Baustelle anlegen“: den vorhandenen übernehmen — der Eingang zeigt auf ihn, dann die Rückfrage zur Baustelle ohne neuen Kunden', async () => {
    const nutzer = userEvent.setup();
    eingang = NEU;
    gleichnamige = [HUBER];
    zeige();
    await nutzer.click(await screen.findByRole('button', { name: 'Baustelle anlegen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Gleicher Name — trotzdem anlegen?' });
    eingang = { ...OFFEN, customerId: 'k9', kundeName: 'FAMILIE HUBER' };
    await nutzer.click(within(dialog).getByRole('button', { name: 'FAMILIE HUBER (Hauptplatz 1, 8010 Graz) übernehmen' }));
    await waitFor(() => expect(db.eingangAendern).toHaveBeenCalledWith(ID, {
      customerId: 'k9', neukundeName: null, neukundeStrasse: null, neukundePlz: null, neukundeOrt: null,
      neukundeTelefon: null, neukundeEmail: null,
    }));
    const frage = await screen.findByRole('dialog', { name: 'Baustelle anlegen?' });
    expect(frage).not.toHaveTextContent('angelegt');
    expect(db.eingangZuBaustelle).not.toHaveBeenCalled();
  });

  it('„Angebot anlegen“ fragt ebenso; ohne gleichnamigen kommt gleich die Rückfrage zum Angebot', async () => {
    const nutzer = userEvent.setup();
    eingang = NEU;
    gleichnamige = [HUBER];
    const v = zeige();
    await weg(nutzer, 'Angebot anlegen');
    expect(await screen.findByRole('dialog', { name: 'Gleicher Name — trotzdem anlegen?' })).toBeInTheDocument();
    v.unmount();
    gleichnamige = [];
    zeige();
    await weg(nutzer, 'Angebot anlegen');
    expect(await screen.findByRole('dialog', { name: 'Angebot anlegen?' })).toHaveTextContent('Dabei wird der Kunde „Familie Huber“ angelegt');
  });

  it('gleich geblieben: mit vorhandenem Kunden wird nicht gesucht', async () => {
    const nutzer = userEvent.setup();
    zeige();
    await nutzer.click(await screen.findByRole('button', { name: 'Baustelle anlegen' }));
    expect(await screen.findByRole('dialog', { name: 'Baustelle anlegen?' })).toBeInTheDocument();
    expect(searchCustomers).not.toHaveBeenCalled();
  });
});

/*
  A12 (Durchsicht 15.11.2026): ein abgelehnter oder gelöschter Eingang ließ
  seine Besichtigung im Einsatzplan stehen. Die Datenbank nimmt eine kommende
  jetzt mit — die Rückfrage sagt es vorher.
*/
describe('Die Besichtigung beim Ablehnen und Löschen (A12)', () => {
  it('die Rückfrage nennt die kommende Besichtigung — eine vergangene nicht', async () => {
    const { getTermin } = await import('@/lib/db/termine');
    eingang = { ...OFFEN, terminId: 't9' };
    vi.mocked(getTermin).mockResolvedValue({ id: 't9', companyId: 'perl', art: 'Besichtigung', datum: '2099-03-04', teilnehmer: [] } as never);
    const nutzer = userEvent.setup();
    const r = zeige();
    await weg(nutzer, 'Ablehnen');
    const dialog = await screen.findByRole('dialog', { name: 'Eingang ablehnen?' });
    expect(within(dialog).getByText(/Die Besichtigung am 04\.03\.2099 wird aus dem Einsatzplan genommen\./)).toBeInTheDocument();
    r.unmount();

    vi.mocked(getTermin).mockResolvedValue({ id: 't9', companyId: 'perl', art: 'Besichtigung', datum: '2020-03-04', teilnehmer: [] } as never);
    zeige();
    await weg(nutzer, 'Ablehnen');
    const zweite = await screen.findByRole('dialog', { name: 'Eingang ablehnen?' });
    expect(within(zweite).queryByText(/Besichtigung am/)).toBeNull();
    vi.mocked(getTermin).mockResolvedValue(null as never);
    eingang = OFFEN;
  });
});
