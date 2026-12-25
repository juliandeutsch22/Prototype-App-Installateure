/*
  RÜCKGABE NACH DER RECHNUNG BLEIBT SICHTBAR (Durchsicht 23.11.2026, G-10 Teil 1).

  WAS WAR: Bringt der Monteur Ware zurück, die der Kunde schon bezahlt, sagte
  es nur die Vorschau der nächsten Rechnung derselben Baustelle. Nach der
  Schlussrechnung gibt es keine nächste — die Buchhaltung erfuhr nie davon.

  JETZT eine Liste: angenommene Rückgaben, deren Artikel auf einer Rechnung
  der Baustelle steht, mit der Menge, die zu viel verrechnet ist — bis jemand
  vermerkt, wie es geklärt wurde.

  GERECHNET, NICHT GESPEICHERT (wie die Mahnkosten, G-8): so stehen auch die
  alten Fälle da, ohne den Bestand umzuschreiben, und die Zeile verschwindet
  von selbst, wenn die Rechnung storniert und richtig neu ausgestellt ist.
  Steht die Ware auch auf der neuen, bleibt sie.

  WIE GERECHNET WIRD, je Baustelle und Artikel:
    zu viel = verrechnet − (ausgegeben − zurückgegeben), höchstens die Rückgabe.
  „Verrechnet“ sind die Zeilen der gültigen Rechnungen. Nicht jede Rückgabe ist
  also ein Fall: Was ausgegeben, aber nie verrechnet war, mindert zuerst.
  Der Artikel ist die Katalogkennung, sonst der Name — wie im Vorschlag der
  Rechnung. Stehen Rechnung und Lager in verschiedenen Einheiten, lässt sich
  die Menge nicht vergleichen; dann zählt die ganze Rückgabe.
*/
create table if not exists public.rueckgaben_geklaert (
  retoure_id uuid primary key references public.material_orders (id) on delete cascade,
  company_id text not null references public.companies (id),
  invoice_id uuid not null references public.invoices (id) on delete cascade,
  menge numeric(12,3) not null,
  vermerk text not null,
  geklaert_am timestamptz not null default now(),
  geklaert_von uuid,
  geklaert_von_name text,
  constraint rueckgaben_geklaert_vermerk check (btrim(vermerk) <> '')
);
comment on table public.rueckgaben_geklaert is
  'G-10: wie eine Rückgabe nach der Rechnung mit dem Kunden geklärt wurde. Schreiben nur rueckgabe_klaeren() und rueckgabe_wieder_oeffnen().';
create index if not exists rueckgaben_geklaert_betrieb on public.rueckgaben_geklaert (company_id);
create index if not exists rueckgaben_geklaert_rechnung on public.rueckgaben_geklaert (invoice_id);
-- Rückgaben sind wenige unter vielen Anforderungen, und die Startseite fragt danach.
create index if not exists material_orders_retouren on public.material_orders (company_id) where transaction_type = 'return';

alter table public.rueckgaben_geklaert enable row level security;
revoke all on public.rueckgaben_geklaert from public, anon, authenticated;
grant select on public.rueckgaben_geklaert to authenticated;
grant all on public.rueckgaben_geklaert to service_role;
drop policy if exists rueckgaben_geklaert_lesen on public.rueckgaben_geklaert;
create policy rueckgaben_geklaert_lesen on public.rueckgaben_geklaert for select to authenticated using (
  (company_id = (select app.lesebetrieb()) and (select app.ist_buch_oder_spitze()))
  or company_id = (select app.supportbetrieb()));

-- Riegel wie an jeder Tabelle eines Betriebs: ein Supportzugang mit „ansehen“ schreibt nichts.
drop trigger if exists support_schreibt_nicht on public.rueckgaben_geklaert;
create trigger support_schreibt_nicht
  before insert or update or delete on public.rueckgaben_geklaert
  for each row execute function app.support_schreibt_nicht();

