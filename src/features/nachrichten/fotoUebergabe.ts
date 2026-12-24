/**
 * EIN FOTO AUF DEM WEG INS GESPRÄCH (Linie V11, 24.12.2026).
 *
 * „Foto machen“ hinter dem Plus öffnet zuerst die Kamera und dann das
 * Gespräch der Baustelle: das iPhone lässt die Kamera nur aus dem Tipp heraus
 * aufgehen, nicht erst nach einem Seitenwechsel. Dazwischen liegt das Bild
 * hier — im Speicher, für genau dieses eine Gespräch, und nur einmal.
 */
export const FOTO_LIEGT = 'senklot:foto-liegt';

let liegt: { kanal: string; dateien: File[] } | null = null;

export function fotoUebergeben(kanal: string, dateien: File[]): void {
  liegt = { kanal, dateien };
  // Mit dem Ziel: ein anderes, noch offenes Gespräch griffe sonst zu und räumte das Bild weg, bevor das richtige aufgeht.
  window.dispatchEvent(new CustomEvent<string>(FOTO_LIEGT, { detail: kanal }));
}

/** Nimmt das Foto heraus. Für ein anderes Gespräch bleibt nichts liegen: es gehörte zu dem Weg, der nicht zu Ende ging. */
export function fotoAbholen(kanal: string): File[] {
  const da = liegt;
  // Erst nach diesem Durchlauf: in der Entwicklung läuft jeder Effekt zweimal, und das Eingabefeld leert sich dabei noch einmal.
  setTimeout(() => { if (liegt === da) liegt = null; }, 0);
  return da?.kanal === kanal ? da.dateien : [];
}
