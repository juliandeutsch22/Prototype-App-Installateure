import { Fragment, useMemo } from 'react';
import type { AppUser, Assignment, Project, Termin } from '@/types';
import { EmptyState } from '@/components/States';
import { tagKurz, type Brett, type Gruppe } from './planTypen';
import type { FensterStart } from './EinsatzFenster';
import { GruppenKopf } from './PlanRaster';
import { useSpaltenrast } from './spaltenrast';
import { PersonEintraege, TerminEintrag, type BaustellenInfo, type EinsatzAktionen } from './WochenEintraege';
import Icon from '@/components/Icon';
import type { MaterialLage } from './materialDeckung';
import { einsatzZeit, zeitJePerson } from './einsatzZeit';
import { gleicherKunde } from './gleicherKunde';
import { rasterTasten } from './rasterTasten';
import {
  feiertagAm,
  lieferungOhneAnnahme,
  ohneAnnahmeText,
  ortAus,
  personKurz,
  ruhetag,
  tagLang,
  termineText,
  zelleLeer,
} from './wochenTermine';

/*
  DAS RASTER DER EINSATZPLANUNG am Tablet und Schreibtisch (Runde 4,
  Auftrag 4.2 bis 4.5): Personen × Tage oder Baustellen × Tage. Am Handy
  steht statt dessen die Tageswahl mit der Tagesliste (`HandyWoche`).

  DIE BREITE TEILEN DIE SPALTEN SELBST (`table-layout: fixed`, Spalten aus
  `<colgroup>`): die Namensspalte fest, Samstag, Sonntag und Feiertag schmal,
  solange dort nichts steht, die übrigen Tage teilen den Rest gleich. Wie
  viele Tage breit sind, entscheidet die Mindestbreite des Rasters
  (`wp-raster-N`, N breite Tage) — wird es enger, rollt das Raster in sich,
  nie die Seite. Kopfzeile und Namensspalte stehen dabei fest.
*/

/** Die gemeinsamen Angaben beider Sichten. */
interface RasterGrund {
  tage: string[];
  heute: string;
  /** Der Tag aus der Adresse (`?tag=`), sein Kopf trägt einen Ring. */
  markiert: string | null;
  /** Samstag, Sonntag, Feiertag ohne Einsatz und Termin. */
  schmal: Set<string>;
  freiJeTag: Map<string, number>;
  zuAm: Map<string, string>;
  einsaetze: Assignment[];
  termineAm: (tag: string) => Termin[];
  /** Darf Termine schreiben — sonst heißt es „Termin ansehen“. */
  darf: boolean;
  /** Das Seitenfenster „Tag“. */
  onTag: (tag: string) => void;
  onEinsatz: (start: FensterStart) => void;
  onTermin: (t: Termin) => void;
  /**
   * DIE TEAM-WOCHE DER MONTEURE (10.10.2026): dasselbe Raster, nur zum
   * Lesen — keine Knöpfe, kein „frei“, keine „Lieferung ohne Annahme“. Das
   * sind Fragen der Planung, nicht des Teams.
   */
  lesen?: boolean;
  /** Wer schaut — seine Zeile trägt „du“, damit er sich findet. */
  ich?: string;
  /**
   * Eingeteilt, aber nicht (mehr) einplanbar (`useWochenDaten`): ihre
   * Einsätze lassen sich öffnen, eine leere Zelle plant sie nicht ein.
   */
  nichtEinplanbar?: ReadonlySet<string>;
  /** Die Materialbereitschaft eines Einsatzes (M04b) — in der Sicht „Baustellen“. */
  materialFuer?: (tag: string, nummer: string) => MaterialLage | undefined;
  /** Umplanen (E88): Leiste und Ziehen am Einsatz, Ablegen in die Zellen — nur für die Führung im eigenen Betrieb. */
  aktionen?: EinsatzAktionen;
  /**
   * Abwesenheiten oder Betriebsurlaub nicht geladen (V10): „N frei“ wäre
   * dann eine falsche Auskunft — der Kopf sagt „frei unklar“.
   */
  abwesenheitUnklar?: boolean;
}

