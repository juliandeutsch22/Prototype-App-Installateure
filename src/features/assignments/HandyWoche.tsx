import { useMemo } from 'react';
import Button from '@/components/Button';
import Icon from '@/components/Icon';
import type { AppUser, Termin } from '@/types';
import { Warnung } from '@/components/Badge';
import { terminZeit } from '@/features/termine/terminText';
import { tagKurz, type Brett, type Gruppe, type TagStand } from './planTypen';
import type { FensterStart } from './EinsatzFenster';
import { PersonEintraege, type BaustellenInfo, type EinsatzAktionen } from './WochenEintraege';
import { NeuKnopf } from '@/components/Symbolknoepfe';
import { gleicherKunde } from './gleicherKunde';
import {
  feiertagAm,
  lieferungOhneAnnahme,
  ohneAnnahmeText,
  ruhetag,
  tagLang,
  termineText,
  terminOrtKurz,
  zelleLeer,
} from './wochenTermine';

/**
 * DIE WOCHE AM HANDY (Runde 4, Auftrag 4.7): oben die Tage Mo–So als
 * Leiste, darunter der gewählte Tag. Sieben Spalten auf 390 px wären ein
 * Guckloch; ein Tag nach dem anderen beantwortet dieselbe Frage.
 *
 * Unter dem Datum ein Punkt: Petrol, wenn Termine bestehen, Bernstein bei
 * einer Lieferung ohne Annahme. In der Liste zuerst die Termine, dann je
 * Einstufung die Personen mit denselben Blöcken wie im Raster; wer frei ist,
 * trägt „frei“ und „Einplanen“. Die Einsätze je Baustelle und alle Freien
 * stehen im Seitenfenster „Tag“ („Ganzen Tag ansehen“).
 *
 * In der Team-Woche (`lesen`) dieselbe Liste ohne Knöpfe und ohne „frei“.
 */
