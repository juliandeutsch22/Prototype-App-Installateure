import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import { listRechnungskorrekturen, rueckgabenNachRechnung, type RueckgabeNachRechnung } from '@/lib/db/invoices';
import { useToast } from '@/components/Toast';
import { grundAus } from '@/lib/fehlerGrund';
import { korrekturPdfLaden } from './belegeLaden';
import { canInvoice } from '@/lib/permissions';
import { canAccess } from '@/app/navigation';
import { kundenNachNamen } from '@/lib/db/customers';
import { listProjectsByNumbers } from '@/lib/db/projects';
import BottomSheet from '@/components/BottomSheet';
import { positionsRabattText } from './totals';
import Button from '@/components/Button';
import Fensteraktionen from '@/components/Fensteraktionen';
import { aktionenNachRang } from './aktionenNachRang';
import { euro, euroBetrag } from '@/lib/betrag';
import { datumAT, datumAusMs } from '@/lib/datum';
import { menge, prozent } from '@/lib/menge';
import type { Invoice, Mahnung, Rechnungskorrektur } from '@/types';
import { belegPositionen, gleicheBaustelle } from './sammelrechnung';
import { zahlstand, zahlstandWort } from './zahlstand';
import { ruecklassGrundlageText } from './ruecklass';
import { todayStr } from '@/lib/time';
import { TEXTE, type Mahnstufe } from './mahnung';
import { detailSummen } from './detailSummen';
import { Messlatte } from '@/components/Lotwege';
import StatusBadge from '@/components/StatusBadge';

const ARTNAME: Record<string, string> = {
  einzel: 'Rechnung',
  anzahlung: 'Anzahlungsrechnung',
  teil: 'Teilrechnung',
  schluss: 'Schlussrechnung',
};

/** Eine gespeicherte Mahnung, wie die Detailansicht sie nennt. */
export interface MahnungZeile {
  id: string;
  titel: string;
  datum: string;
  frist: string;
  /** Wer gemahnt hat — fehlt bei Mahnungen von vor dem 24.10.2026. */
  von?: string | null;
  /** Zurückgenommen (G-7): wann, von wem und warum — das Schreiben bleibt ladbar. */
  zurueckgenommen?: string | null;
  /** Nur an der jüngsten gültigen und nur, wer mahnen darf. */
  onZuruecknehmen?: () => void;
}

/** Eine gespeicherte Mahnung als Zeile — dieselbe auf der Rechnungsseite und in der Kundenakte. */
// eslint-disable-next-line react-refresh/only-export-components
export function mahnungZeile(m: Mahnung): MahnungZeile {
  return {
    id: m.id,
    titel: TEXTE[m.stufe as Mahnstufe]?.titel ?? 'Mahnung',
    datum: m.datum,
    frist: m.frist,
    von: m.gemahntVonName,
    zurueckgenommen: m.zurueckgenommenAm
      ? `Zurückgenommen am ${datumAusMs(m.zurueckgenommenAm)}${m.zurueckgenommenVonName ? ` von ${m.zurueckgenommenVonName}` : ''}: ${m.zurueckgenommenGrund ?? ''}`
      : null,
  };
}

/** Eine Handlung an der Rechnung — wie früher ein Eintrag im ⋯ der Zeile. */
export interface RechnungAktion {
  label: string;
  onSelect: () => void;
  /** Unumkehrbar (Storno) — umrandet in Rot, wie im Menü vorher rot gesetzt. */
  danger?: boolean;
  /** Der häufigste nächste Schritt — der eine gefüllte Knopf. */
  haupt?: boolean;
}

/**
 * DIE RECHNUNG IN DER APP LESEN (Testbericht 30.09.2026, M19).
 *
 * Bisher war eine Rechnung nur als PDF einzusehen — für die Frage „was stand
 * drauf, was ist bezahlt“ musste jedes Mal eine Datei her. Hier steht, was
 * die Rechnung festhält: Kopf, Positionen, Summen, Zahlstand, Mahnungen,
 * Storno. Gerechnet wird nichts neu; es ist der gespeicherte Beleg.
 *
 * SEIT DER LINIE „LOT“ STEHEN HIER AUCH DIE HANDLUNGEN, die vorher im ⋯ der
 * Zeile lagen (Regel 3): die Zeile öffnet dieses Seitenfenster, und wer eine
 * Zahlung erfasst oder mahnt, sieht dabei Betrag, Rest und Mahnstand. Der
 * Weg ist gleich lang wie vorher — ein Tipp auf die Zeile statt auf das ⋯.
 * Die Handlungen stehen oben, vor den Einzelheiten: wer zum Zahlen kommt,
 * soll nicht erst über die Positionen rollen.
 */
