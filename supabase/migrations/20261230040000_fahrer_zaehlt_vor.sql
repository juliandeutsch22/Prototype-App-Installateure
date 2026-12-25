/*
  E-B11 (Durchsicht 23.11.2026, Paket 25): DER FAHRER ZÄHLT SEIN FAHRZEUG VOR.

  Bisher zählte und buchte nur die Verwaltung oder die Leitung. Für das BUCHEN
  bleibt das so — es ist die Kontrolle. Das ZÄHLEN darf, wo der Betrieb es
  einschaltet, auch wer das Fahrzeug fährt (Standardfahrer und weitere
  Fahrer, M-7): er steht davor, das Büro nicht.

  Er zählt auf derselben Zählliste wie das Lager. Ab Werk ist es aus, dann
  ist alles wie bisher.
*/
alter table public.companies
  add column if not exists lager_fahrer_zaehlt boolean not null default false;
comment on column public.companies.lager_fahrer_zaehlt is
  'Der Fahrer zählt sein Fahrzeug vor, gebucht wird im Lager (E-B11). Setzt die Spitze (Regel companies_aendern).';

alter table public.inventuren
  add column if not exists vorgezaehlt_am timestamptz;
comment on column public.inventuren.vorgezaehlt_am is
  'Der Fahrer hat seine Zählung abgegeben (E-B11). Wer gezählt hat, steht an den Zeilen.';

/** Zählen: wie `app.inventur_recht` — dazu der Fahrer am eigenen Fahrzeug, wenn der Betrieb es erlaubt. */
create or replace function app.faehrt_und_zaehlt(p_betrieb text, p_ort uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(app.betriebsmitglied(p_betrieb)
    and (select c.lager_fahrer_zaehlt from public.companies c where c.id = p_betrieb)
    and app.eigenes_fahrzeug(p_ort), false)
$$;
revoke all on function app.faehrt_und_zaehlt(text, uuid) from public, anon, authenticated;

create or replace function app.inventur_zaehlrecht(p_betrieb text, p_ort uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.faehrt_und_zaehlt(p_betrieb, p_ort) then
    perform app.inventur_recht(p_betrieb);
  end if;
end;
$$;
revoke all on function app.inventur_zaehlrecht(text, uuid) from public, anon, authenticated;

do $migration$
declare
  fall text[];
  quelle text;
  i integer;
begin
  foreach fall slice 1 in array array[
    array['public.inventur_zaehlen(uuid, numeric)',
      'perform app.inventur_recht(inv.company_id);',
      'perform app.inventur_zaehlrecht(inv.company_id, inv.lagerort_id);'],
    array['public.inventur_artikel_hinzufuegen(uuid, uuid)',
      'perform app.inventur_recht(inv.company_id);',
      'perform app.inventur_zaehlrecht(inv.company_id, inv.lagerort_id);'],
    array['public.inventur_laden(uuid)',
      'or inv.company_id is not distinct from app.supportbetrieb())',
      E'or inv.company_id is not distinct from app.supportbetrieb()\n             or app.faehrt_und_zaehlt(inv.company_id, inv.lagerort_id))'],
    array['public.inventur_listen(integer)',
      '''gebucht_am'', i.gebucht_am,',
      '''vorgezaehlt_am'', i.vorgezaehlt_am, ''gebucht_am'', i.gebucht_am,'],
    /*
      Beim Ergänzen gefunden: lag ein Artikel noch nie am Ort, war sein Soll in
      der Vorschau „0“ und beim Buchen „0.000“ (das Sperren legt die Zeile an).
      Der Stand verglich den Text — das erste Buchen meldete „inzwischen wurde
      gezählt“, obwohl niemand gezählt hatte. Verglichen wird jetzt die Zahl.
    */
    array['app.inventur_lage(uuid)',
      'e ->> ''zeitpunkt'', e ->> ''soll'', e ->> ''ueberholt''',
      'e ->> ''zeitpunkt'', trim_scale((e ->> ''soll'')::numeric), e ->> ''ueberholt''']
  ] loop
    quelle := replace(pg_get_functiondef(fall[1]::regprocedure), E'\r', '');
    if position(fall[3] in quelle) > 0 then
      continue;
    end if;
    i := (length(quelle) - length(replace(quelle, fall[2], ''))) / length(fall[2]);
    if i <> 1 then
      raise exception '%: Endstand anders als erwartet (% Stellen: %)', fall[1], i, left(fall[2], 80);
    end if;
    execute replace(quelle, fall[2], fall[3]);
  end loop;
end;
$migration$;

/*
  DIE OFFENEN ZÄHLLISTEN DES EIGENEN FAHRZEUGS — auch solche, die das Lager
  angelegt hat. `inventuren` selbst liest der Monteur nicht.
*/
create or replace function public.fahrzeug_zaehllisten(p_ort uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  betrieb text := app.lesebetrieb();
begin
  if not app.faehrt_und_zaehlt(betrieb, p_ort) then
    raise exception 'Sein Fahrzeug zählt vor, wer es fährt — wenn der Betrieb es erlaubt' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', i.id, 'ort', i.lagerort_id, 'ort_name', app.ort_name(i.company_id, i.lagerort_id),
             'bezeichnung', i.bezeichnung, 'stichtag', i.stichtag, 'zustand', i.zustand,
             'angelegt_am', i.angelegt_am, 'angelegt_von_name', i.angelegt_von_name, 'vorgezaehlt_am', i.vorgezaehlt_am,
             'artikel', (select count(*) from public.inventur_zeilen z where z.inventur_id = i.id),
             'gezaehlt', (select count(*) from public.inventur_zeilen z where z.inventur_id = i.id and z.gezaehlt is not null))
             order by i.angelegt_am desc)
      from public.inventuren i
     where i.company_id = betrieb and i.lagerort_id = p_ort and i.zustand = 'offen'), '[]'::jsonb);
