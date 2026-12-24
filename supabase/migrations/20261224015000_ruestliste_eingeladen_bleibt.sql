/*
  EINGELADENES BLEIBT AN DER RÜSTLISTE (Prüfung 24.12.2026, Material, Fund 3).

  Der Haken „eingeladen“ bucht vom Lager ab, und nur die abgehakte Position
  bringt das Material auf den Rechnungsvorschlag und in die Retoure. Nahm die
  Leitung sie danach heraus, änderte die Menge oder löste die Liste auf, war
  das Material nirgends mehr: nicht im Lager, nicht auf der Rechnung.

  JETZT:
  - `ruestliste_speichern` weist eine solche Änderung ab und nennt die Zeile.
    Reihenfolge, andere Zeilen und mehr davon als eigene Zeile gehen weiter.
  - `app.ruestliste_nachziehen` löst nur auf, was noch nicht eingeladen ist.
    ABGEWIESEN WIRD DORT NICHT: ein Einsatz muss sich löschen lassen, auch
    wenn sich der Haken nicht mehr zurücknehmen lässt (das geht nur am selben
    Tag). Die Anforderung zu einer eingeladenen Position bleibt mit ihr —
    ohne sie zählte die Position wieder ganz (`app.ruest_eingeladen`).

  - `laden_umschalten` weist einen Haken an einer Position ab, die inzwischen
    herausgenommen wurde. Bisher nahm es ihn an, ohne zu buchen: der Monteur
    lud ein, und das Material stand nirgends. Kam dieselbe Position zurück,
    galt sie als eingeladen, obwohl nichts abgebucht war.

  DER KOPF WIRD VORHER GESPERRT, wie in `laden_umschalten`: sonst käme ein
  Haken zwischen Prüfung und Schreiben.

  `eingeladen` steht in Frage und Antwort nur, wenn es etwas zu sagen gibt.

  Textersatz am Endstand.
*/
do $migration$
declare
  umbau constant text[][] := array[
    ['public.ruestliste_speichern(date,text,jsonb,uuid[],text,jsonb)',
     '  behalten text[];
begin',
     '  behalten text[];
  fest text;
begin'],
    ['public.ruestliste_speichern(date,text,jsonb,uuid[],text,jsonb)',
     '   where e.company_id = betrieb and e.date = p_datum and e.project_number = p_baustelle;
',
     '   where e.company_id = betrieb and e.date = p_datum and e.project_number = p_baustelle
     for update;

  -- Eingeladenes ist gebucht: Artikel, Text und Menge stehen fest (20261224015000).
  select p.name into fest
    from public.einsatz_material e
    join public.einsatz_material_positionen p on p.einsatz_material_id = e.id
   where e.id = kopf and e.geladen ? p.id
     and not exists (
       select 1 from jsonb_array_elements(p_positionen) n
        where n ->> ''id'' = p.id
          and (n ->> ''menge'')::numeric(12,3) = p.menge
          and nullif(n ->> ''material_id'', '''')::uuid is not distinct from p.material_id
          and n ->> ''name'' = p.name
          and coalesce(n ->> ''einheit'', '''') = coalesce(p.einheit, ''''))
   order by p.position limit 1;
  if fest is not null then
    raise exception ''„%“ ist schon eingeladen und bleibt auf der Rüstliste, wie es ist. Am selben Tag erst das Einladen zurücknehmen; was übrig bleibt, geht über die Retoure zurück.'', fest
      using errcode = ''55000'';
  end if;
'],
    ['public.laden_umschalten(date,text,text,boolean,text,uuid)',
     '     where id = p_position and einsatz_material_id = kopf.id;
',
     '     where id = p_position and einsatz_material_id = kopf.id;
    if pos.id is null then
      raise exception ''Diese Position steht nicht mehr auf der Rüstliste, die Planung hat sie inzwischen geändert.''
        using errcode = ''P0002'';
    end if;
'],
    ['app.ruestliste_nachziehen(text,date,text,text)',
     '  in_arbeit integer;
begin',
     '  in_arbeit integer;
  eingeladen integer;
begin'],
    ['app.ruestliste_nachziehen(text,date,text,text)',
     '  select count(*) into positionen from public.einsatz_material_positionen p where p.einsatz_material_id = kopf.id;
  select count(*) filter (where o.status = ''Offen'' and o.bestellt_am is null),',
     '  select count(*), count(*) filter (where kopf.geladen ? p.id) into positionen, eingeladen
    from public.einsatz_material_positionen p where p.einsatz_material_id = kopf.id;
  select count(*) filter (where o.status = ''Offen'' and o.bestellt_am is null
                            and not coalesce(kopf.geladen ? o.ruest_position, false)),'],
    ['app.ruestliste_nachziehen(text,date,text,text)',
     'detail = jsonb_build_object(''positionen'', positionen, ''anforderungen'', zurueck, ''in_arbeit'', in_arbeit)::text;',
     'detail = (jsonb_build_object(''positionen'', positionen, ''anforderungen'', zurueck, ''in_arbeit'', in_arbeit)
                      || case when eingeladen > 0 then jsonb_build_object(''eingeladen'', eingeladen) else ''{}''::jsonb end)::text;'],
    ['app.ruestliste_nachziehen(text,date,text,text)',
     '       and o.status = ''Offen'' and o.bestellt_am is null;
    delete from public.einsatz_material m where m.id = kopf.id;',
     '       and o.status = ''Offen'' and o.bestellt_am is null
       and not coalesce(kopf.geladen ? o.ruest_position, false);
    if eingeladen > 0 then
      -- Eingeladenes bleibt als Beleg für Rechnung und Retoure stehen (20261224015000).
      delete from public.einsatz_material_positionen p
       where p.einsatz_material_id = kopf.id and not (kopf.geladen ? p.id);
      update public.einsatz_material m set uids = ''{}''::uuid[] where m.id = kopf.id;
      return jsonb_build_object(''ruestliste'', ''aufgeloest'', ''anforderungen'', zurueck, ''in_arbeit'', in_arbeit,
                                ''eingeladen'', eingeladen);
    end if;
    delete from public.einsatz_material m where m.id = kopf.id;']
  ];
  quelle text;
  i integer;
begin
  for i in 1 .. array_length(umbau, 1) loop
    quelle := pg_get_functiondef(umbau[i][1]::regprocedure);
    -- Zweiter Lauf: der neue Text steht schon da.
    if strpos(quelle, umbau[i][3]) > 0 then
      continue;
    end if;
    if (length(quelle) - length(replace(quelle, umbau[i][2], ''))) / length(umbau[i][2]) <> 1 then
      raise exception '%: Stelle „%“ nicht genau einmal gefunden', umbau[i][1], umbau[i][2];
    end if;
    execute replace(quelle, umbau[i][2], umbau[i][3]);
  end loop;
end;
$migration$;