/** Die laufende Nummer einer Position — Titel- und Textzeilen zählen nicht mit, wie auf dem PDF. */
function positionsNummer(positionen: { art?: string }[], index: number): number {
  return positionen.slice(0, index + 1).filter((p) => (p.art ?? 'position') === 'position').length;
}

/** Die Suche nach dem Namen findet auch „Familie Anna Huber“; verlinkt wird nur der gleiche Name. */
const namensSchluessel = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * DIE AKTEN VON KUNDE UND BAUSTELLE ALS ZIEL (D3-C13, Durchsicht 23.11.2026).
 *
 * Die Rechnung führt beide nur als Text — Nummer und Name, wie sie auf dem
 * Beleg stehen. Nachgeschlagen wird deshalb beim Öffnen, auch für eine längst
 * abgeschlossene Baustelle. Ohne Treffer, ohne Recht der Rolle und in der
 * Akte, die gerade offen ist, bleibt der Text ein Text: ein Verweis auf „Kein
 * Zugriff“ oder auf die Seite selbst wäre eine Sackgasse.
 */
function useAktenZiele(inv: Invoice | null) {
  const { user, company } = useAuth();
  const { pathname } = useLocation();
  const [akten, setAkten] = useState<{ fuer: string; baustellen: (string | undefined)[]; kunde?: string } | null>(null);
  const kennung = inv?.customerId;
  const companyId = inv?.companyId;
  // Eine Sammelrechnung nennt mehrere, die im Kopf zuerst.
  const nummern = inv?.baustellen?.length ? inv.baustellen.map((b) => b.projectNumber).join('\n') : inv?.projectNumber ?? '';
  const name = inv?.customerName ?? '';
  const fuer = `${companyId}|${nummern}|${name}|${kennung ?? ''}`;
  const darfBaustelle = !!user && canAccess(user.role, '/admin-projects', company?.modules);
  const darfKunde = !!user && canAccess(user.role, '/customers', company?.modules);
  useEffect(() => {
    if (!companyId || (!darfBaustelle && !darfKunde)) return;
    let weg = false;
    void Promise.all([
      nummern ? listProjectsByNumbers(companyId, nummern.split('\n')).catch(() => []) : [],
      darfKunde && name && !kennung ? kundenNachNamen(companyId, [name]).catch(() => []) : [],
    ]).then(([baustellen, namensgleiche]) => {
      if (weg) return;
      const zu = nummern.split('\n').map((n) => baustellen.find((b) => gleicheBaustelle(b.projectNumber, n)));
      // Seit E-B9 trägt die Rechnung die Kennung ihres Empfängers. Davor zählt der Name auf ihr; die Baustelle entscheidet bei Namensgleichen — und nach einer Umbenennung.
      const gleich = namensgleiche.filter((k) => namensSchluessel(k.name) === namensSchluessel(name));
      const kunde = kennung ?? (gleich.length === 1 ? gleich[0].id : zu[0]?.customerId);
      setAkten({ fuer, baustellen: zu.map((b) => b?.id), kunde });
    });
    return () => { weg = true; };
  }, [companyId, nummern, name, kennung, fuer, darfBaustelle, darfKunde]);
  const ziel = (darf: boolean, pfad: string, id?: string) =>
    (darf && id && akten?.fuer === fuer && pathname !== `${pfad}/${id}` ? `${pfad}/${id}` : undefined);
  return {
    kundeZiel: ziel(darfKunde, '/customers', akten?.kunde),
    zustellungZiel: ziel(darfKunde, '/customers', inv?.zustellungCustomerId),
    baustellenZiele: (akten?.baustellen ?? []).map((id) => ziel(darfBaustelle, '/admin-projects', id)),
  };
}

/**
 * RÜCKGABEN AUF DIESE RECHNUNG (G-10, Paket 24): Ware, die der Kunde schon
 * verrechnet bekam und die danach zurückkam. Hier geladen statt je Aufrufer,
 * damit die Rechnungsseite und beide Akten dasselbe zeigen. Gefragt wird nur,
 * wer Rechnungen schreibt — die Projektleitung wiese die Datenbank ab.
 */
