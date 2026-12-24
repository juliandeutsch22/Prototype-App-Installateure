-- DIE UID-PRÜFUNG HAT EINE OBERGRENZE (Durchsicht 23.11.2026, N-S-5; E-B8).
--
-- `uid-pruefen` fragt VIES bei jedem Aufruf. Begrenzt war nichts: ein Konto
-- konnte die Adresse des Dienstes so oft abfragen, bis VIES sie für alle
-- Betriebe sperrt. Dieselben Zahlen wie beim Belegversand: 30 je Person und
-- Stunde, 100 je Betrieb und Stunde, 400 je Betrieb und Tag.
--
-- Eine Zeile lebt einen Tag, dann räumt der stündliche Lauf sie weg.
create table if not exists app.uid_pruefung_versuche (
  id bigint generated always as identity primary key,
  company_id text not null references public.companies(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  am timestamptz not null default now()
);
create index if not exists uid_pruefung_versuche_betrieb on app.uid_pruefung_versuche (company_id, am);
create index if not exists uid_pruefung_versuche_person on app.uid_pruefung_versuche (user_id);
alter table app.uid_pruefung_versuche enable row level security;
revoke all on app.uid_pruefung_versuche from public, anon, authenticated, service_role;

select cron.schedule('uid-versuche-raeumen', '37 * * * *',
  $$delete from app.uid_pruefung_versuche where am < now() - interval '1 day'$$);

/*
  DIE BEDINGUNGEN STEHEN FÜR SICH, GEZÄHLT WIRD NUR VOR DER ABFRAGE.
  `uid_pruefung_festhalten` prüft sie nach der Antwort noch einmal. Riefe es
  dafür weiter `uid_pruefung_vorbereiten`, zählte jede gelungene Prüfung
  doppelt — und wäre die Grenze gerade erreicht, ginge ein Ergebnis verloren,
  das VIES schon geliefert hat.
*/
create or replace function app.uid_pruefung_bedingungen(p_aufrufer uuid, p_kunde uuid)
  returns TABLE(uid text, eigene_uid text, betrieb text)
  language plpgsql stable security definer
  set search_path = ''
as $$
declare
  ich public.users;
  kunde public.customers;
  u text;
begin
  -- Die Tabelle entscheidet, nicht das Token.
  select * into ich from public.users x where x.id = p_aufrufer;
  if ich.id is null or ich.active is distinct from true then
    raise exception 'Kein aktives Konto' using errcode = '42501';
  end if;
  if ich.role = 'Mitarbeiter' then
    raise exception 'Eine UID prüft das Büro' using errcode = '42501';
  end if;
  if app.betrieb_ruht(ich.company_id) then
    raise exception 'Der Betrieb ist deaktiviert' using errcode = '42501';
  end if;

  -- Fremder Betrieb und unbekannte Kennung sagen dasselbe.
  select * into kunde from public.customers c where c.id = p_kunde and c.company_id = ich.company_id;
  if kunde.id is null then
    raise exception 'Diesen Kunden gibt es im eigenen Betrieb nicht' using errcode = 'P0002';
  end if;

  u := app.uid_normalisieren(kunde.vat_id);
  if u is null then
    raise exception 'Beim Kunden ist keine UID-Nummer hinterlegt' using errcode = '22023';
  end if;
  if app.uid_form_fehler(u) is not null then
    raise exception '%', app.uid_form_fehler(u) using errcode = '22023';
  end if;

  return query
    select u, app.uid_normalisieren(c.vat_id), c.id
      from public.companies c where c.id = ich.company_id;
end;
$$;
revoke all on function app.uid_pruefung_bedingungen(uuid, uuid) from public, anon, authenticated;

create or replace function public.uid_pruefung_vorbereiten(p_aufrufer uuid, p_kunde uuid)
  returns TABLE(uid text, eigene_uid text)
  language plpgsql security definer
  set search_path = ''
as $$
declare
  g record;
begin
  select * into g from app.uid_pruefung_bedingungen(p_aufrufer, p_kunde);

  /*
    Gezählt wird der VERSUCH, nicht das Ergebnis: antwortet VIES nicht, steht
    in `uid_pruefungen` keine Zeile, die Anfrage ging trotzdem hinaus. Die
    Sperre je Betrieb, damit gleichzeitige Aufrufe einander sehen.
  */
  perform pg_advisory_xact_lock(hashtextextended('uid_pruefung:' || g.betrieb, 0));
  if (select count(*) from app.uid_pruefung_versuche v
       where v.company_id = g.betrieb and v.user_id = p_aufrufer and v.am > now() - interval '1 hour') >= 30
     or (select count(*) from app.uid_pruefung_versuche v
          where v.company_id = g.betrieb and v.am > now() - interval '1 hour') >= 100
     or (select count(*) from app.uid_pruefung_versuche v
          where v.company_id = g.betrieb and v.am > now() - interval '1 day') >= 400 then
    raise exception 'Zu viele UID-Prüfungen in kurzer Zeit — bitte später noch einmal versuchen.' using errcode = 'P0429';
  end if;
  insert into app.uid_pruefung_versuche (company_id, user_id) values (g.betrieb, p_aufrufer);

  return query select g.uid, g.eigene_uid;
end;
$$;
revoke all on function public.uid_pruefung_vorbereiten(uuid, uuid) from public, anon, authenticated;
grant execute on function public.uid_pruefung_vorbereiten(uuid, uuid) to service_role;

do $migration$
declare
  alt text;
  neu text;
  ziel regprocedure;
begin
  select p.oid::regprocedure into strict ziel
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'uid_pruefung_festhalten';
  alt := pg_get_functiondef(ziel);
  neu := replace(alt, 'from public.uid_pruefung_vorbereiten(p_aufrufer, p_kunde)', 'from app.uid_pruefung_bedingungen(p_aufrufer, p_kunde)');
  if neu = alt then
    raise exception 'uid_pruefung_festhalten: der Aufruf von uid_pruefung_vorbereiten ist nicht zu finden';
  end if;
  execute neu;
end;
$migration$;

-- Die Datenauskunft nennt auch diesen Zähler (die Löschung: 20261225060000).
do $migration$
declare
  alt text := pg_get_functiondef('public.person_auskunft(text,uuid,integer)'::regprocedure);
  neu text;
begin
  neu := replace(alt,
$alt$      'freistellungen_entschieden', (select count(*) from public.freistellungen f$alt$,
$neu$      -- N-S-5: Zähler der Obergrenze; eine Zeile lebt einen Tag.
      'uid_versuche', (select count(*) from app.uid_pruefung_versuche v
        where v.company_id = betrieb and v.user_id = p_id),
      'freistellungen_entschieden', (select count(*) from public.freistellungen f$neu$);
  if neu = alt or neu not like '%app.uid_pruefung_versuche%' then
    raise exception 'person_auskunft: die Stelle für uid_versuche ist nicht zu finden';
  end if;
  execute neu;
end;
$migration$;
