import { useSearchParams } from 'react-router-dom';
import Card from '@/components/Card';
import { Warnung } from '@/components/Badge';
import { List, ListRow } from '@/components/ListRow';
import type { AktenTerminStand } from '@/components/AktenTerminVorschau';
import { cent, euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import { localDateStr } from '@/lib/time';
import { istUeberfaellig, mahnbar, offenerRest } from '@/features/invoices/zahlstand';
import { artName } from '@/features/termine/terminText';
import type { BaustellenDokument, Invoice, Quote, Termin } from '@/types';
import type { WithId } from '@/lib/db/core';
import type { Materialstand } from '@/lib/db/projects';
import type { EinsatzLage, Laden } from './AkteUeberblick';
import type { AktenScheineStand } from './BaustellenScheine';
import { nachTag } from './akteEinsatztage';

/**
 * DIE BEREICHE DER AKTE AM HANDY (V11, zweite Runde): je Bereich eine Zeile
 * mit seiner Zahl und dem, was gerade zählt. Vorher standen dort sieben
 * Blätter untereinander, die meisten mit einem Titel und „noch keiner“ —
 * bis zu den Scheinen rollte man vier Bildschirme.
 *
 * EIN LEERER BEREICH IST EINE RUHIGE ZEILE MIT SEINER AKTION statt einer Null.
 * Gerechnet und geladen wird nichts Neues: `null` heißt „lädt“, `'fehler'`
 * „nicht geladen“ — das ist nie dasselbe wie „keiner“ (B1, E84).
 */
interface Zeile { unter: React.ReactNode; anzahl?: number | string; to?: string; onOeffnen?: () => void; aktion?: string }

const LAEDT = 'wird geladen …';
const FEHLT = 'nicht geladen';

/** Der nächste Termin, der noch nicht vorbei ist — dieselbe Regel wie `AktenTerminVorschau`. */
function naechsterTermin(termine: Termin[], jetzt: Date): Termin | undefined {
  const heute = localDateStr(jetzt);
  const uhrzeit = `${String(jetzt.getHours()).padStart(2, '0')}:${String(jetzt.getMinutes()).padStart(2, '0')}`;
  return termine
    .filter((t) => t.datum > heute || (t.datum === heute && (!t.zeitBis || t.zeitBis.slice(0, 5) > uhrzeit)))
    .sort((a, b) => a.datum.localeCompare(b.datum) || (a.zeitVon ?? '').localeCompare(b.zeitVon ?? ''))[0];
}

const hin = (id: string) => () => document.getElementById(id)?.scrollIntoView?.({ block: 'start' });

export default function AkteSprung({ scheine, offeneScheine, scheineJeSeite, plaene, planung, material, angebote, angeboteGrenze, rechnungen, namen, wege }: {
  /** `undefined`: diese Rolle oder dieser Betrieb hat den Bereich nicht — dann fehlt die Zeile. */
  scheine?: AktenScheineStand;
  offeneScheine: number | null;
  scheineJeSeite: number;
  plaene: Laden<WithId<BaustellenDokument>[]>;
  planung?: { einsaetze: Laden<EinsatzLage>; termine: AktenTerminStand };
  material?: Laden<Materialstand>;
  angebote?: Laden<WithId<Quote>[]>;
  angeboteGrenze: number;
  rechnungen?: Laden<WithId<Invoice>[]>;
  namen: (uid: string) => string | undefined;
  /** Die Aktion eines leeren Bereichs — nur, was die Rolle dort darf. */
  wege: { schein?: string; plan?: boolean; einsatz?: () => void; angebot?: string; rechnung?: string; anforderungen: string };
}) {
  const [adresse] = useSearchParams();
  const jetzt = new Date();
  const heute = localDateStr(jetzt);
  const bereich = (id: string) => {
    const neu = new URLSearchParams(adresse);
    neu.set('bereich', id);
    return `?${neu}`;
  };
  /** Bis zur Grenze geladen heißt „mindestens so viele“, nicht „genau“. */
  const zahl = (n: number, grenze: number) => (n > 0 && n % grenze === 0 ? `${n}+` : n);

  const zeilen: Record<string, Zeile | null> = {
    Scheine: scheine ? ((): Zeile => {
      const to = bereich('dokumente');
      if (scheine.fehler) return { unter: FEHLT, to };
      if (scheine.scheine === null) return { unter: LAEDT, to };
      const [juengster] = scheine.scheine;
      if (!juengster) return { unter: 'noch keiner', to: wege.schein ?? to, aktion: wege.schein && 'Schreiben' };
      return { anzahl: zahl(scheine.scheine.length, scheineJeSeite), to, unter: offeneScheine ? `${offeneScheine} noch zu verrechnen` : `zuletzt ${datumAT(juengster.datum)}` };
    })() : null,
    'Pläne und Dokumente': ((): Zeile => {
      const to = bereich('plaene');
      if (plaene === 'fehler') return { unter: FEHLT, to };
      if (plaene === null) return { unter: LAEDT, to };
      if (plaene.length === 0) return { unter: 'noch keine', to, aktion: wege.plan ? 'Hinzufügen' : undefined };
      const zuletzt = Math.max(...plaene.map((p) => p.createdAt ?? 0));
      return { anzahl: plaene.length, to, unter: zuletzt > 0 ? `zuletzt ${datumAT(localDateStr(new Date(zuletzt)))}` : 'für Büro und Monteure' };
    })(),
    'Einsätze und Termine': planung ? ((): Zeile => {
      const to = bereich('planung');
      const { einsaetze, termine } = planung;
      if (einsaetze === 'fehler' || termine.fehler) return { unter: FEHLT, to };
      if (einsaetze === null || termine.termine === null) return { unter: LAEDT, to };
      const [einsatz] = nachTag(einsaetze.kommend, namen);
      const termin = naechsterTermin(termine.termine, jetzt);
      const [zuletzt] = nachTag(einsaetze.vorher, namen);
      const tag = (iso: string) => (iso === heute ? 'heute' : datumAT(iso));
      if (!einsatz && !termin) {
        return zuletzt
          ? { unter: `nichts geplant, zuletzt ${datumAT(zuletzt.datum)}`, to }
          : wege.einsatz ? { unter: 'noch nichts geplant', onOeffnen: wege.einsatz, aktion: 'Planen' } : { unter: 'noch nichts geplant', to };
      }
      return {
        to,
        unter: <>
          {einsatz && <span className="block">{[`Einsatz ${tag(einsatz.datum)}`, ...einsatz.leute].join(', ')}</span>}
          {termin && <span className="block">{artName(termin.art)} {tag(termin.datum)}</span>}
        </>,
      };
    })() : null,
    Material: material !== undefined ? ((): Zeile => {
      if (material === 'fehler') return { unter: FEHLT, onOeffnen: hin('b-material') };
      if (material === null) return { unter: LAEDT, to: wege.anforderungen };
      if (materialLeer(material)) return { unter: 'nichts angefordert oder verbaut', to: wege.anforderungen };
      const teile = [
        material.angefordert > 0 && `${material.angefordert} offen`,
        material.abholbereit > 0 && `${material.abholbereit} abholbereit`,
      ].filter(Boolean);
      return { onOeffnen: hin('b-material'), unter: teile.length ? teile.join(', ') : material.abgeholt > 0 ? `${material.abgeholt} abgeholt` : 'laut Scheinen verbaut' };
    })() : null,
    Angebote: angebote !== undefined ? ((): Zeile => {
      if (angebote === 'fehler') return { unter: FEHLT, onOeffnen: hin('b-angebote') };
      if (angebote === null) return { unter: LAEDT, onOeffnen: hin('b-angebote') };
      // Ohne Aktion führt eine leere Zeile nirgendhin — dann ist sie nur die Auskunft.
      if (angebote.length === 0) return { unter: 'keines', to: wege.angebot, aktion: wege.angebot && 'Nachtrag anlegen' };
      const beim = angebote.filter((q) => q.status === 'Versendet').length;
      const arbeit = angebote.filter((q) => q.status === 'Entwurf').length;
      return {
        anzahl: zahl(angebote.length, angeboteGrenze), onOeffnen: hin('b-angebote'),
        unter: beim === 1 ? '1 wartet auf Antwort' : beim > 1 ? `${beim} warten auf Antwort`
          : arbeit > 0 ? `${arbeit} in Arbeit`
          : angebote.some((q) => q.status === 'Angenommen') ? 'angenommen' : 'keines angenommen',
      };
    })() : null,
    Rechnungen: rechnungen !== undefined ? ((): Zeile => {
      const onOeffnen = hin('b-rechnungen');
      if (rechnungen === 'fehler') return { unter: FEHLT, onOeffnen };
      if (rechnungen === null) return { unter: LAEDT, onOeffnen };
      const gueltig = rechnungen.filter((r) => r.paymentStatus !== 'Storniert');
      if (gueltig.length === 0) return { unter: 'noch keine', to: wege.rechnung, aktion: wege.rechnung && 'Stellen' };
      const spaet = cent(gueltig.reduce((s, r) => s + (istUeberfaellig(r, heute) ? mahnbar(r, heute).rest : 0), 0));
      const offen = cent(gueltig.reduce((s, r) => s + offenerRest(r), 0));
      return {
        anzahl: gueltig.length, onOeffnen,
        unter: spaet > 0 ? <Warnung stufe="dringend">{euro(spaet)} überfällig</Warnung> : offen > 0 ? `${euro(offen)} offen` : 'nichts offen',
      };
    })() : null,
  };

  return (
    <Card buendig className="akte-sprung">
      <List>
        {Object.entries(zeilen).map(([name, z]) => z && (
          <ListRow
            key={name}
            title={name}
            subtitle={z.unter}
            to={z.to}
            onOeffnen={z.to ? undefined : z.onOeffnen}
            wert={z.aktion ? <span className="akte-sprung-aktion">{z.aktion}</span> : z.anzahl}
            pfeil={!!(z.to || z.onOeffnen)}
          />
        ))}
      </List>
    </Card>
  );
}

/** Nichts angefordert, nichts geholt, nichts verbaut. */
// eslint-disable-next-line react-refresh/only-export-components
export function materialLeer(m: Materialstand): boolean {
  return m.angefordert + m.abholbereit + m.abgeholt + m.zurueck + m.scheineMitMaterial === 0;
}
