/*
  NAME, TAGE UND ZEITGUTHABEN KOMMEN AUS DER DATENBANK (Prüfung 24.12.2026,
  Fund 5).

  An der Oberfläche vorbei ließ sich ein eigener Antrag mit fremdem Namen,
  „0 Tagen“ und erfundenem Zeitguthaben anlegen, und eine eigene Buchung unter
  fremdem Namen. Wer entscheidet, sah die falschen Angaben; der Name wanderte
  beim Genehmigen ins Zeitkonto und in den Stundennachweis der Baustelle.

  NUR BEIM ANLEGEN, und nur, was die Person selbst anlegt. Bestehende Zeilen,
  die Dienstrolle und alles, was das Büro oder eine Datenbankfunktion für
  jemand anderen einträgt, bleiben unberührt.
*/
create or replace function app.urlaubsantrag_angaben()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  person public.users;
  tage date[];
begin
  if app.ist_dienst() or auth.uid() is null
     or new.status <> 'Beantragt' or new.user_id is distinct from auth.uid() then
    return new;
  end if;
  select * into person from public.users u where u.id = new.user_id;
  if person.id is null then
    return new;
  end if;
  new.user_name := coalesce(person.name, new.user_name);

  -- Dieselbe Rechnung wie die Seite Urlaub: Arbeitstage der Person, 24./31.12. je nach Betrieb halb.
  tage := app.urlaubstage_person(person, new.von, new.bis);
  if new.art = 'Urlaub' then
    new.tage := (select coalesce(sum(app.tagesanteil(new.company_id, t)), 0) from unnest(tage) t);
    new.saldo_bei_antrag := null;
    return new;
  end if;

  new.tage := cardinality(tage);
  new.za_stunden := case
    when new.za_von is not null and new.za_bis is not null
      then round(extract(epoch from (new.za_bis - new.za_von))::numeric / 3600, 2)
    else round((select coalesce(round(sum(app.tagesanteil(new.company_id, t) * app.tagessoll_minuten(person, t))), 0)
                  from unnest(tage) t) / 60, 2) end;
  new.saldo_bei_antrag := (
    select z.saldo_h from public.zeitkonto_salden(new.user_id) z where z.user_id = new.user_id and z.hat_konfig);
  return new;
end;
$function$;

revoke all on function app.urlaubsantrag_angaben() from public, anon, authenticated;

drop trigger if exists vacations_angaben on public.vacations;
create trigger vacations_angaben before insert on public.vacations
  for each row execute function app.urlaubsantrag_angaben();

create or replace function app.zeitbuchung_name()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  akte text;
begin
  if app.ist_dienst() or auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.user_id = auth.uid() then
      select u.name into akte from public.users u where u.id = new.user_id;
      /*
        Beim Aufteilen oder Einfügen übernehmen die neuen Teile den Namen der
        geteilten Buchung. Heißt die Person inzwischen anders, bleibt der Tag
        in sich gleich: angenommen wird ein Name, der dort schon steht.
      */
      if new.user_name is distinct from akte and not exists (
           select 1 from public.time_entries e
            where e.company_id = new.company_id and e.user_id = new.user_id
              and e.date between new.date - 1 and new.date and e.user_name = new.user_name) then
        new.user_name := coalesce(akte, new.user_name);
      end if;
    end if;
    return new;
  end if;
  if old.user_id = auth.uid() and new.user_name is distinct from old.user_name then
    select u.name into akte from public.users u where u.id = old.user_id;
    -- Der eigene, heutige Name ist keine Fälschung: nach einer Umbenennung darf er mitkommen.
    if new.user_name is distinct from akte then
      raise exception 'Den Namen an einer Zeitbuchung setzt die Datenbank' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$function$;

revoke all on function app.zeitbuchung_name() from public, anon, authenticated;

drop trigger if exists time_entries_name on public.time_entries;
create trigger time_entries_name before insert or update on public.time_entries
  for each row execute function app.zeitbuchung_name();

-- Der Name gehört zu dem, was an einem Antrag feststeht. Neufassung vom Endstand (pg_get_functiondef).
create or replace function app.urlaub_antrag_fest()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  if app.ist_dienst() or current_user <> 'authenticated' then
    return new;
  end if;

  if new.user_id is distinct from old.user_id
     or new.user_name is distinct from old.user_name
     or new.von is distinct from old.von
     or new.bis is distinct from old.bis
     or new.tage is distinct from old.tage
     or new.art is distinct from old.art
     or new.za_von is distinct from old.za_von
     or new.za_bis is distinct from old.za_bis
     or new.za_stunden is distinct from old.za_stunden
     or new.saldo_bei_antrag is distinct from old.saldo_bei_antrag then
    raise exception 'Zeitraum und Umfang eines Antrags ändern sich nicht mehr — bitte zurückziehen und neu beantragen'
      using errcode = '42501';
  end if;

  if old.user_id is distinct from auth.uid()
     and not app.darf_urlaub_entscheiden(old.company_id) then
    raise exception 'Einen fremden Antrag ändert nur, wer über Urlaub entscheidet'
      using errcode = '42501';
  end if;

  if old.user_id = auth.uid() and old.status <> 'Beantragt' then
    raise exception 'Der Antrag ist schon entschieden — einen genehmigten Urlaub nimmt auf der Seite Urlaub zurück, wer darüber entscheidet'
      using errcode = '42501';
  end if;

  return new;
end;
$function$;
