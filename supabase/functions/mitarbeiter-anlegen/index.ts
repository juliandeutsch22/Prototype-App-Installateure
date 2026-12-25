/**
 * Ein Anmeldekonto für einen Mitarbeiter anlegen.
 *
 * WARUM ES DIESE FUNCTION GIBT. Die App legte Konten bis hierher mit
 * `auth.signUp` an — aus dem BROWSER, mit dem öffentlichen Schlüssel. Das
 * verlangt im Projekt den Schalter „Allow new users to sign up", und der ist
 * aus. Zu Recht: der öffentliche Schlüssel steht im ausgelieferten
 * JavaScript, und eingeschaltet könnte sich jeder, der ihn dort abliest,
 * selbst ein Konto anlegen. Ein Betrieb, dessen Anmeldung offen steht, ist
 * kein Betrieb mehr.
 *
 * Der Weg ist deshalb nicht der Schalter, sondern diese Stelle: der
 * Dienstschlüssel liegt hier und nicht im Browser, und wer anlegen darf,
 * entscheidet die Belegschaftstabelle.
 *
 * WAS SIE TUT UND WAS AUSDRÜCKLICH NICHT. Sie legt das KONTO an — mehr nicht.
 * Die Zeile in der Belegschaft schreibt weiterhin der Browser, und das ist
 * kein Rest, sondern die wichtigste Entscheidung an dieser Datei:
 *
 *   Auf `users` liegen `users_anlegen` (verlangt `app.ist_spitze()`) und der
 *   Trigger `users_adminrolle` (die Rolle Administrator vergibt nur ein
 *   Administrator). Beide lesen den Anspruch aus dem Token des Aufrufers.
 *   Schriebe diese Function die Zeile mit dem Dienstschlüssel, gälte keine
 *   der beiden Regeln mehr — aus einer Absicherung würde ein Loch, und zwar
 *   eines, das niemandem auffiele, weil alles weiter funktioniert.
 *
 * Der serverseitige Herkunftsnachweis erlaubt demselben Aufrufer die
 * Wiederaufnahme mit derselben zufälligen Vorgangskennung. Profile werden
 * weiterhin unter den Rechten des Aufrufers angelegt.
 *
 * OHNE FERNIMPORT, aus demselben Grund wie bei `betrieb-anlegen`: eine
 * Function ohne Fernimport startet auch dann, wenn die Registry gerade nicht
 * erreichbar ist.
 */
import {
  alleDienstSchluessel, dienstKopfzeilen, SCHLUESSEL_FEHLT,
} from '../_shared/dienstSchluessel.ts';
import { mitCors } from '../_eigen/cors.ts';
import { zweiterFaktorFehlt } from '../_eigen/zweiterFaktor.ts';
import { ZWEITER_FAKTOR_FEHLT } from '../_shared/zweiFaktor.ts';
import {
  benutzernameAus, benutzernameFehler, benutzernameKandidaten, benutzernameVonName, istBenutzerkonto, mailAdresseFehler,
} from '../_shared/benutzername.ts';

const URL_BASIS = Deno.env.get('SUPABASE_URL')!;
const SCHLUESSEL = alleDienstSchluessel(Deno.env.toObject());
const DIENST = SCHLUESSEL[0] ?? null;
const alsDienst = dienstKopfzeilen(DIENST);

/** Wer einen Mitarbeiter anlegen darf — dieselbe Spitze wie in `app.ist_spitze()`. */
const SPITZE = ['Geschäftsführung', 'Administrator'];

function antwort(inhalt: unknown, status = 200): Response {
  return new Response(JSON.stringify(inhalt), {
    status, headers: { 'Content-Type': 'application/json' },
  });
}

const fehler = (text: string, status: number) => antwort({ error: text }, status);

/** Die Kennung hinter einem Anmeldetoken — geprüft vom Anmeldedienst. */
async function werRuftAn(token: string): Promise<string | null> {
  const r = await fetch(`${URL_BASIS}/auth/v1/user`, {
    headers: { apikey: DIENST ?? '', Authorization: `Bearer ${token}` },
  });
  if (!r.ok) return null;
  const nutzer = await r.json();
  return typeof nutzer?.id === 'string' ? nutzer.id : null;
}

