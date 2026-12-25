/*
  M-9 (Paket 25): DIE BESTELLUNG BEIM GROSSHÄNDLER ALS BELEG.

  Bisher setzte „Als bestellt markieren“ nur ein Datum an die Zeilen. Fragte
  der Vertreter am Mittwoch nach der Bestellung vom Montag, standen in der App
  vierzehn einzelne Zeilen zwischen denen anderer Bestellungen, und das PDF lag
  im Download-Ordner eines Rechners.

  Jetzt legt „Bestellt“ in EINER Transaktion einen Beleg an: Nummer (eigener
  Kreis, lückenlos je Jahr), Großhändler, Lieferort, Wunschtermin, Besteller
  und die Zeilen, wie sie hinausgehen — ein festgehaltener Stand. Die
  Anforderungen und eigenen Posten tragen ihre Bestellung; Lieferung, Storno
  und Termin laufen weiter je Zeile über die bisherigen Wege.

  WAS VORHER BESTELLT WURDE oder was eine ältere App als bestellt markiert,
  hat keinen Beleg und läuft wie bisher bis „Geliefert“. Nachträglich wird
  keiner erfunden: was damals zusammen hinausging, weiß niemand mehr.

  OHNE PREISE, wie das PDF: was es kostet, sagt der Großhändler.
*/

create table if not exists public.bestellungen (
  id uuid primary key default gen_random_uuid(),
  company_id text not null references public.companies (id),
  jahr integer not null,
  lfd integer not null check (lfd > 0),
  nummer text not null,
  supplier_id uuid references public.suppliers (id),
  -- Der Großhändler, wie er damals im Stamm stand.
  lieferant_name text not null,
  lieferant_kundennummer text,
  lieferant_kontakt text,
  lieferant_email text,
  lieferort text not null check (lieferort in ('lager', 'baustelle', 'abholung')),
  lieferort_text text check (char_length(lieferort_text) <= 300),
  wunschtermin date,
  bestaetigter_termin date,
  bestellt_am timestamptz not null default now(),
  besteller_uid uuid,
  besteller_name text,
  -- Die Firmendaten im Briefkopf, wie bei Rechnung und Angebot.
  aussteller_stand uuid references public.aussteller_staende (id),
  constraint bestellungen_nummer_einmal unique (company_id, jahr, lfd)
);
comment on table public.bestellungen is
  'Bestellungen beim Großhändler als Beleg (M-9): Nummer je Jahr, eingefrorener Stand. Schreibt nur `bestellung_anlegen`.';

create table if not exists public.bestellung_zeilen (
  id uuid primary key default gen_random_uuid(),
  company_id text not null references public.companies (id),
  bestellung_id uuid not null references public.bestellungen (id) on delete cascade,
  position integer not null,
  artikelnummer text,
  bezeichnung text not null check (char_length(btrim(bezeichnung)) between 1 and 500),
  menge numeric(12,3) not null check (menge > 0),
  einheit text,
  kommissionen text[] not null default '{}',
  anmerkung text check (char_length(anmerkung) <= 2000),
  -- Nach dem Bestellen storniert — die bestellte Menge darüber bleibt, wie sie hinausging.
  storniert numeric(12,3) not null default 0,
  storno_grund text,
  constraint bestellung_zeilen_position_einmal unique (bestellung_id, position)
);
comment on table public.bestellung_zeilen is
  'Die Zeilen einer Bestellung, wie sie hinausging (M-9). Nur das Storno kommt später dazu.';

create index if not exists bestellungen_betrieb on public.bestellungen (company_id, bestellt_am desc);
create index if not exists bestellungen_supplier on public.bestellungen (supplier_id);
create index if not exists bestellungen_aussteller on public.bestellungen (aussteller_stand);
create index if not exists bestellung_zeilen_betrieb on public.bestellung_zeilen (company_id);

alter table public.material_orders
  add column if not exists bestellung_id uuid references public.bestellungen (id) on delete set null,
  add column if not exists bestellung_zeile_id uuid references public.bestellung_zeilen (id) on delete set null;
alter table public.einkauf_posten
  add column if not exists bestellung_id uuid references public.bestellungen (id) on delete set null,
  add column if not exists bestellung_zeile_id uuid references public.bestellung_zeilen (id) on delete set null;
