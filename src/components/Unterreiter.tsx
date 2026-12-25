import { useCallback, useState, type ReactNode } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { UnterreiterAnmeldung, UnterreiterLeiste } from './unterreiterLeiste';
import { useAuth } from '@/app/AuthContext';
import { unterseitenFuer, zusatzrechte, type Unterseite } from '@/app/navigation';
import { useReiterImBild } from './reiterImBild';
import { ANSICHTSWECHSEL } from '@/lib/ansichtswechsel';
import { useSchreibtisch } from '@/lib/useSchreibtisch';

/**
 * Mehrere Ansichten unter EINEM Reiter.
 *
 * WARUM ES DAS GIBT. Die App war auf 18 Reiter für die Geschäftsführung
 * gewachsen. Nicht weil es 18 Themen gäbe, sondern weil jede neue Ansicht
 * automatisch einen eigenen Reiter bekam — auch dann, wenn sie zu einem
 * bereits vorhandenen Thema gehörte. „Anforderungen" und „Lager" sind kein
 * eigenes Thema, sie sind zwei Blicke auf dasselbe: Material.
 *
 * WARUM NICHT EINFACH ALLES AUF EINE SEITE. Weil dann jede Unterseite bei
 * jedem Öffnen mitlädt — auch die, die niemand ansieht. Jede bleibt eine
 * eigene Route: sie ist verlinkbar, sie lädt erst beim Öffnen, und der
 * Zurück-Knopf tut das Erwartete.
 *
 * Welche Unterseiten es gibt und wer sie sehen darf, steht in `navigation.ts`
 * — an derselben Stelle wie die Reiter selbst. Hier steht nur, WAS gezeichnet
 * wird.
 */
