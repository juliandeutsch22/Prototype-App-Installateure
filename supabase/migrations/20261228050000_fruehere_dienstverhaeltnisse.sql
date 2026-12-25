-- ═══════════════════════════════════════════════════════════════════════
-- WIEDEREINTRITT ALS ZWEITES DIENSTVERHÄLTNIS (Durchsicht 23.11.2026, Z-5).
--
-- Beim Wiedereintritt wurden Eintritt, Saldo-Start und Startwerte
-- überschrieben. Danach lag für die Rechnung alles davor „vor dem Beginn“:
-- Mitarbeiterübersicht, Stundennachweis und Lohn-Datei der alten Monate
-- standen ohne Soll da.
--
-- Jetzt bleibt das frühere Dienstverhältnis als Abschnitt stehen
-- (`zeitkonto_anfang.fruehere`). Die Felder in `users` sind weiter das
-- laufende Dienstverhältnis; an ihm rechnet sich nichts anders als bisher.
-- Der Abschnitt trägt Startwerte, deshalb steht er in der geschützten
-- Tabelle und nicht in `users`: dort liest sie nur, wer auch die Startwerte
-- liest. In der Datenauskunft steht er damit schon (`to_jsonb(z)`), und mit
-- der Person geht er weg.
--
-- DIE DATENBANK FÜHRT IHN SELBST (`app.dienstverhaeltnis_fuehren`): auch wer
-- noch mit der älteren App-Fassung wiedereintreten lässt, verliert nichts.
--
-- WAS GLEICH BLEIBT. Ohne Wiedereintritt gibt es keinen Abschnitt, und jede
-- Rechnung nimmt denselben Weg wie vorher. Schon überschriebene Eintritte
-- lassen sich nicht wiederherstellen: ihr alter Beginn steht nur im
-- Änderungsjournal, die alten Startwerte nirgends.
-- ═══════════════════════════════════════════════════════════════════════

/** Ist das ein Verlauf früherer Dienstverhältnisse? Nach Beginn geordnet, ohne Überschneidung. */
create or replace function app.dienste_ok(p jsonb)
returns boolean
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  e jsonb;
  vorher date;
begin
  if jsonb_typeof(p) is distinct from 'array' then
    return false;
  end if;
  for e in select x from jsonb_array_elements(p) x loop
    if (e ->> 'austritt') is null
       or (e ->> 'austritt')::date < coalesce((e ->> 'start')::date, (e ->> 'eintritt')::date, '-infinity'::date)
       or (vorher is not null and coalesce((e ->> 'eintritt')::date, (e ->> 'start')::date) <= vorher) then
      return false;
    end if;
    -- Zahlen müssen Zahlen sein; sonst scheitert die Umwandlung, und die Zeile wird abgewiesen.
    perform (e ->> 'startSaldo')::numeric, (e ->> 'startUrlaub')::numeric, (e ->> 'am')::timestamptz;
    vorher := (e ->> 'austritt')::date;
  end loop;
  return true;
exception when others then
  return false;
end;
$$;
revoke all on function app.dienste_ok(jsonb) from public, anon;
grant execute on function app.dienste_ok(jsonb) to authenticated, service_role;

alter table public.zeitkonto_anfang
  add column if not exists fruehere jsonb not null default '[]'::jsonb;
alter table public.zeitkonto_anfang drop constraint if exists zeitkonto_anfang_fruehere_ok;
alter table public.zeitkonto_anfang add constraint zeitkonto_anfang_fruehere_ok check (app.dienste_ok(fruehere));

comment on column public.zeitkonto_anfang.fruehere is
  'Frühere Dienstverhältnisse, ältestes zuerst: eintritt, start (Saldo-Start), austritt, startSaldo, startUrlaub, am (erfasst). Schreibt nur app.dienstverhaeltnis_fuehren.';