export default function HandyWoche({
  tage,
  heute,
  gewaehlt,
  onWahl,
  gruppen,
  brett,
  proTag,
  zuAm,
  zuFuer,
  einsaetze,
  termineAm,
  infoFuer,
  darf,
  onTag,
  onEinsatz,
  onTermin,
  onTerminNeu,
  lesen,
  ich,
  aktionen,
  abwesenheitUnklar = false,
}: {
  tage: string[];
  heute: string;
  gewaehlt: string;
  onWahl: (tag: string) => void;
  gruppen: Gruppe[];
  brett: Brett;
  proTag: Map<string, TagStand>;
  zuAm: Map<string, string>;
  zuFuer: (uid: string, tag: string) => boolean;
  einsaetze: { date: string; projectNumber: string }[];
  termineAm: (tag: string) => Termin[];
  infoFuer: (tag: string, nummer: string) => BaustellenInfo;
  darf: boolean;
  onTag: (tag: string) => void;
  onEinsatz: (start: FensterStart) => void;
  onTermin: (t: Termin) => void;
  onTerminNeu: (tag: string) => void;
  /** Team-Woche: nur zum Lesen (siehe `RasterGrund.lesen`). */
  lesen?: boolean;
  /** Wer schaut — sein Name trägt „du“. */
  ich?: string;
  /** Umplanen (E88): die Leiste am Einsatz nach langem Drücken. */
  aktionen?: EinsatzAktionen;
  /** Abwesenheiten nicht geladen: „frei“ ist keine Auskunft (V10). */
  abwesenheitUnklar?: boolean;
}) {
  const termine = termineAm(gewaehlt);
  // Nur dieser Tag ist zu sehen — nur in ihm können zwei Kacheln gleich aussehen.
  const welche = useMemo(
    () => gleicherKunde(brett, [gewaehlt], (nr) => infoFuer(gewaehlt, nr).projekt?.bezeichnung),
    [brett, gewaehlt, infoFuer],
  );
  /** Die Gruppen nur mit denen, die an diesem Tag einen Einsatz oder Termin haben. */
  const sichtbar = (gs: Gruppe[]) =>
    gs
      .map((g) => ({
        ...g,
        leute: g.leute.filter(
          (u) =>
            (brett.get(u.uid)?.get(gewaehlt)?.baustellen.length ?? 0) > 0 ||
            termine.some((t) => t.teilnehmer.includes(u.uid)),
        ),
      }))
      .filter((g) => g.leute.length > 0);
  const { datum } = tagKurz(gewaehlt);
  const feiertag = feiertagAm(gewaehlt);
  const zu = zuAm.get(gewaehlt);
  const frei = proTag.get(gewaehlt)?.frei.length ?? 0;
  // Wie im Tageskopf: „N frei“, am Betriebsurlaub mit den Ausgenommenen.
  const unklar = !lesen && abwesenheitUnklar && !feiertag && !ruhetag(gewaehlt);
  const info = lesen
    ? (feiertag ?? zu ?? (ruhetag(gewaehlt) ? 'Wochenende' : null))
    : unklar
      ? (zu ?? null)
      : (feiertag ?? (zu ? (frei > 0 ? `${zu} · ${frei} frei` : zu) : ruhetag(gewaehlt) ? 'Wochenende' : `${frei} frei`));

  return (
    // Heute gewählt: der Tag ist heute (`data-heute`) — die Einsätze bleiben helle Blätter (V10).
    <section aria-label="Wochenplan als Liste" className="handy-woche" data-heute={gewaehlt === heute ? '' : undefined}>
      <div className="tagwahl" role="group" aria-label="Tag wählen">
        {tage.map((tag) => {
          const { wochentag } = tagKurz(tag);
          const ts = termineAm(tag);
          const ohne = lesen ? 0 : ts.filter((t) => lieferungOhneAnnahme(t, einsaetze)).length;
          const an = tag === gewaehlt;
          return (
            <button
              key={tag}
              type="button"
              className={an ? 'tagwahl-tag-an' : 'tagwahl-tag'}
              aria-pressed={an}
              aria-current={tag === heute ? 'date' : undefined}
              aria-label={[tagLang(tag), ts.length ? termineText(ts.length) : null, ohne ? ohneAnnahmeText(ohne) : null]
                .filter(Boolean)
                .join(', ')}
              onClick={() => onWahl(tag)}
            >
              {/* Heute trägt das Lot (Planlinie, B4) — auch, wenn der Tag gewählt ist. */}
              {tag === heute && <span className="tag-lot" aria-hidden="true" />}
              <span className="tagwahl-wt">{wochentag.replace('.', '')}</span>
              <span className="tagwahl-nr">{new Date(`${tag}T00:00:00`).getDate()}</span>
              <span className={ohne ? 'tagwahl-punkt-achtung' : ts.length ? 'tagwahl-punkt' : 'tagwahl-ohne'} aria-hidden="true" />
            </button>
          );
        })}
      </div>

      <div className="tl-kopf">
        <div>
          {/* „heute“ zeigt das Lot im Streifen darüber (D1-P16); die Vorlesehilfe hört es hier weiter. */}
          <p className="tl-tag">
            {tagLang(gewaehlt)}
            {gewaehlt === heute && <span className="sr-only">, heute</span>}
          </p>
          {info && <p className="tl-info">{info}</p>}
          {unklar && (
            <p className="tl-info kopf-warnung">
              <Icon name="warnung" size={12} />
              frei unklar
            </p>
          )}
        </div>
        {!lesen && (
          // Normale Größe: die Woche am Handy, oft frei unter dem Tag (E72, R3).
          <Button variant="secondary" onClick={() => onTag(gewaehlt)}>
            Ganzen Tag ansehen
          </Button>
        )}
      </div>

      <div className="tl-gruppe">
        <span>{termine.length ? termineText(termine.length) : 'Keine Termine'}</span>
        {/* Wie im Kopf der Karte „Termine“ (E76): der Petrol-Kreis mit Plus. */}
        {darf && !lesen && <NeuKnopf label="Termin anlegen" onClick={() => onTerminNeu(gewaehlt)} />}
      </div>
      {termine.map((t) =>
        lesen ? (
          <div key={t.id} className="tl-termin nur-lesen">
            <span className="tl-termin-text">
              <span className="tl-termin-titel">{[terminZeit(t), t.art].filter(Boolean).join(' ')}</span>
              <span className="tl-termin-ort">{terminOrtKurz(t)}</span>
            </span>
          </div>
        ) : (
        <button key={t.id} type="button" className="tl-termin" onClick={() => onTermin(t)}>
          <span className="tl-termin-text">
            <span className="tl-termin-titel">{[terminZeit(t), t.art].filter(Boolean).join(' ')}</span>
            <span className="tl-termin-ort">{terminOrtKurz(t)}</span>
          </span>
          {lieferungOhneAnnahme(t, einsaetze) && <Warnung>niemand dort</Warnung>}
        </button>
        ),
      )}

      {/*
        AM WOCHENENDE UND FEIERTAG (Team-Woche) stehen nur, die eingeteilt
        sind: sonst trüge jeder ein „nicht eingeteilt“, das an einem freien
        Tag niemand wissen muss.
      */}
      {lesen && ruhetag(gewaehlt) && sichtbar(gruppen).length === 0 && <p className="tl-person tl-person-letzte tl-leer">Niemand eingeteilt.</p>}
      {(lesen && ruhetag(gewaehlt) ? sichtbar(gruppen) : gruppen).map((g, gi, alle) => (
        <div key={g.name}>
          {/* Die Einstufung als Achse wie im Raster (Planlinie, B5): Zahl im Achskreis, Name, Achslinie. */}
          <p className="tl-achse">
            <span className="achskreis">{g.leute.length}</span> <span>{g.name}</span>
            <span className="abschnitt-linie" aria-hidden="true" />
          </p>
          {g.leute.map((u, i) => (
            <TagesPerson
              key={u.uid}
              u={u}
              letzte={gi === alle.length - 1 && i === g.leute.length - 1}
              tag={gewaehlt}
              datum={datum}
              brett={brett}
              zu={zuFuer(u.uid, gewaehlt)}
              frei={!lesen && !!proTag.get(gewaehlt)?.freiIds.includes(u.uid)}
              unklar={unklar}
              termine={termine}
              infoFuer={infoFuer}
              welche={welche}
              darf={darf}
              lesen={lesen}
              ich={ich === u.uid}
              onEinsatz={onEinsatz}
              onTermin={onTermin}
              aktionen={lesen ? undefined : aktionen}
            />
          ))}
        </div>
      ))}
    </section>
  );
}

