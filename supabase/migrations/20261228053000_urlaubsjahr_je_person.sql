-- ═══════════════════════════════════════════════════════════════════════
-- DAS URLAUBSJAHR JE PERSON (Durchsicht 23.11.2026, Z-11, Entscheidung E-Z11,
-- Kanzlei-Recherche K-9).
--
-- Nach § 2 Abs 2 UrlG ist das Urlaubsjahr das ARBEITSJAHR: der Anspruch
-- entsteht am Jahrestag des Eintritts. Das Kalenderjahr oder ein anderer
-- fester Tag braucht eine Umstellung nach § 2 Abs 4 UrlG (Kollektivvertrag,
-- Betriebsvereinbarung, schriftliche Einzelvereinbarung). Die App kannte nur
-- den festen Tag.
--
-- WAS GLEICH BLEIBT. `urlaubsjahr_verlauf` ist bei jedem bestehenden Betrieb
-- leer, und leer heißt: der feste Tag aus `urlaub_jahresbeginn`, wie bisher.
-- Keine Zeile ändert sich.
--
-- WAS BEIM UMSTELLEN GESCHIEHT. Jede Regel gilt ab ihrem ersten eigenen
-- Beginntag nach der Umstellung; bis dahin läuft die alte weiter. Vom festen
-- Tag auf das Arbeitsjahr überschneiden sich die beiden dadurch einmal, zu
-- Gunsten der Person. Gekürzt wird nichts von selbst — will der Betrieb die
-- Überschneidung abziehen, trägt er eine Anpassung mit Grund ein.
-- Fallen zwei Beginntage in dasselbe Kalenderjahr, bilden sie EIN
-- Umstellungsjahr mit zwei Ansprüchen (siehe `shared/urlaubsjahr.ts`).
--
-- OHNE EINTRITT gilt auch beim Arbeitsjahr der feste Tag: ein Jahrestag, den
-- niemand kennt, lässt sich nicht rechnen, und der Saldo-Start ist nach einem
-- Umstieg das Datum des Umstiegs. Die Akte sagt es.
--
-- NEUE BETRIEBE beginnen mit der gesetzlichen Regel.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.companies
  add column if not exists urlaubsjahr_verlauf jsonb not null default '[]'::jsonb,
  add column if not exists urlaubsjahr_grundlage text,
  add column if not exists urlaubsjahr_vereinbart_am date;

alter table public.companies drop constraint if exists companies_urlaubsjahr_grundlage_check;
alter table public.companies add constraint companies_urlaubsjahr_grundlage_check check (
  urlaubsjahr_grundlage is null
  or urlaubsjahr_grundlage in ('kollektivvertrag', 'betriebsvereinbarung', 'einzelvereinbarung'));
alter table public.companies drop constraint if exists companies_urlaubsjahr_verlauf_check;
alter table public.companies add constraint companies_urlaubsjahr_verlauf_check check (jsonb_typeof(urlaubsjahr_verlauf) = 'array');

comment on column public.companies.urlaubsjahr_verlauf is
  'Regeln der Reihe nach: {ab (null = von Anfang an), art: fest|arbeitsjahr, tag: MM-DD bei fest}. Leer = der feste Tag aus urlaub_jahresbeginn. Geschrieben nur von urlaubsjahr_umstellen.';
comment on column public.companies.urlaubsjahr_grundlage is
  'Worauf der feste Tag beruht (§ 2 Abs 4 UrlG); Aufzeichnung nach § 8 UrlG. Leer bei Betrieben, die noch nichts angegeben haben.';

/**
 * Die Tage im Kalenderjahr `p_jahr`, an denen Urlaubsanspruch entsteht.
 * Dieselbe Regel wie `anspruchstage` in `shared/urlaubsjahr.ts`.
 */
