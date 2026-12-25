/*
  BAUSTELLEN IN GROSSEN BETRIEBEN (Durchsicht 23.11.2026, P-3 und L-6)

  Startseite, Planung und jede Baustellenauswahl holten die laufenden
  Baustellen als Liste — höchstens 500, ohne Reihenfolge. Darüber fehlten
  beliebige: „Aktive Baustellen 500“, wo 520 laufen, und „Noch einzuplanen“
  ohne die 501. Zahlen und Auswahl rechnet jetzt die Datenbank über alle, die
  App holt nur, was sie zeigt.
*/

/*
  DIE AUSWAHL IM FORMULAR: laufende Baustellen, die wahrscheinlichsten zuerst.
  Wer im Rahmen von `p_anzahl` nicht vorkommt, ist über die Suche erreichbar —
  deshalb zählt, WELCHE vorne stehen: zuerst die, denen die Person zugeteilt
  ist oder die sie leitet, dann die, auf denen sie in den letzten 90 Tagen
  gebucht hat oder eingeteilt ist, dann die jüngsten.

  `p_fuer`: für wen gebucht wird (das Büro erfasst auch für andere). Die
  Zeitbuchungen einer anderen Person zählen nur beim Büro und der Spitze mit;
  sonst verriete die Reihenfolge, was der Zeilenschutz verbirgt. Beim Support
  nie, auch nicht mit „mitarbeiten“: dort gilt er als Leitung
  (`app.ist_buch_oder_spitze`), die Stunden bleiben ihm verschlossen.
*/
create or replace function public.baustellen_auswahl(p_anzahl integer default 50, p_fuer uuid default null)
returns setof public.projects
language sql
stable
security definer
set search_path = ''
as $$
  with wer as (
    select coalesce((select app.lesebetrieb()), (select app.supportbetrieb())) as betrieb,
           coalesce(p_fuer, (select auth.uid())) as person,
           (select app.lesebetrieb()) is not null
             and (coalesce(p_fuer, (select auth.uid())) = (select auth.uid()) or (select app.ist_buch_oder_spitze())) as mit_zeiten
  ),
  zuletzt as (
    select x.project_number, max(x.tag) as tag
      from (
        select a.project_number, a.date as tag
          from public.assignments a, wer
         where a.company_id = wer.betrieb and a.user_id = wer.person and a.date >= (now() at time zone 'Europe/Vienna')::date - 90
        union all
        select t.project_number, t.date
          from public.time_entries t, wer
         where wer.mit_zeiten and t.company_id = wer.betrieb and t.user_id = wer.person
           and t.date >= (now() at time zone 'Europe/Vienna')::date - 90 and t.project_number is not null
      ) x
     group by x.project_number
  )
  select p.*
    from wer
    join public.projects p on p.company_id = wer.betrieb
    left join zuletzt z on z.project_number = p.project_number
   where p.status in ('Aktiv', 'Pausiert')
   order by coalesce(wer.person = any (p.assigned_employees) or wer.person = any (p.project_managers), false) desc,
            z.tag desc nulls last,
            p.created_at desc, p.id
   limit least(greatest(coalesce(p_anzahl, 50), 1), 500)
$$;
revoke all on function public.baustellen_auswahl(integer, uuid) from public, anon;
grant execute on function public.baustellen_auswahl(integer, uuid) to authenticated, service_role;

comment on function public.baustellen_auswahl(integer, uuid) is
  'Laufende Baustellen für ein Auswahlfeld: zugeteilte, zuletzt gebuchte, jüngste — höchstens p_anzahl (L-6).';

/*
  „NOCH EINZUPLANEN“: aktive Baustellen ohne einen einzigen Einsatz im
  Zeitraum — Zahl über alle, gezeigt die ersten. Pausierte sind kein
  Versäumnis (B7, E85). Die Suche verlangt jedes Wort irgendwo in Kunde, Nummer
  oder Kurzbezeichnung, wie die Ablage bisher (`ablageTreffer`).
*/
create or replace function public.baustellen_ohne_einsatz_zeitraum(
  p_von date, p_bis date, p_suche text default '', p_anzahl integer default 20
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  betrieb text := coalesce(app.lesebetrieb(), app.supportbetrieb());
  woerter text[] := array(
    select w from regexp_split_to_table(lower(btrim(coalesce(p_suche, ''))), '\s+') w where w <> '');
  ergebnis jsonb;
begin
  if betrieb is null then
    raise exception 'Kein Zugriff auf die Baustellen dieses Betriebs' using errcode = '42501';
  end if;
  if p_von is null or p_bis is null or p_bis < p_von then
    raise exception 'Unbekannter Zeitraum für die Planung' using errcode = '22023';
  end if;
  with offen as (
    select p.id, p.company_id, p.project_number, p.customer_name, p.bezeichnung, p.status
      from public.projects p
     where p.company_id = betrieb and p.status = 'Aktiv'
       and not exists (select 1 from public.assignments a
                        where a.company_id = betrieb and a.project_number = p.project_number
                          and a.date between p_von and p_bis)
  ),
  treffer as (
    select o.* from offen o
     where not exists (
       select 1 from unnest(woerter) w
        where strpos(lower(concat_ws(' ', o.customer_name, o.project_number, o.bezeichnung)), w) = 0)
  )
  select jsonb_build_object(
    'gesamt', (select count(*) from offen),
    'treffer', (select count(*) from treffer),
    'zeilen', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.customer_name collate "de-x-icu", x.project_number)
        from (select t.* from treffer t
               order by t.customer_name collate "de-x-icu", t.project_number
               limit least(greatest(coalesce(p_anzahl, 20), 0), 1000)) x), '[]'::jsonb)
  ) into ergebnis;
  return ergebnis;
