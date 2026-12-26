import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Customer } from '@/types';
import type { WithId } from '@/lib/db/core';
import { listCustomersByIds, searchCustomers } from '@/lib/db/customers';
import { InputField } from './Field';
import { List, ListRow } from './ListRow';
import InfoHint from './InfoHint';
import Button from './Button';

/** So viele Treffer zeigt die Auswahl — wer mehr braucht, tippt weiter. */
export const KUNDEN_TREFFER = 8;

/**
 * DIE KUNDENAUSWAHL — gesucht auf dem Server (Ladezeit, 19.10.2026).
 *
 * Bis hierher luden Angebot, Baustelle, Baustellenakte, Wartung und Termin
 * beim Öffnen bis zu 500 Kunden in ein Auswahlfeld. Das wuchs mit jedem
 * Jahr des Betriebs — und darüber hinaus fehlte ein Kunde einfach, nur mit
 * einem Hinweis unter dem Feld. Jetzt kommen die Kunden aus einer Suche über
 * den ganzen Bestand (`searchCustomers`: Name, Anschrift, Ansprechperson,
 * Telefon, E-Mail); geladen wird nur, was gesucht wird, und der gewählte
 * Kunde selbst.
 *
 * PFLICHT WIE BISHER ÜBER DAS FORMULAR (`required`): ohne gewählten Kunden meldet das
 * Suchfeld „Bitte einen Kunden wählen.“ — auch wenn etwas getippt, aber nichts
 * gewählt wurde. Ein getippter Name ist kein Kunde; genau gegen diese
 * Dublette wurden die Kundenstammdaten eingeführt.
 */
