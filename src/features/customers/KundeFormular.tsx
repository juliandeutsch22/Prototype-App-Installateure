import { useEffect, useState, type ReactNode } from 'react';
import { listCustomersByIds, updateCustomer, type NewCustomer } from '@/lib/db/customers';
import type { Customer } from '@/types';
import type { WithId } from '@/lib/db/core';
import AdressteileFelder from '@/components/AdressteileFelder';
import AktenBearbeiten from '@/components/AktenBearbeiten';
import ConfirmDialog from '@/components/ConfirmDialog';
import { FormGrid, InputField, TextareaField } from '@/components/Field';
import { AdresseLink, MailLink, TelefonLink } from '@/components/Kontakt';
import { AndererKunde } from '@/components/KundenAuswahl';
import KundenartUidFelder from '@/components/KundenartUidFelder';
import { WeitereAngaben } from '@/components/LotBausteine';
import { Hinweislinie } from '@/components/Planlinie';
import Schalter from '@/components/Schalter';
import Speicherleiste from '@/components/Speicherleiste';
import StandRueckfrage from '@/components/StandRueckfrage';
import { useToast } from '@/components/Toast';
import { adresseZeile, angabenZuPruefen, mailFehler } from '@/lib/adresse';
import { grundAus } from '@/lib/fehlerGrund';
import { konditionenFehler, konditionenTexte } from '@/lib/kundenKonditionen';
import { abgeglichenSpeichern, uebernommen, type StandFrage } from '@/lib/standabgleich';
import { uidNormalisieren, uidSperrt } from '@/lib/uid';
import { useUngespeichertWarnung } from '@/lib/ungespeichert';
import KonditionenFelder from './KonditionenFelder';
import { KUNDE_GRUPPEN, KUNDE_NAMEN, kundeAenderung, kundeAlsEntwurf } from './kundenEntwurf';

/**
 * DIE FELDER EINES KUNDEN — EIN FORMULAR (D2-B2, Durchsicht 23.11.2026).
 *
 * Vorher gab es drei: „Neuer Kunde“ und „Bearbeiten“ aus der Liste, dazu
 * „Bearbeiten“ in der Akte. Dieselben dreizehn Felder, aber aus der Liste
 * eine einzeilige Notiz, beim Telefon die Buchstabentastatur, keine
 * Rückfrage beim Schließen und kein „Aktiv“. Jetzt zeichnet eine Stelle die
 * Felder, und Bearbeiten ist überall dasselbe Fenster (`KundeBearbeiten`).
 */

/** Im Bearbeitungsfenster sind die Gruppen ohne weiteren Klick offen. */
function Gruppe({ name, children }: { name: string; children: ReactNode }) {
  return <section className="akten-editor-gruppe"><h3>{name}</h3>{children}</section>;
}

