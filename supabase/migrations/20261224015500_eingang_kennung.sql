/*
  DIE KENNUNG DES AUFTRAGSEINGANGS KOMMT VOM GERÄT (Prüfung 24.12.2026,
  Material, Fund 9).

  Kam die Antwort auf das Erfassen nicht an, legte der zweite Versuch
  denselben Eingang noch einmal an. Die Oberfläche schickt deshalb beide Male
  dieselbe Kennung. Anlegen darf man hier nur aufgezählte Spalten, und `id`
  war nicht dabei. Welcher Betrieb und welche Rolle anlegt, prüft der
  Zeilenschutz wie bisher; ändern lässt sich die Kennung weiterhin nicht.
*/
grant insert (id) on public.auftragseingaenge to authenticated;
