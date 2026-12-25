/**
 * Die öffentliche Seite des Annahme-Links (M02a) spricht mit der Edge
 * Function `angebot-annahme` — ohne Anmeldung, ohne den Client der App.
 *
 * WARUM NICHT `supabaseClient().functions.invoke`. Der Kunde hat kein Konto;
 * der Client der App würde beim Erzeugen nach einer Sitzung in der Adresse
 * suchen und eine vorhandene Sitzung (das Büro, das den Link selbst
 * ausprobiert) mitschicken. Beides braucht die Function nicht, und eine
 * Anmeldung im Kopf sähe aus, als hinge die Antwort an ihr. Ein schlichtes
 * `fetch` an dieselbe Adresse, die die App ohnehin anspricht
 * (`VITE_SUPABASE_URL`), passt zur Inhaltsregel (`connect-src`).
 *
 * Der Schlüssel geht im Rumpf, nie in der Adresse: so steht er in keinem
 * Zugriffsprotokoll.
 */
import type { InvoiceDiscount, Quote } from '@/types';
import type { AusstellerAngaben } from '@/lib/aussteller';
import { rechtLesen, type Recht } from '@shared/annahmeRecht';
import { ausBase64 } from '@shared/smtp';

/** Der Stand, den der Kunde sieht — so, wie `app.angebot_link_schnappschuss` ihn festhält. */
export interface AnnahmeStand {
  angebot: Quote;
  kunde: { name?: string; address?: string; vatId?: string } | null;
  aussteller: AusstellerAngaben;
  /**
   * Die Rechtstexte (K-4) — ab `fassung: 2`. Ein alter Link hat keine und
   * zeigt sich wie bisher: ohne Kästchen, ohne E-Mail, ohne Widerruf.
   */
  recht: Recht | null;
}

/** Was der Kunde sieht, nachdem er (oder jemand) entschieden hat. */
export type EntschiedenerZustand = 'angenommen' | 'abgelehnt' | 'zurueckgenommen' | 'vertrag_widerrufen';

export type AnnahmeAntwort =
  | {
      zustand: 'offen' | EntschiedenerZustand;
      /** Letzter gültiger Tag, `JJJJ-MM-TT`. */
      gueltigBis: string;
      stand: AnnahmeStand;
      /** Prüfsumme des Stands (SHA-256, hex). */
      pruefsumme: string;
      /** Bei einer Entscheidung: wann (ISO) und von wem — bei Rücknahme und Widerruf die Annahme. */
      entschiedenAm?: string;
      name?: string;
      /** Bei Annahme und Ablehnung: diese Anfrage hat entschieden (nicht eine frühere). */
      neu?: boolean;
      /** Die E-Mail aus der Annahme (Bestätigung, § 7 Abs 3 FAGG). */
      email?: string;
      /** Bis wann (`JJJJ-MM-TT`) der Kunde über diese Seite widerrufen kann — nur solange es geht. */
      widerrufBis?: string;
      /** Ist die Bestätigung beim Mailserver angekommen? */
      bestaetigung?: 'laeuft' | 'versendet' | 'gescheitert';
      /** Nach „Annahme zurücknehmen“: wann (ISO). Der Grund steht nie hier. */
      zurueckgenommenAm?: string;
      /** Nach einem Widerruf über die Seite. */
      widerrufenAm?: string;
      widerrufName?: string;
      widerrufEmail?: string;
      widerrufBestaetigung?: 'laeuft' | 'versendet' | 'gescheitert';
    }
  /**
   * A4: das Büro hat nach diesem Link eine neuere Fassung erstellt — der Link
   * gilt nicht mehr. Nur Firma und Nummer, nicht der überholte Inhalt.
   */
  | { zustand: 'neuere_fassung'; firma: string; angebot: string }
  | { zustand: 'ungueltig' }
  | { zustand: 'zu_viele'; grund: string }
  | { zustand: 'fehler'; grund: string };

