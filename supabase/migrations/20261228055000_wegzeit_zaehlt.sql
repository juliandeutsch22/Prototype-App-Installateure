-- ═══════════════════════════════════════════════════════════════════════
-- WEGZEIT ZÄHLT ZUR ARBEITSZEIT — je Betrieb, ab einem Tag (Durchsicht
-- 23.11.2026, Z-14, Kanzlei-Recherche K-5).
--
-- Das Feld „Wegzeit“ sind Minuten außerhalb von Von–Bis. Nach dem
-- Kollektivvertrag Metallgewerbe werden sie vergütet, sind aber keine
-- Arbeitszeit; je nach Arbeitsort und Dienstvertrag kann es anders sein (EuGH
-- C-266/14, OGH 9 ObA 8/18v). Das entscheidet der Betrieb, nicht die App.
-- Vorgabe bleibt: sie zählt nicht.
--
-- DAS ERGEBNIS STEHT AN DER BUCHUNG (`wegzeit_zaehlt`), gesetzt von der
-- Datenbank aus dem Verlauf des Betriebs. So rechnen App, Zeitkonto und
-- Lohn-Datei mit derselben Angabe, und eine Buchung aus einem
-- abgeschlossenen Monat behält sie, was immer der Betrieb später einstellt.
--
-- NUR DAS ZEITKONTO. Baustellenstunden, Handwerksschein, Rechnung und
-- Nachkalkulation bleiben bei der Arbeitszeit aus Von–Bis (E63).
-- ═══════════════════════════════════════════════════════════════════════

alter table public.companies
  add column if not exists wegzeit_verlauf jsonb not null default '[]'::jsonb;
alter table public.companies drop constraint if exists companies_wegzeit_verlauf_check;
alter table public.companies add constraint companies_wegzeit_verlauf_check check (jsonb_typeof(wegzeit_verlauf) = 'array');
comment on column public.companies.wegzeit_verlauf is
  'Ab wann die Wegzeit zur Arbeitszeit zählt: {ab: Datum, zaehlt: ja/nein}, aufsteigend. Leer = sie zählt nicht. Geschrieben nur von wegzeit_umstellen.';

alter table public.time_entries
  add column if not exists wegzeit_zaehlt boolean not null default false;
comment on column public.time_entries.wegzeit_zaehlt is
  'Zählt travel_time bei dieser Buchung im Zeitkonto als Arbeitszeit? Gesetzt von der Datenbank aus companies.wegzeit_verlauf. Nicht zu verwechseln mit wegzeit_min (Weg Schule–Betrieb).';

/** Zählt die Wegzeit an diesem Tag? Es gilt der letzte Eintrag, der bis dahin begonnen hat. */
create or replace function app.wegzeit_zaehlt_am(p_verlauf jsonb, p_tag date)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce((
    select (x ->> 'zaehlt')::boolean
      from jsonb_array_elements(p_verlauf) x
     where (x ->> 'ab')::date <= p_tag
     order by (x ->> 'ab')::date desc
     limit 1), false)
$$;
revoke all on function app.wegzeit_zaehlt_am(jsonb, date) from public, anon, authenticated;

/**
 * Das Merkmal an der Buchung. Es wechselt nur mit Tag, Stand oder Wegzeit und
 * beim Umstellen selbst — nicht, wenn eine Rechnung oder ein Storno die
 * Buchung anfasst. Was die App mitschickt, zählt nicht.
 */
create or replace function app.wegzeit_merkmal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  verlauf jsonb;
begin
  if tg_op = 'UPDATE'
     and new.date is not distinct from old.date
     and new.status is not distinct from old.status
     and new.travel_time is not distinct from old.travel_time
     and new.company_id is not distinct from old.company_id
     and coalesce(current_setting('app.wegzeit_eigen', true), '') <> 'an' then
    new.wegzeit_zaehlt := old.wegzeit_zaehlt;
    return new;
  end if;
  if new.status is distinct from 'Anwesend' or coalesce(new.travel_time, 0) <= 0 then
    new.wegzeit_zaehlt := false;
    return new;
  end if;
  -- Eine Buchung und das Umstellen zur selben Zeit: die Buchung wartet und liest dann den neuen Verlauf.
  perform pg_advisory_xact_lock_shared(app.zeitkonto_sperre(new.company_id));
  select c.wegzeit_verlauf into verlauf from public.companies c where c.id = new.company_id;
  -- Der Rücklauf bringt das Merkmal mit; es bleibt auch, wenn der Betrieb erst danach kommt.
  new.wegzeit_zaehlt := app.wegzeit_zaehlt_am(coalesce(verlauf, '[]'::jsonb), new.date)
    or (tg_op = 'INSERT' and app.ist_dienst() and coalesce(new.wegzeit_zaehlt, false));
  return new;
end;
$$;
revoke all on function app.wegzeit_merkmal() from public, anon, authenticated;

drop trigger if exists time_entries_wegzeit on public.time_entries;
create trigger time_entries_wegzeit before insert or update on public.time_entries
  for each row execute function app.wegzeit_merkmal();

