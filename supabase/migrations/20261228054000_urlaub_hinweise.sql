-- ═══════════════════════════════════════════════════════════════════════
-- HINWEIS VOR DER VERJÄHRUNG (Durchsicht 23.11.2026, Z-12, Kanzlei-Recherche
-- K-3).
--
-- Urlaub verjährt zwei Jahre nach dem Ende des Urlaubsjahres, in dem er
-- entstanden ist (§ 4 Abs 5 UrlG) — aber nur, wenn der Arbeitgeber zum
-- Verbrauch aufgefordert und auf die Verjährung hingewiesen hat (EuGH
-- C-120/21, OGH 8 ObA 23/23z). Die Beweislast trägt der Arbeitgeber. Die App
-- zog die Tage bisher ohne Hinweis ab und sagte es erst danach.
--
-- WAS ENTSTEHT. Je Person und Urlaubsjahrgang eine Zeile je Hinweis: wie
-- viele Tage, bis wann, wann erteilt, wann gelesen. Der Nachtlauf erteilt
-- sie zu Beginn jedes Urlaubsjahres und noch einmal vor dem Verjährungstag
-- (Vorlauf je Betrieb, Vorgabe drei Monate). Wer außerhalb der App
-- hingewiesen hat, trägt es nach.
--
-- `rechtzeitig` WIRD BEIM ERTEILEN FESTGEHALTEN, nicht später gerechnet:
-- ändert der Betrieb den Vorlauf, darf ein schon verjährter Jahrgang nicht
-- wieder aufleben und ein lebender nicht rückwirkend verfallen.
--
-- DIE APP ZIEHT einen Jahrgang nur noch ab, wenn ein rechtzeitiger Hinweis
-- da ist (`urlaubsStand`). `app.urlaub_jahrgaenge` rechnet hier dieselben
-- Jahrgänge; `urlaubHinweise.test.ts` hält beide gegeneinander.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.companies
  add column if not exists urlaub_hinweis_vorlauf smallint not null default 3;
alter table public.companies drop constraint if exists companies_urlaub_hinweis_vorlauf_check;
alter table public.companies add constraint companies_urlaub_hinweis_vorlauf_check check (urlaub_hinweis_vorlauf between 1 and 12);
comment on column public.companies.urlaub_hinweis_vorlauf is
  'Wie viele Monate vor dem Verjährungstag der Hinweis spätestens erteilt sein muss (mindestens 1).';

create table if not exists public.urlaub_hinweise (
  id uuid primary key default gen_random_uuid(),
  company_id text not null references public.companies(id),
  user_id uuid not null references public.users(id),
  -- Der Jahrgang, benannt nach dem Kalenderjahr, in dem sein Urlaubsjahr begann.
  urlaubsjahr integer not null check (urlaubsjahr between 2000 and 2100),
  -- `jahr-2027` = Beginn des Urlaubsjahres 2027, `vorlauf` = vor dem Verjährungstag, `ausserhalb` = nachgetragen.
  anlass text not null check (anlass ~ '^(jahr-\d{4}|vorlauf|ausserhalb)$'),
  -- Was der Hinweis nannte. `offen` führt der Nachtlauf nach, der Hinweis selbst bleibt, wie er war.
  tage numeric(6, 2) not null,
  offen numeric(6, 2) not null,
  verjaehrt_am date not null,
  erteilt_am date not null,
  rechtzeitig boolean not null,
  gelesen_am timestamptz,
  vermerk text check (vermerk is null or char_length(btrim(vermerk)) between 1 and 500),
  erteilt_von_uid uuid references public.users(id) on delete set null,
  erteilt_von_name text,
  entfernt_am timestamptz,
  entfernt_von_uid uuid references public.users(id) on delete set null,
  entfernt_von_name text,
  entfernt_grund text,
  am timestamptz not null default now(),
  constraint urlaub_hinweise_entfernt check (
    (entfernt_am is null and entfernt_grund is null)
    or (entfernt_am is not null and char_length(btrim(coalesce(entfernt_grund, ''))) >= 3))
);
-- Jeder Anlass genau einmal je Jahrgang: ein zweiter Nachtlauf erinnert nicht noch einmal.
create unique index if not exists urlaub_hinweise_einmal on public.urlaub_hinweise (user_id, urlaubsjahr, anlass)
  where anlass <> 'ausserhalb';
create index if not exists urlaub_hinweise_betrieb on public.urlaub_hinweise (company_id, verjaehrt_am);