/**
 * Die Klasse einer Zelle: heute, Wochenende/Feiertag/Betriebsurlaub, schmal.
 * Heute trägt die Linie des Lots auch, wenn der Tag schmal ist — sonst
 * bräche sie an einem leeren Samstag ab.
 */
function zellenKlasse(tag: string, g: RasterGrund): string {
  if (g.schmal.has(tag)) return tag === g.heute ? 'wp-zelle-schmal-heute' : 'wp-zelle-schmal';
  if (tag === g.heute) return 'wp-zelle-heute';
  return ruhetag(tag) || g.zuAm.has(tag) ? 'wp-zelle-ruhe' : 'wp-zelle';
}

/**
 * EIN TAB-HALT JE ZEILE (D4-C2), wie im Monatsraster: heute, sonst der erste
 * Tag. Vorher war jede Zelle einer — bei zwölf Personen 84 Mal Tab bis unter
 * den Plan. Zu den übrigen Tagen führen die Pfeiltasten (`rasterTasten`).
 */
const tabTag = (g: RasterGrund) => (g.tage.includes(g.heute) ? g.heute : g.tage[0]);

/** Spalten und Mindestbreite — beides aus der Zahl der breiten Tage. */
function Spalten({ g }: { g: RasterGrund }) {
  return (
    <colgroup>
      <col className="wp-spalte-name" />
      {g.tage.map((tag) => (
        <col key={tag} className={g.schmal.has(tag) ? 'wp-spalte-schmal' : 'wp-spalte-tag'} />
      ))}
    </colgroup>
  );
}

/**
 * DER TAGESKOPF (Auftrag 4.3): Tag, „N frei“ bzw. Feiertag, „Lieferung ohne
 * Annahme“ in Bernstein, „N Termine“. Ein Klick öffnet das Seitenfenster
 * „Tag“ — vorher sprang er nach „Tag planen“; das steht jetzt dort unten.
 */
