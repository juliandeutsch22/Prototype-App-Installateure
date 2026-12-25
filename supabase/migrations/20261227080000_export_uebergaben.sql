/*
  DIE EXPORTE AN DIE KANZLEI BEKOMMEN EIN GEDÄCHTNIS
  (Durchsicht 23.11.2026, G-9).

  WAS WAR. Niemand wusste, welcher Zeitraum schon bei der Kanzlei lag. Eine
  Zahlung vom 12.09. ließ sich im Oktober löschen, und der Stapel dort stimmte
  still nicht mehr. Eine Gegenbuchung stand zweimal: erst am Tag des Stornos,
  nach dem Ausstellen der Stornorechnung noch einmal an deren Tag.

  WAS IST. `export_uebergaben` hält fest, welche Datei mit welchem Zeitraum
  übergeben wurde — auf Knopfdruck, nicht beim Laden: heruntergeladen wird
  auch zum Nachsehen. Kein hartes Sperren, die Bücher führt die Kanzlei.

  NUR ABGESCHLOSSENE ZEITRÄUME. Rechnung und Storno tragen immer den Tag, an
  dem sie entstehen; nach dem letzten Tag kommt also nichts mehr dazu. Bei
  einem laufenden Monat wäre schon die nächste Rechnung nicht mit übergeben.
  Nur ein Zahlungseingang trägt einen Tag, den jemand einträgt — deshalb gibt
  es die Nachträge.

  WAS IN DER DATEI STAND, sagt die App dazu (`p_dateien`: je Datei die Storni
  ohne Stornorechnung; Anzahl und Summe der Zahlungen); die Datenbank prüft es. Kam zwischen Zusammenstellen und
  Vermerken etwas dazwischen, weist sie ab — sonst fiele genau das durch.

  `storno_ohne_beleg`: die Rechnungen, deren Gegenbuchung ohne Stornorechnung
  übergeben wurde. Sie bleiben in diesem Zeitraum, gleich wann die
  Stornorechnung kommt (`stornoTagImExport`).

  EIN VERMERK LÄSST SICH ZURÜCKNEHMEN, mit Grund: die Regel „schon gebucht“
  darf nichts verschlucken, wenn jemand sich verklickt. Die Zeile bleibt.

  EINE ÄLTERE APP-FASSUNG löscht Zahlungen weiter direkt, ohne Grund. Das wird
  nicht abgewiesen, der Nachtrag steht dann ohne Grund da.
*/
create table if not exists public.export_uebergaben (
  id uuid primary key default gen_random_uuid(),
  company_id text not null references public.companies (id),
  art text not null,
  von date not null,
  bis date not null,
  storno_ohne_beleg uuid[] not null default '{}',
  uebergeben_am timestamptz not null default now(),
  uebergeben_von uuid,
  uebergeben_von_name text,
  zurueckgenommen_am timestamptz,
  zurueckgenommen_grund text,
  zurueckgenommen_von uuid,
  zurueckgenommen_von_name text,
  constraint export_uebergaben_art check (art in ('ausgangsbuch', 'buchungen', 'zahlungen')),
  constraint export_uebergaben_zeitraum check (von <= bis),
  constraint export_uebergaben_zuruecknahme check (
    (zurueckgenommen_am is null) = (btrim(coalesce(zurueckgenommen_grund, '')) = ''))
);
comment on table public.export_uebergaben is
  'G-9: welche Datei des Buchhaltungs-Exports mit welchem Zeitraum an die Kanzlei übergeben wurde. Schreiben nur export_uebergeben() und export_uebergabe_zuruecknehmen().';
create unique index if not exists export_uebergaben_einmal
  on public.export_uebergaben (company_id, art, von, bis) where zurueckgenommen_am is null;

create table if not exists public.export_nachtraege (
  id uuid primary key default gen_random_uuid(),
  company_id text not null references public.companies (id),
  invoice_id uuid not null references public.invoices (id) on delete cascade,
  -- Mit welcher Übergabe die Kanzlei davon erfuhr; leer = mit der nächsten.
  uebergabe_id uuid references public.export_uebergaben (id),
  vorgang text not null,
  alt jsonb,
  neu jsonb,
  grund text,
  erfasst_am timestamptz not null default now(),
  erfasst_von uuid,
  erfasst_von_name text,
  constraint export_nachtraege_vorgang check (vorgang in ('erfasst', 'geaendert', 'geloescht'))
);
comment on table public.export_nachtraege is
  'G-9: Zahlungen, die in einem schon übergebenen Zeitraum erfasst, geändert oder gelöscht wurden. Schreibt nur der Auslöser an zahlungseingaenge.';
