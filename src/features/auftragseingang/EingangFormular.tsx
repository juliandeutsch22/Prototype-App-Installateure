import { useState, type FormEvent } from 'react';
import { postenNeuLaden } from '@/app/offenePosten';
import { eingangAendern, eingangAnlegen, type EingangEingabe } from '@/lib/db/auftragseingaenge';
import { EINGANG_DRINGLICHKEITEN, EINGANG_QUELLEN, type Auftragseingang, type Customer, type Liegenschaft } from '@/types';
import type { WithId } from '@/lib/db/core';
import KundenAuswahl from '@/components/KundenAuswahl';
import Button from '@/components/Button';
import Fensteraktionen from '@/components/Fensteraktionen';
import { InputField, Pflichthinweis, SelectField, TextareaField, FormGrid } from '@/components/Field';
import FormularFenster from '@/components/FormularFenster';
import { Segmente, WeitereAngaben } from '@/components/LotBausteine';
import { ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useKunde } from '@/features/customers/useKundenFuer';
import { grundAus } from '@/lib/fehlerGrund';
import { useFensterEntwurf, versuchFuer, type Versuch } from '@/lib/formularEntwurf';
import { datumAT } from '@/lib/datum';
import { todayStr } from '@/lib/time';
import LiegenschaftAuswahl from '@/features/liegenschaften/LiegenschaftAuswahl';
import LiegenschaftVorschlaege from '@/features/liegenschaften/LiegenschaftVorschlaege';
import { zuordnungAenderung } from '@/features/liegenschaften/liegenschaftText';
import {
  DRINGLICHKEIT_TEXT,
  QUELLE_TEXT,
  alsFeldzeit,
  ausFeldzeit,
  eingangFehler,
  type EingangFormularStand,
} from './eingangText';

/** Der Wert des Zeitfelds („2026-11-09T22:24“) zum Lesen: „09.11.2026, 22:24“. */
function feldzeitAT(feld: string): string {
  const uhr = feld.slice(11, 16);
  return uhr ? `${datumAT(feld)}, ${uhr}` : datumAT(feld);
}

function anfang(e: Auftragseingang | undefined, jetzt: number): EingangFormularStand {
  return {
    quelle: e?.quelle ?? '',
    auftraggeberNummer: e?.auftraggeberNummer ?? '',
    // Ein Eingang ohne Kunden und ohne neuen Kunden (der Kunde wurde gelöscht) verlangt eine Wahl.
    kundeArt: e && !e.customerId && e.neukundeName ? 'neu' : 'vorhanden',
    customerId: e?.customerId ?? '',
    neukundeName: e?.neukundeName ?? '',
    neukundeStrasse: e?.neukundeStrasse ?? '',
    neukundePlz: e?.neukundePlz ?? '',
    neukundeOrt: e?.neukundeOrt ?? '',
    neukundeTelefon: e?.neukundeTelefon ?? '',
    neukundeEmail: e?.neukundeEmail ?? '',
    ort: e?.ort ?? '',
    ansprechpartnerName: e?.ansprechpartnerName ?? '',
    ansprechpartnerTelefon: e?.ansprechpartnerTelefon ?? '',
    anliegen: e?.anliegen ?? '',
    dringlichkeit: e?.dringlichkeit ?? 'normal',
    wunschtermin: e?.wunschtermin ?? '',
    eingegangenAm: alsFeldzeit(e?.eingegangenAm ?? jetzt),
  };
}

/** Die Anschrift des neuen Kunden als eine Zeile — die Vorgabe für den Ort. */
function neukundeAnschrift(f: EingangFormularStand): string {
  const ortTeil = [f.neukundePlz.trim(), f.neukundeOrt.trim()].filter(Boolean).join(' ');
  return [f.neukundeStrasse.trim(), ortTeil].filter(Boolean).join(', ');
}

/**
 * EINEN EINGANG ANLEGEN ODER ÄNDERN (M02b, A11) — das ganze Fenster.
 *
 * DIE FELDER IN DER REIHENFOLGE DES GESPRÄCHS (D2-C1): wer ruft an, worum
 * geht es, wie eilig ist es. Vorher stand die Quelle vorn und das Anliegen an
 * neunter Stelle. Die Quelle bleibt Pflicht ohne Vorgabe — eine Vorgabe machte
 * aus jedem nicht umgestellten Mail-Eingang still „Telefon“ (E-F24).
 *
 * Schließen verliert nichts: beim Anlegen bleibt der Entwurf (je Herkunft
 * einer), beim Ändern fragt das Fenster (D2-B3, E-F11). Der Baustein lebt je
 * Öffnen (`key` beim Aufrufer) — „eingegangen jetzt“ meint das Öffnen.
 *
 * Pflicht: woher, für wen (ein vorhandener Kunde oder die Angaben zu einem
 * neuen) und worum es geht. Der Ort ist ohne Angabe die Anschrift des
 * Kunden — wie bei einer Baustelle. Wann er hereinkam, steht auf „jetzt“
 * und lässt sich unter „Weitere Angaben“ nachtragen, wenn der Zettel vom
 * Vormittag erst am Nachmittag erfasst wird.
 *
 * Der neue Kunde wird hier noch NICHT angelegt: aus seinen Angaben wird er
 * beim Umwandeln — oder vorher mit „Kunde anlegen“ —, und nur von jemandem,
 * der Kunden pflegen darf. So kann auch die Verwaltung ohne dieses Recht
 * einen Anruf festhalten.
 */
