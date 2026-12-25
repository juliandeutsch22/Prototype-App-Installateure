/**
 * WELCHER EINSATZ GEMEINT IST, wo man über ihn entscheidet — „Verschieben“,
 * „Entfernen“ (D4-P9): Baustelle, Person und Tag untereinander. Als Kette mit
 * Punkten brach die Zeile um, und die Person stand irgendwo in der Mitte.
 */
export default function EinsatzAngaben({ baustelle, person, tag }: { baustelle: string; person: string; tag: string }) {
  return (
    <span className="einsatz-angaben">
      <span>{baustelle}</span>
      <span>{person}</span>
      <span>{tag}</span>
    </span>
  );
}
