import type { AngebotLink } from '@/lib/db/angebotLinks';
import { datumAT } from '@/lib/datum';

/**
 * Der Annahme-Link eines Angebots (M02a, A06) — was das Büro dazu sieht und
 * verschickt.
 */

import { ANNAHME_PFAD } from './annahmePfad';

export { ANNAHME_PFAD };

/**
 * Die Adresse für den Kunden. Der Schlüssel steht hinter `#`: das Fragment
 * schickt kein Browser an einen Server — er landet weder im Protokoll der
 * Auslieferung noch im `Referer` einer anderen Seite.
 */
export function annahmeAdresse(herkunft: string, schluessel: string): string {
  return `${herkunft.replace(/\/+$/, '')}${ANNAHME_PFAD}#${schluessel}`;
}

/**
 * Bis wann der Link gilt, wenn niemand etwas anderes einträgt: bis zur
 * Bindefrist des Angebots, höchstens ein Jahr; liegt sie schon zurück, 30
 * Tage (wie `angebot_link_erzeugen`). `heute` als `JJJJ-MM-TT` in Wien.
 */
export function vorgabeGueltigBis(validUntil: string | undefined, heute: string): string {
  if (validUntil && validUntil >= heute) {
    const spaetestens = spaetestensGueltigBis(heute);
    return validUntil < spaetestens ? validUntil : spaetestens;
  }
  return tagPlus(heute, 30);
}

/** Der späteste Tag, den das Büro wählen kann — ein Jahr ab heute. */
export function spaetestensGueltigBis(heute: string): string {
  return tagPlus(heute, 365);
}

