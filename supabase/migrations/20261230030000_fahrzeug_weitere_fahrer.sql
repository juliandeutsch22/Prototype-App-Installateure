/*
  M-7 (Durchsicht 23.11.2026, Paket 25): MEHRERE PERSONEN JE FAHRZEUG.

  Bisher hatte ein Fahrzeug genau einen Standardfahrer. Wer als Zweiter im
  selben Bus fährt — Lehrling, Helfer, Tandem —, sah „Mein Fahrzeug“ nicht,
  brachte nichts dorthin zurück und buchte am Schein nicht daraus.

  Der Standardfahrer bleibt, wie er ist: aus ihm kommen die Vorbelegungen.
  Dazu kommen WEITERE FAHRER mit denselben Rechten am Bestand des Fahrzeugs.
  Ein Fahrzeug ohne Standardfahrer bleibt ein Poolfahrzeug: daraus hakt ab,
  wer eingeteilt ist.

  Geschrieben wird über `fahrzeug_speichern` (Schlüssel `weitere_fahrer`).
  Eine ältere App schickt den Schlüssel nicht — dann bleibt die Liste stehen.
*/
create table if not exists public.fahrzeug_fahrer (
  id uuid primary key default gen_random_uuid(),
  company_id text not null references public.companies(id),
  fahrzeug_id uuid not null references public.fahrzeuge(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  angelegt_am timestamptz not null default now(),
  constraint fahrzeug_fahrer_einmal unique (fahrzeug_id, user_id)
);
create index if not exists fahrzeug_fahrer_person on public.fahrzeug_fahrer (user_id);
create index if not exists fahrzeug_fahrer_betrieb on public.fahrzeug_fahrer (company_id);
comment on table public.fahrzeug_fahrer is
  'Weitere Fahrer eines Fahrzeugs neben dem Standardfahrer (M-7) — geschrieben nur über fahrzeug_speichern.';

alter table public.fahrzeug_fahrer enable row level security;
revoke all on public.fahrzeug_fahrer from public, anon, authenticated;
grant select on public.fahrzeug_fahrer to authenticated;
grant all on public.fahrzeug_fahrer to service_role;
-- Lesen wie `fahrzeuge`: wer abhakt oder zurückgibt, muss wissen, wessen Fahrzeug es ist.
drop policy if exists fahrzeug_fahrer_lesen on public.fahrzeug_fahrer;
create policy fahrzeug_fahrer_lesen on public.fahrzeug_fahrer for select to authenticated
  using (company_id = (select app.lesebetrieb()) or company_id = (select app.supportbetrieb()));

drop trigger if exists fahrzeug_fahrer_kein_support_schreiben on public.fahrzeug_fahrer;
create trigger fahrzeug_fahrer_kein_support_schreiben before insert or update or delete on public.fahrzeug_fahrer
  for each row execute function app.support_schreibt_nicht();
drop trigger if exists fahrzeug_fahrer_betrieb_fest on public.fahrzeug_fahrer;
create trigger fahrzeug_fahrer_betrieb_fest before update on public.fahrzeug_fahrer
  for each row execute function app.betrieb_unveraenderlich();

/*
  WER FÄHRT DIESES FAHRZEUG? Eine Stelle für alle Wege: Standardfahrer oder
  weiterer Fahrer.
*/
create or replace function app.faehrt(p_fahrzeug uuid, p_person uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_person is not null and (
    exists (select 1 from public.fahrzeuge f where f.id = p_fahrzeug and f.standardfahrer_uid = p_person)
    or exists (select 1 from public.fahrzeug_fahrer w where w.fahrzeug_id = p_fahrzeug and w.user_id = p_person))
$$;
revoke all on function app.faehrt(uuid, uuid) from public, anon, authenticated;

-- Dieselbe Signatur, dieselben Rechte: `umlagern`, `retoure_anlegen`, das Abholen und der Verbrauch am Schein fragen hier.
create or replace function app.eigenes_fahrzeug(p_ort uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.lagerorte o
     where o.id = p_ort and o.art = 'fahrzeug'
       and app.faehrt(o.fahrzeug_id, (select auth.uid())))
$$;

do $migration$
declare
  fall text[];
  quelle text;
  i integer;
begin
  foreach fall slice 1 in array array[
    -- Woraus der Monteur am Schein bucht.
    array['public.schein_verbrauch_vorschlag(uuid)',
      '(lager or f.standardfahrer_uid = (select auth.uid()))',
      '(lager or app.faehrt(f.id, (select auth.uid())))'],
    -- Woraus beim Abhaken der Rüstliste gebucht wird; das Poolfahrzeug bleibt.
    array['public.laden_umschalten(date, text, text, boolean, text, uuid)',
      E'(f.standardfahrer_uid is null or f.standardfahrer_uid = auth.uid()\n                or f.standardfahrer_uid = any(kopf.uids))',
      E'(f.standardfahrer_uid is null or app.faehrt(f.id, auth.uid())\n                or exists (select 1 from unnest(kopf.uids) e(person) where app.faehrt(f.id, e.person)))'],
    -- Das Speichern: die weiteren Fahrer, wenn die App sie schickt.
    array['public.fahrzeug_speichern(jsonb)',
      E'  alt public.fahrzeuge;\n',
      E'  alt public.fahrzeuge;\n  weitere uuid[];\n'],
    array['public.fahrzeug_speichern(jsonb)',
      E'  begin\n    if kennung is null then',
      E'  -- M-7: fehlt der Schlüssel (ältere App), bleiben die weiteren Fahrer, wie sie sind.\n'
      || E'  if p_fahrzeug ? ''weitere_fahrer'' then\n'
      || E'    if jsonb_typeof(p_fahrzeug -> ''weitere_fahrer'') <> ''array'' then\n'
      || E'      raise exception ''Die weiteren Fahrer sind eine Liste'' using errcode = ''22023'';\n'
      || E'    end if;\n'
      || E'    select coalesce(array_agg(distinct x::uuid) filter (where x::uuid is distinct from fahrer), ''{}'') into weitere\n'
      || E'      from jsonb_array_elements_text(p_fahrzeug -> ''weitere_fahrer'') x;\n'
      || E'    if exists (select 1 from unnest(weitere) w(person)\n'
      || E'                where not exists (select 1 from public.users u where u.id = w.person and u.company_id = betrieb)) then\n'
      || E'      raise exception ''Diese Person gibt es in diesem Betrieb nicht'' using errcode = ''23503'';\n'
      || E'    end if;\n'
      || E'  end if;\n\n'
      || E'  begin\n    if kennung is null then'],
    array['public.fahrzeug_speichern(jsonb)',
      E'      values (betrieb, ''fahrzeug'', zeichen, kennung, an);\n      return kennung;\n',
      E'      values (betrieb, ''fahrzeug'', zeichen, kennung, an);\n      perform app.fahrzeug_fahrer_setzen(betrieb, kennung, fahrer, weitere);\n      return kennung;\n'],
    array['public.fahrzeug_speichern(jsonb)',
      E'where id = ort.id;\n    end if;\n    return kennung;',
      E'where id = ort.id;\n    end if;\n    perform app.fahrzeug_fahrer_setzen(betrieb, kennung, fahrer, weitere);\n    return kennung;']
  ] loop
    quelle := replace(pg_get_functiondef(fall[1]::regprocedure), E'\r', '');
    if position(fall[3] in quelle) > 0 then
      continue;
    end if;
    -- Genau eine Stelle: zwei gleiche hießen, dass die Funktion anders gebaut ist als erwartet.
    i := (length(quelle) - length(replace(quelle, fall[2], ''))) / length(fall[2]);
    if i <> 1 then
      raise exception '%: Endstand anders als erwartet (% Stellen: %)', fall[1], i, left(fall[2], 80);
    end if;
    execute replace(quelle, fall[2], fall[3]);
  end loop;
end;
$migration$;

/*
  Datenauskunft und Löschung einer Person. Eigener Block in der Schreibweise,
  die `loeschBezeichnungen.test.ts` liest: jeder Schlüssel braucht im
  Löschdialog einen Namen.
*/
do $migration$
declare
  quelle text;
  stelle text;
begin
  quelle := replace(pg_get_functiondef('public.person_auskunft(text,uuid,integer)'::regprocedure), E'\r', '');
  if position('fahrzeuge_als_weiterer_fahrer' in quelle) = 0 then
    stelle := E'          from public.fahrzeuge f where f.company_id = betrieb and f.standardfahrer_uid = p_id),\n';
    if position(stelle in quelle) = 0 then
      raise exception 'person_auskunft: Endstand anders als erwartet';
    end if;
    execute replace(quelle, stelle, stelle || $neu$      -- M-7: Fahrzeuge, die sie als weiterer Fahrer fährt.
      'fahrzeuge_als_weiterer_fahrer', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'kennzeichen', f.kennzeichen, 'bezeichnung', f.bezeichnung, 'aktiv', f.aktiv, 'seit', w.angelegt_am)
                 order by f.kennzeichen), '[]'::jsonb)
          from public.fahrzeug_fahrer w join public.fahrzeuge f on f.id = w.fahrzeug_id
         where w.company_id = betrieb and w.user_id = p_id),
