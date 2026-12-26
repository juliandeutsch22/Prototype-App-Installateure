/**
 * „Die Baustellen konnten“, aber „Die Belegschaft konnte“. Viele Ansichten
 * merken sich nur den Text; an der Aufrufstelle wurde die Mehrzahl dann
 * vergessen („Die Abwesenheiten konnte nicht …“). Die weiblichen Einzahlen sind
 * wenige und stehen hier; `teilFehlerTexte.test.ts` kennt jeden Text der App.
 */
export function inMehrzahl(was: string): boolean {
  return /^(die|deine|weitere|offene) /i.test(was) && !/^die (belegschaft|liste|anschrift|materialbereitschaft)\b/i.test(was);
}
