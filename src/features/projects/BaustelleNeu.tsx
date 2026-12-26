import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/app/AuthContext';
import AdresseFeld from '@/components/AdresseFeld';
import Button from '@/components/Button';
import Fensteraktionen from '@/components/Fensteraktionen';
import { FormGrid, InputField, Pflichthinweis, SelectField, TextareaField } from '@/components/Field';
import FormularFenster from '@/components/FormularFenster';
import KundenAuswahl, { AndererKunde } from '@/components/KundenAuswahl';
import { ErrorState } from '@/components/States';
import { useToast } from '@/components/Toast';
import ZahlFeld from '@/components/ZahlFeld';
import type { NeuFuerDaten } from '@/features/customers/neuFuer';
import { useKunde } from '@/features/customers/useKundenFuer';
import LiegenschaftAuswahl from '@/features/liegenschaften/LiegenschaftAuswahl';
import LiegenschaftVorschlaege from '@/features/liegenschaften/LiegenschaftVorschlaege';
import { ABRECHNUNGSARTEN } from '@/lib/abrechnung';
import type { WithId } from '@/lib/db/core';
import { listProjectsForCustomer } from '@/lib/db/customers';
import { createProject, reserveProjectNumber } from '@/lib/db/projects';
import { grundAus } from '@/lib/fehlerGrund';
import { useFormularEntwurf, versuchFuer, type Versuch } from '@/lib/formularEntwurf';
import { praefixeVon } from '@/lib/praefixe';
import { todayStr } from '@/lib/time';
import { useModul } from '@/lib/useModule';
import type { Abrechnungsart, AppUser, Customer, Liegenschaft, Project } from '@/types';
import BetriebsurlaubHinweis from './BetriebsurlaubHinweis';
import TeamFelder from './TeamFelder';
import { adresseVomKunden, stammdatenFehler, stundenbudgetAus } from './baustellenEntwurf';
import { naechsterSchritt } from './naechsterSchritt';
import { useBaustellenVorschlag } from './useBaustellenVorschlag';

const LEER = {
  /**
   * `null` heißt: der Vorschlag steht da und gehört nicht dem Benutzer. Er
   * wandert mit der Liste und dem Zähler mit (F4), ohne dass ihn jemand im
   * Zustand nachziehen muss; erst Getipptes — auch ein geleertes Feld — ist eigen.
   */
  projectNumber: null as string | null,
  customerId: '',
  customerName: '',
  /** Abweichender Rechnungsempfänger (E-B9) — leer heißt: der Kunde. */
  rechnungAn: '',
  /** Freiwilliger Name der Baustelle (G4). */
  bezeichnung: '',
  address: '',
  status: 'Aktiv' as Project['status'],
  /** Wie in der Akte (G5): leer heißt „nicht festgelegt“, gilt als Regie. */
  billingMode: '' as '' | Abrechnungsart,
  estimatedHours: '',
  description: '',
  startDate: '',
  endDate: '',
  contactName: '',
  contactPhone: '',
  /** Liegenschaft und Top (M02c) — freiwillig, nur mit der Unterfähigkeit. */
  liegenschaft: null as Liegenschaft | null,
  liegenschaftId: '',
  topId: '',
  assigned: [] as string[],
  managers: [] as string[],
  /**
   * Die Kennung der Baustelle und die Nummer, die der Zähler für sie vergeben
   * hat — ab dem ersten Versuch. Ein zweiter nach verlorener Antwort nimmt
   * beide wieder, sonst stünde dieselbe Baustelle mit der nächsten Nummer
   * noch einmal da. Mit einem anderen Kunden ist es eine andere Baustelle.
   */
  versuch: undefined as Versuch | undefined,
};

/**
 * „NEUE BAUSTELLE“ — aus der Liste, der Kunden- und der Liegenschaftsakte.
 *
 * Schließen verliert nichts, und das Fenster sagt beim nächsten Öffnen, dass
 * ein Entwurf dasteht (D2-B3, E-F11). Aus einer Akte geöffnet hat das
 * Fenster seinen eigenen Entwurf: der halbe Auftrag für einen anderen Kunden
 * bleibt, wo er begonnen wurde. Geändert wird in der Akte der Baustelle.
 */
