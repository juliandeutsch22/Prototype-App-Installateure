/*
  DIE FEHLMENGE WIRD NUR EINMAL ANGEFORDERT (Prüfung 24.12.2026, Material,
  Fund 7).

  Kam die Antwort auf das Speichern nicht an, bat das Formular um „noch
  einmal speichern“ — und die Anforderung über die Fehlmenge entstand ein
  zweites Mal. Ebenso, wenn zwei Personen dieselbe Fehlmenge vormerken.

  Das Formular nennt jetzt zur Menge auch, was es für die Position als schon
  angefordert kannte (`anfordern.schon`). Was seither dazukam, zieht die
  Datenbank ab. Eine gewollte Nachforderung nach erhöhter Menge kennt die
  erste Anforderung und bleibt ganz. NICHT die Menge der Position dient als
  Grenze: 4 von 10 fehlen, und zweimal 4 läge noch darunter.

  Ohne `schon` (App-Fassung von vor der Auslieferung) wie bisher.

  Der Kopf ist hier schon gesperrt (`update … uids`), zwei Aufrufe laufen
  also nacheinander. Textersatz am Endstand.
*/
do $migration$
declare
  umbau constant text[][] := array[
    ['  pos jsonb;
',
     '  pos jsonb;
  anzufordern numeric;
'],
    ['    if coalesce((pos -> ''anfordern'' ->> ''menge'')::numeric, 0) > 0 then',
     '    anzufordern := coalesce((pos -> ''anfordern'' ->> ''menge'')::numeric, 0);
    if anzufordern > 0 and pos -> ''anfordern'' ->> ''schon'' is not null then
      -- Was seit dem gesehenen Stand schon angefordert wurde, zählt ab (20261224016000).
      anzufordern := anzufordern
        - greatest(app.ruest_angefordert(kopf, pos ->> ''id'') - (pos -> ''anfordern'' ->> ''schon'')::numeric, 0);
    end if;
    if anzufordern > 0 then'],
    ['        (pos -> ''anfordern'' ->> ''menge'')::numeric, nullif(',
     '        anzufordern, nullif(']
  ];
  quelle text := pg_get_functiondef('public.ruestliste_speichern(date,text,jsonb,uuid[],text,jsonb)'::regprocedure);
  i integer;
begin
  -- Zweiter Lauf: schon umgebaut.
  if strpos(quelle, 'anzufordern') > 0 then
    return;
  end if;
  for i in 1 .. array_length(umbau, 1) loop
    if (length(quelle) - length(replace(quelle, umbau[i][1], ''))) / length(umbau[i][1]) <> 1 then
      raise exception 'ruestliste_speichern: Stelle „%“ nicht genau einmal gefunden', umbau[i][1];
    end if;
    quelle := replace(quelle, umbau[i][1], umbau[i][2]);
  end loop;
  execute quelle;
end;
$migration$;