function TagesKopf({ ecke, g }: { ecke: string; g: RasterGrund }) {
  return (
    <thead>
      <tr>
        {/* Die Ecke ist so breit wie die feste Namensspalte und so hoch wie der feste Kopf: dort beginnt der Rand, an dem das Ziehen mitrollt (E96). */}
        <th className="wp-ecke" data-rollecke="">
          <span className="section-label">{ecke}</span>
        </th>
        {g.tage.map((tag) => {
          const { wochentag, datum } = tagKurz(tag);
          const feiertag = feiertagAm(tag);
          const zu = g.zuAm.get(tag);
          const frei = g.freiJeTag.get(tag) ?? 0;
          const termine = g.termineAm(tag);
          const ohneAnnahme = g.lesen ? 0 : termine.filter((t) => lieferungOhneAnnahme(t, g.einsaetze)).length;
          /*
            Die Zahl, wegen der es dieses Brett gibt — an Wochenende und
            Feiertag nicht: dort ist niemand „frei“, sondern keiner im Dienst
            (Prüflauf 24.09.2026, D15). Mit Ausgenommenen ist auch am
            Betriebsurlaub jemand frei — dann steht beides da.
          */
          // Ohne Abwesenheiten keine Zahl: sie sähe aus wie freie Kapazität (V10, Auftrag 11.2).
          const unklar = !g.lesen && !!g.abwesenheitUnklar && !feiertag && !ruhetag(tag);
          const info = g.lesen
            ? (feiertag ?? zu ?? null)
            : unklar
              ? (zu ?? null)
              : (feiertag ?? (zu ? (frei > 0 ? `${zu} · ${frei} frei` : zu) : ruhetag(tag) ? null : `${frei} frei`));
          const schmal = g.schmal.has(tag);
          const klasse =
            tag === g.markiert
              ? 'wp-kopf-markiert'
              : schmal
                ? tag === g.heute
                  ? 'wp-kopf-schmal-heute'
                  : 'wp-kopf-schmal'
                : tag === g.heute
                  ? 'wp-kopf-heute'
                  : ruhetag(tag) || zu
                    ? 'wp-kopf-ruhe'
                    : 'wp-kopf';
          /* Das Senkblei des Lots (Planlinie, B4) — auch am markierten Tag, wenn er heute ist. */
          const lot = tag === g.heute ? <span className="spalten-lot" aria-hidden="true" /> : null;
          const vorlesen = [
            info,
            unklar ? 'frei unklar, Abwesenheiten nicht geladen' : null,
            ohneAnnahme > 0 ? ohneAnnahmeText(ohneAnnahme) : null,
            termine.length > 0 ? termineText(termine.length) : null,
          ].filter(Boolean);
          if (g.lesen) {
            return (
              <th key={tag} className={klasse} aria-current={tag === g.heute ? 'date' : undefined}>
                {lot}
                <span
                  className={`${schmal ? 'wp-kopf-knopf-schmal' : 'wp-kopf-knopf'} nur-lesen`}
                  title={schmal ? (feiertag ?? undefined) : undefined}
                >
                  {schmal ? (
                    <>
                      <span className="kopf-tag">{wochentag.replace('.', '')}</span>
                      <span className="kopf-info">{datum.slice(0, 3)}</span>
                    </>
                  ) : (
                    <>
                      <span className="kopf-tag">
                        {wochentag.replace('.', '')} {datum}
                      </span>
                      {info && <span className="kopf-info">{info}</span>}
                      {/* Ohne Knopf nicht unterstrichen — sonst sähe es aus wie ein Verweis. */}
                      {termine.length > 0 && <span className="kopf-info">{termineText(termine.length)}</span>}
                    </>
                  )}
                </span>
              </th>
            );
          }
          return (
            <th key={tag} className={klasse} aria-current={tag === g.heute ? 'date' : undefined}>
              {lot}
              <button
                type="button"
                className={schmal ? 'wp-kopf-knopf-schmal' : 'wp-kopf-knopf'}
                onClick={() => g.onTag(tag)}
                title={schmal ? (feiertag ?? undefined) : undefined}
                aria-label={`${tagLang(tag)}${vorlesen.length ? `: ${vorlesen.join(', ')}` : ''} – ganzen Tag ansehen`}
              >
                {schmal ? (
                  // Schmal: nur „Sa“ und „10.“, der Feiertag im `title`.
                  <>
                    <span className="kopf-tag">{wochentag.replace('.', '')}</span>
                    <span className="kopf-info">{datum.slice(0, 3)}</span>
                  </>
                ) : (
                  <>
                    <span className="kopf-tag">
                      {wochentag.replace('.', '')} {datum}
                    </span>
                    {info && <span className="kopf-info">{info}</span>}
                    {unklar && (
                      <span className="kopf-warnung">
                        <Icon name="warnung" size={12} />
                        frei unklar
                      </span>
                    )}
                    {ohneAnnahme > 0 && (
                      <span className="kopf-warnung">
                        <Icon name="warnung" size={12} />
                        {ohneAnnahmeText(ohneAnnahme)}
                      </span>
                    )}
                    {termine.length > 0 && <span className="kopf-termine">{termineText(termine.length)}</span>}
                  </>
                )}
              </button>
            </th>
          );
        })}
      </tr>
    </thead>
  );
}

/**
 * Wie viele Tage breit sind — daran hängt die Mindestbreite. Die Klassen
 * stehen ausgeschrieben da: Tailwind behält nur Bausteine, deren Namen es im
 * Quelltext findet.
 */
const RASTER = ['wp-raster-0', 'wp-raster-1', 'wp-raster-2', 'wp-raster-3', 'wp-raster-4', 'wp-raster-5', 'wp-raster-6', 'wp-raster-7'];
const rasterKlasse = (g: RasterGrund) => RASTER[Math.max(0, Math.min(7, g.tage.length - g.schmal.size))];