-- Ändert sich, was die Buchung zählt, gilt der gemerkte Monatsstand nicht mehr.
drop trigger if exists time_entries_zeitkonto_stand_wegzeit on public.time_entries;
create trigger time_entries_zeitkonto_stand_wegzeit
  after update on public.time_entries
  for each row
  when (old.wegzeit_zaehlt is distinct from new.wegzeit_zaehlt
        or (new.wegzeit_zaehlt and old.travel_time is distinct from new.travel_time))
  execute function app.zeitkonto_stand_buchung();

create or replace function pg_temp.ersetzen(p_quelle text, p_paare text[]) returns void
language plpgsql as $$
declare
  quelle text := p_quelle;
  i integer;
begin
  -- Ein zweites Einspielen ändert nichts.
  if position(p_paare[1][2] in quelle) > 0 then
    return;
  end if;
  for i in 1 .. array_length(p_paare, 1) loop
    if position(p_paare[i][1] in quelle) = 0 then
      raise exception 'Stelle % fehlt in: %', i, left(p_quelle, 80);
    end if;
    quelle := replace(quelle, p_paare[i][1], p_paare[i][2]);
  end loop;
  execute quelle;
end;
$$;

-- 1. DAS ZEITKONTO zählt sie mit: in der Arbeit des Tages und dort, wo neben Schule oder Krankenstand der Rest gutgeschrieben wird.
select pg_temp.ersetzen(pg_get_functiondef('app.zeitkonto_rechnung(uuid[],date,date)'::regprocedure), array[
  array[
    $a$             )::integer - coalesce(e.break_duration, 0))
           end as arbeit_min$a$,
    $b$             )::integer - coalesce(e.break_duration, 0))
           end + case when e.wegzeit_zaehlt then coalesce(e.travel_time, 0) else 0 end as arbeit_min$b$],
  array[
    $a$                                    )::integer - coalesce(w.break_duration, 0))
                                  end), 0) as arbeit$a$,
    $b$                                    )::integer - coalesce(w.break_duration, 0))
                                  end + case when w.wegzeit_zaehlt then coalesce(w.travel_time, 0) else 0 end), 0) as arbeit$b$]
]);

-- 2. WAS VOM TAGESSOLL OFFEN IST (stundenweise Freistellung, Arztbesuch).
select pg_temp.ersetzen(pg_get_functiondef('app.sollrest_minuten(public.users,date,uuid)'::regprocedure), array[
  array[
    $a$sum(app.arbeitsminuten(e.status, e.start_time, e.end_time, e.break_duration, e.hours, e.date))$a$,
    $b$sum(app.arbeitsminuten(e.status, e.start_time, e.end_time, e.break_duration, e.hours, e.date)
                               + case when e.wegzeit_zaehlt then coalesce(e.travel_time, 0) else 0 end)$b$]
]);
select pg_temp.ersetzen(pg_get_functiondef('public.arztbesuch_vorschlag(uuid)'::regprocedure), array[
  array[
    $a$sum(app.arbeitsminuten(e.status, e.start_time, e.end_time, e.break_duration, e.hours, e.date))$a$,
    $b$sum(app.arbeitsminuten(e.status, e.start_time, e.end_time, e.break_duration, e.hours, e.date)
                                           + case when e.wegzeit_zaehlt then coalesce(e.travel_time, 0) else 0 end)$b$]
]);

/*
  3. JUGENDLICHE: § 20b AZG (Reisezeit darf die Höchstgrenze überschreiten)
  gilt für sie nicht. Zählt die Wegzeit zur Arbeitszeit, zählt sie auch gegen
  ihre acht Stunden. Dieselbe Regel in `arbeitszeitGrenzen.ts`.
*/
select pg_temp.ersetzen(pg_get_functiondef('app.jugendschutz_gesperrt(uuid)'::regprocedure), array[
  array[
    $a$                                         t.break_duration, t.hours, t.date)), 0)$a$,
    $b$                                         t.break_duration, t.hours, t.date)
                      + case when t.wegzeit_zaehlt then coalesce(t.travel_time, 0) else 0 end), 0)$b$]
]);

-- 4. DAS PROTOKOLL DER BUCHUNG nennt das Merkmal nicht: es ist abgeleitet, und wer umgestellt hat, steht im Verlauf des Betriebs.
select pg_temp.ersetzen(pg_get_functiondef('app.zeitbuchung_protokollieren()'::regprocedure), array[
  array[$a$'zeitfelder', 'zeitfeld_fassung']$a$, $b$'zeitfelder', 'zeitfeld_fassung', 'wegzeit_zaehlt']$b$]
]);

/*
  5. BEIM UMSTELLEN RECHNET SONST NICHTS NACH. Das Nacht-Kennzeichen einer
  älteren Buchung stammt aus der Nachtzeit, die damals galt; das Umstellen der
  Wegzeit darf es nicht nebenbei auf die heutige drehen.
*/
select pg_temp.ersetzen(pg_get_functiondef('app.nacht_setzen()'::regprocedure), array[
  array[
    $a$     and app.monat_abgeschlossen(new.company_id, new.date) then$a$,
    $b$     and (app.monat_abgeschlossen(new.company_id, new.date)
          or coalesce(current_setting('app.wegzeit_eigen', true), '') = 'an') then$b$]
]);