alter table public.urlaub_hinweise enable row level security;
revoke all on public.urlaub_hinweise from public, anon, authenticated;
grant select on public.urlaub_hinweise to authenticated;
grant all on public.urlaub_hinweise to service_role;

drop policy if exists urlaub_hinweise_lesen on public.urlaub_hinweise;
create policy urlaub_hinweise_lesen on public.urlaub_hinweise for select to authenticated
  using (company_id = (select app.lesebetrieb())
         and (user_id = (select auth.uid())
              or (select app.ist_buch_oder_spitze())
              or (select app.darf_urlaub_entscheiden((select app.lesebetrieb())))));

drop trigger if exists urlaub_hinweise_betrieb_fest on public.urlaub_hinweise;
create trigger urlaub_hinweise_betrieb_fest before update on public.urlaub_hinweise
  for each row execute function app.betrieb_unveraenderlich();
drop trigger if exists urlaub_hinweise_support_niemals on public.urlaub_hinweise;
create trigger urlaub_hinweise_support_niemals before insert or update or delete on public.urlaub_hinweise
  for each row execute function app.support_niemals();

/**
 * 1. DER RESTURLAUB JE JAHRGANG am Ende des Urlaubsjahres `p_jahr`, mit allem,
 * was bis dahin gebucht ist. Dieselbe Rechnung wie `urlaubsStand`: verbraucht
 * wird der älteste Jahrgang zuerst; verjährt ist nur, worauf rechtzeitig
 * hingewiesen wurde; eine Schuld geht auf den nächsten Jahrgang über.
 */
