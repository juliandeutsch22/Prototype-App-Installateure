/**
 * Die Annahme eines Angebots über einen Link (M02a, A06): der Kunde öffnet
 * die Seite `/angebot/annehmen#<schlüssel>`, sie fragt hier nach dem Stand
 * des Angebots und schickt Annahme oder Ablehnung.
 *
 * OHNE ANMELDUNG — und das ist Absicht, wie beim Kalender-Abo. Der Kunde hat
 * kein Konto; der Schlüssel ist die Berechtigung. Deshalb steht in
 * `supabase/config.toml` für diese Function `verify_jwt = false`, und
 * deshalb prüft sie selbst:
 *   - die Form des Schlüssels (wie `angebot_link_erzeugen` ihn vergibt) —
 *     ein falsch geformter kommt gar nicht bis zur Datenbank,
 *   - Name, Bestätigung und Unterschrift nach `shared/angebotLink.ts`,
 *   - die Größe der Anfrage, bevor sie gelesen wird.
 * Die Datenbank kennt nur den Hashwert des Schlüssels und entscheidet bei
 * JEDER Anfrage neu, ob der Link gilt (`angebot_link_abruf`). Ein unbekannter,
 * abgelaufener, widerrufener oder sonst ungültiger Link bekommt in allen
 * Fällen dieselbe Antwort.
 *
 * DER SCHLÜSSEL KOMMT IM RUMPF, nicht in der Adresse: die Seite trägt ihn im
 * Fragment (`#…`), das der Browser nie an einen Server schickt, und hier im
 * POST-Rumpf, der in keinem Zugriffsprotokoll steht. Weder Schlüssel noch
 * Rumpf werden hier protokolliert.
 *
 * KEINE ADRESSE, KEIN GERÄT (U05): gezählt wird das Öffnen mit Zeitpunkt,
 * mehr nicht. Das Rate-Limit gilt je Link in der Datenbank; warum nicht je
 * Abrufer, steht in der Migration `20261106400000_angebot_annahme_link.sql`.
 *
 * SEIT „ANNAHME PER LINK RECHTSSICHER“ (K-4, K-8; Migration
 * `20261130080000_annahme_recht.sql`):
 *   - `annehmen` schickt E-Mail, „gelesen“ und das Verlangen nach § 10 FAGG
 *     mit (neue Überladung der Datenbank); danach geht SOFORT die Bestätigung
 *     nach § 7 Abs 3 hinaus — Text und PDF aus dem Schnappschuss, nicht aus
 *     dem Browser;
 *   - `widerrufen` ist die Rücktrittsfunktion nach § 13a, danach die
 *     Eingangsbestätigung;
 *   - `agb` gibt die Geschäftsbedingungen als PDF heraus, die beim Erzeugen
 *     des Links galten;
 *   - `bestaetigung_erneut` sendet eine gescheiterte Bestätigung noch einmal —
 *     als einzige Aktion MIT Anmeldung: die Datenbank prüft mit dem Token der
 *     Person, ob sie das darf (Führung).
 * Versand wie beim Belegversand: SMTP-Secrets der Plattform, Absender der
 * Plattform mit dem Namen des Betriebs, Antwort an den Betrieb, Protokoll und
 * Rate-Limit in `beleg_versand`. Scheitert die Mail, hat der Kunde trotzdem
 * angenommen bzw. widerrufen — das Büro sieht es am Angebot („erneut senden“).
 */
import {
  alleDienstSchluessel, dienstKopfzeilen,
} from '../_shared/dienstSchluessel.ts';
import {
  ANFRAGE_MAX_BYTES, SCHLUESSEL_FORM, ablehnungFehler, annahmeFehler, istKundenZustand,
} from '../_shared/angebotLink.ts';
import { mailFehler, mailInhalt, rechtLesen, widerrufFehler, type MailDaten } from '../_shared/annahmeRecht.ts';
import { textPdf } from '../_shared/textPdf.ts';
import { ausBase64, mimeNachricht, smtpEinstellung, smtpSenden, SmtpFehler } from '../_shared/smtp.ts';
import { mitCors } from '../_eigen/cors.ts';
import { verbinden } from '../_eigen/smtpVerbindung.ts';

