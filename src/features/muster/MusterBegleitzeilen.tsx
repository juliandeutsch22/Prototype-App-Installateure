import Angaben, { Nummer } from '@/components/Angaben';
import Card from '@/components/Card';
import Schalter from '@/components/Schalter';
import { ListRow, List } from '@/components/ListRow';
import { Zustand } from '@/components/Badge';

/**
 * BEGLEITZEILEN, KARTENKOPF UND SEITENKOPF (Paket 11 der Durchsicht vom
 * 23.11.2026; Regeln in `style.md`, „Text und Punkte“). Die Zeilen tragen
 * lange Namen wie die Beispieldaten der Vorschau — an kurzen sähe jede Form
 * gut aus. Hier wird nichts gespeichert.
 */
const ZEILEN = [
  {
    titel: 'Wohnungseigentümergemeinschaft Hauptstraße 112–118',
    teile: ['Heizungstausch Stiege 2', <Nummer>B-2026-0147</Nummer>],
    zustand: <Zustand stand="laeuft">läuft</Zustand>,
  },
  { titel: 'Lieferung (Aviso)', teile: ['Fr, 25.12.', <Nummer>07:00–09:00</Nummer>] },
  { titel: 'Kupferrohr 15 mm', teile: ['Rohre', 'Lager', <Nummer>240 m</Nummer>, <Nummer>€ 4,20</Nummer>] },
  {
    titel: 'Gasthof Post',
    teile: ['Gasbrennwertkessel', 'alle 12 Monate', 'Schlüssel beim Nachbarn'],
    zustand: <Zustand stand="achtung">fällig</Zustand>,
  },
];

export default function MusterBegleitzeilen({ auskunft, onAuskunft }: { auskunft: boolean; onAuskunft: (an: boolean) => void }) {
  return (
    <Card
      title="Begleitzeilen"
      anzahl={ZEILEN.length}
      buendig
      hint="Höchstens ein Punkt je Zeile, nur zwischen zwei Wortangaben. Gemessenes steht in Mono mit festem Abstand, ohne Punkt davor. Eine dritte Wortangabe beginnt eine neue Zeile. Die Zahl der Einträge steht in Klammern am Kartentitel."
    >
      <List>
        {ZEILEN.map((z) => (
          <ListRow key={z.titel} title={z.titel} subtitle={<Angaben teile={z.teile} />} zustand={z.zustand} />
        ))}
      </List>
      <div className="border-t border-line px-[var(--blatt-rand)] py-4">
        <Schalter
          id="muster-kopf-auskunft"
          label="Seitenkopf oben: Auskunft statt Beschreibung"
          beschreibung="Eine Auskunft bleibt auch am Handy stehen, eine Beschreibung steht dort in der Hilfe."
          an={auskunft}
          onChange={onAuskunft}
        />
      </div>
    </Card>
  );
}
