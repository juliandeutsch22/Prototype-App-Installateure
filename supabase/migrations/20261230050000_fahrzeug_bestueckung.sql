/*
  E-B16 (Durchsicht 23.11.2026, Paket 25): FAHRZEUG AUFFÜLLEN.

  Der Sollbestand am Artikel gilt für die Bestellung und gegen das
  Hauptlager — das bleibt. Was in einem Fahrzeug liegen soll, stand nirgends.

  Hier steht es: je Fahrzeug und Artikel eine Menge. Daraus rechnet
  `bestueckung_lage`, was fehlt und was davon im Hauptlager frei ist. Gebucht
  wird mit der Umlagerung, die es schon gibt (`umlagern`) — mit denselben
  Prüfungen, derselben Rückfrage bei Zugesagtem und zwei Bewegungen.
*/
create table if not exists public.fahrzeug_bestueckung (
  id uuid primary key default gen_random_uuid(),
  company_id text not null references public.companies(id),
  lagerort_id uuid not null references public.lagerorte(id) on delete cascade,
  material_id uuid not null references public.materials(id) on delete cascade,
  soll numeric(12,3) not null check (soll > 0),
  geaendert_am timestamptz not null default now(),
  constraint fahrzeug_bestueckung_einmal unique (lagerort_id, material_id)
);
create index if not exists fahrzeug_bestueckung_betrieb on public.fahrzeug_bestueckung (company_id);
create index if not exists fahrzeug_bestueckung_artikel on public.fahrzeug_bestueckung (material_id);
comment on table public.fahrzeug_bestueckung is
  'Was in einem Fahrzeug liegen soll (E-B16) — geschrieben nur über bestueckung_setzen und bestueckung_uebernehmen.';

alter table public.fahrzeug_bestueckung enable row level security;
revoke all on public.fahrzeug_bestueckung from public, anon, authenticated;
grant select on public.fahrzeug_bestueckung to authenticated;
grant all on public.fahrzeug_bestueckung to service_role;
-- Lesen wie der Bestand im Fahrzeug (`lagerbestaende`).
drop policy if exists fahrzeug_bestueckung_lesen on public.fahrzeug_bestueckung;
create policy fahrzeug_bestueckung_lesen on public.fahrzeug_bestueckung for select to authenticated
  using (company_id = (select app.lesebetrieb()) or company_id = (select app.supportbetrieb()));

drop trigger if exists fahrzeug_bestueckung_kein_support_schreiben on public.fahrzeug_bestueckung;
create trigger fahrzeug_bestueckung_kein_support_schreiben before insert or update or delete on public.fahrzeug_bestueckung
  for each row execute function app.support_schreibt_nicht();
drop trigger if exists fahrzeug_bestueckung_betrieb_fest on public.fahrzeug_bestueckung;
create trigger fahrzeug_bestueckung_betrieb_fest before update on public.fahrzeug_bestueckung
  for each row execute function app.betrieb_unveraenderlich();

/** Wer die Bestückung pflegt, und an welchem Ort: Verwaltung oder Leitung, ein Fahrzeug in Betrieb. */
create or replace function app.bestueckung_ort(p_ort uuid)
returns public.lagerorte
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  betrieb text := app.arbeitsbetrieb();
  ort public.lagerorte;
begin
  if betrieb is null or not app.betriebsmitglied(betrieb)
     or not (app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung()) then
    raise exception 'Die Sollbestückung legt die Verwaltung oder die Leitung fest' using errcode = '42501';
  end if;
  perform app.lagerort_wahl_pruefen(betrieb);
  select * into ort from public.lagerorte o where o.id = p_ort and o.company_id = betrieb;
  if ort.id is null then
    raise exception 'Diesen Lagerort gibt es in diesem Betrieb nicht' using errcode = 'P0002';
  end if;
  if ort.art <> 'fahrzeug' then
    raise exception 'Eine Sollbestückung hat nur ein Fahrzeug' using errcode = '22023';
  end if;
  if not ort.aktiv then
    raise exception 'Der Lagerort „%“ ist stillgelegt', ort.bezeichnung using errcode = '55000';
  end if;
  return ort;
end;
$$;
revoke all on function app.bestueckung_ort(uuid) from public, anon, authenticated;

