/*
  BETRIEBSURLAUB UND AUSTRITT (Prüfung 24.12.2026, Fund 1).

  Trat eine Person während eines Betriebsurlaubs aus, scheiterte er für den
  GANZEN Betrieb: `app.betriebsurlaub_fuer_person` kannte je Person einen
  Beginn, aber kein Ende, und `app.nicht_nach_austritt` wies die Tage danach
  ab. Jetzt endet der gebuchte Urlaub am letzten Arbeitstag.

  WIRD DER AUSTRITT AUFGEHOBEN ODER VERSCHOBEN, fehlten die Tage danach. Das
  Nachbuchen setzt deshalb fort, wo der vorhandene Antrag endet, statt bei
  einem vorhandenen Antrag aufzuhören. Wer schon bis zum Ende gebucht ist —
  das sind alle Bestandszeilen —, bekommt nichts dazu.

  Neufassung vom Endstand (pg_get_functiondef), Merkmal
  `app.urlaubstage_person` in tests/supabase/funktionMussEnthalten.ts.
*/
create or replace function app.betriebsurlaub_fuer_person(
  p_bu uuid, p_user uuid, p_ab date, out gebucht integer, out uebersprungen integer)
 returns record
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  b public.betriebsurlaube;
  person public.users;
  beginn date;
  ende date;
  schon_bis date;
  tage date[];
  offen date[];
  antrag uuid;
begin
  gebucht := 0;
  uebersprungen := 0;
  select * into b from public.betriebsurlaube where id = p_bu;
  select * into person from public.users where id = p_user;
  if b.id is null or person.id is null or person.company_id is distinct from b.company_id
     or not b.urlaub_abbuchen then
    return;
  end if;
  -- Ausgenommen: arbeitet in dieser Zeit, bekommt also keinen Urlaub gebucht
  -- — auch nicht beim Nachbuchen nach einem Wiedereintritt.
  if person.id = any(b.ausgenommen) then
    return;
  end if;

  select max(v.bis) into schon_bis from public.vacations v
   where v.betriebsurlaub_id = b.id and v.user_id = person.id;

  beginn := greatest(b.von, coalesce(p_ab, b.von), schon_bis + 1);
  ende := least(b.bis, person.austritt);
  if beginn > ende then
    return;
  end if;

  tage := app.urlaubstage_person(person, beginn, ende);
  select coalesce(array_agg(t order by t), '{}') into offen
    from unnest(tage) t
   where not exists (
     select 1 from public.time_entries e
      where e.company_id = b.company_id and e.user_id = person.id and e.date = t);
  uebersprungen := coalesce(array_length(tage, 1), 0) - coalesce(array_length(offen, 1), 0);
  if coalesce(array_length(offen, 1), 0) = 0 then
    return;
  end if;

  -- `tage` ist, was tatsächlich gebucht wird: der Resturlaub zählt die
  -- genehmigten Tage, und ein übersprungener Tag ist keiner.
  insert into public.vacations (
    company_id, user_id, user_name, von, bis, tage, status, art, notiz,
    entschieden_von_uid, entschieden_von_name, entschieden_am, betriebsurlaub_id)
  values (b.company_id, person.id, person.name, beginn, ende,
          (select sum(app.tagesanteil(b.company_id, t)) from unnest(offen) t),
          'Genehmigt', 'Urlaub', b.bezeichnung, b.angelegt_von_uid,
          coalesce(b.angelegt_von_name, 'Büro'), now(), b.id)
  returning id into antrag;

  insert into public.time_entries (
    id, company_id, user_id, date, status, break_duration, user_name, vacation_id, comment)
  select gen_random_uuid(), b.company_id, person.id, t, 'Urlaub', 0, person.name, antrag, b.bezeichnung
    from unnest(offen) t;

  gebucht := array_length(offen, 1);
end;
$function$;

revoke all on function app.betriebsurlaub_fuer_person(uuid, uuid, date) from public, anon, authenticated;

create or replace function app.betriebsurlaub_nachbuchen()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  ab date;
  zu date;
  austritt_spaeter boolean := false;
  b record;
begin
  if app.ist_dienst() or new.active is false then
    return null;
  end if;
  if tg_op = 'UPDATE' then
    austritt_spaeter := old.austritt is not null
      and (new.austritt is null or new.austritt > old.austritt);
    if not (old.active is false or new.app_start_date is distinct from old.app_start_date
            or austritt_spaeter) then
      return null;
    end if;
  end if;

  ab := coalesce(new.app_start_date, (now() at time zone 'Europe/Vienna')::date);
  if tg_op = 'UPDATE' then
    if old.active is false then
      ab := greatest(ab, (now() at time zone 'Europe/Vienna')::date);
    elsif new.app_start_date is not distinct from old.app_start_date then
      /*
        NUR DER AUSTRITT IST WEGGEFALLEN: nachzuholen ist, was nach ihm liegt.
        Ein abgeschlossener Monat bleibt dabei zu — sonst ließe sich ein
        Austritt nicht mehr berichtigen, sobald der Monat abgeschlossen ist.
        Seine Tage trägt das Büro über einen Korrekturantrag nach.
      */
      ab := greatest(new.app_start_date, old.austritt + 1);
      select max(m.tag) into zu
        from public.betriebsurlaube bu
        cross join lateral generate_series(date_trunc('month', greatest(bu.von, ab)), bu.bis, interval '1 month') m(tag)
       where bu.company_id = new.company_id and bu.urlaub_abbuchen and bu.bis >= ab
         and app.monat_abgeschlossen(new.company_id, m.tag::date);
      if zu is not null then
        ab := greatest(ab, (zu + interval '1 month')::date);
      end if;
    end if;
  end if;

  for b in
    select id from public.betriebsurlaube
     where company_id = new.company_id and urlaub_abbuchen and bis >= ab
     order by von
  loop
    perform app.betriebsurlaub_fuer_person(b.id, new.id, ab);
  end loop;
  return null;
end;
$function$;

revoke all on function app.betriebsurlaub_nachbuchen() from public, anon, authenticated;

drop trigger if exists users_betriebsurlaub_nachbuchen on public.users;
create trigger users_betriebsurlaub_nachbuchen
  after insert or update of active, app_start_date, austritt on public.users
  for each row execute function app.betriebsurlaub_nachbuchen();

/*
  Eine Person kann jetzt zwei Anträge zu einem Betriebsurlaub haben (bis zum
  Austritt, danach nachgebucht). Die Meldung beim Löschen nennt Personen,
  nicht Anträge.
*/
do $textersatz$
declare
  quelle text;
  marke text;
  zahl integer;
begin
  quelle := pg_get_functiondef('public.betriebsurlaub_loeschen(uuid)'::regprocedure);
  if position('count(distinct v.user_id)' in quelle) = 0 then
    marke := $m$  select coalesce(sum(v.tage), 0) into tage$m$;
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then raise exception 'Betriebsurlaub löschen: Einfügestelle (Zählung) % mal gefunden', zahl; end if;
    quelle := replace(quelle, marke, $neu$  select coalesce(sum(v.tage), 0), count(distinct v.user_id) into tage, leute$neu$);

    marke := $m$
  get diagnostics leute = row_count;$m$;
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then raise exception 'Betriebsurlaub löschen: Einfügestelle (Zeilen) % mal gefunden', zahl; end if;
    quelle := replace(quelle, marke, '');
    execute quelle;
  end if;
end;
$textersatz$;