const URL_BASIS = Deno.env.get('SUPABASE_URL')!;
const SCHLUESSEL = alleDienstSchluessel(Deno.env.toObject());
const DIENST = SCHLUESSEL[0] ?? null;
const alsDienst = dienstKopfzeilen(DIENST);

function antwort(inhalt: unknown, status = 200): Response {
  return new Response(JSON.stringify(inhalt), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      // Nicht in fremden Zwischenspeichern: die Antwort gehört dem, der den Schlüssel hat.
      'Cache-Control': 'private, no-store',
    },
  });
}

/** Für unbekannt, abgelaufen, widerrufen, ausgeschaltet — immer genau diese Antwort. */
const UNGUELTIG = () => antwort({ zustand: 'ungueltig' }, 404);
const NICHT_ERREICHBAR = () => antwort({ zustand: 'fehler', grund: 'Der Dienst ist gerade nicht erreichbar. Bitte später erneut versuchen.' }, 503);
const fehler = (grund: string, status = 400) => antwort({ zustand: 'fehler', grund }, status);

async function hashwert(schluessel: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(schluessel));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Den Rumpf lesen, aber höchstens `grenze` Bytes behalten. Eine Angabe in
 * `Content-Length` genügt nicht: ein gestückelter Rumpf trägt keine, und
 * erst nach dem Lesen zu messen hieße, ihn schon ganz im Speicher zu haben.
 *
 * WAS DARÜBER HINAUSGEHT, WIRD GELESEN UND VERWORFEN, nicht abgebrochen.
 * Antwortet die Function, bevor der Rumpf gelesen ist (oder bricht sie ihn
 * ab), reißt die Laufzeit die Verbindung ab — örtlich nachgestellt: „error
 * reading a body from connection“, und der Aufrufer wartete ohne Antwort
 * bis zu seiner Frist. Verworfenes kostet keinen Speicher; wie groß ein
 * Rumpf überhaupt werden darf, begrenzt die Plattform davor.
 */
async function rumpfMitGrenze(req: Request, grenze: number): Promise<string | null> {
  if (!req.body) return '';
  const leser = req.body.getReader();
  const teile: Uint8Array[] = [];
  let gelesen = 0;
  for (;;) {
    const { done, value } = await leser.read();
    if (done) break;
    gelesen += value.byteLength;
    if (gelesen <= grenze) teile.push(value);
  }
  if (gelesen > grenze) return null;
  const alles = new Uint8Array(gelesen);
  let stelle = 0;
  for (const t of teile) {
    alles.set(t, stelle);
    stelle += t.byteLength;
  }
  return new TextDecoder().decode(alles);
}

async function rpc(name: string, rumpf: unknown, kopf: Record<string, string> = alsDienst): Promise<{ ok: boolean; daten: unknown }> {
  const r = await fetch(`${URL_BASIS}/rest/v1/rpc/${name}`, {
    method: 'POST', headers: kopf, body: JSON.stringify(rumpf),
  });
  const daten = await r.json().catch(() => undefined);
  return { ok: r.ok, daten };
}

/** Eine Abweisung der Datenbank wegen der Eingabe (22023) sagt dem Kunden, was fehlt — alles andere nicht. */
function eingabeFehler(daten: unknown): string | null {
  const d = daten as { code?: string; message?: string } | null | undefined;
  return d?.code === '22023' && typeof d.message === 'string' ? d.message : null;
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const roh = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(roh), (x) => x.toString(16).padStart(2, '0')).join('');
}

type MailErgebnis = { zustand: 'versendet' | 'gescheitert' | 'nicht_eingerichtet'; grund?: string; status?: number };