export function KundeFelder({ companyId, kundeId, idPrefix, wert, setzen, neu = false }: {
  companyId: string;
  /** Der Kunde selbst — er kommt als seine eigene Zustelladresse nicht in Frage. */
  kundeId?: string;
  idPrefix: string;
  wert: NewCustomer;
  setzen: (aendern: (alt: NewCustomer) => NewCustomer) => void;
  /** Beim Anlegen bleiben die seltenen Konditionen zugeklappt, und „Aktiv“ ist selbstverständlich. */
  neu?: boolean;
}) {
  const setze = (teile: Partial<NewCustomer>) => setzen((alt) => ({ ...alt, ...teile }));
  const mail = mailFehler(wert.email);
  const konditionen = <KonditionenFelder idPrefix={`${idPrefix}-kond`} wert={wert} onChange={setze} />;
  return (
    <>
      <Gruppe name="Name und Anschrift">
        <InputField
          id={`${idPrefix}-name`} label="Name oder Firma" pflicht tastatur="person" value={wert.name}
          onChange={(e) => setze({ name: e.target.value })}
        />
        {/* Ausdrücklich die RECHNUNGSanschrift (Runde 7, R7-G4): die Baustelle hat ihre eigene, und
            eine Hausverwaltung hat zwanzig davon. */}
        <AdressteileFelder
          idPrefix={`${idPrefix}-adresse`}
          titel="Rechnungsanschrift"
          wert={wert}
          onChange={(teile) => setzen((alt) => ({ ...alt, ...teile, land: teile.land ?? 'AT', address: adresseZeile({ ...alt, ...teile }) }))}
        />
        <AndererKunde art="zustellung"
          companyId={companyId} id={`${idPrefix}-zustellung`} label="Rechnungen zustellen an (p. A.)" leer="an seine eigene Anschrift"
          zurueck="An ihn selbst" nicht={kundeId} value={wert.zustellungAn ?? ''}
          onChange={(id) => setze({ zustellungAn: id || null })}
        />
        <InputField
          id={`${idPrefix}-nummer`} label="Kundennummer (freiwillig)" placeholder="z. B. 10001" value={wert.kundennummer ?? ''}
          onChange={(e) => setze({ kundennummer: e.target.value })}
        />
        <InputField
          id={`${idPrefix}-lieferant`} label="Unsere Lieferantennummer bei diesem Kunden (freiwillig)"
          placeholder="für die E-Rechnung, z. B. 50012345"
          value={wert.lieferantennummer ?? ''}
          onChange={(e) => setze({ lieferantennummer: e.target.value })}
        />
      </Gruppe>
      <Gruppe name="Kontakt">
        <InputField
          id={`${idPrefix}-ansprech`} label="Ansprechpartner" tastatur="person" value={wert.contactName ?? ''}
          onChange={(e) => setze({ contactName: e.target.value })}
        />
        <FormGrid>
          <InputField
            id={`${idPrefix}-telefon`} label="Telefon" type="tel" value={wert.contactPhone ?? ''}
            onChange={(e) => setze({ contactPhone: e.target.value })}
          />
          <InputField
            id={`${idPrefix}-mail`} label="E-Mail" type="email" value={wert.email ?? ''}
            aria-invalid={mail ? true : undefined}
            onChange={(e) => setze({ email: e.target.value })}
          />
        </FormGrid>
        {mail && <Hinweislinie stufe="fehl">{mail}</Hinweislinie>}
      </Gruppe>
      <Gruppe name="Kundenart und UID">
        <KundenartUidFelder
          idPrefix={idPrefix}
          kundenart={wert.kundenart}
          vatId={wert.vatId}
          onChange={({ kundenart, vatId }) => setze({ kundenart: kundenart || null, vatId })}
        />
      </Gruppe>
      {neu ? (
        <WeitereAngaben titel="Zahlungsziel, Skonto, Nachlass" zusatz={konditionenTexte(wert).join(', ') || 'wie im Betrieb eingestellt'}>
          {konditionen}
        </WeitereAngaben>
      ) : <Gruppe name="Zahlungsziel, Skonto, Nachlass">{konditionen}</Gruppe>}
      {/* Notiz und Zustand stehen offen: sie sind kurz, und die Notiz ist das,
          was man vor dem Anruf wissen muss. */}
      <div className="flex flex-col gap-4 border-t border-line pt-4">
        <TextareaField
          id={`${idPrefix}-notiz`} label="Notiz" rows={3} value={wert.notes ?? ''}
          onChange={(e) => setze({ notes: e.target.value })}
        />
        {/* STILLLEGEN STATT LÖSCHEN: ein Kunde mit Baustellen und Rechnungen verschwindet nicht. */}
        {!neu && (
          <Schalter
            id={`${idPrefix}-aktiv`}
            label="Aktiv — erscheint in den Auswahlfeldern"
            an={wert.active !== false}
            onChange={(an) => setze({ active: an })}
          />
        )}
      </div>
    </>
  );
}

/** Was das Speichern aufhält — vor dem Anlegen wie vor dem Ändern dieselben Sätze. */
// eslint-disable-next-line react-refresh/only-export-components
export function kundeFalsch(wert: NewCustomer, gespeichert?: Customer): string | null {
  if (!wert.name.trim()) return 'Ohne Namen geht es nicht — daran hängen Baustellen und Rechnungen.';
  // Eine falsch geschriebene UID hält auf — nur wenn sie geändert wurde (M10).
  return uidSperrt(wert.vatId, gespeichert?.vatId) || konditionenFehler(wert) || null;
}

