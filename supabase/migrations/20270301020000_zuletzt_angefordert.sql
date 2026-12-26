/*
  „ZULETZT ANGEFORDERT“ ÜBER ALLE EIGENEN ANFORDERUNGEN (Grenze 44, C5/E89)

  Die fünf Artikel über dem Katalog kamen aus den hundert jüngsten eigenen
  Anforderungen, die „Meine Anforderungen“ ohnehin lädt. Wer viel anfordert,
  bekam auf einer älteren Baustelle deshalb nicht deren Artikel, sondern die
  der letzten vier Wochen. Die Regel ist dieselbe wie bisher
  (`zuletztAngefordert`), nur über alle:

  - nur Anforderungen von Katalogartikeln, je Artikel die jüngste;
  - mit Baustelle, die je etwas bekam, deren Artikel — sonst die der letzten
    `p_tage` Tage.
*/
create or replace function public.zuletzt_angefordert(
  p_projekt text default '', p_tage integer default 28, p_anzahl integer default 5
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with eigene as (
    select o.material_id, o.quantity, o.created_at, o.id, o.project_number
      from public.material_orders o
     where o.company_id = (select app.lesebetrieb())
       and o.user_id = (select auth.uid())
       and o.transaction_type = 'order'
       and o.material_id is not null
  ),
  fuer as (
    select coalesce(p_projekt, '') <> ''
           and exists (select 1 from eigene e where e.project_number = p_projekt) as baustelle
  ),
  je_artikel as (
    select distinct on (e.material_id) e.material_id, e.quantity as menge, e.created_at as am, e.id
      from eigene e, fuer
     where case when fuer.baustelle then e.project_number = p_projekt
                else e.created_at >= now() - make_interval(days => coalesce(p_tage, 28)) end
     order by e.material_id, e.created_at desc, e.id
  )
  select jsonb_build_object(
    'fuer_baustelle', (select baustelle from fuer),
    'artikel', coalesce((
      select jsonb_agg(jsonb_build_object('material_id', x.material_id, 'menge', x.menge, 'am', x.am) order by x.am desc, x.id)
        from (select j.* from je_artikel j order by j.am desc, j.id
               limit least(greatest(coalesce(p_anzahl, 5), 0), 50)) x), '[]'::jsonb))
$$;
revoke all on function public.zuletzt_angefordert(text, integer, integer) from public, anon;
grant execute on function public.zuletzt_angefordert(text, integer, integer) to authenticated, service_role;

comment on function public.zuletzt_angefordert(text, integer, integer) is
  'Die zuletzt selbst angeforderten Katalogartikel: der Baustelle, sonst der letzten p_tage Tage (Grenze 44).';