export default function KundenAuswahl({
  companyId,
  id,
  label = 'Kunde',
  value,
  kunde,
  onChange,
  pflicht,
  required,
  nurAktive,
  nicht,
  disabled,
}: {
  companyId: string;
  id: string;
  label?: string;
  /** Die Kennung des gewählten Kunden; leer = keiner. */
  value: string;
  /** Der gewählte Kunde, wenn der Aufrufer ihn schon hat — sonst wird er nachgeladen. */
  kunde?: WithId<Customer> | null;
  /** Kennung UND Datensatz — die Aufrufer brauchen Name und Anschrift. */
  onChange: (id: string, kunde: WithId<Customer> | null) => void;
  /** Der Stern an der Beschriftung. */
  pflicht?: boolean;
  /** Das Formular lässt sich ohne gewählten Kunden nicht abschicken. */
  required?: boolean;
  /** Inaktive Kunden nicht anbieten (der gewählte bleibt stehen). */
  nurAktive?: boolean;
  /** Diesen Kunden nicht anbieten — er steht schon an der anderen Stelle des Formulars. */
  nicht?: string;
  disabled?: boolean;
}) {
  const [geladen, setGeladen] = useState<WithId<Customer> | null>(null);
  const [suchen, setSuchen] = useState(!value);
  const [begriff, setBegriff] = useState('');
  const [antwort, setAntwort] = useState<{ fuer: string; treffer: WithId<Customer>[] } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  const gewaehlt = kunde && kunde.id === value ? kunde : geladen && geladen.id === value ? geladen : null;

  // Ein vorgegebener Kunde (Bearbeiten, Tiefenlink), den der Aufrufer nicht mitgibt: einzeln nachladen.
  useEffect(() => {
    if (!value || gewaehlt) return;
    let weg = false;
    listCustomersByIds(companyId, [value])
      .then((rows) => { if (!weg) setGeladen(rows.find((k) => k.id === value) ?? null); })
      .catch(() => undefined);
    return () => { weg = true; };
  }, [companyId, value, gewaehlt]);

  // Wird der Kunde von außen geleert (neues Formular), steht wieder die Suche da.
  useEffect(() => {
    if (!value) setSuchen(true);
  }, [value]);
  /*
    WIRD ER VON AUSSEN GESETZT (ein übernommener Vorschlag, M02c), steht er
    als gewählt da — nicht die Suche mit „Bei … bleiben“. Nur beim Wechsel
    der Kennung: wer „Anderen Kunden wählen“ drückt, behält seine Suche.
  */
  const vorherigerWert = useRef(value);
  useEffect(() => {
    if (value && value !== vorherigerWert.current) setSuchen(false);
    vorherigerWert.current = value;
  }, [value]);

  const q = begriff.trim();
  useEffect(() => {
    if (!q) return;
    let weg = false;
    // Kurz warten: nicht bei jedem Tastendruck eine Abfrage.
    const t = setTimeout(() => {
      searchCustomers(companyId, q, KUNDEN_TREFFER * 2)
        .then((liste) => {
          if (weg) return;
          setAntwort({ fuer: q, treffer: liste });
          setFehler(null);
        })
        .catch(() => { if (!weg) setFehler(q); });
    }, 300);
    return () => { weg = true; clearTimeout(t); };
  }, [companyId, q]);

  // Ohne Ref: `InputField` reicht keinen durch (wie bei `BaustellenSelect`).
  useEffect(() => {
    (document.getElementById(id) as HTMLInputElement | null)?.setCustomValidity?.(
      required && !value ? 'Bitte einen Kunden wählen.' : '',
    );
  }, [id, required, value, suchen]);

  const treffer = (antwort && antwort.fuer === q ? antwort.treffer : [])
    .filter((k) => (!nurAktive || k.active !== false) && k.id !== nicht)
    .slice(0, KUNDEN_TREFFER);
  const laeuft = !!q && (!antwort || antwort.fuer !== q) && fehler !== q;

  if (value && !suchen) {
    return (
      <div className="flex flex-col gap-1.5" role="group" aria-labelledby={`${id}-beschriftung`}>
        {/* Wie die Beschriftung eines Feldes (`Field.tsx`) — hier gibt es nichts zu beschriften als die Gruppe. */}
        <span className="flex items-baseline gap-1">
          <span id={`${id}-beschriftung`} className="text-meta font-normal text-ink-muted">{label}</span>
          {pflicht && <span aria-hidden="true" className="leading-none text-danger">*</span>}
        </span>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="min-w-[9rem]">
            <p>{gewaehlt?.name ?? 'Wird geladen …'}</p>
            {gewaehlt?.address && <p className="text-meta text-ink-muted">{gewaehlt.address}</p>}
          </div>
          <Button type="button" variant="secondary" groesse="klein" disabled={disabled} onClick={() => { setBegriff(''); setSuchen(true); }}>
            Anderen Kunden wählen
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <InputField
        id={id}
        label={label}
        type="search"
        tastatur="suche"
        placeholder="Name, Anschrift, Telefon oder E-Mail"
        value={begriff}
        onChange={(e) => setBegriff(e.target.value)}
        onKeyDown={(e) => {
          // Die Eingabetaste schickte sonst das ganze Formular ab.
          if (e.key === 'Enter') e.preventDefault();
        }}
        pflicht={pflicht}
        required={required}
        disabled={disabled}
      />
      {value && gewaehlt && (
        <div className="mt-1">
          <Button type="button" variant="ghost" groesse="klein" onClick={() => { setBegriff(''); setSuchen(false); }}>
            Bei {gewaehlt.name} bleiben
          </Button>
        </div>
      )}
      {q !== '' && (
        <div className="mt-2">
          {fehler === q ? (
            <p className="text-fliess text-ink-deep">Die Suche ist gerade nicht erreichbar. Bitte gleich noch einmal versuchen.</p>
          ) : treffer.length === 0 ? (
            <p className="text-meta text-ink-muted">
              {laeuft ? 'Sucht …' : (
                <>
                  Kein Kunde passt zur Suche. Neue Kunden legt die{' '}
                  <Link to="/customers" className="link-hinweis-weiter">Kundenverwaltung</Link> an.
                </>
              )}
            </p>
          ) : (
            <List>
              {treffer.map((k) => (
                <ListRow
                  key={k.id}
                  title={k.active === false ? `${k.name} (inaktiv)` : k.name}
                  subtitle={k.address || undefined}
                  onOeffnen={() => {
                    setGeladen(k);
                    setBegriff('');
                    setSuchen(false);
                    onChange(k.id, k);
                  }}
                />
              ))}
            </List>
          )}
        </div>
      )}
    </div>
  );
}

/*
  DER UNTERSCHIED IST DIE HÄUFIGSTE FRAGE und an jeder Stelle derselbe: wer
  schuldet, und wer nur die Post bekommt. Deshalb steht er hier einmal.
*/
const HILFE = {
  rechnung: {
    about: 'Rechnung geht an',
    text: 'Wer die Rechnung bekommt und bezahlt, wenn das nicht der Kunde der Baustelle ist — etwa der Vermieter, wenn der Mieter bestellt hat. Anschrift, UID, Zahlungsziel, Skonto und Nachlass kommen dann von dort; gemahnt wird auch dort. Der Ort der Leistung bleibt die Baustelle. Zahlt eine Versicherung, bleibt der Kunde der Empfänger: er reicht die Rechnung ein.',
  },
  zustellung: {
    about: 'Zustellen an (p. A.)',
    text: 'Wohin Brief und E-Mail gehen, wenn jemand die Post für den Kunden übernimmt — etwa Hausverwaltung, Kanzlei oder Erwachsenenvertretung. Empfänger und Schuldner bleibt der Kunde: sein Name steht oben, darunter „p. A.“ mit der Zustellanschrift; seine eigene Anschrift steht im Beleg.',
  },
};

/**
 * EIN ZWEITER KUNDE, DEN ES MEISTENS NICHT GIBT (E-B9) — der abweichende
 * Rechnungsempfänger, die Zustellung über die Hausverwaltung. Leer steht nur
 * da, was dann gilt; die Suche kommt erst auf Klick. Als offenes Suchfeld
 * sähe jedes Formular aus, als fehle dort noch etwas.
 */
export function AndererKunde({
  companyId, art, id, label, leer, value, kunde, onChange, nicht, zurueck = 'Entfernen', hinweis,
}: {
  art: keyof typeof HILFE;
  companyId: string;
  id: string;
  label: string;
  /** Was ohne Angabe gilt, z. B. „an den Kunden der Baustelle“. */
  leer: string;
  value: string;
  kunde?: WithId<Customer> | null;
  onChange: (id: string, kunde: WithId<Customer> | null) => void;
  nicht?: string;
  /** Das Wort für „es gilt wieder, was ohne Angabe gilt“. */
  zurueck?: string;
  /** Unter dem Namen — etwa, woher die Vorgabe kommt. */
  hinweis?: string;
}) {
  const [sucht, setSucht] = useState(false);
  const [geladen, setGeladen] = useState<WithId<Customer> | null>(null);
  const gewaehlt = kunde && kunde.id === value ? kunde : geladen && geladen.id === value ? geladen : null;
  useEffect(() => {
    if (!value || gewaehlt) return;
    let weg = false;
    listCustomersByIds(companyId, [value])
      .then((rows) => { if (!weg) setGeladen(rows.find((k) => k.id === value) ?? null); })
      .catch(() => undefined);
    return () => { weg = true; };
  }, [companyId, value, gewaehlt]);

  if (sucht) {
    return (
      <div className="flex flex-col gap-1.5">
        <KundenAuswahl companyId={companyId} id={id} label={label} value="" nurAktive nicht={nicht}
          onChange={(neu, k) => { setGeladen(k); setSucht(false); onChange(neu, k); }} />
        <div>
          <Button type="button" variant="ghost" groesse="klein" onClick={() => setSucht(false)}>Doch nicht ändern</Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5" role="group" aria-labelledby={`${id}-beschriftung`}>
      <div className="flex flex-wrap items-center gap-2">
        <span id={`${id}-beschriftung`} className="text-meta font-normal text-ink-muted">{label}</span>
        <InfoHint about={HILFE[art].about}>{HILFE[art].text}</InfoHint>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="min-w-[9rem]">
          <p className={value ? undefined : 'text-ink-muted'}>{value ? gewaehlt?.name ?? 'Wird geladen …' : leer}</p>
          {value && gewaehlt?.address && <p className="text-meta text-ink-muted">{gewaehlt.address}</p>}
          {hinweis && <p className="text-meta text-ink-muted">{hinweis}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {value && (
            <Button type="button" variant="ghost" groesse="klein" aria-label={`${label}: ${zurueck}`} onClick={() => onChange('', null)}>
              {zurueck}
            </Button>
          )}
          <Button type="button" variant="secondary" groesse="klein" aria-label={`${label}: ändern`} onClick={() => setSucht(true)}>
            Ändern
          </Button>
        </div>
      </div>
    </div>
  );
}