end;
$$;
revoke all on function public.baustellen_ohne_einsatz_zeitraum(date, date, text, integer) from public, anon;
grant execute on function public.baustellen_ohne_einsatz_zeitraum(date, date, text, integer) to authenticated, service_role;

comment on function public.baustellen_ohne_einsatz_zeitraum(date, date, text, integer) is
  'Aktive Baustellen ohne Einsatz im Zeitraum: Zahl über alle, die ersten nach Kunde, mit Suche (P-3).';

/*
  DIE BAUSTELLENZAHLEN DER STARTSEITE. „Aktiv“, „Ende überschritten“ und „ohne
  Projektleiter“ nach denselben Bedingungen wie die Filter der Baustellenliste
  (`baustellen_liste`) — die Startseite führt dorthin. Je Abschnitt die Zahl
  und die ersten, in der Reihenfolge der Startseite.
*/
create or replace function public.startseite_baustellen(p_heute date, p_je integer default 3)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  betrieb text := coalesce(app.lesebetrieb(), app.supportbetrieb());
  je integer := least(greatest(coalesce(p_je, 3), 0), 50);
  ergebnis jsonb;
begin
  if betrieb is null then
    raise exception 'Kein Zugriff auf die Baustellen dieses Betriebs' using errcode = '42501';
  end if;
  if p_heute is null then
    raise exception 'Der Tag fehlt' using errcode = '22023';
  end if;
  with aktiv as (
    select p.* from public.projects p where p.company_id = betrieb and p.status = 'Aktiv'
  ),
  ende as (select a.* from aktiv a where a.end_date < p_heute),
  ohne as (select a.* from aktiv a where coalesce(cardinality(a.project_managers), 0) = 0)
  select jsonb_build_object(
    'aktiv', (select count(*) from aktiv),
    'ende', jsonb_build_object(
      'anzahl', (select count(*) from ende),
      'zeilen', coalesce((select jsonb_agg(to_jsonb(x) order by x.end_date, x.project_number)
                            from (select e.* from ende e order by e.end_date, e.project_number limit je) x), '[]'::jsonb)),
    'ohne_leitung', jsonb_build_object(
      'anzahl', (select count(*) from ohne),
      'zeilen', coalesce((select jsonb_agg(to_jsonb(x) order by x.project_number)
                            from (select o.* from ohne o order by o.project_number limit je) x), '[]'::jsonb))
  ) into ergebnis;
  return ergebnis;
end;
$$;
revoke all on function public.startseite_baustellen(date, integer) from public, anon;
grant execute on function public.startseite_baustellen(date, integer) to authenticated, service_role;

comment on function public.startseite_baustellen(date, integer) is
  'Startseite der Leitung: aktive Baustellen, Ende überschritten, ohne Projektleiter — Zahl und die ersten (P-3).';

/*
  „AM BUDGETLIMIT“ DER STARTSEITE zählt aktive UND pausierte Baustellen
  (Entscheidung E-F18: bleibt, wie es ist). `baustellen_budget_lage` der
  Baustellenliste zählt nur aktive und bleibt unverändert; gerechnet wird
  hier wie dort, aus `baustellen_stunden` — die auch die Rechte prüft.
*/
create or replace function public.startseite_budget(p_ab integer default 90, p_je integer default 3)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  nummern text[];
  ergebnis jsonb;
begin
  if not (app.betriebsmitglied(betrieb) and (app.ist_fuehrung() or app.ist_buch_oder_spitze())) then
    raise exception 'Die Stunden der Baustellen sieht nur die Leitung' using errcode = '42501';
  end if;
  select coalesce(array_agg(p.project_number), '{}') into nummern
    from public.projects p
   where p.company_id = betrieb and p.status in ('Aktiv', 'Pausiert') and p.estimated_hours > 0;

  with fach as (
    select s.projekt, sum(s.minuten) as minuten
      from public.baustellen_stunden(nummern) s
     where s.art = 'fach'
     group by s.projekt
  ),
  stand as (
    select p.project_number, p.customer_name, p.bezeichnung, p.estimated_hours,
           coalesce(f.minuten, 0) as minuten,
           round((coalesce(f.minuten, 0)::numeric / 60) / p.estimated_hours * 100) as pct
      from public.projects p
      left join fach f on f.projekt = regexp_replace(btrim(p.project_number), '^PR-', '', 'i')
     where p.company_id = betrieb and p.status in ('Aktiv', 'Pausiert') and p.estimated_hours > 0
  )
  select jsonb_build_object(
    'ueber', (select count(*) from stand where pct > 100),
    'nah', (select count(*) from stand where pct >= p_ab and pct <= 100),
    'zeilen', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.pct desc, x.project_number)
        from (select s.* from stand s where s.pct >= p_ab
               order by s.pct desc, s.project_number
               limit least(greatest(coalesce(p_je, 3), 0), 50)) x), '[]'::jsonb)
  ) into ergebnis;
  return ergebnis;
end;
$$;
revoke all on function public.startseite_budget(integer, integer) from public, anon;
grant execute on function public.startseite_budget(integer, integer) to authenticated, service_role;

comment on function public.startseite_budget(integer, integer) is
  'Startseite der Leitung: aktive und pausierte Baustellen über und nahe dem Stundenbudget — Zahl und die ersten (P-3, E-F18).';
