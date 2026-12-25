import { useState, type FormEvent } from 'react';
import Button from '@/components/Button';
import { InputField, Pflichthinweis, SelectField } from '@/components/Field';
import Fensteraktionen from '@/components/Fensteraktionen';
import FormularFenster from '@/components/FormularFenster';
import InfoHint from '@/components/InfoHint';
import KundenAuswahl from '@/components/KundenAuswahl';
import { WeitereAngaben } from '@/components/LotBausteine';
import { Hinweislinie } from '@/components/Planlinie';
import Schalter from '@/components/Schalter';
import StandRueckfrage from '@/components/StandRueckfrage';
import { ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';
import { ZahlWertFeld } from '@/components/ZahlFeld';
import type { NeuFuerDaten } from '@/features/customers/neuFuer';
import LiegenschaftAuswahl from '@/features/liegenschaften/LiegenschaftAuswahl';
import { zuordnungAenderung } from '@/features/liegenschaften/liegenschaftText';
import { datumAT } from '@/lib/datum';
import type { WithId } from '@/lib/db/core';
import { createWartung, getWartung, updateWartung, wartungTagBerichtigen, type NewWartung, type WartungAenderung } from '@/lib/db/wartungen';
import { grundAus } from '@/lib/fehlerGrund';
import { useFensterEntwurf, versuchFuer, type Versuch } from '@/lib/formularEntwurf';
import { abgeglichenSpeichern, nurGeaendert, uebernommen, type Gruppen, type StandFrage } from '@/lib/standabgleich';
import { todayStr } from '@/lib/time';
import type { Wartung } from '@/types';
import { baujahrFehler, INTERVALLE, naechsterTermin, wartungsTagFehler } from './wartungsplan';

const LEER = (): NewWartung => ({
  customerId: '',
  customerName: '',
  anlage: '',
  address: '',
  intervallMonate: 12,
  zuletztAm: '',
  faelligAm: '',
  aktiv: true,
  hinweis: '',
  hersteller: '',
  typ: '',
  seriennummer: '',
  baujahr: null,
  preis: null,
});

/** Was das Formular von einer bestehenden Wartung zeigt — samt Anlagendaten (M39). */
const formularVon = (w: Wartung): NewWartung => ({
  customerId: w.customerId,
  customerName: w.customerName,
  anlage: w.anlage,
  address: w.address ?? '',
  intervallMonate: w.intervallMonate,
  zuletztAm: w.zuletztAm ?? '',
  faelligAm: w.faelligAm,
  aktiv: w.aktiv !== false,
  hinweis: w.hinweis ?? '',
  hersteller: w.hersteller ?? '',
  typ: w.typ ?? '',
  seriennummer: w.seriennummer ?? '',
  baujahr: w.baujahr ?? null,
  preis: w.preis ?? null,
});

/** Das ganze Formular samt Liegenschaft und Top — für den Abgleich mit dem gespeicherten Stand. */
type WartungEingabe = NewWartung & { liegenschaftId: string; topId: string };
const eingabeVon = (w: Wartung): WartungEingabe => ({ ...formularVon(w), liegenschaftId: w.liegenschaftId ?? '', topId: w.topId ?? '' });

/** Was nur zusammen stimmt: der Kunde und wo seine Anlage steht; der Tag, das Intervall und der Termin daraus. */
const GRUPPEN: Gruppen<WartungEingabe> = [
  ['customerId', 'customerName', 'address', 'liegenschaftId', 'topId'], ['zuletztAm', 'intervallMonate', 'faelligAm'],
];

/** Wie die Angaben in der Rückfrage „Inzwischen geändert“ heißen. */
const FELDNAMEN: Partial<Record<keyof WartungEingabe, string>> = {
  customerId: 'Kunde', customerName: 'Kunde', anlage: 'Anlage', address: 'Standort', liegenschaftId: 'Liegenschaft',
  topId: 'Liegenschaft', zuletztAm: 'Zuletzt gewartet', intervallMonate: 'Intervall', faelligAm: 'Nächster Termin',
  aktiv: 'Vereinbarung läuft', hinweis: 'Hinweis', hersteller: 'Hersteller', typ: 'Typ', seriennummer: 'Seriennummer',
  baujahr: 'Baujahr', preis: 'Preis',
};

/**
 * NUR, WAS GEÄNDERT WURDE (N-P-4). Vorher ging alles zurück, was beim Öffnen
 * dastand: hatte ein Kollege inzwischen „Erledigt“ eingetragen, setzte eine
 * Änderung am Hinweis die Fälligkeit wieder auf den alten Tag.
 *
 * Ein geleertes Feld geht als `null`: weggelassen — so war es bei Standort,
 * Hinweis und Tag — meldete die App „Wartung geändert“, und der alte Wert
 * stand weiter da.
 */
function aenderungAus(eingabe: WartungEingabe, basis: WartungEingabe, liegenschaftenAn: boolean): WartungAenderung {
  const { liegenschaftId: _l, topId: _t, ...felder } = nurGeaendert(eingabe, basis, GRUPPEN);
  void _l; void _t;
  const raus: WartungAenderung = Object.fromEntries(
    Object.entries(felder).map(([f, w]) => [f, typeof w === 'string' ? w.trim() || null : w]),
  );
  // M02c: nur, was sich an Liegenschaft und Top geändert hat — ausgeschaltet nichts.
  return liegenschaftenAn ? { ...raus, ...zuordnungAenderung(eingabe, { liegenschaftId: basis.liegenschaftId || null, topId: basis.topId || null }) } : raus;
}

/**
 * DER NÄCHSTE TERMIN FOLGT AUS „ZULETZT GEWARTET“ PLUS INTERVALL
 * (Testbericht 30.09.2026, M39) — sobald sich eines von beiden ändert, nicht
 * erst beim Verlassen des Feldes. Das Feld bleibt änderbar (ein vereinbarter
 * Ausweichtag); die Datenbank rechnet dasselbe (`app.wartung_termin`).
 */
function mitTermin<T extends { zuletztAm?: string; intervallMonate: number; faelligAm: string }>(f: T): T {
  if (!f.zuletztAm) return f;
  try {
    return { ...f, faelligAm: naechsterTermin(f.zuletztAm, f.intervallMonate) };
  } catch {
    // Ein unfertiges Datum beim Tippen: dann bleibt der Termin, wie er ist.
    return f;
  }
}


/**
 * EINE WARTUNG ANLEGEN ODER ÄNDERN — das ganze Fenster.
 *
 * Schließen verliert nichts (D2-B3, E-F11): beim Anlegen bleibt der Entwurf,
 * beim Ändern fragt das Fenster. Der Baustein lebt je Öffnen (`key` beim
 * Aufrufer): der Stand vom Öffnen gilt, auch wenn die Liste dahinter neu lädt.
 */
export default function WartungFormular({ offen, companyId, wartung, mitLiegenschaft, vorbelegt, onGespeichert, onSchliessen, onLoeschen }: {
  offen: boolean;
  companyId: string;
  /** Zum Ändern; ohne sie wird angelegt. */
  wartung?: WithId<Wartung>;
  mitLiegenschaft: boolean;
  /** Aus der Kunden- oder Liegenschaftsakte (V3): Kunde, Standort und Liegenschaft stehen schon da. */
  vorbelegt?: NeuFuerDaten & { topId: string };
  onGespeichert: (id: string) => void;
  onSchliessen: () => void;
  onLoeschen: (w: WithId<Wartung>) => void;
}) {
  const toast = useToast();
  const heute = todayStr();
  const [start] = useState(() => ({
    ...(wartung ? eingabeVon(wartung) : {
      ...LEER(),
      customerId: vorbelegt?.kunde?.id ?? '',
      customerName: vorbelegt?.kunde?.name ?? '',
      address: vorbelegt?.ort ?? '',
      liegenschaftId: vorbelegt?.liegenschaft?.id ?? '',
      topId: vorbelegt?.liegenschaft ? vorbelegt.topId : '',
    }),
    /** Ein zweiter Versuch nach verlorener Antwort trifft die Wartung des ersten — gehört zum Entwurf. */
    versuch: undefined as Versuch | undefined,
  }));
  const { wert: form, setzen: setForm, geaendert, verwerfen } = useFensterEntwurf(
    `neue-wartung|${start.customerId}|${start.liegenschaftId}|${start.topId}`, start, !wartung);
  /** Der gespeicherte Stand, von dem aus geändert wird — nach einem Abgleich der neuere. */
  const [basis, setBasis] = useState(wartung);
  /*
    „ZULETZT GEWARTET“ BERICHTIGEN (Stand 18, G3): ändert jemand den Tag einer
    schon gewarteten Anlage, war der alte entweder falsch — dann ersetzt der
    neue ihn im Verlauf — oder es wurde wirklich noch einmal gewartet. Ohne
    Haken bleibt es wie bisher: eine weitere Ausführung.
  */
  const [berichtigen, setBerichtigen] = useState(false);
  /** Jemand hat dieselbe Angabe geändert, während hier bearbeitet wurde (N-P-4, E-F14). */
  const [standFrage, setStandFrage] = useState<StandFrage<WartungEingabe> | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const setze = (neu: Partial<WartungEingabe>) => setForm((f) => ({ ...f, ...neu }));

  /** Der Tag einer schon gewarteten Anlage wurde geändert — erst dann gibt es etwas zu berichtigen. */
  const tagGeaendert = !!basis?.zuletztAm && !!form.zuletztAm && form.zuletztAm !== basis.zuletztAm;
  const tagFalsch = wartungsTagFehler(form.zuletztAm, heute);
  const baujahrFalsch = baujahrFehler(form.baujahr, heute);

  function pruefen(): string | null {
    if (!form.customerId) return 'Bitte einen Kunden wählen.';
    if (!form.anlage.trim()) return 'Bitte eintragen, was gewartet wird.';
    if (tagFalsch) return `Zuletzt gewartet: ${tagFalsch}`;
    if (baujahrFalsch) return baujahrFalsch;
    return form.faelligAm ? null : 'Ohne Termin wüsste niemand, wann die Wartung ansteht.';
  }

  async function speichern(e: FormEvent) {
    e.preventDefault();
    // Die Eingabetaste speichert auch — die Rückfrage geht vor.
    if (speichert || standFrage) return;
    const falsch = pruefen();
    setFehler(falsch);
    if (falsch) return;
    setSpeichert(true);
    const { versuch: bisher, ...eingabe } = form;
    try {
      if (basis) {
        const { ueberholt: neu } = await abgeglichenSpeichern({
          daten: basis,
          entwurf: eingabe,
          alsEntwurf: eingabeVon,
          gruppen: GRUPPEN,
          laden: () => getWartung(companyId, basis.id),
          schreiben: async (stand, grundlage) => {
            let geaendertAm = grundlage.updatedAt;
            // Erst der Tag, dann der Rest: so gibt es nie einen Augenblick mit beiden Ausführungen.
            if (berichtigen && grundlage.zuletztAm && stand.zuletztAm && stand.zuletztAm !== grundlage.zuletztAm) {
              geaendertAm = await wartungTagBerichtigen(basis.id, stand.zuletztAm, geaendertAm);
            }
            await updateWartung(basis.id, aenderungAus(stand, eingabeVon(grundlage), mitLiegenschaft), geaendertAm);
          },
        });
        if (neu) {
          setBasis(neu.daten);
          setze(neu.entwurf);
          setStandFrage(neu.frage);
          return;
        }
        toast.success('Wartung geändert');
        onGespeichert(basis.id);
      } else {
        const versuch = versuchFuer(bisher, form.customerId);
        setForm((f) => ({ ...f, versuch }));
        const { liegenschaftId, topId, ...felder } = eingabe;
        const id = await createWartung(companyId, {
          ...felder,
          anlage: felder.anlage.trim(),
          address: felder.address?.trim() || undefined,
          hinweis: felder.hinweis?.trim() || undefined,
          zuletztAm: felder.zuletztAm || undefined,
          hersteller: felder.hersteller?.trim() || null,
          typ: felder.typ?.trim() || null,
          seriennummer: felder.seriennummer?.trim() || null,
          // M02c: nur mit der Unterfähigkeit.
          ...(mitLiegenschaft ? zuordnungAenderung({ liegenschaftId, topId }, null) : {}),
        }, versuch.kennung);
        verwerfen();
        onGespeichert(id);
      }
    } catch (err) {
      setFehler(grundAus(err, 'Die Wartung konnte nicht gespeichert werden.'));
    } finally {
      setSpeichert(false);
    }
  }

  return (
    <FormularFenster open={offen} titel={wartung ? 'Wartung bearbeiten' : 'Neue Wartung'} art={wartung ? 'bearbeiten' : 'neu'}
      geaendert={geaendert} speichert={speichert} onSchliessen={onSchliessen} onVerwerfen={() => { verwerfen(); setFehler(null); setStandFrage(null); }}>
      {(abbrechen) => (
        <form onSubmit={(e) => void speichern(e)} className="formular space-y-4" noValidate>
          <KundenAuswahl
            companyId={companyId}
            id="w-kunde"
            pflicht
            value={form.customerId}
            // Der Name wandert als Kopie mit: die Liste zeigt ihn, ohne die Kunden nachzuladen.
            onChange={(id, k) => setze({ customerId: id, customerName: k?.name ?? '' })}
          />
          <InputField id="w-anlage"
            label="Anlage"
            pflicht
            placeholder="z. B. Therme im Keller"
            value={form.anlage}
            onChange={(e) => setze({ anlage: e.target.value })}
          />
          {mitLiegenschaft && (
            <LiegenschaftAuswahl
              companyId={companyId}
              idPrefix="w-liegenschaft"
              liegenschaftId={form.liegenschaftId}
              topId={form.topId}
              onChange={(w) => {
                // Die Anschrift der Liegenschaft als Vorschlag — nur in einen leeren Standort.
                setForm((f) => ({
                  ...f, liegenschaftId: w.liegenschaftId, topId: w.topId,
                  address: f.address?.trim() ? f.address : w.liegenschaft?.anschrift ?? f.address,
                }));
              }}
            />
          )}
          <InputField id="w-standort"
            label="Standort"
            placeholder="leer: die Anschrift des Kunden"
            value={form.address ?? ''}
            onChange={(e) => setze({ address: e.target.value })}
          />
          <SelectField id="w-intervall"
            label="Intervall"
            value={String(form.intervallMonate)}
            onChange={(e) => setForm((f) => mitTermin({ ...f, intervallMonate: Number(e.target.value) }))}
          >
            {INTERVALLE.map((m) => (
              <option key={m} value={m}>
                alle {m} Monate
              </option>
            ))}
          </SelectField>
          <InputField id="w-zuletzt"
            label="Zuletzt gewartet"
            type="date"
            value={form.zuletztAm ?? ''}
            max={heute}
            aria-invalid={tagFalsch ? true : undefined}
            onChange={(e) => setForm((f) => mitTermin({ ...f, zuletztAm: e.target.value }))}
          />
          {/* Die Warnung am Feld als Hinweislinie (Planlinie B8). */}
          {tagFalsch && <Hinweislinie stufe="fehl">{tagFalsch}</Hinweislinie>}
          {tagGeaendert && (
            <div className="flex flex-wrap items-center">
              <Schalter id="w-berichtigen"
                label={`Der ${datumAT(basis?.zuletztAm)} war falsch — berichtigen`}
                an={berichtigen}
                onChange={(wert) => setBerichtigen(wert)}
              />
              <InfoHint about="Berichtigen">
                Mit Haken ersetzt der neue Tag den bisherigen im Verlauf der Anlage. Ohne Haken bleibt
                der bisherige Tag als eigene Wartung stehen — richtig, wenn wirklich noch einmal
                gewartet wurde.
              </InfoHint>
            </div>
          )}
          <div className="flex flex-col gap-1">
            <InputField id="w-termin"
              label="Nächster Termin"
              pflicht
              type="date"
              value={form.faelligAm}
              onChange={(e) => setze({ faelligAm: e.target.value })}
            />
            {form.zuletztAm && (
              <p className="text-meta text-ink-muted">
                Aus „zuletzt gewartet“ plus Intervall berechnet — für einen vereinbarten Ausweichtag änderbar.
              </p>
            )}
          </div>
          <InputField id="w-hinweis"
            label="Hinweis"
            placeholder="z. B. Schlüssel bei der Hausverwaltung"
            value={form.hinweis ?? ''}
            onChange={(e) => setze({ hinweis: e.target.value })}
          />
          <div className="flex flex-wrap items-center">
            <Schalter id="w-aktiv"
              label="Vereinbarung läuft"
              an={form.aktiv}
              onChange={(wert) => setze({ aktiv: wert })}
            />
            <InfoHint about="Vereinbarung läuft">
              Eine gekündigte Vereinbarung wird nicht gelöscht, sondern angehalten — die
              Historie ist der Grund, warum man den Kunden später wieder anruft.
            </InfoHint>
          </div>
          {/* Anlagendaten (M39): beim Anlegen selten, deshalb zugeklappt. Beim Ändern offen — zugeklappt wäre es ein Klick mehr. */}
          <WeitereAngaben titel="Anlagendaten und Preis" offen={!!wartung}>
            <InputField id="w-hersteller"
              label="Hersteller"
              placeholder="z. B. Vaillant"
              value={form.hersteller ?? ''}
              onChange={(e) => setze({ hersteller: e.target.value })}
            />
            <InputField id="w-typ"
              label="Typ"
              placeholder="z. B. ecoTEC plus VC 206"
              value={form.typ ?? ''}
              onChange={(e) => setze({ typ: e.target.value })}
            />
            <InputField id="w-seriennummer"
              label="Seriennummer"
              value={form.seriennummer ?? ''}
              onChange={(e) => setze({ seriennummer: e.target.value })}
            />
            <ZahlWertFeld id="w-baujahr"
              label="Baujahr"
              placeholder="z. B. 2018"
              wert={form.baujahr ?? null}
              onWert={(n) => setze({ baujahr: n == null ? null : Math.round(n) })}
            />
            {baujahrFalsch && <Hinweislinie stufe="fehl">{baujahrFalsch}</Hinweislinie>}
            <ZahlWertFeld id="w-preis"
              label="Preis je Wartung netto"
              einheit="€"
              placeholder="leer = nicht vereinbart"
              wert={form.preis ?? null}
              onWert={(n) => setze({ preis: n })}
            />
          </WeitereAngaben>
          <Pflichthinweis />
          <StandRueckfrage frage={standFrage} namen={FELDNAMEN} onEntscheiden={(ja) => {
            if (ja && standFrage) setForm((f) => ({ ...uebernommen(f, standFrage), versuch: f.versuch }));
            setStandFrage(null);
          }} />
          {fehler && <ErrorState message={fehler} />}
          {/* U4: Unumkehrbares („Löschen“) im ⋯, nie neben „Speichern“. */}
          <Fensteraktionen
            fest
            about="Wartung"
            haupt={<Button type="submit" loading={speichert} disabled={!!standFrage}>{wartung ? 'Speichern' : 'Wartung anlegen'}</Button>}
            zweit={<Button type="button" variant="secondary" onClick={abbrechen}>Abbrechen</Button>}
            weitere={wartung ? [{ label: 'Löschen …', onSelect: () => onLoeschen(wartung), danger: true }] : []}
          />
        </form>
      )}
    </FormularFenster>
  );
}
