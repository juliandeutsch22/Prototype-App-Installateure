/*
  WIE DER BETRIEB SEINE BÜCHER FÜHRT (Durchsicht 23.11.2026, G-13 mit K-1 d).

  Der Export setzte doppelte Buchhaltung mit Umsatzsteuer nach vereinbarten
  Entgelten voraus. Bei der Einnahmen-Ausgaben-Rechnung entstehen Erlös und
  Umsatzsteuer mit der Zahlung (§ 17 UStG) — ein Stapel „Debitoren an Erlös“
  ist dort falsch.

  EINE LISTE MIT JAHREN statt eines einzelnen Wertes: gewechselt wird mit dem
  1. Jänner, und der Dezember wird meist erst danach zusammengestellt. Mit
  einem einzelnen Wert sähe er dann anders aus als bisher. Ohne Eintrag gilt
  die doppelte Buchhaltung wie bisher; kein Betrieb wird umgestellt.

  Gepflegt wird sie wie die übrigen Rechnungsvorgaben, also auch von der
  Buchhaltung.
*/
do $migration$
declare
  stelle text[];
  quelle text;
begin
  foreach stelle slice 1 in array array[
    array['public.rechnungsvorgaben_speichern(jsonb)',
      E'''ruecklassBasis''];',
      E'''ruecklassBasis'', ''buchhaltung''];'],
    -- Schritt für Schritt wie bei den Basiszinssätzen: ein `or` wertet SQL nicht zwingend von links aus.
    array['public.rechnungsvorgaben_speichern(jsonb)',
      E'    elsif schluessel = ''ruecklassBasis'' then\n',
      E'    elsif schluessel = ''buchhaltung'' then\n'
      '      if jsonb_typeof(wert) <> ''array'' then\n'
      '        raise exception ''Die Art der Buchhaltung ist eine Liste je Jahr'' using errcode = ''22023'';\n'
      '      end if;\n'
      '      if jsonb_array_length(wert) > 20\n'
      '         or exists (select 1 from jsonb_array_elements(wert) e\n'
      '                     where case\n'
      '                       when jsonb_typeof(e) <> ''object'' then true\n'
      '                       when jsonb_typeof(e -> ''ab'') is distinct from ''number'' then true\n'
      '                       when (e ->> ''ab'') !~ ''^20\\d\\d$'' then true\n'
      '                       else coalesce(e ->> ''art'', '''') not in (''soll'', ''ist'', ''einnahmen'')\n'
      '                         or (select count(*) from jsonb_object_keys(e)) <> 2\n'
      '                     end) then\n'
      '        raise exception ''Je Eintrag ein Jahr ab 2000 und eine der drei Arten der Buchhaltung'' using errcode = ''22023'';\n'
      '      end if;\n'
      '      if (select count(distinct e ->> ''ab'') from jsonb_array_elements(wert) e) <> jsonb_array_length(wert) then\n'
      '        raise exception ''Für jedes Jahr gilt nur eine Art der Buchhaltung'' using errcode = ''22023'';\n'
      '      end if;\n'
      '    elsif schluessel = ''ruecklassBasis'' then\n']] loop
    quelle := pg_get_functiondef(stelle[1]::regprocedure);
    if position(stelle[3] in quelle) = 0 then
      if position(stelle[2] in quelle) = 0 then
        raise exception '%: Stelle fehlt: %', stelle[1], stelle[2];
      end if;
      execute replace(quelle, stelle[2], stelle[3]);
    end if;
  end loop;
end;
$migration$;