create or replace function app.urlaub_jahrgaenge(p_person public.users, p_jahr integer)
returns table (urlaubsjahr integer, offen numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  jahre integer[] := '{}';
  reste numeric[] := '{}';
  hingewiesen integer[];
  bestand numeric;
  davor date;
  dienst_seit timestamptz;
  startjahr integer;
  j integer;
  i integer;
  tage date[];
  neu numeric;
  rest numeric;
  nimmt numeric;
  schuld numeric;
begin
  if p_person.app_start_date is null then
    return;
  end if;
  select za.initial_vacation_days, (za.fruehere -> -1 ->> 'austritt')::date, (za.fruehere -> -1 ->> 'am')::timestamptz
    into bestand, davor, dienst_seit
    from public.zeitkonto_anfang za where za.user_id = p_person.id;
  select coalesce(array_agg(distinct h.urlaubsjahr), '{}') into hingewiesen
    from public.urlaub_hinweise h
   where h.user_id = p_person.id and h.rechtzeitig and h.entfernt_am is null;
  startjahr := app.urlaubsjahr_person(p_person, p_person.app_start_date);

  for j in startjahr .. p_jahr loop
    schuld := 0;
    for i in 1 .. coalesce(array_length(jahre, 1), 0) loop
      reste[i] := reste[i] + schuld;
      schuld := 0;
      if jahre[i] < j - 2 and jahre[i] = any(hingewiesen) then
        schuld := least(reste[i], 0);
        reste[i] := 0;
      end if;
    end loop;

    tage := app.urlaubsjahr_beginne_person(p_person, j);
    neu := app.urlaubsanspruch_im(p_person.urlaubsanspruch_verlauf, coalesce(p_person.yearly_vacation_days, 25), j);
    neu := case when j > startjahr then neu * array_length(tage, 1)
                else coalesce(bestand, neu) + neu * (select count(*) from unnest(tage) t where t > p_person.app_start_date) end
         + coalesce((select sum(a.tage) from public.urlaubsanspruch_anpassungen a
                      where a.user_id = p_person.id and a.urlaubsjahr = j and a.entfernt_am is null
                        and (dienst_seit is null or a.created_at >= dienst_seit)), 0);
    jahre := jahre || j;
    reste := reste || (neu + schuld);

    select coalesce(sum(app.tagesanteil(e.company_id, e.date)), 0) into rest
      from public.time_entries e
     where e.user_id = p_person.id and e.status = 'Urlaub'
       and e.date >= tage[1] and e.date < (app.urlaubsjahr_beginne_person(p_person, j + 1))[1]
       and (davor is null or e.date > davor)
       and (j > startjahr or bestand is null or e.date >= p_person.app_start_date);
    for i in 1 .. array_length(jahre, 1) loop
      nimmt := least(rest, greatest(reste[i], 0));
      reste[i] := reste[i] - nimmt;
      rest := rest - nimmt;
    end loop;
    reste[array_length(reste, 1)] := reste[array_length(reste, 1)] - rest;
  end loop;

  return query select x.jahr, x.r from unnest(jahre, reste) as x(jahr, r);
end;
$$;
revoke all on function app.urlaub_jahrgaenge(public.users, integer) from public, anon, authenticated;

/** Der letzte Tag, an dem ein Jahrgang noch genommen werden kann: das Ende des zweiten Urlaubsjahres danach. */
create or replace function app.urlaub_verjaehrt_am(p_person public.users, p_urlaubsjahr integer)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select (app.urlaubsjahr_beginne_person(p_person, p_urlaubsjahr + 3))[1] - 1
$$;
revoke all on function app.urlaub_verjaehrt_am(public.users, integer) from public, anon, authenticated;

/**
 * 2. DER NACHTLAUF. Genannt wird, was am Verjährungstag offen bliebe, wenn
 * nichts mehr dazukommt: schon genehmigter Urlaub ist abgezogen, sonst
 * bekäme jemand den Hinweis auf Tage, die längst geplant sind.
 *
 * Der Hinweis vor dem Verjährungstag geht eine Woche vor dem Ende des
 * Vorlaufs hinaus: fällt eine Nacht aus, ist er trotzdem rechtzeitig.
 */
create or replace function app.urlaub_hinweise_nachziehen(p_betrieb text default null, p_heute date default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  heute date := coalesce(p_heute, (now() at time zone 'Europe/Vienna')::date);
  z record;
  p public.users;
  jahr integer;
  g integer;
  tag date;
  rest numeric;
  frist date;
  neue jsonb;
  zeile jsonb;
  anzahl integer := 0;
begin
  for z in
    select u as person, c.urlaub_hinweis_vorlauf as vorlauf
      from public.users u join public.companies c on c.id = u.company_id
     where (p_betrieb is null or c.id = p_betrieb)
       and u.active and u.app_start_date <= heute and (u.austritt is null or u.austritt >= heute)
       and (u.role in ('Mitarbeiter', 'Verwaltung', 'Buchhaltung', 'Projektleiter')
            or (u.role in ('Geschäftsführung', 'Administrator') and u.fuehrt_zeitkonto))
       and not app.betrieb_ruht(c.id) and app.modul_aktiv(c.id, 'urlaub')
     order by u.id
  loop
    -- Eine Person mit unerwarteten Angaben darf den Hinweis der anderen nicht verhindern.
    begin
      p := z.person;
      jahr := app.urlaubsjahr_person(p, heute);
      neue := '[]'::jsonb;
      for g in jahr - 2 .. jahr - 1 loop
        select r.offen into rest from app.urlaub_jahrgaenge(p, g + 2) r where r.urlaubsjahr = g;
        continue when rest is null;
        update public.urlaub_hinweise h set offen = greatest(rest, 0)
         where h.user_id = p.id and h.urlaubsjahr = g and h.offen <> greatest(rest, 0);
        continue when rest <= 0;
        tag := app.urlaub_verjaehrt_am(p, g);
        frist := (tag - make_interval(months => z.vorlauf))::date;
        insert into public.urlaub_hinweise (company_id, user_id, urlaubsjahr, anlass, tage, offen, verjaehrt_am, erteilt_am, rechtzeitig)
        values (p.company_id, p.id, g, case when heute >= frist - 7 then 'vorlauf' else 'jahr-' || jahr end,
                rest, rest, tag, heute, heute <= frist)
        on conflict (user_id, urlaubsjahr, anlass) where anlass <> 'ausserhalb' do nothing
        returning to_jsonb(urlaub_hinweise) into zeile;
        if found then
          neue := neue || jsonb_build_array(jsonb_build_object(
            'urlaubsjahr', g, 'tage', rest, 'verjaehrt_am', tag,
            -- Verjähren kann er nur, wenn dieser oder ein früherer Hinweis rechtzeitig war.
            'verjaehrt', exists (select 1 from public.urlaub_hinweise h
                                  where h.user_id = p.id and h.urlaubsjahr = g and h.rechtzeitig and h.entfernt_am is null)));
          anzahl := anzahl + 1;
        end if;
      end loop;
      if jsonb_array_length(neue) > 0 then
        perform app.push_anstossen(jsonb_build_object(
          'quelle', 'abwesenheit', 'art', 'urlaub-hinweis',
          'zeile', jsonb_build_object('company_id', p.company_id, 'user_id', p.id, 'hinweise', neue)));
      end if;
    exception when others then
      raise warning 'Urlaubshinweis für % ging nicht: %', p.id, sqlerrm;
    end;
  end loop;
  return anzahl;
end;
$$;
revoke all on function app.urlaub_hinweise_nachziehen(text, date) from public, anon, authenticated;
grant execute on function app.urlaub_hinweise_nachziehen(text, date) to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'urlaub-hinweise') then
      perform cron.unschedule('urlaub-hinweise');
    end if;
    -- Vormittags in Österreich: eine Meldung über Urlaub soll niemanden wecken.
    perform cron.schedule('urlaub-hinweise', '35 7 * * *', 'select app.urlaub_hinweise_nachziehen()');
  end if;
end $$;

/** 3. „GELESEN“ — nur die Person selbst. */
create or replace function public.urlaub_hinweise_gelesen(p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app.angemeldet() then
    raise exception 'Keine Anmeldung' using errcode = '42501';
  end if;
  update public.urlaub_hinweise h set gelesen_am = now()
   where h.id = any(p_ids) and h.user_id = (select auth.uid()) and h.company_id = app.betrieb()
     and h.gelesen_am is null and h.entfernt_am is null;
end;
$$;
revoke all on function public.urlaub_hinweise_gelesen(uuid[]) from public, anon;
grant execute on function public.urlaub_hinweise_gelesen(uuid[]) to authenticated, service_role;

/** 4. EIN HINWEIS AUSSERHALB DER APP (Brief, E-Mail, Gespräch), mit seinem Datum. */
create or replace function public.urlaub_hinweis_nachtragen(
  p_id uuid, p_user uuid, p_urlaubsjahr integer, p_erteilt_am date, p_vermerk text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  wer uuid := auth.uid();
  heute date := (now() at time zone 'Europe/Vienna')::date;
  person public.users;
  bestand public.urlaub_hinweise;
  jahr integer;
  tag date;
  rest numeric;
  frueh boolean;
begin
  if betrieb is null or wer is null or not app.angemeldet() or not app.betriebsmitglied(betrieb)
     or not app.hat_rolle(array['Geschäftsführung', 'Administrator']) then
    raise exception 'Einen Hinweis trägt die Geschäftsführung nach' using errcode = '42501';
  end if;
  select * into person from public.users u where u.id = p_user and u.company_id = betrieb;
  if person.id is null then
    raise exception 'Diese Person gibt es im Betrieb nicht' using errcode = 'P0002';
  end if;
  if p_id is null or p_erteilt_am is null or p_erteilt_am > heute then
    raise exception 'Bitte den Tag angeben, an dem der Hinweis erteilt wurde' using errcode = '22023';
  end if;
  jahr := app.urlaubsjahr_person(person, heute);
  if p_urlaubsjahr is null or person.app_start_date is null
     or p_urlaubsjahr not between app.urlaubsjahr_person(person, person.app_start_date) and jahr then
    raise exception 'Für dieses Urlaubsjahr gibt es hier keinen Urlaub' using errcode = '22023';
  end if;
  if p_erteilt_am < (app.urlaubsjahr_beginne_person(person, p_urlaubsjahr))[1] then
    raise exception 'Der Hinweis kann nicht vor dem Urlaubsjahr liegen, das er betrifft' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_id::text || ':urlaubhinweis', 0));
  select * into bestand from public.urlaub_hinweise h where h.id = p_id;
  if bestand.id is not null then
    if bestand.user_id = p_user and bestand.urlaubsjahr = p_urlaubsjahr and bestand.erteilt_am = p_erteilt_am then
      return bestand.rechtzeitig;
    end if;
    raise exception 'Dieser Hinweis ist schon mit anderen Angaben gespeichert. Bitte neu laden.' using errcode = '22023';
  end if;

  tag := app.urlaub_verjaehrt_am(person, p_urlaubsjahr);
  select r.offen into rest from app.urlaub_jahrgaenge(person, greatest(jahr, p_urlaubsjahr + 2)) r where r.urlaubsjahr = p_urlaubsjahr;
  frueh := p_erteilt_am <= (tag - make_interval(months => (select c.urlaub_hinweis_vorlauf from public.companies c where c.id = betrieb)))::date;
  insert into public.urlaub_hinweise (id, company_id, user_id, urlaubsjahr, anlass, tage, offen, verjaehrt_am, erteilt_am, rechtzeitig,
                                      vermerk, erteilt_von_uid, erteilt_von_name)
  values (p_id, betrieb, p_user, p_urlaubsjahr, 'ausserhalb', greatest(coalesce(rest, 0), 0), greatest(coalesce(rest, 0), 0), tag, p_erteilt_am, frueh,
          nullif(btrim(coalesce(p_vermerk, '')), ''), wer, (select u.name from public.users u where u.id = wer));
  return frueh;
end;
$$;
revoke all on function public.urlaub_hinweis_nachtragen(uuid, uuid, integer, date, text) from public, anon;
grant execute on function public.urlaub_hinweis_nachtragen(uuid, uuid, integer, date, text) to authenticated, service_role;

/** Ein irrtümlicher Nachtrag. Was die App erteilt hat, bleibt: es ist gesagt worden. */
create or replace function public.urlaub_hinweis_entfernen(p_id uuid, p_grund text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  wer uuid := auth.uid();
begin
  if betrieb is null or wer is null or not app.angemeldet() or not app.betriebsmitglied(betrieb)
     or not app.hat_rolle(array['Geschäftsführung', 'Administrator']) then
    raise exception 'Einen Nachtrag entfernt die Geschäftsführung' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_grund, ''))) < 3 then
    raise exception 'Bitte einen Grund angeben' using errcode = '22023';
  end if;
  update public.urlaub_hinweise h
     set entfernt_am = now(), entfernt_von_uid = wer, entfernt_grund = left(btrim(p_grund), 500),
         entfernt_von_name = (select u.name from public.users u where u.id = wer)
   where h.id = p_id and h.company_id = betrieb and h.anlass = 'ausserhalb' and h.entfernt_am is null;
  if not found and not exists (select 1 from public.urlaub_hinweise h where h.id = p_id and h.company_id = betrieb and h.entfernt_am is not null) then
    raise exception 'Diesen Nachtrag gibt es nicht' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.urlaub_hinweis_entfernen(uuid, text) from public, anon;