/*
  Die Startwerte schreibt die Spitze über die Tabelle (Einlass); den Verlauf
  schreibt nur die Datenbank. Deshalb das Recht je Spalte.
*/
revoke insert, update on public.zeitkonto_anfang from authenticated;
grant insert (id, company_id, user_id, initial_overtime, initial_vacation_days),
      update (company_id, user_id, initial_overtime, initial_vacation_days)
   on public.zeitkonto_anfang to authenticated;

/**
 * Beginnt nach einem Austritt ein neues Dienstverhältnis, bleibt das alte als
 * Abschnitt stehen. Läuft vor dem Einlass der Startwerte (Reihenfolge nach
 * dem Namen) und liest deshalb noch die alten.
 */
create or replace function app.dienstverhaeltnis_fuehren()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  alter_beginn date := coalesce(old.app_start_date, old.eintritt);
  neuer_beginn date := coalesce(new.app_start_date, new.eintritt);
  liste jsonb;
  letzter jsonb;
begin
  if neuer_beginn is not distinct from alter_beginn or neuer_beginn is null then
    return new;
  end if;

  if old.austritt is not null and neuer_beginn > old.austritt then
    insert into public.zeitkonto_anfang as z (company_id, user_id, fruehere)
    values (new.company_id, new.id, jsonb_build_array(jsonb_build_object(
             'eintritt', old.eintritt, 'start', old.app_start_date, 'austritt', old.austritt,
             'startSaldo', null, 'startUrlaub', null, 'am', now())))
    on conflict (user_id) do update
      set fruehere = z.fruehere || jsonb_build_array(jsonb_build_object(
             'eintritt', old.eintritt, 'start', old.app_start_date, 'austritt', old.austritt,
             'startSaldo', z.initial_overtime, 'startUrlaub', z.initial_vacation_days, 'am', now()));
    return new;
  end if;

  /*
    DER WIEDEREINTRITT WAR EIN VERSEHEN: wer den Beginn auf den des früheren
    Dienstverhältnisses zurückstellt, führt es weiter — der Abschnitt fällt
    weg, sonst stünde dieselbe Zeit zweimal da.
  */
  select z.fruehere into liste from public.zeitkonto_anfang z where z.user_id = new.id for update;
  while jsonb_array_length(coalesce(liste, '[]'::jsonb)) > 0 loop
    letzter := liste -> -1;
    exit when neuer_beginn > (letzter ->> 'austritt')::date;
    if neuer_beginn > coalesce((letzter ->> 'start')::date, (letzter ->> 'eintritt')::date, neuer_beginn) then
      raise exception 'Das frühere Dienstverhältnis dauerte bis %. Der Beginn liegt danach — oder genau auf dem früheren Beginn, um es fortzusetzen.',
        to_char((letzter ->> 'austritt')::date, 'DD.MM.YYYY') using errcode = '23514';
    end if;
    liste := liste - -1;
    update public.zeitkonto_anfang z set fruehere = liste where z.user_id = new.id;
  end loop;
  return new;
end;
$$;
revoke all on function app.dienstverhaeltnis_fuehren() from public, anon, authenticated;

drop trigger if exists users_dienstverhaeltnis on public.users;
create trigger users_dienstverhaeltnis
  before update of app_start_date, eintritt, austritt on public.users
  for each row execute function app.dienstverhaeltnis_fuehren();

/**
 * Ein früheres Dienstverhältnis berichtigen (Geschäftsführung, Administration):
 * der Austritt oder ein Startwert war falsch erfasst. Welches gemeint ist,
 * sagt sein Austritt. Beginn und Eintritt bleiben, sie ordnen die Abschnitte.
 */
