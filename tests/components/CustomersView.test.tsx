import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/Toast';
import { zwischenspeicherFuer } from '@/lib/liveSpeicher';
import type { Customer, Project } from '@/types';

/**
 * Die Kundenverwaltung ersetzt ein freies Textfeld an der Baustelle. Genau
 * daraus kamen die Fehler, die dieser Test festhält:
 *
 *  - Zwei Schreibweisen desselben Namens ergaben zwei Kunden, beide
 *    unvollständig. Das Anlegen muss den Doppelgänger erkennen.
 *  - Die Übernahme der Altbestände darf nicht blind schreiben: sie zeigt
 *    vorher, was entsteht.
 */

const kunden: (Customer & { id: string })[] = [
  {
    id: 'k1',
    companyId: 'perl',
    name: 'Hausverwaltung Nord',
    address: 'Ringstraße 3, 2700 Wiener Neustadt',
    contactName: 'Frau Wagner',
    contactPhone: '0664 1234567',
  },
];

/** Runde 3, M10: die Kunden für die Prüfung „Kundenart prüfen“. */
let artListe: (Customer & { id: string })[] = [];

const projekteOhneKunde: (Project & { id: string })[] = [
  {
    id: 'p1',
    companyId: 'perl',
    projectNumber: 'B-001',
    customerName: 'Familie Huber',
    address: 'Hauptstraße 12',
    status: 'Aktiv',
  },
  {
    id: 'p2',
    companyId: 'perl',
    projectNumber: 'B-002',
    // Dieselbe Familie, andere Schreibweise — der Fall, für den die Vorschau da ist.
    customerName: 'familie huber ',
    address: 'Hauptstraße 12',
    status: 'Abgeschlossen',
  },
  {
    id: 'p3',
    companyId: 'perl',
    projectNumber: 'B-003',
    customerName: 'Bäckerei Stein',
    address: 'Bahngasse 8',
    status: 'Aktiv',
  },
];

const createCustomer = vi.fn(async () => 'neu1');
const assignProjectToCustomer = vi.fn(async () => undefined);

/**
 * Die Akte des aufgeklappten Kunden. `zugeordnet` bleibt leer, `namensgleich`
 * enthält die Baustelle, die den Namen des Kunden trägt, aber auf keinen
 * Kundendatensatz zeigt — der Fall, an dem die Ansicht vorher „noch keine
 * Baustelle zugeordnet" meldete, obwohl eine dalag.
 */
const namensgleich: (Project & { id: string })[] = [
  {
    id: 'p9',
    companyId: 'perl',
    projectNumber: 'B-042',
    customerName: 'Hausverwaltung Nord',
    address: 'Ringstraße 3',
    status: 'Aktiv',
  },
];
const listUnlinkedProjectsByName = vi.fn(async () => namensgleich);
const listProjectsForCustomer = vi.fn(async () => [] as (Project & { id: string })[]);

/*
  Die Kundenliste hat eine Obergrenze — und sie muss sagen, wenn sie erreicht
  ist. Der 501. Kunde existierte für die App sonst schlicht nicht: nicht in
  der Liste, nicht in der Suche, nirgends. Und nichts sagte es.
*/
const searchCustomers = vi.fn<(a0: string, a1: string, a2: number | undefined) => Promise<typeof kunden>>(async () => kunden);

/*
  SEIT DEM 14.09.2026 GEHT DER SUCHBEGRIFF MIT IN DIE ABFRAGE.

  Vorher lud die Ansicht die ersten `max` Kunden und filterte im Browser. Der
  Test hiess deshalb `listCustomers`; jetzt heisst er `searchCustomers`, und
  das zweite Argument ist der Begriff — unter Postgres sucht die Datenbank
  darüber, unter Firestore filtert die Datenschicht wie bisher im Browser.
*/
const updateCustomer = vi.fn(async () => 0);
const naechsteKundennummer = vi.fn(async () => '10042');
const deleteCustomer = vi.fn<(c: string, id: string) => Promise<void>>(async () => undefined);
const pruefListe = () => kunden.filter((k) => (k as { adressePruefen?: boolean }).adressePruefen);
const ohneArtListe = () => artListe.filter((k) => !k.kundenart);
type Pruefliste = (c: string, max?: number, begriff?: string) => Promise<ReturnType<typeof pruefListe>>;
const kundenAdressePruefen = vi.fn<Pruefliste>(async () => pruefListe());
const kundenOhneKundenart = vi.fn<Pruefliste>(async () => ohneArtListe());
const kundenZuPruefenAnzahl = vi.fn<(c: string) => Promise<{ adressePruefen: number; ohneKundenart: number }>>(async () => ({ adressePruefen: 3, ohneKundenart: 2 }));
vi.mock('@/lib/db/customers', () => ({
  kundenNachNamen: vi.fn(async () => []),
  listCustomersByIds: vi.fn(async () => kunden),
  searchCustomers: (c: string, begriff: string, max?: number) =>
    searchCustomers(c, begriff, max),
  createCustomer: (...a: unknown[]) => createCustomer(...(a as [])),
  naechsteKundennummer: () => naechsteKundennummer(),
  kundenAdressePruefen: (c: string, max?: number, begriff?: string) => kundenAdressePruefen(c, max, begriff),
  kundenOhneKundenart: (c: string, max?: number, begriff?: string) => kundenOhneKundenart(c, max, begriff),
  kundenZuPruefenAnzahl: (c: string) => kundenZuPruefenAnzahl(c),
  updateCustomer: () => updateCustomer(),
  deleteCustomer: (c: string, id: string) => deleteCustomer(c, id),
  listProjectsForCustomer: () => listProjectsForCustomer(),
  listUnlinkedProjectsByName: () => listUnlinkedProjectsByName(),
  assignProjectToCustomer: (...a: unknown[]) => assignProjectToCustomer(...(a as [])),
}));
vi.mock('@/lib/db/projects', () => ({
  listRecentProjects: vi.fn(async () => projekteOhneKunde),
}));
vi.mock('@/lib/db/quotes', () => ({ listQuotesForCustomer: vi.fn(async () => []) }));

const authWert = {
  user: {
    uid: 'chef',
    email: 'chefin@perl.at',
    name: 'Julian Deutsch',
    role: 'Geschäftsführung' as const,
    companyId: 'perl',
    docId: 'chef',
  },
  company: { id: 'perl', name: 'Perl Installationen' },
  loading: false,
  error: null,
  signIn: vi.fn(),
  signOut: vi.fn(),
  resetPassword: vi.fn(),
  reloadCompany: vi.fn(),
};
vi.mock('@/app/AuthContext', () => ({ useAuth: () => authWert }));

const { default: CustomersView } = await import('@/features/customers/CustomersView');

function zeichne(adresse = '/customers') {
  return render(
    <MemoryRouter initialEntries={[adresse]}>
      <ToastProvider>
        <CustomersView />
      </ToastProvider>
    </MemoryRouter>,
  );
}

/**
 * Ein Eintrag aus dem ⋯ des Seitenkopfs. Import und Übernahme standen bis zur
 * Linie „Lot“ als eigene Karten auf der Seite; jetzt sind sie seltene
 * Seitenaktionen (Regel 2) — der Eintrag tut, was vorher der Knopf tat.
 */
async function ausDemMenue(eintrag: string) {
  await userEvent.click(screen.getByRole('button', { name: 'Weitere Aktionen für Kunden' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: eintrag }));
}

beforeEach(() => {
  // Der Entwurf von „Neuer Kunde“ überlebt den Seitenwechsel (E-F11) — nicht die nächste Prüfung.
  zwischenspeicherFuer(null, null);
  zwischenspeicherFuer('chef', 'perl');
  searchCustomers.mockClear().mockImplementation(async () => kunden);
  kundenAdressePruefen.mockClear().mockImplementation(async () => pruefListe());
  kundenOhneKundenart.mockClear().mockImplementation(async () => ohneArtListe());
  createCustomer.mockClear();
  updateCustomer.mockClear();
  assignProjectToCustomer.mockClear();
  listUnlinkedProjectsByName.mockClear();
  listProjectsForCustomer.mockClear();
  kundenZuPruefenAnzahl.mockClear().mockImplementation(async () => ({ adressePruefen: 3, ohneKundenart: 2 }));
  deleteCustomer.mockReset().mockResolvedValue(undefined);
});