/**
 * Bestätigung (`annahme`) oder Eingangsbestätigung (`widerruf`) senden — der
 * Weg des Belegversands. `kopf`: mit dem Dienstschlüssel nach einer
 * Entscheidung des Kunden, mit dem Token der Person beim erneuten Senden.
 * Wirft nie — eine gescheiterte Mail nimmt dem Kunden seine Annahme nicht.
 */
async function bestaetigen(link: string, art: 'annahme' | 'widerruf', kopf: Record<string, string> = alsDienst): Promise<MailErgebnis> {
  const { einstellung } = smtpEinstellung(Deno.env.toObject());
  if (!einstellung) return { zustand: 'nicht_eingerichtet', grund: 'Der Mailversand aus der App ist noch nicht eingerichtet.', status: 503 };
  try {
    const d = await rpc('annahme_mail_daten', { p_link: link, p_art: art }, kopf);
    if (!d.ok) return { zustand: 'gescheitert', grund: String((d.daten as { message?: string })?.message ?? 'Abgewiesen.'), status: 409 };
    const roh = d.daten as Record<string, unknown>;
    const recht = rechtLesen(roh.recht);
    if (!recht) return { zustand: 'gescheitert', grund: 'Ein Link ohne Rechtstexte bekommt keine Bestätigung.', status: 409 };
    const daten = { ...roh, recht } as unknown as MailDaten & { agbName?: string | null; agbInhalt?: string | null };
    const inhalt = mailInhalt(daten);
    const pdf = textPdf(inhalt.pdf, { fuss: inhalt.fuss, titel: inhalt.betreff });
    const v = await rpc('annahme_mail_vorbereiten', {
      p_link: link, p_art: art, p_betreff: inhalt.betreff, p_anhang_bytes: pdf.length, p_anhang_sha256: await sha256(pdf),
    }, kopf);
    const vor = v.daten as {
      id?: string; firma?: string; antwort?: string; kopie?: string | null; an?: string; dateiname?: string; message?: string; code?: string;
    } | null;
    if (!v.ok || !vor?.id || !vor.an) {
      return { zustand: 'gescheitert', grund: String(vor?.message ?? 'Abgewiesen.'), status: vor?.code === 'P0429' ? 429 : 409 };
    }
    const weitere = art === 'annahme' && daten.agbInhalt
      ? [{ name: daten.agbName ?? 'AGB.pdf', mime: 'application/pdf', inhalt: ausBase64(daten.agbInhalt) }]
      : [];
    const nachricht = mimeNachricht({
      von: { adresse: einstellung.absender, name: vor.firma },
      antwortAn: vor.antwort,
      an: [vor.an],
      betreff: inhalt.betreff,
      text: inhalt.text,
      anhang: { name: vor.dateiname ?? inhalt.dateiname, mime: 'application/pdf', inhalt: pdf },
      weitere,
      datum: new Date(),
      kennung: vor.id,
    });
    let ok = false;
    let grund = '';
    let serverAntwort = '';
    let verbindung: Awaited<ReturnType<typeof verbinden>> | null = null;
    try {
      verbindung = await verbinden(einstellung);
      serverAntwort = await smtpSenden(
        verbindung, einstellung, { von: einstellung.absender, an: [vor.an, ...(vor.kopie ? [vor.kopie] : [])] }, nachricht,
      );
      ok = true;
    } catch (f) {
      grund = f instanceof SmtpFehler ? f.message : `Verbindung: ${(f as Error).message}`;
      console.error('angebot-annahme', vor.id, grund);
    } finally {
      verbindung?.schliessen();
    }
    // „Versendet“ trägt nur der Dienstschlüssel ein — kein Konto kann das von Hand.
    await rpc('beleg_versand_festhalten', { p_id: vor.id, p_ok: ok, p_fehler: grund || null, p_server_antwort: serverAntwort || null });
    return ok ? { zustand: 'versendet' } : { zustand: 'gescheitert', grund: 'Der Mailserver hat die Bestätigung nicht angenommen.', status: 502 };
  } catch (f) {
    console.error('angebot-annahme: Bestätigung', (f as Error).message);
    return { zustand: 'gescheitert', grund: 'Die Bestätigung ließ sich nicht senden.', status: 500 };
  }
}

