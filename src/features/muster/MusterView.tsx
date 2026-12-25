import MusterZeitablauf from './MusterZeitablauf';
import { useState } from 'react';
import PageHeader from '@/components/PageHeader';
import Card from '@/components/Card';
import Button from '@/components/Button';
import RowMenu from '@/components/RowMenu';
import Metric, { MetricRow } from '@/components/Metric';
import InfoHint from '@/components/InfoHint';
import BottomSheet from '@/components/BottomSheet';
import ConfirmDialog from '@/components/ConfirmDialog';
import { ListRow, List } from '@/components/ListRow';
import Angaben, { Nummer } from '@/components/Angaben';
import { Zustand, Marke } from '@/components/Badge';
import { InputField, SelectField, FormGrid } from '@/components/Field';
import {
  Arbeitszeile,
  Kurzzeile,
  LotVerlauf,
  MehrAnzeigen,
  Sammelleiste,
  WeitereAngaben,
} from '@/components/LotBausteine';
import { useToast } from '@/components/Toast';
import { useDarstellung } from '@/lib/darstellung';
import MusterUebersicht from './MusterUebersicht';
import MusterPlanung from './MusterPlanung';
import MusterMonat from './MusterMonat';
import MusterPlanlinie from './MusterPlanlinie';
import MusterZeitfelder from './MusterZeitfelder';
import MusterV10 from './MusterV10';
import MusterBedienung from './MusterBedienung';
import MusterFenster from './MusterFenster';
import MusterSchalter from './MusterSchalter';
import MusterSuche from './MusterSuche';
import MusterHinweise from './MusterHinweise';
import MusterDatum from './MusterDatum';
import MusterSchreibweise from './MusterSchreibweise';
import MusterBegleitzeilen from './MusterBegleitzeilen';

/**
 * DIE MUSTERSEITE (Protokoll Abschnitt 4.2, seit 13.11.2026 die Referenz der
 * Designlinie V10, Implementierungsauftrag 11.7): jeder Baustein
 * einmal, mit Beispieldaten und ohne Wirkung auf den Betrieb. Nur für
 * Administrator und globalen Admin — sie ist ein Werkzeug für die Abnahme,
 * kein Teil der Arbeit.
 *
 * Hier wird nichts gespeichert. Jede „Aktion“ zeigt nur eine Meldung.
 */

/* Die Rollen der Designlinie V10 (style.md, „Farb- und Rollentokens“) — nach Aufgabe benannt, nicht nach Ton. */
const FARBEN: [string, string][] = [
  ['Grund', '--bg'],
  ['Blatt', '--surface'],
  ['App-Fläche', '--surface-2'],
  ['Tinte', '--text'],
  ['Gedämpft', '--text-muted'],
  ['Linie', '--border'],
  ['Petrol', '--brand'],
  ['Petrol als Text', '--accent-deep'],
  ['Auswahl', '--auswahl'],
  ['Auswahlkontur', '--auswahl-kontur'],
  ['Fokus', '--fokus'],
  ['Arbeitstag', '--dunkel-flaeche'],
  ['Pause', '--pause-flaeche'],
  ['Navigation', '--navi'],
  ['Warnung', '--warning'],
  ['Fehler', '--danger'],
];

const DARSTELLUNGEN = [
  { wert: 'hell', label: 'Hell', zusatz: 'Standard' },
  { wert: 'dunkel', label: 'Dunkel', zusatz: 'Eigene dunkle Petrol-Welt' },
  { wert: 'system', label: 'System', zusatz: 'Folgt dem Gerät' },
] as const;

const ANFORDERUNGEN = [
  { id: 'a1', titel: 'Kupferrohr 15 mm, 10 m', info: 'Baustelle Gleisdorf · eilt', schritt: 'Annehmen' },
  { id: 'a2', titel: 'Pressfitting Bogen 15 mm, 20 Stk', info: 'Baustelle Weiz · seit gestern', schritt: 'Annehmen' },
  { id: 'a3', titel: 'Thermostatkopf, 4 Stk', info: 'Baustelle Graz · abholbereit', schritt: 'Abgeholt' },
];