create index if not exists export_nachtraege_betrieb on public.export_nachtraege (company_id, erfasst_am);
create index if not exists export_nachtraege_rechnung on public.export_nachtraege (invoice_id);
create index if not exists export_nachtraege_uebergabe on public.export_nachtraege (uebergabe_id);

alter table public.export_uebergaben enable row level security;
alter table public.export_nachtraege enable row level security;
revoke all on public.export_uebergaben, public.export_nachtraege from public, anon, authenticated;
grant select on public.export_uebergaben, public.export_nachtraege to authenticated;
grant all on public.export_uebergaben, public.export_nachtraege to service_role;

drop policy if exists export_uebergaben_lesen on public.export_uebergaben;
create policy export_uebergaben_lesen on public.export_uebergaben for select to authenticated using (
  (company_id = (select app.lesebetrieb()) and (select app.ist_buch_oder_spitze()))
  or company_id = (select app.supportbetrieb()));
drop policy if exists export_nachtraege_lesen on public.export_nachtraege;
create policy export_nachtraege_lesen on public.export_nachtraege for select to authenticated using (
  (company_id = (select app.lesebetrieb()) and (select app.ist_buch_oder_spitze()))
  or company_id = (select app.supportbetrieb()));

-- Riegel wie an jeder Tabelle eines Betriebs: ein Supportzugang mit „ansehen“ schreibt nichts.
drop trigger if exists support_schreibt_nicht on public.export_uebergaben;
create trigger support_schreibt_nicht
  before insert or update or delete on public.export_uebergaben
  for each row execute function app.support_schreibt_nicht();
drop trigger if exists support_schreibt_nicht on public.export_nachtraege;
create trigger support_schreibt_nicht
  before insert or update or delete on public.export_nachtraege
  for each row execute function app.support_schreibt_nicht();

/** Liegt dieser Tag in einem übergebenen Zahlungsstapel? */
create or replace function app.zahlungstag_uebergeben(p_betrieb text, p_tag date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.export_uebergaben u
     where u.company_id = p_betrieb and u.art = 'zahlungen' and u.zurueckgenommen_am is null
       and p_tag between u.von and u.bis);
$$;
revoke all on function app.zahlungstag_uebergeben(text, date) from public, anon, authenticated;