describe('Kundenverwaltung', () => {
  /*
    TESTBERICHT 30.09.2026, M11: ein gleicher Name ist erlaubt — mit
    Rückfrage. Vorher wies die Maske jeden zweiten „Huber“ ab.
  */
  it('fragt bei gleichem Namen nach, nennt den bestehenden mit Adresse — und legt auf Bestätigung an', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Hausverwaltung Nord');

    await nutzer.click(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]);
    // Andere Schreibweise, derselbe Name.
    await nutzer.type(screen.getByLabelText('Name oder Firma'), '  hausverwaltung NORD ');
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));

    // Die Rückfrage liegt seit „Lot“ über dem Seitenfenster des Formulars — gemeint ist sie.
    const dialog = await screen.findByRole('dialog', { name: /Gleicher Name/ });
    expect(dialog).toHaveTextContent(/Es gibt schon „Hausverwaltung Nord“/);
    expect(createCustomer).not.toHaveBeenCalled();

    await nutzer.click(screen.getByRole('button', { name: 'Trotzdem anlegen' }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalledTimes(1));
  });

  it('Gegenprobe: wer die Rückfrage abbricht, legt nichts an', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    await nutzer.click(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]);
    await nutzer.type(screen.getByLabelText('Name oder Firma'), 'Hausverwaltung Nord');
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    // Die Rückfrage liegt seit „Lot“ über dem Seitenfenster des Formulars — gemeint ist sie.
    const dialog = await screen.findByRole('dialog', { name: /Gleicher Name/ });
    await nutzer.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it('Gegenprobe: ein neuer Name wird ohne Rückfrage angelegt', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    await nutzer.click(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]);
    await nutzer.type(screen.getByLabelText('Name oder Firma'), 'Familie Gruber');
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('fasst in der Vorschau gleiche Namen zu EINEM Kunden zusammen', async () => {
    zeichne();
    await screen.findByText('Hausverwaltung Nord');

    await ausDemMenue('Bestehende Baustellen übernehmen');

    /**
     * Drei Baustellen, aber nur zwei Kunden: „Familie Huber" und
     * „familie huber " unterscheiden sich nur in Schreibweise und Leerraum.
     * Würde die Vorschau sie trennen, entstünden genau die Doppelgänger, die
     * diese Ansicht abschaffen soll.
     */
    const text = await screen.findByText(/Kunden entstehen/);
    expect(text).toHaveTextContent('2');
    expect(text).toHaveTextContent('3 Baustellen');
  });

  it('schreibt erst nach ausdrücklicher Bestätigung', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Hausverwaltung Nord');

    await ausDemMenue('Bestehende Baustellen übernehmen');
    await screen.findByText(/Kunden entstehen/);
    // Nach der Vorschau allein darf nichts geschrieben sein.
    expect(createCustomer).not.toHaveBeenCalled();
    expect(assignProjectToCustomer).not.toHaveBeenCalled();

    await nutzer.click(screen.getByRole('button', { name: 'Übernahme durchführen' }));

    // Zwei Kunden angelegt, alle drei Baustellen zugeordnet.
    expect(createCustomer).toHaveBeenCalledTimes(2);
    expect(assignProjectToCustomer).toHaveBeenCalledTimes(3);
  });

  /**
   * Der gemeldete Fehler: ein von Hand angelegter Kunde zeigte „noch keine
   * Baustelle zugeordnet", während im Bestand eine mit genau seinem Namen lag.
   * Sie hing nur als Text zusammen, nicht als Datensatz — und nichts in der
   * Ansicht sagte das.
   */
  it('führt zur Akte des Kunden', async () => {
    /*
      DIE HISTORIE WAR EIN AUFKLAPPEN IN DER NEBENZEILE. Baustellen und
      Angebote steckten dort im Absatz einer Listenzeile; E-Mail, UID und
      Notiz standen überhaupt nirgends. Beides liegt jetzt in der Akte —
      geprüft wird sie in `KundenakteView.test.tsx`, hier nur der Weg dorthin.
    */
    // Seit „Lot“ ist die ganze Zeile der Weg (Regel 3); vorher ein Verweis „Akte“ rechts.
    zeichne();
    const zeile = (await screen.findByText('Hausverwaltung Nord')).closest('li')!;
    expect(zeile).toHaveClass('zeile-ganz');
    expect(within(zeile).getByRole('link', { name: /Hausverwaltung Nord/ })).toHaveAttribute(
      'href',
      '/customers/k1',
    );
  });

  it('trägt Bearbeiten und Löschen im „⋯“, wie die Baustellen (Launch-Check 25.09.2026)', async () => {
    // jsdom kennt kein Scrollen; die Ansicht springt beim Bearbeiten nach oben.
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    zeichne();
    const zeile = (await screen.findByText('Hausverwaltung Nord')).closest('li')!;
    expect(within(zeile).queryByRole('button', { name: 'Bearbeiten' })).not.toBeInTheDocument();
    await userEvent.click(within(zeile).getByRole('button', { name: /Weitere Aktionen für Kunde Hausverwaltung Nord/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Bearbeiten' }));
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Hausverwaltung Nord');
  });

  // Runde 3, G9: die Meldung sagt, was nachgezogen wurde.
  const bearbeitenAusDerListe = async () => {
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    zeichne();
    const zeile = (await screen.findByText('Hausverwaltung Nord')).closest('li')!;
    await userEvent.click(within(zeile).getByRole('button', { name: /Weitere Aktionen für Kunde Hausverwaltung Nord/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Bearbeiten' }));
    return screen.getByRole('dialog', { name: 'Kunde bearbeiten' });
  };

  it('sagt nach dem Umbenennen, auf wie vielen Baustellen der neue Name steht', async () => {
    updateCustomer.mockResolvedValueOnce(3);
    const fenster = await bearbeitenAusDerListe();
    await userEvent.type(within(fenster).getByLabelText('Name oder Firma'), ' GmbH');
    await userEvent.click(within(fenster).getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Kunde gespeichert. Der neue Name steht jetzt auch auf 3 Baustellen.')).toBeInTheDocument();
  });

  it('Gegenprobe: ohne geänderten Namen nur „Kunde gespeichert“', async () => {
    const fenster = await bearbeitenAusDerListe();
    await userEvent.type(within(fenster).getByLabelText('Notiz'), 'Tor 2');
    await userEvent.click(within(fenster).getByRole('button', { name: 'Speichern' }));
    expect(await screen.findByText('Kunde gespeichert')).toBeInTheDocument();
    expect(screen.queryByText(/Der neue Name steht/)).toBeNull();
  });

  /*
    D2-B2, E-F11: aus der Liste dasselbe Fenster wie in der Akte.
    GEGENPROBE (Stand vorher): „Aktiv“ fehlte, die Notiz war einzeilig, und
    das Schließen mit Änderungen fragte nicht.
  */
  it('bearbeitet mit allen Feldern der Akte und fragt beim Schließen, wenn etwas geändert ist', async () => {
    const fenster = await bearbeitenAusDerListe();
    for (const feld of ['Name oder Firma', 'Straße und Hausnummer', 'PLZ', 'Ort', 'Land', 'Kundennummer (freiwillig)',
      'Unsere Lieferantennummer bei diesem Kunden (freiwillig)', 'Ansprechpartner', 'Telefon', 'E-Mail', 'Kundenart', 'UID-Nummer',
      'Zahlungsziel', 'Skonto', 'Skontofrist', 'Nachlass', 'Nachlass — Bezeichnung', 'Notiz']) {
      expect(within(fenster).getByLabelText(feld), feld).toBeInTheDocument();
    }
    expect(within(fenster).getByRole('switch', { name: /^Aktiv/ })).toBeChecked();
    expect(within(fenster).getByLabelText('Notiz').tagName).toBe('TEXTAREA');
    // Unberührt schließt es ohne Frage …
    await userEvent.click(within(fenster).getByRole('button', { name: 'Schließen' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(updateCustomer).not.toHaveBeenCalled();
  });

  it('… und geändert fragt es', async () => {
    const fenster = await bearbeitenAusDerListe();
    await userEvent.type(within(fenster).getByLabelText('Telefon'), '9');
    await userEvent.click(within(fenster).getByRole('button', { name: 'Schließen' }));
    expect(await screen.findByText('Ungespeicherte Änderungen verwerfen?')).toBeInTheDocument();
    expect(updateCustomer).not.toHaveBeenCalled();
  });

  it('nennt die Rechnungsanschrift beim Namen — wie in der Akte (Runde 7, R7-G4)', async () => {
    zeichne();
    await userEvent.click((await screen.findAllByRole('button', { name: 'Neuer Kunde' }))[0]);
    /**
     * Die Abgrenzung ist der Kern des Datenmodells: hier steht die
     * Rechnungsadresse, an der Baustelle die Baustellenadresse. Ein
     * schlichtes „Adresse" an beiden Stellen hätte genau die Verwechslung
     * erzeugt, die das Modell vermeiden soll.
     */
    // Seit M12 eine Gruppe aus Straße, PLZ, Ort und Land — sie heisst weiter so.
    expect(screen.getByRole('group', { name: 'Rechnungsanschrift' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Rechnungsadresse' })).toBeNull();
  });

  /* TESTBERICHT 30.09.2026, M12 — Adressen in Teilen, Kundennummer. */
  it('legt mit Straße, PLZ, Ort, Land und der vorgeschlagenen Kundennummer an (M12)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click((await screen.findAllByRole('button', { name: 'Neuer Kunde' }))[0]);
    expect(await screen.findByDisplayValue('10042')).toBeInTheDocument();
    await nutzer.type(screen.getByLabelText('Name oder Firma'), 'Familie Gruber');
    await nutzer.type(screen.getByLabelText('Straße und Hausnummer'), 'Gartengasse 12');
    await nutzer.type(screen.getByLabelText('PLZ'), '2700');
    await nutzer.type(screen.getByLabelText('Ort'), 'Wiener Neustadt');
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalled());
    expect((createCustomer.mock.calls[0] as unknown[])[1]).toMatchObject({
      strasse: 'Gartengasse 12', plz: '2700', ort: 'Wiener Neustadt', land: 'AT', kundennummer: '10042',
    });
  });

  it('Gegenprobe: eine PLZ, die in Österreich nicht passt, wird gemeldet', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click((await screen.findAllByRole('button', { name: 'Neuer Kunde' }))[0]);
    await nutzer.type(screen.getByLabelText('PLZ'), '27000');
    expect(screen.getByText('Die PLZ hat in diesem Land vier Ziffern.')).toBeInTheDocument();
    await nutzer.selectOptions(screen.getByLabelText('Land'), 'DE');
    expect(screen.queryByText(/Die PLZ hat/)).toBeNull();
  });

  /*
    RUNDE 6, M6: PLZ „82“ und „juliandeutsch22@gmail“ wurden ohne Rückfrage
    gespeichert. Jetzt fragt die Maske — und speichert auf Bestätigung trotzdem.
  */
  it('fragt bei PLZ „82“ und einer E-Mail ohne Endung nach — und legt auf Bestätigung an (M6)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click((await screen.findAllByRole('button', { name: 'Neuer Kunde' }))[0]);
    await nutzer.type(screen.getByLabelText('Name oder Firma'), 'Julian Deutsch');
    await nutzer.type(screen.getByLabelText('Straße und Hausnummer'), 'Bürgergasse 7');
    await nutzer.type(screen.getByLabelText('PLZ'), '82');
    await nutzer.type(screen.getByLabelText('Ort'), 'Gleisdorf');
    await nutzer.type(screen.getByLabelText('E-Mail'), 'juliandeutsch22@gmail');
    expect(screen.getByText(/E-Mail-Adresse ist unvollständig/)).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));

    expect(await screen.findByText('Angaben prüfen — trotzdem speichern?')).toBeInTheDocument();
    expect(screen.getByText(/PLZ „82“: Die PLZ hat in diesem Land vier Ziffern/)).toBeInTheDocument();
    expect(screen.getByText(/E-Mail „juliandeutsch22@gmail“/)).toBeInTheDocument();
    expect(createCustomer).not.toHaveBeenCalled();
    await nutzer.click(screen.getByRole('button', { name: 'Trotzdem speichern' }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalledTimes(1));
    expect((createCustomer.mock.calls[0] as unknown[])[1]).toMatchObject({ plz: '82', email: 'juliandeutsch22@gmail' });
  });

  it('Gegenprobe: wer die Rückfrage zu PLZ und E-Mail abbricht, legt nichts an (M6)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click((await screen.findAllByRole('button', { name: 'Neuer Kunde' }))[0]);
    await nutzer.type(screen.getByLabelText('Name oder Firma'), 'Julian Deutsch');
    await nutzer.type(screen.getByLabelText('PLZ'), '82');
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    const dialog = await screen.findByRole('dialog', { name: /Angaben prüfen/ });
    await nutzer.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    expect(createCustomer).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: /Angaben prüfen/ })).toBeNull();
  });

  it('zeigt in der Liste, was zu prüfen ist: Adresse bei falscher PLZ, E-Mail ohne Endung (M6)', async () => {
    searchCustomers.mockImplementation(async () => [
      { id: 'p', companyId: 'perl', name: 'PLZ falsch', plz: '82', land: 'AT', kundenart: 'privat' },
      { id: 'm', companyId: 'perl', name: 'Mail falsch', plz: '8200', email: 'x@gmail', kundenart: 'privat' },
      { id: 'g', companyId: 'perl', name: 'Alles gut', plz: '8200', email: 'x@gmail.com', kundenart: 'privat' },
    ]);
    zeichne();
    const zeile = async (name: string) => (await screen.findByText(name)).closest('li') as HTMLElement;
    expect(within(await zeile('PLZ falsch')).getByText('Adresse prüfen')).toBeInTheDocument();
    expect(within(await zeile('Mail falsch')).getByText('E-Mail prüfen')).toBeInTheDocument();
    expect(within(await zeile('Alles gut')).queryByText(/prüfen/)).toBeNull();
  });

  it('zeigt die Liste zuerst, nicht die leere Maske', async () => {
    /*
      GEMESSEN, NICHT GESCHÄTZT: am Telefon begann die Kundenliste bei
      1175 px — zwei Bildschirme Wischen an einem Formular vorbei, das man
      alle paar Wochen braucht. Man öffnet diesen Reiter, um einen Kunden zu
      FINDEN.

      Fällt diese Prüfung, ist der Weg zurück, und zwar unbemerkt: eine
      Ansicht mit offenem Formular sieht für sich weiter vernünftig aus.
    */
    zeichne();
    await screen.findByText('Hausverwaltung Nord');

    expect(screen.queryByLabelText('Name oder Firma')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]).toBeInTheDocument();
  });

  it('und klappt das Formular auf Klick auf — mit einem Weg zurück', async () => {
    zeichne();
    await screen.findByText('Hausverwaltung Nord');

    await userEvent.click(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]);
    expect(screen.getByLabelText('Name oder Firma')).toBeInTheDocument();

    // „Abbrechen" galt vorher nur beim Bearbeiten — solange das Formular
    // offen stand, gab es nichts abzubrechen.
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByLabelText('Name oder Firma')).not.toBeInTheDocument();
  });

  it('zeigt Adresse und Telefon als Handgriff, nicht als Text', async () => {
    zeichne();
    const zeile = (await screen.findByText('Hausverwaltung Nord')).closest('li')!;
    expect(within(zeile).getByRole('link', { name: /Ringstraße 3/ })).toHaveAttribute(
      'href',
      expect.stringContaining('google.com/maps'),
    );
    expect(within(zeile).getByRole('link', { name: /0664 1234567/ })).toHaveAttribute(
      'href',
      'tel:+436641234567',
    );
  });
});

