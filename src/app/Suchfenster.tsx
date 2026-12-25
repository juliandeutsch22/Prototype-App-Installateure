import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { canAccess, KONTO_ZEICHEN, navForRole, unterseitenFuer, zusatzrechte } from './navigation';
import { istOben, useFokusFalle } from '@/components/fokusFalle';
import { ImFenster } from '@/components/imFenster';
import Angaben, { Nummer } from '@/components/Angaben';
import Icon from '@/components/Icon';
import { useHintergrundSperre } from '@/components/hintergrundSperre';
import { listUsers } from '@/lib/db/users';
import { useAmHandy } from '@/lib/breiten';
import { datumAT } from '@/lib/datum';
import { TASTATUR } from '@/lib/tastatur';
import { kontoAnzeige } from '@shared/benutzername';
import { gefundenesStichwort } from '@/features/settings/stichworte';
import { suchAktionen } from './suchAktionen';
import type { AppUser } from '@/types';

/*
  DIE SUCHE DER BEREICHE KOMMT ERST MIT DEM FENSTER (L7, 17.11.2026). Fest
  eingebunden zog sie Kunden, Baustellen, Rechnungen, Angebote und Katalog
  in den Einstieg — und jede Änderung an einem dieser Bereiche benannte mit
  der Hülle fast jeden Baustein der App um. Geholt wird sie, sobald das
  Fenster aufgeht, also vor dem ersten Tippen.
*/
let suchModulVersprechen: Promise<typeof import('./suchfensterSuche')> | null = null;
function suchModul() {
  suchModulVersprechen ??= import('./suchfensterSuche').catch((e: unknown) => {
    // Gescheitert (kein Netz): der nächste Versuch holt neu.
    suchModulVersprechen = null;
    throw e;
  });
  return suchModulVersprechen;
}

/**
 * „SUCHEN ODER SPRINGEN“ (Strg + K, Linie „Lot“, Protokoll Abschnitt 5).
 *
 * ZUSÄTZLICH, KEIN ERSATZ: jeder bisherige Weg bleibt. Das Fenster kennt
 * genau die Seiten und Unterseiten, die die Rolle in der Navigation hat —
 * dieselbe Quelle (`navigation.ts`), damit es keine Tür öffnet, die das Menü
 * nicht hat. Kunden und Baustellen sucht es in der Datenbank, und nur, wenn
 * die Rolle die Liste sehen darf; was sie dort sehen darf, entscheidet wie
 * überall der Zeilenschutz.
 *
 * SEIT C3 (E91) AUCH NUMMERN UND MENSCHEN: Rechnungs- und Angebotsnummer,
 * Personen und Artikel — jede Gruppe nach derselben Regel, nur mit der
 * Seite, die die Rolle in der Navigation hat. Scheine fehlen mit Grund: sie
 * tragen keine eigene Nummer; man findet sie über ihre Baustelle.
 */

const GRUPPEN = ['Aktionen', 'Seiten', 'Kunden', 'Baustellen', 'Rechnungen', 'Angebote', 'Personen', 'Artikel'] as const;
type Gruppe = (typeof GRUPPEN)[number];

interface Treffer {
  schluessel: string;
  gruppe: Gruppe;
  text: string;
  /** Die zweite Zeile — bei Baustellen die Kurzbezeichnung, die zwei Baustellen eines Kunden unterscheidet. */
  zweite?: ReactNode;
  neben?: string;
  /** `neben` ist eine Nummer (Beleg, Baustelle, Artikel) — gemessen, also in Mono und ohne Umbruch. */
  nummer?: boolean;
  ziel: string;
  /** Was die Zielseite beim Ankommen öffnet (Aktionen, etwa „Zeit erfassen“). */
  zustand?: unknown;
  /** Weitere Wörter, unter denen ein Treffer gefunden wird. */
  auch?: string;
  /** Unterseite der Einstellungen: gefunden wird sie auch unter den Wörtern ihrer Felder (`stichworte.ts`). */
  einstellung?: string;
}

const HOECHSTENS = 5;

function passt(text: string, begriff: string): boolean {
  return text.toLocaleLowerCase('de-AT').includes(begriff.toLocaleLowerCase('de-AT'));
}

