import { useEffect, useState } from 'react';
import { bestellungenListe, type BestellungKurz } from '@/lib/db/bestellungen';
import { datumKurz } from '@/lib/datum';
import { localDateStr } from '@/lib/time';
import Card from '@/components/Card';
import { Zustand } from '@/components/Badge';
import { List, ListRow } from '@/components/ListRow';
import { Listenleiste, MehrAnzeigen } from '@/components/LotBausteine';
import { EmptyState, ErrorState } from '@/components/States';
import { bestellungStand } from './bestellung';

const SEITE = 20;

/**
 * Alle Bestellungen, die jüngste zuerst — auch die gelieferten: „welche
 * Bestellung war das?“ fragt der Vertreter, wenn die Ware längst da ist. Ohne
 * eine einzige steht hier nichts.
 */
export default function BestellungenListe({ stand, onOeffnen }: {
  /** Ändert sich, wenn die Einkaufsliste sich geändert hat — dann neu laden. */
  stand: unknown;
  onOeffnen: (id: string) => void;
}) {
  const [liste, setListe] = useState<{ gesamt: number; zeilen: BestellungKurz[] } | null>(null);
  const [fehler, setFehler] = useState(false);
  const [suche, setSuche] = useState('');
  const [anzahl, setAnzahl] = useState(SEITE);
  const [laedt, setLaedt] = useState(false);

  useEffect(() => {
    let weg = false;
    const zeit = setTimeout(() => {
      setLaedt(true);
      bestellungenListe(anzahl, suche)
        .then((l) => { if (!weg) { setListe(l); setFehler(false); } })
        .catch(() => { if (!weg) setFehler(true); })
        .finally(() => { if (!weg) setLaedt(false); });
    }, suche ? 250 : 0);
    return () => { weg = true; clearTimeout(zeit); };
  }, [anzahl, suche, stand]);

  if (fehler) return <Card title="Bestellungen"><ErrorState message="Die Bestellungen konnten nicht geladen werden." /></Card>;
  if (!liste || (liste.gesamt === 0 && !suche)) return null;
  return (
    <Card
      title="Bestellungen"
      hint="Jede Bestellung, die über „Bestellen …“ angelegt wurde, mit Nummer und Stand — zum Nachsehen, Nachdrucken und Senden. Was vorher nur als bestellt markiert wurde, hat keinen Beleg."
    >
      {(suche || liste.gesamt > 5) && (
        <Listenleiste suche={{ id: 'bestellungen-suche', wert: suche, onChange: (w) => { setSuche(w); setAnzahl(SEITE); }, platzhalter: 'Nummer, Artikel, Baustelle', name: 'Bestellungen suchen' }} />
      )}
      {liste.zeilen.length === 0 ? <EmptyState>Keine Bestellung gefunden.</EmptyState> : (
        <List>
          {liste.zeilen.map((b) => {
            const s = bestellungStand(b);
            return (
              <ListRow
                key={b.id}
                title={b.lieferant}
                nummer={b.nummer}
                subtitle={`bestellt ${datumKurz(localDateStr(new Date(b.bestelltAm)))}${b.besteller ? `, ${b.besteller}` : ''}`}
                zustand={<Zustand stand={s.stand}>{s.text}</Zustand>}
                pfeil
                onOeffnen={() => onOeffnen(b.id)}
              />
            );
          })}
        </List>
      )}
      <MehrAnzeigen anzahl={liste.gesamt - liste.zeilen.length} laedt={laedt} onClick={() => setAnzahl((n) => n + SEITE)} />
    </Card>
  );
}
