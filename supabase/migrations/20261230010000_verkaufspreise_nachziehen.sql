-- Verkaufspreise folgen dem Einkauf — auf Vorschlag, nie von selbst
-- (Durchsicht 23.11.2026, M-5).
--
-- Ein Preisupdate des Großhändlers erneuert den Einkaufspreis; der
-- Verkaufspreis blieb stehen, auch wenn er nur „Einkauf plus Aufschlag“ war.
-- Nachgezogen werden darf aber nicht jeder: ein von Hand gesetzter Preis ist die
-- Kalkulation des Betriebs. Das unterscheidet der Merker am Artikel —
-- „kalkuliert“ (aus Einkauf und Aufschlag gerechnet) oder „fest“.
--
-- ALTDATEN GELTEN ALS FEST: aus einem gespeicherten Preis lässt sich nicht
-- ablesen, ob ihn die App gerechnet oder ein Mensch gesetzt hat. Umgeschrieben
-- wird nichts; wer einen festen Preis nachziehen will, wählt ihn ausdrücklich.

alter table public.materials add column if not exists verkaufspreis_kalkuliert boolean not null default false;
comment on column public.materials.verkaufspreis_kalkuliert is
  'M-5: der Verkaufspreis ist aus Einkauf und Aufschlag gerechnet und darf auf Vorschlag folgen. Falsch: von Hand gesetzt (fest).';

/*
  DEN MERKER SETZT NUR DIE RECHNUNG. Ein direktes Schreiben des Preises — die
  Katalogbearbeitung, auch die einer älteren App, die den Merker nicht kennt —
  macht ihn fest. Der Dienst (Sicherung, Rücklauf) bringt den Merker mit.
*/
create or replace function app.verkaufspreis_merker()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('app.preis_kalkuliert', true), '') = 'ja' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if not app.ist_dienst() then
      new.verkaufspreis_kalkuliert := false;
    end if;
    return new;
  end if;
  if app.ist_dienst() and new.verkaufspreis_kalkuliert is distinct from old.verkaufspreis_kalkuliert then
    return new;
  end if;
  new.verkaufspreis_kalkuliert := old.verkaufspreis_kalkuliert
    and new.verkaufspreis is not distinct from old.verkaufspreis;
  return new;
end;
$$;
revoke all on function app.verkaufspreis_merker() from public, anon;

drop trigger if exists materials_verkaufspreis_merker on public.materials;
create trigger materials_verkaufspreis_merker
  before insert or update of verkaufspreis, verkaufspreis_kalkuliert on public.materials
  for each row execute function app.verkaufspreis_merker();

-- „Verkaufspreise vorschlagen“ (M31) setzt wie bisher nur, wo keiner steht — und merkt sich, dass gerechnet wurde.
do $migration$
declare
  quelle text := replace(pg_get_functiondef('public.verkaufspreise_vorschlagen()'::regprocedure), E'\r', '');
  stelle text[];