create or replace function public.export_uebergeben(
  p_dateien jsonb, p_von date, p_bis date, p_zahlungen integer, p_zahlungen_summe numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Nicht der Support: `lesebetrieb` ist der eigene Betrieb.
  betrieb text := app.lesebetrieb();
  wer text;
  datei record;
  storni uuid[];
  vermerk uuid;
begin
  if betrieb is null or not coalesce(app.ist_buch_oder_spitze(), false) then
    raise exception 'Eine Übergabe vermerkt, wer im Betrieb den Export macht.' using errcode = '42501';
  end if;
  if coalesce(jsonb_typeof(p_dateien), '') <> 'object' or p_dateien = '{}'::jsonb then
    raise exception 'Bitte angeben, welche Dateien übergeben wurden.' using errcode = '22023';
  end if;
  if p_von is null or p_bis is null or p_von > p_bis then
    raise exception 'Der Zeitraum ist nicht vollständig.' using errcode = '22023';
  end if;
  if p_bis >= (now() at time zone 'Europe/Vienna')::date then
    raise exception 'Der Zeitraum läuft noch — was bis zu seinem Ende dazukommt, wäre nicht übergeben. Vermerkt wird er ab dem Tag danach.'
      using errcode = '22023';
  end if;

  -- Wartet auf Zahlungen, die gerade gespeichert werden, und hält neue bis zum Vermerk an.
  perform pg_advisory_xact_lock(hashtext('export_uebergabe:' || betrieb));

  if p_dateien ? 'zahlungen' and not exists (
    select 1 from (
      select count(*) as anzahl, coalesce(sum(z.betrag), 0) as summe
        from public.zahlungseingaenge z
       where z.company_id = betrieb and z.datum between p_von and p_bis) s
     where s.anzahl = p_zahlungen and s.summe = p_zahlungen_summe) then
    raise exception 'Seit dem Zusammenstellen hat sich bei den Zahlungen etwas geändert — bitte den Zeitraum neu zusammenstellen und die Datei neu laden.'
      using errcode = '40001';
  end if;
  select u.name into wer from public.users u where u.id = (select auth.uid());
  for datei in select d.key as art, d.value as ids from jsonb_each(p_dateien) d loop
    select coalesce(array_agg(x.id::uuid), '{}') into storni from jsonb_array_elements_text(datei.ids) x(id);
    if exists (
      select 1 from unnest(storni) s(id)
       where not exists (
         select 1 from public.invoices i
          where i.id = s.id and i.company_id = betrieb and i.payment_status = 'Storniert'
            and (i.cancelled_at at time zone 'Europe/Vienna')::date between p_von and p_bis)) then
      raise exception 'Seit dem Zusammenstellen hat sich bei den Storni etwas geändert — bitte den Zeitraum neu zusammenstellen und die Dateien neu laden.'
        using errcode = '40001';
    end if;
    if exists (select 1 from public.export_uebergaben u
                where u.company_id = betrieb and u.art = datei.art and u.von = p_von and u.bis = p_bis
                  and u.zurueckgenommen_am is null) then
      raise exception 'Dieser Zeitraum ist schon als übergeben vermerkt.' using errcode = '23505';
    end if;
    insert into public.export_uebergaben (company_id, art, von, bis, storno_ohne_beleg, uebergeben_von, uebergeben_von_name)
    values (betrieb, datei.art, p_von, p_bis, storni, (select auth.uid()), wer)
    returning id into vermerk;
    if datei.art = 'zahlungen' then
      update public.export_nachtraege n set uebergabe_id = vermerk
       where n.company_id = betrieb and n.uebergabe_id is null;
    end if;
  end loop;
end;
$$;
revoke all on function public.export_uebergeben(jsonb, date, date, integer, numeric) from public, anon;
grant execute on function public.export_uebergeben(jsonb, date, date, integer, numeric) to authenticated;

create or replace function public.export_uebergabe_zuruecknehmen(p_uebergabe uuid, p_grund text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.lesebetrieb();
begin
  if betrieb is null or not coalesce(app.ist_buch_oder_spitze(), false) then
    raise exception 'Einen Vermerk nimmt zurück, wer im Betrieb den Export macht.' using errcode = '42501';
  end if;
  if btrim(coalesce(p_grund, '')) = '' then
    raise exception 'Bitte einen Grund angeben — er steht am Vermerk.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext('export_uebergabe:' || betrieb));
  update public.export_uebergaben u
     set zurueckgenommen_am = now(), zurueckgenommen_grund = btrim(p_grund),
         zurueckgenommen_von = (select auth.uid()),
         zurueckgenommen_von_name = (select x.name from public.users x where x.id = (select auth.uid()))
   where u.id = p_uebergabe and u.company_id = betrieb and u.zurueckgenommen_am is null;
  if not found then
    raise exception 'Diesen Vermerk gibt es nicht mehr — bitte neu laden.' using errcode = 'P0002';
  end if;
  -- Was mit dieser Übergabe mitging, hat die Kanzlei nun nicht: es geht mit der nächsten.
  update public.export_nachtraege n set uebergabe_id = null
   where n.uebergabe_id = p_uebergabe and n.company_id = betrieb;
end;
$$;
revoke all on function public.export_uebergabe_zuruecknehmen(uuid, text) from public, anon;
grant execute on function public.export_uebergabe_zuruecknehmen(uuid, text) to authenticated;

/**
 * Hält fest, was sich an einem übergebenen Zahlungsstapel ändert. Als
 * Auslöser, nicht in der App: Zahlungen entstehen an vielen Stellen
 * (Fenster, Kontoauszug, Umbuchung, Skonto), und eine vergessene fehlte der
 * Kanzlei. Den Grund reicht `zahlung_loeschen` in dieser Transaktion herein.
 */
create or replace function app.zahlung_nachtrag()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := coalesce(new.company_id, old.company_id);
begin
  perform pg_advisory_xact_lock_shared(hashtext('export_uebergabe:' || betrieb));
  if tg_op = 'UPDATE' and (new.datum, new.betrag, new.art, new.geldweg, new.invoice_id)
     is not distinct from (old.datum, old.betrag, old.art, old.geldweg, old.invoice_id) then
    return null;
  end if;
  if (tg_op <> 'INSERT' and app.zahlungstag_uebergeben(betrieb, old.datum))
     or (tg_op <> 'DELETE' and app.zahlungstag_uebergeben(betrieb, new.datum)) then
    insert into public.export_nachtraege (company_id, invoice_id, vorgang, alt, neu, grund, erfasst_von, erfasst_von_name)
    values (
      betrieb, coalesce(new.invoice_id, old.invoice_id),
      case tg_op when 'INSERT' then 'erfasst' when 'DELETE' then 'geloescht' else 'geaendert' end,
      case when tg_op <> 'INSERT' then jsonb_build_object('datum', old.datum, 'betrag', old.betrag, 'art', old.art) end,
      case when tg_op <> 'DELETE' then jsonb_build_object('datum', new.datum, 'betrag', new.betrag, 'art', new.art) end,
      nullif(current_setting('app.nachtrag_grund', true), ''),
      (select auth.uid()), (select u.name from public.users u where u.id = (select auth.uid())));
  end if;
  return null;
end;
$$;
revoke all on function app.zahlung_nachtrag() from public, anon, authenticated;
drop trigger if exists zahlungen_nachtrag on public.zahlungseingaenge;
create trigger zahlungen_nachtrag after insert or update or delete on public.zahlungseingaenge
  for each row execute function app.zahlung_nachtrag();

/** Einen Zahlungseingang löschen — aus einem übergebenen Zeitraum nur mit Grund. */
create or replace function public.zahlung_loeschen(p_zahlung uuid, p_grund text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Wie die Leseregel und das direkte Löschen: der eigene Betrieb, oder der des mitarbeitenden Supports.
  zahlung public.zahlungseingaenge;
begin
  if not coalesce(app.ist_buch_oder_spitze(), false) then
    raise exception 'Zahlungen löscht, wer sie im Betrieb erfasst.' using errcode = '42501';
  end if;
  select * into zahlung from public.zahlungseingaenge z
   where z.id = p_zahlung and z.company_id in (app.lesebetrieb(), app.supportbetrieb());
  if zahlung.id is null then
    raise exception 'Diese Zahlung gibt es nicht mehr — bitte neu laden.' using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock_shared(hashtext('export_uebergabe:' || zahlung.company_id));
  if btrim(coalesce(p_grund, '')) = '' and app.zahlungstag_uebergeben(zahlung.company_id, zahlung.datum) then
    raise exception 'Der Zahlungsstapel mit diesem Eingang ist schon an die Kanzlei übergeben — bitte einen Grund angeben, er geht als Nachtrag mit.'
      using errcode = '22023';
  end if;
  perform set_config('app.nachtrag_grund', btrim(coalesce(p_grund, '')), true);
  delete from public.zahlungseingaenge z where z.id = p_zahlung;
  perform set_config('app.nachtrag_grund', '', true);
end;
$$;
revoke all on function public.zahlung_loeschen(uuid, text) from public, anon;
grant execute on function public.zahlung_loeschen(uuid, text) to authenticated;

-- Datenauskunft und der Bericht nach dem Entfernen einer Person.
do $migration$
declare
  stelle text[];
  quelle text;
begin
  foreach stelle slice 1 in array array[
    array['public.person_auskunft(text, uuid, integer)',
      E'      ''mahnungen_zurueckgenommen'', (select',
      E'      ''exporte_uebergeben'', (select count(*) from public.export_uebergaben u\n'
      '        where u.company_id = betrieb and p_id in (u.uebergeben_von, u.zurueckgenommen_von)),\n'
      '      ''export_nachtraege'', (select count(*) from public.export_nachtraege n\n'
      '        where n.company_id = betrieb and n.erfasst_von = p_id),\n'
      '      ''mahnungen_zurueckgenommen'', (select'],
    array['public.person_auskunft(text, uuid, integer)',
      E'                 ''mahnungen'', (\n',
      E'                 ''zahlungen_nachgemeldet'', (\n'
      '                   select coalesce(jsonb_agg(jsonb_build_object(\n'
      '                            ''vorgang'', n.vorgang, ''alt'', n.alt, ''neu'', n.neu, ''grund'', n.grund, ''am'', n.erfasst_am)\n'
      '                            order by n.erfasst_am), ''[]''::jsonb)\n'
      '                     from public.export_nachtraege n where n.invoice_id = r.id),\n'
      '                 ''mahnungen'', (\n'],
    array['public.person_loeschen(text, uuid, boolean)',
      'p_id in (m.gemahnt_von, m.zurueckgenommen_von)
        union all
',
      'p_id in (m.gemahnt_von, m.zurueckgenommen_von)
        union all
        select jsonb_build_object(''was'', ''Übergaben an die Kanzlei und Nachträge'', ''anzahl'', count(*),
                                  ''bis'', max(app.aufbewahrt_bis(x.tag)), ''grund'', rechtsgrund)
          from (select u.bis as tag from public.export_uebergaben u
                 where u.company_id = betrieb and p_id in (u.uebergeben_von, u.zurueckgenommen_von)
                union all
                select (n.erfasst_am at time zone ''Europe/Vienna'')::date from public.export_nachtraege n
                 where n.company_id = betrieb and n.erfasst_von = p_id) x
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
