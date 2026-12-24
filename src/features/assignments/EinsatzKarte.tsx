import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Nummer } from '@/components/Angaben';
import Icon from '@/components/Icon';
import KnopfLink from '@/components/KnopfLink';
import { Stempel } from '@/components/Planlinie';
import { mapsUrl, telefonAnzeige, telUrl } from '@/lib/kontakt';
import { calcWorkMin, fmtDauer } from '@/lib/time';
import type { EinsatzMaterial, RuestPosition } from '@/types';
import { NachrichtZurBaustelle, type EinsatzWege } from './Einsatzaktionen';
import RuestlisteAbhaken from './RuestlisteAbhaken';

export interface ZuletztGebucht {
  startTime: string;
  endTime: string;
  breakDuration: number;
}

/** Was man über einen Einsatz weiß — aus der Startseite und aus dem Einsatzplan gleich. */
export interface EinsatzDaten {
  name: string;
  projectNumber: string;
  /** Mit der Kennung: „Nachricht“ in den Thread der Baustelle. */
  projectId?: string;
  /** Der Tag des Einsatzes — Schein und Rüstliste gehören zu ihm. */
  datum: string;
  zeit?: string | null;
  asHelper: boolean;
  aufgabe?: string;
  adresse?: string | null;
  telefon?: string | null;
  kontaktName?: string | null;
  material?: { positionen: RuestPosition[]; geladen: NonNullable<EinsatzMaterial['geladen']>; eingeteilt?: string[] };
  /** Aus dem Vorrat am Gerät (P-8): die Rüstliste ist zum Lesen da, der Haken bräuchte die Datenbank. */
  ohneNetz?: boolean;
}

/** Was die Seite an jedem Einsatz anbietet — Modul an, Rolle darf. */
export interface EinsatzAngebot {
  zeit: boolean;
  /** Mit Start/Stopp ist am Handy der Timer der Weg zur Zeit (D7, E90). */
  zeitNurBreit?: boolean;
  schein: boolean;
  wege?: EinsatzWege;
}

/**
 * EIN EINSATZ, WIE MAN IHN VOR ORT BRAUCHT (V11) — auf der Startseite und in
 * „Mein Einsatzplan“ dieselbe Karte: wohin, was, womit, und dann der Schein.
 *
 * EINE HAUPTAKTION. Bis V11 standen Zeit, Schein, Anfordern und Nachricht
 * gleich laut nebeneinander (E72); mit bis zu fünf Knöpfen sagte die Karte
 * nicht, was als Nächstes kommt. Gefüllt ist jetzt nur der Schein — und nur
 * an dem Einsatz, der gerade läuft (`haupt`): ein aufgeklappter zweiter
 * trägt ihn als Kontur, sonst stünden zwei gefüllte untereinander. Zeit,
 * Anfordern und Nachricht stehen ruhig darunter, jeder mit einem Tipp.
 *
 * ADRESSE UND NUMMER STEHEN IM KNOPF: man liest, wohin er führt, und trifft
 * ihn mit Handschuhen.
 */
export default function EinsatzKarte({ e, angebot, zuletzt, gross = false, haupt = false, ohneName = false, marken, zusatz, anhang }: {
  e: EinsatzDaten;
  angebot: EinsatzAngebot;
  zuletzt?: ZuletztGebucht | null;
  gross?: boolean;
  haupt?: boolean;
  /** Der Name steht schon in der aufgeklappten Zeile darüber. */
  ohneName?: boolean;
  /** Helfer, Heute, Einstufung — hinter Nummer und Uhrzeit. */
  marken?: ReactNode;
  /** Zwischen Name und Aufgabe: Haus und Top (M02c). */
  zusatz?: ReactNode;
  /** Unter dem Material: Pläne und Dokumente. */
  anhang?: ReactNode;
}) {
  return (
    <>
      <div className={`start-einsatz ${gross ? 'start-einsatz-erster' : ''}`}>
        {!ohneName && (
          // `start-einsatz-name`: lange Namen trennen mit Strich (R10).
          <p className={`start-einsatz-name kein-trennen font-semibold text-ink-deep ${gross ? 'start-einsatz-titel' : ''}`}>{e.name}</p>
        )}
        <p className="einsatz-angaben">
          <Stempel>{e.projectNumber}</Stempel>{' '}
          {e.zeit && <><Nummer>{e.zeit}</Nummer>{' '}</>}
          {marken}
        </p>
        {zusatz}
        {/* Die Notiz des Büros: was heute zu tun ist. */}
        {e.aufgabe && <p className="start-einsatz-aufgabe"><b>Aufgabe:</b> {e.aufgabe}</p>}
        <EinsatzZiele adresse={e.adresse} telefon={e.telefon} name={e.kontaktName} />
        {!!e.material?.positionen.length && (
          <RuestlisteAbhaken date={e.datum} projectNumber={e.projectNumber} positionen={e.material.positionen} geladen={e.material.geladen} eingeteilt={e.material.eingeteilt} ohneNetz={e.ohneNetz} />
        )}
        {anhang}
        {angebot.schein && (
          <KnopfLink
            variant={haupt ? 'primary' : 'secondary'}
            to={`/worksheet?projekt=${encodeURIComponent(e.projectNumber)}&datum=${e.datum}`}
            className="einsatz-schein"
          >
            Schein schreiben
          </KnopfLink>
        )}
      </div>
      <EinsatzNebenwege e={e} angebot={angebot} zuletzt={zuletzt} />
    </>
  );
}

