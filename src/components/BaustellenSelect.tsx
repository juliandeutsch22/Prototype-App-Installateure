import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { listActiveProjects, listProjectsByNumbers, listRecentProjects } from '@/lib/db/projects';
import { BAUSTELLEN_AUSWAHL_GRENZE, baustellenAuswahlAbgeschnitten } from '@/lib/listengrenzen';
import type { Project } from '@/types';
import type { WithId } from '@/lib/db/core';
import { SelectField } from '@/components/Field';
import Button from '@/components/Button';
import Hinweiszeile from '@/components/Hinweiszeile';
import { abgeschnittenerText } from '@/lib/auswahlAbgeschnitten';
import { baustelleInAuswahl } from '@/lib/baustellenTitel';
import BaustellenSuche from './BaustellenSuche';

/**
 * Auswahl einer Baustelle — überall dort, wo eine gebraucht wird.
 *
 * WARUM ALS EIGENE KOMPONENTE: dieselbe Auswahl stand mehrfach im Programm,
 * jedes Mal als `listActiveProjects(...).then(setProjekte).catch(() => undefined)`.
 * Dieses `catch` ist der eigentliche Fehler. Es macht aus jedem denkbaren
 * Problem — fehlende Berechtigung, fehlender Index, keine Verbindung — genau
 * dasselbe Bild: ein Auswahlfeld, in dem nur „— wählen —" steht. Der Benutzer
 * sieht ein kaputtes Formular und hat keinen Anhaltspunkt, was fehlt.
 *
 * Diese Komponente unterscheidet deshalb vier Zustände, die vorher alle gleich
 * aussahen:
 *
 *  1. LÄDT — das Feld ist gesperrt und sagt das.
 *  2. FEHLER — die Meldung steht da, mit einem Knopf zum Erneut-Versuchen.
 *  3. KEINE AKTIVE BAUSTELLE — dann wird der Gesamtbestand nachgeladen und
 *     angeboten, mit Hinweis. Ein Betrieb, dessen Baustellen alle auf
 *     „Abgeschlossen" stehen, bekam vorher ein leeres Feld ohne Erklärung.
 *  4. BEREIT — aktive Baustellen zuerst, abgeschlossene in einer eigenen
 *     Gruppe darunter.
 *
 * Und ein fünfter Fall, der zu stillen Fehlfunktionen führte: eine per Link
 * vorgegebene Baustelle, die nicht in der Liste steht (weil abgeschlossen).
 * Sie wird gezielt nachgeladen. Sonst stünde im Feld eine Nummer, zu der die
 * aufrufende Ansicht kein Projekt findet — und deren Speichern-Knopf dann
 * kommentarlos nichts tut.
 */