export default function Unterreiter({
  basis,
  elemente,
  ohneLeiste = false,
  nachbarn,
  gruppen,
}: {
  /** Der Reiterpfad, z. B. `/material`. */
  basis: string;
  /** Was unter welchem Pfadstück gezeigt wird. */
  elemente: Record<string, ReactNode>;
  /**
   * Ohne die Reiterleiste — die Seiten wechseln selbst untereinander. So die
   * Einsatzplanung seit Runde 4: ihr Umschalter „Woche | Monat | Tag“ steht
   * in der Steuerung; Reiter darüber hießen zwei Wege und ein doppelter
   * Titel. Routen, Rechte und die Weiterleitung bleiben dieselben.
   */
  ohneLeiste?: boolean;
  /**
   * Bei vielen Unterseiten nur die der eigenen Gruppe zeigen (Einstellungen,
   * V11): `Übersicht` führt zu allen anderen. Gilt nur für Rollen, die die
   * Übersicht haben — sonst fehlte der Weg.
   */
  nachbarn?: (aktiv: string, pfad: string) => boolean;
  /**
   * AM SCHREIBTISCH EINE LISTE NEBEN DEM INHALT STATT DER REITER (D4-I2,
   * D4-C9): alle erlaubten Unterseiten nach Gruppen, immer im Bild — jede ist
   * einen Klick weit, statt über die Übersicht zwei. Am Handy und Tablet
   * bleibt es bei den Reitern: neben einer 216 px breiten Liste blieben bei
   * 834 px rund 450 px für Tabellen und Formulare.
   */
  gruppen?: { titel: string; pfade: string[] }[];
}) {
  const { user, company } = useAuth();
  const breit = useSchreibtisch();
  const sichtbar = user
    ? unterseitenFuer(basis, user.role, { wochenplanFuerAlle: !!company?.wochenplanFuerAlle }, company?.modules, zusatzrechte(user, company))
    : [];

  const ort = useLocation();
  const aktiv = ort.pathname.slice(basis.length + 1).split('/')[0];

  /*
    DER GEWÄHLTE REITER BLEIBT IM BILD — am Telefon, wo die Leiste seitlich
    läuft. Sonst stünde „Fehler" abgeschnitten am Rand, und wer von dort kommt,
    sähe nicht, wo er ist (Prüflauf 24.09.2026, D5). Wie das geht, steht in
    `reiterImBild.ts`; dieselbe Regel gilt für alle Reiterleisten der App.
  */
  const leiste = useReiterImBild<HTMLElement>(aktiv);

  /*
    WIE VIELE SEITENKÖPFE DIE LEISTE TRAGEN. Steht einer, zeichnet er die
    Leiste unter sich (E31): vorher stand sie darüber, und die Überschrift
    der Einstellungen begann 117 px tiefer als auf jeder anderen Seite. Ohne
    Kopf (eine Unterseite, die keinen hat) steht sie wie bisher oben.
  */
  const [koepfe, setKoepfe] = useState(0);
  const anmelden = useCallback(() => {
    setKoepfe((n) => n + 1);
    return () => setKoepfe((n) => n - 1);
  }, []);

  // Kann diese Rolle gar nichts davon sehen, ist der Reiter für sie falsch
  // zusammengesetzt. Zurück zur Startseite ist die einzige ehrliche Antwort.
  if (sichtbar.length === 0) return <Navigate to="/" replace />;

  const ziel = `${basis}/${sichtbar[0].pfad}`;

  /*
    Bei nur einer Unterseite keine Leiste: ein Reiter, der genau eine
    Wahlmöglichkeit anbietet, ist keine Navigation, sondern Zierrat. Der
    Monteur sieht unter „Einstellungen" nur seine Meldungen — und damit
    einfach diese Seite.

    KEINE AUSWAHLLISTE MEHR AM TELEFON. Mit Paket 6 stand dort ab vier
    Unterseiten ein Feld „Bereich" statt der Reiter. Aus dem Betrieb
    (24.09.2026): passt nicht zum Rest der App — Material, Lager und
    Urlaub tragen am Telefon Reiter, die seitlich laufen. Dasselbe gilt
    jetzt hier; der gewählte Reiter bleibt dabei im Bild.
  */
  /*
    AUF DER ÜBERSICHT KEINE LEISTE (V11): sie zeigt dieselben Unterseiten
    darunter mit Titel und Stand — die Leiste davor wiederholte sie, am
    Schreibtisch in zwei Zeilen.
  */
  const aufUebersicht = ort.pathname.replace(/\/$/, '') === `${basis}/uebersicht`;
  const inLeiste = nachbarn && sichtbar.some((s) => s.pfad === 'uebersicht') ? sichtbar.filter((s) => nachbarn(aktiv, s.pfad)) : sichtbar;
  const uebersicht = sichtbar.find((s) => s.pfad === 'uebersicht');
  const mitListe = !!gruppen && breit && !!uebersicht && !aufUebersicht;
  const reiter = sichtbar.length > 1 && !ohneLeiste && !aufUebersicht && !mitListe ? (
        <nav
          ref={leiste}
          /*
            AM TELEFON UND TABLET SEITLICH, AM SCHREIBTISCH UMBRECHEN. Seit
            Nummernkreise und Personal eigene Unterseiten sind, hat
            „Einstellungen" neun Reiter; bei 1280 px ragten zwei davon aus dem
            Bild. Am Schreibtisch zeigt eine zweite Zeile alle. Bei 834 px
            wären es drei Zeilen Reiter über der Seite — dort läuft die Leiste
            wie am Telefon und wie die übrigen der App seitlich, der gewählte
            Reiter bleibt im Bild.

            LEISTE SAMT LINIE 48 PX, KEIN EIGENER ABSTAND (E72, R12). Mit
            `border-b` maß sie 49 px, mit `mb-4` stand das erste Blatt eine
            Zelle zu tief; die Linie liegt jetzt innen (deckend, kein
            Schatten), den Abstand darunter gibt die Seite wie unter jedem
            Kopf. Die Schrift steht auf der Titelflucht wie in den Akten: kein
            Einzug im Reiter, eine Zelle Luft zwischen den Reitern.

            JEDE ZEILE MIT IHRER LINIE (14.11.2026). Bricht die Leiste am
            Schreibtisch um, lag die eine Linie nur unter der zweiten Zeile —
            die Markierung eines Reiters der ersten Zeile hing frei darüber.
            `reiterleiste-umbruch` zieht ab 1.200 px die Linie unter jede
            48-px-Zeile; mit einer Zeile sieht es aus wie vorher.
          */
          className="reiterleiste reiterleiste-umbruch flex gap-x-6 overflow-x-auto shadow-[inset_0_-1px_0_0_var(--border)] lg:flex-wrap lg:overflow-visible lg:shadow-none"
          aria-label="Bereiche"
        >
          {inLeiste.map((s) => (
            <NavLink
              key={s.pfad}
              to={`${basis}/${s.pfad}`}
              state={ANSICHTSWECHSEL}
              className={({ isActive }) =>
                [
                  'lot-reiter min-h-touch whitespace-nowrap border-b-2 px-0 py-2 text-fliess',
                  // Dieselbe Markierung wie bei den Reitern in Material,
                  // Lager, Anforderungen und Urlaub: Kante UNTEN im festen
                  // Petrol des Produkts, Text halbfett in Tinte (Designlinie
                  // „Fassung 3", wie die Filter-Textreiter).
                  //
                  // Bewusst NICHT in `--accent`: das ist die Farbe des
                  // Mandanten, und dieser Betrieb hat dort sein Logo-Rot
                  // stehen. Ein roter Strich unter „Meldungen" war deshalb
                  // der einzige rote Punkt auf einer türkisen Seite — eine
                  // Markierung ist Oberfläche, keine Handlung.
                  isActive
                    ? 'border-b-brand-fixed font-semibold text-ink-deep'
                    : 'border-b-transparent font-normal text-ink-muted hover:text-ink',
                ].join(' ')
              }
            >
              {s.label}
            </NavLink>
          ))}
        </nav>
  ) : null;

  const inhalt = (
    <div className="min-w-0">
      {koepfe === 0 && reiter}

      <UnterreiterLeiste.Provider value={reiter}>
        <UnterreiterAnmeldung.Provider value={anmelden}>
          <Routes>
            {sichtbar.map((s) => (
              <Route key={s.pfad} path={s.pfad} element={elemente[s.pfad] ?? null} />
            ))}
            {/*
              Alles andere auf die erste erlaubte Unterseite: das trifft den
              nackten Reiterpfad (/material) genauso wie eine Unterseite, die
              diese Rolle nicht sehen darf (/settings/module als Monteur). Umleiten
              ist hier richtiger als „Kein Zugriff" — der Benutzer hat nichts
              Verbotenes versucht, er hat einen Link angeklickt.
            */}
            <Route path="*" element={<Navigate to={ziel} replace />} />
          </Routes>
        </UnterreiterAnmeldung.Provider>
      </UnterreiterLeiste.Provider>
    </div>
  );
  if (!gruppen) return inhalt;

  // Was in keiner Gruppe steht, hängt an der letzten — wie auf der Übersicht.
  const eingeteilt = new Set(gruppen.flatMap((g) => g.pfade));
  const eintrag = (s: Unterseite) => (
    <li key={s.pfad}>
      <NavLink to={`${basis}/${s.pfad}`} state={ANSICHTSWECHSEL} className="bereich-eintrag">{s.label}</NavLink>
    </li>
  );
  /*
    DER RAHMEN BLEIBT IN JEDER BREITE DERSELBE, nur die Liste kommt und geht:
    würde der Inhalt dabei neu aufgebaut, verlöre ein halb ausgefülltes
    Formular beim Drehen des Tablets seine Eingaben.
  */
  return (
    <div className={mitListe ? 'bereich-rahmen' : undefined}>
      {mitListe && (
        <nav className="bereich-liste" aria-label="Bereiche">
          <ul>{eintrag(uebersicht)}</ul>
          {gruppen.map((g, i) => {
            const seiten = [
              ...g.pfade.flatMap((pfad) => sichtbar.filter((s) => s.pfad === pfad)),
              ...(i === gruppen.length - 1 ? sichtbar.filter((s) => s.pfad !== 'uebersicht' && !eingeteilt.has(s.pfad)) : []),
            ];
            return seiten.length > 0 && (
              <div key={g.titel} role="group" aria-label={g.titel}>
                <p className="section-label" aria-hidden="true">{g.titel}</p>
                <ul>{seiten.map(eintrag)}</ul>
              </div>
            );
          })}
        </nav>
      )}
      {inhalt}
    </div>
  );
}