create or replace function public.frueheres_dienstverhaeltnis_berichtigen(
  p_user uuid, p_austritt date, p_neuer_austritt date, p_start_saldo numeric, p_start_urlaub numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  person public.users;
  liste jsonb;
  stelle integer;
  naechster date;
begin
  if betrieb is null or auth.uid() is null or app.angemeldet() is not true
     or app.betriebsmitglied(betrieb) is not true then
    raise exception 'Keine Anmeldung' using errcode = '42501';
  end if;
  if app.ist_spitze() is not true then
    raise exception 'Das berichtigen Geschäftsführung und Administration' using errcode = '42501';
  end if;
  select * into person from public.users u where u.id = p_user and u.company_id = betrieb;
  if person.id is null then
    raise exception 'Diesen Mitarbeiter gibt es nicht' using errcode = 'P0002';
  end if;
  select z.fruehere into liste from public.zeitkonto_anfang z where z.user_id = p_user for update;
  select x.nr::integer - 1 into stelle
    from jsonb_array_elements(coalesce(liste, '[]'::jsonb)) with ordinality x(e, nr)
   where (x.e ->> 'austritt')::date = p_austritt;
  if stelle is null then
    raise exception 'Dieses frühere Dienstverhältnis gibt es nicht' using errcode = 'P0002';
  end if;
  naechster := coalesce((liste -> (stelle + 1) ->> 'eintritt')::date, (liste -> (stelle + 1) ->> 'start')::date,
                        person.eintritt, person.app_start_date);
  if p_neuer_austritt is null
     or p_neuer_austritt < coalesce((liste -> stelle ->> 'start')::date, (liste -> stelle ->> 'eintritt')::date, p_neuer_austritt)
     or p_neuer_austritt >= naechster then
    raise exception 'Der Austritt liegt nach dem Beginn und vor dem nächsten Eintritt am %', to_char(naechster, 'DD.MM.YYYY')
      using errcode = '22023';
  end if;
  -- Ein abgeschlossener Monat behält sein Soll: dazwischen darf keiner liegen.
  if exists (
    select 1 from generate_series(date_trunc('month', least(p_austritt, p_neuer_austritt) + 1),
                                  greatest(p_austritt, p_neuer_austritt), interval '1 month') m
     where p_austritt <> p_neuer_austritt and app.monat_abgeschlossen(betrieb, m::date)) then
    raise exception 'Dazwischen liegt ein abgeschlossener Monat — er muss zuerst wieder geöffnet werden' using errcode = '22023';
  end if;
  update public.zeitkonto_anfang z
     set fruehere = jsonb_set(liste, array[stelle::text], (liste -> stelle) || jsonb_build_object(
           'austritt', p_neuer_austritt, 'startSaldo', p_start_saldo, 'startUrlaub', p_start_urlaub))
   where z.user_id = p_user;
end;
$$;
revoke all on function public.frueheres_dienstverhaeltnis_berichtigen(uuid, date, date, numeric, numeric) from public, anon;
grant execute on function public.frueheres_dienstverhaeltnis_berichtigen(uuid, date, date, numeric, numeric) to authenticated;

create or replace function pg_temp.ersetzen(p_quelle text, p_paare text[]) returns void
language plpgsql as $$
declare
  quelle text := p_quelle;
  i integer;
begin
  -- Ein zweites Einspielen ändert nichts.
  if position(p_paare[1][2] in quelle) > 0 then
    return;
  end if;
  for i in 1 .. array_length(p_paare, 1) loop
    if position(p_paare[i][1] in quelle) = 0 then
      raise exception 'Stelle % fehlt in: %', i, left(p_quelle, 80);
    end if;
    quelle := replace(quelle, p_paare[i][1], p_paare[i][2]);
  end loop;
  execute quelle;
end;
$$;

/*
  1. DIE RECHNUNG NIMMT DAS DIENSTVERHÄLTNIS, DAS AM ENDE DES ZEITRAUMS GILT.
  Endet der Zeitraum vor dem laufenden Beginn, ist es ein früheres. Der
  Gesamtsaldo rechnet ohne Ende, also immer das laufende — wie bisher.
*/
select pg_temp.ersetzen(pg_get_functiondef('app.zeitkonto_rechnung(uuid[],date,date)'::regprocedure), array[
  array[
    $a$select u.id, u.company_id, u.app_start_date, u.austritt,$a$,
    $b$select u.id, u.company_id,
           -- Endet der Zeitraum vor dem laufenden Beginn, gilt das frühere Dienstverhältnis (Z-5).
           coalesce(fd.start, u.app_start_date) as app_start_date,
           case when fd.start is null then u.austritt else fd.austritt end as austritt,$b$],
  array[
    $a$      join public.companies c on c.id = u.company_id
     where$a$,
    $b$      join public.companies c on c.id = u.company_id
      left join lateral (
        select (x ->> 'start')::date as start, (x ->> 'austritt')::date as austritt
          from public.zeitkonto_anfang za, jsonb_array_elements(za.fruehere) x
         where za.user_id = u.id and p_bis < u.app_start_date and (x ->> 'start')::date <= p_bis
         order by (x ->> 'start')::date desc limit 1) fd on true
     where$b$]
]);

-- 2. Die Monatsbilanzen: jedes Dienstverhältnis für sich, ein gemeinsamer Monat zusammengezählt.
select pg_temp.ersetzen(pg_get_functiondef('public.zeitkonto_monate(date,date,uuid)'::regprocedure), array[
  array[
    $a$    from app.zeitkonto_monate_gemerkt(app.zeitkonto_lesbar(p_user), date_trunc('month', p_von)::date,
                                (date_trunc('month', p_bis) + interval '1 month - 1 day')::date) r$a$,
    $b$    from (
      select t.user_id, t.monat, sum(t.soll_min) as soll_min, sum(t.ist_min) as ist_min, sum(t.gutschrift_min) as gutschrift_min,
             sum(t.pflichttage) as pflichttage, sum(t.ohne_buchung)::integer as ohne_buchung
        from (
          -- Das laufende Dienstverhältnis, aus den Zwischenständen; früher endende Zeiträume kommen unten dazu.
          select g.* from (select array(select u.id from public.users u
                                         where u.id = any((select app.zeitkonto_lesbar(p_user))::uuid[])
                                           and u.app_start_date <= (date_trunc('month', p_bis) + interval '1 month - 1 day')::date) as ids) l,
                 lateral app.zeitkonto_monate_gemerkt(l.ids, date_trunc('month', p_von)::date,
                                (date_trunc('month', p_bis) + interval '1 month - 1 day')::date) g
          union all
          select g.*
            from public.zeitkonto_anfang za, jsonb_array_elements(za.fruehere) x,
                 lateral app.zeitkonto_rechnung(array[za.user_id], date_trunc('month', p_von)::date,
                   least((x ->> 'austritt')::date, (date_trunc('month', p_bis) + interval '1 month - 1 day')::date)) g
           where za.user_id = any((select app.zeitkonto_lesbar(p_user))::uuid[])
             and (x ->> 'start')::date <= (date_trunc('month', p_bis) + interval '1 month - 1 day')::date
             and (x ->> 'austritt')::date >= date_trunc('month', p_von)::date
        ) t
       group by t.user_id, t.monat) r$b$]
]);

-- 3. In einem früheren Dienstverhältnis lässt sich weiter buchen (eine Korrektur vor der Endabrechnung).
select pg_temp.ersetzen(pg_get_functiondef('app.nicht_vor_eintritt()'::regprocedure), array[
  array[
    $a$if ab is not null and new.date < ab then$a$,
    $b$if ab is not null and new.date < ab
     and not exists (
       select 1 from public.zeitkonto_anfang za, jsonb_array_elements(za.fruehere) x
        where za.user_id = new.user_id
          and new.date between coalesce((x ->> 'eintritt')::date, (x ->> 'start')::date, new.date) and (x ->> 'austritt')::date) then$b$]
]);

/*
  4. EIN WIEDEREINTRITT TRIFFT KEINEN MONAT DAVOR: das frühere
  Dienstverhältnis steht, und die Lücke hatte und hat kein Soll. Gemeldet
  wird nur, was ab dem neuen Beginn liegt.
*/
select pg_temp.ersetzen(pg_get_functiondef('public.zeit_abschluss_aenderungen(date)'::regprocedure), array[
  array[
    $a$           and case when f.feld = 'austritt'
$a$,
    $b$           and not exists (
             select 1 from public.zeitkonto_anfang za, jsonb_array_elements(za.fruehere) x
              where za.user_id = j.objekt_id
                and coalesce(x ->> 'start', x ->> 'eintritt')
                    = coalesce(j.aenderungen -> 'app_start_date' ->> 'alt', j.aenderungen -> 'eintritt' ->> 'alt')
                and (x ->> 'austritt') < coalesce(j.aenderungen -> 'app_start_date' ->> 'neu', j.aenderungen -> 'eintritt' ->> 'neu')
                and (f.feld <> 'austritt'
                     or m_bis < coalesce(nullif(j.aenderungen -> 'app_start_date' ->> 'neu', ''),
                                         nullif(j.aenderungen -> 'eintritt' ->> 'neu', ''))::date))
           and case when f.feld = 'austritt'
$b$]
]);

/*
  5. „VON ANFANG AN“ BEGINNT MIT DEM ERSTEN DIENSTVERHÄLTNIS. Wer mit anderer
  Arbeitszeit zurückkommt, bekommt sie ab der Rückkehr eingetragen; ohne den
  früheren Beginn gälte dieser Tag als Anfang und änderte alle Monate davor.
*/
create or replace function app.erster_saldo_start(p_person public.users)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select least(p_person.app_start_date, (
    select min((x ->> 'start')::date) from public.zeitkonto_anfang za, jsonb_array_elements(za.fruehere) x
     where za.user_id = p_person.id))
$$;
revoke all on function app.erster_saldo_start(public.users) from public, anon, authenticated;

select pg_temp.ersetzen(pg_get_functiondef('app.arbeitszeit_basis(public.users,date)'::regprocedure), array[
  array[$a$or p_person.app_start_date >= p_ab then null$a$, $b$or app.erster_saldo_start(p_person) >= p_ab then null$b$],
  array[$a$'ab', p_person.app_start_date,$a$, $b$'ab', app.erster_saldo_start(p_person),$b$]
]);
select pg_temp.ersetzen(pg_get_functiondef('app.urlaubsanspruch_basis(public.users,integer)'::regprocedure), array[
  array[$a$or app.urlaubsjahr_von(p_person.company_id, p_person.app_start_date) >= p_jahr then null$a$,
        $b$or app.urlaubsjahr_von(p_person.company_id, app.erster_saldo_start(p_person)) >= p_jahr then null$b$],
  array[$a$'jahr', app.urlaubsjahr_von(p_person.company_id, p_person.app_start_date),$a$,
        $b$'jahr', app.urlaubsjahr_von(p_person.company_id, app.erster_saldo_start(p_person)),$b$]
]);

drop function pg_temp.ersetzen(text, text[]);

/**
 * Das Zeitkonto früherer Dienstverhältnisse an ihrem letzten Tag — die Zahl
 * der damaligen Endabrechnung. `zeitkonto_salden` nennt nur das laufende.
 */
create or replace function public.zeitkonto_frueher(p_user uuid default null)
returns table (user_id uuid, austritt date, saldo_h numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select za.user_id, (x ->> 'austritt')::date,
         -- Wie `zeitkonto_salden`: halbe Hundertstel nach oben, auch im Minus.
         floor((coalesce((x ->> 'startSaldo')::numeric, 0) + coalesce((
           select sum(r.ist_min + r.gutschrift_min - r.soll_min)
             from app.zeitkonto_rechnung(array[za.user_id], (x ->> 'start')::date, (x ->> 'austritt')::date) r), 0) / 60) * 100 + 0.5) / 100
    from public.zeitkonto_anfang za, jsonb_array_elements(za.fruehere) x
   where za.user_id = any((select app.zeitkonto_lesbar(p_user))::uuid[])
     and x ->> 'start' is not null
   order by 1, 2
$$;
revoke all on function public.zeitkonto_frueher(uuid) from public, anon;
grant execute on function public.zeitkonto_frueher(uuid) to authenticated;

notify pgrst, 'reload schema';