/*
  DAS RASTER DER PLANUNGSFLÄCHE ist seit E32 das Raster der ganzen
  Arbeitsfläche: die Zellen sind durchsichtig, Kopf und Namensspalte
  decken als Bänder, weil sie beim Rollen stehen bleiben. Ein eigenes,
  feineres Raster in der Tabelle traf das der Seite an keiner Kante.
*/
const tabellenKlasse = (g: RasterGrund) => rasterKlasse(g);

/** Samstag und Sonntag bleiben schmal, auch wenn die übrigen Tage wachsen. */
const istSchmal = (kopf: HTMLElement) => !!kopf.querySelector('.wp-kopf-knopf-schmal');

/**
 * HEUTE ROLLT INS BILD (V10, 13.11.2026): am Tablet sind die Tage breit
 * genug für einen Kunden, dafür passt nicht die ganze Woche. Beim Öffnen
 * und nach dem Blättern steht heute — bzw. der aus dem Monat markierte
 * Tag — als erster Tag neben der Namensspalte, gegen Ende der Woche nach
 * einem ganzen Tag davor (`spaltenrast.ts`); der Rest rollt seitlich. Wo
 * die Woche ganz passt (Schreibtisch), geschieht nichts.
 */
function useHeuteImBild({ heute, tage, markiert, schmal }: Pick<RasterGrund, 'heute' | 'tage' | 'markiert' | 'schmal'>) {
  return useSpaltenrast<HTMLDivElement>([heute, markiert ?? '', ...tage].join('|'), tage.filter((t) => schmal.has(t)).join('|'), {
    flaeche: 'table',
    ecke: '.wp-ecke',
    tage: 'thead th:not(.wp-ecke)',
    // Der aus dem Monat markierte Tag geht vor — dorthin wollte man.
    ziele: ['.wp-kopf-markiert', '[aria-current="date"]'],
    fest: istSchmal,
    // Breiter als 15 rem liest sich ein Tag nicht besser, und es stünden nur noch zwei da.
    hoechstens: 240,
  });
}

/**
 * PERSONEN × TAGE. Eine leere Zelle ist leer; ein Klick darauf öffnet
 * „Einsatz planen“ mit Tag und Person (am Schreibtisch zeigt das
 * Darüberfahren „+ Einsatz planen“). Der Knopf liegt unter den Einträgen
 * über die ganze Zelle — so plant auch ein Klick neben einen Einsatz oder auf
 * einen grauen Block, und mit der Tastatur ist jede Zelle erreichbar.
 */