$neu$);
  end if;

  quelle := replace(pg_get_functiondef('public.person_loeschen(text,uuid,boolean)'::regprocedure), E'\r', '');
  if position('public.fahrzeug_fahrer' in quelle) = 0 then
    stelle := E'                          where f.company_id = betrieb and f.standardfahrer_uid = p_id),\n';
    if position(stelle in quelle) = 0
       or position(E'       where f.company_id = betrieb and f.standardfahrer_uid = p_id;\n' in quelle) = 0 then
      raise exception 'person_loeschen: Endstand anders als erwartet';
    end if;
    quelle := replace(quelle, stelle, stelle || $neu$      -- M-7: als weiterer Fahrer eingetragen.
      'weiterer_fahrer', (select count(*) from public.fahrzeug_fahrer w
                           where w.company_id = betrieb and w.user_id = p_id),
$neu$);
    stelle := E'       where f.company_id = betrieb and f.standardfahrer_uid = p_id;\n';
    execute replace(quelle, stelle, stelle
      || E'      delete from public.fahrzeug_fahrer w where w.company_id = betrieb and w.user_id = p_id;\n');
  end if;
end;
$migration$;

/*
  Die Liste setzen. `p_weitere` leer (null): nur aufräumen, wer jetzt
  Standardfahrer ist — zweimal dieselbe Person sagt nichts.
*/
create or replace function app.fahrzeug_fahrer_setzen(p_betrieb text, p_fahrzeug uuid, p_standard uuid, p_weitere uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.fahrzeug_fahrer w
   where w.fahrzeug_id = p_fahrzeug
     and (w.user_id = p_standard or (p_weitere is not null and w.user_id <> all (p_weitere)));
  if p_weitere is not null then
    insert into public.fahrzeug_fahrer (company_id, fahrzeug_id, user_id)
    select p_betrieb, p_fahrzeug, w from unnest(p_weitere) w
    on conflict (fahrzeug_id, user_id) do nothing;
  end if;
end;
$$;
revoke all on function app.fahrzeug_fahrer_setzen(text, uuid, uuid, uuid[]) from public, anon, authenticated;

notify pgrst, 'reload schema';
