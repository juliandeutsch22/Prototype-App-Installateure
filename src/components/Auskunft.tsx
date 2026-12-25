import type { ReactNode } from 'react';

/**
 * EINE TAFEL STATT EINER SEITE (V-7, D4-A3, D4-C13, Durchsicht 23.11.2026):
 * „Kein Zugriff“, „… ist ausgeschaltet“, „Diese Seite gibt es nicht“ und die
 * Fehlertafel. Vorher baute jede Stelle ihre eigene — zentrierter Text ohne
 * Blatt und ohne Weg weiter, oder Knöpfe mit einem Radius, den es sonst
 * nirgends gibt. Wer hier landet, hat sich meist nichts zuschulden kommen
 * lassen; er braucht einen Satz und einen Weg.
 *
 * NUR MARKUP: keine Datenschicht, kein Kontext, kein Router. Die
 * Fehlergrenze zeigt diese Tafel gerade dann, wenn anderswo etwas
 * abgestürzt ist — sie darf nicht mitstürzen.
 */
export default function Auskunft({ titel, text, wege, children }: {
  titel: string;
  text: ReactNode;
  /** Die Wege weiter; die Hauptaktion zuletzt, sie steht rechts. */
  wege: ReactNode;
  /** Was zwischen Satz und Wegen steht oder darunter gehört. */
  children?: ReactNode;
}) {
  return (
    <div className="auskunft">
      <div className="panel auskunft-blatt">
        <h1 className="titel-karte">{titel}</h1>
        <p className="auskunft-text">{text}</p>
        <div className="auskunft-wege">{wege}</div>
        {children}
      </div>
    </div>
  );
}