function tagPlus(tag: string, n: number): string {
  const d = new Date(`${tag}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * „Per Mail-Programm senden“ — ein `mailto:` wie bei der Bestellung beim
 * Lieferanten. Seit F16 geht der Link auch mit dem PDF aus der App
 * („Mit PDF aus der App senden“); dieser Weg bleibt für den, der lieber aus
 * dem eigenen Postfach schreibt oder solange der Versand nicht eingerichtet
 * ist. Kurz genug für jedes Mailprogramm: der Link ist 80 Zeichen, der Text
 * eine Handvoll Zeilen.
 */
export function annahmeMail(o: {
  an?: string;
  angebotsnummer: string;
  firma: string;
  adresse: string;
  gueltigBis: string;
}): string {
  const betreff = `Angebot ${o.angebotsnummer} von ${o.firma}`;
  const text = [
    'Sehr geehrte Damen und Herren,',
    '',
    `unter diesem Link finden Sie unser Angebot ${o.angebotsnummer}. Dort können Sie es ansehen, als PDF speichern und mit Ihrer Unterschrift annehmen:`,
    '',
    o.adresse,
    '',
    `Der Link gilt bis ${datumAT(o.gueltigBis)}.`,
    '',
    'Mit freundlichen Grüßen',
    o.firma,
  ].join('\n');
  const an = (o.an ?? '').trim();
  // Das „@" bleibt lesbar: manche Mailprogramme lösen `%40` nicht auf (wie `bestellMail`).
  return `mailto:${encodeURIComponent(an).replace('%40', '@')}?subject=${encodeURIComponent(betreff)}&body=${encodeURIComponent(text)}`;
}

/** Der Zustand in Worten fürs Büro — ein Satz, der sagt, was jetzt gilt. */
export function linkZustandText(l: AngebotLink): string {
  switch (l.zustand) {
    case 'offen':
      return `Offen bis ${datumAT(l.gueltigBis)}`;
    case 'angenommen':
      return `Angenommen von ${l.angenommenName ?? ''} am ${l.angenommenAm ? zeitpunkt(l.angenommenAm) : '–'}`;
    case 'abgelehnt':
      return `Abgelehnt von ${l.abgelehntName ?? ''} am ${l.abgelehntAm ? zeitpunkt(l.abgelehntAm) : '–'}`;
    case 'widerrufen':
      return `Widerrufen${l.widerrufenVonName ? ` von ${l.widerrufenVonName}` : ''} am ${l.widerrufenAm ? zeitpunkt(l.widerrufenAm) : '–'}`;
    case 'abgelaufen':
      return `Abgelaufen am ${datumAT(l.gueltigBis)}`;
    case 'gegenstandslos':
      // A-3: der Grund, wenn er feststeht — sonst bliebe das Büro ratlos vor „gilt nicht mehr“.
      return l.fremdeBaustelle
        ? `Gilt nicht mehr — das Angebot ist der Baustelle ${l.fremdeBaustelle.nummer} von ${l.fremdeBaustelle.kunde} zugeordnet, einem anderen Kunden. Die Zuordnung im Entwurf lösen oder eine neue Fassung anlegen, dann einen neuen Link erzeugen`
        : 'Gilt nicht mehr — das Angebot ist nicht mehr versendet oder eine andere Fassung ist angenommen';
    case 'geaendert':
      return 'Gilt nicht mehr — das Angebot wurde nach dem Erzeugen geändert';
    case 'neuere_fassung':
      return `Gilt nicht mehr — es gibt die neuere Fassung ${l.neuereFassung ?? ''}; der Kunde sieht das unter dem Link`.replace(' ;', ';');
    case 'zurueckgenommen':
      // N-A-1: der Kunde liest nicht mehr „angenommen“; der Nachweis bleibt.
      return `Angenommen von ${l.angenommenName ?? ''} am ${l.angenommenAm ? zeitpunkt(l.angenommenAm) : '–'}, seit ${l.zurueckgenommenAm ? datumAT(new Date(Date.parse(l.zurueckgenommenAm)).toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' })) : '–'} zurückgenommen — der Kunde liest „Nicht mehr beauftragt“`;
    case 'vertrag_widerrufen':
      return `Vom Kunden widerrufen am ${l.vertragWiderrufenAm ? zeitpunkt(l.vertragWiderrufenAm) : '–'}${l.widerrufName ? ` (${l.widerrufName}${l.widerrufEmail ? `, ${l.widerrufEmail}` : ''})` : ''} — über „Vertrag widerrufen“ (§ 13a FAGG)`;
  }
}

/**
 * Was der Kunde zu den Rechtstexten angegeben hat (K-4) — eine Zeile für das
 * Büro. Leer bei einem Link ohne Rechtstexte oder ohne Annahme.
 */
export function rechtText(l: AngebotLink): string {
  if ((l.fassung ?? 1) < 2 || !l.angenommenAm) return '';
  const teile = [l.verbraucher ? 'Verbraucher' : 'Unternehmer'];
  if (l.rechtstexteGelesen === true) teile.push(l.mitAgb && l.verbraucher ? 'AGB und Belehrung gelesen' : l.mitAgb ? 'AGB gelesen' : 'Belehrung gelesen');
  if (l.verbraucher) {
    teile.push(l.vorzeitigVerlangt === true
      ? 'Beginn vor Fristende verlangt (§ 10 FAGG)'
      : 'kein Beginn vor Fristende verlangt');
    if (l.fristEnde) teile.push(`Rücktrittsfrist bis ${datumAT(l.fristEnde)}`);
  }
  // Ein Satz im Büro, keine Kette: vier Angaben mit Komma (Punktregel).
  return teile.join(', ');
}

/** Ob die (Eingangs-)Bestätigung hinausging — in Worten fürs Büro. */
export function bestaetigungText(stand: AngebotLink['bestaetigung'], an: string | null | undefined, was: string): string {
  if (!an) return `${was}: keine E-Mail-Adresse — bitte selbst senden`;
  if (!stand) return `${was} an ${an}: nicht hinausgegangen — Versand nicht eingerichtet oder keine Antwortadresse`;
  if (stand.zustand === 'versendet') return `${was} an ${an} versendet${stand.am ? ` am ${zeitpunkt(Date.parse(stand.am))}` : ''}`;
  if (stand.zustand === 'laeuft') return `${was} an ${an}: wird gesendet`;
  return `${was} an ${an}: nicht hinausgegangen${stand.fehler ? ` (${stand.fehler})` : ''}`;
}

/** „Vom Kunden geöffnet …“ — erstes und letztes Mal, wie oft. */
export function oeffnenText(l: AngebotLink): string {
  if (!l.geoeffnetAnzahl || !l.zuerstGeoeffnetAm) return 'Noch nicht geöffnet';
  if (l.geoeffnetAnzahl === 1) return `Geöffnet am ${zeitpunkt(l.zuerstGeoeffnetAm)}`;
  return `Geöffnet ${l.geoeffnetAnzahl}-mal, zuerst am ${zeitpunkt(l.zuerstGeoeffnetAm)}, zuletzt am ${zeitpunkt(l.zuletztGeoeffnetAm ?? l.zuerstGeoeffnetAm)}`;
}

/** Tag und Uhrzeit in Wien: „06.11.2026, 14:05“. Die Annahme ist ein Nachweis — mit Uhrzeit. */
export function zeitpunkt(ms: number): string {
  return new Date(ms).toLocaleString('de-AT', {
    timeZone: 'Europe/Vienna', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}