create or replace function app.rueckgaben_offen(p_betrieb text)
returns table (retoure_id uuid, invoice_id uuid, menge numeric, netto numeric, am timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with retouren as materialized (
    select o.id, o.project_number, app.baustelle_wie_js(o.project_number) as baustelle,
           o.material_id, o.material_name, app.name_wie_js(o.material_name) as name, o.quantity,
           coalesce(o.angenommen_am, o.created_at) as am,
           lower(btrim(coalesce(o.einheit, m.unit))) as einheit,
           g.retoure_id is not null as geklaert,
           -- Ein Vermerk gleicht nur aus, solange seine Rechnung gilt: nach Storno und Ersatz sagt die neue, was verrechnet ist.
           case when gi.payment_status <> 'Storniert' then g.menge else 0 end as geklaert_menge
      from public.material_orders o
      left join public.materials m on m.id = o.material_id and m.company_id = o.company_id
      left join public.rueckgaben_geklaert g on g.retoure_id = o.id
      left join public.invoices gi on gi.id = g.invoice_id
     where o.company_id = p_betrieb and o.transaction_type = 'return' and o.processed
       and btrim(coalesce(o.project_number, '')) <> ''
  ), zeilen as materialized (
    select i.id as invoice_id, i.created_at, i.payment_status <> 'Storniert' as gueltig,
           app.baustelle_wie_js(i.project_number) as baustelle,
           l.material_id, app.name_wie_js(l.label) as name, l.qty, l.netto, lower(btrim(l.unit)) as einheit, l.position
      from public.invoices i
      join public.invoice_lines l on l.invoice_id = i.id
     where i.company_id = p_betrieb and l.art = 'position' and l.qty > 0 and l.netto > 0
       and app.baustelle_wie_js(i.project_number) in (select r.baustelle from retouren r)
       -- Eine abgezogene Rechnung steht mit ihrer Leistung noch einmal auf der Schlussrechnung.
       and not exists (
         select 1 from public.invoices s
          where s.company_id = p_betrieb and s.payment_status <> 'Storniert'
            and s.project_number = i.project_number
            and s.vorrechnungen @> jsonb_build_array(jsonb_build_object('invoiceId', i.id::text)))
  ), treffer as (
    -- Zuerst über die Baustelle verbunden: so vergleicht Postgres nur, was zusammengehören kann.
    select r.id, z.invoice_id, z.gueltig, z.qty, z.netto / z.qty as preis, z.created_at, z.position,
           z.created_at < r.am as vorher, r.einheit is null or z.einheit = r.einheit as gleich
      from retouren r
      join zeilen z on z.baustelle = r.baustelle
       and (z.material_id = r.material_id or ((z.material_id is null or r.material_id is null) and z.name = r.name))
     where not r.geklaert
  ), summe as materialized (
    select t.id, sum(t.qty) filter (where t.gueltig) as verrechnet,
           bool_and(t.gleich) filter (where t.gueltig) as gleiche_einheit,
           -- Genannt wird die jüngste gültige Rechnung mit dieser Ware.
           (array_agg(t.invoice_id order by t.created_at desc, t.position) filter (where t.gueltig))[1] as rechnung,
           (array_agg(t.preis order by t.created_at desc, t.position) filter (where t.gueltig))[1] as preis
      from treffer t
     group by t.id
    -- „Nach der Rechnung“: es gab schon eine mit dieser Ware — auch eine inzwischen ersetzte.
    having bool_or(t.vorher) and sum(t.qty) filter (where t.gueltig) > 0
  ), alle as (
    select r.id, sum(x.quantity) as zurueck, sum(x.geklaert_menge) as schon_geklaert
      from retouren r
      join retouren x on x.baustelle = r.baustelle
       and (x.material_id = r.material_id or ((x.material_id is null or r.material_id is null) and x.name = r.name))
     group by r.id
  ), ausgaben as materialized (
    /*
      Dieselben drei Wege hinaus wie in `app.retoure_rahmen_rechnen` —
      erledigte Anforderung, geladene Rüstliste, Verbrauch am Schein. Jene
      Funktion rechnet je Artikel und prüft dabei auch, was abgerechnet ist;
      für eine Liste über den ganzen Betrieb dauerte das je Rückgabe fast
      eine Sekunde. `rueckgabeNachRechnung.test.ts` hält beide gleich.
    */
    select app.baustelle_wie_js(o.project_number) as baustelle, o.material_id, app.name_wie_js(o.material_name) as name, o.quantity as menge
      from public.material_orders o
     where o.company_id = p_betrieb and o.transaction_type = 'order' and o.status = 'Erledigt'
       and app.baustelle_wie_js(o.project_number) in (select r.baustelle from retouren r join summe u on u.id = r.id)
    union all
    select app.baustelle_wie_js(k.project_number), p.material_id, app.name_wie_js(p.name), greatest(p.menge - app.ruest_angefordert(k.id, p.id), 0)
      from public.einsatz_material k
      join public.einsatz_material_positionen p on p.einsatz_material_id = k.id
     where k.company_id = p_betrieb and k.geladen ? p.id
       and app.baustelle_wie_js(k.project_number) in (select r.baustelle from retouren r join summe u on u.id = r.id)
    union all
    -- Am Schein steht immer die Katalogkennung — ohne sie an der Rückgabe passt er nicht (kein Name).
    select app.baustelle_wie_js(w.project_number), (b ->> 'material_id')::uuid, null, (b ->> 'menge')::numeric
      from public.schein_verbrauch v
      join public.work_sheets w on w.id = v.work_sheet_id
     cross join lateral jsonb_array_elements(v.buchungen) b
     where v.company_id = p_betrieb
       and app.baustelle_wie_js(w.project_number) in (select r.baustelle from retouren r join summe u on u.id = r.id)
  ), je as (
    select r.*, u.verrechnet, u.gleiche_einheit, u.rechnung, u.preis, a.zurueck, a.schon_geklaert, h.ausgegeben
      from summe u
      join retouren r on r.id = u.id
      join alle a on a.id = u.id
     cross join lateral (
       select coalesce(sum(g.menge), 0) as ausgegeben
         from ausgaben g
        where g.baustelle = r.baustelle
          and (g.material_id = r.material_id or ((g.material_id is null or r.material_id is null) and g.name = r.name))) h
  ), zuviel as (
    select j.*,
           case when j.gleiche_einheit then j.verrechnet - greatest(j.ausgegeben - j.zurueck, 0) - j.schon_geklaert
                else j.quantity end
           -- Mehrere Rückgaben desselben Artikels teilen sich, was zu viel ist: die jüngste zuerst.
           - case when j.gleiche_einheit then coalesce(sum(j.quantity) over (
               partition by j.baustelle, coalesce(j.material_id::text, j.name) order by j.am desc, j.id
               rows between unbounded preceding and 1 preceding), 0) else 0 end as rest
      from je j
  )
  select z.id, z.rechnung, least(z.quantity, z.rest), round(least(z.quantity, z.rest) * z.preis, 2), z.am
    from zuviel z
   where z.rest > 0;
$$;
comment on function app.rueckgaben_offen(text) is
  'G-10: angenommene Rückgaben auf schon verrechnete Ware, die noch niemand als geklärt vermerkt hat.';
revoke all on function app.rueckgaben_offen(text) from public, anon, authenticated;

/** Offen über alle Baustellen (ohne Angabe) — oder alles zu EINER Rechnung, auch das Geklärte. */
create or replace function public.rueckgaben_nach_rechnung(p_invoice uuid default null)
returns table (
  retoure_id uuid, invoice_id uuid, invoice_number text, customer_name text, artikel text, einheit text,
  menge numeric, netto numeric, am timestamptz, geklaert_am timestamptz, geklaert_von_name text, vermerk text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  betrieb text;
begin
  if coalesce(app.ist_buch_oder_spitze(), false) then
    betrieb := app.lesebetrieb();
  end if;
  betrieb := coalesce(betrieb, app.supportbetrieb());
  if betrieb is null then
    raise exception 'Rückgaben nach der Rechnung sieht, wer Rechnungen schreibt.' using errcode = '42501';
  end if;
  return query
  select x.retoure_id, i.id, i.invoice_number, i.customer_name, o.material_name, coalesce(o.einheit, m.unit),
         x.menge, x.netto, x.am, x.geklaert_am, x.geklaert_von_name, x.vermerk
    from (
      select r.retoure_id, r.invoice_id, r.menge, r.netto, r.am,
             null::timestamptz as geklaert_am, null::text as geklaert_von_name, null::text as vermerk
        from app.rueckgaben_offen(betrieb) r
       where p_invoice is null or r.invoice_id = p_invoice
      union all
      select g.retoure_id, g.invoice_id, g.menge, null, coalesce(a.angenommen_am, a.created_at),
             g.geklaert_am, g.geklaert_von_name, g.vermerk
        from public.rueckgaben_geklaert g
        join public.material_orders a on a.id = g.retoure_id
       where g.company_id = betrieb and g.invoice_id = p_invoice) x
    join public.invoices i on i.id = x.invoice_id
    join public.material_orders o on o.id = x.retoure_id
    left join public.materials m on m.id = o.material_id and m.company_id = o.company_id
   order by x.am, x.retoure_id;
end;
$$;
revoke all on function public.rueckgaben_nach_rechnung(uuid) from public, anon;
grant execute on function public.rueckgaben_nach_rechnung(uuid) to authenticated;

create or replace function public.rueckgabe_klaeren(p_retoure uuid, p_vermerk text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.lesebetrieb(); -- nicht der Support: was mit dem Kunden vereinbart ist, weiß der Betrieb
  text_ text := btrim(coalesce(p_vermerk, ''));
  offen record;
begin
  if betrieb is null or not coalesce(app.ist_buch_oder_spitze(), false) then
    raise exception 'Eine Rückgabe klärt, wer im Betrieb Rechnungen schreibt.' using errcode = '42501';
  end if;
  if char_length(text_) not between 1 and 500 then
    raise exception 'Bitte angeben, wie es geklärt wurde (höchstens 500 Zeichen).' using errcode = '22023';
  end if;
  select r.* into offen from app.rueckgaben_offen(betrieb) r where r.retoure_id = p_retoure;
  if not found then
    raise exception 'Diese Rückgabe ist nicht mehr offen — bitte neu laden.' using errcode = 'P0002';
  end if;
  insert into public.rueckgaben_geklaert (retoure_id, company_id, invoice_id, menge, vermerk, geklaert_von, geklaert_von_name)
  values (p_retoure, betrieb, offen.invoice_id, offen.menge, text_, (select auth.uid()),
          (select u.name from public.users u where u.id = (select auth.uid())))
  on conflict (retoure_id) do nothing;
end;
$$;
revoke all on function public.rueckgabe_klaeren(uuid, text) from public, anon;
grant execute on function public.rueckgabe_klaeren(uuid, text) to authenticated;

create or replace function public.rueckgabe_wieder_oeffnen(p_retoure uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.lesebetrieb();
begin
  if betrieb is null or not coalesce(app.ist_buch_oder_spitze(), false) then
    raise exception 'Eine Rückgabe öffnet wieder, wer im Betrieb Rechnungen schreibt.' using errcode = '42501';
  end if;
  delete from public.rueckgaben_geklaert g where g.retoure_id = p_retoure and g.company_id = betrieb;
  if not found then
    raise exception 'Diesen Vermerk gibt es nicht mehr — bitte neu laden.' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.rueckgabe_wieder_oeffnen(uuid) from public, anon;
grant execute on function public.rueckgabe_wieder_oeffnen(uuid) to authenticated;

-- Datenauskunft und der Bericht nach dem Entfernen einer Person.
do $migration$
declare
  stelle text[];
  quelle text;
begin
  foreach stelle slice 1 in array array[
    array['public.person_auskunft(text, uuid, integer)',
      E'      ''mahnungen_zurueckgenommen'', (select',
      E'      ''rueckgaben_geklaert'', (select count(*) from public.rueckgaben_geklaert g\n'
      '        where g.company_id = betrieb and g.geklaert_von = p_id),\n'
      '      ''mahnungen_zurueckgenommen'', (select'],
    array['public.person_auskunft(text, uuid, integer)',
      E'                 ''mahnungen'', (\n',
      E'                 ''rueckgaben_geklaert'', (\n'
      '                   select coalesce(jsonb_agg(jsonb_build_object(\n'
      '                            ''menge'', g.menge, ''vermerk'', g.vermerk, ''am'', g.geklaert_am)\n'
      '                            order by g.geklaert_am), ''[]''::jsonb)\n'
      '                     from public.rueckgaben_geklaert g where g.invoice_id = r.id),\n'
      '                 ''mahnungen'', (\n'],
    array['public.person_loeschen(text, uuid, boolean)',
      'p_id in (m.gemahnt_von, m.zurueckgenommen_von)
        union all
',
      'p_id in (m.gemahnt_von, m.zurueckgenommen_von)
        union all
        select jsonb_build_object(''was'', ''Geklärte Rückgaben nach der Rechnung'', ''anzahl'', count(*),
                                  ''bis'', max(app.aufbewahrt_bis((g.geklaert_am at time zone ''Europe/Vienna'')::date)), ''grund'', rechtsgrund)
          from public.rueckgaben_geklaert g
         where g.company_id = betrieb and g.geklaert_von = p_id
        union all
']] loop
    quelle := pg_get_functiondef(stelle[1]::regprocedure);
    if position(stelle[3] in quelle) = 0 then
      if position(stelle[2] in quelle) = 0 then
        raise exception '%: Stelle fehlt: %', stelle[1], stelle[2];
      end if;
      execute replace(quelle, stelle[2], stelle[3]);
    end if;
  end loop;
end;
$migration$;