grant execute on function public.urlaub_hinweis_entfernen(uuid, text) to authenticated, service_role;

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

-- 5. DATENAUSKUNFT UND LÖSCHUNG. Der Hinweis ist der Nachweis des Betriebs und bleibt wie die Anpassungen des Anspruchs.
select pg_temp.ersetzen(pg_get_functiondef('public.person_auskunft(text,uuid,integer)'::regprocedure), array[
  array[
    $a$      'zeitkonto_buchungen', ($a$,
    $b$      'urlaub_hinweise', (
        select coalesce(jsonb_agg(to_jsonb(uh) - array['company_id'] order by uh.urlaubsjahr, uh.am), '[]'::jsonb)
          from public.urlaub_hinweise uh where uh.company_id = betrieb and uh.user_id = p_id),
      'zeitkonto_buchungen', ($b$],
  array[
    $a$      'zeitkonto_gebucht', ($a$,
    $b$      'urlaub_hinweise_nachgetragen', (select count(*) from public.urlaub_hinweise uh
        where uh.company_id = betrieb and uh.user_id <> p_id and p_id in (uh.erteilt_von_uid, uh.entfernt_von_uid)),
      'zeitkonto_gebucht', ($b$]
]);
select pg_temp.ersetzen(pg_get_functiondef('public.person_loeschen(text,uuid,boolean)'::regprocedure), array[
  array[
    $a$        select jsonb_build_object('was', 'Buchungen am Zeitkonto', 'anzahl', count(*),$a$,
    $b$        select jsonb_build_object('was', 'Hinweise vor der Verjährung von Urlaub', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(uh.verjaehrt_am)), 'grund', rechtsgrund)
          from public.urlaub_hinweise uh where uh.company_id = betrieb and uh.user_id = p_id
        union all
        select jsonb_build_object('was', 'Buchungen am Zeitkonto', 'anzahl', count(*),$b$],
  array[
    $a$            union all select count(*) from public.zeitkonto_buchungen x where$a$,
    $b$            union all select count(*) from public.urlaub_hinweise x where x.company_id = betrieb and x.user_id <> p_id and p_id in (x.erteilt_von_uid, x.entfernt_von_uid)
            union all select count(*) from public.zeitkonto_buchungen x where$b$]
]);

drop function pg_temp.ersetzen(text, text[]);