Deno.serve(mitCors(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return fehler('Nur POST.', 405);
  if (!DIENST) return fehler(SCHLUESSEL_FEHLT, 503);

  const kopf = req.headers.get('Authorization') ?? '';
  const token = kopf.startsWith('Bearer ') ? kopf.slice(7) : '';
  const aufrufer = token ? await werRuftAn(token) : null;
  if (!aufrufer) return fehler('Keine Anmeldung.', 401);
  // Runde 3, H1: wer einen zweiten Faktor braucht, kommt ohne ihn auch hier nicht weiter.
  if (await zweiterFaktorFehlt(URL_BASIS, alsDienst, aufrufer, token)) return fehler(ZWEITER_FAKTOR_FEHLT, 403);

  /*
    DIE TABELLE ENTSCHEIDET, NICHT DAS TOKEN — dieselbe Überlegung wie in
    `betrieb-anlegen`. Im Token steht die Rolle, gesetzt von einem Trigger;
    ein bereits ausgestelltes Token trägt sie aber bis zu einer Stunde
    weiter. Wer heute früh zurückgestuft oder deaktiviert wurde, legte sonst
    noch bis Mittag Konten an.
  */
  const wer = await fetch(
    `${URL_BASIS}/rest/v1/users?id=eq.${aufrufer}&select=role,active,company_id`,
    { headers: alsDienst },
  );
  const zeilen = wer.ok ? await wer.json() : [];
  const ich = Array.isArray(zeilen) ? zeilen[0] : null;

  if (!ich || ich.active === false) return fehler('Kein aktives Konto.', 403);
  if (!SPITZE.includes(String(ich.role))) {
    return fehler('Mitarbeiter anlegen darf nur die Geschäftsführung oder die Administration.', 403);
  }

  let eingabe: { email?: unknown; passwort?: unknown; vorgang?: unknown; name?: unknown };
  try {
    eingabe = await req.json();
  } catch {
    return fehler('Die Anfrage enthält keine lesbaren Daten.', 400);
  }

  const email = String(eingabe?.email ?? '').trim().toLowerCase();
  const passwort = String(eingabe?.passwort ?? '');
  if (!email.includes('@')) return fehler('Die E-Mail-Adresse fehlt oder ist unbrauchbar.', 400);
  const mailFalsch = mailAdresseFehler(email);
  if (mailFalsch) return fehler(mailFalsch, 400);
  /*
    EIN BENUTZERNAME KOMMT ALS KUNSTADRESSE AN (`shared/benutzername.ts`).
    Hier wird er noch einmal nach denselben Regeln geprüft wie im Browser —
    wer die Function direkt ruft, soll keinen Namen durchbringen, den die
    Anmeldemaske nie wieder trifft.
  */
  const benutzername = benutzernameAus(email);
  if (istBenutzerkonto(email)) {
    const warum = benutzernameFehler(benutzername ?? '');
    if (warum) return fehler(warum, 400);
  }
  if (passwort.length < 8) return fehler('Das Anfangspasswort ist zu kurz.', 400);

  const vorgang = typeof eingabe.vorgang === 'string' ? eingabe.vorgang : null;
  if (vorgang && !/^[0-9a-f-]{36}$/i.test(vorgang)) return fehler('Unbrauchbare Vorgangskennung.', 400);
  async function wiederaufnahme(): Promise<{ uid: string; startpasswort_unbekannt?: boolean } | null> {
    if (!vorgang) return null;
    const r = await fetch(`${URL_BASIS}/rest/v1/rpc/konto_anlage_finden`, {
      method: 'POST', headers: alsDienst,
      body: JSON.stringify({ p_email: email, p_vorgang: vorgang, p_aufrufer: aufrufer, p_betrieb: ich.company_id }),
    });
    if (!r.ok) { await r.body?.cancel(); throw new Error('Die Wiederaufnahme konnte nicht geprüft werden.'); }
    const uid = await r.json() as string | null;
    if (uid) return { uid };
    const offen = await fetch(`${URL_BASIS}/rest/v1/rpc/konto_anlage_offen`, {
      method: 'POST', headers: alsDienst,
      body: JSON.stringify({ p_email: email, p_aufrufer: aufrufer, p_betrieb: ich.company_id }),
    });
    if (!offen.ok) { await offen.body?.cancel(); throw new Error('Die offene Anlage konnte nicht geprüft werden.'); }
    const angefangen = await offen.json() as string | null;
    // Kein Passwortwechsel während der Wiederaufnahme: parallele Versuche
    // könnten sonst widersprüchliche Zugangsdaten anzeigen. Nach dem Profil
    // führt die Oberfläche zur bereits vorhandenen Startpasswort-Vergabe.
    return angefangen ? { uid: angefangen, startpasswort_unbekannt: true } : null;
  }
  try {
    const vorhanden = await wiederaufnahme();
    if (vorhanden) return antwort(vorhanden);
  } catch { return fehler('Die Mitarbeiteranlage konnte nicht geprüft werden. Bitte erneut versuchen.', 503); }

  /*
    `email_confirm: true` — DIE ADRESSE GILT ALS BESTÄTIGT.

    Im Projekt steht „Confirm email" an, und das soll so bleiben: wer sich
    selbst anmeldet, bestätigt seine Adresse. Hier legt aber die
    Geschäftsführung das Konto für einen Mitarbeiter an, den sie kennt.
    Ohne diese Zeile käme er bis zu seinem Klick in einer Mail nicht hinein —
    und die Willkommensmail, die gleich darauf folgt, ist ohnehin der Weg zu
    seinem eigenen Passwort.
  */
  const kontoAntwort = await fetch(`${URL_BASIS}/auth/v1/admin/users`, {
    method: 'POST',
    headers: alsDienst,
    /*
      `startpasswort` — DAS ANFANGSPASSWORT IST NUR ZUM ERSTEN ANMELDEN.
      Die App fragt danach sofort nach einem eigenen (`App.tsx`). Ohne die
      Marke bliebe das Passwort, das das Büro kennt, für immer in Gebrauch —
      bei einem Benutzernamen-Konto ist es ja der einzige Weg hinein.
      In `user_metadata`, weil der Mitarbeiter sie beim Setzen seines
      Passworts selbst löschen muss; eine Sicherheitsgrenze ist sie nicht.
    */
    body: JSON.stringify({
      email, password: passwort, email_confirm: true,
      user_metadata: { startpasswort: true },
      ...(vorgang ? { app_metadata: { anlage_vorgang: vorgang, anlage_aufrufer: aufrufer, anlage_betrieb: ich.company_id } } : {}),
    }),
  });
  const konto = await kontoAntwort.json();

  if (!kontoAntwort.ok || typeof konto?.id !== 'string') {
    try {
      const vorhanden = await wiederaufnahme();
      if (vorhanden) return antwort(vorhanden);
    } catch { return fehler('Die Wiederaufnahme konnte nicht geprüft werden. Bitte erneut versuchen.', 503); }
    const text = String(konto?.msg ?? konto?.message ?? konto?.error_description ?? '');
    const schonDa = kontoAntwort.status === 422 || /already|registered|exists/i.test(text);
    /*
      DER NÄCHSTE SCHRITT (S-8): ein freier Benutzername, aus dem gewünschten
      oder aus dem Namen der Person. Ein Zusatz — bleibt er aus, steht
      dieselbe Meldung wie bisher da.
    */
    let vorschlag: string | null = null;
    const basis = benutzername ?? benutzernameVonName(String(eingabe.name ?? '').slice(0, 200));
    if (schonDa && basis) {
      const frei = await fetch(`${URL_BASIS}/rest/v1/rpc/benutzername_frei`, {
        method: 'POST', headers: alsDienst, body: JSON.stringify({ p_kandidaten: benutzernameKandidaten(basis) }),
      }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (typeof frei === 'string') vorschlag = frei;
    }
    const meldung =
      schonDa
        /*
          ALLGEMEIN GEHALTEN (Testbericht 30.09.2026, G12): die Meldung sagt
          nicht, dass es den Namen oder die Adresse schon gibt — auch nicht,
          ob in diesem oder einem anderen Betrieb. Vergeben lässt er sich
          trotzdem nicht; das ist alles, was die Maske wissen muss.
        */
        ? (benutzername
          ? `Den Benutzernamen „${benutzername}“ kann Senklot nicht vergeben — bitte einen anderen wählen.`
          : `Mit ${email} lässt sich kein Konto anlegen — bitte eine andere Adresse verwenden.`)
        : (text || 'Das Konto ließ sich nicht anlegen.');
    return antwort({ error: meldung, ...(vorschlag ? { vorschlag } : {}) }, schonDa ? 409 : 500);
  }

  return antwort({ uid: konto.id });
}));