-- 6. DER VERLAUF ENTSTEHT NUR ÜBER `wegzeit_umstellen`: von Hand geschrieben, wüssten die Buchungen nichts davon.
select pg_temp.ersetzen(pg_get_functiondef('app.firmeneinstellungen_geschuetzt()'::regprocedure), array[
  array[
    $a$  if new.vacation_approvers is distinct from old.vacation_approvers$a$,
    $b$  if new.wegzeit_verlauf is distinct from old.wegzeit_verlauf
     and coalesce(current_setting('app.wegzeit_eigen', true), '') <> 'an' then
    raise exception 'Ob die Wegzeit zählt, wird über die Einstellungen umgestellt' using errcode = '42501';
  end if;
  if new.vacation_approvers is distinct from old.vacation_approvers$b$]
]);

/**
 * Ab `p_ab` zählt die Wegzeit zur Arbeitszeit (oder nicht mehr).
 *
 * Alles vor diesem Tag bleibt, wie es ist. Ein schon festgelegter Wechsel an
 * oder nach dem Tag wird ersetzt: so lässt sich ein Fehlgriff ganz
 * zurücknehmen. In einen abgeschlossenen Monat reicht die Umstellung nicht.
 *
 * `p_nur_pruefen` sagt vorher, wie viele schon eingetragene Zeiten sich
 * ändern und wie viele Personen es trifft.
 */
create or replace function public.wegzeit_umstellen(p_zaehlt boolean, p_ab date, p_nur_pruefen boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  alt jsonb;
  neu jsonb;
  zu date;
  buchungen integer;
  personen integer;
begin
  if betrieb is null or not app.angemeldet() or not app.betriebsmitglied(betrieb) or not app.ist_spitze() then
    raise exception 'Ob die Wegzeit zählt, legt die Geschäftsführung fest' using errcode = '42501';
  end if;
  if p_zaehlt is null or p_ab is null then
    raise exception 'Bitte angeben, ab wann es gilt' using errcode = '22023';
  end if;
  if p_ab < date '2000-01-01' or p_ab > (now() at time zone 'Europe/Vienna')::date + 366 then
    raise exception 'Bitte einen Tag bis höchstens ein Jahr im Voraus wählen' using errcode = '22023';
  end if;

  -- Wer gerade bucht, ist vorher fertig oder liest danach den neuen Verlauf.
  perform pg_advisory_xact_lock(app.zeitkonto_sperre(betrieb));
  select c.wegzeit_verlauf into alt from public.companies c where c.id = betrieb for update;

  select max(m.monat) into zu
    from (select distinct a.monat from public.zeit_monatsabschluesse a
           where a.company_id = betrieb and a.monat >= date_trunc('month', p_ab)::date) m
   where app.monat_abgeschlossen(betrieb, m.monat);
  if zu is not null then
    raise exception 'Der Monat % ist abgeschlossen — frühestens möglich ist der %',
      to_char(zu, 'MM/YYYY'), to_char(zu + interval '1 month', 'DD.MM.YYYY') using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(x order by (x ->> 'ab')::date), '[]'::jsonb) into neu
    from jsonb_array_elements(alt) x where (x ->> 'ab')::date < p_ab;
  if coalesce((neu -> -1 ->> 'zaehlt')::boolean, false) is distinct from p_zaehlt then
    neu := neu || jsonb_build_array(jsonb_build_object('ab', p_ab, 'zaehlt', p_zaehlt));
  end if;

  select count(*)::integer, count(distinct e.user_id)::integer into buchungen, personen
    from public.time_entries e
   where e.company_id = betrieb and e.date >= p_ab and e.status = 'Anwesend' and e.travel_time > 0
     and e.wegzeit_zaehlt is distinct from app.wegzeit_zaehlt_am(neu, e.date);

  if not p_nur_pruefen then
    perform set_config('app.wegzeit_eigen', 'an', true);
    update public.companies c set wegzeit_verlauf = neu where c.id = betrieb and c.wegzeit_verlauf is distinct from neu;
    update public.time_entries e
       set wegzeit_zaehlt = app.wegzeit_zaehlt_am(neu, e.date)
     where e.company_id = betrieb and e.date >= p_ab and e.status = 'Anwesend' and e.travel_time > 0
       and e.wegzeit_zaehlt is distinct from app.wegzeit_zaehlt_am(neu, e.date);
    perform set_config('app.wegzeit_eigen', '', true);
  end if;
  return jsonb_build_object('verlauf', neu, 'buchungen', buchungen, 'personen', personen);
end;
$$;
revoke all on function public.wegzeit_umstellen(boolean, date, boolean) from public, anon;
grant execute on function public.wegzeit_umstellen(boolean, date, boolean) to authenticated, service_role;

drop function pg_temp.ersetzen(text, text[]);