export default function BaustelleNeu({ offen, users, namenDa, nummern, fuer, onSchliessen }: {
  offen: boolean;
  users: AppUser[];
  namenDa: boolean;
  /** Die Nummern der jüngsten Baustellen — daraus und aus dem Zähler kommt der Vorschlag. */
  nummern: readonly (string | undefined)[];
  /** Aus einer Akte: Kunde, Liegenschaft und Ort sind schon gewählt (V3). */
  fuer: (NeuFuerDaten & { top?: string }) | null;
  /** `angelegt`: gespeichert — sonst weggeklickt oder abgebrochen. */
  onSchliessen: (angelegt: boolean) => void;
}) {
  const { user, company } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const liegenschaftenAn = useModul('kunden.liegenschaften');
  const leer: typeof LEER = fuer ? {
    ...LEER,
    customerId: fuer.kunde?.id ?? '',
    customerName: fuer.kunde?.name ?? '',
    address: fuer.liegenschaft?.anschrift?.trim() || adresseVomKunden(fuer.kunde),
    liegenschaft: fuer.liegenschaft,
    liegenschaftId: fuer.liegenschaft?.id ?? '',
    topId: fuer.liegenschaft ? fuer.top ?? '' : '',
  } : LEER;
  const { wert: form, setzen: setForm, geaendert, verwerfen } = useFormularEntwurf(
    `neue-baustelle|${fuer?.kunde?.id ?? ''}|${fuer?.liegenschaft?.id ?? ''}|${fuer?.top ?? ''}`, leer);
  const setze = <F extends keyof typeof LEER>(feld: F, wert: (typeof LEER)[F]) => setForm((f) => ({ ...f, [feld]: wert }));
  const [kunde, setKunde] = useKunde(user?.companyId, form.customerId);
  /*
    EINE HAUSVERWALTUNG, VIELE HÄUSER (D2-C5): ihre eigene Anschrift ist fast
    nie die Baustelle, die ihrer früheren Aufträge oft. Nur ein Angebot —
    kommt die Abfrage nicht, tippt man wie bisher.
  */
  const [bisherige, setBisherige] = useState<string[]>([]);
  const firmaId = kunde?.kundenart === 'unternehmen' ? kunde.id : '';
  useEffect(() => {
    setBisherige([]);
    if (!firmaId || !user?.companyId) return;
    let weg = false;
    listProjectsForCustomer(user.companyId, firmaId, 20).then((ps) => {
      if (!weg) setBisherige([...new Set(ps.map((p) => p.address?.trim() ?? '').filter((a) => a && a !== kunde?.address?.trim()))].slice(0, 4));
    }).catch(() => undefined);
    return () => {
      weg = true;
    };
  }, [firmaId, user?.companyId, kunde?.address]);
  const [speichert, setSpeichert] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  /**
   * DER VORSCHLAG FÜR DIE NÄCHSTE NUMMER. Gerechnet wird örtlich, vergeben
   * serverseitig — würde beim Öffnen der Maske eine Nummer aus dem Zähler
   * gezogen, verbrauchte jedes Abbrechen eine. Er darf veralten, sobald jemand
   * anderes gleichzeitig anlegt; verbindlich ist erst die Nummer beim Speichern.
   */
  const praefix = praefixeVon(company).baustelle;
  const { vorschlag, vomServer } = useBaustellenVorschlag(nummern, praefix);

  async function speichern(e: FormEvent) {
    e.preventDefault();
    if (!user || speichert) return;
    const getippt = (form.projectNumber ?? vorschlag).trim();
    const falsch = stammdatenFehler(form);
    if (falsch) {
      setFehler(falsch);
      return;
    }
    setSpeichert(true);
    setFehler(null);
    const versuch = { ...versuchFuer(form.versuch, form.customerId) };
    // Die Nummer, an der es scheitern kann — nach dem Zähler dessen Nummer.
    let nummer = getippt;
    try {
      /*
        WER DIE NUMMER STEHEN LIESS, BEKOMMT DIE VERBINDLICHE AUS DEM ZÄHLER.
        Wer eine eigene getippt hat, behält sie — manche Betriebe führen die
        Nummer des Bauträgers oder des Architekten, und ein Pflichtschema
        nähme ihnen das weg. Der Zähler wird dann gar nicht erst angefasst.
      */
      if (getippt === vorschlag) {
        // Den Anfangsstand liest die Datenbank selbst (`seedFrom: 0`); `null` heißt „kein Zähler verfügbar“ — dann gilt der Vorschlag.
        versuch.nummer ??= await reserveProjectNumber(user.companyId, { seedFrom: 0, praefix });
        nummer = versuch.nummer ?? getippt;
      }
      setForm((f) => ({ ...f, versuch }));
      const { liegenschaft: _l, versuch: _v, assigned, managers, ...felder } = form;
      void _l; void _v;
      await createProject(user.companyId, {
        ...felder,
        projectNumber: nummer,
        rechnungAn: form.rechnungAn || undefined,
        bezeichnung: form.bezeichnung.trim() || undefined,
        // Leer heißt „nicht festgelegt“ — keine leere Zeichenkette in die Daten.
        billingMode: form.billingMode || undefined,
        // Leeres Feld heißt „kein Budget“ — dann bleibt die Ampel der Projektauswertung aus, statt 0 h anzunehmen.
        estimatedHours: stundenbudgetAus(form.estimatedHours),
        assignedEmployees: assigned,
        projectManagers: managers,
        // Ohne Liegenschaft (oder ohne die Unterfähigkeit) bleibt die Spalte leer.
        liegenschaftId: liegenschaftenAn && form.liegenschaftId ? form.liegenschaftId : undefined,
        topId: liegenschaftenAn && form.liegenschaftId && form.topId ? form.topId : undefined,
      }, versuch.kennung);
      verwerfen();
      onSchliessen(true);
      // Der nächste Schritt wird angeboten, nicht erzwungen (E-F29).
      toast.success('Baustelle angelegt', naechsterSchritt(user.role, company?.modules, nummer, navigate));
    } catch (err) {
      // Schon vergeben: der nächste Versuch holt eine neue Nummer.
      const doppelt = /duplicate key/i.test((err as Error).message);
      setForm((f) => ({ ...f, versuch: doppelt ? { ...versuch, nummer: null } : versuch }));
      setFehler(grundAus(err, 'Die Baustelle konnte nicht gespeichert werden.', {
        doppelt: `Die Nummer ${nummer} ist schon vergeben — bitte eine andere eintragen.`,
      }));
    } finally {
      setSpeichert(false);
    }
  }

  /** Den Kunden wählen — aus der Suche oder aus einem Vorschlag der Liegenschaft (M02c). */
  function kundeWaehlen(id: string, k: WithId<Customer> | null) {
    /*
      ANSCHRIFT UND ANSPRECHPARTNER ALS VORSCHLAG (G5, Hinweis 11) — nur in ein
      leeres Feld oder statt des unveränderten Vorschlags des vorigen Kunden.
    */
    const vorschlagen = (feld: string, vonVorher: string | undefined, neu: string | undefined) =>
      !feld || feld === (vonVorher ?? '') ? (neu ?? '') : feld;
    const vorher = kunde;
    setKunde(k);
    setForm((f) => ({
      ...f,
      customerId: id,
      customerName: k?.name ?? f.customerName,
      // Der Kunde selbst ist kein abweichender Empfänger.
      rechnungAn: f.rechnungAn === id ? '' : f.rechnungAn,
      address: vorschlagen(f.address, vorher?.address, adresseVomKunden(k)),
      contactName: vorschlagen(f.contactName, vorher?.contactName, k?.contactName),
      contactPhone: vorschlagen(f.contactPhone, vorher?.contactPhone, k?.contactPhone),
    }));
  }

  return (
    <FormularFenster open={offen} titel="Neue Baustelle" art="neu" geaendert={geaendert} speichert={speichert}
      onSchliessen={() => onSchliessen(false)} onVerwerfen={() => { verwerfen(); setFehler(null); }}>
      {(abbrechen) => (
        <form onSubmit={speichern} className="flex flex-col gap-4">
          {/* Einspaltig: das Seitenfenster ist am Tablet 440 px breit, zwei
              Spalten ließen den Kundennamen im Auswahlfeld abschneiden. */}
          <FormGrid cols={1}>
            <InputField id="pnr" label="Projektnummer" value={form.projectNumber ?? vorschlag}
              onChange={(e) => setze('projectNumber', e.target.value)} required pflicht tastatur="kennung" />
            {/*
              OHNE VERBINDUNG IST DER VORSCHLAG NUR EIN BEISPIEL: Jahr und Zahl kommen
              dann vom Gerät. Bleibt er stehen, vergibt der Server beim Speichern
              ohnehin die verbindliche Nummer.
            */}
            {!vomServer && (form.projectNumber ?? vorschlag) === vorschlag && (
              <p className="-mt-2 text-meta text-ink-muted">
                Beispiel ohne Verbindung zum Server (Jahr vom Gerät) — die Nummer vergibt der Server beim Speichern.
              </p>
            )}
            {/*
              LIEGENSCHAFT UND TOP (M02c) — freiwillig, vor dem Kunden: aus ihren
              Beteiligten kommen die Vorschläge für Kunde, Adresse und
              Ansprechpartner. Übernommen wird nur auf Klick.
            */}
            {liegenschaftenAn && user && (
              <>
                <LiegenschaftAuswahl companyId={user.companyId} idPrefix="pliegenschaft"
                  liegenschaftId={form.liegenschaftId} topId={form.topId}
                  onChange={(w) => setForm((f) => ({ ...f, liegenschaft: w.liegenschaft, liegenschaftId: w.liegenschaftId, topId: w.topId }))} />
                <LiegenschaftVorschlaege
                  companyId={user.companyId}
                  liegenschaft={form.liegenschaftId ? form.liegenschaft : null}
                  topId={form.topId}
                  heute={todayStr()}
                  kundeGewaehlt={form.customerId}
                  adresse={form.address}
                  ansprechpartner={{ name: form.contactName, telefon: form.contactPhone }}
                  rechnungAn={form.rechnungAn}
                  onRechnungAn={(k) => setze('rechnungAn', k.id)}
                  onKunde={(k) => kundeWaehlen(k.id, k)}
                  onAdresse={(a) => setze('address', a)}
                  onAnsprechpartner={(a) => setForm((f) => ({ ...f, contactName: a.name, contactPhone: a.telefon }))}
                />
              </>
            )}
            {/*
              Kunde AUSWÄHLEN statt tippen: ein freies Textfeld ergab aus zwei
              Schreibweisen zwei Kunden, beide unvollständig. Ist er noch nicht
              angelegt, führt der Hinweis darunter dorthin.
            */}
            <KundenAuswahl companyId={user?.companyId ?? ''} id="pcust" value={form.customerId} kunde={kunde}
              onChange={kundeWaehlen} pflicht required />
            {!form.customerId && form.customerName && (
              <p className="text-meta text-warning">
                Bisher als Text hinterlegt: „{form.customerName}“. Bitte den passenden Kunden
                wählen — oder in der{' '}
                <Link to="/customers" className="link-hinweis-weiter">Kundenverwaltung</Link>{' '}
                anlegen und die Baustellen übernehmen.
              </p>
            )}
            <AndererKunde art="rechnung" companyId={user?.companyId ?? ''} id="prechnung" label="Rechnung geht an" leer="den Kunden"
              zurueck="An den Kunden" nicht={form.customerId} value={form.rechnungAn} onChange={(id) => setze('rechnungAn', id)} />
            <InputField id="pbez" label="Bezeichnung (freiwillig)" placeholder="z. B. Bad 2. OG"
              maxLength={120} value={form.bezeichnung} onChange={(e) => setze('bezeichnung', e.target.value)} />
            {/* Ausdrücklich die BAUSTELLENadresse: die Rechnungsadresse steht
                beim Kunden, und eine Hausverwaltung hat zwanzig Baustellen. */}
            <AdresseFeld id="padr" label="Baustellenadresse" value={form.address}
              vorschlag={kunde?.address} bisherige={bisherige} onChange={(t) => setze('address', t)} />
            <SelectField id="pstatus" label="Status" value={form.status}
              onChange={(e) => setze('status', e.target.value as Project['status'])}>
              <option>Aktiv</option>
              <option>Pausiert</option>
              <option>Abgeschlossen</option>
            </SelectField>
            {/* Dieselben Felder wie in der Akte (G5): die Abrechnung gab es nur dort. */}
            <SelectField id="pabrechnung" label="Abrechnung" value={form.billingMode}
              onChange={(e) => setze('billingMode', e.target.value as typeof form.billingMode)}>
              <option value="">— nicht festgelegt (gilt als Regie) —</option>
              {ABRECHNUNGSARTEN.map((a) => <option key={a.wert} value={a.wert}>{a.text}</option>)}
            </SelectField>
            <ZahlFeld id="phours" label="Stundenbudget (kalkuliert)" placeholder="z. B. 40" einheit="h"
              value={form.estimatedHours} onChange={(t) => setze('estimatedHours', t)} />
            <InputField id="pstart" label="Beginn" type="date" value={form.startDate}
              onChange={(e) => setze('startDate', e.target.value)} />
            <InputField id="pend" label="Ende (geplant)" type="date" value={form.endDate}
              onChange={(e) => setze('endDate', e.target.value)} />
            <BetriebsurlaubHinweis companyId={user?.companyId} von={form.startDate} bis={form.endDate} />
            {/* Der Monteur braucht vor Ort vor allem eine Telefonnummer. */}
            <InputField id="pcontact" label="Ansprechpartner vor Ort" tastatur="person" value={form.contactName}
              onChange={(e) => setze('contactName', e.target.value)} />
            <InputField id="pphone" label="Telefon vor Ort" type="tel" value={form.contactPhone}
              onChange={(e) => setze('contactPhone', e.target.value)} />
          </FormGrid>
          <TextareaField id="pdesc" label="Beschreibung / Auftragsumfang" value={form.description}
            onChange={(e) => setze('description', e.target.value)} />
          <TeamFelder idPrefix="proj" users={users} namenDa={namenDa} team={form.assigned} leitung={form.managers}
            onTeam={(w) => setze('assigned', w)} onLeitung={(w) => setze('managers', w)} />
          <Pflichthinweis />
          {fehler && <ErrorState message={fehler} />}
          <Fensteraktionen
            fest
            about="Neue Baustelle"
            // Der Weg zurück zur Liste — und der einzige, der das Eingetragene verwirft.
            zweit={<Button type="button" variant="secondary" onClick={abbrechen}>Abbrechen</Button>}
            haupt={<Button type="submit" loading={speichert}>Baustelle anlegen</Button>}
          />
        </form>
      )}
    </FormularFenster>
  );
}