export function PersonenWoche({
  g,
  gruppen,
  zu,
  onGruppe,
  brett,
  zuFuer,
  infoFuer,
}: {
  g: RasterGrund;
  gruppen: Gruppe[];
  /** Eingeklappte Gruppen. */
  zu: Set<string>;
  onGruppe: (name: string) => void;
  brett: Brett;
  zuFuer: (uid: string, tag: string) => boolean;
  infoFuer: (tag: string, nummer: string) => BaustellenInfo;
}) {
  const mitKoepfen = gruppen.length > 1;
  const huelle = useHeuteImBild(g);
  const welche = useMemo(
    () => gleicherKunde(brett, g.tage, (nr) => infoFuer(g.tage[0], nr).projekt?.bezeichnung),
    [brett, g.tage, infoFuer],
  );
  return (
    <div ref={huelle} data-mitrollen="" className={g.aktionen ? 'wp-huelle wp-huelle-planen' : 'wp-huelle'} role="region" aria-label="Wochenplan seitlich und nach unten scrollen" tabIndex={0}>
      <table aria-label="Wochenplan als Tabelle" className={tabellenKlasse(g)}>
        <Spalten g={g} />
        <TagesKopf ecke="Mitarbeiter" g={g} />
        <tbody onKeyDown={g.lesen ? undefined : rasterTasten}>
          {gruppen.map((gr) => {
            const offen = !zu.has(gr.name);
            return (
              <Fragment key={gr.name}>
                {mitKoepfen && (
                  <GruppenKopf gruppe={gr} spalten={g.tage.length + 1} offen={offen} onUmschalten={() => onGruppe(gr.name)} />
                )}
                {(offen || !mitKoepfen) &&
                  gr.leute.map((u) => (
                    <tr key={u.uid}>
                      <th scope="row" className="wp-name">
                        {/* Der Name ohne Kürzel-Kreis (V10): Personen stehen in der Planung ohne Begleitzeichen. */}
                        <span className="wp-name-zeile">
                          <span>
                            {u.name}
                            {g.ich === u.uid && <span className="wp-name-ich"> · du</span>}
                          </span>
                        </span>
                      </th>
                      {g.tage.map((tag) => (
                        <PersonenZelle key={tag} u={u} tag={tag} g={g} brett={brett} zuFuer={zuFuer} infoFuer={infoFuer} welche={welche} />
                      ))}
                    </tr>
                  ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PersonenZelle({
  u,
  tag,
  g,
  brett,
  zuFuer,
  infoFuer,
  welche,
}: {
  u: AppUser;
  welche: ReturnType<typeof gleicherKunde>;
  tag: string;
  g: RasterGrund;
  brett: Brett;
  zuFuer: (uid: string, tag: string) => boolean;
  infoFuer: (tag: string, nummer: string) => BaustellenInfo;
}) {
  const z = brett.get(u.uid)?.get(tag);
  const { datum } = tagKurz(tag);
  const zu = zuFuer(u.uid, tag);
  const termine = g.termineAm(tag);
  const leer = zelleLeer(z, zu, termine, u.uid);
  const schmal = g.schmal.has(tag);
  const zustand = z?.imUrlaub
    ? z.baustellen.length > 0
      ? 'eingeteilt, fehlt'
      : (z.abwesendText ?? 'abwesend')
    : zu && !z?.baustellen.length
      ? 'Betriebsurlaub'
      : z?.baustellen.length
        ? 'eingeteilt'
        : ruhetag(tag)
          ? (feiertagAm(tag) ?? 'Wochenende')
          : g.abwesenheitUnklar
            ? 'Abwesenheit nicht geladen'
            : 'frei';
  /*
    Ohne Knopf „Einsatz planen“: in der Team-Woche gar keiner; bei jemandem,
    der nicht mehr einplanbar ist, nur der in der leeren Zelle — seine
    vorhandenen Einsätze lassen sich weiter öffnen und umplanen.
  */
  if (g.lesen || g.nichtEinplanbar?.has(u.uid)) {
    return (
      <td className={zellenKlasse(tag, g)}>
        {/* Leer heißt leer; die Vorlesehilfe sagt es (in der Team-Woche gibt es kein „frei“). */}
        {leer && <span className="sr-only">{zustandLesen(zustand)}</span>}
        {!leer && !schmal && (
          <div className="zelle-inhalt">
            <PersonEintraege
              person={u}
              tag={tag}
              datum={datum}
              zelle={z}
              zu={zu}
              termine={termine}
              infoFuer={(nr) => infoFuer(tag, nr)}
              welche={welche}
              darf={g.lesen ? false : g.darf}
              lesen={!!g.lesen}
              onEinsatz={g.onEinsatz}
              onTermin={g.onTermin}
              aktionen={g.lesen ? undefined : g.aktionen}
            />
          </div>
        )}
      </td>
    );
  }
  /*
    ABLEGEN (E88): eine Zelle einer einplanbaren Person nimmt einen gezogenen
    Einsatz oder eine Baustelle aus „Noch einzuplanen“ an — auch die schmale
    eines leeren Samstags (Notdienst).
  */
  const ziel = g.aktionen ? { 'data-ziel-tag': tag, 'data-ziel-person': u.uid } : {};
  return (
    <td className={zellenKlasse(tag, g)} {...ziel}>
      <button
        type="button"
        className="zelle-planen"
        tabIndex={tag === tabTag(g) ? 0 : -1}
        onClick={() => g.onEinsatz({ datum: tag, person: u.uid })}
        aria-label={`${u.name}, ${tagLang(tag)}: ${zustand} – Einsatz planen`}
      >
        {/* Ein leises Plus statt der Schrift (E88): die Lücke fällt auf, das Zeichen nicht. */}
        {leer && !schmal && (
          <span className="zelle-plus" aria-hidden="true">
            <Icon name="plus" size={16} />
          </span>
        )}
      </button>
      {/* Schmal steht nichts in der Zelle — der Tag ist leer, sonst wäre er breit. */}
      {!leer && !schmal && (
        <div className="zelle-inhalt">
          <PersonEintraege
            person={u}
            tag={tag}
            datum={datum}
            zelle={z}
            zu={zu}
            termine={termine}
            infoFuer={(nr) => infoFuer(tag, nr)}
            welche={welche}
            darf={g.darf}
            onEinsatz={g.onEinsatz}
            onTermin={g.onTermin}
            aktionen={g.aktionen}
          />
        </div>
      )}
    </td>
  );
}

/** In der Team-Woche gibt es kein „frei“ — eine leere Zelle heißt dort „nicht eingeteilt“. */
const zustandLesen = (zustand: string) => (zustand === 'frei' ? 'nicht eingeteilt' : zustand);

/**
 * BAUSTELLEN × TAGE (Auftrag 4.5): die Baustellen mit einem Einsatz oder
 * einem Termin in dieser Woche. Je Tag ein Block mit den Eingeteilten in
 * Kurzform und der Zeit — fehlt jemand, Bernstein —, dazu die Termine der
 * Baustelle. Ein leerer Tag plant genau diese Baustelle ein.
 */
export function BaustellenWoche({
  g,
  staff,
  brett,
  projects,
  termine,
}: {
  g: RasterGrund;
  staff: AppUser[];
  brett: Brett;
  projects: Project[];
  termine: Termin[];
}) {
  const zeilen = new Map<string, string>();
  for (const a of g.einsaetze) {
    if (!g.tage.includes(a.date)) continue;
    zeilen.set(a.projectNumber, projects.find((p) => p.projectNumber === a.projectNumber)?.customerName ?? a.projectNumber);
  }
  for (const t of termine) {
    if (!t.projectNumber || zeilen.has(t.projectNumber)) continue;
    zeilen.set(t.projectNumber, projects.find((p) => p.projectNumber === t.projectNumber)?.customerName ?? t.ortName ?? t.projectNumber);
  }
  const sortiert = [...zeilen.entries()].sort((a, b) => a[1].localeCompare(b[1], 'de'));
  const nameVon = (uid: string, ersatz: string | undefined) => staff.find((u) => u.uid === uid)?.name ?? ersatz ?? 'Mitarbeiter';
  const huelle = useHeuteImBild(g);

  return (
    <div ref={huelle} data-mitrollen="" className="wp-huelle" role="region" aria-label="Baustellenplan seitlich und nach unten scrollen" tabIndex={0}>
      <table aria-label="Wochenplan nach Baustellen" className={tabellenKlasse(g)}>
        <Spalten g={g} />
        <TagesKopf ecke="Baustelle" g={g} />
        <tbody onKeyDown={g.lesen ? undefined : rasterTasten}>
          {sortiert.map(([nummer, name]) => {
            const p = projects.find((x) => x.projectNumber === nummer);
            const ort = ortAus(p?.address);
            return (
              <tr key={nummer}>
                <th scope="row" className="wp-name">
                  <span className="wp-name-titel">{name}</span>
                  {/* Die Nummer in Mono, der Ort in Schrift (Planlinie, B10). */}
                  <span className="wp-name-info">
                    <span className="mono">{nummer}</span>
                    {ort ? ` · ${ort}` : ''}
                  </span>
                </th>
                {g.tage.map((tag) => {
                  const { datum } = tagKurz(tag);
                  const hier = g.einsaetze.filter((a) => a.date === tag && a.projectNumber === nummer);
                  const termineHier = g.termineAm(tag).filter((t) => t.projectNumber === nummer);
                  const schmal = g.schmal.has(tag);
                  const weg = (uid: string) => !!brett.get(uid)?.get(tag)?.imUrlaub;
                  const fehlen = hier.filter((a) => weg(a.userId));
                  // Wer da ist, mit seiner Uhrzeit; sind sie verschieden, steht sie je Person (P-11).
                  const zeiten = hier
                    .filter((a) => !weg(a.userId))
                    .map((a) => ({ name: personKurz(nameVon(a.userId, a.userName)), zeit: einsatzZeit(a) }));
                  const jePerson = zeitJePerson(zeiten);
                  const material = hier.length > 0 ? g.materialFuer?.(tag, nummer) : undefined;
                  const volleNamen = hier.map((a) => {
                    const n = nameVon(a.userId, a.userName);
                    const grund = brett.get(a.userId)?.get(tag)?.abwesendText;
                    if (weg(a.userId)) return `${n} fehlt${grund && grund !== 'abwesend' ? ` (${grund})` : ''}`;
                    return `${a.asHelper ? `${n} (Helfer)` : n}${jePerson ? ` ${einsatzZeit(a) ?? 'ganztags'}` : ''}`;
                  });
                  return (
                    <td key={tag} className={zellenKlasse(tag, g)}>
                      <button
                        type="button"
                        className="zelle-planen"
                        tabIndex={tag === tabTag(g) ? 0 : -1}
                        onClick={() => g.onEinsatz({ datum: tag, projectNumber: nummer })}
                        aria-label={`${name} (${nummer}) am ${datum} einplanen`}
                      >
                        {hier.length === 0 && termineHier.length === 0 && !schmal && (
                          <span className="zelle-plus">+ Einsatz planen</span>
                        )}
                      </button>
                      {!schmal && (hier.length > 0 || termineHier.length > 0) && (
                        <div className="zelle-inhalt">
                          {hier.length > 0 && (
                            <button
                              type="button"
                              className={fehlen.length > 0 ? 'eintrag-konflikt' : 'eintrag'}
                              onClick={() => g.onEinsatz({ datum: tag, projectNumber: nummer })}
                              title={[volleNamen.join(', '), material?.text].filter(Boolean).join(' · ')}
                              aria-label={`${name} (${nummer}) am ${datum} bearbeiten – ${volleNamen.join(', ')}${material ? `, ${material.text}` : ''}`}
                            >
                              {jePerson ? (
                                jePerson.map((l, i) => (
                                  <span key={i} className="e-titel">
                                    {l.name} <span className="e-zeit">{l.zeit ?? 'ganztags'}</span>
                                  </span>
                                ))
                              ) : (
                                <span className="e-titel">
                                  {hier.map((a) => personKurz(nameVon(a.userId, a.userName))).join(', ')}
                                </span>
                              )}
                              {fehlen.length > 0 ? (
                                // Wer fehlt, steht als Text mit Warnzeichen da (V10), nicht als Bernsteinkante.
                                <span className="e-zeile e-konflikt">
                                  <Icon name="warnung" size={12} />
                                  {`${fehlen.map((a) => personKurz(nameVon(a.userId, a.userName))).join(', ')} fehlt`}
                                </span>
                              ) : !jePerson && (
                                <span className="e-zeile">{zeiten[0].zeit ?? 'ganztags'}</span>
                              )}
                              {material && <span className="e-zeile">{material.text}</span>}
                            </button>
                          )}
                          {termineHier.map((t) => (
                            <TerminEintrag key={t.id} t={t} datum={datum} wer={name} baustelle={name} darf={g.darf} onTermin={g.onTermin} />
                          ))}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {/*
        EINE WOCHE OHNE EINSATZ ist echte Leere (Planlinie, Seitenplan): die
        Zeichnung „plan“ — unter der Tabelle, nie in ihr. Die Köpfe der Tage
        bleiben darüber stehen, sie öffnen weiter das Seitenfenster „Tag“.
      */}
      {sortiert.length === 0 && (
        <EmptyState zeichnung="plan">In dieser Woche ist keine Baustelle eingeplant.</EmptyState>
      )}
    </div>
  );
}

export type { RasterGrund };