export type AnnahmeAnfrage =
  | { aktion: 'abruf'; schluessel: string }
  | {
      aktion: 'annehmen'; schluessel: string; name: string; bestaetigt: boolean; unterschrift: string;
      /** Nur bei einem Stand mit Rechtstexten — ein alter Link schickt genau, was er immer schickte. */
      email?: string; gelesen?: boolean; verlangt?: boolean;
    }
  | { aktion: 'ablehnen'; schluessel: string; name: string; grund: string }
  /** § 13a FAGG: „Widerruf bestätigen“. */
  | { aktion: 'widerrufen'; schluessel: string; name: string; email: string };

const zahl = (w: unknown): number => (typeof w === 'number' && Number.isFinite(w) ? w : Number(w ?? 0) || 0);
const text = (w: unknown): string | undefined => (typeof w === 'string' && w !== '' ? w : undefined);

/**
 * Den Stand aus der Antwort lesen — und nur, was wirklich darin steht. Was
 * fehlt oder eine andere Form hat, wirft: eine halbe Seite, auf der der
 * Kunde etwas verbindlich annimmt, ist schlimmer als eine Fehlermeldung.
 */
export function standLesen(roh: unknown): AnnahmeStand {
  const s = roh as Record<string, unknown> | null;
  const a = s?.angebot as Record<string, unknown> | undefined;
  if (!a || typeof a.quoteNumber !== 'string' || !Array.isArray(a.positions)) {
    throw new Error('Der Stand des Angebots ist unvollständig.');
  }
  const rabatt = a.discount as Record<string, unknown> | null | undefined;
  const discount: InvoiceDiscount | null = rabatt && (rabatt.mode === 'percent' || rabatt.mode === 'amount')
    ? { mode: rabatt.mode, value: zahl(rabatt.value), ...(text(rabatt.label) ? { label: text(rabatt.label) } : {}) }
    : null;
  const positions: Quote['positions'] = (a.positions as Record<string, unknown>[]).map((p) => {
    const pos: Quote['positions'][number] = {
      label: String(p.label ?? ''),
      qty: zahl(p.qty),
      unit: String(p.unit ?? ''),
      unitPrice: zahl(p.unitPrice),
      netto: zahl(p.netto),
    };
    // Wie die Datenschicht: nur, was von der gewöhnlichen Position abweicht (M18).
    if (p.art === 'titel' || p.art === 'text') pos.art = p.art;
    if (p.rabattProzent != null) pos.rabattProzent = zahl(p.rabattProzent);
    return pos;
  });
  const angebot: Quote = {
    id: '',
    companyId: '',
    status: 'Versendet',
    kalkulierteStunden: 0,
    quoteNumber: a.quoteNumber,
    quoteDate: String(a.quoteDate ?? ''),
    validUntil: String(a.validUntil ?? ''),
    customerName: String(a.customerName ?? ''),
    ...(text(a.address) ? { address: text(a.address) } : {}),
    ...(text(a.notes) ? { notes: text(a.notes) } : {}),
    ...(text(a.bedingungen) ? { bedingungen: text(a.bedingungen) } : {}),
    vatRate: zahl(a.vatRate),
    discount,
    discountAmount: zahl(a.discountAmount),
    subtotalNetto: zahl(a.subtotalNetto),
    totalNetto: zahl(a.totalNetto),
    totalVat: zahl(a.totalVat),
    totalBrutto: zahl(a.totalBrutto),
    positions,
  };
  const k = s?.kunde as Record<string, unknown> | null | undefined;
  const kunde = k ? { name: text(k.name), address: text(k.address), vatId: text(k.vatId) } : null;
  const aussteller = (s?.aussteller && typeof s.aussteller === 'object' ? s.aussteller : {}) as AusstellerAngaben;
  const recht = Number(s?.fassung ?? 1) >= 2 ? rechtLesen(s?.recht) : null;
  return { angebot, kunde, aussteller, recht };
}

