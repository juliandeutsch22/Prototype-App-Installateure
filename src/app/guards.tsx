import type { ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';
import Auskunft from '@/components/Auskunft';
import KnopfLink from '@/components/KnopfLink';
import { StartLaden } from '@/components/States';
import { aktiveSchalter, schalter, type SchalterId } from '@/lib/module';
import { isAdmin } from '@/lib/permissions';
import { NAV, canAccess, zusatzrechte } from './navigation';
import type { Role } from '@/types';

/** Der Weg aus jeder Sackgasse: `/` steht jeder Rolle offen (`navigation.ts`, D4-A3). */
const ZUR_STARTSEITE = <KnopfLink to="/">Zur Startseite</KnopfLink>;

/** Schützt Routen: ohne Anmeldung -> Login. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  // Der erste Bildschirm der App erscheint sofort — er ist die erste Anzeige.
  if (loading) return <StartLaden label="Anmeldung wird geprüft …" />;
  if (!user) return <Navigate to="/login" state={{ from: location }} replace />;
  return <>{children}</>;
}

/** Schützt Routen rollenbasiert. UI-Schutz — Server-Rules sind die Wahrheit. */
export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role)) {
    return (
      <Auskunft
        titel="Kein Zugriff"
        text={`Deine Rolle (${user.role}) hat keinen Zugriff auf diesen Bereich.`}
        wege={ZUR_STARTSEITE}
      />
    );
  }
  return <>{children}</>;
}

/**
 * Schützt Routen, deren Bereich der Betrieb abgeschaltet hat.
 *
 * WARUM DAS NEBEN DER NAVIGATION NOCH BRAUCHT: den Eintrag auszublenden nimmt
 * nur den Weg weg, nicht die Adresse. Ein Lesezeichen, ein alter Link in einer
 * E-Mail oder der Zurück-Knopf führen weiter hinein — und dort stünde dann
 * eine Ansicht, die Daten eines Bereichs zeigt, den es für diesen Betrieb
 * nicht geben soll.
 *
 * Die Meldung sagt, WAS los ist und WER es ändern kann. „Kein Zugriff" wäre
 * hier falsch: es liegt nicht an der Rolle, sondern an einer Einstellung.
 */
export function RequireModul({ id, children }: { id: SchalterId; children: ReactNode }) {
  const { user, company } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  // Auch eine Unterfähigkeit (M02b: der Auftragseingang) — sie gilt nur mit ihrem Modul bzw. Kernbereich.
  if (aktiveSchalter(company?.modules).has(id)) return <>{children}</>;

  const m = schalter(id);
  return (
    <Auskunft
      titel={`${m?.name ?? 'Dieser Bereich'} ist ausgeschaltet`}
      text={(
        <>
          Der Betrieb benutzt diesen Bereich zurzeit nicht. Vorhandene Daten bleiben
          erhalten — sie sind nur nicht erreichbar, solange das Modul aus ist.
        </>
      )}
      wege={(
        <>
          {/*
            MODULE SCHALTET NUR DIE ADMINISTRATION — so steht es im Trigger
            `firmeneinstellungen_geschuetzt`, und `/settings/module` steht nur
            ihr offen. Der Link ging bis zum Prüflauf vom 25.09.2026 (P3-19) auch
            an die Geschäftsführung und endete dort bei „Kein Zugriff".
          */}
          {isAdmin(user.role) ? (
            <Link to="/settings/module" className="link-weiter auskunft-neben">
              Unter „Module“ wieder einschalten
            </Link>
          ) : (
            <p className="auskunft-neben text-meta text-ink-muted">
              Einschalten kann das der Administrator unter „Module“.
            </p>
          )}
          {ZUR_STARTSEITE}
        </>
      )}
    />
  );
}

/**
 * Der Wächter für alles, was in der Navigation steht.
 *
 * WARUM ES DEN GIBT. Vorher stand zweimal geschrieben, wer wohin darf: als
 * `roles` in `navigation.ts` und noch einmal als `RequireRole` an der Route.
 * Zwei Listen, die dasselbe behaupten, laufen auseinander — und sie waren es
 * bereits. Die Projektleitung sah fünf Einträge, die sie nicht betreten
 * konnte: Baustellen, Einsatzplanung, Anforderungen, Benutzerverwaltung und
 * Einstellungen. Sie klickte auf einen Reiter, den ihr die App selbst
 * angeboten hatte, und bekam „Kein Zugriff". Nichts daran war ihr Fehler.
 *
 * Jetzt gibt es nur noch EINE Liste. Rolle und Modul kommen aus demselben
 * Eintrag, aus dem auch der Reiter gebaut wird — ein Reiter ins Leere ist
 * damit nicht mehr möglich, sondern müsste erst erfunden werden.
 *
 * Was das NICHT ersetzt: den Zeilenschutz. Das hier ist Bedienführung, die
 * Grenze steht in der Datenbank.
 */
export function RequireNav({ path, children }: { path: string; children: ReactNode }) {
  const { user, company } = useAuth();
  if (!user) return <Navigate to="/login" replace />;

  const item = NAV.find((i) => i.path === path);
  // Ein Pfad, den die Navigation nicht kennt, ist ein Tippfehler an der Route.
  // Ihn durchzulassen wäre die gefährlichere Antwort: dann hinge eine Ansicht
  // ganz ohne Rollenprüfung im Netz. Ein Test in tests/unit fängt den Fall
  // schon vor dem Ausliefern ab.
  if (!item) return <RequireRole roles={[]}>{children}</RequireRole>;

  // DIESELBE Frage, die auch die Navigation stellt, bevor sie einen Eintrag
  // zeigt — buchstäblich dieselbe Funktion. Stünde hier eine zweite
  // Bedingung, wären wir wieder da, wo wir hergekommen sind.
  if (canAccess(user.role, path, company?.modules, zusatzrechte(user, company))) return <>{children}</>;

  // Ab hier ist nur noch die Frage, WELCHE Auskunft die richtige ist: liegt
  // es an der Rolle oder an einer Einstellung des Betriebs? „Kein Zugriff"
  // wäre bei einem abgeschalteten Modul irreführend.
  const inhalt = <RequireRole roles={item.roles}>{children}</RequireRole>;
  return item.modul ? <RequireModul id={item.modul}>{inhalt}</RequireModul> : inhalt;
}
