/*
  DIE KUNDENÜBERNAHME LIEST ZAHLUNGSZIEL, SKONTO UND NACHLASS (Durchsicht
  23.11.2026, G-11, Nachtrag).

  WAS WAR: Seit 20261227050000 trägt der Kunde diese Vorgaben; beim Umstieg aus
  dem Altprogramm waren sie trotzdem je Akte einzutippen, obwohl sie in der
  Datei standen.

  NUR NEUE KUNDEN: Die Übernahme überspringt, was es schon gibt — an
  bestehenden Kunden ändert sie nichts. Fehlt eine Angabe, bleibt das Feld leer
  („wie der Betrieb“). Was unmöglich ist, meldet der Probelauf je Zeile; hier
  hält die Regel `customers_konditionen` den Rest, und dann kommt keiner.
*/
do $migration$
declare
  stelle text[];
  quelle text;
begin
  foreach stelle slice 1 in array array[
    array['public.kunden_einspielen(jsonb, boolean)',
      E'kundenart, kundennummer, strasse, plz, ort, land)\n',
      E'kundenart, kundennummer, strasse, plz, ort, land,\n'
      '    zahlungsziel_tage, skonto_prozent, skonto_tage, nachlass_prozent, nachlass_bezeichnung)\n'],
    array['public.kunden_einspielen(jsonb, boolean)',
      E'nullif(btrim(coalesce(z.k ->> ''land'', '''')), '''')\n    from (',
      E'nullif(btrim(coalesce(z.k ->> ''land'', '''')), ''''),\n'
      '         (z.k ->> ''zahlungszielTage'')::integer,\n'
      '         (z.k ->> ''skontoProzent'')::numeric,\n'
      '         (z.k ->> ''skontoTage'')::integer,\n'
      '         (z.k ->> ''nachlassProzent'')::numeric,\n'
      '         nullif(btrim(coalesce(z.k ->> ''nachlassBezeichnung'', '''')), '''')\n    from (']] loop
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