function EinsatzZiele({ adresse, telefon, name }: { adresse?: string | null; telefon?: string | null; name?: string | null }) {
  if (!adresse?.trim() && !telefon?.trim()) return null;
  return (
    <div className="einsatz-ziele">
      {adresse?.trim() && (
        <a href={mapsUrl(adresse)} target="_blank" rel="noopener noreferrer" className="einsatz-ziel">
          <Icon name="pin" size={16} aria-hidden />
          <span className="min-w-0">
            <span className="block">Route</span>{' '}
            <span className="einsatz-ziel-wohin">{adresse}</span>
            <span className="sr-only"> — in Google Maps öffnen</span>
          </span>
        </a>
      )}
      {telefon?.trim() && (
        <a href={telUrl(telefon)} className="einsatz-ziel">
          <Icon name="phone" size={16} aria-hidden />
          <span className="min-w-0">
            <span className="block">Anrufen</span>{' '}
            <span className="einsatz-ziel-wohin nr">{telefonAnzeige(telefon)}</span>
            {/* Wen man erreicht, hört auch der Vorleser (U3). */}
            <span className="sr-only">{` — ${name?.trim() || 'Kunde'}`}</span>
          </span>
        </a>
      )}
    </div>
  );
}

/**
 * ZEIT, ANFORDERN, NACHRICHT — die ruhige Leiste unter der Karte.
 *
 * „WIE ZULETZT BUCHEN“ BUCHT NICHT. Er öffnet die Zeiterfassung mit der
 * Baustelle von heute und den Zeiten der letzten Buchung; gespeichert wird
 * dort. Anfahrt, Fahrzeug und Zuschläge kennt nur der Monteur — ein
 * automatisch angelegter Eintrag sähe vollständig aus und wäre es nicht.
 * Am Handy steht nur, von wann bis wann: Pause und Summe zeigt das Formular.
 */
function EinsatzNebenwege({ e, angebot: { zeit, zeitNurBreit = false, wege }, zuletzt }: {
  e: EinsatzDaten;
  angebot: EinsatzAngebot;
  zuletzt?: ZuletztGebucht | null;
}) {
  const nb = zeitNurBreit ? 'max-md:hidden' : '';
  const material = !!wege?.material;
  const nachricht = !!wege?.nachricht && !!e.projectId;
  const stand = { projectNumber: e.projectNumber, asHelper: e.asHelper };
  const zeitInLeiste = zeit && !zuletzt;
  return (
    <>
      {zeit && zuletzt && (
        <Link to="/time" state={{ ...stand, ...zuletzt }} className={`einsatz-zuletzt ${nb}`}>
          <span className="einsatz-zuletzt-wort"><Icon name="clock" size={16} aria-hidden />Wie zuletzt buchen</span>{' '}
          <span className="einsatz-zuletzt-zeit">
            <Nummer>{zuletzt.startTime}–{zuletzt.endTime}</Nummer>
            {' '}
            <span className="max-md:sr-only">{zuletzt.breakDuration} min Pause</span>{' '}
            <span className="max-md:sr-only"><Nummer>{fmtDauer(calcWorkMin({ ...zuletzt, status: 'Anwesend' }))}</Nummer></span>
          </span>
        </Link>
      )}
      {(zeitInLeiste || material || nachricht) && (
        <div className={`einsatz-wegeleiste einsatz-wegeleiste-karte ${!material && !nachricht ? nb : ''}`}>
          {zeitInLeiste && (
            <Link to="/time" state={stand} className={`einsatz-weg ${nb}`}><Icon name="clock" size={16} aria-hidden />Zeit erfassen</Link>
          )}
          {material && (
            <Link to={`/material?projekt=${encodeURIComponent(e.projectNumber)}`} className="einsatz-weg" aria-label="Material anfordern">
              <Icon name="package" size={16} aria-hidden />
              Anfordern
            </Link>
          )}
          {nachricht && <NachrichtZurBaustelle projectId={e.projectId!} className="einsatz-weg" leiste />}
        </div>
      )}
    </>
  );
}

/**
 * JEDER WEITERE EINSATZ IST EINE ZEILE (V11): Beginn, Name, Ort. Ein Tipp
 * klappt die ganze Karte an Ort und Stelle auf. Vorher stand jeder voll
 * ausgebaut da, und mit drei Einsätzen war die Seite vier Bildschirme lang.
 */
export function EinsatzKlappzeile({ e, children }: { e: EinsatzDaten; children: ReactNode }) {
  const [offen, setOffen] = useState(false);
  const id = useId();
  const beginn = e.zeit?.replace(/^ab /, '').split('–')[0];
  return (
    <div>
      <button type="button" className="einsatz-klappzeile" aria-expanded={offen} aria-controls={offen ? id : undefined} onClick={() => setOffen((o) => !o)}>
        {/* Ohne Uhrzeit gilt der ganze Tag (`einsatzZeit`). */}
        <span className="einsatz-klappzeit">{beginn ? <Nummer>{beginn}</Nummer> : 'ganztags'}</span>{' '}
        <span className="min-w-0 flex-1">
          <span className="start-einsatz-name kein-trennen block text-ink-deep">{e.name}</span>{' '}
          {(e.asHelper || e.adresse) && (
            <span className="einsatz-klappzeile-ort">{[e.asHelper && 'Helfer', e.adresse?.trim()].filter(Boolean).join(', ')}</span>
          )}
        </span>
        <Icon name="chevron" size={16} className={`shrink-0 text-ink-placeholder transition-transform ${offen ? 'rotate-180' : ''}`} />
      </button>
      {offen && <div id={id} className="einsatz-klappinhalt">{children}</div>}
    </div>
  );
}
