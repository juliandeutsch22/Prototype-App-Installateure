import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import { unterseitenFuer } from '@/app/navigation';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import type { Role } from '@/types';

/**
 * Mehrere Ansichten unter einem Reiter.
 *
 * Die Datenseite (welche Unterseite gehört wem) steht in
 * `tests/unit/navigation-routen.test.ts`. Hier geht es um das, was man nur
 * durch Rendern sieht:
 *
 *  - kommt man beim nackten Reiterpfad überhaupt irgendwo an,
 *  - verschwindet die Leiste, wenn es nur eine Unterseite gibt,
 *  - was passiert bei einer Adresse, die diese Rolle nicht sehen darf.
 *
 * Der letzte Punkt ist der eigentliche Grund für diese Datei: eine Unterseite
 * auszublenden nimmt nur den Weg weg, nicht die Adresse.
 */

let rolle: Role = 'Mitarbeiter';
vi.mock('@/app/AuthContext', () => ({
  useAuth: () => ({ user: { uid: 'u1', companyId: 'c1', name: 'Test', role: rolle } }),
}));

const { default: Unterreiter } = await import('@/components/Unterreiter');

const ELEMENTE = {
  uebersicht: <p>Uebersicht-Inhalt</p>,
  meldungen: <p>Meldungen-Inhalt</p>,
  saetze: <p>Saetze-Inhalt</p>,
  module: <p>Module-Inhalt</p>,
};