create index if not exists material_orders_bestellung on public.material_orders (bestellung_id) where bestellung_id is not null;
create index if not exists material_orders_bestellung_zeile on public.material_orders (bestellung_zeile_id) where bestellung_zeile_id is not null;
create index if not exists einkauf_posten_bestellung on public.einkauf_posten (bestellung_id) where bestellung_id is not null;
create index if not exists einkauf_posten_bestellung_zeile on public.einkauf_posten (bestellung_zeile_id) where bestellung_zeile_id is not null;

do $rechte$
declare
  t text;
begin
  foreach t in array array['bestellungen', 'bestellung_zeilen'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    -- Wie die Einkaufsliste selbst (`einkauf_posten_lesen`).
    execute format('drop policy if exists %I on public.%I', t || '_lesen', t);
    execute format($p$create policy %I on public.%I for select to authenticated using (
      (company_id = (select app.lesebetrieb())
        and ((select app.hat_rolle(array['Verwaltung'])) or (select app.ist_fuehrung())))
      or company_id = (select app.supportbetrieb()))$p$, t || '_lesen', t);
    execute format('drop trigger if exists %I on public.%I', t || '_betrieb_fest', t);
    execute format('create trigger %I before update on public.%I for each row execute function app.betrieb_unveraenderlich()', t || '_betrieb_fest', t);
    execute format('drop trigger if exists %I on public.%I', t || '_kein_support_schreiben', t);
    execute format('create trigger %I before insert or delete or update on public.%I for each row execute function app.support_schreibt_nicht()', t || '_kein_support_schreiben', t);
  end loop;
end;
$rechte$;

/*
  ZU WELCHER BESTELLUNG EINE ZEILE GEHÖRT, setzt nur die Datenbank: beim
  Bestellen, beim Storno, und beim Teilen erbt der Teil es. Sonst ließe sich
  eine Lieferung an einen fremden Beleg hängen.
*/
create or replace function app.bestellung_fest()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.ist_dienst() or app.lager_wert('app.bestellung_setzen') is not null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.id::text is distinct from app.lager_wert('app.anforderung_teil')
       and new.id::text is distinct from app.lager_wert('app.posten_teil') then
      new.bestellung_id := null;
      new.bestellung_zeile_id := null;
    end if;
    return new;
  end if;
  if new.bestellung_id is distinct from old.bestellung_id
     or new.bestellung_zeile_id is distinct from old.bestellung_zeile_id then
    raise exception 'Zu welcher Bestellung eine Zeile gehört, setzt nur die Datenbank — beim Bestellen und beim Stornieren'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function app.bestellung_fest() from public, anon, authenticated;
drop trigger if exists material_orders_bestellung_fest on public.material_orders;
create trigger material_orders_bestellung_fest before insert or update on public.material_orders
  for each row execute function app.bestellung_fest();
drop trigger if exists einkauf_posten_bestellung_fest on public.einkauf_posten;
create trigger einkauf_posten_bestellung_fest before insert or update on public.einkauf_posten
  for each row execute function app.bestellung_fest();

alter table public.number_counters drop constraint if exists number_counters_art_check;
alter table public.number_counters add constraint number_counters_art_check
  check (art in ('invoices', 'quotes', 'projects', 'eingaenge', 'bestellungen'));

/**
 * BESTELLT: der Beleg und alles, was daran hängt, zusammen — oder nichts.
 *
 * `p_zeilen`: [{artikelnummer, bezeichnung, menge, einheit, kommissionen,
 * anmerkung, anforderungen: [id], posten: [id]}] — so, wie die Einkaufsliste
 * sie zeigt und das PDF sie druckt. Die Menge rechnet die Datenbank aus den
 * gesperrten Zeilen nach: hat inzwischen jemand eine davon bestellt, geändert
 * oder weggenommen, entsteht kein Beleg (`veraltet`), denn er behauptete
 * sonst etwas anderes, als auf dem Bildschirm stand.
 *
 * `p_vorgang`: dieselbe Kennung nach verlorener Antwort liefert den Beleg von
 * vorhin, keinen zweiten.
 */
create or replace function public.bestellung_anlegen(
  p_vorgang uuid,
  p_supplier uuid,
  p_zeilen jsonb,
  p_lieferort text,
  p_lieferort_text text default null,
  p_wunschtermin date default null,
  p_liefertermin date default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.arbeitsbetrieb();
  haendler public.suppliers;
  frueher jsonb;
  z jsonb;
  nr integer := 0;
  anforderungen uuid[];
  posten uuid[];
  alle uuid[];
  menge numeric;
  getroffen integer;
  heute date := (now() at time zone 'Europe/Vienna')::date;
  lfd integer;
  neu uuid := gen_random_uuid();
  zeile uuid;
begin
  if betrieb is null or not (app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung()) then
    raise exception 'Beim Großhändler bestellt die Verwaltung oder die Leitung' using errcode = '42501';
  end if;
  if p_vorgang is null then
    raise exception 'Eine Bestellung braucht eine Vorgangskennung' using errcode = '22023';
  end if;
  if p_lieferort is null or p_lieferort not in ('lager', 'baustelle', 'abholung') then
    raise exception 'Der Lieferort ist Lager, Baustelle oder Abholung' using errcode = '22023';
  end if;
  if p_lieferort = 'baustelle' and nullif(btrim(coalesce(p_lieferort_text, '')), '') is null then
    raise exception 'An welche Baustelle soll geliefert werden?' using errcode = '22023';
  end if;
  if p_zeilen is null or jsonb_typeof(p_zeilen) <> 'array' or jsonb_array_length(p_zeilen) not between 1 and 1000 then
    raise exception 'Eine Bestellung hat mindestens eine Zeile' using errcode = '22023';
  end if;
  select * into haendler from public.suppliers s where s.id = p_supplier and s.company_id = betrieb;
  if haendler.id is null then
    raise exception 'Diesen Großhändler gibt es im Betrieb nicht' using errcode = 'P0002';
  end if;

  frueher := app.befehl_beginnen(betrieb, p_vorgang, 'bestellung', jsonb_build_object(
    'supplier', p_supplier, 'zeilen', p_zeilen, 'lieferort', p_lieferort, 'lieferort_text', p_lieferort_text,
    'wunschtermin', p_wunschtermin, 'liefertermin', p_liefertermin));
  if frueher is not null then
    return frueher;
  end if;

  select coalesce(array_agg(x.id), '{}') into alle from (
    select e.value::uuid as id from jsonb_array_elements(p_zeilen) l
     cross join lateral jsonb_array_elements_text(coalesce(l.value -> 'anforderungen', '[]') || coalesce(l.value -> 'posten', '[]')) e
  ) x;
  if (select count(distinct a) from unnest(alle) a) <> cardinality(alle) then
    raise exception 'Eine Zeile der Einkaufsliste ist doppelt genannt' using errcode = '22023';
  end if;
  perform 1 from public.material_orders o where o.id = any(alle) and o.company_id = betrieb order by o.id for update;
  perform 1 from public.einkauf_posten e where e.id = any(alle) and e.company_id = betrieb order by e.id for update;

  for z in select l.value from jsonb_array_elements(p_zeilen) l loop
    select coalesce(array_agg(e.value::uuid), '{}') into anforderungen
      from jsonb_array_elements_text(coalesce(z -> 'anforderungen', '[]')) e;
    select coalesce(array_agg(e.value::uuid), '{}') into posten
      from jsonb_array_elements_text(coalesce(z -> 'posten', '[]')) e;
    select count(*), sum(x.menge) into getroffen, menge from (
      select o.quantity as menge from public.material_orders o
       where o.id = any(anforderungen) and o.company_id = betrieb and o.supplier_id = p_supplier
         and o.transaction_type = 'order' and o.beschaffung = 'einkauf'
         and o.bestellt_am is null and o.geliefert_am is null and not o.processed
      union all
      select e.menge from public.einkauf_posten e
       where e.id = any(posten) and e.company_id = betrieb and e.supplier_id = p_supplier
         and e.bestellt_am is null and e.geliefert_am is null
    ) x;
    if getroffen = 0 or getroffen <> cardinality(anforderungen) + cardinality(posten)
       or menge is distinct from (z ->> 'menge')::numeric then
      return app.befehl_abschliessen(betrieb, p_vorgang, jsonb_build_object('ergebnis', 'veraltet'));
    end if;
  end loop;

  lfd := app.naechste_nummer_kern(betrieb, 'bestellungen', extract(year from heute)::integer, null);
  insert into public.bestellungen (
    id, company_id, jahr, lfd, nummer, supplier_id, lieferant_name, lieferant_kundennummer, lieferant_kontakt, lieferant_email,
    lieferort, lieferort_text, wunschtermin, bestaetigter_termin, besteller_uid, besteller_name, aussteller_stand
  ) values (
    neu, betrieb, extract(year from heute)::integer, lfd,
    'BE-' || extract(year from heute)::integer || '-' || lpad(lfd::text, greatest(4, length(lfd::text)), '0'),
    haendler.id, haendler.name, nullif(btrim(haendler.customer_number), ''), nullif(btrim(haendler.contact_line), ''),
    nullif(btrim(haendler.bestell_email), ''),
    p_lieferort, nullif(btrim(coalesce(p_lieferort_text, '')), ''), p_wunschtermin, p_liefertermin, auth.uid(),
    (select u.name from public.users u where u.id = auth.uid()), app.aussteller_stand(betrieb)
  );

  perform set_config('app.bestellung_setzen', 'ja', true);
  for z in select l.value from jsonb_array_elements(p_zeilen) l loop
    nr := nr + 1;
    insert into public.bestellung_zeilen (company_id, bestellung_id, position, artikelnummer, bezeichnung, menge, einheit, kommissionen, anmerkung)
    values (betrieb, neu, nr, nullif(btrim(coalesce(z ->> 'artikelnummer', '')), ''), btrim(coalesce(z ->> 'bezeichnung', '')),
            (z ->> 'menge')::numeric, nullif(btrim(coalesce(z ->> 'einheit', '')), ''),
            (select coalesce(array_agg(k.value), '{}') from jsonb_array_elements_text(coalesce(z -> 'kommissionen', '[]')) k),
            nullif(btrim(coalesce(z ->> 'anmerkung', '')), ''))
    returning id into zeile;
    update public.material_orders o
       set bestellt_am = now(), liefertermin = p_liefertermin, bestellung_id = neu, bestellung_zeile_id = zeile
     where o.company_id = betrieb
       and o.id in (select e.value::uuid from jsonb_array_elements_text(coalesce(z -> 'anforderungen', '[]')) e);
    update public.einkauf_posten p
       set bestellt_am = now(), liefertermin = p_liefertermin, bestellung_id = neu, bestellung_zeile_id = zeile
     where p.company_id = betrieb
       and p.id in (select e.value::uuid from jsonb_array_elements_text(coalesce(z -> 'posten', '[]')) e);
  end loop;
  perform set_config('app.bestellung_setzen', '', true);

  return app.befehl_abschliessen(betrieb, p_vorgang, jsonb_build_object(
    'ergebnis', 'bestellt', 'id', neu, 'nummer', (select b.nummer from public.bestellungen b where b.id = neu)));
end;
$$;
revoke all on function public.bestellung_anlegen(uuid, uuid, jsonb, text, text, date, date) from public, anon;
grant execute on function public.bestellung_anlegen(uuid, uuid, jsonb, text, text, date, date) to authenticated, service_role;

/**
 * DER GROSSHÄNDLER HAT DEN TERMIN BESTÄTIGT — für die ganze Bestellung. Er
 * steht am Beleg und an jeder Zeile, die noch kommt; dort liest ihn auch die
 * Materialbereitschaft. Weicht eine Zeile ab, bleibt „Termin ändern“ an ihr.
 */
create or replace function public.bestellung_termin_setzen(p_bestellung uuid, p_termin date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.arbeitsbetrieb();
  n integer;
  m integer;
begin
  if betrieb is null or not (app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung()) then
    raise exception 'Den Liefertermin trägt die Verwaltung oder die Leitung ein' using errcode = '42501';
  end if;
  update public.bestellungen b set bestaetigter_termin = p_termin where b.id = p_bestellung and b.company_id = betrieb;
  if not found then
    raise exception 'Diese Bestellung gibt es hier nicht' using errcode = 'P0002';
  end if;
  update public.material_orders o set liefertermin = p_termin
   where o.company_id = betrieb and o.bestellung_id = p_bestellung and o.bestellt_am is not null and o.geliefert_am is null and not o.processed;
  get diagnostics n = row_count;
  update public.einkauf_posten p set liefertermin = p_termin
   where p.company_id = betrieb and p.bestellung_id = p_bestellung and p.bestellt_am is not null and p.geliefert_am is null;
  get diagnostics m = row_count;
  return n + m;
end;
$$;
revoke all on function public.bestellung_termin_setzen(uuid, date) from public, anon;
grant execute on function public.bestellung_termin_setzen(uuid, date) to authenticated, service_role;

/** Was je Zeile einer Bestellung geliefert ist und noch kommt — aus den Zeilen der Einkaufsliste. */
create or replace function app.bestellung_zeilen_stand(p_betrieb text, p_bestellungen uuid[])
returns table (zeile uuid, geliefert numeric, offen numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select x.zeile, coalesce(sum(x.menge) filter (where x.da), 0), coalesce(sum(x.menge) filter (where not x.da), 0)
    from (
      select o.bestellung_zeile_id as zeile, o.quantity as menge, o.geliefert_am is not null or o.processed as da
        from public.material_orders o
       where o.company_id = p_betrieb and o.bestellung_id = any(p_bestellungen)
      union all
      select p.bestellung_zeile_id, p.menge, p.geliefert_am is not null
        from public.einkauf_posten p
       where p.company_id = p_betrieb and p.bestellung_id = any(p_bestellungen)
    ) x
   where x.zeile is not null
   group by x.zeile
$$;
revoke all on function app.bestellung_zeilen_stand(text, uuid[]) from public, anon, authenticated;

/**
 * Die Bestellungen, die jüngste zuerst: gesucht in Nummer, Großhändler,
 * Artikel und Kommission („welche Bestellung war das für die Hauptstraße?“).
 */
create or replace function public.bestellungen_liste(p_anzahl integer default 20, p_suche text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  betrieb text := coalesce(app.lesebetrieb(), app.supportbetrieb());
  anzahl integer := least(greatest(coalesce(p_anzahl, 20), 1), 500);
  muster text := nullif(btrim(coalesce(p_suche, '')), '');
begin
  if betrieb is null or not (app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung() 
       -- Ohne Supportzugang ist der Vergleich sonst NULL, und die Sperre griffe nicht.
       or betrieb is not distinct from app.supportbetrieb()) then
    raise exception 'Die Bestellungen sehen Verwaltung und Leitung' using errcode = '42501';
  end if;
  if muster is not null then
    muster := '%' || replace(replace(replace(muster, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  return (
    with treffer as (
      select b.* from public.bestellungen b
       where b.company_id = betrieb
         and (muster is null or b.nummer ilike muster or b.lieferant_name ilike muster or b.lieferort_text ilike muster
              or exists (select 1 from public.bestellung_zeilen z
                          where z.bestellung_id = b.id
                            and (z.bezeichnung ilike muster or z.artikelnummer ilike muster
                                 or array_to_string(z.kommissionen, ' ') ilike muster)))
    ),
    seite as (
      select * from treffer order by bestellt_am desc, jahr desc, lfd desc limit anzahl
    ),
    stand as (
      select s.zeile, s.geliefert, s.offen from app.bestellung_zeilen_stand(betrieb, array(select id from seite)) s
    )
    select jsonb_build_object(
      'gesamt', (select count(*) from treffer),
      'zeilen', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', s.id, 'nummer', s.nummer, 'lieferant', s.lieferant_name, 'bestellt_am', s.bestellt_am,
                 'besteller', s.besteller_name, 'bestaetigter_termin', s.bestaetigter_termin,
                 'positionen', x.positionen, 'offen', x.offen, 'storniert', x.storniert)
               order by s.bestellt_am desc, s.jahr desc, s.lfd desc)
          from seite s
          cross join lateral (
            select count(*) as positionen,
                   count(*) filter (where t.offen > 0) as offen,
                   count(*) filter (where z.storniert >= z.menge) as storniert
              from public.bestellung_zeilen z left join stand t on t.zeile = z.id
             where z.bestellung_id = s.id) x), '[]'::jsonb)));
end;
$$;
revoke all on function public.bestellungen_liste(integer, text) from public, anon;
grant execute on function public.bestellungen_liste(integer, text) to authenticated, service_role;

/** Ein Beleg mit seinen Zeilen und dem Stand je Zeile — zum Ansehen, Nachdrucken und Senden. */
create or replace function public.bestellung_laden(p_bestellung uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  b public.bestellungen;
begin
  select * into b from public.bestellungen x
   where x.id = p_bestellung and x.company_id in (app.lesebetrieb(), app.supportbetrieb());
  if b.id is null
     or not (app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung() or b.company_id is not distinct from app.supportbetrieb()) then
    raise exception 'Diese Bestellung gibt es hier nicht' using errcode = 'P0002';
  end if;
  return to_jsonb(b) - 'company_id' - 'besteller_uid' || jsonb_build_object('zeilen', (
    select coalesce(jsonb_agg(to_jsonb(z) - 'company_id' - 'bestellung_id'
             || jsonb_build_object('geliefert', coalesce(s.geliefert, 0), 'offen', coalesce(s.offen, 0)) order by z.position), '[]'::jsonb)
      from public.bestellung_zeilen z
      left join app.bestellung_zeilen_stand(b.company_id, array[b.id]) s on s.zeile = z.id
     where z.bestellung_id = b.id));
end;
$$;
revoke all on function public.bestellung_laden(uuid) from public, anon;
grant execute on function public.bestellung_laden(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Versand über „Belege per Mail“
-- ---------------------------------------------------------------------------
alter table public.beleg_versand add column if not exists bestellung_id uuid references public.bestellungen (id) on delete set null;
create index if not exists beleg_versand_bestellung on public.beleg_versand (bestellung_id) where bestellung_id is not null;
alter table public.beleg_versand drop constraint if exists beleg_versand_art_check;
alter table public.beleg_versand add constraint beleg_versand_art_check
  check (art in ('rechnung', 'angebot', 'mahnung', 'annahme', 'widerruf', 'bestellung'));

drop policy if exists beleg_versand_lesen on public.beleg_versand;
create policy beleg_versand_lesen on public.beleg_versand for select to authenticated using (
  (company_id = (select app.lesebetrieb())
    and case
      when art in ('rechnung', 'mahnung') then (select app.ist_buch_oder_spitze())
      when art in ('angebot', 'annahme', 'widerruf') then
        ((select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze()) or (select app.darf_angebote_schreiben()))
      when art = 'bestellung' then ((select app.hat_rolle(array['Verwaltung'])) or (select app.ist_fuehrung()))
      else false end)
  or company_id = (select app.supportbetrieb()));

do $migration$
declare
  quelle text;
  fall text[];
begin
  foreach fall slice 1 in array array[
    -- Ein Teil gehört zur selben Bestellung wie das Ganze.
    array['app.anforderung_abspalten(uuid, numeric)', E'    einheit\n  ) values (', E'    einheit, bestellung_id, bestellung_zeile_id\n  ) values ('],
    array['app.anforderung_abspalten(uuid, numeric)', E'    a.einheit\n  );', E'    a.einheit, a.bestellung_id, a.bestellung_zeile_id\n  );'],
    array['public.einkauf_teillieferung(uuid, numeric, text, uuid, numeric, numeric)',
          E'bestellt_am, liefertermin, created_at\n    ) values (', E'bestellt_am, liefertermin, created_at, bestellung_id, bestellung_zeile_id\n    ) values ('],
    array['public.einkauf_teillieferung(uuid, numeric, text, uuid, numeric, numeric)',
          E'p.bestellt_am, p.liefertermin, p.created_at\n    );', E'p.bestellt_am, p.liefertermin, p.created_at, p.bestellung_id, p.bestellung_zeile_id\n    );'],
    -- Die Nummer als Bezug an der Bewegung.
    array['public.einkauf_geliefert(uuid[], uuid, text, jsonb)',
          $a$'Einkaufsliste · Anforderung' || coalesce(' Baustelle ' || nullif(a.project_number, ''), ''), a.id);$a$,
          $a$'Einkaufsliste · Anforderung' || coalesce(' Baustelle ' || nullif(a.project_number, ''), '')
          || coalesce(' · Bestellung ' || (select b.nummer from public.bestellungen b where b.id = a.bestellung_id), ''), a.id);$a$],
    array['public.einkauf_geliefert(uuid[], uuid, text, jsonb)',
          $a$'Einkaufsliste · fürs Lager', null);$a$,
          $a$'Einkaufsliste · fürs Lager'
          || coalesce(' · Bestellung ' || (select b.nummer from public.bestellungen b where b.id = p.bestellung_id), ''), null);$a$],
    -- Storno: am Beleg vermerkt, die Zeile kommt frei für die nächste Bestellung.
    array['public.einkauf_stornieren(uuid[], text)',
          E'  update public.material_orders\n     set bestellt_am = null, liefertermin = null,\n',
          $a$  perform 1 from public.material_orders where company_id = betrieb and id = any(p_ids) order by id for update;
  perform 1 from public.einkauf_posten where company_id = betrieb and id = any(p_ids) order by id for update;
  update public.bestellung_zeilen z
     set storniert = z.storniert + x.menge,
         storno_grund = case when z.storno_grund is null or z.storno_grund = grund then grund else z.storno_grund || '; ' || grund end
    from (
      select w.zeile, sum(w.menge) as menge from (
        select o.bestellung_zeile_id as zeile, o.quantity as menge from public.material_orders o
         where o.company_id = betrieb and o.id = any(p_ids) and o.beschaffung = 'einkauf'
           and o.bestellt_am is not null and o.geliefert_am is null and not o.processed
        union all
        select e.bestellung_zeile_id, e.menge from public.einkauf_posten e
         where e.company_id = betrieb and e.id = any(p_ids) and e.bestellt_am is not null and e.geliefert_am is null
      ) w group by w.zeile
    ) x
   where z.id = x.zeile;
  perform set_config('app.bestellung_setzen', 'ja', true);
  update public.material_orders
     set bestellt_am = null, liefertermin = null, bestellung_id = null, bestellung_zeile_id = null,
$a$],
    array['public.einkauf_stornieren(uuid[], text)',
          E'  update public.einkauf_posten\n     set bestellt_am = null, liefertermin = null,\n',
          E'  update public.einkauf_posten\n     set bestellt_am = null, liefertermin = null, bestellung_id = null, bestellung_zeile_id = null,\n'],
    array['public.einkauf_stornieren(uuid[], text)',
          E'  get diagnostics m = row_count;\n', E'  get diagnostics m = row_count;\n  perform set_config(''app.bestellung_setzen'', '''', true);\n'],
    -- Belegversand: wer bestellt, sendet die Bestellung auch.
    array['public.beleg_versand_vorbereiten(text, uuid, text[], boolean, text, integer, text, boolean)',
          E'  else\n    raise exception ''Per Mail gehen Rechnungen, Mahnungen und Angebote.'' using errcode = ''22023'';',
          $a$  elsif p_art = 'bestellung' then
    if not (app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung()) then
      raise exception 'Bestellungen per Mail sendet die Verwaltung oder die Leitung.' using errcode = '42501';
    end if;
  else
    raise exception 'Per Mail gehen Rechnungen, Mahnungen, Angebote und Bestellungen.' using errcode = '22023';$a$],
    array['public.beleg_versand_vorbereiten(text, uuid, text[], boolean, text, integer, text, boolean)',
          E'  mahnung public.mahnungen;\n', E'  mahnung public.mahnungen;\n  bestellung public.bestellungen;\n'],
    array['public.beleg_versand_vorbereiten(text, uuid, text[], boolean, text, integer, text, boolean)',
          E'  else\n    select * into angebot from public.quotes q',
          $a$  elsif p_art = 'bestellung' then
    if coalesce(p_mit_link, false) then
      raise exception 'Einen Annahme-Link gibt es nur beim Angebot.' using errcode = '22023';
    end if;
    select * into bestellung from public.bestellungen b where b.id = p_beleg and b.company_id = betrieb;
    if bestellung.id is null then
      raise exception 'Diese Bestellung gibt es hier nicht.' using errcode = 'P0002';
    end if;
    if not exists (select 1 from public.bestellung_zeilen z where z.bestellung_id = bestellung.id and z.storniert < z.menge) then
      raise exception 'Bestellung % ist storniert — sie geht nicht mehr hinaus.', bestellung.nummer using errcode = '55000';
    end if;
    nummer := bestellung.nummer;
  else
    select * into angebot from public.quotes q$a$],
    array['public.beleg_versand_vorbereiten(text, uuid, text[], boolean, text, integer, text, boolean)',
          'or v.quote_id = p_beleg)) >= 5', 'or v.quote_id = p_beleg or v.bestellung_id = p_beleg)) >= 5'],
    array['public.beleg_versand_vorbereiten(text, uuid, text[], boolean, text, integer, text, boolean)',
          'invoice_id, quote_id, mahnung_id, beleg_nummer,', 'invoice_id, quote_id, mahnung_id, bestellung_id, beleg_nummer,'],
    array['public.beleg_versand_vorbereiten(text, uuid, text[], boolean, text, integer, text, boolean)',
          'rechnung.id, angebot.id, mahnung.id, nummer,', 'rechnung.id, angebot.id, mahnung.id, bestellung.id, nummer,'],
    array['public.beleg_versand_vorbereiten(text, uuid, text[], boolean, text, integer, text, boolean)',
          $a$when 'angebot' then 'Angebot_'$a$, $a$when 'angebot' then 'Angebot_' when 'bestellung' then 'Bestellung_'$a$],
    array['app.mail_vorlagen_gueltig(jsonb)', $a$('rechnung', 'angebot', 'mahnung')$a$, $a$('rechnung', 'angebot', 'mahnung', 'bestellung')$a$]
  ] loop
    quelle := replace(pg_get_functiondef(fall[1]::regprocedure), E'\r', '');
    if position(fall[3] in quelle) > 0 then
      continue;
    end if;
    if length(quelle) - length(replace(quelle, fall[2], '')) <> length(fall[2]) then
      raise exception '%: die Stelle „%“ fehlt oder ist mehrdeutig', fall[1], fall[2];
    end if;
    execute replace(quelle, fall[2], fall[3]);
  end loop;
end;
$migration$;

-- Der Name des Bestellers ist Personenbezug: er steht in der Auskunft und geht mit der Löschung.
do $person$
declare
  quelle text;
  stelle text;
begin
  quelle := replace(pg_get_functiondef('public.person_auskunft(text,uuid,integer)'::regprocedure), E'\r', '');
  if position('bestellungen_ausgeloest' in quelle) = 0 then
    stelle := E'        where e.company_id = betrieb and e.angelegt_von_uid = p_id),\n      ''plaene_hochgeladen''';
    if length(quelle) - length(replace(quelle, stelle, '')) <> length(stelle) then
      raise exception 'person_auskunft: Endstand anders als erwartet';
    end if;
    execute replace(quelle, stelle, $neu$        where e.company_id = betrieb and e.angelegt_von_uid = p_id),
      -- M-9: Bestellungen beim Großhändler, die sie ausgelöst hat.
      'bestellungen_ausgeloest', (select count(*) from public.bestellungen b
        where b.company_id = betrieb and b.besteller_uid = p_id),
      'plaene_hochgeladen'$neu$);
  end if;

  quelle := replace(pg_get_functiondef('public.person_loeschen(text,uuid,boolean)'::regprocedure), E'\r', '');
  if position('public.bestellungen' in quelle) = 0 then
    stelle := E'      update public.beleg_versand v set von_uid = null, von_name = null\n       where v.company_id = betrieb and v.von_uid = p_id;\n';
    if length(quelle) - length(replace(quelle, stelle, '')) <> length(stelle) then
      raise exception 'person_loeschen: Endstand anders als erwartet';
    end if;
    execute replace(quelle, stelle, stelle
      || E'      -- M-9: die Bestellung bleibt als Beleg, der Name des Bestellers geht.\n'
      || E'      update public.bestellungen b set besteller_uid = null, besteller_name = null\n       where b.company_id = betrieb and b.besteller_uid = p_id;\n');
  end if;
end;
$person$;

notify pgrst, 'reload schema';
