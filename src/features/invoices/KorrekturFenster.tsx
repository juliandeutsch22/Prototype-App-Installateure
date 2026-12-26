import { useEffect, useRef, useState } from 'react';
import type { WithId } from '@/lib/db/core';
import type { Company, Invoice, Rechnungskorrektur } from '@/types';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import { FormGrid, InputField, SelectField } from '@/components/Field';
import Hinweiszeile from '@/components/Hinweiszeile';
import InfoHint from '@/components/InfoHint';
import { useToast } from '@/components/Toast';
import ZahlFeld from '@/components/ZahlFeld';
import { rechnungskorrekturAufheben, rechnungskorrekturAusstellen, type RueckgabeNachRechnung } from '@/lib/db/invoices';
import { aufStellen, cent, euro } from '@/lib/betrag';
import { grundAus } from '@/lib/fehlerGrund';
import { menge } from '@/lib/menge';
import { leseZahl, preisAlsText, zahlAlsText, zahlOder } from '@/lib/zahl';
import { korrekturPdfLaden } from './belegeLaden';
import { gleicheBaustelle } from './sammelrechnung';
import { istPreiszeile, positionNetto } from './totals';
import { zahlstand } from './zahlstand';

export type KorrekturFall =
  | { art: 'ausstellen'; inv: WithId<Invoice>; rueckgaben?: RueckgabeNachRechnung[] }
  | { art: 'aufheben'; inv: WithId<Invoice>; korrektur: Rechnungskorrektur };

/** Eine Zeile der Minderung, solange sie bearbeitet wird — Zahlen als Text, wie getippt. */
interface Zeile {
  id: string;
  /** Die Position der Rechnung (Stelle in `positions`) oder leer für einen freien Text. */
  position: string;
  label: string;
  qty: string;
  unit: string;
  preis: string;
  /** Auf einer Sammelrechnung die Baustelle, deren Betrag sich mindert — leer, solange sie niemand gewählt hat. */
  baustelle: string;
  /** Die Rückgabe, die mit dieser Zeile geklärt ist. */
  retoure?: string;
}

const neueZeile = (mehr: Partial<Zeile> = {}): Zeile => ({
  id: crypto.randomUUID(), position: '', label: '', qty: '1', unit: 'Pauschale', preis: '', baustelle: '', ...mehr,
});

/**
 * Der Preis je Einheit, wie der Kunde ihn schuldet: nach dem Rabatt der
 * Position und dem anteiligen Rabatt der Rechnung. Mit dem Listenpreis
 * bekäme er für ein zurückgegebenes Stück mehr zurück, als er dafür zahlt.
 * Auf einer Sammelrechnung gilt der Nachlass ihrer Baustelle.
 */
function preisNachRabatt(inv: Invoice, zeile: { netto?: number; menge: number }, baustelle?: string | null): number {
  const teil = inv.baustellen?.find((b) => gleicheBaustelle(b.projectNumber, baustelle));
  const anteil = teil ? teil.netto / (teil.netto + teil.nachlass) : inv.subtotalNetto && inv.discountAmount ? 1 - inv.discountAmount / inv.subtotalNetto : 1;
  return zeile.netto && zeile.menge ? aufStellen((zeile.netto / zeile.menge) * anteil, 4) : 0;
}

/**
 * DIE RECHNUNGSKORREKTUR AUSSTELLEN ODER AUFHEBEN (G-10 Teil 2, K-10).
 *
 * Der Weg für alles, was WENIGER wird, ohne dass die Rechnung selbst falsch
 * war: Ware kam zurück, ein Nachlass wurde zugesagt. Beträge, Steuer und
 * Nummer setzt die Datenbank; die Vorschau rechnet nur dasselbe vor.
 */