/* `korrekturen`: eine neue Korrektur klärt Rückgaben, ihre Aufhebung öffnet sie wieder. */
function useRueckgaben(id: string | undefined, korrekturen: string | null | undefined) {
  const { user, einblick } = useAuth();
  const [stand, setStand] = useState<{ fuer: string; liste: RueckgabeNachRechnung[] } | null>(null);
  const darf = !!einblick || (!!user && canInvoice(user.role));
  useEffect(() => {
    if (!id || !darf) return;
    let weg = false;
    rueckgabenNachRechnung(id)
      .then((liste) => { if (!weg) setStand({ fuer: id, liste }); })
      // Ohne die Liste bleibt die Rechnung lesbar; offene Rückgaben stehen auch auf der Startseite.
      .catch(() => { if (!weg) setStand(null); });
    return () => { weg = true; };
  }, [id, darf, korrekturen]);
  return darf && stand && stand.fuer === id ? stand.liste : [];
}

/**
 * DIE RECHNUNGSKORREKTUREN ZU DIESER RECHNUNG (G-10) — hier geladen wie die
 * Rückgaben, damit Rechnungsseite und Akten dieselben Belege zeigen. Gefragt
 * wird nur, wo die Rechnung welche nennt; eine neue Nummer lädt neu.
 */
function useKorrekturen(inv: Invoice | null) {
  const [stand, setStand] = useState<{ fuer: string; liste: Rechnungskorrektur[] | 'fehler' } | null>(null);
  const [anlauf, setAnlauf] = useState(0);
  const companyId = inv?.companyId;
  const id = inv?.id;
  const nummern = inv?.korrekturNummern ?? '';
  const fuer = `${id}|${nummern}`;
  useEffect(() => {
    if (!companyId || !id || !nummern) return;
    let weg = false;
    listRechnungskorrekturen(companyId, id)
      .then((liste) => { if (!weg) setStand({ fuer: `${id}|${nummern}`, liste }); })
      .catch(() => { if (!weg) setStand({ fuer: `${id}|${nummern}`, liste: 'fehler' }); });
    return () => { weg = true; };
  }, [companyId, id, nummern, anlauf]);
  return { korrekturen: nummern && stand?.fuer === fuer ? stand.liste : [], erneut: () => setAnlauf((n) => n + 1) };
}

/** Was sich an einer Rechnungskorrektur tun lässt — fehlt, wo die Rechnung nur gelesen wird. */
export interface KorrekturWege {
  eRechnung: (k: Rechnungskorrektur, aufgehoben?: Rechnungskorrektur) => void;
  aufheben?: (k: Rechnungskorrektur) => void;
  /** Eine Korrektur über diese offenen Rückgaben ausstellen. */
  rueckgaben?: (rs: RueckgabeNachRechnung[]) => void;
}

