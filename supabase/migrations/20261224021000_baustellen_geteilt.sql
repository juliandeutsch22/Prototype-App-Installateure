/*
  DIE BAUSTELLENLISTE TEILT DIE AKTIVEN ÜBER ALLE (V11, 24.12.2026).

  Die Liste zeigt zuerst, was jemanden braucht: aktive Baustellen ohne
  Projektleitung, mit überschrittenem Ende oder ab `p_teilen_ab` % des
  Budgets. Im Browser ließe sich das nur für die geladenen 20 sagen — bei 45
  aktiven stünde eine Baustelle über Budget auf der dritten Seite unter
  niemandes Augen. Deshalb teilt die Datenbank: „Aktiv“ kommt als zwei Gruppen
  (`teil` = `braucht`, dann `plan`), jede mit ihrer Zahl über alle und ihrer
  eigenen Seite (`p_anzahl`: `Aktiv:braucht`, `Aktiv:plan`).

  Der Budgetstand ist `baustellen_budget_lage`, nicht noch einmal gerechnet;
  sehen darf ihn nur die Leitung. Für alle anderen — auch den Support — bleibt
  es bei einer Gruppe, ebenso ohne `p_teilen_ab`: so rufen ältere Fassungen
  der App weiter auf und bekommen dieselbe Antwort wie bisher.

  Neu angelegt statt ersetzt, weil ein Parameter dazukommt; Rechte wie vorher.
  Der Betrieb steht wie seit 20261130012000 (Einblick des Supports).
*/
drop function public.baustellen_liste(date, text, text, text[], boolean, text, jsonb);

create function public.baustellen_liste(
  p_heute date,
  p_status text default 'offen',
  p_filter text default null,
  p_nummern text[] default null,
  p_meine boolean default false,
  p_begriff text default '',
  p_anzahl jsonb default '{}',
  p_teilen_ab integer default null
)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  betrieb text := coalesce(app.betrieb(), app.supportbetrieb());
  ich uuid := (select auth.uid());
  begriff text := lower(btrim(coalesce(p_begriff, '')));
  -- Die aktiven Baustellen ab `p_teilen_ab` % ihres Budgets; `null`: nicht teilen.
  eng text[];
  ergebnis jsonb;
begin
  if betrieb is null or not app.darf(betrieb) then
    raise exception 'Kein Zugriff auf die Baustellen dieses Betriebs' using errcode = '42501';
  end if;
  if p_heute is null or p_status not in ('offen', 'archiv', 'alle')
     or (p_filter is not null and p_filter not in ('aktiv', 'ohne-leitung', 'ende-ueberschritten', 'budget', 'ohne-einsatz')) then
    raise exception 'Unbekannte Angabe für die Baustellenliste' using errcode = '22023';
  end if;

  -- Ohne Budgetstand hieße „Läuft nach Plan“ mehr, als bekannt ist: wer ihn nicht sehen darf, bekommt eine Gruppe.
  if p_teilen_ab is not null and coalesce(app.betriebsmitglied(app.betrieb()) and (app.ist_fuehrung() or app.ist_buch_oder_spitze()), false) then
    select coalesce(array_agg(n), '{}') into eng
      from jsonb_array_elements_text(public.baustellen_budget_lage(p_teilen_ab) -> 'nummern') n;
  end if;

  with alle as (
    select p.* from public.projects p where p.company_id = betrieb
  ),
  treffer as (
    select a.*,
           coalesce(nullif(a.status, ''), 'Ohne Status') as gruppe_status,
           case when eng is null or a.status is distinct from 'Aktiv' then null
                when coalesce(cardinality(a.project_managers), 0) = 0
                     or (a.end_date is not null and a.end_date < p_heute)
                     or a.project_number = any (eng) then 'braucht'
                else 'plan' end as gruppe_teil
      from alle a
     where case p_filter
             when 'aktiv' then a.status = 'Aktiv'
             when 'ohne-leitung' then a.status = 'Aktiv' and coalesce(cardinality(a.project_managers), 0) = 0
             when 'ende-ueberschritten' then a.status = 'Aktiv' and a.end_date is not null and a.end_date < p_heute
             when 'budget' then a.project_number = any (coalesce(p_nummern, '{}'))
             when 'ohne-einsatz' then a.project_number = any (coalesce(p_nummern, '{}'))
             else true
           end
       and (not coalesce(p_meine, false) or ich = any (coalesce(a.project_managers, '{}')) or ich = any (coalesce(a.assigned_employees, '{}')))
       and case p_status
             when 'archiv' then a.status = 'Abgeschlossen'
             when 'offen' then a.status is distinct from 'Abgeschlossen'
             else true
           end
       and (begriff = ''
            or strpos(lower(coalesce(a.customer_name, '')), begriff) > 0
            or strpos(lower(coalesce(a.bezeichnung, '')), begriff) > 0
            or strpos(lower(coalesce(a.project_number, '')), begriff) > 0
            or strpos(lower(coalesce(a.address, '')), begriff) > 0)
  ),
  gruppen as (
    select g.status, g.teil,
           case g.status when 'Aktiv' then 0 when 'Pausiert' then 1 when 'Abgeschlossen' then 2 else 3 end as rang,
           count(*) as anzahl
      from (select t.gruppe_status as status, t.gruppe_teil as teil from treffer t) g
     group by g.status, g.teil
  )
  select jsonb_build_object(
    'gruppen', coalesce((
      select jsonb_agg(jsonb_build_object(
               'status', g.status,
               'teil', g.teil,
               'anzahl', g.anzahl,
               'zeilen', coalesce((
                 select jsonb_agg(to_jsonb(x) - 'gruppe_status' - 'gruppe_teil' order by x.created_at desc nulls last, x.id)
                   from (select t.* from treffer t
                          where t.gruppe_status = g.status and t.gruppe_teil is not distinct from g.teil
                          order by t.created_at desc nulls last, t.id
                          limit greatest(coalesce((p_anzahl ->> (g.status || coalesce(':' || g.teil, '')))::integer, 20), 0)) x), '[]'::jsonb))
             order by g.rang, g.status collate "de-x-icu", g.teil nulls first)
        from gruppen g), '[]'::jsonb),
    'aktiv', (select count(*) from alle a where a.status = 'Aktiv'),
    'ende', (select count(*) from alle a where a.status = 'Aktiv' and a.end_date is not null and a.end_date < p_heute),
    'gesamt', (select count(*) from alle),
    -- Für den Vorschlag der nächsten Nummer: die Nummern der 300 jüngsten, wie bisher die Live-Liste.
    'neueste_nummern', coalesce((select jsonb_agg(x.project_number) from (
      select a.project_number from alle a order by a.created_at desc nulls last, a.id limit 300) x), '[]'::jsonb)
  ) into ergebnis;
  return ergebnis;
end;
$$;

revoke all on function public.baustellen_liste(date, text, text, text[], boolean, text, jsonb, integer) from public, anon;
grant execute on function public.baustellen_liste(date, text, text, text[], boolean, text, jsonb, integer) to authenticated;