function adresseDerFunction(): string {
  const basis = String(import.meta.env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  return `${basis}/functions/v1/angebot-annahme`;
}

const mailStand = (w: unknown) => (w === 'laeuft' || w === 'versendet' || w === 'gescheitert' ? w : undefined);

/** Eine Anfrage an die Function — der Abruf beim Öffnen, Annahme und Ablehnung. */
export async function annahmeAnfrage(anfrage: AnnahmeAnfrage): Promise<AnnahmeAntwort> {
  const frist = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(30_000)
    : undefined;
  const r = await fetch(adresseDerFunction(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(anfrage),
    signal: frist,
  });
  const d = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  if (r.status === 404) return { zustand: 'ungueltig' };
  if (r.status === 429) return { zustand: 'zu_viele', grund: String(d?.grund ?? 'Bitte später erneut versuchen.') };
  if (r.status === 400 || r.status === 413 || r.status === 422) {
    return { zustand: 'fehler', grund: String(d?.grund ?? 'Die Angaben sind unvollständig.') };
  }
  if (!r.ok || !d) throw new Error(String(d?.grund ?? 'Der Dienst ist gerade nicht erreichbar.'));
  const zustand = d.zustand;
  if (zustand === 'neuere_fassung') {
    return { zustand, firma: String(d.firma ?? ''), angebot: String(d.angebot ?? '') };
  }
  if (zustand !== 'offen' && zustand !== 'angenommen' && zustand !== 'abgelehnt'
      && zustand !== 'zurueckgenommen' && zustand !== 'vertrag_widerrufen') return { zustand: 'ungueltig' };
  const t = (w: unknown) => (typeof w === 'string' && w ? w : undefined);
  const bestaetigung = mailStand(d.bestaetigung);
  const widerrufBestaetigung = mailStand(d.widerruf_bestaetigung);
  return {
    zustand,
    gueltigBis: String(d.gueltig_bis ?? ''),
    stand: standLesen(d.schnappschuss),
    pruefsumme: String(d.pruefsumme ?? ''),
    ...(typeof d.entschieden_am === 'string' ? { entschiedenAm: d.entschieden_am } : {}),
    ...(typeof d.name === 'string' ? { name: d.name } : {}),
    ...(typeof d.neu === 'boolean' ? { neu: d.neu } : {}),
    ...(t(d.email) ? { email: t(d.email) } : {}),
    ...(t(d.widerruf_bis) ? { widerrufBis: t(d.widerruf_bis) } : {}),
    ...(bestaetigung ? { bestaetigung } : {}),
    ...(t(d.zurueckgenommen_am) ? { zurueckgenommenAm: t(d.zurueckgenommen_am) } : {}),
    ...(t(d.widerrufen_am) ? { widerrufenAm: t(d.widerrufen_am) } : {}),
    ...(t(d.widerruf_name) ? { widerrufName: t(d.widerruf_name) } : {}),
    ...(t(d.widerruf_email) ? { widerrufEmail: t(d.widerruf_email) } : {}),
    ...(widerrufBestaetigung ? { widerrufBestaetigung } : {}),
  };
}

/**
 * Die Geschäftsbedingungen als PDF, wie sie beim Erzeugen des Links galten —
 * mit dem Schlüssel, über dieselbe Function. `null`, wenn es keine gibt.
 */
export async function annahmeAgb(schluessel: string): Promise<{ name: string; pdf: Uint8Array<ArrayBuffer> } | null> {
  const r = await fetch(adresseDerFunction(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ aktion: 'agb', schluessel }),
  });
  const d = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  if (r.status === 404) return null;
  if (!r.ok || !d || typeof d.inhalt !== 'string') throw new Error(String(d?.grund ?? 'Die Geschäftsbedingungen ließen sich nicht laden.'));
  return { name: String(d.name ?? 'AGB.pdf'), pdf: ausBase64(d.inhalt) };
}