export default function BaustellenSelect({
  companyId,
  value,
  onChange,
  id = 'baustelle',
  label = 'Baustelle',
  required,
  meineUid,
  nummerVorn = false,
  bekannteNummer,
  pausiertGetrennt = false,
  ohneNetz = false,
}: {
  companyId: string;
  /**
   * Für wen gebucht wird. Seine Baustellen stehen dann in einer eigenen
   * Gruppe oben (Launch-Check 25.09.2026, R2): der Monteur sah alle
   * Baustellen des Betriebs in zufälliger Reihenfolge. Die übrigen bleiben
   * wählbar — Aushilfe und Notdienst gehen auch auf fremde.
   */
  meineUid?: string;
  value: string;
  /** Nummer UND Datensatz — Aufrufer brauchen Adresse, Kunde, Abrechnungsart. */
  onChange: (projectNumber: string, projekt?: WithId<Project>) => void;
  id?: string;
  label?: string;
  required?: boolean;
  /**
   * Die Nummer VOR dem Kunden: „PR-2026-0193 · CT Bau GmbH“ (Testbericht
   * Runde 6, G3). In der Zeiterfassung stehen oft mehrere Baustellen
   * desselben Kunden zur Wahl; hinten wurde die Nummer im schmalen Feld
   * abgeschnitten, und gerade sie unterscheidet sie. Nur dort — im Büro
   * (Einsatz, Rechnung, Bestellung, Schein) sucht man nach dem Kunden, und
   * die Auswahl springt beim Tippen zu seinem Anfangsbuchstaben.
   */
  nummerVorn?: boolean;
  /** Bereits aufgezeichnete Zuordnung eines Timer-Abschnitts: im Funkloch weiter prüfbar. */
  bekannteNummer?: string;
  /**
   * PAUSIERTE IN EINER EIGENEN GRUPPE (B7, E85): in der Planung. Eine
   * pausierte Baustelle wird gerade nicht bedient, ihr Wiederbeginn aber
   * geplant — wählbar bleibt sie, nur nicht zwischen den laufenden.
   */
  pausiertGetrennt?: boolean;
  /** Die Seite bietet die gemerkten Baustellen selbst an (P-8) — dann ist „lässt sich nichts auswählen“ falsch. */
  ohneNetz?: boolean;
}) {
  const [projekte, setProjekte] = useState<WithId<Project>[]>([]);
  const [zustand, setZustand] = useState<'laedt' | 'fehler' | 'bereit'>('laedt');
  /** Wurde auf den Gesamtbestand ausgewichen, weil nichts aktiv ist? */
  const [ausweich, setAusweich] = useState(false);
  /*
    Reichte die Abfrage bis an ihre Grenze? Dann kann eine Baustelle fehlen,
    und das ist hier teuer: wer sie nicht findet, bucht auf die falsche oder
    gar nicht. Siehe `lib/listengrenzen.ts`.
  */
  const [angeschnitten, setAngeschnitten] = useState(false);
  const [versuch, setVersuch] = useState(0);
  /** Die Wahl von jetzt — sie bleibt in der Liste, wenn für eine andere Person neu gefragt wird. */
  const wahl = useRef(value);
  wahl.current = value;

  useEffect(() => {
    let verworfen = false;
    // Beim Wechsel der Person (Büro) bleibt die alte Liste stehen, bis die neue da ist.
    setZustand((z) => (z === 'bereit' ? z : 'laedt'));
    (async () => {
      try {
        let rows = await listActiveProjects(companyId, BAUSTELLEN_AUSWAHL_GRENZE, meineUid);
        let gewichen = false;
        if (rows.length === 0) {
          // Kein laufender Auftrag heißt nicht „nichts auswählbar": ein Schein
          // wird auch für eine gerade abgeschlossene Baustelle nachgereicht.
          rows = await listRecentProjects(companyId, 200);
          gewichen = true;
        }
        if (verworfen) return;
        setProjekte((alt) => {
          const gewaehlt = alt.find((p) => p.projectNumber === wahl.current);
          return gewaehlt && !rows.some((p) => p.id === gewaehlt.id) ? [gewaehlt, ...rows] : rows;
        });
        setAusweich(gewichen && rows.length > 0);
        // Nur die Abfrage der LAUFENDEN Baustellen hat diese Grenze; der
        // Ausweichweg bringt seine eigene mit und sagt es getrennt.
        setAngeschnitten(!gewichen && baustellenAuswahlAbgeschnitten(rows));
        setZustand('bereit');
      } catch {
        // Steht schon eine Liste da, bleibt sie: nur die Reihenfolge gilt noch der vorigen Person, wählen und suchen geht weiter.
        if (!verworfen) setZustand((z) => (z === 'bereit' ? z : 'fehler'));
      }
    })();
    return () => {
      verworfen = true;
    };
  }, [companyId, meineUid, versuch]);

  /**
   * Eine vorgegebene Baustelle nachladen, wenn sie nicht in der Liste steht.
   *
   * Tritt bei jedem Tiefenlink auf eine abgeschlossene Baustelle auf. Ohne
   * das bliebe der Wert gesetzt, das Feld zeigte aber „— wählen —", und der
   * Aufrufer bekäme nie einen Datensatz zu sehen.
   */
  useEffect(() => {
    if (zustand !== 'bereit' || !value) return;
    if (projekte.some((p) => p.projectNumber === value)) return;
    let verworfen = false;
    listProjectsByNumbers(companyId, [value])
      .then((rows) => {
        // Nur den Treffer aufnehmen. Etwas anderes anzuhängen liefe in eine
        // Schleife: die Bedingung oben bliebe wahr, und der Effekt startete
        // nach jedem Anhängen erneut.
        const treffer = rows.filter((p) => p.projectNumber === value);
        if (verworfen || treffer.length === 0) return;
        setProjekte((alt) => [...treffer, ...alt]);
      })
      .catch(() => undefined);
    return () => {
      verworfen = true;
    };
  }, [companyId, value, projekte, zustand]);

  /**
   * Den Datensatz zur gewählten Nummer nach oben reichen, sobald er da ist.
   *
   * Bei einem Tiefenlink steht die Nummer vor den Stammdaten fest; ohne diesen
   * Nachtrag behielte der Aufrufer sein `undefined` und liefe in genau den
   * toten Knopf, den die Komponente verhindern soll.
   */
  useEffect(() => {
    if (!value) return;
    const treffer = projekte.find((p) => p.projectNumber === value);
    if (treffer) onChange(value, treffer);
    // Nur beim Eintreffen der Daten, nicht bei jeder Neuzeichnung des Aufrufers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projekte, value]);

  /*
    Der eigene Satz macht das Feld ungültig, bis er wieder gelöscht wird —
    auch wenn der Aufrufer die Baustelle danach selbst setzt (aus einem
    Einsatz, per Link). Deshalb hängt das Löschen am Wert, nicht am Wählen.
  */
  useEffect(() => {
    (document.getElementById(id) as HTMLSelectElement | null)?.setCustomValidity?.('');
  }, [value, id]);

  /*
    DIE GEWÄHLTE BAUSTELLE GANZ LESBAR (Testbericht Runde 6, G14). Im
    Seitenfenster (Termin, Einsatz, Retoure) und am Handy schnitt das Feld
    „Kunde (Nummer)“ hinten ab — und damit die Nummer, die zwei Baustellen
    eines Kunden unterscheidet. Passt die Wahl nicht ins Feld, steht sie
    darunter vollständig und darf umbrechen; passt sie, steht nichts doppelt.
    Neu gemessen, wenn sich Wahl, Liste oder Breite ändern.
  */
  const [ganzeWahl, setGanzeWahl] = useState<string | null>(null);
  useLayoutEffect(() => {
    const feld = document.getElementById(id) as HTMLSelectElement | null;
    const messen = () => setGanzeWahl(abgeschnittenerText(feld));
    messen();
    if (!feld || typeof ResizeObserver === 'undefined') return;
    const beobachter = new ResizeObserver(messen);
    beobachter.observe(feld);
    return () => beobachter.disconnect();
  }, [id, value, projekte, zustand]);

  if (zustand === 'fehler' && bekannteNummer !== undefined) {
    return <div>
      <SelectField id={id} label={label} value={value} onChange={(e) => onChange(e.target.value)} required={required} pflicht={required}>
        <option value="">— ohne Zuordnung —</option>
        {bekannteNummer && <option value={bekannteNummer}>{bekannteNummer} · aufgezeichnete Baustelle</option>}
      </SelectField>
      <p className="mt-2 text-meta text-ink-muted">Die aufgezeichnete Zuordnung bleibt erhalten. Weitere Baustellen können erst mit Verbindung geladen werden.</p>
      <Button variant="ghost" onClick={() => setVersuch((v) => v + 1)}>Erneut versuchen</Button>
    </div>;
  }
  if (ohneNetz && zustand !== 'bereit') {
    return <p className="text-meta text-ink-muted">Weitere Baustellen gibt es erst wieder mit Verbindung.</p>;
  }
  if (zustand === 'fehler') {
    return (
      <Hinweiszeile stufe="fehl">
        <p>
          Die Baustellen konnten nicht geladen werden. Ohne sie lässt sich hier nichts auswählen.
        </p>
        <div className="mt-2">
          <Button variant="secondary" onClick={() => setVersuch((v) => v + 1)}>
            Erneut versuchen
          </Button>
        </div>
      </Hinweiszeile>
    );
  }

  // Nach dem Kunden; die Datenbank liefert ungeordnet. Auch mit der Nummer vorn
  // (`nummerVorn`): so stehen die Baustellen eines Kunden beisammen.
  const sortiert = [...projekte].sort(
    (a, b) =>
      (a.customerName ?? '').localeCompare(b.customerName ?? '', 'de') ||
      a.projectNumber.localeCompare(b.projectNumber, 'de'),
  );
  const laufend = sortiert.filter((p) => p.status === 'Aktiv' || p.status === 'Pausiert');
  const pausiert = pausiertGetrennt ? laufend.filter((p) => p.status === 'Pausiert') : [];
  const meine = meineUid ? laufend.filter((p) => p.assignedEmployees?.includes(meineUid) && !pausiert.includes(p)) : [];
  const aktiv = laufend.filter((p) => !meine.includes(p) && !pausiert.includes(p));
  const uebrige = sortiert.filter((p) => !laufend.includes(p));
  // Mit der Kurzbezeichnung (C3, E91): zwei Baustellen eines Kunden unterschied sonst nur die Nummer.
  const beschriften = (p: WithId<Project>) => baustelleInAuswahl(p, nummerVorn);

  return (
    <div>
      <SelectField
        id={id}
        label={label}
        value={value}
        onChange={(e) => {
          const nr = e.target.value;
          onChange(nr, projekte.find((p) => p.projectNumber === nr));
        }}
        required={required}
        /*
          PFLICHT HEISST AUCH HIER: STERN UND EIN EIGENER SATZ. Vorher ging
          `required` an den Browser, der Stern nicht mit — die Zeitmaske liess
          sich nicht speichern, und niemand sah vorher, warum. Die Blase des
          Browsers spricht seine Sprache und sagt „ein Element auswählen";
          dieser Satz sagt, welches (Prüflauf 24.09.2026, F6).
        */
        pflicht={required}
        onInvalid={(e) => e.currentTarget.setCustomValidity('Bitte eine Baustelle wählen.')}
        disabled={zustand === 'laedt'}
      >
        <option value="">{zustand === 'laedt' ? 'lädt …' : '— wählen —'}</option>
        {/*
          Getrennte Gruppen statt einer Mischliste: „abgeschlossen" ist eine
          bewusste Auswahl, keine, die man aus Versehen trifft.
        */}
        {meine.length > 0 && (
          <optgroup label="Meine Baustellen">
            {meine.map((p) => (
              <option key={p.id} value={p.projectNumber}>
                {beschriften(p)}
              </option>
            ))}
          </optgroup>
        )}
        {aktiv.length > 0 && (
          <optgroup label={meine.length > 0 ? 'Weitere laufende Baustellen' : 'Laufende Baustellen'}>
            {aktiv.map((p) => (
              <option key={p.id} value={p.projectNumber}>
                {beschriften(p)}
              </option>
            ))}
          </optgroup>
        )}
        {pausiert.length > 0 && (
          <optgroup label="Pausiert">
            {pausiert.map((p) => (
              <option key={p.id} value={p.projectNumber}>
                {beschriften(p)}
              </option>
            ))}
          </optgroup>
        )}
        {uebrige.length > 0 && (
          <optgroup label="Abgeschlossene Baustellen">
            {uebrige.map((p) => (
              <option key={p.id} value={p.projectNumber}>
                {beschriften(p)}
              </option>
            ))}
          </optgroup>
        )}
      </SelectField>
      {/* Für die Vorlesehilfe nicht noch einmal: sie liest den Wert des Feldes ohnehin ganz. */}
      {ganzeWahl && (
        <p className="auswahl-ganz" aria-hidden="true">
          {/* Eine Nummer bricht nicht am Bindestrich („B-2026-/0148“, wie Runde 6, G4). */}
          {ganzeWahl.split(/(\S*\d+-\d\S*)/).map((teil, i) =>
            i % 2 === 1 ? <span key={i} className="nr">{teil}</span> : teil,
          )}
        </p>
      )}

      {zustand === 'bereit' && projekte.length === 0 && (
        <div className="mt-2">
          <Hinweiszeile stufe="warn">
            <p>
              Es ist noch keine Baustelle angelegt. Sie entsteht entweder direkt unter „Baustellen“
              oder automatisch, sobald ein Angebot angenommen wird.
            </p>
          </Hinweiszeile>
        </div>
      )}
      {ausweich && (
        <p className="mt-2 text-meta text-ink-muted">
          Keine laufende Baustelle — angezeigt werden die zuletzt angelegten, unabhängig vom
          Status.
        </p>
      )}
      {/*
        Eine Auswahl, in der etwas fehlt, sagt von sich aus nichts — sie sieht
        vollständig aus. Für ein Auswahlfeld ist das die schlimmste Form einer
        Grenze: der Monteur sucht seine Baustelle, findet sie nicht und bucht
        auf eine andere. Deshalb steht es hier, auch wenn es heute nie
        erscheint.
      */}
      {/*
        ÜBER DIE GRENZE HINAUS SUCHEN (A11, Durchsicht 15.11.2026). Vorher
        stand hier nur der Hinweis, die Baustelle unter „Baustellen“ zu
        suchen — bei Betrieben, die jede Reparatur als Baustelle führen, der
        Alltag. Jetzt sucht die Datenbank über alle; die gefundene steht danach
        auch in der Liste.
      */}
      {angeschnitten && (
        <div className="mt-2 space-y-1">
          <p className="text-meta text-ink-muted">
            Die Liste zeigt {BAUSTELLEN_AUSWAHL_GRENZE} laufende Baustellen: die zugeteilten, die zuletzt gebuchten und die jüngsten. Jede andere findet die Suche.
          </p>
          <BaustellenSuche
            companyId={companyId}
            id={`${id}-suche`}
            label="Andere Baustelle suchen"
            value=""
            onChange={(_, p) => {
              if (!p) return;
              setProjekte((alt) => (alt.some((x) => x.id === p.id) ? alt : [p, ...alt]));
              onChange(p.projectNumber, p);
            }}
          />
        </div>
      )}
    </div>
  );
}
