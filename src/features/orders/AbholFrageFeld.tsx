import type { MaterialOrder } from '@/types';
import { mengeText } from './abschlussText';
import ArtikelMengeFeld from './ArtikelMengeFeld';
import type { AbholFrageStand } from './useAbholFrage';

/** Die Frage aus `useAbholFrage` im Abholfenster — für Monteur und Büro dieselbe. */
export default function AbholFrageFeld({ id, o, stand }: {
  id: string; o: Pick<MaterialOrder, 'quantity' | 'einheit'>; stand: AbholFrageStand;
}) {
  if (stand.fehler) {
    return (
      <p className="text-meta text-danger" role="alert">
        Die Einheit im Lager war nicht zu laden. Bitte das Fenster schließen und noch einmal öffnen.
      </p>
    );
  }
  if (!stand.frage) return null;
  const { einheit, artikel } = stand.frage;
  return (
    <ArtikelMengeFeld
      id={id}
      label={`Aus dem Lager in ${einheit}`}
      satz={`Angefordert: ${mengeText(o)} — „${artikel}“ zählt im Lager in ${einheit}. Wie viel ${einheit} gehen mit?`}
      einheit={einheit}
      packung={stand.packung}
      wert={stand.wert}
      onChange={stand.setWert}
    />
  );
}