/** Runde 6, M6: was an PLZ oder E-Mail nicht stimmt — „82“ in Österreich ging sonst durch, bis die E-Rechnung daran scheiterte. */
export function AngabenRueckfrage({ funde, onAbbrechen, onTrotzdem }: {
  funde: string[] | null;
  onAbbrechen: () => void;
  onTrotzdem: () => Promise<void>;
}) {
  return (
    <ConfirmDialog
      open={funde !== null}
      title="Angaben prüfen — trotzdem speichern?"
      message="Die Prüfung ist grob — wer es besser weiß, speichert trotzdem. Bis die Angaben berichtigt sind, steht der Kunde unter „Anschrift prüfen“."
      confirmLabel="Trotzdem speichern"
      confirmTone="primary"
      onCancel={onAbbrechen}
      onConfirm={onTrotzdem}
    >
      <ul className="space-y-1 text-fliess text-ink">
        {(funde ?? []).map((f) => <li key={f}>{f}</li>)}
      </ul>
    </ConfirmDialog>
  );
}

/**
 * Feldweise und nicht über `JSON.stringify`: die Reihenfolge der Schlüssel
 * wäre dort Teil des Vergleichs, und ein Entwurf aus einer anderen Quelle
 * gälte als geändert, obwohl er dasselbe sagt.
 */
const gleich = (a: NewCustomer, b: NewCustomer) => (Object.keys(a) as (keyof NewCustomer)[]).every((f) => a[f] === b[f]);

/**
 * „KUNDE BEARBEITEN“ — dasselbe Fenster aus der Akte und aus dem ⋯ der Liste.
 * Geschrieben wird nur, was sich geändert hat, mit dem Stand, auf dem die
 * Eingabe beruht (A-2, E-F14); Schließen mit Änderungen fragt (E-F11).
 */
