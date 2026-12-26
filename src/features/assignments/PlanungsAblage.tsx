import { useId, useState } from 'react';
import type { OhneEinsatzZeitraum } from '@/lib/db/projects';
import Icon from '@/components/Icon';
import IconButton from '@/components/IconButton';
import { MehrAnzeigen, Suchfeld } from '@/components/LotBausteine';
import { SkeletonList } from '@/components/States';
import type { Last } from './umplanen';
import { ABLAGE_SUCHE_AB, ablageZuLesen, ablageZuMerken } from './ablage';
import type { useOhneEinsatz } from './ohneEinsatz';

type Baustelle = OhneEinsatzZeitraum['zeilen'][number];

type Griff = (last: Last) => Record<string, unknown>;

/**
 * NOCH EINZUPLANEN ALS SCHUBLADE NEBEN DEM RASTER (E88, umgebaut in E96 am
 * 17.11.2026), nur am Schreibtisch. Von hier zieht man eine Baustelle auf
 * Person und Tag; ein Klick tut, was der Eintrag im Fenster tut. Am Tablet
 * und Handy bleibt die Hinweiszeile mit dem Fenster „Noch einzuplanen …“:
 * dort fehlte dem Raster die Breite (Auftrag 4.1).
 *
 * - SO HOCH WIE DAS RASTER, NICHT HÖHER (`lot-planung.css`): die Liste rollt
 *   in sich. Vorher wuchs die Spalte mit jeder Baustelle (15 Baustellen:
 *   1.300 px neben 400 px Raster), und von unten aus war das Raster weg.
 * - ZWEI ZEILEN STATT DREI: Kunde und Kurzbezeichnung oben, Nummer darunter.
 * - EIN SUCHFELD ab neun Baustellen: Kunde, Nummer, Kurzbezeichnung.
 * - EINKLAPPBAR zu einer schmalen Leiste mit der Zahl; das Raster bekommt
 *   die volle Breite (Samstag und Sonntag ohne seitliches Rollen). Bleibt je
 *   Person auf diesem Gerät gemerkt.
 */
export default function PlanungsAblage({
  stand,
  griff,
  onEinplanen,
  name,
  mitNummer,
  uid,
}: {
  /** Zahl, Suche und gezeigte Zeilen — gesucht wird in der Datenbank über alle. */
  stand: ReturnType<typeof useOhneEinsatz>;
  griff: Griff;
  onEinplanen: (p: Baustelle) => void;
  /** Der sichtbare Name (Kunde, sonst Nummer). */
  name: (p: Baustelle) => string;
  /** Name mit Nummer, wie in jeder Auswahl — für die Vorlesehilfe. */
  mitNummer: (p: Baustelle) => string;
  uid: string;
}) {
  const [zu, setZu] = useState(() => ablageZuLesen(uid));
  const { gesamt, haelt, zeilen, suche, gesucht } = stand;
  // Eine andere Woche, ihre Zahl kommt gerade: der Platz bleibt, die der vorigen stünde falsch da.
  const zahl = haelt ? '…' : gesamt;
  const listeId = useId();
  const sucheId = useId();

  // Auch solange gesucht wird: sonst verschwände das Feld unter den Fingern.
  const mitSuche = (haelt || gesamt) >= ABLAGE_SUCHE_AB || suche !== '';

  const umschalten = () => {
    setZu((alt) => {
      ablageZuMerken(uid, !alt);
      return !alt;
    });
  };

  if (zu) {
    return (
      <aside className="planung-ablage" data-zu="" aria-label="Noch einzuplanen">
        <IconButton label={haelt ? 'Noch einzuplanen aufklappen' : `Noch einzuplanen (${gesamt}) aufklappen`} aria-expanded={false} onClick={umschalten}>
          <Icon name="zurueck" size={18} />
        </IconButton>
        <span className="planung-ablage-zahl" aria-hidden="true">{zahl}</span>
        <span className="planung-ablage-senkrecht" aria-hidden="true">Noch einzuplanen</span>
      </aside>
    );
  }

  return (
    <aside className="planung-ablage" aria-label="Noch einzuplanen">
      <div className="planung-ablage-kopf">
        <h2 className="planung-ablage-titel">Noch einzuplanen</h2>
        <IconButton label="Noch einzuplanen einklappen" aria-expanded aria-controls={listeId} onClick={umschalten}>
          <Icon name="weiter" size={18} />
        </IconButton>
      </div>
      {/* Die Zahl unter dem Titel, nicht daneben: vierstellig passte sie mit dem Knopf nicht in die Breite. */}
      <p className="planung-ablage-hinweis">
        <span className="planung-ablage-zahl">{zahl}</span> {gesamt === 1 ? 'Baustelle' : 'Baustellen'} · auf Person und Tag ziehen
      </p>
      {mitSuche && (
        <Suchfeld id={sucheId} className="planung-ablage-suche" name="Noch einzuplanen durchsuchen" platzhalter="Baustelle suchen" wert={suche} onChange={stand.setSuche} />
      )}
      <div className="planung-ablage-liste" id={listeId}>
        {haelt ? <SkeletonList rows={3} /> : zeilen.length === 0 ? (
          <p className="planung-ablage-leer">Keine Baustelle passt zu „{gesucht}“.</p>
        ) : (
          <ul>
            {zeilen.map((p) => {
              const bezeichnung = p.bezeichnung?.trim();
              return (
                <li key={p.projectNumber}>
                  <button
                    type="button"
                    className="ablage-baustelle"
                    {...griff({ art: 'baustelle', nummer: p.projectNumber, titel: name(p) })}
                    onClick={() => onEinplanen(p)}
                    aria-label={`${mitNummer(p)} einplanen`}
                    title={mitNummer(p)}
                  >
                    <span className="ablage-zeile">
                      <span className="e-titel">{name(p)}</span>
                      {/* Die Kurzbezeichnung neben dem Kunden (C3, E91): „Bad“ und „Heizung“ desselben Kunden. */}
                      {bezeichnung && <span className="e-zeile">{bezeichnung}</span>}
                    </span>
                    <span className="e-zeile mono">{p.projectNumber}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <MehrAnzeigen anzahl={Math.max(0, stand.treffer - zeilen.length)} onClick={stand.mehr} />
      </div>
    </aside>
  );
}