export default function KorrekturFenster({ fall, company, betriebsSatz, praefix, abgezogenVon, prueftNoch, onClose }: {
  fall: KorrekturFall | null;
  company: Company | null;
  /** Für Altdaten ohne eigenen Steuersatz — wie in der Datenbank. */
  betriebsSatz: number;
  praefix: string;
  /** Die Schlussrechnung, die diese Rechnung abzieht: dann wird dort korrigiert. */
  abgezogenVon: string | null;
  prueftNoch: boolean;
  onClose: () => void;
}) {
  const toast = useToast();
  const [zeilen, setZeilen] = useState<Zeile[]>([]);
  const [grund, setGrund] = useState('');
  const versuch = useRef('');
  // Beim Schließen läuft der Dialog noch aus — bis dahin behält er seinen Inhalt.
  const [zuletzt, setZuletzt] = useState<KorrekturFall | null>(null);
  useEffect(() => {
    if (!fall) return;
    setZuletzt(fall);
    versuch.current = crypto.randomUUID();
    const rueck = fall.art === 'ausstellen' ? fall.rueckgaben ?? [] : [];
    setGrund(rueck.length > 0 ? 'Rückgabe von Material' : '');
    setZeilen(rueck.length > 0
      ? rueck.map((r) => neueZeile({
          label: `Rückgabe ${r.artikel}`, qty: zahlAlsText(r.menge), unit: r.einheit,
          preis: r.netto ? preisAlsText(preisNachRabatt(fall.inv, r, r.projectNumber)) : '', retoure: r.id,
          baustelle: fall.inv.baustellen?.find((b) => gleicheBaustelle(b.projectNumber, r.projectNumber))?.projectNumber ?? '',
        }))
      : [neueZeile()]);
  }, [fall]);
  const f = fall ?? zuletzt;
  if (!f) return null;
  const inv = f.inv;

  const pdf = (k: Rechnungskorrektur, aufgehoben?: Rechnungskorrektur) => {
    if (!company) return;
    void korrekturPdfLaden(company, inv, k, aufgehoben)
      .catch((err: unknown) => toast.error(grundAus(err, 'Das PDF konnte nicht erzeugt werden.')));
  };

  if (f.art === 'aufheben') {
    const k = f.korrektur;
    return (
      <ConfirmDialog
        open={!!fall}
        title="Rechnungskorrektur aufheben?"
        message={`${k.nummer} zu ${inv.invoiceNumber} bleibt als Beleg stehen; aufgehoben wird sie mit einem eigenen, mit der nächsten Nummer aus dem Rechnungskreis. Die Rechnung steigt damit wieder um ${euro(-k.brutto)}.`}
        confirmLabel="Aufheben"
        confirmTone="primary"
        onCancel={onClose}
        onConfirm={async () => {
          if (!grund.trim()) throw new Error('Bitte einen Grund angeben — er steht auf dem Beleg.');
          const neu = await rechnungskorrekturAufheben({ korrekturId: k.id, grund: grund.trim(), praefix, versuch: versuch.current });
          toast.success(`${k.nummer} aufgehoben mit ${neu.nummer}`, { label: 'PDF laden', onClick: () => pdf(neu, k) });
          onClose();
        }}
      >
        <InputField id="korrektur-grund" label="Grund" required pflicht maxLength={500} value={grund}
          onChange={(e) => setGrund(e.target.value)} placeholder="z. B. Ware war doch nicht zurück" hint="Steht auf dem Beleg." />
      </ConfirmDialog>
    );
  }

  const positionen = (inv.positions ?? []).map((p, i) => ({ p, i })).filter(({ p }) => istPreiszeile(p) && p.netto > 0 && p.qty > 0);
  const wahlen = (liste: typeof positionen) => liste.map(({ p, i }) => (
    <option key={i} value={String(i)}>{`${p.label} (${menge(p.qty, p.unit)})`}</option>
  ));
  const aendern = (id: string, neu: Partial<Zeile>) => setZeilen((alt) => alt.map((z) => (z.id === id ? { ...z, ...neu } : z)));

  // Dieselbe Rechnung wie `rechnungskorrektur_ausstellen` — dort gilt sie, hier steht sie zur Ansicht.
  const satz = inv.reverseCharge ? 0 : inv.vatRate ?? betriebsSatz;
  const summe = (von: Zeile[]) => cent(von.reduce((s, z) => s + positionNetto(zahlOder(z.qty, 0), zahlOder(z.preis, 0)), 0));
  const netto = summe(zeilen);
  const restNetto = cent((inv.gesamtNetto ?? inv.totalNetto) - (inv.korrekturNetto ?? 0));
  const restVat = cent((inv.gesamtVat ?? inv.totalVat) - (inv.korrekturVat ?? 0));
  const steuer = netto === restNetto ? restVat : Math.min(cent(netto * satz), restVat);
  const brutto = cent(netto + steuer);
  const danach = zahlstand({
    ...inv,
    korrekturBrutto: cent((inv.korrekturBrutto ?? 0) + brutto),
    bezahltBetrag: cent((inv.bezahltBetrag ?? 0) + brutto),
  });
  // Auf einer Sammelrechnung endet die Minderung an der Baustelle, nicht erst an der ganzen Rechnung.
  const ueberzogen = inv.baustellen
    ?.map((b) => ({ nummer: b.projectNumber, rest: cent(b.netto - (inv.korrekturBaustellen?.[b.projectNumber] ?? 0)) }))
    .find((b) => summe(zeilen.filter((z) => z.baustelle === b.nummer)) > b.rest);
  const zuViel = netto > restNetto || !!ueberzogen;

  return (
    <ConfirmDialog
      open={!!fall}
      title={abgezogenVon ? 'Korrektur hier nicht möglich' : `Rechnungskorrektur zu ${inv.invoiceNumber}`}
      message={abgezogenVon ? '' : inv.customerName}
      confirmLabel="Ausstellen"
      confirmTone="primary"
      gesperrt={!!abgezogenVon || prueftNoch || zuViel}
      onCancel={onClose}
      onConfirm={async () => {
        if (!grund.trim()) throw new Error('Bitte einen Grund angeben — er steht auf dem Beleg.');
        const fertig = zeilen.map((z, i) => {
          const qty = leseZahl(z.qty, { stellen: 3 });
          const preis = leseZahl(z.preis, { stellen: 4 });
          const wo = zeilen.length > 1 ? `Position ${i + 1}: ` : '';
          if (!z.label.trim()) throw new Error(`${wo}Bitte angeben, was gemindert wird.`);
          if (qty.fehler || preis.fehler) throw new Error(`${wo}${qty.fehler ?? preis.fehler}`);
          if (!((qty.wert ?? 0) > 0) || !((preis.wert ?? 0) > 0)) throw new Error(`${wo}Menge und Einzelpreis müssen über null liegen.`);
          if (inv.baustellen && !z.baustelle) throw new Error(`${wo}Bitte die Baustelle wählen, deren Betrag sich mindert.`);
          return {
            label: z.label.trim(), qty: qty.wert!, unit: z.unit.trim() || 'Pauschale', unitPrice: preis.wert!,
            ...(inv.baustellen ? { projectNumber: z.baustelle } : {}),
          };
        });
        const neu = await rechnungskorrekturAusstellen({
          rechnungId: inv.id, grund: grund.trim(), positionen: fertig, praefix, versuch: versuch.current,
          retouren: zeilen.flatMap((z) => (z.retoure ? [z.retoure] : [])),
        });
        /*
          DIE VORIGE ANTWORT GING VERLOREN, danach wurde geändert: die
          Datenbank gibt den Beleg des ersten Versuchs zurück, keinen zweiten.
          Das muss dastehen, sonst hielte man die neuen Angaben für verbucht.
        */
        if (cent(neu.netto + netto) !== 0 || neu.grund !== grund.trim()) {
          throw new Error(`Die vorige Eingabe ist doch angekommen: ${neu.nummer} über ${euro(-neu.brutto)} („${neu.grund}“). Dieses Fenster bitte schließen und den Beleg an der Rechnung prüfen.`);
        }
        toast.success(`Rechnungskorrektur ${neu.nummer} ausgestellt`, { label: 'PDF laden', onClick: () => pdf(neu) });
        onClose();
      }}
    >
      {abgezogenVon ? (
        <Hinweiszeile stufe="warn">
          <p>
            {`Die Schlussrechnung ${abgezogenVon} zieht ${inv.invoiceNumber} ab. Was daran weniger wird, gehört deshalb auf eine Korrektur zu ${abgezogenVon}.`}
          </p>
        </Hinweiszeile>
      ) : (
        <div className="space-y-4">
          {zeilen.map((z, i) => {
            const nr = zeilen.length > 1 ? ` ${i + 1}` : '';
            return (
              <div key={z.id} className="space-y-3">
                {!z.retoure && positionen.length > 0 && (
                  <SelectField
                    id={`korrektur-position-${i}`}
                    label={`Was wird gemindert${nr}`}
                    value={z.position}
                    onChange={(e) => {
                      const wahl = positionen.find((x) => String(x.i) === e.target.value);
                      aendern(z.id, wahl
                        ? {
                            position: e.target.value, label: wahl.p.label, qty: zahlAlsText(wahl.p.qty),
                            unit: wahl.p.unit, preis: preisAlsText(preisNachRabatt(inv, { netto: wahl.p.netto, menge: wahl.p.qty }, wahl.p.projectNumber)),
                            baustelle: inv.baustellen?.find((b) => gleicheBaustelle(b.projectNumber, wahl.p.projectNumber))?.projectNumber ?? '',
                          }
                        : { position: '', label: '', qty: '1', unit: 'Pauschale', preis: '', baustelle: '' });
                    }}
                  >
                    <option value="">Nachlass oder anderes</option>
                    {inv.baustellen
                      ? inv.baustellen.map((b) => (
                          <optgroup key={b.projectNumber} label={`Baustelle ${b.projectNumber}`}>
                            {wahlen(positionen.filter(({ p }) => gleicheBaustelle(p.projectNumber, b.projectNumber)))}
                          </optgroup>
                        ))
                      : wahlen(positionen)}
                  </SelectField>
                )}
                {inv.baustellen && z.position === '' && (
                  <SelectField id={`korrektur-baustelle-${i}`} label={`Baustelle${nr}`} value={z.baustelle} onChange={(e) => aendern(z.id, { baustelle: e.target.value })}>
                    <option value="">Bitte wählen</option>
                    {inv.baustellen.map((b) => <option key={b.projectNumber} value={b.projectNumber}>{b.projectNumber}</option>)}
                  </SelectField>
                )}
                {z.position === '' && (
                  <InputField
                    id={`korrektur-text-${i}`} label={`Bezeichnung${nr}`} pflicht maxLength={500} value={z.label}
                    onChange={(e) => aendern(z.id, { label: e.target.value })} placeholder="z. B. Preisnachlass wegen Verzögerung"
                  />
                )}
                <FormGrid cols={2}>
                  <ZahlFeld id={`korrektur-menge-${i}`} label={`Menge${nr} (${z.unit})`} pflicht value={z.qty}
                    onChange={(text) => aendern(z.id, { qty: text })} />
                  <ZahlFeld id={`korrektur-preis-${i}`} label={`Einzelpreis${nr} (€ netto)`} pflicht value={z.preis}
                    onChange={(text) => aendern(z.id, { preis: text })} />
                </FormGrid>
                {zeilen.length > 1 && (
                  <button type="button" className="link inline-flex min-h-touch items-center text-meta"
                    aria-label={`Position ${i + 1} entfernen`} onClick={() => setZeilen((alt) => alt.filter((x) => x.id !== z.id))}>
                    Entfernen
                  </button>
                )}
              </div>
            );
          })}
          <Button variant="secondary" onClick={() => setZeilen((alt) => [...alt, neueZeile()])}>Weitere Position</Button>
          <InputField id="korrektur-grund" label="Grund" required pflicht maxLength={500} value={grund}
            onChange={(e) => setGrund(e.target.value)} placeholder="z. B. Rückgabe von zwei Ventilen" hint="Steht auf dem Beleg." />
          {netto > 0 && !zuViel && (
            <dl className="rechnung-stand" aria-label="Wirkung der Korrektur">
              <div className="rechnung-stand-punkt">
                <dt className="rechnung-stand-name">Minderung</dt>
                <dd className="rechnung-stand-betrag">{euro(brutto)}</dd>
                <dd className="rechnung-stand-zusatz">{inv.reverseCharge ? 'ohne USt' : `davon USt ${euro(steuer)}`}</dd>
              </div>
              <div className="rechnung-stand-punkt">
                <dt className="rechnung-stand-name">{danach.guthaben > 0 ? 'Danach Guthaben' : 'Danach offen'}</dt>
                <dd className="rechnung-stand-betrag">{euro(danach.guthaben > 0 ? danach.guthaben : danach.rest)}</dd>
              </div>
            </dl>
          )}
          {zuViel && (
            <Hinweiszeile stufe="fehl" role="alert">
              <p>
                {ueberzogen
                  ? `Auf der Baustelle ${ueberzogen.nummer} sind noch ${euro(ueberzogen.rest)} netto verrechnet — mehr lässt sich dort nicht mindern.`
                  : `Verrechnet sind noch ${euro(restNetto)} netto — mehr lässt sich nicht mindern.`}
              </p>
            </Hinweiszeile>
          )}
          <InfoHint about="die Rechnungskorrektur">
            Ein eigener Beleg mit der nächsten Nummer aus dem Rechnungskreis und dem heutigen Datum. Die
            Rechnung selbst bleibt, wie der Kunde sie hat; gefordert und gemahnt wird nur noch, was nach der
            Korrektur offen ist. War sie schon bezahlt, entsteht ein Guthaben zum Zurückzahlen oder Umbuchen.
            Gutgeschrieben wird mit dem Steuersatz der Rechnung. Wird etwas mehr statt weniger, ist das eine
            neue Rechnung.
          </InfoHint>
        </div>
      )}
    </ConfirmDialog>
  );
}