begin
  if position('verkaufspreis_kalkuliert' in quelle) > 0 then
    return;
  end if;
  foreach stelle slice 1 in array array[
    [E'  update public.materials m\n     set verkaufspreis = round(e.einkaufspreis * (1 + app.aufschlag_fuer(saetze, m.warengruppe) / 100), 2)\n',
     E'  perform set_config(''app.preis_kalkuliert'', ''ja'', true);\n  update public.materials m\n     set verkaufspreis = round(e.einkaufspreis * (1 + app.aufschlag_fuer(saetze, m.warengruppe) / 100), 2),\n         verkaufspreis_kalkuliert = true\n'],
    [E'  get diagnostics gesetzt = row_count;\n',
     E'  get diagnostics gesetzt = row_count;\n  perform set_config(''app.preis_kalkuliert'', '''', true);\n']
  ] loop
    if position(stelle[1] in quelle) = 0 then
      raise exception 'verkaufspreise_vorschlagen: Endstand anders als erwartet (%)', stelle[1];
    end if;
    quelle := replace(quelle, stelle[1], stelle[2]);
  end loop;
  execute quelle;
end
$migration$;

/*
  WELCHE PREISE NICHT ZUM EINKAUF PASSEN — eine Regel für Vorschau und
  Ausführung. Dieselbe Rechnung und Rundung wie `verkaufspreise_vorschlagen`.

  `einheit_weicht`: der Großhändler liefert in einer anderen Einheit, als der
  Artikel hier zählt, und keiner in derselben (M-3). Dann ist nicht sicher,
  worauf sich der Einkaufspreis bezieht; solche Artikel werden genannt, nicht
  nachgezogen.
*/
create or replace function app.verkaufspreis_abweichungen(p_betrieb text)
returns table (id uuid, name text, artikelnummer text, einheit text, alt numeric, neu numeric, kalkuliert boolean, einheit_weicht boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.name, m.article_number, m.unit, m.verkaufspreis, r.neu, m.verkaufspreis_kalkuliert,
         nullif(btrim(coalesce(m.unit, '')), '') is not null
         and exists (select 1 from public.lieferantenartikel a
                      where a.material_id = m.id and not a.ausgelaufen
                        and app.einheit_norm(a.einheit) is distinct from app.einheit_norm(m.unit)
                        and app.einheit_norm(a.einheit) is not null)
         and not exists (select 1 from public.lieferantenartikel a
                          where a.material_id = m.id and not a.ausgelaufen
                            and (app.einheit_norm(a.einheit) is null
                                 or app.einheit_norm(a.einheit) = app.einheit_norm(m.unit)))
    from public.companies c
    join public.materials m on m.company_id = c.id
    join public.material_einkaufspreise e on e.material_id = m.id
    cross join lateral (
      select round(e.einkaufspreis * (1 + app.aufschlag_fuer(c.rates, m.warengruppe) / 100), 2) as neu
    ) r
   where c.id = p_betrieb
     and not m.ausgelaufen
     and m.verkaufspreis > 0
     and e.einkaufspreis > 0
     and r.neu > 0
     and r.neu <> m.verkaufspreis
$$;
revoke all on function app.verkaufspreis_abweichungen(text) from public, anon, authenticated;

create or replace function app.darf_verkaufspreise_nachziehen(p_betrieb text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_betrieb is not null and app.betriebsmitglied(p_betrieb)
         and (app.ist_spitze() or app.darf_katalog_einspielen())
$$;
revoke all on function app.darf_verkaufspreise_nachziehen(text) from public, anon, authenticated;

/*
  DIE VORSCHAU: wie viele, von wie viel bis wie viel Prozent, dazu die Artikel
  seitenweise, größte Änderung zuerst. `stand` ist, was eine Bestätigung
  bestätigt: ändert sich dazwischen ein Preis oder der Aufschlag, passt er nicht mehr.
*/
create or replace function public.verkaufspreise_abweichend(
  p_feste boolean default false, p_von integer default 0, p_anzahl integer default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  ergebnis jsonb;
begin
  if app.darf_verkaufspreise_nachziehen(betrieb) is not true then
    raise exception 'Verkaufspreise zieht nach, wer die Einkaufspreise sieht — die Geschäftsführung oder wer den Katalog einspielt'
      using errcode = '42501';
  end if;
  with alle as materialized (
    select a.*, round((a.neu - a.alt) * 100 / a.alt, 1) as prozent from app.verkaufspreis_abweichungen(betrieb) a
  ), dran as (
    select * from alle a where a.kalkuliert is distinct from coalesce(p_feste, false) and not a.einheit_weicht
  ), seite as (
    select * from dran d order by abs(d.prozent) desc, d.name, d.id
     offset greatest(coalesce(p_von, 0), 0) limit least(greatest(coalesce(p_anzahl, 20), 1), 200)
  )
  select jsonb_build_object(
    'gesamt', (select count(*) from dran),
    'vonProzent', (select min(d.prozent) from dran d),
    'bisProzent', (select max(d.prozent) from dran d),
    'stand', (select md5(coalesce(string_agg(d.id::text || ':' || d.neu::text, ',' order by d.id), '')) from dran d),
    'feste', (select count(*) from alle a where not a.kalkuliert and not a.einheit_weicht),
    'einheitWeicht', (select count(*) from alle a where a.kalkuliert and a.einheit_weicht),
    'zeilen', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'artikelnummer', s.artikelnummer, 'einheit', s.einheit,
        'alt', s.alt, 'neu', s.neu, 'prozent', s.prozent) order by abs(s.prozent) desc, s.name, s.id) from seite s), '[]'::jsonb))
    into ergebnis;
  return ergebnis;
end;
$$;
revoke all on function public.verkaufspreise_abweichend(boolean, integer, integer) from public, anon;
grant execute on function public.verkaufspreise_abweichend(boolean, integer, integer) to authenticated, service_role;

/*
  DAS NACHZIEHEN nach der Bestätigung. Ohne `p_ids` alle kalkulierten — genau
  die der Vorschau (`p_stand`). Mit `p_ids` nur diese, auch feste: das ist die
  ausdrückliche Wahl; danach folgen sie dem Einkauf und gelten als kalkuliert.
*/
create or replace function public.verkaufspreise_nachziehen(p_stand text default null, p_ids uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  gesetzt integer := 0;
  stand text;
begin
  if app.darf_verkaufspreise_nachziehen(betrieb) is not true then
    raise exception 'Verkaufspreise zieht nach, wer die Einkaufspreise sieht — die Geschäftsführung oder wer den Katalog einspielt'
      using errcode = '42501';
  end if;
  if p_ids is null then
    select md5(coalesce(string_agg(a.id::text || ':' || a.neu::text, ',' order by a.id), '')) into stand
      from app.verkaufspreis_abweichungen(betrieb) a where a.kalkuliert and not a.einheit_weicht;
    if p_stand is distinct from stand then
      return jsonb_build_object('ergebnis', 'veraltet', 'gesetzt', 0);
    end if;
  end if;
  perform set_config('app.preis_kalkuliert', 'ja', true);
  update public.materials m
     set verkaufspreis = a.neu, verkaufspreis_kalkuliert = true
    from app.verkaufspreis_abweichungen(betrieb) a
   where m.id = a.id and m.company_id = betrieb and not a.einheit_weicht
     and (case when p_ids is null then a.kalkuliert else a.id = any (p_ids) end);
  get diagnostics gesetzt = row_count;
  perform set_config('app.preis_kalkuliert', '', true);
  return jsonb_build_object('ergebnis', 'gesetzt', 'gesetzt', gesetzt);
end;
$$;
revoke all on function public.verkaufspreise_nachziehen(text, uuid[]) from public, anon;
grant execute on function public.verkaufspreise_nachziehen(text, uuid[]) to authenticated, service_role;

notify pgrst, 'reload schema';
