-- Prüfung 24.12.2026, Fund 9: ein Angebot entsteht einmal, auch wenn die
-- Antwort auf das Anlegen nicht ankam.
--
-- WAS VORHER WAR: der zweite Versuch holte die nächste Nummer und legte
-- dasselbe Angebot noch einmal an.
--
-- JETZT bringt das Formular eine Kennung mit (`p_id` samt `p_neu`). Gibt es
-- sie noch nicht, entsteht das Angebot darunter; gibt es sie schon, schreibt
-- der zweite Versuch, was jetzt im Formular steht. Hat inzwischen jemand
-- anderer das Angebot geändert oder versendet, bleibt es unberührt: SL409,
-- derselbe Code und dieselbe Rückfrage wie beim Ändern (20261224019000).
--
-- WORAN MAN DAS SIEHT: unberührt sind „angelegt“ und „geändert“ derselbe
-- Zeitpunkt. Ein weiterer Versuch setzt deshalb beide neu — sonst hielte der
-- dritte den zweiten für eine fremde Änderung. Betroffen ist nur ein Entwurf,
-- den seit seinem Entstehen niemand angefasst hat.
--
-- VERTRÄGLICH MIT DER ALTEN APP: `p_neu` hat einen Vorgabewert; ohne ihn
-- speichert die Funktion wie bisher. Die Fassung mit vier Parametern
-- entfällt, sonst könnte PostgREST den Aufruf keiner von beiden zuordnen.

do $migration$
declare
  alt constant text := 'public.angebot_speichern(uuid,jsonb,jsonb,timestamptz)';
  ersatz constant text[][] := array[
    ['p_stand timestamp with time zone DEFAULT NULL::timestamp with time zone)',
     'p_stand timestamp with time zone DEFAULT NULL::timestamp with time zone, p_neu boolean DEFAULT false)'],
    -- Zwei Versuche zugleich warten aufeinander: eine Zeile, die es noch nicht gibt, lässt sich nicht sperren.
    ['    if p_stand is not null then
      perform 1 from',
     '    if p_neu then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_id::text, 0));
    end if;
    if p_stand is not null or p_neu then
      perform 1 from'],
    ['insert into public.quotes (
      company_id, quote_number,',
     'insert into public.quotes (
      id, company_id, quote_number,'],
    [') values (
      betrieb, neu.quote_number,',
     ') values (
      coalesce(case when p_neu then p_id end, gen_random_uuid()), betrieb, neu.quote_number,'],
    ['    neu := jsonb_populate_record(alt, p_kopf);
',
     '    if p_neu then
      if alt.status <> ''Entwurf'' or alt.updated_at is distinct from alt.created_at then
        raise exception ''Angebot % wurde inzwischen anderswo geändert.'', alt.quote_number
          using errcode = ''SL409'';
      end if;
      -- Wie beim Anlegen: was im Formular nicht mehr steht, bleibt nicht vom ersten Versuch stehen.
      neu := jsonb_populate_record(null::public.quotes, p_kopf);
      neu.status := coalesce(neu.status, ''Entwurf'');
    else
      neu := jsonb_populate_record(alt, p_kopf);
    end if;
'],
    ['      wunschtermin            = neu.wunschtermin
     where id = kennung;',
     '      wunschtermin            = neu.wunschtermin,
      created_at              = case when p_neu then now() else alt.created_at end
     where id = kennung;']
  ];
  quelle text;
  i integer;
begin
  -- Zweiter Lauf: die alte Parameterliste gibt es nicht mehr.
  if to_regprocedure(alt) is null then
    return;
  end if;
  quelle := pg_get_functiondef(alt::regprocedure);
  for i in 1 .. array_length(ersatz, 1) loop
    if (length(quelle) - length(replace(quelle, ersatz[i][1], ''))) / length(ersatz[i][1]) <> 1 then
      raise exception 'angebot_speichern: Stelle % nicht genau einmal gefunden', i;
    end if;
    quelle := replace(quelle, ersatz[i][1], ersatz[i][2]);
  end loop;
  execute 'drop function ' || alt;
  execute quelle;
end;
$migration$;

revoke all on function public.angebot_speichern(uuid, jsonb, jsonb, timestamptz, boolean) from public, anon;
grant execute on function public.angebot_speichern(uuid, jsonb, jsonb, timestamptz, boolean) to authenticated, service_role;

comment on function public.angebot_speichern(uuid, jsonb, jsonb, timestamptz, boolean) is
  'Angebot samt Positionen anlegen oder ändern. p_stand: der gesehene Stand, p_neu: Anlegen unter der Kennung p_id, auch wiederholt — sonst SL409.';