end;
$$;
revoke all on function public.fahrzeug_zaehllisten(uuid) from public, anon;
grant execute on function public.fahrzeug_zaehllisten(uuid) to authenticated, service_role;

/*
  ZU ZÄHLEN BEGINNEN: gibt es für das Fahrzeug schon eine offene Liste, wird
  auf ihr weitergezählt — zwei Listen für denselben Bus zählten aneinander
  vorbei. Sonst entsteht eine mit allem, was das System dort führt. Auch aus
  einem leeren Fahrzeug: was darin liegt, ergänzt „Artikel hinzufügen“.
*/
create or replace function public.fahrzeug_zaehlen(p_ort uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.arbeitsbetrieb();
  ort public.lagerorte;
  kennung uuid;
begin
  if not app.faehrt_und_zaehlt(betrieb, p_ort) then
    raise exception 'Sein Fahrzeug zählt vor, wer es fährt — wenn der Betrieb es erlaubt' using errcode = '42501';
  end if;
  perform app.lagerort_wahl_pruefen(betrieb);
  -- Zwei Fahrer drücken zugleich: der zweite wartet hier und findet dann die Liste des ersten.
  select * into ort from public.lagerorte o where o.id = p_ort and o.company_id = betrieb for update;
  if not ort.aktiv then
    raise exception 'Der Lagerort „%“ ist stillgelegt', ort.bezeichnung using errcode = '55000';
  end if;
  select i.id into kennung from public.inventuren i
   where i.lagerort_id = ort.id and i.zustand = 'offen'
   order by i.angelegt_am desc limit 1;
  if kennung is not null then
    return kennung;
  end if;
  insert into public.inventuren (company_id, lagerort_id, auswahl, angelegt_von, angelegt_von_name)
  values (betrieb, ort.id, jsonb_build_object('umfang', 'bestand', 'warengruppe', null, 'suche', null),
          auth.uid(), (select u.name from public.users u where u.id = auth.uid()))
  returning id into kennung;
  insert into public.inventur_zeilen (company_id, inventur_id, lagerort_id, material_id)
  select betrieb, kennung, ort.id, b.material_id
    from public.lagerbestaende b where b.lagerort_id = ort.id and b.menge > 0
  on conflict (lagerort_id, material_id) where offen do nothing;
  return kennung;
end;
$$;
revoke all on function public.fahrzeug_zaehlen(uuid) from public, anon;
grant execute on function public.fahrzeug_zaehlen(uuid) to authenticated, service_role;

/** Die Zählung abgeben: ab jetzt wartet sie auf das Buchen im Lager. Ändern geht bis dahin. */
create or replace function public.inventur_abgeben(p_inventur uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  inv public.inventuren;
  wann timestamptz;
begin
  select * into inv from public.inventuren i where i.id = p_inventur for update;
  perform app.inventur_zaehlrecht(inv.company_id, inv.lagerort_id);
  if inv.zustand <> 'offen' then
    raise exception 'Diese Zählliste ist schon gebucht' using errcode = '55000';
  end if;
  if not exists (select 1 from public.inventur_zeilen z where z.inventur_id = p_inventur and z.gezaehlt is not null) then
    raise exception 'Auf dieser Liste ist noch nichts gezählt.' using errcode = '55000';
  end if;
  update public.inventuren i set vorgezaehlt_am = now() where i.id = p_inventur returning i.vorgezaehlt_am into wann;
  return wann;
end;
$$;
revoke all on function public.inventur_abgeben(uuid) from public, anon;
grant execute on function public.inventur_abgeben(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
