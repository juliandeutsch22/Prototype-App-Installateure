import { useState, type FormEvent } from 'react';
import BottomSheet from '@/components/BottomSheet';
import Button from '@/components/Button';
import Card from '@/components/Card';
import { InputField, TextareaField } from '@/components/Field';
import Fensteraktionen from '@/components/Fensteraktionen';
import FormularFenster from '@/components/FormularFenster';
import { NeuKnopf } from '@/components/Symbolknoepfe';
import { useToast } from '@/components/Toast';
import { useFormularEntwurf } from '@/lib/formularEntwurf';

/**
 * PAKET 9 (Durchsicht 23.11.2026) auf der Musterseite: der Fuß eines Fensters,
 * Ungespeichertes und „Neu in dieser Liste“ — die Bausteine, auf die die
 * Seitenpakete ihre Fenster und Blattköpfe umstellen. Hier misst
 * `tests/links/fensterFuss.spec.ts`, solange noch keine Seite sie trägt.
 */
const LEER = { titel: '', ort: '', telefon: '', ansprechpartner: '', notiz: '' };
type Termin = typeof LEER;
const BESTAND: Termin = { titel: 'Abnahme Heizraum', ort: 'Ringstraße 3', telefon: '0664 1234567', ansprechpartner: 'Franz Hinterer', notiz: '' };

function Felder({ id, wert, setzen }: { id: string; wert: Termin; setzen: (w: Termin) => void }) {
  return (
    <>
      <InputField id={`${id}-titel`} label="Worum geht es" value={wert.titel} onChange={(e) => setzen({ ...wert, titel: e.target.value })} />
      <InputField id={`${id}-ort`} label="Ort" value={wert.ort} onChange={(e) => setzen({ ...wert, ort: e.target.value })} />
      <InputField id={`${id}-telefon`} label="Telefon vor Ort" type="tel" value={wert.telefon} onChange={(e) => setzen({ ...wert, telefon: e.target.value })} />
      <InputField id={`${id}-person`} label="Ansprechpartner" tastatur="person" value={wert.ansprechpartner} onChange={(e) => setzen({ ...wert, ansprechpartner: e.target.value })} />
      <TextareaField id={`${id}-notiz`} label="Notiz" rows={8} value={wert.notiz} onChange={(e) => setzen({ ...wert, notiz: e.target.value })} />
    </>
  );
}

export default function MusterFenster() {
  const toast = useToast();
  const [offen, setOffen] = useState<'neu' | 'bearbeiten' | 'allein' | null>(null);
  const zu = () => setOffen(null);
  const neu = useFormularEntwurf<Termin>('muster-termin', LEER);
  const [bestand, setBestand] = useState(BESTAND);
  const [wert, setWert] = useState(BESTAND);
  const [saetze, setSaetze] = useState(['20', '10']);
  // Nur die Zeile, die gerade dazukam, holt den Fokus — nicht die beiden beim Öffnen der Seite.
  const [angelegt, setAngelegt] = useState(false);

  function anlegen(e: FormEvent) {
    e.preventDefault();
    neu.verwerfen();
    zu();
    toast.success('Termin angelegt (Muster).');
  }
  function speichern(e: FormEvent) {
    e.preventDefault();
    setBestand(wert);
    zu();
    toast.success('Gespeichert (Muster).');
  }

  return (
    <>
      <Card
        title="Fuß eines Fensters und Ungespeichertes"
        hint="Ein Fuß für jedes Fenster (Fensteraktionen fest): Er klebt am unteren Rand, die Hauptaktion steht kompakt rechts, der Nebenweg links daneben, alles Weitere im ⋯. Über die Breite geht am Handy nur ein Abschluss, der allein steht. Ein „Neu“-Fenster behält den Entwurf und sagt es beim nächsten Öffnen; beim Bearbeiten fragt das Schließen, wenn etwas geändert ist; ein leeres Fenster schließt ohne Frage."
      >
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => setOffen('neu')}>Termin anlegen (Muster)</Button>
          <Button variant="secondary" onClick={() => { setWert(bestand); setOffen('bearbeiten'); }}>Termin ändern (Muster)</Button>
          <Button variant="secondary" onClick={() => setOffen('allein')}>Antrag stellen (Muster)</Button>
        </div>
      </Card>

      <Card
        title="Neu in dieser Liste"
        hint="Im Kopf eines Blatts legt der runde Knopf mit Plus etwas in die Liste darunter an (NeuKnopf). Sein Name steht für die Vorlesehilfe und beim Darüberfahren; kommt eine Zeile mit Feldern dazu, springt der Fokus hinein. Die Hauptaktion der Seite bleibt ein Wort im Seitenkopf."
        action={<NeuKnopf label="Steuersatz anlegen (Muster)" onClick={() => { setAngelegt(true); setSaetze((z) => [...z, '']); }} />}
      >
        <div className="formular space-y-4">
          {saetze.map((satz, i) => (
            <InputField
              key={i}
              id={`muster-satz-${i}`}
              label={`Steuersatz ${i + 1} (%)`}
              value={satz}
              autoFocus={angelegt && i === saetze.length - 1}
              onChange={(e) => setSaetze((z) => z.map((alt, j) => (j === i ? e.target.value : alt)))}
            />
          ))}
        </div>
      </Card>

      <FormularFenster open={offen === 'neu'} titel="Termin anlegen (Muster)" art="neu" geaendert={neu.geaendert} onSchliessen={zu} onVerwerfen={neu.verwerfen}>
        {(abbrechen) => (
          <form onSubmit={anlegen} className="formular space-y-4" aria-label="Termin anlegen (Muster)">
            <Felder id="muster-termin-neu" wert={neu.wert} setzen={neu.setzen} />
            <Fensteraktionen
              fest
              about="Termin anlegen (Muster)"
              zweit={<Button type="button" variant="secondary" onClick={abbrechen}>Abbrechen</Button>}
              haupt={<Button type="submit">Termin anlegen</Button>}
            />
          </form>
        )}
      </FormularFenster>

      <FormularFenster open={offen === 'bearbeiten'} titel="Termin ändern (Muster)" art="bearbeiten" geaendert={JSON.stringify(wert) !== JSON.stringify(bestand)} onSchliessen={zu} onVerwerfen={() => setWert(bestand)}>
        <form onSubmit={speichern} className="formular space-y-4" aria-label="Termin ändern (Muster)">
          <Felder id="muster-termin-aendern" wert={wert} setzen={setWert} />
          <Fensteraktionen
            fest
            about="Termin (Muster)"
            zweit={<Button type="button" variant="secondary" onClick={() => toast.info('Ganzer Tag (Muster).')}>Ganzen Tag ansehen</Button>}
            haupt={<Button type="submit">Speichern</Button>}
            weitere={[{ label: 'Löschen …', onSelect: () => toast.info('Löschen fragt erst nach (Muster).'), danger: true }]}
          />
        </form>
      </FormularFenster>

      <BottomSheet open={offen === 'allein'} onClose={zu} label="Antrag stellen (Muster)" titel="Antrag stellen (Muster)" auchBreit>
        <div className="space-y-4">
          <p className="text-fliess">Ein Abschluss, der allein steht: am Handy über die ganze Breite.</p>
          <Fensteraktionen fest about="Antrag (Muster)" haupt={<Button onClick={() => { zu(); toast.success('Eingereicht (Muster).'); }}>Antrag einreichen</Button>} />
        </div>
      </BottomSheet>
    </>
  );
}
