/*
  M-8 (Durchsicht 23.11.2026, Paket 6): DER WARENEINGANG FINDET JEDEN
  KATALOGARTIKEL — AUCH ÜBER DIE NUMMER DES GROSSHÄNDLERS UND DIE EAN.

  Die Artikelwahl des Wareneingangs fragte die Lagerliste: die erste
  Lieferung eines neuen Lagerartikels fand ihn nicht („Kein Lagerartikel
  passt zur Suche“), und wer die Nummer vom Lieferschein tippte, fand nur,
  was die Lagerliste über den eigenen Namen kennt. Die Datenbank kann den
  Fall längst: ein Eingang macht den Artikel zum Lagerartikel
  (`app.lager_folgt_bestand`).

  Die Wahl sucht deshalb im ganzen Katalog (`katalog_suchen` samt Treffern
  über Nummern) mit einem eigenen Filter „eingang“: ausgenommen sind nur
  ausgelaufene Artikel, die nicht im Lager geführt sind. AUSGELAUFENE
  LAGERARTIKEL BLEIBEN WÄHLBAR (Vorgabe der Gegenprüfung): die heutige Wahl
  zeigt sie, und die Restlieferung einer alten Bestellung muss sich buchen
  lassen. Die übrigen Filter bleiben, wie sie sind.

  Textersatz am Endstand: die Funktion ist sonst unverändert.
*/
do $migration$
declare
  quelle text;
  neu text;
  alt_a text := $t$if p_filter is null or p_filter not in ('alle', 'anforderbar', 'aktiv') then$t$;
  neu_a text := $t$if p_filter is null or p_filter not in ('alle', 'anforderbar', 'aktiv', 'eingang') then$t$;
  alt_b text := $t$  elsif p_filter = 'aktiv' then
    bedingung := bedingung || ' and not m.ausgelaufen';$t$;
  neu_b text := $t$  elsif p_filter = 'aktiv' then
    bedingung := bedingung || ' and not m.ausgelaufen';
  elsif p_filter = 'eingang' then
    -- M-8: was das Lager führt, auch ausgelaufen (Restlieferung); sonst nur, was der Großhändler noch führt.
    bedingung := bedingung || ' and (not m.ausgelaufen or m.lagerartikel)';$t$;
begin
  quelle := pg_get_functiondef('public.katalog_suchen(text, integer, uuid[], text, boolean, boolean)'::regprocedure);
  if position($t$'eingang'$t$ in quelle) > 0 then
    return;
  end if;
  if position(alt_a in quelle) = 0 or position(alt_b in quelle) = 0 then
    raise exception 'katalog_suchen: Stelle der Filter (M-8) fehlt';
  end if;
  neu := replace(replace(quelle, alt_a, neu_a), alt_b, neu_b);
  execute neu;
end;
$migration$;