create or replace function app.urlaubsjahr_beginne(p_verlauf jsonb, p_tag text, p_eintritt date, p_jahr integer)
returns date[]
language sql
immutable
set search_path = ''
as $$
  with regeln as (
    select r.nr, (r.x ->> 'ab')::date as ab,
           case when r.x ->> 'art' = 'arbeitsjahr'
                then case when to_char(p_eintritt, 'MM-DD') = '02-29' then '02-28' else to_char(p_eintritt, 'MM-DD') end
                when r.nr = jsonb_array_length(p_verlauf) then coalesce(nullif(p_tag, ''), '01-01')
                else coalesce(r.x ->> 'tag', nullif(p_tag, ''), '01-01') end as mmdd
      from jsonb_array_elements(p_verlauf) with ordinality r(x, nr)
  ), mit_erstem as (
    select r.*, case when (extract(year from r.ab)::integer || '-' || r.mmdd)::date >= r.ab
                     then (extract(year from r.ab)::integer || '-' || r.mmdd)::date
                     else ((extract(year from r.ab)::integer + 1) || '-' || r.mmdd)::date end as erster
      from regeln r
  )
  select case
    when p_eintritt is null or jsonb_array_length(coalesce(p_verlauf, '[]'::jsonb)) = 0
      then array[(p_jahr || '-' || coalesce(nullif(p_tag, ''), '01-01'))::date]
    else (
      select array_agg((p_jahr || '-' || m.mmdd)::date order by m.mmdd)
        from mit_erstem m
       where (m.ab is null or (p_jahr || '-' || m.mmdd)::date >= m.ab)
         and not exists (select 1 from mit_erstem s where s.nr > m.nr and s.erster <= (p_jahr || '-' || m.mmdd)::date))
  end
$$;
revoke all on function app.urlaubsjahr_beginne(jsonb, text, date, integer) from public, anon, authenticated;

/** Die Anspruchstage einer Person in einem Kalenderjahr, mit der Regel ihres Betriebs. */
create or replace function app.urlaubsjahr_beginne_person(p_person public.users, p_jahr integer)
returns date[]
language sql
stable
security definer
set search_path = ''
as $$
  select app.urlaubsjahr_beginne(coalesce(c.urlaubsjahr_verlauf, '[]'::jsonb), c.urlaub_jahresbeginn, p_person.eintritt, p_jahr)
    from (select 1) eins left join public.companies c on c.id = p_person.company_id
$$;
revoke all on function app.urlaubsjahr_beginne_person(public.users, integer) from public, anon, authenticated;

/** In welchem Urlaubsjahr dieser Person ein Tag liegt, benannt nach dem Kalenderjahr seines Beginns. */
create or replace function app.urlaubsjahr_person(p_person public.users, p_tag date)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select extract(year from p_tag)::integer
       - case when p_tag >= (app.urlaubsjahr_beginne_person(p_person, extract(year from p_tag)::integer))[1] then 0 else 1 end
$$;
revoke all on function app.urlaubsjahr_person(public.users, date) from public, anon, authenticated;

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

-- 1. JEDER, DER DAS URLAUBSJAHR BRAUCHT, FRAGT DIE PERSON.
select pg_temp.ersetzen(pg_get_functiondef('app.arbeitszeit_heute_nachziehen()'::regprocedure), array[
  array['app.urlaubsjahr_von(u.company_id, heute)', 'app.urlaubsjahr_person(u, heute)']
]);
select pg_temp.ersetzen(pg_get_functiondef('app.arbeitszeit_verlauf_fuehren()'::regprocedure), array[
  array['app.urlaubsjahr_von(new.company_id, heute)', 'app.urlaubsjahr_person(new, heute)']
]);
select pg_temp.ersetzen(pg_get_functiondef('app.urlaubsanspruch_basis(public.users,integer)'::regprocedure), array[
  array['app.urlaubsjahr_von(p_person.company_id, app.erster_saldo_start(p_person))',
        'app.urlaubsjahr_person(p_person, app.erster_saldo_start(p_person))']
]);
-- Verschachtelt gerechnet wird nur je Tag eines genehmigten Urlaubs EINER Person.
select pg_temp.ersetzen(pg_get_functiondef('public.urlaub_teile(uuid)'::regprocedure), array[
  array[
    $a$           extract(year from t.tag)::integer
             - case when to_char(t.tag, 'MM-DD') >= u.beginn then 0 else 1 end as jahr,$a$,
    $b$           app.urlaubsjahr_person((select p from public.users p where p.id = p_user), t.tag) as jahr,$b$]
]);
-- Niemand ruft sie mehr: das Urlaubsjahr eines Betriebs ohne Person gibt es nicht mehr.
drop function if exists app.urlaubsjahr_von(text, date);

