/*
  DAS SCHEMA DER RECHNUNGSNUMMER JE BETRIEB (Durchsicht 23.11.2026, G-12, N-G-3).

  WAS WAR: Vorsatz, Jahr und eine laufende Nummer, die jedes Jahr bei 1001
  beginnt — für jeden Betrieb gleich. Wer aus einem anderen Programm kommt und
  ab 1 oder über die Jahre durchlaufend zählt, konnte nur die allererste
  Nummer wählen; ab dem nächsten Jänner galt wieder 1001.

  EIN SCHEMA GILT AB EINEM JAHR. `companies.nummernschema` ist eine kurze
  Liste [{ab, beginn, durchlaufend}]; für ein Jahr gilt der letzte Eintrag
  davor, ohne Eintrag das Schema von bisher (1001 je Jahr). So bleibt lesbar,
  nach welcher Regel ein vergangenes Jahr gezählt hat — die Lückenprüfung des
  Exports braucht das —, und keine ausgestellte Nummer ändert sich.

  UMGESTELLT WIRD NIE MITTEN IM KREIS. `nummernschema_setzen` legt das Jahr
  selbst fest: steht heuer noch keine Rechnung, gilt es sofort, sonst ab dem
  nächsten 1. Jänner. Deshalb schreibt nur sie in die Spalte.

  DURCHLAUFEND heißt: ein Kreis ohne Jahr, im Zähler mit Jahr 0, und eine
  Nummer ohne Jahr („RE-1043“).
*/
create or replace function app.nummernschema_gueltig(p jsonb)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) <= 100 and not exists (
    select 1 from jsonb_array_elements(p) e
     where jsonb_typeof(e) <> 'object'
        or jsonb_typeof(e -> 'ab') is distinct from 'number'
        or jsonb_typeof(e -> 'beginn') is distinct from 'number'
        or jsonb_typeof(e -> 'durchlaufend') is distinct from 'boolean'
        or (e ->> 'ab') !~ '^20[0-9]{2}$'
        or (e ->> 'beginn') !~ '^[1-9][0-9]{0,6}$'
  )
$$;
revoke all on function app.nummernschema_gueltig(jsonb) from public, anon;
grant execute on function app.nummernschema_gueltig(jsonb) to authenticated, service_role;

alter table public.companies
  add column if not exists nummernschema jsonb not null default '[]'::jsonb;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'companies_nummernschema' and conrelid = 'public.companies'::regclass) then
    alter table public.companies add constraint companies_nummernschema check (app.nummernschema_gueltig(nummernschema));
  end if;
end;
$$;
comment on column public.companies.nummernschema is
  'G-12: Schema der Rechnungsnummer ab einem Jahr, [{ab, beginn, durchlaufend}]; leer = 1001 je Jahr. Geschrieben nur über nummernschema_setzen().';

/** Beginn und Kreis der Rechnungsnummern eines Jahres; `kreis` 0 = durchlaufend. */
create or replace function app.rechnungskreis(p_betrieb text, p_jahr integer, out kreis integer, out beginn integer)
language sql
stable
security definer
set search_path = ''
as $$
  select case when coalesce((s.e ->> 'durchlaufend')::boolean, false) then 0 else p_jahr end,
         coalesce((s.e ->> 'beginn')::integer, 1001)
    from (select 1) eins
    left join lateral (
      select e from public.companies c, jsonb_array_elements(c.nummernschema) e
       where c.id = p_betrieb and (e ->> 'ab')::integer <= p_jahr
       order by (e ->> 'ab')::integer desc limit 1) s on true
$$;
revoke all on function app.rechnungskreis(text, integer) from public, anon, authenticated;

/**
 * Die Rechnungsnummer als Text, im Schema des eigenen Betriebs — die Form baut
 * nur die Datenbank. Aufrufbar, weil `rechnung_ausstellen` mit den Rechten
 * dessen läuft, der ausstellt; vergeben wird hier nichts.
 */
create or replace function app.rechnungsnummer_text(p_praefix text, p_jahr integer, p_lfd integer)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when coalesce(p_praefix, '') = '' then '' else p_praefix || '-' end
         || case when k.kreis = 0 then '' else k.kreis::text || '-' end
         || lpad(p_lfd::text, greatest(4, length(p_lfd::text)), '0')
    from app.rechnungskreis(app.arbeitsbetrieb(), p_jahr) k
$$;
revoke all on function app.rechnungsnummer_text(text, integer, integer) from public, anon;
grant execute on function app.rechnungsnummer_text(text, integer, integer) to authenticated;

/**
 * Das Schema umstellen. Antwort: das Jahr, ab dem es gilt.
 */
