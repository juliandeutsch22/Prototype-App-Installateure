import { useState } from 'react';
import Card from '@/components/Card';
import Suchfeld from '@/components/Suchfeld';
import { Listenleiste, Segmente } from '@/components/LotBausteine';
import { List, ListRow } from '@/components/ListRow';
import { EmptyState } from '@/components/States';

const NAMEN = ['Familie Huber', 'Gasthof Zur Post', 'Wohnungseigentümergemeinschaft Hauptstraße 112–118'];

/** Die Suche in ihren zwei Lagen (Paket 9): in der Leiste einer Liste und für sich über einem Inhalt. */
export default function MusterSuche() {
  const [ansicht, setAnsicht] = useState<'aktiv' | 'alle'>('aktiv');
  const [liste, setListe] = useState('');
  const [allein, setAllein] = useState('');
  const treffer = NAMEN.filter((n) => n.toLowerCase().includes(liste.trim().toLowerCase()));
  return (
    <>
      <Card title="Suche in einer Liste" buendig hint="Ein Tipp auf Lupe oder Rand trifft das Feld. Am Handy steht die Suche über den Reitern; am Tablet nimmt sie die ganze Zeile, sobald die Leiste umbricht.">
        <Listenleiste
          reiter={<Segmente name="Muster zeigen" werte={[{ wert: 'aktiv', text: 'Aktiv' }, { wert: 'alle', text: 'Alle Kunden' }]} wert={ansicht} onChange={setAnsicht} />}
          suche={{ id: 'muster-listensuche', wert: liste, onChange: setListe, platzhalter: 'Name oder Ort', name: 'Musterkunden suchen' }}
        />
        {treffer.length === 0 ? <EmptyState>Kein Kunde passt zu „{liste.trim()}“.</EmptyState> : (
          <List>{treffer.map((n) => <ListRow key={n} title={n} />)}</List>
        )}
      </Card>
      <Card title="Suche für sich">
        <Suchfeld id="muster-suche" wert={allein} onChange={setAllein} platzhalter="z. B. Skonto, IBAN, Urlaubsjahr" name="Muster suchen" />
      </Card>
    </>
  );
}