function zeige(pfad: string) {
  return render(
    <MemoryRouter initialEntries={[pfad]}>
      <Routes>
        <Route
          path="/settings/*"
          element={<Unterreiter basis="/settings" elemente={ELEMENTE} />}
        />
        <Route path="/" element={<p>Startseite</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Unterreiter', () => {
  it('bringt den nackten Reiterpfad auf die erste erlaubte Unterseite', async () => {
    rolle = 'Geschäftsführung';
    zeige('/settings');
    // Die erste erlaubte Unterseite ist für die Leitung seit „Lot“ die Übersicht.
    expect(await screen.findByText('Uebersicht-Inhalt')).toBeInTheDocument();
  });

  it('zeigt mit `nachbarn` nur die Gruppe — die Adresse der anderen gilt weiter, und wer keine Übersicht hat, behält alle', async () => {
    const nachbarn = (aktiv: string, pfad: string) => pfad === 'uebersicht' || pfad === aktiv;
    const mit = (pfad: string) => render(
      <MemoryRouter initialEntries={[pfad]}>
        <Routes><Route path="/settings/*" element={<Unterreiter basis="/settings" elemente={ELEMENTE} nachbarn={nachbarn} />} /></Routes>
      </MemoryRouter>,
    );
    rolle = 'Administrator';
    const { unmount } = mit('/settings/saetze');
    expect(await screen.findByText('Saetze-Inhalt')).toBeInTheDocument();
    expect(within(screen.getByRole('navigation')).getAllByRole('link').map((l) => l.textContent)).toEqual(['Übersicht', 'Sätze und Kosten']);
    unmount();
    mit('/settings/module');
    expect(await screen.findByText('Module-Inhalt')).toBeInTheDocument();
  });

  it('wechselt ueber die Leiste', async () => {
    // Administration, nicht Geschäftsführung: die Module stehen seit dem
    // 07.09.2026 allein der Administration offen. Geprüft wird hier der
    // MECHANISMUS der Leiste — die Grenze selbst steht in
    // `navigation-routen.test.ts` und in den Rules.
    rolle = 'Administrator';
    zeige('/settings/meldungen');
    await userEvent.click(await screen.findByRole('link', { name: 'Module' }));
    expect(await screen.findByText('Module-Inhalt')).toBeInTheDocument();
    expect(screen.queryByText('Meldungen-Inhalt')).not.toBeInTheDocument();
  });

  it('auf der Übersicht keine Leiste: sie ist selbst das Verzeichnis (V11)', async () => {
    // Gegenprobe: ohne die Weiche steht hier die Leiste mit allen Unterseiten doppelt.
    rolle = 'Administrator';
    zeige('/settings');
    expect(await screen.findByText('Uebersicht-Inhalt')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Bereiche' })).not.toBeInTheDocument();
  });

  it('zeigt auch bei vielen Unterseiten Reiter, keine Auswahlliste', async () => {
    // Paket 6 hatte am Telefon ab vier Unterseiten ein Feld „Bereich" statt
    // der Reiter. Aus dem Betrieb (24.09.2026): passt nicht zum Rest der App.
    // Die Leiste läuft am Telefon seitlich wie Material, Lager und Urlaub.
    rolle = 'Administrator';
    zeige('/settings/meldungen');
    const leiste = await screen.findByRole('navigation', { name: 'Bereiche' });
    expect(screen.queryByLabelText('Bereich')).toBeNull();
    expect(leiste.className).toMatch(/overflow-x-auto/);
    expect(leiste.className).not.toMatch(/(^|\s)hidden(\s|$)/);
    const namen = within(leiste).getAllByRole('link').map((l) => l.textContent);
    expect(namen).toEqual(expect.arrayContaining(['Mein Konto', 'Module', 'Datensicherung']));
    await userEvent.click(within(leiste).getByRole('link', { name: 'Module' }));
    expect(await screen.findByText('Module-Inhalt')).toBeInTheDocument();
  });

  describe('rollt den gewaehlten Reiter ins Bild', () => {
    /**
     * Die Leiste zeigt keine Scrollleiste mehr (Design-Überarbeitung,
     * Punkt 6). Wo man steht, sagt dann nur noch der gewählte Reiter — und
     * der muss GANZ zu sehen sein, beim Öffnen wie beim Wechsel.
     *
     * UND DABEI ROLLT NUR DIE LEISTE (03.10.2026): `scrollIntoView` rollte
     * auch die Seite, am iPhone blieben danach dunkle Ecken an der
     * Kopfleiste. jsdom rechnet keine Breiten — die Lage wird vorgegeben:
     * Leiste 0–300 px, jeder Reiter 120 px breit nebeneinander.
     */
    const original = Element.prototype.scrollIntoView;
    const proto = HTMLElement.prototype as unknown as { getBoundingClientRect: () => DOMRect };
    const echt = proto.getBoundingClientRect;
    let seiteGerollt = 0;
    beforeEach(() => {
      seiteGerollt = 0;
      Element.prototype.scrollIntoView = function () {
        seiteGerollt += 1;
      } as Element['scrollIntoView'];
      proto.getBoundingClientRect = function (this: HTMLElement) {
        if (this.getAttribute('aria-label') === 'Bereiche') return { left: 0, right: 300 } as DOMRect;
        const leiste = this.closest('nav');
        if (!leiste || this.tagName !== 'A') return { left: 0, right: 0 } as DOMRect;
        const i = [...leiste.querySelectorAll('a')].indexOf(this as HTMLAnchorElement);
        const links = i * 120 - leiste.scrollLeft;
        return { left: links, right: links + 120 } as DOMRect;
      };
    });
    afterEach(() => {
      Element.prototype.scrollIntoView = original;
      proto.getBoundingClientRect = echt;
    });

    it('beim Oeffnen einer hinteren Unterseite', async () => {
      rolle = 'Administrator';
      zeige('/settings/sicherung');
      const leiste = await screen.findByRole('navigation', { name: 'Bereiche' });
      const reiter = within(leiste).getByRole('link', { name: 'Datensicherung' });
      const r = reiter.getBoundingClientRect();
      expect(r.left).toBeGreaterThanOrEqual(0);
      expect(r.right).toBeLessThanOrEqual(300);
      expect(leiste.scrollLeft).toBeGreaterThan(0);
      expect(seiteGerollt).toBe(0);
    });

    it('beim Wechsel ueber die Leiste', async () => {
      rolle = 'Administrator';
      zeige('/settings/meldungen');
      const leiste = await screen.findByRole('navigation', { name: 'Bereiche' });
      expect(leiste.scrollLeft).toBe(0);
      await userEvent.click(within(leiste).getByRole('link', { name: 'Module' }));
      await screen.findByText('Module-Inhalt');
      const r = within(leiste).getByRole('link', { name: 'Module' }).getBoundingClientRect();
      expect(r.left).toBeGreaterThanOrEqual(0);
      expect(r.right).toBeLessThanOrEqual(300);
      expect(seiteGerollt).toBe(0);
    });
  });

  it('zeigt dem Monteur keine Leiste, weil er nur eine Unterseite hat', async () => {
    /**
     * Ein Reiter, der genau eine Wahlmöglichkeit anbietet, ist keine
     * Navigation, sondern Zierrat — und auf dem Telefon kostet er eine ganze
     * Zeile.
     */
    rolle = 'Mitarbeiter';
    zeige('/settings');
    expect(await screen.findByText('Meldungen-Inhalt')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Bereiche' })).not.toBeInTheDocument();
  });

  it('laesst den Monteur nicht ueber die Adresse an die Saetze', async () => {
    /**
     * DER PUNKT DIESER DATEI. Die Unterseite aus der Leiste zu nehmen genügt
     * nicht: ein weitergegebener Link führte sonst hinein. Umgeleitet wird auf
     * seine eigene Seite, nicht auf „Kein Zugriff" — er hat nichts Verbotenes
     * versucht, er hat einen Link angeklickt.
     */
    rolle = 'Mitarbeiter';
    zeige('/settings/saetze');
    expect(await screen.findByText('Meldungen-Inhalt')).toBeInTheDocument();
    expect(screen.queryByText('Saetze-Inhalt')).not.toBeInTheDocument();
  });

  it('faengt auch eine Adresse ab, die es gar nicht gibt', async () => {
    rolle = 'Geschäftsführung';
    zeige('/settings/gibtsnicht');
    expect(await screen.findByText('Uebersicht-Inhalt')).toBeInTheDocument();
  });

  it('kommt auch durch die DREI Ebenen der echten App hindurch', async () => {
    /**
     * In der App liegen drei `<Routes>` ineinander: `/*` fürs Layout,
     * darin `/settings/*`, darin die Unterseite. Jede Ebene muss auf `*`
     * enden, sonst findet die innerste nichts mehr — und der Reiter fiele
     * kommentarlos auf die Startseite zurück. Die Prüfungen darüber
     * benutzen nur zwei Ebenen und würden das nicht bemerken.
     */
    // Siehe oben: die Modulseite gehört der Administration.
    rolle = 'Administrator';
    render(
      <MemoryRouter initialEntries={['/settings/module']}>
        <Routes>
          <Route
            path="/*"
            element={
              <Routes>
                <Route
                  path="/settings/*"
                  element={<Unterreiter basis="/settings" elemente={ELEMENTE} />}
                />
                <Route path="*" element={<p>Startseite</p>} />
              </Routes>
            }
          />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Module-Inhalt')).toBeInTheDocument();
  });
});

/*
  DIE LEISTE UNTER DEM KOPF DER UNTERSEITE (E31, 31.10.2026). Stand sie über
  dem Seitenkopf, begann die Überschrift der Einstellungen 117 px tiefer als
  auf jeder anderen Seite.
*/
describe('Unterreiter — Leiste unter dem Seitenkopf (E31)', () => {
  it('trägt eine Unterseite einen Seitenkopf, steht die Leiste darin, unter dem Titel', async () => {
    rolle = 'Geschäftsführung';
    const { default: PageHeader } = await import('@/components/PageHeader');
    render(
      <MemoryRouter initialEntries={['/settings/meldungen']}>
        <Routes>
          <Route
            path="/settings/*"
            element={<Unterreiter basis="/settings" elemente={{ ...ELEMENTE, meldungen: <><PageHeader title="Meldungen" /><p>Meldungen-Inhalt</p></> }} />}
          />
        </Routes>
      </MemoryRouter>,
    );
    const leisten = screen.getAllByRole('navigation', { name: 'Bereiche' });
    expect(leisten).toHaveLength(1);
    const kopf = screen.getByRole('heading', { level: 1, name: 'Meldungen' }).closest('.plankopf')!;
    expect(kopf).toContainElement(leisten[0]);
    // Der Titel steht vor der Leiste.
    expect(screen.getByRole('heading', { level: 1 }).compareDocumentPosition(leisten[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Gegenprobe: ohne Seitenkopf auf der Unterseite steht die Leiste wie bisher oben', () => {
    rolle = 'Geschäftsführung';
    zeige('/settings/meldungen');
    const leiste = screen.getByRole('navigation', { name: 'Bereiche' });
    expect(leiste.closest('.plankopf')).toBeNull();
    expect(leiste.compareDocumentPosition(screen.getByText('Meldungen-Inhalt')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

/*
  DIE LISTE NEBEN DEM INHALT AB 1.200 px (D4-I2, Paket 20). Gegenprobe: am
  Stand davor gibt es `gruppen` nicht — am Schreibtisch stehen die Reiter der
  eigenen Gruppe, jede andere Seite ist zwei Klicks entfernt.
*/
describe('Unterreiter — Liste am Schreibtisch (D4-I2)', () => {
  const nachbarn = (aktiv: string, pfad: string) => pfad === 'uebersicht' || pfad === aktiv;
  const GRUPPEN = [{ titel: 'Dein Konto', pfade: ['meldungen'] }, { titel: 'Geld', pfade: ['saetze'] }, { titel: 'Zugriff', pfade: ['module'] }];
  let melden: Array<() => void> = [];
  let breit = true;
  beforeEach(() => {
    breit = true; melden = [];
    vi.stubGlobal('matchMedia', (q: string) => ({ get matches() { return q.includes('1200') && breit; }, addEventListener: (_: string, f: () => void) => { melden.push(f); }, removeEventListener: () => undefined }));
  });
  afterEach(() => vi.unstubAllGlobals());
  const mit = (pfad: string, elemente: Record<string, React.ReactNode> = ELEMENTE) => render(
    <MemoryRouter initialEntries={[pfad]}>
      <Routes><Route path="/settings/*" element={<Unterreiter basis="/settings" elemente={elemente} nachbarn={nachbarn} gruppen={GRUPPEN} />} /></Routes>
    </MemoryRouter>,
  );

  it('zeigt alle erlaubten Seiten nach Gruppen, die offene markiert; ein Klick genügt', async () => {
    rolle = 'Administrator';
    mit('/settings/saetze');
    const liste = await screen.findByRole('navigation', { name: 'Bereiche' });
    const namen = within(liste).getAllByRole('link').map((l) => l.textContent);
    // Dieselben Seiten wie `navigation.ts`, nur nach Gruppen geordnet.
    expect([...namen].sort()).toEqual(unterseitenFuer('/settings', 'Administrator').map((s) => s.label).sort());
    expect(namen[0]).toBe('Übersicht');
    expect(within(liste).getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Dein Konto', 'Geld', 'Zugriff']);
    expect(within(liste).getByRole('link', { current: 'page' })).toHaveTextContent('Sätze und Kosten');
    await userEvent.click(within(liste).getByRole('link', { name: 'Module' }));
    expect(await screen.findByText('Module-Inhalt')).toBeInTheDocument();
  });

  it('die Buchhaltung sieht darin nur, was sie öffnen darf', async () => {
    rolle = 'Buchhaltung';
    mit('/settings/meldungen');
    const liste = await screen.findByRole('navigation', { name: 'Bereiche' });
    expect(within(liste).queryByRole('link', { name: 'Sätze und Kosten' })).toBeNull();
    expect(within(liste).queryByRole('group', { name: 'Geld' })).toBeNull();
  });

  it('auf der Übersicht und für den Monteur keine Liste', async () => {
    rolle = 'Administrator';
    const { unmount } = mit('/settings');
    expect(await screen.findByText('Uebersicht-Inhalt')).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).toBeNull();
    unmount();
    rolle = 'Mitarbeiter';
    mit('/settings');
    expect(await screen.findByText('Meldungen-Inhalt')).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('beim Drehen des Tablets wechselt nur die Navigation — die Eingabe bleibt', async () => {
    rolle = 'Administrator';
    mit('/settings/saetze', { ...ELEMENTE, saetze: <input aria-label="Satz" /> });
    await userEvent.type(await screen.findByLabelText('Satz'), '78');
    breit = false;
    act(() => melden.forEach((f) => f()));
    expect(within(screen.getByRole('navigation', { name: 'Bereiche' })).getAllByRole('link').map((l) => l.textContent)).toEqual(['Übersicht', 'Sätze und Kosten']);
    expect(screen.getByLabelText('Satz')).toHaveValue('78');
  });
});
