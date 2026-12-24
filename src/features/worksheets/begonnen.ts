import type { WorkSheetMaterial, WorkSheetZeit } from '@/types';

/**
 * DER BEGONNENE, NOCH NICHT GESPEICHERTE SCHEIN (Durchsicht Dezember 2026).
 *
 * Bis dahin lebten die Eingaben nur in der Ansicht: wer zur Zeiterfassung
 * wechselte, neu lud oder wem das Handy die App im Hintergrund verwarf, fing
 * von vorne an. Jetzt liegen sie auf dem Gerät, bis der Schein gespeichert,
 * unterschrieben oder verworfen ist.
 *
 * WIE DER WARENKORB je Betrieb und Konto im lokalen Speicher, und beim
 * Abmelden geht er mit (`lib/speicher.ts`) — auf dem geteilten Tablet sieht
 * ihn niemand anderer.
 *
 * NICHT DABEI, mit Absicht: Unterschriften, der Name des Unterzeichners und
 * Fotos. Eine Unterschrift gilt dem Inhalt, der beim Zeichnen dastand, und
 * gehört nicht unverschlüsselt in den lokalen Speicher; Fotos legen ohnehin
 * gleich einen gespeicherten Entwurf an.
 */
export const BEGONNEN_MERKER = 'senklot.scheinBegonnen.';

export interface BegonnenerSchein {
  /** Eine Kennung je Formular — so überschreibt ein zweiter begonnener Schein den ersten nicht. */
  id: string;
  /** Die letzte Eingabe (Gerätezeit). */
  zeit: number;
  /** Der gespeicherte Entwurf, zu dem die Eingaben gehören — `null`, solange es keinen gibt. */
  scheinId: string | null;
  /** Der Klärfall, aus dem der Entwurf geöffnet war (`?fall=`). */
  fall: string | null;
  /** Der stornierte Schein, den dieser ersetzt. */
  ersetzt: string | null;
  projectNumber: string;
  datum: string;
  notizen: string;
  material: WorkSheetMaterial[];
  zeiten: WorkSheetZeit[];
  /** Welche davon (Position) nicht aus der Zeiterfassung kommen. */
  selbst: number[];
  /** Gebuchte Zeilen, die hier weggenommen wurden. */
  weg: WorkSheetZeit[];
  /** Zeilen des Entwurfs von vor einem Wechsel der Baustelle oder des Tages, die niemand zuordnen konnte. */
  vorher?: WorkSheetZeit[];
  /** Ist der gespeicherte Entwurf schon mit den gebuchten Zeiten abgeglichen? Sonst steht das beim Öffnen noch aus. */
  abgeglichen: boolean;
}

const schluessel = (companyId: string, uid: string) => `${BEGONNEN_MERKER}${companyId}.${uid}`;

/** Alle begonnenen Scheine dieses Kontos, der jüngste zuerst. */
export function begonneneScheine(companyId: string, uid: string): BegonnenerSchein[] {
  try {
    const roh: unknown = JSON.parse(localStorage.getItem(schluessel(companyId, uid)) ?? '[]');
    if (!Array.isArray(roh)) return [];
    return (roh as BegonnenerSchein[])
      .filter((b) => b && typeof b.id === 'string' && Array.isArray(b.material) && Array.isArray(b.zeiten)
        && Array.isArray(b.selbst) && Array.isArray(b.weg))
      .sort((a, b) => b.zeit - a.zeit);
  } catch {
    return [];
  }
}

function schreiben(companyId: string, uid: string, liste: BegonnenerSchein[]): boolean {
  try {
    if (liste.length === 0) localStorage.removeItem(schluessel(companyId, uid));
    else localStorage.setItem(schluessel(companyId, uid), JSON.stringify(liste));
    return true;
  } catch {
    return false;
  }
}

/** `false`: dieses Gerät nimmt nichts auf (voll, privates Fenster) — dann fragt die Ansicht vor dem Verlassen. */
export function begonnenMerken(companyId: string, uid: string, schein: BegonnenerSchein): boolean {
  return schreiben(companyId, uid, [schein, ...begonneneScheine(companyId, uid).filter((b) => b.id !== schein.id)]);
}

export function begonnenVergessen(companyId: string, uid: string, id: string): void {
  schreiben(companyId, uid, begonneneScheine(companyId, uid).filter((b) => b.id !== id));
}

/**
 * Der begonnene Schein zur aufgerufenen Adresse. Was sie festlegt (Entwurf,
 * Baustelle, Tag, Ersatz), muss stimmen — eine andere Baustelle bekommt nicht
 * das Material dieser. Was sie offen lässt, lässt den jüngsten zu.
 */
export function begonnenZur(
  liste: BegonnenerSchein[],
  adresse: { entwurf: string | null; fall: string | null; projekt: string; datum: string | null; ersetzt: string | null },
): BegonnenerSchein | undefined {
  if (adresse.entwurf) {
    return liste.find((b) => b.scheinId === adresse.entwurf && b.fall === adresse.fall);
  }
  return liste.find((b) =>
    (!adresse.projekt || b.projectNumber === adresse.projekt)
    && (!adresse.datum || b.datum === adresse.datum)
    && (!adresse.ersetzt || b.ersetzt === adresse.ersetzt));
}

/** „24.12., 10:15“ — wann zuletzt etwas eingegeben wurde. */
export function wannBegonnen(b: BegonnenerSchein): string {
  return new Date(b.zeit).toLocaleString('de-AT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}