/**
 * Die Grenze der Liste — sichtbar statt stillschweigend.
 *
 * Bis zum 08.09.2026 lud die Ansicht „die ersten fünfhundert, alphabetisch"
 * und sagte nichts dazu. Ein Betrieb mit mehr Kunden verlor die hinteren
 * Buchstaben, und zwar überall: in der Liste, in der Suche, im
 * Rechnungsformular. Das ist kein Geschwindigkeitsproblem, es ist ein
 * Wahrheitsproblem.
 */
describe('Wenn die Kundenliste an ihre Grenze stösst', () => {
  /** So viele Kunden, wie auf eine Seite gehen — die Grenze greift also. */
  const volleSeite = () =>
    Array.from({ length: 200 }, (_, i) => ({
      id: `k${i}`,
      companyId: 'perl',
      name: `Kunde ${String(i).padStart(3, '0')}`,
    })) as typeof kunden;

  /** Ein Weg am Listenende (D2-B11): erst das Geladene ganz zeigen, dann nachladen. */
  const weiterLaden = async (nutzer: ReturnType<typeof userEvent.setup>) => {
    await nutzer.click(await screen.findByRole('button', { name: /^und \d+ weitere anzeigen$/ }));
    await nutzer.click(await screen.findByRole('button', { name: 'Weitere Kunden laden' }));
  };

  it('ein Weg am Listenende: zugeklappt nur „und 180 weitere anzeigen“, der Satz bleibt; Nachgeladenes steht gleich da (D2-B11)', async () => {
    searchCustomers.mockImplementation(async (_c, _b, max) => Array.from({ length: max ?? 200 }, (_, i) => ({
      id: `k${i}`, companyId: 'perl', name: `Kunde ${String(i).padStart(3, '0')}`,
    })) as typeof kunden);
    const nutzer = userEvent.setup();
    zeichne();
    expect(await screen.findByRole('button', { name: 'und 180 weitere anzeigen' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Weitere Kunden laden' })).toBeNull();
    expect(screen.getByText('200 von möglicherweise mehr geladen.')).toBeInTheDocument();
    await weiterLaden(nutzer);
    expect(await screen.findByText('Kunde 399')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /weitere anzeigen/ })).toBeNull();
  }, 30_000);

  it('holt nur eine Seite, nicht den ganzen Bestand', async () => {
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    // Die Zahl selbst zählt: ohne sie holte die Abfrage ihre eigene
    // Voreinstellung, und die war fünfhundert.
    expect(searchCustomers.mock.calls[0][2]).toBe(200);
  });

  it('schweigt, solange die Liste unter der Grenze bleibt', async () => {
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    expect(screen.queryByRole('button', { name: /Weitere Kunden laden/ })).not.toBeInTheDocument();
  });

  it('sagt es, sobald die Grenze erreicht ist — OHNE den alten Suchsatz', async () => {
    /*
      DER SATZ IST AM 19.09. GEFALLEN, und das ist der Punkt dieser Prüfung.
      „Die Suche geht nur über diese" war unter Firestore richtig: dort lud
      die Ansicht die ersten paar hundert Zeilen und filterte im Browser.

      Die Datenbank sucht über den GANZEN Bestand; die Grenze gilt nur noch
      für das, was OHNE Suchbegriff angezeigt wird. Der Knopf bleibt deshalb
      stehen, der Satz nicht — eine Auskunft, die einmal danebenlag, wird beim
      nächsten Mal nicht mehr geglaubt.
    */
    searchCustomers.mockResolvedValue(volleSeite());
    zeichne();
    expect(await screen.findByText('200 von möglicherweise mehr geladen.')).toBeInTheDocument();
    expect(screen.queryByText(/Suche geht nur über diese/)).toBeNull();
  });

  /*
    DIE PRÜFLISTEN BLÄTTERN UND SUCHEN WIE DIE ALLE-LISTE (11.11.2026).
    Vorher holten sie fest 500 ohne den Begriff: „Weitere Kunden laden“ holte
    dort nichts nach, und das Suchfeld wirkte nicht. Gegenprobe: mit dem Stand
    davor kommen weder Seitengröße noch Begriff an.
  */
  it.each([
    ['pruefen', () => kundenAdressePruefen],
    ['ohne-art', () => kundenOhneKundenart],
  ] as const)('Prüfliste „%s“: holt Seiten zu 200, lädt weiter und sucht mit', async (auswahl, liste) => {
    liste().mockResolvedValue(volleSeite());
    const nutzer = userEvent.setup();
    zeichne(`/customers?auswahl=${auswahl}`);
    await waitFor(() => expect(liste()).toHaveBeenLastCalledWith('perl', 200, ''));
    await weiterLaden(nutzer);
    await waitFor(() => expect(liste()).toHaveBeenLastCalledWith('perl', 400, ''));
    await nutzer.type(screen.getByLabelText('Kunden durchsuchen'), 'Huber');
    await waitFor(() => expect(liste()).toHaveBeenLastCalledWith('perl', 400, 'Huber'));
    expect(searchCustomers).not.toHaveBeenCalledWith('perl', 'Huber', expect.anything());
  });

  it('lädt auf Wunsch weiter', async () => {
    searchCustomers.mockResolvedValue(volleSeite());
    const nutzer = userEvent.setup();
    zeichne();
    await weiterLaden(nutzer);
    await waitFor(() =>
      expect(searchCustomers.mock.calls[searchCustomers.mock.calls.length - 1][2]).toBe(400));
  });

  /*
    DER GEFÄHRLICHSTE MOMENT: die Suche findet nichts. Genau dann ist die
    Frage „gibt es den Kunden nicht, oder ist er nur nicht geladen?" die
    entscheidende — der Hinweis muss also auch neben der Leermeldung stehen.
  */
  it('steht auch dann da, wenn die Suche nichts findet', async () => {
    /*
      Der Suchbegriff geht jetzt MIT in die Abfrage — die Attrappe antwortet
      deshalb wie die Datenschicht: ohne Begriff die volle Seite, mit einem
      Begriff, den niemand trägt, nichts.
    */
    searchCustomers.mockImplementation(async (_c, begriff) =>
      begriff.trim() ? [] : volleSeite());
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('200 von möglicherweise mehr geladen.');

    await nutzer.type(screen.getByLabelText('Kunden durchsuchen'), 'Zzzz');
    expect(await screen.findByText(/Gesucht wurde „.+“ in Name, Adresse und Telefon\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Weitere Kunden laden' })).toBeInTheDocument();
  });

  it('reicht den Suchbegriff an die Datenschicht weiter, statt im Browser zu filtern', async () => {
    /*
      DIE NARBE, DIE HIER FÄLLT. Vorher lud die Ansicht die ersten `max`
      Kunden und filterte danach selbst — der 501. war unauffindbar, ohne
      dass irgendwo stand, warum. Jetzt entscheidet die Datenschicht, und
      unter Postgres sucht die Datenbank über den ganzen Bestand.

      Gefragt wird deshalb nach dem ARGUMENT und nicht nach dem Ergebnis: dass
      gefiltert wird, sähe man auch, wenn es weiter im Browser geschähe.
    */
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Hausverwaltung Nord');

    await nutzer.type(screen.getByLabelText('Kunden durchsuchen'), 'Huber');
    await waitFor(() =>
      expect(searchCustomers.mock.calls.some(([, b]) => b === 'Huber')).toBe(true));
  });
});

describe('Kunden aus einer Datei', () => {
  it('steht für die Leitung da — und für die Buchhaltung ohne Freigabe nicht', async () => {
    // Seit „Lot“ im ⋯ des Seitenkopfs statt als Karte auf der Seite.
    const { unmount } = zeichne();
    await screen.findByText('Hausverwaltung Nord');
    await ausDemMenue('Kunden aus einer Datei einlesen');
    unmount();

    const vorher = authWert.user.role;
    (authWert.user as { role: string }).role = 'Buchhaltung';
    try {
      zeichne();
      await screen.findByText('Hausverwaltung Nord');
      // Die Buchhaltung ohne Freigabe hat gar kein ⋯ — es gäbe nichts darin.
      expect(screen.queryByRole('button', { name: 'Weitere Aktionen für Kunden' })).not.toBeInTheDocument();
      expect(screen.queryByLabelText('CSV-Datei')).not.toBeInTheDocument();
    } finally {
      (authWert.user as { role: string }).role = vorher;
    }
  });
});

/**
 * „Kunden pflegen“ als Freigabe je Person (Prüflauf F11, entschieden am
 * 24.09.2026). Mit dem Haken legt das Büro Kunden an und übernimmt sie aus
 * einer Datei; Baustellen zuordnen ändert Baustellen und bleibt bei der
 * Leitung.
 */
describe('Das Büro mit der Freigabe „Kunden pflegen“', () => {
  async function alsBuero(freigabe: boolean, pruefung: () => Promise<void>) {
    const u = authWert.user as { role: string; kundenPflegen?: boolean };
    const vorher = { role: u.role, kundenPflegen: u.kundenPflegen };
    u.role = 'Verwaltung';
    u.kundenPflegen = freigabe;
    try {
      zeichne();
      await screen.findByText('Hausverwaltung Nord');
      await pruefung();
    } finally {
      u.role = vorher.role;
      u.kundenPflegen = vorher.kundenPflegen;
    }
  }

  it('ohne Freigabe: nur lesen', async () => {
    await alsBuero(false, async () => {
      expect(screen.queryByRole('button', { name: /Neuer Kunde/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Weitere Aktionen für Kunden' })).not.toBeInTheDocument();
      expect(screen.queryByLabelText('CSV-Datei')).not.toBeInTheDocument();
    });
  });

  it('mit Freigabe: anlegen und aus einer Datei übernehmen', async () => {
    await alsBuero(true, async () => {
      expect(screen.getByRole('button', { name: /Neuer Kunde/ })).toBeInTheDocument();
      await ausDemMenue('Kunden aus einer Datei einlesen');
    });
  });

  it('aber keine Baustellen übernehmen — die ändert nur die Leitung', async () => {
    await alsBuero(true, async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Weitere Aktionen für Kunden' }));
      expect(await screen.findByRole('menuitem', { name: 'Kunden aus einer Datei einlesen' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Bestehende Baustellen übernehmen' })).not.toBeInTheDocument();
    });
  });
});

// Testbericht 30.09.2026, M10 — Kundenart und die Form der UID.
describe('Kundenart und UID beim Anlegen', () => {
  it('eine UID in falscher Form hält das Anlegen auf', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click((await screen.findAllByRole('button', { name: 'Neuer Kunde' }))[0]);
    await nutzer.type(screen.getByLabelText('Name oder Firma'), 'Baumeister Gruber');
    await nutzer.type(screen.getByLabelText('UID-Nummer'), 'ATU123');
    expect(screen.getAllByText(/„ATU“ und acht Ziffern/).length).toBeGreaterThan(0);
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    expect(createCustomer).not.toHaveBeenCalled();
  });

  it('mit UID wird aus der Privatperson ein Unternehmen', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click((await screen.findAllByRole('button', { name: 'Neuer Kunde' }))[0]);
    expect(screen.getByLabelText('Kundenart')).toHaveValue('privat');
    await nutzer.type(screen.getByLabelText('Name oder Firma'), 'Baumeister Gruber');
    await nutzer.type(screen.getByLabelText('UID-Nummer'), 'ATU12345678');
    expect(screen.getByLabelText('Kundenart')).toHaveValue('unternehmen');
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalled());
    expect((createCustomer.mock.calls[0] as unknown[])[1]).toMatchObject({
      vatId: 'ATU12345678', kundenart: 'unternehmen',
    });
  });

  it('Gegenprobe: ein Unternehmen ohne UID bleibt Unternehmen', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click((await screen.findAllByRole('button', { name: 'Neuer Kunde' }))[0]);
    await nutzer.type(screen.getByLabelText('Name oder Firma'), 'Kleinbetrieb Moser');
    await nutzer.selectOptions(screen.getByLabelText('Kundenart'), 'unternehmen');
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalled());
    expect((createCustomer.mock.calls[0] as unknown[])[1]).toMatchObject({ vatId: '', kundenart: 'unternehmen' });
  });
});

/* G-11: ohne die Prüfung im Speichern käme der rohe Fehler der Datenbank. */
describe('Zahlungsziel, Skonto und Nachlass beim Anlegen (G-11)', () => {
  it('halbe Angaben hält das Formular auf, ganze gehen mit', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await nutzer.click((await screen.findAllByRole('button', { name: 'Neuer Kunde' }))[0]);
    await nutzer.type(screen.getByLabelText('Name oder Firma'), 'Hausverwaltung Ost');
    await nutzer.click(screen.getByText('Zahlungsziel, Skonto, Nachlass'));
    await nutzer.type(screen.getByLabelText('Zahlungsziel'), '30');
    await nutzer.type(screen.getByLabelText('Skonto'), '2,5');
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    expect(await screen.findByText('Zum Skonto gehört die Frist in Tagen.')).toBeInTheDocument();
    expect(createCustomer).not.toHaveBeenCalled();
    await nutzer.type(screen.getByLabelText('Skontofrist'), '10');
    await nutzer.type(screen.getByLabelText('Nachlass'), '5');
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalled());
    expect((createCustomer.mock.calls[0] as unknown[])[1]).toMatchObject({
      zahlungszielTage: 30, skontoProzent: 2.5, skontoTage: 10, nachlassProzent: 5, nachlassBezeichnung: null,
    });
  });
});

/* Runde 3, M10: Altkunden ohne Kundenart finden. */
describe('Kundenart prüfen', () => {
  it('der Filter zeigt nur Kunden ohne Kundenart, und die Zeile sagt es', async () => {
    artListe = [
      { id: 'a', companyId: 'perl', name: 'Anna Beispiel', kundenart: null },
      { id: 'b', companyId: 'perl', name: 'Bau GmbH', kundenart: 'unternehmen' },
    ];
    searchCustomers.mockImplementation(async () => artListe);
    zeichne();
    expect(await screen.findByText('Anna Beispiel')).toBeInTheDocument();
    expect(screen.getAllByText('Kundenart prüfen')).toHaveLength(1);
    // Seit „Lot“ ein Segment statt eines Kästchens; was es filtert, bleibt.
    await userEvent.click(screen.getByRole('button', { name: /^Ohne Kundenart/ }));
    await waitFor(() => expect(screen.queryByText('Bau GmbH')).toBeNull());
    expect(screen.getByText('Anna Beispiel')).toBeInTheDocument();
  });

  it('Gegenprobe: mit Kundenart keine Marke', async () => {
    artListe = [{ id: 'b', companyId: 'perl', name: 'Bau GmbH', kundenart: 'unternehmen' }];
    searchCustomers.mockImplementation(async () => artListe);
    zeichne();
    expect(await screen.findByText('Bau GmbH')).toBeInTheDocument();
    expect(screen.queryByText('Kundenart prüfen')).toBeNull();
  });
});

/*
  LINIE „LOT“ (Schritt E6): Auswahl in der Adresse, höchstens 20 Zeilen,
  Anlegen im Seitenfenster, seltene Aktionen im ⋯ — und dieselben Wege wie vorher.
*/
describe('Kundenliste in der Linie „Lot“', () => {
  const viele = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: `v${i}`,
      companyId: 'perl',
      name: `Kunde ${String(i).padStart(3, '0')}`,
      kundenart: 'privat',
    })) as typeof kunden;

  it('nimmt die Auswahl aus der Adresse — „Ohne Kundenart“ als Lesezeichen', async () => {
    artListe = [{ id: 'a', companyId: 'perl', name: 'Anna Beispiel', kundenart: null }];
    zeichne('/customers?auswahl=ohne-art');
    expect(await screen.findByText('Anna Beispiel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Ohne Kundenart/ })).toHaveAttribute('aria-pressed', 'true');
    expect(searchCustomers).not.toHaveBeenCalled();
  });

  it('eine leere Auswahl sagt, was sie heisst — nicht „Noch keine Kunden“', async () => {
    artListe = [{ id: 'b', companyId: 'perl', name: 'Bau GmbH', kundenart: 'unternehmen' }];
    zeichne('/customers?auswahl=ohne-art');
    expect(await screen.findByText('Jeder Kunde hat eine Kundenart.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Anschrift prüfen/ }));
    expect(await screen.findByText('Keine Anschrift ist zu prüfen.')).toBeInTheDocument();
    expect(screen.queryByText(/Noch keine Kunden/)).toBeNull();
  });

  it('Gegenprobe: ohne Kunden und ohne Auswahl bleibt der Weg zum Übernehmen', async () => {
    searchCustomers.mockResolvedValue([]);
    zeichne();
    expect(await screen.findByRole('heading', { name: 'Dein erster Kunde.' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bestehende Baustellen übernehmen' })).toBeInTheDocument();
  });

  /*
    ERSTNUTZUNG MIT NÄCHSTEM SCHRITT: Zeichnung, Überschrift, „Neuer Kunde“
    und daneben der leisere Weg „Bestehende Baustellen übernehmen“. Am Handy
    steht „Neuer Kunde“ schon im Daumenbereich — nur er trägt die Klasse,
    die ihn dort ausblendet; das Übernehmen bleibt auf jeder Breite.
  */
  it('Erstnutzung: Zeichnung „akte“, Überschrift, „Neuer Kunde“ öffnet das Formular', async () => {
    searchCustomers.mockResolvedValue([]);
    const nutzer = userEvent.setup();
    zeichne();
    const ueberschrift = await screen.findByRole('heading', { level: 2, name: 'Dein erster Kunde.' });
    const leer = ueberschrift.parentElement!;
    expect(leer.querySelector('svg[data-motiv]')).toHaveAttribute('data-motiv', 'akte');
    const knopf = within(leer).getByRole('button', { name: 'Neuer Kunde' });
    expect(knopf.parentElement).toHaveClass('lot-naechster-schritt-breit');
    expect(within(leer).getByRole('button', { name: 'Bestehende Baustellen übernehmen' }).parentElement).toHaveClass('lot-naechster-schritt');
    expect(within(leer).getByRole('button', { name: 'Bestehende Baustellen übernehmen' }).parentElement).not.toHaveClass('lot-naechster-schritt-breit');
    await nutzer.click(knopf);
    expect(screen.getByRole('dialog', { name: 'Neuen Kunden anlegen' })).toBeInTheDocument();
  });

  it('Erstnutzung: ohne Kunden weder Reiter mit Nullen noch Suchfeld', async () => {
    searchCustomers.mockResolvedValue([]);
    zeichne();
    await screen.findByRole('heading', { level: 2, name: 'Dein erster Kunde.' });
    expect(screen.queryByRole('group', { name: 'Kunden filtern' })).toBeNull();
    expect(screen.queryByLabelText('Kunden durchsuchen')).toBeNull();
  });

  it('Gegenprobe: mit Kunden stehen Reiter und Suche da', async () => {
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    expect(screen.getByRole('group', { name: 'Kunden filtern' })).toBeInTheDocument();
    expect(screen.getByLabelText('Kunden durchsuchen')).toBeInTheDocument();
  });

  it('Suche ohne Treffer: Zeichnung „suche“, Überschrift — „Suche zurücksetzen“ leert das Feld und holt die Liste', async () => {
    searchCustomers.mockImplementation(async (_c, begriff) => (begriff.trim() ? [] : kunden));
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    await nutzer.type(screen.getByLabelText('Kunden durchsuchen'), 'Zzzz');
    const ueberschrift = await screen.findByRole('heading', { level: 2, name: 'Keine passenden Kunden.' });
    const leer = ueberschrift.parentElement!;
    expect(leer.querySelector('svg[data-motiv]')).toHaveAttribute('data-motiv', 'suche');
    expect(within(leer).getByText('Gesucht wurde „Zzzz“ in Name, Adresse und Telefon.')).toBeInTheDocument();
    // Kein „Neuer Kunde“ im Leerzustand: der Kunde ist vielleicht nur anders geschrieben.
    expect(within(leer).queryByRole('button', { name: 'Neuer Kunde' })).toBeNull();
    const zuruecksetzen = within(leer).getByRole('button', { name: 'Suche zurücksetzen' });
    // Zurücksetzen gibt es nur hier — es bleibt auf jeder Breite stehen.
    expect(zuruecksetzen.parentElement!.className).toBe('lot-naechster-schritt');
    await nutzer.click(zuruecksetzen);
    expect(screen.getByLabelText('Kunden durchsuchen')).toHaveValue('');
    expect(await screen.findByText('Hausverwaltung Nord')).toBeInTheDocument();
  });

  /*
    WER EINE ERFOLGLOSE SUCHE LÖSCHT, BEHÄLT DIE LEISTE. Bis die neue Antwort
    da ist, steht noch die alte, leere Trefferliste — würde die Leiste daran
    gemessen, verschwände das Suchfeld mitten im Tippen (und mit ihm der
    Fokus). Gegenprobe (29.10.2026 ausgeführt): mit `kunden.length === 0 &&
    !suche.trim()` statt `listeFuer` rot.
  */
  it('eine erfolglose Suche löschen lässt Suchfeld und Reiter stehen', async () => {
    searchCustomers.mockImplementation(async (_c, begriff) => (begriff.trim() ? [] : kunden));
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    const feld = screen.getByLabelText('Kunden durchsuchen');
    await nutzer.type(feld, 'Zzzz');
    await screen.findByRole('heading', { level: 2, name: 'Keine passenden Kunden.' });
    await nutzer.clear(feld);
    expect(screen.getByLabelText('Kunden durchsuchen')).toBe(feld);
    expect(feld).toHaveFocus();
    expect(screen.getByRole('group', { name: 'Kunden filtern' })).toBeInTheDocument();
    expect(await screen.findByText('Hausverwaltung Nord')).toBeInTheDocument();
  });

  it('Gegenprobe: eine leere Auswahl ist der gute Fall — ohne Zeichnung, ohne Überschrift', async () => {
    zeichne('/customers?auswahl=pruefen');
    const satz = await screen.findByText('Keine Anschrift ist zu prüfen.');
    const leer = satz.parentElement!;
    expect(leer.querySelector('svg')).toBeNull();
    expect(within(leer).queryByRole('heading')).toBeNull();
    expect(within(leer).queryByRole('button')).toBeNull();
  });

  /*
    DER LADEFEHLER STEHT AN DER LISTE. Vorher sagte die Liste darunter „Noch
    keine Kunden“ — für einen Betrieb mit vierhundert Kunden eine falsche und
    erschreckende Auskunft.
  */
  it('Ladefehler der Liste: Fehler an der Liste mit „Erneut versuchen“ — keine Erstnutzung', async () => {
    searchCustomers.mockRejectedValueOnce(new Error('Failed to fetch'));
    const nutzer = userEvent.setup();
    zeichne();
    const fehler = await screen.findByRole('alert');
    expect(fehler).toHaveTextContent('Die Kunden konnten nicht geladen werden.');
    expect(screen.queryByText(/Dein erster Kunde|Noch keine Kunden/)).toBeNull();
    expect(document.querySelector('.lot-erstnutzung')).toBeNull();
    const aufrufe = searchCustomers.mock.calls.length;
    await nutzer.click(within(fehler).getByRole('button', { name: 'Erneut versuchen' }));
    expect(await screen.findByText('Hausverwaltung Nord')).toBeInTheDocument();
    expect(searchCustomers.mock.calls.length).toBeGreaterThan(aufrufe);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Gegenprobe: ohne Angabe alle Kunden über die Suche', async () => {
    zeichne();
    expect(await screen.findByText('Hausverwaltung Nord')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alle' })).toHaveAttribute('aria-pressed', 'true');
    expect(searchCustomers).toHaveBeenCalled();
  });

  it('zeigt höchstens 20 Zeilen und dann „und N weitere anzeigen“', async () => {
    searchCustomers.mockResolvedValue(viele(23));
    zeichne();
    await screen.findByText('Kunde 000');
    expect(screen.queryByText('Kunde 020')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'und 3 weitere anzeigen' }));
    expect(screen.getByText('Kunde 022')).toBeInTheDocument();
  });

  it('Gegenprobe: bei 20 Kunden kein „weitere“', async () => {
    searchCustomers.mockResolvedValue(viele(20));
    zeichne();
    await screen.findByText('Kunde 019');
    expect(screen.queryByRole('button', { name: /weitere anzeigen/ })).toBeNull();
  });

  it('am Handy (V11): Name und Ort in der Zeile, der Anruf als eigenes Zeichen — Straße und Nummer stehen in der Akte', async () => {
    // Gegenprobe: vorher standen auch am Handy Anschrift, Nummer und Ansprechpartner ausgeschrieben in der Zeile.
    const vorher = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
    try {
      zeichne();
      const zeile = (await screen.findByText('Hausverwaltung Nord')).closest('li')!;
      const anruf = within(zeile).getByRole('link', { name: 'Hausverwaltung Nord anrufen' });
      expect(anruf.getAttribute('href')).toMatch(/^tel:\+43/);
      expect(within(zeile).queryByRole('link', { name: /Google Maps/ })).toBeNull();
      expect(zeile.querySelector('.zeile-meta')!.textContent).not.toMatch(/\d/);
    } finally {
      window.matchMedia = vorher;
    }
  });

  it('hebt Adresse und Telefon über die Zeilenfläche — anrufen bleibt ein Tipp', async () => {
    zeichne();
    const tel = await screen.findByRole('link', { name: /0664 1234567/ });
    expect(tel.closest('.zeile-griff')).not.toBeNull();
    expect(screen.getByRole('link', { name: /Hausverwaltung Nord/ }).closest('.zeile-griff')).toBeNull();
  });

  it('legt im Seitenfenster an; Wegklicken behält den begonnenen Kunden, „Abbrechen“ verwirft ihn', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    await nutzer.click(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]);
    const fenster = screen.getByRole('dialog', { name: 'Neuen Kunden anlegen' });
    await nutzer.type(within(fenster).getByLabelText('Name oder Firma'), 'Familie Gruber');
    await nutzer.click(within(fenster).getByRole('button', { name: 'Schließen' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    await nutzer.click(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]);
    expect(screen.getByLabelText('Name oder Firma')).toHaveValue('Familie Gruber');
    // E-F11: das Fenster sagt, dass es von vorhin ist.
    expect(screen.getByRole('button', { name: 'Entwurf verwerfen' })).toBeInTheDocument();
    await nutzer.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await nutzer.click(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]);
    expect(screen.getByLabelText('Name oder Firma')).toHaveValue('');
  });

  it('die vorgeschlagene Kundennummer allein ist kein Entwurf — und füllt das Feld auch, wenn schon jemand tippt', async () => {
    let kommt!: (nr: string) => void;
    naechsteKundennummer.mockImplementationOnce(() => new Promise((r) => { kommt = r; }));
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    await nutzer.click(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]);
    await nutzer.type(screen.getByLabelText('Name oder Firma'), 'Gruber');
    kommt('10077');
    await waitFor(() => expect(screen.getByLabelText('Kundennummer (freiwillig)')).toHaveValue('10077'));
    await nutzer.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await nutzer.click(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]);
    // Beim nächsten Öffnen die jetzt freie Nummer.
    await waitFor(() => expect(screen.getByLabelText('Kundennummer (freiwillig)')).toHaveValue('10042'));
    expect(screen.queryByRole('button', { name: 'Entwurf verwerfen' })).toBeNull();
  });

  it('öffnet aus dem ⋯ gleich die Dateiauswahl — ein Tipp mehr als vorher, nicht zwei', async () => {
    const klick = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    try {
      zeichne();
      await screen.findByText('Hausverwaltung Nord');
      await ausDemMenue('Kunden aus einer Datei einlesen');
      expect(klick).toHaveBeenCalledTimes(1);
      expect(klick.mock.instances[0]).toBe(screen.getByLabelText('CSV-Datei'));
    } finally {
      klick.mockRestore();
    }
  });

  it('erstellt aus dem ⋯ gleich die Vorschau der Übernahme — geschrieben wird nichts', async () => {
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    await ausDemMenue('Bestehende Baustellen übernehmen');
    const fenster = await screen.findByRole('dialog', { name: 'Bestehende Baustellen übernehmen' });
    expect(await within(fenster).findByText(/Kunden entstehen/)).toBeInTheDocument();
    await userEvent.click(within(fenster).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(createCustomer).not.toHaveBeenCalled();
    expect(assignProjectToCustomer).not.toHaveBeenCalled();
  });
});

/*
  DIE LISTENLEISTE (Design-Entwurf, Punkt 2): die Reiter, die Arbeit
  bedeuten, tragen ihre Zahl — gezählt beim Server über den ganzen Bestand.
*/
describe('Die Zahlen an den Reitern der Kundenliste', () => {
  it('nennt, wie viele Anschriften und Kundenarten zu prüfen sind', async () => {
    zeichne();
    const wahl = await screen.findByRole('group', { name: 'Kunden filtern' });
    expect(await within(wahl).findByRole('button', { name: 'Anschrift prüfen 3' })).toBeInTheDocument();
    expect(within(wahl).getByRole('button', { name: 'Ohne Kundenart 2' })).toBeInTheDocument();
    // „Alle“ ist Bestand, kein Handlungsbedarf (Protokoll 7.7): ohne Zahl.
    expect(within(wahl).getByRole('button', { name: 'Alle' })).toBeInTheDocument();
  });

  it('zählt neu, nachdem ein Kunde gelöscht wurde', async () => {
    zeichne();
    await screen.findByRole('button', { name: 'Anschrift prüfen 3' });
    const vorher = kundenZuPruefenAnzahl.mock.calls.length;
    kundenZuPruefenAnzahl.mockImplementation(async () => ({ adressePruefen: 2, ohneKundenart: 2 }));
    const zeile = (await screen.findByText('Hausverwaltung Nord')).closest('li')!;
    await userEvent.click(within(zeile).getByRole('button', { name: /Weitere Aktionen für Kunde Hausverwaltung Nord/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Löschen' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Kunde löschen?' })).getByRole('button', { name: 'Löschen' }));
    expect(await screen.findByRole('button', { name: 'Anschrift prüfen 2' })).toBeInTheDocument();
    expect(kundenZuPruefenAnzahl.mock.calls.length).toBeGreaterThan(vorher);
  });

  it('Gegenprobe: scheitert die Zählung, steht keine Zahl da — keine ungeprüfte Null', async () => {
    kundenZuPruefenAnzahl.mockImplementation(async () => { throw new Error('weg'); });
    zeichne();
    const wahl = await screen.findByRole('group', { name: 'Kunden filtern' });
    await waitFor(() => expect(kundenZuPruefenAnzahl).toHaveBeenCalled());
    expect(within(wahl).getByRole('button', { name: 'Anschrift prüfen' })).toBeInTheDocument();
    expect(wahl.querySelector('.segment-anzahl')).toBeNull();
  });

  it('die Suche hat keine sichtbare Beschriftung mehr — ihr Name bleibt für die Vorlesehilfe', async () => {
    zeichne();
    const feld = await screen.findByRole('searchbox', { name: 'Kunden durchsuchen' });
    expect(feld).toHaveAttribute('placeholder', 'Name, Adresse oder Telefon');
    expect(document.querySelector('label[for="ksuche"]')).toBeNull();
  });
});


/*
  KUNDE LÖSCHEN, WENN NOCH ETWAS AN IHM HÄNGT. Der Grund stand im Feld
  `error` — das zeigt nur das Formular und die Übernahme. Bei zugeklappter
  Seite geschah sichtbar nichts; ein englischer Text der Datenbank ging
  ungefiltert durch. Jetzt bleibt eine Meldung stehen, bis sie gelesen ist.
*/
describe('Kunde löschen, wenn noch etwas an ihm hängt', () => {
  async function loeschenBestaetigen(name: string) {
    const zeile = (await screen.findByText(name)).closest('li')!;
    await userEvent.click(within(zeile).getByRole('button', { name: new RegExp(`Weitere Aktionen für Kunde ${name}`) }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Löschen' }));
    const frage = await screen.findByRole('dialog', { name: 'Kunde löschen?' });
    return frage;
  }

  it('die Rückfrage nennt alles, was das Löschen verhindert — und was mitgeht', async () => {
    zeichne();
    const frage = await loeschenBestaetigen('Hausverwaltung Nord');
    expect(frage).toHaveTextContent('weder Baustellen, Angebote (auch im Papierkorb), Wartungen, Handwerksscheine noch Rechnungen');
    expect(frage).toHaveTextContent('Seine Termine und Beteiligungen an Liegenschaften gehen mit.');
  });

  it('der Grund steht sichtbar da, bis er gelesen ist', async () => {
    deleteCustomer.mockRejectedValueOnce(new Error('Der Kunde lässt sich nicht löschen: an ihm hängen noch 1 Angebot und 2 Rechnungen.'));
    zeichne();
    const frage = await loeschenBestaetigen('Hausverwaltung Nord');
    await userEvent.click(within(frage).getByRole('button', { name: 'Löschen' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Der Kunde lässt sich nicht löschen: an ihm hängen noch 1 Angebot und 2 Rechnungen.');
    expect(screen.queryByRole('dialog', { name: 'Kunde löschen?' })).toBeNull();
    // Der Kunde steht weiter in der Liste.
    expect(screen.getByText('Hausverwaltung Nord')).toBeInTheDocument();
  });

  it('ein englischer Text der Datenbank kommt nicht durch', async () => {
    deleteCustomer.mockRejectedValueOnce(new Error('update or delete on table "customers" violates foreign key constraint "irgendwas_fkey" on table "irgendwas"'));
    zeichne();
    const frage = await loeschenBestaetigen('Hausverwaltung Nord');
    await userEvent.click(within(frage).getByRole('button', { name: 'Löschen' }));
    const meldung = await screen.findByRole('alert');
    expect(meldung).toHaveTextContent('Der Kunde konnte nicht gelöscht werden.');
    expect(meldung).not.toHaveTextContent('violates');
  });

  it('Erhaltung: gelingt das Löschen, kommt die kurze Bestätigung, kein Fehler', async () => {
    zeichne();
    const frage = await loeschenBestaetigen('Hausverwaltung Nord');
    await userEvent.click(within(frage).getByRole('button', { name: 'Löschen' }));
    expect(await screen.findByText('Kunde gelöscht')).toBeInTheDocument();
    expect(deleteCustomer).toHaveBeenCalledWith('perl', expect.any(String));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

/*
  ZWEITER VERSUCH NACH VERLORENER ANTWORT (Prüfung 24.12.2026, Material, Fund 9):
  dieselbe Kennung, bis der Eintrag angekommen oder das Formular verworfen ist.
  GEGENPROBE (gesehen, am Code von vorher): keine Kennung, also zwei Einträge.
*/
describe('Neuer Kunde — die Kennung', () => {
  const kennungen = () => createCustomer.mock.calls.map((c) => (c as unknown[])[2] as string);

  it('bleibt beim zweiten Versuch und ist beim nächsten Kunden eine neue', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    createCustomer.mockRejectedValueOnce(new Error('Failed to fetch'));
    await nutzer.click(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]);
    await nutzer.type(screen.getByLabelText('Name oder Firma'), 'Familie Weber');
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    await screen.findByText(/Keine Verbindung/);
    // Beim zweiten Mal steht der eigene Eintrag schon in der Datenbank — das ist kein „gleicher Name“.
    kunden.push({ ...kunden[0], id: kennungen()[0] ?? 'k-neu', name: 'Familie Weber' });
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalledTimes(2));
    kunden.pop();

    await nutzer.click(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]);
    await nutzer.type(screen.getByLabelText('Name oder Firma'), 'Familie Moser');
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalledTimes(3));
    const [a, b, c] = kennungen();
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });

  // GEGENPROBE (gesehen): vorher dieselbe Kennung — „Familie Weber“ wäre zu „Familie Moser“ geworden.
  it('ein anderer Name ist ein anderer Kunde (K4)', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    createCustomer.mockRejectedValueOnce(new Error('Failed to fetch'));
    await nutzer.click(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]);
    await nutzer.type(screen.getByLabelText('Name oder Firma'), 'Familie Weber');
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    await screen.findByText(/Keine Verbindung/);
    await nutzer.clear(screen.getByLabelText('Name oder Firma'));
    await nutzer.type(screen.getByLabelText('Name oder Firma'), 'Familie Moser');
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalledTimes(2));
    expect(kennungen()[1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(kennungen()[1]).not.toBe(kennungen()[0]);
  });

  // F3 der Gegenlesung. GEGENPROBE (gesehen): vorher geschah nichts, und nichts stand da.
  it('ohne Namen sagt „Kunde anlegen“, was fehlt', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    await nutzer.click(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]);
    await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
    expect(await screen.findByText(/^Ohne Namen geht es nicht/)).toBeInTheDocument();
    expect(createCustomer).not.toHaveBeenCalled();
  });

  /*
    F2 der Gegenlesung: der Baustein bleibt nach dem Speichern eingehängt, und
    die neu geladene Liste gab ihm einen anderen Ausgangsstand — der nächste
    Verweis fragte nach Änderungen, die längst gespeichert waren.
    GEGENPROBE (gesehen): die Rückfrage steht da.
  */
  it('nach dem Speichern aus der Liste fragt der nächste Verweis nicht', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    const zeile = (await screen.findByText('Hausverwaltung Nord')).closest('li')!;
    await nutzer.click(within(zeile).getByRole('button', { name: /Weitere Aktionen/ }));
    await nutzer.click(await screen.findByRole('menuitem', { name: 'Bearbeiten' }));
    await nutzer.type(screen.getByLabelText('Notiz'), 'Schlüssel');
    searchCustomers.mockImplementation(async () => [{ ...kunden[0], notes: 'Schlüssel' }] as never);
    await nutzer.click(screen.getByRole('button', { name: /peichern$/ }));
    await screen.findByText('Kunde gespeichert');
    await waitFor(() => expect(screen.queryByLabelText('Notiz')).toBeNull());
    await nutzer.click(document.querySelector('a[href="/customers/k1"]')!);
    expect(screen.queryByRole('dialog', { name: /Ungespeicherte/ })).toBeNull();
  });

  it('nach „Abbrechen“ überschreibt der nächste Kunde den vorigen nicht', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    createCustomer.mockRejectedValueOnce(new Error('Failed to fetch'));
    for (const name of ['Familie Weber', 'Familie Moser']) {
      await nutzer.click(screen.getAllByRole('button', { name: 'Neuer Kunde' })[0]);
      await nutzer.type(screen.getByLabelText('Name oder Firma'), name);
      await nutzer.click(screen.getByRole('button', { name: 'Kunde anlegen' }));
      if (name === 'Familie Weber') {
        await screen.findByText(/Keine Verbindung/);
        await nutzer.click(screen.getByRole('button', { name: 'Abbrechen' }));
      }
    }
    await waitFor(() => expect(createCustomer).toHaveBeenCalledTimes(2));
    expect(kennungen()[1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(kennungen()[1]).not.toBe(kennungen()[0]);
  });

  it('bricht die Übernahme der Baustellen ab, legt der zweite Anlauf keinen Kunden noch einmal an', async () => {
    const nutzer = userEvent.setup();
    zeichne();
    await screen.findByText('Hausverwaltung Nord');
    await ausDemMenue('Bestehende Baustellen übernehmen');
    assignProjectToCustomer.mockRejectedValueOnce(new Error('Failed to fetch'));
    await nutzer.click(await screen.findByRole('button', { name: 'Übernahme durchführen' }));
    await screen.findByText(/Keine Verbindung/);
    const erste = kennungen();
    await nutzer.click(screen.getByRole('button', { name: 'Übernahme durchführen' }));
    await waitFor(() => expect(createCustomer.mock.calls.length).toBeGreaterThan(erste.length));
    expect(erste[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(kennungen()[erste.length]).toBe(erste[0]);
  });
});
