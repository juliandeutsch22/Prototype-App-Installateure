import { useEffect, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { postenNeuLaden } from '@/app/offenePosten';
import { zahlungsstapelMitTag } from '@/lib/db/exportUebergaben';
import { deleteZahlung, guthabenUmbuchen, listZahlungen } from '@/lib/db/zahlungen';
import type { WithId } from '@/lib/db/core';
import type { ExportUebergabe, Invoice, RechnungsKopf, Zahlungseingang } from '@/types';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import { FormGrid, InputField, SelectField } from '@/components/Field';
import Hinweiszeile from '@/components/Hinweiszeile';
import InfoHint from '@/components/InfoHint';
import { List, ListRow } from '@/components/ListRow';
import Schalter from '@/components/Schalter';
import { LoeschenKnopf } from '@/components/Symbolknoepfe';
import { useToast } from '@/components/Toast';
import Angaben from '@/components/Angaben';
import ZahlFeld from '@/components/ZahlFeld';
import { cent, euro } from '@/lib/betrag';
import { datumAT } from '@/lib/datum';
import { grundAus } from '@/lib/fehlerGrund';
import { prozent } from '@/lib/menge';
import { preisAlsText, zahlOder } from '@/lib/zahl';
import { zugesagterSkonto } from './skonto';
import { wienerTag } from './stornoBelegTag';
import { offenerRuecklass, ruecklassFaelligAm, zahlstand } from './zahlstand';

type Richtung = 'eingang' | 'rueckzahlung';

/**
 * Das Fenster „Zahlungen“, aus der Rechnungsansicht herausgelöst (Durchsicht
 * 23.11.2026, L-12). Nur die Darstellung: der Zustand bleibt in
 * `InvoicesView`, weil das Speichern, die Vorschläge und das Angebot zum
 * Umbuchen nach einem Storno dieselben Werte lesen und setzen.
 */
export default function ZahlungFenster({
  zahlungFuer,
  setZahlungFuer,
  zahlungsStand,
  zahlungen,
  setZahlungen,
  zahlungSpeichern,
  zRichtung,
  setZRichtung,
  zDatum,
  setZDatum,
  zBetrag,
  setZBetrag,
  zArt,
  setZArt,
  zHinweis,
  setZHinweis,
  zSkonto,
  setZSkonto,
  skontoAngebot,
  zMahnFeld,
  zMahnText,
  setZMahnTeil,
  zMahnforderung,
  mahnkostenOffen,
  mahnkostenBezahlt,
  zGuthaben,
  zUeberschuss,
  zFehler,
  setZFehler,
  zLoeschen,
  setZLoeschen,
  invoices,
  offeneRechnungen,
  offeneNeuLaden,
  zahlungsVersuch,
  neuerZahlungsVersuch,
  umbuchungZiel,
  setUmbuchungZiel,
  umbuchungBetrag,
  setUmbuchungBetrag,
  umbuchungLaeuft,
  setUmbuchungLaeuft,
}: {
  zahlungFuer: WithId<Invoice> | null;
  setZahlungFuer: (inv: null) => void;
  zahlungsStand: WithId<Invoice> | null;
  zahlungen: WithId<Zahlungseingang>[] | null;
  setZahlungen: Dispatch<SetStateAction<WithId<Zahlungseingang>[] | null>>;
  zahlungSpeichern: () => Promise<void>;
  zRichtung: Richtung;
  setZRichtung: (richtung: Richtung) => void;
  zDatum: string;
  setZDatum: (datum: string) => void;
  zBetrag: string;
  setZBetrag: (betrag: string) => void;
  zArt: Zahlungseingang['art'];
  setZArt: (art: Zahlungseingang['art']) => void;
  zHinweis: string;
  setZHinweis: (hinweis: string) => void;
  zSkonto: boolean;
  setZSkonto: (an: boolean) => void;
  skontoAngebot: number | null;
  zMahnFeld: boolean;
  zMahnText: string;
  setZMahnTeil: (text: string | null) => void;
  zMahnforderung: number;
  mahnkostenOffen: number;
  mahnkostenBezahlt: number;
  zGuthaben: number;
  zUeberschuss: { betrag: string; mehr: number } | null;
  zFehler: string | null;
  setZFehler: (fehler: string | null) => void;
  zLoeschen: string | null;
  setZLoeschen: (id: string | null) => void;
  invoices: WithId<RechnungsKopf>[];
  offeneRechnungen: WithId<RechnungsKopf>[];
  offeneNeuLaden: () => void;
  /** Die Kennungen dieser Eingabe — der zweite Versuch bucht damit nicht doppelt (G1, V1). */
  zahlungsVersuch: MutableRefObject<{ kennungen: string[] }>;
  neuerZahlungsVersuch: (rechnung: string) => void;
  umbuchungZiel: string;
  setUmbuchungZiel: (id: string) => void;
  umbuchungBetrag: string;
  setUmbuchungBetrag: (betrag: string) => void;
  umbuchungLaeuft: boolean;
  setUmbuchungLaeuft: (laeuft: boolean) => void;
}) {
  const toast = useToast();
  /*
    LIEGT DIE ZAHLUNG SCHON BEI DER KANZLEI? (G-9) Gefragt wird erst bei der
    Rückfrage zum Löschen. Lässt es sich nicht laden, steht das Feld für den
    Grund trotzdem da: die Datenbank weist ohne ihn ab, wenn es so ist.
  */
  const [uebergeben, setUebergeben] = useState<ExportUebergabe | 'unbekannt' | null>(null);
  const [loeschGrund, setLoeschGrund] = useState('');
  const zumLoeschen = zahlungen?.find((z) => z.id === zLoeschen);
  const loeschTag = zumLoeschen?.datum;
  const loeschBetrieb = zahlungFuer?.companyId;
  useEffect(() => {
    setUebergeben(null);
    setLoeschGrund('');
    if (!zLoeschen || !loeschTag || !loeschBetrieb) return;
    let weg = false;
    zahlungsstapelMitTag(loeschBetrieb, loeschTag)
      .then((u) => { if (!weg) setUebergeben(u); })
      .catch(() => { if (!weg) setUebergeben('unbekannt'); });
    return () => { weg = true; };
  }, [zLoeschen, loeschTag, loeschBetrieb]);
  /** Trägt der Betrag ein Minus, ist es eine Rücklastschrift — auch von Hand getippt. */
  const istRueckbuchung = zRichtung === 'eingang' && zBetrag.trim().startsWith('-');
  /*
    DIE LETZTE ZAHLUNG ÜBER DIE BANK, mit dem Anteil, der dabei auf Mahnspesen
    und Zinsen ging — die Bank holt die ganze Überweisung zurück. Skonto,
    Umbuchung und Bargeld kann sie nicht zurückholen.
  */
  const letzterEingang = (() => {
    const ueberBank = (zahlungen ?? []).filter((z) => z.betrag > 0 && (z.art === 'Mahnkosten'
      ? z.geldweg !== 'Bar'
      : z.art === 'Überweisung' || z.art === 'Karte' || z.art === 'Sonstiges'));
    const tag = ueberBank.reduce((spaet, z) => (z.datum > spaet ? z.datum : spaet), '');
    const amTag = ueberBank.filter((z) => z.datum === tag);
    const rechnung = amTag.find((z) => z.art !== 'Mahnkosten')?.betrag ?? 0;
    const mahnkosten = amTag.find((z) => z.art === 'Mahnkosten')?.betrag ?? 0;
    return tag ? { betrag: cent(rechnung + mahnkosten), mahnkosten } : null;
  })();
  /*
    DER SKONTO ÜBERLEBT DIE RÜCKLASTSCHRIFT (Dezember 2026, G5). Ob er dann
    zurückgenommen gehört und in welchem Monat, entscheidet der Betrieb mit
    seiner Steuerberatung — Senklot löscht ihn nicht. Es sagt nur, dass er
    noch abgezogen ist; sonst mahnt der Betrieb den kleineren Betrag, ohne es
    zu merken.
  */
  const skontoGebucht = cent((zahlungen ?? []).reduce((summe, z) => summe + (z.art === 'Skonto' ? z.betrag : 0), 0));
  const skontoTrotzRueckbuchung = skontoGebucht > 0 && (istRueckbuchung || (!!zahlungsStand && zahlstand(zahlungsStand).rest > 0
    && (zahlungen ?? []).some((z) => z.betrag < 0 && !z.umbuchung && z.art !== 'Mahnkosten' && z.art !== 'Rechnungskorrektur')));
  return (
    <>
      {/*
        ZAHLUNGSEINGÄNGE — ERFASSEN UND NACHSEHEN IN EINEM FENSTER.

        Getrennt wäre es zwei Wege für eine Frage: wer eine Zahlung einträgt,
        will im selben Moment sehen, was schon da war — sonst bucht er die
        Überweisung vom Dienstag ein zweites Mal ein.
      */}
      <ConfirmDialog
        open={!!zahlungFuer}
        title={zahlungFuer ? `Zahlungen — ${zahlungFuer.invoiceNumber}` : 'Zahlungen'}
        message={zahlungFuer?.customerName ?? ''}
        // Die Rückfrage „mehr als offen“ beantwortet kein zweites Enter — dort wird bewusst gedrückt.
        mitEnter={zUeberschuss?.betrag !== zBetrag}
        confirmLabel={zRichtung === 'rueckzahlung'
          ? 'Rückzahlung buchen'
          : zUeberschuss?.betrag === zBetrag ? 'Als Guthaben buchen' : 'Zahlung eintragen'}
        confirmTone="primary"
        onCancel={() => setZahlungFuer(null)}
        onConfirm={zahlungSpeichern}
      >
        {/*
          WORUM ES GEHT, ALS KENNWERTE wie im Rechnungsfenster (D3-P4). „Offen“
          steht nur da, wenn es vom Rechnungsbetrag abweicht (D3-T7): solange
          nichts eingegangen ist, sagt das der Satz unter „Bisher eingegangen“ —
          derselbe Betrag zweimal nebeneinander sagte es nicht.
        */}
        {zahlungFuer && zahlungsStand && (() => {
          const { rest, guthaben } = zahlstand(zahlungsStand);
          return (
            <dl className="rechnung-stand mb-3" aria-label="Stand der Rechnung">
              <div className="rechnung-stand-punkt">
                <dt className="rechnung-stand-name">Rechnungsbetrag</dt>
                <dd className="rechnung-stand-betrag">{euro(zahlungFuer.totalBrutto)}</dd>
              </div>
              {(guthaben > 0 || rest !== zahlungFuer.totalBrutto) && (
                <div className="rechnung-stand-punkt">
                  <dt className="rechnung-stand-name">{guthaben > 0 ? 'Guthaben' : 'Offen'}</dt>
                  <dd className="rechnung-stand-betrag">{euro(guthaben > 0 ? guthaben : rest)}</dd>
                </div>
              )}
            </dl>
          );
        })()}
        {/*
          „SCHON BEZAHLT“ AUS DEM STAND IM DIALOG (Testbericht Runde 6, G22),
          nicht aus dem vom Öffnen: nach dem Löschen von Skonto und Zahlung
          stand der Satz weiter über „offen € 2.729,94“.
        */}
        {zahlungFuer && zahlungsStand && zRichtung === 'eingang' && (zahlungFuer.paymentStatus === 'Storniert'
          || zahlstand(zahlungsStand).rest <= 0) && (
          <div className="mb-3">
            <Hinweiszeile stufe="warn">
              <p>
                {zahlungFuer.paymentStatus === 'Storniert'
                  ? 'Diese Rechnung ist storniert. Eine Zahlung hierauf wird zum Guthaben des Kunden.'
                  : mahnkostenOffen > 0
                    ? `Diese Rechnung ist schon bezahlt. Eine weitere Zahlung gilt bis ${euro(mahnkostenOffen)} als Mahnspesen und Zinsen der letzten Mahnung, darüber als Guthaben des Kunden.`
                    : 'Diese Rechnung ist schon bezahlt. Eine weitere Zahlung wird zum Guthaben des Kunden.'}
              </p>
            </Hinweiszeile>
          </div>
        )}
        {(zGuthaben > 0 || zRichtung === 'rueckzahlung') && (
          <div className="mb-3">
            <SelectField
              id="z-richtung"
              label="Richtung"
              value={zRichtung}
              onChange={(e) => {
                const neu = e.target.value as 'eingang' | 'rueckzahlung';
                setZRichtung(neu);
                setZSkonto(false);
                setZFehler(null);
                if (neu === 'rueckzahlung') setZBetrag(preisAlsText(cent(zGuthaben)));
              }}
            >
              <option value="eingang">Zahlungseingang vom Kunden</option>
              <option value="rueckzahlung">Rückzahlung an den Kunden (Zahlungsausgang)</option>
            </SelectField>
          </div>
        )}
        <FormGrid cols={2}>
          <InputField
            id="z-datum"
            label="Datum"
            type="date"
            value={zDatum}
            onChange={(e) => setZDatum(e.target.value)}
            required
            pflicht
          />
          <ZahlFeld
            id="z-betrag"
            label={zRichtung === 'rueckzahlung' ? 'Zurückgezahlt (€)' : 'Betrag (€)'}
            negativ={zRichtung === 'eingang'}
            // Fast immer ein positiver Betrag: die Zifferntastatur bleibt (D1-A22, Regel 11 — sonst ein Tipp mehr je Zahlung).
            tastatur="komma"
            value={zBetrag}
            onChange={(text) => setZBetrag(text)}
            required
            pflicht
          />
          <SelectField
            id="z-art"
            label="Art"
            value={zArt}
            onChange={(e) => setZArt(e.target.value as Zahlungseingang['art'])}
          >
            {(['Überweisung', 'Bar', 'Karte', 'Sonstiges'] as const).map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </SelectField>
          <InputField
            id="z-hinweis"
            label="Hinweis"
            value={zHinweis}
            onChange={(e) => setZHinweis(e.target.value)}
            placeholder="z. B. Kontoauszug 14"
          />
        </FormGrid>
        {/*
          DIE RÜCKLASTSCHRIFT OHNE MINUSTASTE (Durchsicht 23.11.2026, aus Paket
          10). Sie ist ein Eingang mit Minus — und die Zifferntastatur des
          iPhones hat keines. Der Schalter setzt es; vorgeschlagen ist die
          letzte Zahlung, denn die Bank bucht sie ganz zurück. Er steht nur da,
          wo etwas eingegangen ist, das zurückgehen kann.
        */}
        {zRichtung === 'eingang' && (letzterEingang || istRueckbuchung) && (
          <div className="mt-2">
            <Schalter
              id="z-rueckbuchung"
              label="Rücklastschrift: die Bank hat eine Zahlung zurückgeholt"
              an={istRueckbuchung}
              onChange={(an) => {
                setZSkonto(false);
                setZFehler(null);
                const rest = zahlungsStand ? zahlstand(zahlungsStand).rest : 0;
                const zurueck = an && letzterEingang;
                setZBetrag(zurueck ? `-${preisAlsText(zurueck.betrag)}` : rest > 0 ? preisAlsText(cent(rest)) : '');
                setZMahnTeil(zurueck && zurueck.mahnkosten > 0 ? `-${preisAlsText(zurueck.mahnkosten)}` : null);
              }}
            />
          </div>
        )}
        {zRichtung === 'eingang' && skontoTrotzRueckbuchung && (
          <p className="mt-2 text-meta text-ink-muted">
            Der Skonto von {euro(skontoGebucht)} bleibt abgezogen, bis sein Eintrag unten gelöscht wird.
          </p>
        )}
        {/*
          SENKLOT IST KEINE REGISTRIERKASSE. Bar und Karte sind Barumsätze
          (§ 131b BAO); den Beleg dafür erteilt die Kasse des Betriebs. Ohne
          den Satz läge der Schluss nahe, mit dem Eintrag hier sei die
          Belegerteilungspflicht erfüllt.
        */}
        {zRichtung === 'eingang' && (zArt === 'Bar' || zArt === 'Karte') && (
          <p className="mt-2 text-meta text-ink-muted">
            Den Beleg für Bar- und Kartenzahlungen erteilt die Registrierkasse des Betriebs.
            Senklot vermerkt nur die Zahlung.
          </p>
        )}
        {/* Aus dem Stand im Fenster wie „Offen“ darüber (Dezember 2026, V2) — nicht aus dem vom Öffnen. */}
        {zahlungsStand && zRichtung === 'eingang' && offenerRuecklass(zahlungsStand) > 0 && (
          <p className="mt-2 text-meta text-ink-muted">
            Davon {zahlungsStand.ruecklassArt === 'deckung' ? 'Deckungsrücklass' : 'Haftrücklass'}{' '}
            {euro(offenerRuecklass(zahlungsStand))}, fällig am {datumAT(ruecklassFaelligAm(zahlungsStand) ?? '')}.
          </p>
        )}
        {zahlungFuer?.skontoProzent && zahlungFuer.skontoBis && (
          <p className="mt-2 text-meta text-ink-muted">
            Zugesagt: {prozent(zahlungFuer.skontoProzent)}{' '}
            Skonto ({euro(zugesagterSkonto(zahlungFuer))}) bei Zahlung bis {datumAT(zahlungFuer.skontoBis)}.
          </p>
        )}
        {skontoAngebot != null && (
          <div className="mt-2">
            <Schalter
              id="z-skonto"
              label={`Den Rest von ${euro(skontoAngebot)} als Skonto ausgleichen`}
              an={zSkonto}
              onChange={(wert) => setZSkonto(wert)}
            />
          </div>
        )}
        {zMahnFeld && (
          <div className="mt-3">
            <ZahlFeld
              id="z-mahnkosten"
              label="Davon Mahnspesen und Zinsen (€)"
              negativ
              // Zurückgeholte Mahnspesen tragen ein Minus: dann die volle Tastatur, sonst die Ziffern.
              tastatur={istRueckbuchung ? 'vorzeichen' : 'komma'}
              value={zMahnText}
              onChange={(text) => setZMahnTeil(text)}
            />
            <p className="mt-1 text-meta text-ink-muted">
              Die letzte Mahnung forderte {euro(zMahnforderung)} an Mahnspesen und Zinsen
              {mahnkostenBezahlt > 0 ? `, davon sind ${euro(mahnkostenBezahlt)} eingegangen` : ''}.
              Dieser Anteil zählt nicht auf die Rechnung, sondern als eigener Ertrag.
            </p>
          </div>
        )}
        <InfoHint about="der Betrag">
          Vorausgefüllt steht der offene Rest, weil er fast immer stimmt. Bei einer Teilzahlung
          wird er überschrieben. Ein Guthaben des Kunden wird als Rückzahlung gebucht; eine
          Rücklastschrift ist ein Eingang mit Minus — sie öffnet den Betrag wieder. Nach einer Mahnung teilt der Dialog auf:
          der Rest auf die Rechnung, was darüber hinausgeht bis zu dem, was die letzte Mahnung an
          Mahnspesen und Zinsen gefordert hat, als „Mahnspesen und Zinsen“ — erst was dann noch
          bleibt, ist ein Guthaben.
        </InfoHint>

        {zUeberschuss && zUeberschuss.betrag === zBetrag && zRichtung === 'eingang' && (
          <div className="mt-3">
            <Hinweiszeile stufe="warn" role="alert">
              <p>
                Das sind {euro(zUeberschuss.mehr)} mehr als offen — als Guthaben des Kunden buchen? Sonst den
                Betrag berichtigen.
              </p>
            </Hinweiszeile>
          </div>
        )}
        {zFehler && <p className="mt-3 text-meta text-danger">{zFehler}</p>}

        {/*
          GUTHABEN MIT EINER NEUEN RECHNUNG VERRECHNEN (V7) — die Zusage der
          Stornorechnung. Ein Vorgang statt Rückzahlung hier und Eingang dort;
          im Zahlungsstapel eine Umbuchung, keine zwei Bankzeilen.
        */}
        {zahlungsStand && zahlungen && zahlstand(zahlungsStand).guthaben > 0 && (() => {
          const guthaben = zahlstand(zahlungsStand).guthaben;
          const kunde = zahlungsStand.customerName.trim().toLowerCase();
          const ziele = [...new Map([...offeneRechnungen, ...invoices].map((r) => [r.id, r])).values()]
            .filter((r) => r.id !== zahlungsStand.id && r.paymentStatus !== 'Storniert'
              // Zwei Kunden heißen gleich, oder einer wurde umbenannt: die Kennung entscheidet, wo beide sie tragen (E-B9).
              && (r.customerId && zahlungsStand.customerId ? r.customerId === zahlungsStand.customerId : r.customerName.trim().toLowerCase() === kunde)
              && zahlstand(r).rest > 0)
            .sort((a, b) => b.invoiceNumber.localeCompare(a.invoiceNumber));
          return (
            // Ein eigener Vorgang mit eigenem Knopf: Enter hier trägt nicht die Zahlung darüber ein.
            <div className="mt-4" onKeyDown={(e) => { if (e.key === 'Enter') e.stopPropagation(); }}>
              <p className="teil-titel">Mit einer offenen Rechnung verrechnen</p>
              {ziele.length === 0 ? (
                <p className="text-meta text-ink-muted">
                  {zahlungsStand.customerName} hat keine offene Rechnung. Das Guthaben von {euro(guthaben)} lässt sich
                  zurückzahlen oder später mit der nächsten Rechnung verrechnen.
                </p>
              ) : (
                <div className="space-y-3">
                  <SelectField
                    id="umbuchung-ziel"
                    label="Auf Rechnung"
                    value={umbuchungZiel}
                    onChange={(e) => {
                      setUmbuchungZiel(e.target.value);
                      const ziel = ziele.find((r) => r.id === e.target.value);
                      setUmbuchungBetrag(ziel ? preisAlsText(cent(Math.min(guthaben, zahlstand(ziel).rest))) : '');
                    }}
                  >
                    <option value="">Rechnung wählen …</option>
                    {ziele.map((r) => (
                      <option key={r.id} value={r.id}>{`${r.invoiceNumber} · offen ${euro(zahlstand(r).rest)}`}</option>
                    ))}
                  </SelectField>
                  <InputField
                    id="umbuchung-betrag"
                    label="Betrag"
                    tastatur="komma"
                    value={umbuchungBetrag}
                    onChange={(e) => setUmbuchungBetrag(e.target.value)}
                  />
                  <Button
                    variant="secondary"
                    loading={umbuchungLaeuft}
                    disabled={!umbuchungZiel || !(zahlOder(umbuchungBetrag, 0) > 0)}
                    onClick={async () => {
                      if (umbuchungLaeuft) return;
                      const ziel = ziele.find((r) => r.id === umbuchungZiel);
                      if (!ziel) return;
                      setUmbuchungLaeuft(true);
                      setZFehler(null);
                      try {
                        await guthabenUmbuchen(zahlungsStand.id, ziel.id, cent(zahlOder(umbuchungBetrag, 0)),
                          zahlungsVersuch.current.kennungen[0]);
                      } catch (e) {
                        // Der vorige Versuch ist doch angekommen, mit anderen Angaben: zeigen, bevor neu umgebucht wird.
                        if ((e as { code?: string }).code === 'SL409') {
                          await listZahlungen(zahlungsStand.companyId, zahlungsStand.id).then((liste) => {
                            setZahlungen(liste);
                            neuerZahlungsVersuch(zahlungsStand.id);
                          }, () => undefined);
                        }
                        setZFehler(grundAus(e, 'Das Guthaben konnte nicht umgebucht werden.'));
                        setUmbuchungLaeuft(false);
                        return;
                      }
                      neuerZahlungsVersuch(zahlungsStand.id);
                      setUmbuchungLaeuft(false);
                      setUmbuchungZiel('');
                      setUmbuchungBetrag('');
                      toast.success(`Guthaben auf ${ziel.invoiceNumber} umgebucht`);
                      offeneNeuLaden();
                      void postenNeuLaden();
                      try {
                        setZahlungen(await listZahlungen(zahlungsStand.companyId, zahlungsStand.id));
                      } catch {
                        setZFehler('Umgebucht — die Liste konnte aber nicht neu geladen werden.');
                      }
                    }}
                  >
                    Guthaben umbuchen
                  </Button>
                </div>
              )}
            </div>
          );
        })()}

        <div className="mt-4">
          <p className="teil-titel">Bisher eingegangen</p>
          {zahlungen === null ? (
            <p className="text-fliess text-ink-muted">Wird geladen …</p>
          ) : zahlungen.length === 0 ? (
            <p className="text-fliess text-ink-muted">Auf diese Rechnung ist noch nichts eingegangen.</p>
          ) : (
            <List>
              {zahlungen.map((z) => (
                <ListRow
                  key={z.id}
                  title={<span>{z.art === 'Rechnungskorrektur' ? `${z.betrag < 0 ? 'Aufgehobene Minderung' : 'Minderung'} ${euro(Math.abs(z.betrag))}` : z.betrag < 0 ? `Rückzahlung ${euro(-z.betrag)}` : euro(z.betrag)}</span>}
                  subtitle={
                    <Angaben teile={[
                      datumAT(z.datum),
                      // Der Geldweg bar, mit Karte oder „Sonstiges“ mitbezahlter Mahnkosten (G-4) — Überweisung ohne Zusatz, wie bisher.
                      z.art === 'Mahnkosten'
                        ? `Mahnspesen und Zinsen${z.geldweg === 'Bar' ? ', bar' : z.geldweg === 'Karte' ? ', mit Karte' : z.geldweg === 'Sonstiges' ? ', „Sonstiges“' : ''}`
                        : z.art === 'Umbuchung' ? 'Umbuchung (Löschen nimmt beide Seiten zurück)' : z.art,
                      z.hinweis,
                      z.erfasstVonName ? `erfasst von ${z.erfasstVonName}` : null,
                    ]} />
                  }
                >
                  {/*
                    ZWEI SCHRITTE STATT EINES NESTED DIALOGS. Ein Fenster im
                    Fenster ist auf dem Telefon nicht zu bedienen; eine
                    Rückfrage braucht es trotzdem, denn hier verschwindet
                    Geld aus der Buchhaltung.
                  */}
                  {zLoeschen === z.id ? (
                    <>
                      {/* Liegt der Stapel schon bei der Kanzlei (G-9), geht die Löschung als Nachtrag mit — mit Grund. */}
                      {uebergeben && (
                        <div className="basis-full">
                          <InputField
                            id="zahlung-loeschgrund" label="Grund" pflicht={uebergeben !== 'unbekannt'} maxLength={500} value={loeschGrund}
                            onChange={(e) => setLoeschGrund(e.target.value)}
                            hint={uebergeben === 'unbekannt'
                              ? 'Ob diese Zahlung schon bei der Kanzlei liegt, ließ sich nicht laden. Wenn ja, braucht die Löschung einen Grund.'
                              : `Diese Zahlung ist seit ${datumAT(wienerTag(uebergeben.uebergebenAm))} bei der Kanzlei. Die Löschung geht mit dem nächsten Export als Nachtrag mit.`}
                          />
                        </div>
                      )}
                      <Button
                        variant="danger"
                        disabled={!!uebergeben && uebergeben !== 'unbekannt' && !loeschGrund.trim()}
                        onClick={async () => {
                          setZFehler(null);
                          try {
                            await (loeschGrund.trim() ? deleteZahlung(z.id, loeschGrund.trim()) : deleteZahlung(z.id));
                          } catch (e) {
                            // Ohne Meldung stand die Zeile einfach weiter da (Durchsicht 09.11.2026).
                            setZFehler(grundAus(e, 'Die Zahlung konnte nicht gelöscht werden.'));
                            return;
                          }
                          setZLoeschen(null);
                          toast.success('Zahlung gelöscht');
                          /*
                            GELÖSCHT IST GELÖSCHT, auch wenn das Neuladen danach
                            scheitert: dann fällt die Zeile hier heraus, statt als
                            Zahlung stehen zu bleiben, die es nicht mehr gibt.
                          */
                          setZahlungen((alt) => alt?.filter((x) => x.id !== z.id) ?? alt);
                          if (zahlungFuer) {
                            try {
                              setZahlungen(await listZahlungen(zahlungFuer.companyId, zahlungFuer.id));
                            } catch {
                              setZFehler('Die Zahlung ist gelöscht, die Liste konnte aber nicht neu geladen werden.');
                            }
                          }
                        }}
                      >
                        Ja, löschen
                      </Button>
                      <Button variant="secondary" onClick={() => setZLoeschen(null)}>
                        Abbrechen
                      </Button>
                    </>
                  ) : z.art === 'Rechnungskorrektur' ? null : (
                    <LoeschenKnopf label={`Zahlung vom ${datumAT(z.datum)} löschen`} onClick={() => setZLoeschen(z.id)} />
                  )}
                </ListRow>
              ))}
            </List>
          )}
        </div>
      </ConfirmDialog>
    </>
  );
}