create or replace function public.nummernschema_setzen(p_beginn integer, p_durchlaufend boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.arbeitsbetrieb();
  jahr integer := extract(year from (now() at time zone 'Europe/Vienna'))::integer;
  heuer date := make_date(jahr, 1, 1);
  ab integer;
  stand integer;
  hoechste bigint;
  davor record;
  neu jsonb;
begin
  if betrieb is null or not app.angemeldet() then
    raise exception 'Nicht angemeldet' using errcode = '42501';
  end if;
  if app.ist_plattform() or not app.ist_spitze() then
    raise exception 'Das Schema der Rechnungsnummern legt die Geschäftsführung oder Administration fest'
      using errcode = '42501';
  end if;
  if p_durchlaufend is null or p_beginn is null or p_beginn not between 1 and 9999999 then
    raise exception 'Der Beginn ist eine ganze Zahl von 1 bis 9999999.' using errcode = '22023';
  end if;

  -- Wer gerade eine Nummer zieht, hält dieselbe Sperre geteilt: das Schema wechselt nie zwischen Lesen und Vergeben.
  perform pg_advisory_xact_lock(hashtext('nummernschema:' || betrieb));

  -- Steht heuer schon eine Rechnung oder Stornorechnung, zählt das Jahr zu Ende, wie es begann.
  ab := jahr;
  if app.hoechste_lfd('invoices', betrieb, jahr) > 0
     or exists (select 1 from public.invoices i
                 where i.company_id = betrieb
                   and (i.invoice_date >= heuer
                        or (i.storno_nummer is not null and (i.storno_am at time zone 'Europe/Vienna')::date >= heuer))) then
    ab := jahr + 1;
  end if;

  if p_durchlaufend then
    select c.stand into stand from public.number_counters c
     where c.company_id = betrieb and c.art = 'invoices' and c.jahr = 0;
    if coalesce(stand, 0) = 0 then
      /*
        EINE NUMMER OHNE JAHR KANN ES SCHON GEBEN — aus der Zeit vor der
        App übernommen oder von Hand. Der neue Kreis darf nicht in sie laufen.
      */
      select max((regexp_match(n, '(\d+)$'))[1]::bigint) into hoechste
        from public.invoices i cross join lateral (values (i.invoice_number), (i.storno_nummer)) v(n)
       where i.company_id = betrieb and n ~ '(?:^|-)\d{1,9}$' and n !~ '(?:^|-)\d{4}-\d+$';
      if hoechste >= p_beginn then
        raise exception 'Ohne Jahr gibt es schon Rechnungsnummern bis %. Der Beginn muss darüber liegen.', hoechste
          using errcode = '22023';
      end if;
    end if;
  end if;

  select k.kreis = 0 as durchlaufend, k.beginn into davor from app.rechnungskreis(betrieb, ab - 1) k;
  select coalesce(jsonb_agg(e order by (e ->> 'ab')::integer), '[]'::jsonb) into neu
    from public.companies c, jsonb_array_elements(c.nummernschema) e
   where c.id = betrieb and (e ->> 'ab')::integer < ab;
  -- Dasselbe wie davor heißt: eine geplante Umstellung ist zurückgenommen. Durchlaufend weiterzuzählen kennt keinen neuen Beginn.
  if davor.durchlaufend is distinct from p_durchlaufend
     or (not p_durchlaufend and davor.beginn is distinct from p_beginn) then
    neu := neu || jsonb_build_array(jsonb_build_object('ab', ab, 'beginn', p_beginn, 'durchlaufend', p_durchlaufend));
  end if;

  perform set_config('app.nummernschema_setzen', betrieb, true);
  update public.companies set nummernschema = neu where id = betrieb;
  perform set_config('app.nummernschema_setzen', '', true);
  return ab;
end;
$$;
revoke all on function public.nummernschema_setzen(integer, boolean) from public, anon;
grant execute on function public.nummernschema_setzen(integer, boolean) to authenticated;

create or replace function app.nummernschema_geschuetzt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.nummernschema is distinct from old.nummernschema
     and coalesce(current_setting('app.nummernschema_setzen', true), '') <> new.id
     and not app.ist_dienst() then
    raise exception 'Das Schema der Rechnungsnummern wird nur über seine eigene Einstellung umgestellt'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function app.nummernschema_geschuetzt() from public, anon, authenticated;
drop trigger if exists companies_nummernschema on public.companies;
create trigger companies_nummernschema before update of nummernschema on public.companies
  for each row execute function app.nummernschema_geschuetzt();

/*
  VIER FUNKTIONEN VERGEBEN ODER ZEIGEN RECHNUNGSNUMMERN — gezielter
  Textersatz am Endstand; fehlt eine Stelle, bricht die Migration ab.
*/
do $migration$
declare
  stelle text[];
  quelle text;
begin
  foreach stelle slice 1 in array array[
    array['app.naechste_nummer_kern(text, text, integer, integer)',
      E'  letzte integer;\n  neu integer;\nbegin\n',
      E'  letzte integer;\n  neu integer;\n  -- Kreis und Beginn der Rechnungsnummern stellt der Betrieb ein (G-12); Jahr 0 ist der durchlaufende Kreis.\n'
      '  beginn integer := 1;\nbegin\n'
      '  if p_art = ''invoices'' then\n'
      '    perform pg_advisory_xact_lock_shared(hashtext(''nummernschema:'' || p_betrieb));\n'
      '    select k.kreis, k.beginn into p_jahr, beginn from app.rechnungskreis(p_betrieb, p_jahr) k;\n'
      '  end if;\n\n'],
    -- Wer genau die nächste Nummer wünscht, bekommt sie — auch am Anfang eines Kreises.
    array['app.naechste_nummer_kern(text, text, integer, integer)',
      E'  if p_wunsch is null or (letzte > 0 and p_wunsch = letzte + 1) then\n',
      E'  if p_wunsch is null or p_wunsch = (case when letzte > 0 then letzte + 1 else beginn end) then\n'],
    array['app.naechste_nummer_kern(text, text, integer, integer)',
      E'             when p_art = ''invoices'' then 1001\n             else 1\n',
      E'             else beginn\n'],
    array['app.naechste_nummer_kern(text, text, integer, integer)',
      E'        to_char(p_wunsch, ''FM0000''), to_char(letzte + 1, ''FM0000'')\n',
      E'        lpad(p_wunsch::text, greatest(4, length(p_wunsch::text)), ''0''),\n'
      '        lpad((letzte + 1)::text, greatest(4, length((letzte + 1)::text)), ''0'')\n'],
    -- N-G-3: im neuen Kreis nannte die Abweisung „0001“, gezogen wurde der Beginn.
    array['app.naechste_nummer_kern(text, text, integer, integer)',
      E'        to_char(letzte + 1, ''FM0000'')\n        using errcode = ''22023'';',
      E'        lpad((case when letzte > 0 then letzte + 1 else beginn end)::text,\n'
      '             greatest(4, length((case when letzte > 0 then letzte + 1 else beginn end)::text)), ''0'')\n'
      '        using errcode = ''22023'';'],
    array['public.naechste_nummern(integer)',
      E'           when a.art = ''invoices'' then 1001\n           else 1\n         end\n'
      '    from (values (''invoices''), (''quotes''), (''projects'')) a(art)\n',
      E'           when a.art = ''invoices'' then k.beginn\n           else 1\n         end\n'
      '    from (values (''invoices''), (''quotes''), (''projects'')) a(art)\n'
      '    cross join app.rechnungskreis(app.arbeitsbetrieb(), p_jahr) k\n'],
    array['public.naechste_nummern(integer)',
      E'c.art = a.art and c.jahr = p_jahr\n',
      E'c.art = a.art\n     and c.jahr = case when a.art = ''invoices'' then k.kreis else p_jahr end\n'],
    array['public.rechnung_ausstellen(jsonb, jsonb, jsonb, text, integer, integer, boolean, uuid)',
      E'  nummer := case when coalesce(p_praefix, '''') = '''' then '''' else p_praefix || ''-'' end\n'
      '         || jahr::text || ''-''\n'
      '         || case when lfd >= 10000 then lfd::text else lpad(lfd::text, 4, ''0'') end;\n',
      E'  nummer := app.rechnungsnummer_text(p_praefix, jahr, lfd);\n'],
    array['public.stornorechnung_ausstellen(uuid, text)',
      E'  nummer := case when coalesce(p_praefix, '''') = '''' then '''' else p_praefix || ''-'' end\n'
      '         || jahr::text || ''-''\n'
      '         || case when lfd >= 10000 then lfd::text else lpad(lfd::text, 4, ''0'') end;\n',
      E'  nummer := app.rechnungsnummer_text(p_praefix, jahr, lfd);\n']
  ] loop
    quelle := pg_get_functiondef(stelle[1]::regprocedure);
    if position(stelle[3] in quelle) > 0 then continue; end if;
    if position(stelle[2] in quelle) = 0 then
      raise exception 'Nummernschema: Stelle in % nicht gefunden: %', stelle[1], left(stelle[2], 80);
    end if;
    execute replace(quelle, stelle[2], stelle[3]);
  end loop;
end;
$migration$;