Deno.serve(mitCors(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') return fehler('Nur POST.', 405);
  if (!DIENST) return NICHT_ERREICHBAR();

  const roh = await rumpfMitGrenze(req, ANFRAGE_MAX_BYTES);
  if (roh === null) return fehler('Die Anfrage ist zu groß.', 413);
  let eingabe: Record<string, unknown>;
  try {
    const gelesen = JSON.parse(roh) as unknown;
    if (typeof gelesen !== 'object' || gelesen === null || Array.isArray(gelesen)) return fehler('Ungültige Anfrage.');
    eingabe = gelesen as Record<string, unknown>;
  } catch {
    return fehler('Ungültige Anfrage.');
  }

  /*
    ERNEUT SENDEN AUS DEM BÜRO — mit Anmeldung, ohne Schlüssel des Links. Die
    Datenbank prüft Rolle und Betrieb mit dem Token der Person
    (`app.annahme_mail_link`), wie `beleg-mail` es beim Belegversand tut.
  */
  if (eingabe.aktion === 'bestaetigung_erneut') {
    const kopf = req.headers.get('Authorization') ?? '';
    const token = kopf.startsWith('Bearer ') ? kopf.slice(7) : '';
    const apikey = req.headers.get('apikey') || Deno.env.get('SUPABASE_ANON_KEY') || '';
    if (!token || !apikey) return fehler('Keine Anmeldung.', 401);
    const link = typeof eingabe.link === 'string' && /^[0-9a-f-]{36}$/i.test(eingabe.link) ? eingabe.link : '';
    const art = eingabe.art === 'widerruf' ? 'widerruf' : eingabe.art === 'annahme' ? 'annahme' : null;
    if (!link || !art) return fehler('Welcher Link und welche Bestätigung, steht nicht in der Anfrage.');
    const r = await bestaetigen(link, art, { apikey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });
    if (r.zustand === 'versendet') return antwort({ zustand: 'versendet' });
    return antwort({ zustand: r.zustand, grund: r.grund }, r.status ?? 500);
  }

  const schluessel = typeof eingabe.schluessel === 'string' ? eingabe.schluessel : '';
  if (!SCHLUESSEL_FORM.test(schluessel)) return UNGUELTIG();
  const aktion = eingabe.aktion;
  if (aktion !== 'abruf' && aktion !== 'annehmen' && aktion !== 'ablehnen' && aktion !== 'widerrufen' && aktion !== 'agb') {
    return fehler('Unbekannte Aktion.');
  }

  let ergebnis: { ok: boolean; daten: unknown };
  let mail: 'annahme' | 'widerruf' | null = null;
  if (aktion === 'abruf') {
    ergebnis = await rpc('angebot_link_abruf', { p_hash: await hashwert(schluessel) });
  } else if (aktion === 'agb') {
    const a = await rpc('angebot_link_agb', { p_hash: await hashwert(schluessel) });
    if (!a.ok) return NICHT_ERREICHBAR();
    const d = a.daten as { zustand?: string; name?: string; inhalt?: string } | null;
    if (d?.zustand === 'zu_viele') {
      return antwort({ zustand: 'zu_viele', grund: 'Dieser Link wurde in der letzten Stunde zu oft aufgerufen. Bitte später erneut versuchen.' }, 429);
    }
    if (!d || d.zustand !== 'agb' || typeof d.inhalt !== 'string') return UNGUELTIG();
    return antwort({ zustand: 'agb', name: d.name, inhalt: d.inhalt });
  } else if (aktion === 'annehmen') {
    const name = typeof eingabe.name === 'string' ? eingabe.name.trim() : '';
    const unterschrift = typeof eingabe.unterschrift === 'string' ? eingabe.unterschrift : null;
    const bestaetigt = eingabe.bestaetigt === true;
    const grund = annahmeFehler({ name, bestaetigt, unterschrift });
    if (grund) return fehler(grund, 422);
    const email = typeof eingabe.email === 'string' ? eingabe.email.trim() : '';
    if (email) {
      const f = mailFehler(email);
      if (f) return fehler(f, 422);
    }
    // Ob E-Mail und „gelesen“ nötig sind, weiß nur der Schnappschuss — die Datenbank prüft es (22023 → 422).
    ergebnis = await rpc('angebot_link_annehmen', {
      p_hash: await hashwert(schluessel), p_name: name, p_unterschrift: unterschrift, p_bestaetigt: bestaetigt,
      p_email: email || null, p_gelesen: eingabe.gelesen === true, p_verlangt: eingabe.verlangt === true,
    });
    mail = 'annahme';
  } else if (aktion === 'widerrufen') {
    const name = typeof eingabe.name === 'string' ? eingabe.name.trim() : '';
    const email = typeof eingabe.email === 'string' ? eingabe.email.trim() : '';
    const grund = widerrufFehler({ name, email });
    if (grund) return fehler(grund, 422);
    ergebnis = await rpc('angebot_link_vertrag_widerrufen', { p_hash: await hashwert(schluessel), p_name: name, p_email: email });
    if (!ergebnis.ok && (ergebnis.daten as { code?: string } | null)?.code === '55000') {
      return fehler(String((ergebnis.daten as { message?: string }).message), 409);
    }
    mail = 'widerruf';
  } else {
    const name = typeof eingabe.name === 'string' ? eingabe.name.trim() : '';
    const begruendung = typeof eingabe.grund === 'string' ? eingabe.grund.trim() : '';
    const grund = ablehnungFehler({ name, grund: begruendung });
    if (grund) return fehler(grund, 422);
    ergebnis = await rpc('angebot_link_ablehnen', {
      p_hash: await hashwert(schluessel), p_name: name, p_grund: begruendung,
    });
  }

  if (!ergebnis.ok) {
    const was = eingabeFehler(ergebnis.daten);
    return was ? fehler(was, 422) : NICHT_ERREICHBAR();
  }
  const daten = ergebnis.daten as { zustand?: unknown; neu?: unknown; link_id?: unknown; email?: unknown } | null | undefined;
  if (!daten || typeof daten !== 'object') return UNGUELTIG();
  if (daten.zustand === 'zu_viele') {
    return antwort({ zustand: 'zu_viele', grund: 'Dieser Link wurde in der letzten Stunde zu oft aufgerufen. Bitte später erneut versuchen.' }, 429);
  }
  // Nur, wofür die Seite einen Text hat (A4: dazu „neuere Fassung“) — alles andere wie ungültig.
  if (!istKundenZustand(daten.zustand)) return UNGUELTIG();
  // Die Kennung des Links braucht nur die Bestätigung — dem Kunden geht sie nicht hinaus.
  const { link_id: linkId, ...fuerKunden } = daten;
  /*
    BESTÄTIGUNG SOFORT (§ 7 Abs 3, § 13a): nur bei der Anfrage, die
    entschieden hat, und nur, wenn eine Adresse da ist. Der Kunde wartet die
    Sekunden; er erfährt so gleich, ob sie hinausging.
  */
  if (mail && daten.neu === true && typeof linkId === 'string' && (mail === 'widerruf' || typeof daten.email === 'string')) {
    const r = await bestaetigen(linkId, mail);
    const feld = mail === 'widerruf' ? 'widerruf_bestaetigung' : 'bestaetigung';
    return antwort({ ...fuerKunden, [feld]: r.zustand === 'versendet' ? 'versendet' : 'gescheitert' }, 200);
  }
  return antwort(fuerKunden, 200);
}));
