import { useState } from 'react';
import Card from '@/components/Card';
import { List, ListRow } from '@/components/ListRow';
import { InputField, FormGrid } from '@/components/Field';
import ZahlFeld from '@/components/ZahlFeld';
import { euro, euroBetrag } from '@/lib/betrag';
import { datumAT, tagKurz, tagLang, tagVorlesen } from '@/lib/datum';
import { menge } from '@/lib/menge';
import { fmtDauer, fmtStunden, todayStr } from '@/lib/time';

/* Feste Werte, wo die Form zählt; der Tag ist heute, damit das weggelassene Jahr zu sehen ist. */
const VORJAHR = `${Number(todayStr().slice(0, 4)) - 1}-12-30`;

const FORMEN: [string, string, string][] = [
  ['Betrag', 'Zeichen vor der Zahl', euro(22104.6)],
  ['Satz je Stunde', 'Zeichen gehört zur Einheit', `${euroBetrag(78)} €/h`],
  ['Menge', 'Zahl und Einheit', menge(12, 'Stk')],
  ['Gebuchte Dauer', 'Stunden und Minuten', fmtDauer(510)],
  ['Kalkulierte Stunden', 'Dezimalstunden', `${fmtStunden(240)} h`],
  ['Tag in einer Liste', 'ohne Punkt, ohne laufendes Jahr', tagKurz(todayStr())],
  ['Tag im Vorjahr', 'mit Jahr', tagKurz(VORJAHR)],
  ['Tag in einem Titel', 'Wochentag ausgeschrieben', tagLang(todayStr())],
  ['Vorgelesener Tag', 'immer mit Jahr', tagVorlesen(todayStr())],
  ['Datum als Angabe', 'Rechnungsdatum, „gültig bis“', datumAT(todayStr())],
];

/**
 * EINE SCHREIBWEISE (Paket 10 der Durchsicht vom 23.11.2026): Formate, Titel
 * nach Rollen und die Felder mit ihren Tastaturen — die Tastatur selbst zeigt
 * nur ein Telefon. Die Regeln stehen in `style.md` und `woerter.md`.
 */
export default function MusterSchreibweise() {
  const [betrag, setBetrag] = useState('78,50');
  const [saldo, setSaldo] = useState('-8');
  return (
    <>
      <Card title="Schreibweise · Zahlen, Zeiten, Mengen" buendig>
        <List>
          {FORMEN.map(([name, regel, wert]) => <ListRow key={name} title={name} subtitle={regel} wert={wert} />)}
        </List>
      </Card>

      <Card title="Titel nach Rollen">
        <div className="space-y-2 font-semibold text-ink-deep">
          <p className="font-titel text-3xl font-normal">Seite · 30 px</p>
          <p className="titel-karte">Blatt und Fenster · 22 px</p>
          <p className="text-fliess text-ink-muted">Gruppe · 15 px, gedämpft</p>
          <p className="teil-titel">Teil · 15 px</p>
        </div>
      </Card>

      <Card title="Tastaturen">
        <FormGrid>
          <InputField id="muster-ganz" label="Pause (Min.)" type="number" min={0} tastatur="ganz" defaultValue="30" />
          <ZahlFeld id="muster-komma" label="Betrag (€)" value={betrag} onChange={setBetrag} />
          <ZahlFeld id="muster-minus" label="Start-Saldo (Stunden)" negativ value={saldo} onChange={setSaldo} />
          <InputField id="muster-suche" label="Baustelle suchen" type="search" tastatur="suche" />
          <InputField id="muster-kennung" label="Kennzeichen" tastatur="kennung" />
          <InputField id="muster-person" label="Ansprechpartner" tastatur="person" enterKeyHint="done" />
        </FormGrid>
      </Card>
    </>
  );
}