export default function Suchfenster({ offen, onSchliessen }: { offen: boolean; onSchliessen: () => void }) {
  const { user, company } = useAuth();
  const navigate = useNavigate();
  const amHandy = useAmHandy();
  const [begriff, setBegriff] = useState('');
  const [daten, setDaten] = useState<Treffer[]>([]);
  const [laedt, setLaedt] = useState(false);
  const [an, setAn] = useState(0);
  const fenster = useRef<HTMLDivElement>(null);
  /*
    DIE PERSONEN EINMAL JE ÖFFNEN. Ein Betrieb hat Dutzende, nicht
    Tausende; sie zu jedem Tastendruck neu zu holen, hiesse dieselbe Liste
    fünfmal für „Maier“.
  */
  const personen = useRef<Promise<AppUser[]> | null>(null);
  useFokusFalle(fenster, offen, { zurueckGeben: true });
  // Die Seite dahinter steht still, solange das Suchfenster offen ist.
  useHintergrundSperre(offen);

  const seiten = useMemo<Treffer[]>(() => {
    if (!user) return [];
    const zusatz = zusatzrechte(user, company);
    const schalter = { wochenplanFuerAlle: !!company?.wochenplanFuerAlle };
    return navForRole(user.role, company?.modules, zusatz).flatMap((item) => [
      {
        schluessel: item.path, gruppe: 'Seiten' as const, text: item.label, ziel: item.path,
        // „Mein Konto“ stand hier bis D1-B14 unter „Einstellungen“ — wer so sucht, findet es weiter.
        auch: item.zeichen === KONTO_ZEICHEN ? 'Einstellungen' : undefined,
        einstellung: item.zeichen === KONTO_ZEICHEN ? 'meldungen' : undefined,
      },
      // Wer nur sein Konto hat, sähe es sonst zweimal: als Seite und als ihre einzige Unterseite.
      ...(item.zeichen === KONTO_ZEICHEN ? [] : unterseitenFuer(item.path, user.role, schalter, company?.modules, zusatz)).map((u) => ({
        schluessel: `${item.path}/${u.pfad}`,
        gruppe: 'Seiten' as const,
        text: u.label,
        /*
          V10: der Bereich als zweite Zeile, nicht rechts daneben — rechts
          stehen in der Suche Nummern und Rollen, links was es ist und wo.
        */
        zweite: item.label,
        ziel: `${item.path}/${u.pfad}`,
        // D4-I3: „Skonto“, „IBAN“ … führen auf die Seite, auf der das Feld steht.
        einstellung: item.path === '/settings' ? u.pfad : undefined,
      })),
    ]);
  }, [user, company]);

  /*
    AKTIONEN ZUERST (F15, 15.11.2026): „Neue Rechnung“, „Zeit erfassen“ … —
    nach denselben Rechten wie der Knopf auf der Seite (`suchAktionen.ts`).
  */
  const aktionen = useMemo<Treffer[]>(
    () => suchAktionen(user, company).map((a) => ({
      schluessel: `aktion-${a.ziel}`, gruppe: 'Aktionen' as const, text: a.text, auch: a.auch, ziel: a.ziel, zustand: a.zustand,
    })),
    [user, company],
  );

  /*
    ESC AM FENSTER, NICHT NUR AM SUCHFELD. Ein Klick neben die Treffer (auf
    eine Gruppenüberschrift) nimmt dem Feld den Fokus — er liegt dann am
    Dokument, und eine Taste am Feld käme nie an. Wie bei den Seitenfenstern
    schliesst Esc nur, was obenauf liegt.
  */
  useEffect(() => {
    if (!offen) return;
    const taste = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && istOben(fenster)) {
        e.preventDefault();
        onSchliessen();
      }
    };
    window.addEventListener('keydown', taste);
    return () => window.removeEventListener('keydown', taste);
  }, [offen, onSchliessen]);

  /*
    DIE LISTE ENDET ÜBER DER TASTATUR (D1-C8). Am iPhone bleibt das Fenster so
    hoch wie zuvor, wenn die Tastatur aufgeht — nur `visualViewport` weiß,
    wie viel davon zu sehen ist. Sonst lägen die letzten Treffer dahinter,
    ohne dass sie sich hervorrollen ließen.
  */
  useEffect(() => {
    const sicht = window.visualViewport;
    if (!offen || !sicht) return;
    const messen = () => fenster.current?.style.setProperty('--sicht-hoehe', `${Math.round(sicht.height)}px`);
    messen();
    sicht.addEventListener('resize', messen);
    return () => sicht.removeEventListener('resize', messen);
  }, [offen]);

  useEffect(() => {
    if (!offen) {
      setBegriff('');
      setDaten([]);
      setAn(0);
      personen.current = null;
    }
  }, [offen]);

  /*
    DIE DATENBANK ERST AB ZWEI ZEICHEN und mit einer Viertelsekunde Ruhe: bei
    jedem Tastendruck zu fragen hiesse fünf Anfragen für „Huber“, und die
    Antwort auf „H“ käme womöglich als letzte und überschriebe die richtige.
  */
  // Mit dem Fenster die Suche holen — vor dem ersten Tippen.
  useEffect(() => {
    if (offen) void suchModul().catch(() => undefined);
  }, [offen]);

  useEffect(() => {
    if (!offen || !user) return;
    const b = begriff.trim();
    if (b.length < 2) {
      setDaten([]);
      return;
    }
    let gilt = true;
    const zusatz = zusatzrechte(user, company);
    const uhr = setTimeout(() => {
      setLaedt(true);
      const kunden = canAccess(user.role, '/customers', company?.modules, zusatz)
        ? suchModul().then((m) => m.searchCustomers(user.companyId, b, HOECHSTENS)).then((ks) =>
            ks.map<Treffer>((k) => ({
              schluessel: `k-${k.id}`, gruppe: 'Kunden', text: k.name, neben: k.ort ?? undefined, ziel: `/customers/${k.id}`,
            })))
        : Promise.resolve([]);
      const darf = (pfad: string) => canAccess(user.role, pfad, company?.modules, zusatz);
      const baustellen = darf('/admin-projects')
        ? suchModul().then((m) => m.searchProjects(user.companyId, b, HOECHSTENS)).then((ps) =>
            ps.map<Treffer>((p) => {
              const kunde = p.customerName?.trim() ?? '';
              const name = p.bezeichnung?.trim() ?? '';
              return {
                schluessel: `b-${p.id}`, gruppe: 'Baustellen', text: kunde || name || p.projectNumber,
                zweite: kunde && name ? name : undefined, neben: p.projectNumber, nummer: true, ziel: `/admin-projects/${p.id}`,
              };
            }))
        : Promise.resolve([]);
      /*
        DIE PROJEKTLEITUNG LIEST NUR (M38): ihre Liste kennt kein Fenster zur
        Rechnung, also führt der Treffer in die Liste, gefiltert auf die
        Nummer. Welche Rechnungen sie überhaupt findet, entscheidet der
        Zeilenschutz — nur die ihrer Baustellen.
      */
      const nurLesen = user.role === 'Projektleiter';
      const rechnungen = darf('/invoices')
        ? suchModul().then((m) => m.rechnungenNachNummer(user.companyId, b, HOECHSTENS)).then((rs) =>
            rs.map<Treffer>((r) => {
              const korrektur = (r.korrekturNummern ?? '').split(', ').find((n) => n.toLocaleLowerCase('de-AT').includes(b.toLocaleLowerCase('de-AT')));
              const storno = !!r.stornoNummer && r.stornoNummer.toLocaleLowerCase('de-AT').includes(b.toLocaleLowerCase('de-AT'));
              return {
                schluessel: `r-${r.id}`, gruppe: 'Rechnungen', text: r.customerName || r.invoiceNumber,
                zweite: storno
                  ? <Angaben teile={['Storno', <Nummer key="nr">{r.stornoNummer}</Nummer>, r.invoiceDate ? datumAT(r.invoiceDate) : null]} />
                  : korrektur
                    ? <Angaben teile={['Rechnungskorrektur', <Nummer key="nr">{korrektur}</Nummer>, r.invoiceDate ? datumAT(r.invoiceDate) : null]} />
                    : r.invoiceDate ? datumAT(r.invoiceDate) : undefined,
                neben: r.invoiceNumber,
                nummer: true,
                ziel: nurLesen
                  ? `/invoices?suche=${encodeURIComponent(r.invoiceNumber)}`
                  : `/invoices?suche=${encodeURIComponent(r.invoiceNumber)}&oeffnen=${encodeURIComponent(r.id)}`,
              };
            }))
        : Promise.resolve([]);
      const angebote = darf('/quotes')
        ? suchModul().then((m) => m.angeboteNachNummer(user.companyId, b, HOECHSTENS)).then((qs) =>
            qs.map<Treffer>((q) => ({
              schluessel: `a-${q.id}`, gruppe: 'Angebote', text: q.customerName || q.quoteNumber,
              zweite: q.status, neben: q.quoteNumber, nummer: true, ziel: `/quotes/${q.id}`,
            })))
        : Promise.resolve([]);
      const leute = darf('/user-mgmt')
        ? (personen.current ??= listUsers(user.companyId).catch((e: unknown) => {
            // Ein Fehlschlag bleibt nicht für die ganze Sitzung des Fensters liegen.
            personen.current = null;
            throw e;
          })).then((us) =>
            us
              .filter((u) => passt(u.name ?? '', b) || passt(u.email ?? '', b))
              .sort((x, y) => (x.name ?? '').localeCompare(y.name ?? '', 'de-AT'))
              .slice(0, HOECHSTENS)
              .map<Treffer>((u) => ({
                schluessel: `p-${u.uid}`, gruppe: 'Personen', text: u.name || u.email,
                // Die Anmeldung als zweite Zeile: sie unterscheidet zwei gleichnamige Leute und zeigt, warum eine E-Mail traf.
                zweite: u.active === false
                  ? <Angaben teile={[u.name ? kontoAnzeige(u.email) : null, 'Deaktiviert']} />
                  : u.name ? kontoAnzeige(u.email) : undefined,
                neben: u.role, ziel: `/user-mgmt/${u.uid}`,
              })))
        : Promise.resolve([]);
      /*
        EIN ARTIKEL FÜHRT DORTHIN, WO DIE ROLLE MIT IHM ARBEITET: ins Lager
        (Katalog), wer es führt; sonst zu „Material anfordern“ mit dem
        Artikel im Suchfeld. Gesucht wird mit der Artikelnummer, wo es eine
        gibt — sie ist eindeutig, der Name oft nicht.
      */
      const artikelZiel = darf('/lager') ? '/lager?reiter=katalog&suche=' : darf('/material') ? '/material?suche=' : null;
      const artikel = artikelZiel
        ? suchModul().then((m) => m.sucheKatalog(user.companyId, b, HOECHSTENS)).then((ms) =>
            ms.map<Treffer>((m) => ({
              schluessel: `m-${m.id}`, gruppe: 'Artikel', text: m.name, zweite: m.category || undefined,
              neben: m.articleNumber || undefined,
              nummer: true,
              ziel: `${artikelZiel}${encodeURIComponent(m.articleNumber?.trim() || m.name)}`,
            })))
        : Promise.resolve([]);
      void Promise.allSettled([kunden, baustellen, rechnungen, angebote, leute, artikel]).then((ergebnisse) => {
        if (!gilt) return;
        setDaten(ergebnisse.flatMap((e) => (e.status === 'fulfilled' ? e.value : [])));
        setLaedt(false);
      });
    }, 250);
    return () => {
      gilt = false;
      clearTimeout(uhr);
    };
  }, [begriff, offen, user, company]);

  const b = begriff.trim();
  const treffer = useMemo(() => {
    const direkt = b ? seiten.filter((t) => passt(t.text, b) || (typeof t.zweite === 'string' && passt(t.zweite, b)) || (t.auch && passt(t.auch, b))) : seiten;
    /*
      Danach, was nur über ein Feld gefunden wird — mit dem gefundenen Wort,
      sonst fragt man sich, warum „Personal“ dasteht. Ab drei Zeichen: „an“
      steckt in fast jedem Stichwort.
    */
    const ueberFelder = b.length < 3 ? [] : seiten.filter((t) => !direkt.includes(t)).flatMap((t) => {
      const wort = t.einstellung ? gefundenesStichwort(t.einstellung, b) : null;
      return wort ? [{ ...t, zweite: <Angaben teile={[t.zweite, wort]} /> }] : [];
    });
    const a = b ? aktionen.filter((t) => passt(t.text, b) || (t.auch && passt(t.auch, b))) : aktionen;
    return [...a, ...direkt, ...ueberFelder, ...daten];
  }, [b, aktionen, seiten, daten]);

  useEffect(() => {
    if (an >= treffer.length) setAn(0);
  }, [treffer.length, an]);

  if (!offen) return null;

  function oeffnen(t: Treffer) {
    onSchliessen();
    navigate(t.ziel, t.zustand ? { state: t.zustand } : undefined);
  }

  function taste(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setAn((i) => Math.min(i + 1, treffer.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setAn((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && treffer[an]) {
      e.preventDefault();
      oeffnen(treffer[an]);
    }
  }

  const gruppen = GRUPPEN
    .map((g) => ({ g, liste: treffer.filter((t) => t.gruppe === g) }))
    .filter((x) => x.liste.length > 0);

  return (
    <div className="schleier" onClick={onSchliessen}>
      <div
        ref={fenster}
        className="suchfenster"
        role="dialog"
        aria-modal="true"
        aria-label="Suchen oder springen"
        onClick={(e) => e.stopPropagation()}
      >
        <ImFenster>
          {/*
            LUPE, FELD, „ABBRECHEN“ (D1-C8): am Handy war der einzige Ausgang
            ein Tipp neben das Fenster, und nichts sagte das. Am Schreibtisch
            schließt Esc; dort steht der Knopf nicht.
          */}
          <div className="such-kopf">
            <Icon name="lupe" size={20} className="such-lupe" aria-hidden="true" />
            <input
              className="suchfeld"
              type="search"
              {...TASTATUR.suche}
              enterKeyHint="go"
              autoFocus
              value={begriff}
              onChange={(e) => {
                setBegriff(e.target.value);
                setAn(0);
              }}
              onKeyDown={taste}
              // Neben „Abbrechen“ ist am Handy nicht Platz für alles; abgeschnitten endete es mitten im Wort.
              placeholder={amHandy ? 'Seite, Kunde, Baustelle …' : 'Seite, Kunde, Baustelle oder Nummer …'}
              aria-label="Suchen oder springen"
              role="combobox"
              aria-expanded="true"
              aria-controls="such-liste"
              aria-activedescendant={treffer[an] ? `such-${treffer[an].schluessel}` : undefined}
            />
            <button type="button" className="such-abbrechen" onClick={onSchliessen}>Abbrechen</button>
          </div>
          <div className="such-liste" id="such-liste" role="listbox" aria-label="Treffer">
            {gruppen.map(({ g, liste }) => (
              <div key={g} role="group" aria-label={g}>
                <p className="such-gruppe" aria-hidden="true">{g}</p>
                {liste.map((t) => {
                  const i = treffer.indexOf(t);
                  return (
                    <div
                      key={t.schluessel}
                      id={`such-${t.schluessel}`}
                      role="option"
                      aria-selected={i === an}
                      className={i === an ? 'such-treffer-an' : 'such-treffer'}
                      onMouseEnter={() => setAn(i)}
                      onClick={() => oeffnen(t)}
                    >
                      <span className="such-text">
                        <span>{t.text}</span>
                        {t.zweite && <span className="such-zweite">{t.zweite}</span>}
                      </span>
                      {t.neben && <span className={t.nummer ? 'such-nebeninfo such-nummer' : 'such-nebeninfo'}>{t.neben}</span>}
                    </div>
                  );
                })}
              </div>
            ))}
            {treffer.length === 0 && !laedt && <p className="such-leer">Nichts gefunden.</p>}
            {laedt && <p className="such-leer" role="status">Suche läuft …</p>}
          </div>
        </ImFenster>
      </div>
    </div>
  );
}