export default function KundeBearbeiten({ companyId, kunde, offen, onSchliessen, onStand, onGespeichert, uidPruefung }: {
  companyId: string;
  kunde: WithId<Customer>;
  offen: boolean;
  onSchliessen: () => void;
  /** Jemand war schneller: der Stand, auf dem es weitergeht. */
  onStand: (neu: WithId<Customer>) => void;
  onGespeichert: () => void;
  /** Der VIES-Nachweis der Akte; er muss wissen, ob im Feld schon eine andere UID steht. */
  uidPruefung?: (uidGeaendert: boolean) => ReactNode;
}) {
  const toast = useToast();
  /*
    DER ENTWURF GEHÖRT ZU SEINEM STAND. Lädt die Akte denselben Kunden neu,
    bleibt er stehen (derselbe Gegenstand); kommt ein anderer Stand, beginnt
    er dort — außer die eigene Eingabe wurde gerade auf ihn übertragen.
  */
  const [stand, setStand] = useState({ kunde, entwurf: kundeAlsEntwurf(kunde) });
  if (stand.kunde !== kunde) setStand({ kunde, entwurf: kundeAlsEntwurf(kunde) });
  const entwurf = stand.kunde === kunde ? stand.entwurf : kundeAlsEntwurf(kunde);
  const setEntwurf = (aendern: (alt: NewCustomer) => NewCustomer) => setStand((s) => ({ ...s, entwurf: aendern(s.entwurf) }));

  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  /** Jemand hat dieselbe Angabe geändert, während hier bearbeitet wurde (E-F14). */
  const [standFrage, setStandFrage] = useState<StandFrage<NewCustomer> | null>(null);
  const [angabenFrage, setAngabenFrage] = useState<string[] | null>(null);
  useEffect(() => { if (!offen) setFehler(null); }, [offen]);

  const geaendert = !gleich(entwurf, kundeAlsEntwurf(kunde));
  // Wer mit ungespeicherten Änderungen weggeht, wird gefragt (Testbericht 30.09.2026, M1).
  // Nur im offenen Fenster: aus der Liste bleibt der Baustein nach dem Speichern stehen, bis sie neu geladen ist.
  const warnung = useUngespeichertWarnung(offen && geaendert);

  const verwerfen = () => {
    setEntwurf(() => kundeAlsEntwurf(kunde));
    setFehler(null);
    setStandFrage(null);
  };

  async function speichern(angabenBestaetigt = false): Promise<void> {
    const falsch = kundeFalsch(entwurf, kunde);
    if (falsch) {
      setFehler(falsch);
      return;
    }
    // Nur, was sich geändert hat — ein Altbestand fragt nicht bei jeder Änderung.
    const funde = angabenBestaetigt ? [] : angabenZuPruefen(entwurf, kunde);
    if (funde.length > 0) {
      setAngabenFrage(funde);
      return;
    }
    setSpeichert(true);
    setFehler(null);
    try {
      const { ergebnis: nachgezogen = 0, ueberholt } = await abgeglichenSpeichern({
        daten: kunde,
        entwurf,
        alsEntwurf: kundeAlsEntwurf,
        gruppen: KUNDE_GRUPPEN,
        laden: async () => (await listCustomersByIds(companyId, [kunde.id]))[0],
        schreiben: (eingabe, grundlage) =>
          updateCustomer(companyId, kunde.id, kundeAenderung(eingabe, kundeAlsEntwurf(grundlage)), grundlage.updatedAt),
      });
      if (ueberholt) {
        setStand({ kunde: ueberholt.daten, entwurf: ueberholt.entwurf });
        onStand(ueberholt.daten);
        setStandFrage(ueberholt.frage);
        return;
      }
      onSchliessen();
      toast.success(
        // Runde 3, G9: sagen, WAS nachgezogen wurde — und nur, wenn sich der Name dort geändert hat.
        nachgezogen > 0
          ? `Kunde gespeichert. Der neue Name steht jetzt auch auf ${nachgezogen === 1 ? 'einer Baustelle' : `${nachgezogen} Baustellen`}.`
          : 'Kunde gespeichert',
      );
      onGespeichert();
    } catch (err) {
      setFehler(grundAus(err, 'Der Kunde konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <>
      {warnung}
      <AktenBearbeiten offen={offen} titel="Kunde bearbeiten" geaendert={geaendert} speichert={speichert}
        onSchliessen={onSchliessen} onVerwerfen={verwerfen}>
        {/*
          DIE ANRUF- UND KARTENVERWEISE BLEIBEN. Ein Eingabefeld allein nähme
          das, wofür das Büro den Kunden aufmacht: die Nummer antippen und
          anrufen. Sie folgen dem, was gerade im Feld steht.
        */}
        <div className="akte-griffe">
          <AdresseLink adresse={entwurf.address} variante="knopf" />
          <TelefonLink nummer={entwurf.contactPhone} name={entwurf.contactName} variante="knopf" />
          <MailLink adresse={entwurf.email} variante="knopf" />
        </div>
        <KundeFelder companyId={companyId} kundeId={kunde.id} idPrefix="k" wert={entwurf} setzen={setEntwurf} />
        {uidPruefung?.(uidNormalisieren(entwurf.vatId) !== uidNormalisieren(kunde.vatId))}
        {fehler && <p role="alert" className="mt-4 text-meta text-danger">{fehler}</p>}
        <StandRueckfrage frage={standFrage} namen={KUNDE_NAMEN} onEntscheiden={(ja) => {
          if (ja && standFrage) setEntwurf((alt) => uebernommen(alt, standFrage));
          setStandFrage(null);
        }} />
        <Speicherleiste geaendert={geaendert} speichert={speichert} speichernGesperrt={!!standFrage} onVerwerfen={verwerfen} onSpeichern={() => void speichern()} />
      </AktenBearbeiten>
      <AngabenRueckfrage funde={angabenFrage} onAbbrechen={() => setAngabenFrage(null)}
        onTrotzdem={async () => { setAngabenFrage(null); await speichern(true); }} />
    </>
  );
}