export default function EingangFormular({
  offen = true,
  companyId,
  eingang,
  jetzt = Date.now(),
  mitLiegenschaft = false,
  vorbelegt,
  onGespeichert,
  onSchliessen,
}: {
  offen?: boolean;
  companyId: string;
  /** Zum Ändern; ohne ihn wird erfasst. */
  eingang?: Auftragseingang;
  jetzt?: number;
  /** Liegenschaft und Top anbieten (M02c) — wenn die Unterfähigkeit an ist; das weiß die Seite. */
  mitLiegenschaft?: boolean;
  /**
   * Aus der Kunden- oder Liegenschaftsakte (V3): Kunde, Ort und Liegenschaft
   * stehen schon da. Nur beim Erfassen; beim Ändern gilt der Eingang.
   */
  vorbelegt?: { kunde: WithId<Customer> | null; liegenschaft?: Liegenschaft | null; topId?: string; ort: string };
  onGespeichert: (id: string) => void;
  /** Weggeklickt oder abgebrochen — nach dem Speichern kommt nur `onGespeichert`. */
  onSchliessen: () => void;
}) {
  const toast = useToast();
  const [start] = useState(() => {
    const a = anfang(eingang, jetzt);
    return {
      ...a,
      ...(!eingang && vorbelegt ? { customerId: vorbelegt.kunde?.id ?? '', ort: vorbelegt.ort } : {}),
      liegenschaftId: eingang?.liegenschaftId ?? vorbelegt?.liegenschaft?.id ?? '',
      topId: eingang?.topId ?? (vorbelegt?.liegenschaft ? vorbelegt.topId ?? '' : ''),
      /** Die gewählte Liegenschaft — für die Vorschläge (A-11). Beim Ändern erst, wenn sie neu gewählt wird. */
      liegenschaft: ((!eingang && vorbelegt?.liegenschaft) || null) as Liegenschaft | null,
      /** Ein zweiter Versuch nach verlorener Antwort trifft den Eingang des ersten — gehört zum Entwurf. */
      versuch: undefined as Versuch | undefined,
    };
  });
  const { wert: f, setzen: setF, geaendert, verwerfen } = useFensterEntwurf(
    `neuer-eingang|${vorbelegt?.kunde?.id ?? ''}|${start.liegenschaftId}|${start.topId}`, start, !eingang);
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const setze = <K extends keyof typeof f>(k: K, w: (typeof f)[K]) => setF((alt) => ({ ...alt, [k]: w }));
  const [kunde, setKunde] = useKunde(companyId, f.customerId);
  /*
    DER ORT FOLGT DEM KUNDEN, SOLANGE NIEMAND IHN ANGEFASST HAT (Durchsicht
    15.11.2026, A7). `vorschlag` ist die Anschrift des gewählten Kunden. Steht
    genau sie im Ort, ersetzt der nächste Kunde sie. Bisher blieb sie stehen,
    sobald der Ort nicht leer war: am Telefon Kunde A gewählt, auf B
    korrigiert — und die Anschrift von A ging als Adresse in Baustelle oder
    Angebot von B. Was von Hand oder aus der Liegenschaft im Feld steht, ist
    kein Vorschlag eines Kunden und bleibt. Dieselbe Regel wie im Angebot und
    in der Baustellenakte (G3, G5).
  */
  const vorschlag = kunde?.address ?? '';

  function kundeWaehlen(id: string, k: WithId<Customer> | null) {
    setKunde(k);
    // Ein übernommener Vorschlag ist ein vorhandener Kunde, auch wenn gerade „Neuer Kunde“ offen war.
    setF((alt) => ({ ...alt, kundeArt: 'vorhanden', customerId: id, ort: !alt.ort.trim() || alt.ort === vorschlag ? k?.address ?? '' : alt.ort }));
  }

  async function speichern(e: FormEvent) {
    e.preventDefault();
    const falsch = eingangFehler(f);
    setFehler(falsch);
    if (falsch) return;
    const neu = f.kundeArt === 'neu';
    // Ohne Ort gilt die Anschrift des Kunden — wie bei einer Baustelle.
    const ort = f.ort.trim() || (neu ? neukundeAnschrift(f) : kunde?.address ?? '');
    const daten: EingangEingabe = {
      quelle: f.quelle as EingangEingabe['quelle'],
      auftraggeberNummer: f.auftraggeberNummer,
      customerId: neu ? null : f.customerId,
      neukundeName: neu ? f.neukundeName : null,
      neukundeStrasse: neu ? f.neukundeStrasse : null,
      neukundePlz: neu ? f.neukundePlz : null,
      neukundeOrt: neu ? f.neukundeOrt : null,
      neukundeTelefon: neu ? f.neukundeTelefon : null,
      neukundeEmail: neu ? f.neukundeEmail : null,
      ort,
      ansprechpartnerName: f.ansprechpartnerName,
      ansprechpartnerTelefon: f.ansprechpartnerTelefon,
      anliegen: f.anliegen,
      dringlichkeit: f.dringlichkeit,
      wunschtermin: f.wunschtermin || null,
      eingegangenAm: ausFeldzeit(f.eingegangenAm),
      // M02c: nur, was sich an Liegenschaft und Top geändert hat.
      ...(mitLiegenschaft ? zuordnungAenderung({ liegenschaftId: f.liegenschaftId, topId: f.topId }, eingang) : {}),
    };
    setSpeichert(true);
    try {
      if (eingang) {
        await eingangAendern(eingang.id, daten);
        toast.success(`Eingang ${eingang.nummer} gespeichert`);
        onGespeichert(eingang.id);
      } else {
        const versuch = versuchFuer(f.versuch, neu ? `neu|${f.neukundeName.trim()}` : f.customerId);
        setze('versuch', versuch);
        const id = await eingangAnlegen(companyId, daten, versuch.kennung);
        verwerfen();
        void postenNeuLaden();
        toast.success('Eingang angelegt');
        onGespeichert(id);
      }
    } catch (err) {
      setFehler(grundAus(err, 'Der Eingang konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <FormularFenster open={offen} titel={eingang ? 'Eingang bearbeiten' : 'Neuer Eingang'} stempel={eingang?.nummer} art={eingang ? 'bearbeiten' : 'neu'}
      geaendert={geaendert} speichert={speichert} onSchliessen={onSchliessen} onVerwerfen={() => { verwerfen(); setFehler(null); }}>
    {(abbrechen) => (
    <form onSubmit={(e) => void speichern(e)} className="formular flex flex-col gap-4" aria-label={eingang ? 'Eingang ändern' : 'Eingang anlegen'} noValidate>
      <fieldset className="flex flex-col gap-3">
        <legend className="feld-legende mb-2">Für wen</legend>
        <Segmente
          name="Kunde"
          werte={[{ wert: 'vorhanden', text: 'Vorhandener Kunde' }, { wert: 'neu', text: 'Neuer Kunde' }]}
          wert={f.kundeArt}
          onChange={(w) =>
            setF((alt) => {
              // Der Vorschlag des gewählten Kunden passt nicht zum neuen: weg damit (leer heißt
              // beim Speichern dessen Anschrift) — und zurück, wenn wieder der vorhandene gilt.
              const istVorschlag = !!vorschlag && alt.ort === vorschlag;
              const ort = w === 'neu' && istVorschlag ? '' : w === 'vorhanden' && !alt.ort.trim() ? vorschlag : alt.ort;
              return { ...alt, kundeArt: w, ort };
            })
          }
        />
        {f.kundeArt === 'vorhanden' ? (
          <KundenAuswahl
            companyId={companyId}
            id="eingang-kunde"
            label="Kunde"
            pflicht
            value={f.customerId}
            kunde={kunde}
            nurAktive
            onChange={kundeWaehlen}
          />
        ) : (
          <>
            <InputField id="eingang-neukunde-name" label="Name" pflicht tastatur="person" value={f.neukundeName} maxLength={200} onChange={(e) => setze('neukundeName', e.target.value)} />
            <InputField id="eingang-neukunde-strasse" label="Straße" autoComplete="off" value={f.neukundeStrasse} onChange={(e) => setze('neukundeStrasse', e.target.value)} />
            <FormGrid>
              <InputField id="eingang-neukunde-plz" label="PLZ" tastatur="ganz" value={f.neukundePlz} onChange={(e) => setze('neukundePlz', e.target.value)} />
              <InputField id="eingang-neukunde-ort" label="Ort" value={f.neukundeOrt} onChange={(e) => setze('neukundeOrt', e.target.value)} />
              <InputField id="eingang-neukunde-telefon" label="Telefon" type="tel" value={f.neukundeTelefon} onChange={(e) => setze('neukundeTelefon', e.target.value)} />
              <InputField id="eingang-neukunde-email" label="E-Mail" type="email" value={f.neukundeEmail} onChange={(e) => setze('neukundeEmail', e.target.value)} />
            </FormGrid>
          </>
        )}
      </fieldset>
      <TextareaField
        id="eingang-anliegen"
        label="Anliegen"
        pflicht
        aria-required
        rows={4}
        maxLength={4000}
        value={f.anliegen}
        onChange={(e) => setze('anliegen', e.target.value)}
      />
      <FormGrid>
        <SelectField id="eingang-dringlichkeit" label="Dringlichkeit" value={f.dringlichkeit} onChange={(e) => setze('dringlichkeit', e.target.value as EingangFormularStand['dringlichkeit'])}>
          {EINGANG_DRINGLICHKEITEN.map((d) => (
            <option key={d} value={d}>{DRINGLICHKEIT_TEXT[d]}</option>
          ))}
        </SelectField>
        <SelectField id="eingang-quelle" label="Quelle" pflicht value={f.quelle} onChange={(e) => setze('quelle', e.target.value as EingangFormularStand['quelle'])}>
          <option value="">Bitte wählen</option>
          {EINGANG_QUELLEN.map((q) => (
            <option key={q} value={q}>{QUELLE_TEXT[q]}</option>
          ))}
        </SelectField>
      </FormGrid>
      <InputField
        id="eingang-auftraggeber-nummer"
        label="Auftrags- bzw. Schadensnummer des Auftraggebers"
        value={f.auftraggeberNummer}
        maxLength={80}
        onChange={(e) => setze('auftraggeberNummer', e.target.value)}
      />

      {mitLiegenschaft && (
        <>
          <LiegenschaftAuswahl
            companyId={companyId}
            idPrefix="eingang-liegenschaft"
            liegenschaftId={f.liegenschaftId}
            topId={f.topId}
            onChange={(w) => {
              // Die Anschrift der Liegenschaft als Vorschlag — nur in einen leeren Ort.
              setF((alt) => ({
                ...alt, liegenschaft: w.liegenschaft, liegenschaftId: w.liegenschaftId, topId: w.topId,
                ort: alt.ort.trim() ? alt.ort : w.liegenschaft?.anschrift ?? alt.ort,
              }));
            }}
          />
          <LiegenschaftVorschlaege
            companyId={companyId}
            liegenschaft={f.liegenschaftId ? f.liegenschaft : null}
            topId={f.topId}
            heute={todayStr()}
            kundeGewaehlt={f.kundeArt === 'vorhanden' ? f.customerId : ''}
            adresse={f.ort}
            adresseName="Ort des Einsatzes"
            ansprechpartner={{ name: f.ansprechpartnerName, telefon: f.ansprechpartnerTelefon }}
            onKunde={(k) => kundeWaehlen(k.id, k)}
            onAdresse={(a) => setze('ort', a)}
            onAnsprechpartner={(a) => setF((alt) => ({ ...alt, ansprechpartnerName: a.name, ansprechpartnerTelefon: a.telefon }))}
          />
        </>
      )}
      <InputField
        id="eingang-ort"
        label="Ort des Einsatzes"
        placeholder="leer: die Anschrift des Kunden"
        value={f.ort}
        maxLength={300}
        onChange={(e) => setze('ort', e.target.value)}
      />
      <FormGrid>
        <InputField id="eingang-ap-name" label="Ansprechpartner vor Ort" tastatur="person" value={f.ansprechpartnerName} onChange={(e) => setze('ansprechpartnerName', e.target.value)} />
        <InputField id="eingang-ap-telefon" label="Telefon vor Ort" type="tel" value={f.ansprechpartnerTelefon} onChange={(e) => setze('ansprechpartnerTelefon', e.target.value)} />
      </FormGrid>
      <InputField id="eingang-wunschtermin" label="Wunschtermin" type="date" value={f.wunschtermin} onChange={(e) => setze('wunschtermin', e.target.value)} />

      {/* Zugeklappt steht der Zeitpunkt österreichisch da (E72): „09.11.2026, 22:24“, nicht ISO. */}
      <WeitereAngaben titel="Eingegangen am" offen={!!eingang} zusatz={feldzeitAT(f.eingegangenAm)}>
        <InputField
          id="eingang-eingegangen"
          label="Eingegangen am"
          type="datetime-local"
          value={f.eingegangenAm}
          onChange={(e) => setze('eingegangenAm', e.target.value)}
        />
      </WeitereAngaben>

      {fehler && <ErrorState message={fehler} />}
      <Pflichthinweis />
      <Fensteraktionen
        fest
        about={eingang ? `Eingang ${eingang.nummer}` : 'Neuer Eingang'}
        zweit={<Button type="button" variant="secondary" onClick={abbrechen}>Abbrechen</Button>}
        haupt={<Button type="submit" loading={speichert}>{eingang ? 'Speichern' : 'Eingang anlegen'}</Button>}
      />
    </form>
    )}
    </FormularFenster>
  );
}