export default function RechnungDetail({
  inv,
  onClose,
  aktionen,
  mahnungen = [],
  onMahnungLaden,
  mahnkostenOffen = 0,
  onRueckgabe,
  onKorrektur,
  verlauf,
  belegLaedt = false,
  belegFehler = false,
  onBelegErneut,
}: {
  inv: Invoice | null;
  /**
   * Positionen und Abdeckung kommen erst beim Öffnen (L6). Solange sie
   * laden, steht das da — eine leere Rechnung wäre eine falsche Aussage.
   */
  belegLaedt?: boolean;
  /** Der Beleg kam nicht — mit „Erneut versuchen“. */
  belegFehler?: boolean;
  onBelegErneut?: () => void;
  onClose: () => void;
  aktionen: RechnungAktion[];
  /** Die gespeicherten Mahnungen dieser Rechnung (seit 10.10.2026), älteste zuerst. */
  mahnungen?: MahnungZeile[];
  /** Das Schreiben einer Mahnung erneut als PDF — so, wie es hinausging. */
  onMahnungLaden?: (id: string) => void;
  /** Was von der letzten Mahnung an Spesen und Zinsen offen ist (`mahnkostenRest`, G-8). */
  mahnkostenOffen?: number;
  /** Eine Rückgabe klären oder wieder öffnen — fehlt, wo die Rechnung nur gelesen wird (Akte, Supporteinblick). */
  onRueckgabe?: (r: RueckgabeNachRechnung) => void;
  onKorrektur?: KorrekturWege;
  /**
   * Der Änderungsverlauf der Rechnung samt Zahlungen und Mahnungen (M01b),
   * zugeklappt am Ende. Von außen, weil nur der Aufrufer weiß, ob die Rolle
   * ihn lesen darf und für welchen Betrieb.
   */
  verlauf?: React.ReactNode;
}) {
  const { kundeZiel, baustellenZiele, zustellungZiel } = useAktenZiele(inv);
  const rueckgaben = useRueckgaben(inv?.id, inv?.korrekturNummern);
  const { korrekturen, erneut: korrekturenErneut } = useKorrekturen(inv);
  const { company } = useAuth();
  const toast = useToast();
  if (!inv) return null;
  const stand = zahlstand(inv);
  const name = `${ARTNAME[inv.art ?? 'einzel'] ?? 'Rechnung'} ${inv.invoiceNumber}`;
  /** `gemessen`: Betrag, Datum oder Nummer — mit gleich breiten Ziffern (V10). */
  const zeile = (wort: string, wert: React.ReactNode, gemessen = false) =>
    wert ? (
      <div className="rechnung-detail-zeile">
        {/* Die Bezeichnung bricht nicht: am Handy stand sonst „Gemahn|t“. */}
        <dt className="shrink-0 text-ink-muted">{wort}</dt>
        <dd className={gemessen ? 'rechnung-detail-wert' : 'text-right text-ink'}>{wert}</dd>
      </div>
    ) : null;
  const verweis = (text: string, ziel?: string) => (ziel
    ? <Link to={ziel} className="link inline-flex min-h-touch items-center">{text}</Link>
    : text);
  const betrag = detailSummen(inv).find((z) => z.betont);

  return (
    <BottomSheet open auchBreit breit onClose={onClose} label={name} titel={ARTNAME[inv.art ?? 'einzel'] ?? 'Rechnung'} stempel={inv.invoiceNumber}>
      <div className="rechnung-leseansicht text-fliess">
        <p className="text-ink-muted">
          {verweis(inv.customerName, kundeZiel)}{inv.customerVatId ? ` · UID ${inv.customerVatId}` : ''}
        </p>

        {/*
          DER STAND AM BELEG (V10, 13.11.2026; Auftrag 11.5): Betrag, was davon
          offen ist und bis wann, und wo die Rechnung steht — oben, direkt über
          den Handlungen, statt erst unter Positionen und Summen. Gerechnet
          wird nichts neu: dieselben Werte wie „Belegsumme“ und „Zahlstand“.
        */}
        <dl className="rechnung-stand" aria-label="Stand der Rechnung">
          {betrag && (
            <div className="rechnung-stand-punkt">
              {/* Ein eigenes Wort, nicht „Brutto“: dieselbe Zeile steht unter „Belegsumme“ und hieße sonst zweimal gleich. */}
              <dt className="rechnung-stand-name">{(inv.vorrechnungen ?? []).length > 0 ? 'Restforderung' : 'Betrag'}</dt>
              <dd className="rechnung-stand-betrag">{euro(betrag.betrag)}</dd>
            </div>
          )}
          {inv.paymentStatus !== 'Storniert' && (
            <div className="rechnung-stand-punkt">
              <dt className="rechnung-stand-name">Offen</dt>
              <dd className="rechnung-stand-betrag">{euro(stand.rest)}</dd>
              {/* Teilbezahlt: wie viel schon da ist, als Länge (V11) — ohne Zahlung stünde nur ein leerer Strich da. */}
              {stand.bezahlt > 0 && stand.rest > 0 && stand.guthaben <= 0 && (
                <dd className="rechnung-stand-latte">
                  <Messlatte ist={stand.bezahlt} soll={stand.bezahlt + stand.rest} name={`${euro(stand.bezahlt)} bezahlt von ${euro(stand.bezahlt + stand.rest)}`} />
                </dd>
              )}
              {stand.rest > 0 && inv.dueDate && <dd className="rechnung-stand-zusatz">fällig {datumAT(inv.dueDate)}</dd>}
            </div>
          )}
          {/* Der Zustand mit seinem Zeichen — „Überfällig“ ohne rote Fläche, als Wort und Symbol. */}
          <div className="rechnung-stand-punkt">
            <dt className="rechnung-stand-name">Stand</dt>
            <dd className="rechnung-stand-zustand"><StatusBadge status={zahlstandWort(inv, todayStr())} /></dd>
          </div>
        </dl>

        {/*
          DIE HANDLUNGEN NACH RANG (U4, Durchsicht 15.11.2026): der nächste
          Schritt gefüllt, das PDF daneben, alles Weitere im ⋯ — Storno als
          Unumkehrbares immer dort. Vorher standen bis zu fünf Knöpfe gleich
          laut in drei Zeilen.
        */}
        {aktionen.length > 0 && (() => {
          const { haupt, zweit, weitere } = aktionenNachRang(aktionen);
          return (
            <div className="rechnung-detail-aktionen">
              <Fensteraktionen
                about={name}
                haupt={haupt && <Button onClick={haupt.onSelect}>{haupt.label}</Button>}
                zweit={zweit && <Button variant="secondary" onClick={zweit.onSelect}>{zweit.label}</Button>}
                weitere={weitere}
              />
            </div>
          );
        })()}

        <section className="rechnung-lesegruppe" aria-label="Rechnungsangaben">
          <h3 className="rechnung-lesetitel">Rechnungsangaben</h3>
          <dl className="divide-y divide-line">
            {zeile('Rechnungsdatum', datumAT(inv.invoiceDate), true)}
            {zeile('Fällig', datumAT(inv.dueDate), true)}
            {inv.baustellen?.length
              ? zeile('Baustellen', inv.baustellen.map((b, i) => (
                  <span key={b.projectNumber} className="block">{verweis(b.projectNumber, baustellenZiele[i])}</span>
                )), true)
              : zeile('Baustelle', inv.projectNumber && verweis(inv.projectNumber, baustellenZiele[0]), true)}
            {zeile('Leistungszeitraum', inv.leistungVon && inv.leistungBis
              ? `${datumAT(inv.leistungVon)} – ${datumAT(inv.leistungBis)}` : null, true)}
            {zeile('Zustellung p. A.', inv.zustellungName && <>
              {verweis(inv.zustellungName, zustellungZiel)}
              <span className="block text-meta text-ink-muted">{inv.zustellungAnschrift}</span>
            </>)}
            {zeile('Leistungsort', inv.leistungsort)}
            {zeile('Bestellnummer des Kunden', inv.bestellnummer)}
          </dl>
        </section>

        {(belegLaedt || belegFehler) && (
          <section className="rechnung-lesegruppe" aria-label="Leistungen" aria-busy={belegLaedt}>
            <h3 className="rechnung-lesetitel">Leistungen</h3>
            {belegLaedt ? (
              <p className="text-fliess text-ink-muted">Leistungen werden geladen …</p>
            ) : (
              <p className="text-meta text-ink-muted">
                Die Leistungen konnten nicht geladen werden — ohne sie gibt es hier kein PDF{aktionen.length === 0 && ' und keine Handlung'}.{' '}
                {onBelegErneut && <Button variant="secondary" onClick={onBelegErneut}>Erneut versuchen</Button>}
              </p>
            )}
          </section>
        )}

        {inv.positions && inv.positions.length > 0 && (
          <section className="rechnung-lesegruppe" aria-label="Leistungen">
            <h3 className="rechnung-lesetitel">Leistungen</h3>
            {/*
              DIE ZAHLEN BRECHEN NICHT UND KLEBEN NICHT (Testbericht Runde 6,
              G1). Die Lesegruppe bricht Zellen „anywhere“, damit lange
              Bezeichnungen das Seitenfenster nicht sprengen — der Kopf
              „Menge“ brach dadurch zu „Meng/e“, und ohne Abstand las sich die
              Zeile „1 Stk7 500,50“. Köpfe und Zahlen bleiben ganz und halten
              Abstand zur Spalte davor.
              ABSTAND AUS DER TABELLENREGEL (14.11.2026). Der Abstand stand als
              `pl-3` an den Zellen und wirkte nie: `.tabelle-eng td` ist
              spezifischer und setzte 5 px. Mit den Mono-Ziffern von V10 las
              sich „1 pausch 18 420,50“ wie eine Zahl. Jetzt setzen
              `stueck-menge` (12 px) und `stueck-betrag` (eine Zelle, 24 px)
              den Abstand in lot-rechnungen.css.
            */}
            {/* Als Stückliste (Planlinie B6): Kopf zwischen zwei Linien, Pos-Nummer, Zahlen in Mono. */}
            <table className="tabelle tabelle-eng rechnung-stueckliste">
              <thead>
                <tr>
                  <th scope="col">Pos</th>
                  <th scope="col">Bezeichnung</th>
                  <th scope="col" className="r whitespace-nowrap stueck-menge">Menge</th>
                  <th scope="col" className="r whitespace-nowrap stueck-betrag">Netto</th>
                </tr>
              </thead>
              <tbody>
                {belegPositionen(inv.positions, inv.baustellen).map((p, i) =>
                  p.art === 'baustelle' ? (
                    // Sammelrechnung (E-F5): Zeitraum und Netto der Baustelle stehen an ihrer Zeile.
                    <tr key={i}>
                      <td className="pos" />
                      <td colSpan={2} className="whitespace-pre-line teil-titel">
                        {p.label}
                        {p.teil?.nachlass && (
                          <span className="block text-meta font-normal text-ink-muted">{p.teil.nachlass.text}: −{euro(p.teil.nachlass.betrag)}</span>
                        )}
                      </td>
                      <td className="r whitespace-nowrap stueck-betrag">{p.teil && euroBetrag(p.teil.netto)}</td>
                    </tr>
                  ) : p.art === 'titel' || p.art === 'text' ? (
                    // Titel und Text ohne Beträge, wie auf dem PDF (M18).
                    <tr key={i}>
                      <td className="pos" />
                      <td colSpan={3} className={p.art === 'titel' ? 'font-semibold' : 'text-ink-muted'}>{p.label}</td>
                    </tr>
                  ) : (
                    <tr key={i}>
                      <td className="pos">{String(positionsNummer(inv.positions ?? [], i)).padStart(2, '0')}</td>
                      <td>
                        {p.label}
                        {positionsRabattText(p.rabattProzent) && (
                          <span className="block text-meta text-ink-muted">{positionsRabattText(p.rabattProzent)}</span>
                        )}
                      </td>
                      <td className="r whitespace-nowrap stueck-menge">
                        {menge(p.qty, p.unit)}
                      </td>
                      <td className="r whitespace-nowrap stueck-betrag">{euroBetrag(p.netto)}</td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </section>
        )}

        <section className="rechnung-lesegruppe" aria-label="Belegsumme">
          <h3 className="rechnung-lesetitel">Belegsumme</h3>
          <dl className="divide-y divide-line">
            {/* Gegliedert wie Vorschau und PDF — mit Abzug der Anzahlung (N2). */}
            {/*
              DER BETRAG BRICHT NICHT UND SCHRUMPFT NICHT (`shrink-0`): die
              Lesegruppe erlaubt jedem `dd` das Schrumpfen, damit lange Werte
              umbrechen — ein Betrag ohne Umbruch lief dann über den Rand,
              sobald das Wort daneben lang war.
            */}
            {detailSummen(inv).map((z, i) => (
              <div key={i} className={z.abzug ? 'rechnung-detail-abzug' : 'rechnung-detail-zeile'}>
                <dt className={z.abzug ? '' : 'text-ink-muted'}>
                  {z.wort}
                  {z.zusatz && <span className="rechnung-detail-zusatz">{z.zusatz}</span>}
                </dt>
                <dd className="rechnung-detail-betrag">
                  {z.betont ? <b>{euro(z.betrag)}</b> : z.abzug ? `−${euro(z.betrag)}` : euro(z.betrag)}
                </dd>
              </div>
            ))}
            {zeile(
              inv.ruecklassArt === 'deckung' ? 'Deckungsrücklass' : 'Haftrücklass',
              inv.ruecklassBetrag != null && inv.ruecklassBis
                ? `${euro(inv.ruecklassBetrag)} (${prozent(inv.ruecklassProzent ?? 0)}${ruecklassGrundlageText(inv, euro)}), fällig am ${datumAT(inv.ruecklassBis)}`
                : null,
            )}
            {zeile('Fällig gestellt', inv.ruecklassFaelligGestellt
              ? `Deckungsrücklass schon am ${datumAT(inv.ruecklassFaelligGestellt)} fällig, mit der Schlussrechnung`
              : null)}
            {zeile('Bankgarantie', inv.ruecklassGarantieAm
              ? [
                  `Rücklass abgelöst am ${datumAT(inv.ruecklassGarantieAm)}`,
                  inv.ruecklassGarantieBank,
                  inv.ruecklassGarantieNr ? `Nr. ${inv.ruecklassGarantieNr}` : null,
                  inv.ruecklassGarantieBis ? `gültig bis ${datumAT(inv.ruecklassGarantieBis)}` : null,
                ].filter(Boolean).join(', ')
              : null)}
          </dl>
        </section>

        {/*
          NUR, WAS DER KOPF NICHT SAGT (D3-T6): „Offen“ und „Stand“ stehen oben
          am Beleg und standen hier ein zweites Mal. Ohne Eingang, Mahnung und
          Storno bleibt nichts zu sagen — dann auch keine leere Überschrift.
        */}
        {(stand.bezahlt > 0 || stand.guthaben > 0 || (inv.mahnkostenBetrag ?? 0) > 0 || !!inv.mahnstufe
          || inv.cancellationNote || inv.stornoNummer || (inv.korrekturBrutto ?? 0) > 0) && <section className="rechnung-lesegruppe" aria-label="Zahlstand">
          <h3 className="rechnung-lesetitel">Zahlstand</h3>
          <dl className="divide-y divide-line">
            {zeile('Gemindert', (inv.korrekturBrutto ?? 0) > 0 ? `−${euro(inv.korrekturBrutto!)}` : null, true)}
            {zeile('Bezahlt', stand.bezahlt > 0 ? euro(stand.bezahlt) : null, true)}
            {zeile('Guthaben des Kunden', stand.guthaben > 0 ? euro(stand.guthaben) : null, true)}
            {/* Begleichen die Mahnung, nicht die Rechnung (09.11.2026) — darum neben „Bezahlt“, nicht darin. */}
            {zeile('Mahnspesen und Zinsen bezahlt', (inv.mahnkostenBetrag ?? 0) > 0 ? euro(inv.mahnkostenBetrag!) : null, true)}
            {/* Bleibt stehen, auch wenn die Rechnung selbst bezahlt ist (G-8). */}
            {zeile('Mahnkosten offen', mahnkostenOffen > 0 && inv.paymentStatus !== 'Storniert' ? euro(mahnkostenOffen) : null, true)}
            {zeile('Auf Mahnkosten verzichtet', mahnkostenOffen <= 0 && inv.mahnkostenVerzichtAm
              ? `am ${datumAusMs(inv.mahnkostenVerzichtAm)}: ${inv.mahnkostenVerzichtGrund ?? ''}`
              : null)}
            {zeile('Gemahnt', inv.mahnstufe
              ? `Stufe ${inv.mahnstufe}${inv.gemahntAm ? ` am ${datumAT(inv.gemahntAm)}` : ''}${inv.mahnfrist ? `, Frist bis ${datumAT(inv.mahnfrist)}` : ''}`
              : null)}
            {zeile('Storno', inv.cancellationNote)}
            {zeile('Stornorechnung', inv.stornoNummer, true)}
          </dl>
        </section>}

        {/* Jede Korrektur ist ein eigener Beleg — auch die aufgehobene bleibt stehen (G-10). */}
        {inv.korrekturNummern && (
          <section className="rechnung-lesegruppe" aria-label="Rechnungskorrekturen">
            <h3 className="rechnung-lesetitel">Rechnungskorrekturen</h3>
            {korrekturen === 'fehler' ? (
              <p className="text-meta text-ink-muted">
                {inv.korrekturNummern}: Die Belege konnten nicht geladen werden.{' '}
                <button type="button" className="link inline-flex min-h-touch items-center" onClick={korrekturenErneut}>Erneut versuchen</button>
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {korrekturen.map((k) => {
                  const aufgehoben = k.hebtAuf ? korrekturen.find((x) => x.id === k.hebtAuf) : undefined;
                  const durch = korrekturen.find((x) => x.hebtAuf === k.id);
                  return (
                    <li key={k.id}>
                      <div className="rechnung-detail-zeile">
                        <span className="text-ink">
                          {k.nummer} vom {datumAT(k.datum)}
                          <span className="block text-meta text-ink-muted">
                            {aufgehoben ? `hebt ${aufgehoben.nummer} auf: ` : ''}{k.grund}
                          </span>
                          {durch && <span className="block text-meta text-ink-muted">Aufgehoben am {datumAT(durch.datum)} mit {durch.nummer}</span>}
                        </span>
                        <span className="rechnung-detail-betrag">{k.brutto < 0 ? `−${euro(-k.brutto)}` : `+${euro(k.brutto)}`}</span>
                      </div>
                      <div className="flex flex-wrap gap-x-4">
                        {company && (
                          <button type="button" className="link inline-flex min-h-touch items-center text-meta" aria-label={`${k.nummer} als PDF laden`}
                            onClick={() => void korrekturPdfLaden(company, inv, k, aufgehoben)
                              .catch((err: unknown) => toast.error(grundAus(err, 'Das PDF konnte nicht erzeugt werden.')))}>
                            PDF laden
                          </button>
                        )}
                        {onKorrektur && (
                          <button type="button" className="link inline-flex min-h-touch items-center text-meta" aria-label={`${k.nummer} als E-Rechnung`}
                            onClick={() => onKorrektur.eRechnung(k, aufgehoben)}>
                            E-Rechnung …
                          </button>
                        )}
                        {onKorrektur?.aufheben && !k.hebtAuf && !durch && (
                          <button type="button" className="link inline-flex min-h-touch items-center text-meta" aria-label={`${k.nummer} aufheben`}
                            onClick={() => onKorrektur.aufheben?.(k)}>
                            Aufheben …
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {/*
          JEDE MAHNUNG ERNEUT LADEN — die ganze Zeile ist der Knopf. Mahnungen
          von vor dem 10.10.2026 stehen hier nicht: von ihnen ist nur die
          letzte Stufe gespeichert (Zeile „Gemahnt“ oben), kein Schreiben.
        */}
        {onMahnungLaden && mahnungen.length > 0 && (
          <section className="rechnung-lesegruppe" aria-label="Mahnungen">
            <h3 className="rechnung-lesetitel">Mahnungen</h3>
            <ul className="divide-y divide-line">
              {mahnungen.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    className="rechnung-detail-zeile w-full text-left"
                    onClick={() => onMahnungLaden(m.id)}
                    aria-label={`${m.titel} vom ${datumAT(m.datum)} als PDF laden`}
                  >
                    <span className="text-ink">
                      {m.titel} vom {datumAT(m.datum)}
                      <span className="block text-meta text-ink-muted">
                        Frist bis {datumAT(m.frist)}{m.von ? ` · gemahnt von ${m.von}` : ''}
                      </span>
                      {m.zurueckgenommen && <span className="block text-meta text-ink-muted">{m.zurueckgenommen}</span>}
                    </span>
                    <span className="link shrink-0 self-center">PDF laden</span>
                  </button>
                  {m.onZuruecknehmen && (
                    <button type="button" className="link inline-flex min-h-touch items-center text-meta" onClick={m.onZuruecknehmen}>
                      Zurücknehmen …
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {rueckgaben.length > 0 && (
          <section className="rechnung-lesegruppe" aria-label="Rückgaben nach der Rechnung">
            <h3 className="rechnung-lesetitel">Rückgaben nach der Rechnung</h3>
            {onRueckgabe && rueckgaben.some((r) => !r.geklaertAm) && (
              <p className="text-meta text-ink-muted">
                Verrechnet, aber zurück im Lager: mit einer Rechnungskorrektur mindern oder vermerken, wie es geklärt ist.
              </p>
            )}
            {onKorrektur?.rueckgaben && rueckgaben.some((r) => !r.geklaertAm) && (
              <button type="button" className="link inline-flex min-h-touch items-center text-meta"
                onClick={() => onKorrektur.rueckgaben?.(rueckgaben.filter((r) => !r.geklaertAm))}>
                Rechnungskorrektur ausstellen …
              </button>
            )}
            <ul className="divide-y divide-line">
              {rueckgaben.map((r) => (
                <li key={r.id}>
                  <div className="rechnung-detail-zeile">
                    <span className="text-ink">
                      {menge(r.menge, r.einheit)} {r.artikel}
                      <span className="block text-meta text-ink-muted">zurück am {datumAusMs(r.am)}</span>
                      {r.geklaertAm && (
                        <span className="block text-meta text-ink-muted">
                          Geklärt am {datumAusMs(r.geklaertAm)}{r.geklaertVonName ? ` von ${r.geklaertVonName}` : ''}: {r.vermerk}
                        </span>
                      )}
                    </span>
                    {r.netto != null && <span className="rechnung-detail-betrag">{euro(r.netto)} netto</span>}
                  </div>
                  {/* Mit einer Korrektur geklärt: wieder offen wird sie nur mit deren Aufhebung. */}
                  {onRueckgabe && !(r.geklaertAm && /^Rechnungskorrektur (\S+)$/.test(r.vermerk ?? '')
                    && (inv.korrekturNummern ?? '').includes(r.vermerk!.split(' ')[1])) && (
                    <button type="button" className="link inline-flex min-h-touch items-center text-meta" onClick={() => onRueckgabe(r)}>
                      {r.geklaertAm ? 'Wieder öffnen …' : 'Als geklärt vermerken …'}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {verlauf}
      </div>
    </BottomSheet>
  );
}