function TagesPerson({
  u,
  tag,
  datum,
  brett,
  zu,
  frei,
  termine,
  infoFuer,
  welche,
  darf,
  lesen,
  ich,
  onEinsatz,
  onTermin,
  letzte = false,
  aktionen,
  unklar = false,
}: {
  u: AppUser;
  aktionen?: EinsatzAktionen;
  tag: string;
  datum: string;
  brett: Brett;
  zu: boolean;
  /** Frei wie im Kopf gezählt (`proTag`). */
  frei: boolean;
  termine: Termin[];
  infoFuer: (tag: string, nummer: string) => BaustellenInfo;
  welche: ReturnType<typeof gleicherKunde>;
  darf: boolean;
  lesen?: boolean;
  ich: boolean;
  onEinsatz: (start: FensterStart) => void;
  onTermin: (t: Termin) => void;
  /** Die letzte Person des Tages: ohne Linie darunter, dort liegt die Kante des Blatts (E76). */
  letzte?: boolean;
  /** Abwesenheiten nicht geladen: statt „frei“ steht „unklar“ — einplanen geht trotzdem. */
  unklar?: boolean;
}) {
  const z = brett.get(u.uid)?.get(tag);
  const leer = zelleLeer(z, zu, termine, u.uid);
  return (
    <div className={letzte ? 'tl-person tl-person-letzte' : 'tl-person'}>
      <p className="tl-name">
        {/* Der Name ohne Kürzel-Kreis (V10). */}
        <span>
          {u.name}
          {ich && <span className="wp-name-ich"> · du</span>}
        </span>
      </p>
      <div className="tl-eintraege">
        {/* In der Team-Woche gibt es kein „frei“: eine leere Zeile sagt „nicht eingeteilt“. */}
        {lesen && leer && <p className="tl-leer">nicht eingeteilt</p>}
        {!leer && (
          <PersonEintraege
            person={u}
            tag={tag}
            datum={datum}
            zelle={z}
            zu={zu}
            termine={termine}
            infoFuer={(nr) => infoFuer(tag, nr)}
            welche={welche}
            darf={darf}
            lesen={lesen}
            onEinsatz={onEinsatz}
            onTermin={onTermin}
            aktionen={aktionen}
          />
        )}
        {/*
          WER FREI IST, wird hier gleich eingeteilt — auch mit einem Termin
          oder stundenweise weg: „frei“ heißt dasselbe wie im Kopf („N frei“).
          „frei“ ist ein Zustand wie jeder andere — ein leerer Ring und das
          Wort —, dahinter „Einplanen“. Seit 09.11.2026 trägt „Einplanen“ die
          Gestalt eines kleinen Zweitknopfs: jede Handlung ist als Knopf zu
          erkennen (Auftrag 09.11.2026, geht dem „ruhig statt Rahmenknopf“ vom
          25.10.2026 vor). Klein und rechtsbündig, damit zehn freie Leute
          untereinander ruhig bleiben; die ganze Zeile bleibt die Tastfläche.
        */}
        {frei && (
          <button
            type="button"
            className="tl-frei"
            aria-label={`${u.name} am ${datum} einteilen${unklar ? ', Abwesenheit nicht geladen' : ''}`}
            onClick={() => onEinsatz({ datum: tag, person: u.uid })}
          >
            {unklar ? (
              <span className="kopf-warnung">
                <Icon name="warnung" size={12} />
                unklar
              </span>
            ) : (
              <span className="stand stand-offen">frei</span>
            )}
            <span className="tl-frei-aktion">Einplanen</span>
          </button>
        )}
      </div>
    </div>
  );
}