/** Eine Menge festlegen — leer oder null nimmt den Artikel aus der Bestückung. */
create or replace function public.bestueckung_setzen(p_ort uuid, p_material uuid, p_soll numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ort public.lagerorte := app.bestueckung_ort(p_ort);
  artikel public.materials;
begin
  select * into artikel from public.materials m where m.id = p_material and m.company_id = ort.company_id;
  if artikel.id is null then
    raise exception 'Diesen Artikel gibt es nicht' using errcode = 'P0002';
  end if;
  if coalesce(p_soll, 0) = 0 then
    delete from public.fahrzeug_bestueckung b where b.lagerort_id = ort.id and b.material_id = artikel.id;
    return;
  end if;
  if app.menge_fehler(p_soll, artikel.unit) is not null then
    raise exception '%', app.menge_fehler(p_soll, artikel.unit) using errcode = '23514';
  end if;
  insert into public.fahrzeug_bestueckung (company_id, lagerort_id, material_id, soll)
  values (ort.company_id, ort.id, artikel.id, p_soll)
  on conflict (lagerort_id, material_id) do update set soll = excluded.soll, geaendert_am = now();
end;
$$;
revoke all on function public.bestueckung_setzen(uuid, uuid, numeric) from public, anon;
grant execute on function public.bestueckung_setzen(uuid, uuid, numeric) to authenticated, service_role;

/*
  ÜBERNEHMEN, damit niemand vierzig Zeilen je Fahrzeug tippt: die Bestückung
  eines anderen Fahrzeugs — oder, mit demselben Ort, was gerade darin liegt.
  Was schon festgelegt ist, bleibt.
*/
create or replace function public.bestueckung_uebernehmen(p_ort uuid, p_von uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  ort public.lagerorte := app.bestueckung_ort(p_ort);
  neu integer;
begin
  if not exists (select 1 from public.lagerorte o where o.id = p_von and o.company_id = ort.company_id and o.art = 'fahrzeug') then
    raise exception 'Dieses Fahrzeug gibt es in diesem Betrieb nicht' using errcode = 'P0002';
  end if;
  insert into public.fahrzeug_bestueckung (company_id, lagerort_id, material_id, soll)
  select ort.company_id, ort.id, q.material_id, q.menge
    from (
      select b.material_id, b.menge from public.lagerbestaende b where p_von = p_ort and b.lagerort_id = p_ort and b.menge > 0
      union all
      select s.material_id, s.soll from public.fahrzeug_bestueckung s where p_von <> p_ort and s.lagerort_id = p_von
    ) q
  on conflict (lagerort_id, material_id) do nothing;
  get diagnostics neu = row_count;
  return neu;
end;
$$;
revoke all on function public.bestueckung_uebernehmen(uuid, uuid) from public, anon;
grant execute on function public.bestueckung_uebernehmen(uuid, uuid) to authenticated, service_role;

/*
  WAS FEHLT: je Artikel der Bestückung Soll, was im Fahrzeug liegt, der
  Bestand im Hauptlager (den `umlagern` als erwarteten Stand verlangt) und
  was davon frei ist — dieselbe Rechnung wie dort (`app.lager_zugesagt`).
*/
create or replace function public.bestueckung_lage(p_ort uuid)
returns table (material_id uuid, name text, artikelnummer text, einheit text, soll numeric, ist numeric, bestand numeric, frei numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.name, m.article_number, coalesce(nullif(btrim(m.unit), ''), 'Stk'), b.soll,
         coalesce((select l.menge from public.lagerbestaende l where l.lagerort_id = b.lagerort_id and l.material_id = m.id), 0),
         coalesce(m.stock, 0),
         greatest(coalesce(m.stock, 0) - app.lager_zugesagt(m.id, '00000000-0000-0000-0000-000000000000'::uuid), 0)
    from public.fahrzeug_bestueckung b
    join public.materials m on m.id = b.material_id
   where b.lagerort_id = p_ort
     and (b.company_id = app.lesebetrieb() or b.company_id = app.supportbetrieb())
   order by lower(m.name), m.id
$$;
revoke all on function public.bestueckung_lage(uuid) from public, anon;
grant execute on function public.bestueckung_lage(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
