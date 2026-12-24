/*
  N-M-2 (Durchsicht 23.11.2026, Paket 6): DIE SUCHE DER ZÄHLLISTE NIMMT
  `%`, `_` UND `\` WÖRTLICH.

  `inventur_anlegen` suchte mit `ilike '%' || suche || '%'`: „%“ traf jeden
  Artikel, „_“ jedes einzelne Zeichen, „\“ maskierte das Folgende. Die
  Lagerliste sucht ohne Muster (`lager_liste`: `strpos(lower(…), begriff) > 0`
  über Name und Artikelnummer) — dieselbe Suche jetzt hier, damit dieselbe
  Eingabe in Lager und Zählliste dieselben Artikel trifft. Ohne diese
  Zeichen ändert sich nichts: beide vergleichen ohne Rücksicht auf Groß- und
  Kleinschreibung.

  Text aus der Datenbank (Endstand) als Textersatz: die Funktion ist lang,
  geändert werden nur die zwei Zeilen der Suche.
*/
do $migration$
declare
  quelle text;
  alt_teil text := $t$or m.name ilike '%' || suche || '%'
            or coalesce(m.article_number, '') ilike '%' || suche || '%')$t$;
  neu_teil text := $t$or strpos(lower(coalesce(m.name, '')), lower(suche)) > 0
            or strpos(lower(coalesce(m.article_number, '')), lower(suche)) > 0)$t$;
begin
  quelle := pg_get_functiondef('public.inventur_anlegen(jsonb)'::regprocedure);
  if position(neu_teil in quelle) = 0 then
    if position(alt_teil in quelle) = 0 then
      raise exception 'inventur_anlegen: Stelle der Suche (N-M-2) fehlt';
    end if;
    execute replace(quelle, alt_teil, neu_teil);
  end if;
end;
$migration$;