-- 2. DER VERLAUF ENTSTEHT NUR ÜBER `urlaubsjahr_umstellen`: von Hand geschrieben, änderte er still jeden Resturlaub.
select pg_temp.ersetzen(pg_get_functiondef('app.firmeneinstellungen_geschuetzt()'::regprocedure), array[
  array[
    $a$  if new.vacation_approvers is distinct from old.vacation_approvers$a$,
    $b$  if new.urlaubsjahr_verlauf is distinct from old.urlaubsjahr_verlauf
     and coalesce(current_setting('app.urlaubsjahr_eigen', true), '') <> 'an' then
    raise exception 'Das Urlaubsjahr wird über die Einstellungen umgestellt' using errcode = '42501';
  end if;
  if new.vacation_approvers is distinct from old.vacation_approvers$b$]
]);

select pg_temp.ersetzen(pg_get_functiondef('public.betrieb_anlegen(text,text,uuid,text,text,uuid)'::regprocedure), array[
  array[
    $a$  insert into public.companies (id, name, rates)$a$,
    $b$  -- Das Urlaubsjahr ist das Arbeitsjahr (§ 2 Abs 2 UrlG), bis der Betrieb etwas anderes festlegt.
  insert into public.companies (urlaubsjahr_verlauf, id, name, rates)$b$],
  array[
    $a$  values (p_kennung, p_name, jsonb_build_object($a$,
    $b$  values ('[{"ab": null, "art": "arbeitsjahr"}]'::jsonb, p_kennung, p_name, jsonb_build_object($b$]
]);

/**
 * 3. DAS URLAUBSJAHR UMSTELLEN, ab heute.
 *
 * Derselbe feste Tag noch einmal ändert nur die Rechtsgrundlage; ein anderer
 * fester Tag gilt wie bisher für alle Jahre (die Angabe war falsch, nicht
 * neu). Wird eine Umstellung zurückgenommen, bevor jemand sein erstes Jahr
 * danach begonnen hat, verschwindet sie ganz — ein Fehlgriff hinterlässt
 * keinen doppelten Anspruch. Und solange im Betrieb noch gar kein Urlaub
 * genehmigt ist, gilt die Wahl von Anfang an: dann wird eingerichtet, nicht
 * umgestellt.
 *
 * `p_nur_pruefen` sagt vorher, was davon eintritt (`folge`): die Seite nennt
 * es, bevor jemand bestätigt.
 */
create or replace function public.urlaubsjahr_umstellen(
  p_art text, p_tag text default null, p_grundlage text default null, p_vereinbart_am date default null,
  p_nur_pruefen boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := coalesce(app.lesebetrieb(), app.supportbetrieb());
  heute date := (now() at time zone 'Europe/Vienna')::date;
  c public.companies;
  verlauf jsonb;
  letzte jsonb;
  jetzt text;
  begonnen boolean;
  folge text := 'bleibt';
begin
  if betrieb is null or not app.ist_spitze() then
    raise exception 'Das Urlaubsjahr legt die Geschäftsführung fest' using errcode = '42501';
  end if;
  if p_art is null or p_art not in ('fest', 'arbeitsjahr') then
    raise exception 'Bitte angeben, wann das Urlaubsjahr beginnt' using errcode = '22023';
  end if;
  select * into c from public.companies x where x.id = betrieb for update;
  verlauf := c.urlaubsjahr_verlauf;
  letzte := verlauf -> -1;
  jetzt := coalesce(letzte ->> 'art', 'fest');

  if p_art = 'fest' then
    if p_tag is null or p_tag !~ '^\d{2}-\d{2}$' then
      raise exception 'Bitte den Tag angeben, an dem das Urlaubsjahr beginnt' using errcode = '22023';
    end if;
    if p_grundlage is null or p_grundlage not in ('kollektivvertrag', 'betriebsvereinbarung', 'einzelvereinbarung') then
      raise exception 'Bitte angeben, worauf der feste Tag beruht (§ 2 Abs 4 UrlG)' using errcode = '22023';
    end if;
  end if;

  if p_art <> jetzt then
    -- Hat unter der letzten Regel schon jemand ein Urlaubsjahr begonnen?
    begonnen := letzte ->> 'ab' is null or ((letzte ->> 'ab')::date < heute and exists (
      select 1 from public.users u
       where u.company_id = betrieb and u.eintritt is not null
         and case when jetzt = 'arbeitsjahr'
                  then app.arbeitsjahr_beginn(u.eintritt, heute)
                  else app.arbeitsjahr_beginn(('2001-' || c.urlaub_jahresbeginn)::date, heute) end >= (letzte ->> 'ab')::date));
    if not exists (select 1 from public.vacations v where v.company_id = betrieb and v.status = 'Genehmigt' and v.art = 'Urlaub')
       and not exists (select 1 from public.time_entries e where e.company_id = betrieb and e.status = 'Urlaub') then
      folge := 'von_anfang';
      verlauf := case when p_art = 'arbeitsjahr' then '[{"ab": null, "art": "arbeitsjahr"}]'::jsonb else '[]'::jsonb end;
    elsif not begonnen and coalesce(verlauf -> -2 ->> 'art', '') = p_art
       and (p_art = 'arbeitsjahr' or coalesce(verlauf -> -2 ->> 'tag', c.urlaub_jahresbeginn) = p_tag) then
      folge := 'zurueckgenommen';
      verlauf := verlauf - (jsonb_array_length(verlauf) - 1);
      -- Bleibt nur der feste Tag von Anfang an, ist es wieder der Ausgangszustand.
      if jsonb_array_length(verlauf) = 1 and verlauf -> 0 ->> 'art' = 'fest' then
        verlauf := '[]'::jsonb;
      end if;
    else
      folge := 'umgestellt';
      if jsonb_array_length(verlauf) = 0 then
        verlauf := jsonb_build_array(jsonb_build_object('ab', null, 'art', 'fest', 'tag', c.urlaub_jahresbeginn));
      elsif jetzt = 'fest' then
        verlauf := jsonb_set(verlauf, array[(jsonb_array_length(verlauf) - 1)::text, 'tag'], to_jsonb(c.urlaub_jahresbeginn));
      end if;
      verlauf := verlauf || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'ab', heute, 'art', p_art, 'tag', case when p_art = 'fest' then p_tag end)));
    end if;
  end if;

  if p_nur_pruefen then
    return jsonb_build_object('folge', folge, 'verlauf', verlauf);
  end if;

  perform set_config('app.urlaubsjahr_eigen', 'an', true);
  update public.companies x
     set urlaubsjahr_verlauf = verlauf,
         urlaub_jahresbeginn = case when p_art = 'fest' then p_tag else x.urlaub_jahresbeginn end,
         urlaubsjahr_grundlage = case when p_art = 'fest' then p_grundlage end,
         urlaubsjahr_vereinbart_am = case when p_art = 'fest' then p_vereinbart_am end,
         -- Beim Arbeitsjahr gibt es keinen gemeinsamen Tag, bis zu dem alle erinnert werden könnten.
         urlaub_uebertrag = case when p_art = 'arbeitsjahr' then 'verjaehrung' else x.urlaub_uebertrag end,
         urlaub_stichtag = case when p_art = 'arbeitsjahr' then null else x.urlaub_stichtag end
   where x.id = betrieb;
  perform set_config('app.urlaubsjahr_eigen', '', true);
  -- „Urlaubstage pro Jahr“ in der Akte folgt dem laufenden Urlaubsjahr.
  perform app.arbeitszeit_heute_nachziehen();
  return jsonb_build_object('folge', folge, 'verlauf', verlauf);
end;
$$;
revoke all on function public.urlaubsjahr_umstellen(text, text, text, date, boolean) from public, anon;
grant execute on function public.urlaubsjahr_umstellen(text, text, text, date, boolean) to authenticated, service_role;

drop function pg_temp.ersetzen(text, text[]);
