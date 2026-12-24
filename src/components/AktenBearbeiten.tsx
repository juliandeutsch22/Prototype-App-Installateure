import type { ReactNode } from 'react';
import FormularFenster from './FormularFenster';

/** Das Schließen eines Fensters ist keine Zustimmung zum Verlust eines Entwurfs. */
export default function AktenBearbeiten({ offen, titel, geaendert, speichert, onSchliessen, onVerwerfen, children }: {
  offen: boolean;
  titel: string;
  geaendert: boolean;
  speichert: boolean;
  onSchliessen: () => void;
  onVerwerfen: () => void;
  children: ReactNode;
}) {
  return (
    <FormularFenster open={offen} titel={titel} art="bearbeiten" geaendert={geaendert} speichert={speichert}
      onSchliessen={onSchliessen} onVerwerfen={onVerwerfen} breit>
      <div className="akten-editor">{children}</div>
    </FormularFenster>
  );
}