export default function MusterView() {
  const toast = useToast();
  const [darstellung, setDarstellung] = useDarstellung();
  const [gewaehlt, setGewaehlt] = useState<string[]>([]);
  const [fenster, setFenster] = useState(false);
  const [dialog, setDialog] = useState(false);
  const [gezeigt, setGezeigt] = useState(2);
  const [auskunft, setAuskunft] = useState(false);
  const zeilen = ['Familie Huber', 'Wohnungseigentümergemeinschaft Hauptstraße 112–118', 'Gasthof Post', 'Bäckerei Pichler', 'Volksschule Weiz'];

  const wahl = (id: string, an: boolean) =>
    setGewaehlt((g) => (an ? [...g, id] : g.filter((x) => x !== id)));

  return (
    <div className="space-y-6">
      <PageHeader
        ort="Werkzeug für die Abnahme"
        title="Musterseite"
        {...(auskunft ? { auskunft: 'Stand: 13.11.2026' } : { subtitle: 'Jeder Baustein der Designlinie V10 einmal' })}
        hilfe="Diese Seite zeigt die Bausteine der Oberfläche. Nichts hier wird gespeichert."
        mehr={
          <RowMenu
            about="Musterseite"
            items={[
              { label: 'Beispiel: Exportieren', onSelect: () => toast.info('Nur ein Muster.') },
              { label: 'Beispiel: Löschen', onSelect: () => setDialog(true), danger: true },
            ]}
          />
        }
        action={<Button onClick={() => setFenster(true)}>Seitenfenster öffnen</Button>}
      />

      {/* Dieselbe Wahl wie unter „Mein Konto → Darstellung und Bewegung“ — die Musterseite prüft beide Sätze. */}
      <Card title="Darstellung" hint="Hell ist Standard. Dunkel und System gelten nur auf diesem Gerät und nur auf ausdrückliche Wahl.">
        <fieldset className="wahl-gruppe">
          <legend className="sr-only">Darstellung</legend>
          {DARSTELLUNGEN.map((d) => (
            <label key={d.wert} className="wahl-option">
              <input type="radio" name="muster-darstellung" value={d.wert} checked={darstellung === d.wert} onChange={() => setDarstellung(d.wert)} />
              <span className="wahl-text">
                <span className="wahl-name">{d.label}</span>
                <span className="wahl-zusatz">{d.zusatz}</span>
              </span>
            </label>
          ))}
        </fieldset>
      </Card>

      <Card title="Grundwerte">
        <div className="grid grid-cols-2 gap-x-6 md:grid-cols-3">
          {FARBEN.map(([name, token]) => (
            <div key={token} className="muster-farbe">
              <span className="muster-feld" style={{ background: `var(${token})` }} aria-hidden="true" />
              <span>{name}</span>
            </div>
          ))}
        </div>
        {/* V10: Serife für Seiten- und Blatttitel, regulär; Bedienung und Zahlen in DM Sans; Zeichenfolgen in Plex Mono. */}
        <p className="mt-4 font-titel text-3xl font-normal text-ink-deep">Seitentitel in Source Serif 4</p>
        <p className="font-titel text-xl font-normal text-ink-deep">Bereichstitel</p>
        <p className="text-fliess">Fließtext und Bedienung in DM Sans</p>
        <p className="text-meta text-ink-muted">Nebeninfo und Metadaten</p>
        <p className="text-fliess"><Angaben teile={[<Nummer>€ 18 240,00</Nummer>, <Nummer>07:30–16:15</Nummer>, <Nummer>PR-2026-0190</Nummer>]} /></p>
      </Card>

      <MusterPlanlinie />

      <MetricRow>
        <Metric label="Offen" value="€ 18 240,00" to="/_muster" />
        <Metric label="Überfällig" value="€ 1 120,00" tone="danger" to="/_muster" />
        <Metric label="Bezahlt im Monat" value="€ 9 860,00" hint="Zahlungseingänge seit 01.10." to="/_muster" />
        <Metric label="Knapp" value="2" tone="warning" />
      </MetricRow>

      <Card title="Zu erledigen" buendig>
        <List>
          {zeilen.slice(0, gezeigt).map((z, i) => (
            <ListRow
              key={z}
              title={z}
              subtitle={i === 0 ? <Angaben teile={[<Nummer>RE-2026-1498</Nummer>, 'seit 6 Tagen']} /> : 'Baustelle · diese Woche'}
              wert={i === 0 ? '€ 1 120,00' : undefined}
              zustand={i === 0 ? <Zustand stand="schlecht">Mahnen</Zustand> : <Zustand stand="offen">Einplanen</Zustand>}
              onOeffnen={() => setFenster(true)}
              pfeil
            />
          ))}
        </List>
        <MehrAnzeigen anzahl={zeilen.length - gezeigt} onClick={() => setGezeigt(zeilen.length)} />
      </Card>

      {/* Paket 11: Verbinder, Nummer, Zahl am Kartentitel, Auskunft im Seitenkopf. */}
      <MusterBegleitzeilen auskunft={auskunft} onAuskunft={setAuskunft} />

      <Card title="Fünf Zustände">
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Zustand stand="offen">Offen</Zustand>
          <Zustand stand="laeuft">Läuft</Zustand>
          <Zustand stand="ruht">Erledigt</Zustand>
          <Zustand stand="achtung">Achtung</Zustand>
          <Zustand stand="schlecht">Fehler</Zustand>
          <Marke>Marke ohne Urteil</Marke>
        </div>
      </Card>

      <Card title="Arbeitsliste" buendig>
        <div className="p-4">
          <Sammelleiste
            anzahl={gewaehlt.length}
            aktion={{
              text: 'Alle: nächster Schritt',
              onClick: () => {
                const vorher = gewaehlt;
                setGewaehlt([]);
                toast.success(`${vorher.length} weitergesetzt`, { label: 'Rückgängig', onClick: () => setGewaehlt(vorher) });
              },
            }}
            onAufheben={() => setGewaehlt([])}
          />
        </div>
        <ul>
          {ANFORDERUNGEN.map((a) => (
            <Arbeitszeile
              key={a.id}
              name={a.titel}
              gewaehlt={gewaehlt.includes(a.id)}
              onWahl={(an) => wahl(a.id, an)}
              onOeffnen={() => setFenster(true)}
              schritt={{ text: a.schritt, onClick: () => toast.success(`${a.schritt}: ${a.titel}`, { label: 'Rückgängig', onClick: () => toast.info('Zurückgenommen.') }) }}
            >
              <span className="zeile-text">
                <span className="zeile-titel block">{a.titel}</span>
                <span className="zeile-meta block">{a.info}</span>
              </span>
            </Arbeitszeile>
          ))}
        </ul>
      </Card>

      <Card title="Akte: Kurzzeilen und Verlauf" buendig>
        <Kurzzeile name="Kunde" wert="Familie Huber">Hauptplatz 1, 8200 Gleisdorf · 0664 123 45 67</Kurzzeile>
        <Kurzzeile name="Budget" wert="40 h, davon 31 h gebucht">Facharbeiter 24 h, Helfer 7 h</Kurzzeile>
        <div className="border-t border-line p-4">
          <LotVerlauf
            name="Verlauf"
            punkte={[
              { titel: 'Angelegt', zeit: '02.10.2026' },
              { titel: 'Eingeplant', zeit: '05.10.2026' },
              { titel: 'In Arbeit', zeit: 'heute', jetzt: true },
            ]}
          />
        </div>
      </Card>

      <Card title="Formular">
        <div className="formular space-y-4">
          <InputField id="m-name" label="Name" pflicht defaultValue="Familie Huber" />
          <FormGrid>
            <InputField id="m-plz" label="PLZ" defaultValue="8200" />
            <InputField id="m-ort" label="Ort" defaultValue="Gleisdorf" />
          </FormGrid>
          <p className="text-meta text-ink-muted">
            Hinweise höchstens eine Zeile <InfoHint about="Hinweise">Längeres steht hinter „Hilfe zu dieser Seite“.</InfoHint>
          </p>
          <WeitereAngaben>
            <SelectField id="m-art" label="Kundenart" defaultValue="privat">
              <option value="privat">Privat</option>
              <option value="unternehmen">Unternehmen</option>
            </SelectField>
          </WeitereAngaben>
          <div className="fuss-aktionen">
            <Button variant="secondary" onClick={() => toast.info('Nichts geändert.')}>Abbrechen</Button>
            <Button onClick={() => toast.success('Gespeichert (Muster).')}>Speichern</Button>
          </div>
        </div>
      </Card>

      {/* Durchsicht 15.11.2026 (U1–U4): Hauptaktion, Neu und Fenster. */}
      <MusterBedienung />
      <MusterFenster />
      {/* U6, E3: Schalter für Sofortiges, Kästchen für die Auswahl im Formular. */}
      <MusterSchalter />
      <MusterSuche />
      {/* U5/U9: Warnung mit Zeichen, ein Satz plus „Anzeigen“. */}
      <MusterHinweise />
      {/* U10, E5: Datum und Uhrzeit deutsch neben dem Feld des Geräts. */}
      <MusterDatum />

      {/* M06b: die freien Zeitfelder in Maske und Liste. */}
      <MusterZeitfelder />
      <MusterZeitablauf />

      {/* Paket 10 der Durchsicht: Formate, Titelrollen, Tastaturen. */}
      <MusterSchreibweise />

      <MusterV10 />

      {/* Runde 4: Bausteine der Mitarbeiterübersicht, der Woche und des Monats. */}
      <MusterUebersicht />
      <MusterPlanung />
      <MusterMonat />

      <BottomSheet open={fenster} onClose={() => setFenster(false)} label="Muster" auchBreit titel="Seitenfenster">
        <p className="text-fliess">Am Schreibtisch und Tablet rechts, am Handy ein Blatt von unten. Esc schließt.</p>
        <div className="mt-4">
          <Button onClick={() => setFenster(false)}>Fertig</Button>
        </div>
      </BottomSheet>

      <ConfirmDialog
        open={dialog}
        title="Unumkehrbar"
        message="Bestätigung nur für Unumkehrbares — sonst „Rückgängig“."
        onConfirm={() => setDialog(false)}
        onCancel={() => setDialog(false)}
      />
    </div>
  );
}
