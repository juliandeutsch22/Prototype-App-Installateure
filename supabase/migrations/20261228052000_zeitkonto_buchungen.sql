-- ═══════════════════════════════════════════════════════════════════════
-- BUCHUNGEN AM ZEITKONTO (Durchsicht 23.11.2026, Z-3 und Z-13 Teil 2).
--
-- Das Zeitkonto kannte keinen Abgang außer Zeitausgleich: wer im Dezember
-- 40 Überstunden ausbezahlt bekam, hatte sie weiter im Gesamtsaldo und
-- konnte sie ein zweites Mal als Zeitausgleich nehmen. Der einzige Weg war,
-- den Start-Saldo umzuschreiben — ohne Datum und ohne Vermerk.
--
-- Jetzt gibt es Buchungen mit Tag, Minuten und Vermerk. Sie stehen NEBEN der
-- Monatsrechnung: Soll, Ist und Monatssaldo ändern sich nicht, die
-- Zwischenstände (`app.zeitkonto_monatsstand`) bleiben gültig. Eingerechnet
-- werden sie nur dort, wo ein Gesamtstand entsteht: `zeitkonto_salden`,
-- `zeitkonto_frueher` und — neu — `zeitkonto_monatsende` für die Lohn-Datei.
--
-- WAS GLEICH BLEIBT. Ohne Buchung ist jeder Saldo auf die Minute der von
-- vorher. Rückgabe und Aufruf der bestehenden Funktionen ändern sich nicht;
-- eine ältere App-Fassung zeigt den richtigen Saldo, nur ohne die Liste.
-- `vacations.saldo_bei_antrag` ist der Stand von damals und bleibt.
-- ═══════════════════════════════════════════════════════════════════════

create table if not exists public.zeitkonto_buchungen (
  id uuid primary key default gen_random_uuid(),
  company_id text not null references public.companies(id),
  user_id uuid not null references public.users(id),
  tag date not null,
  -- Mit Vorzeichen: eine Auszahlung nimmt Stunden weg, sie steht im Minus.
  minuten integer not null check (minuten <> 0 and abs(minuten) <= 600000),
  art text not null check (art in ('ausbezahlt', 'berichtigt')),
  vermerk text check (vermerk is null or char_length(btrim(vermerk)) between 1 and 500),
  von_uid uuid references public.users(id) on delete set null,
  von_name text,
  am timestamptz not null default now(),
  -- Entfernen löscht nicht: die Lohn-Datei von damals trug die Buchung.
  entfernt_am timestamptz,
  entfernt_von_uid uuid references public.users(id) on delete set null,
  entfernt_von_name text,
  entfernt_grund text,
  constraint zeitkonto_buchungen_vorzeichen check (art <> 'ausbezahlt' or minuten < 0),
  constraint zeitkonto_buchungen_begruendet check (art <> 'berichtigt' or char_length(btrim(coalesce(vermerk, ''))) >= 3),
  constraint zeitkonto_buchungen_entfernt check (
    (entfernt_am is null and entfernt_grund is null)
    or (entfernt_am is not null and char_length(btrim(coalesce(entfernt_grund, ''))) >= 3))
);
create index if not exists zeitkonto_buchungen_person on public.zeitkonto_buchungen (user_id, tag);
create index if not exists zeitkonto_buchungen_betrieb on public.zeitkonto_buchungen (company_id, tag);

alter table public.zeitkonto_buchungen enable row level security;
revoke all on public.zeitkonto_buchungen from public, anon, authenticated;
grant select on public.zeitkonto_buchungen to authenticated;
grant all on public.zeitkonto_buchungen to service_role;

-- Wie `app.zeitkonto_lesbar`: die Person selbst und das Büro. Der Support nicht — Zeitkonten sind ihm verschlossen.
drop policy if exists zeitkonto_buchungen_lesen on public.zeitkonto_buchungen;
create policy zeitkonto_buchungen_lesen on public.zeitkonto_buchungen for select to authenticated
  using (company_id = (select app.lesebetrieb())
         and (user_id = (select auth.uid()) or (select app.ist_buch_oder_spitze())));

drop trigger if exists zeitkonto_buchungen_betrieb_fest on public.zeitkonto_buchungen;
create trigger zeitkonto_buchungen_betrieb_fest before update on public.zeitkonto_buchungen
  for each row execute function app.betrieb_unveraenderlich();
drop trigger if exists zeitkonto_buchungen_support_niemals on public.zeitkonto_buchungen;
create trigger zeitkonto_buchungen_support_niemals before insert or update or delete on public.zeitkonto_buchungen
  for each row execute function app.support_niemals();

/**
 * Die Dienstverhältnisse mit Zeitkonto je Person, das laufende und die
 * früheren. `bis` ist der Tag vor dem nächsten Beginn: eine Auszahlung nach
 * dem Austritt gehört zu dem Dienstverhältnis, das sie abrechnet.
 */
create or replace function app.zeitkonto_dienste(p_personen uuid[])
returns table (user_id uuid, start date, austritt date, bis date, start_saldo numeric, laufend boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, d.start, d.austritt,
         coalesce(lead(d.start) over (partition by d.id order by d.start) - 1, 'infinity'::date),
         d.start_saldo, d.laufend
    from (
      select u.id, u.app_start_date as start, u.austritt, coalesce(za.initial_overtime, 0) as start_saldo, true as laufend
        from public.users u
        left join public.zeitkonto_anfang za on za.user_id = u.id
       where u.id = any(p_personen) and u.app_start_date is not null
         and (u.role in ('Mitarbeiter', 'Verwaltung', 'Buchhaltung', 'Projektleiter')
              or (u.role in ('Geschäftsführung', 'Administrator') and u.fuehrt_zeitkonto))
      union all
      select za.user_id, (x ->> 'start')::date, (x ->> 'austritt')::date, coalesce((x ->> 'startSaldo')::numeric, 0), false
        from public.zeitkonto_anfang za, jsonb_array_elements(za.fruehere) x
       where za.user_id = any(p_personen) and x ->> 'start' is not null
    ) d
$$;
revoke all on function app.zeitkonto_dienste(uuid[]) from public, anon, authenticated;

/** Die Summe der geltenden Buchungen einer Person in einem Zeitraum, in Minuten. */
create or replace function app.zeitkonto_gebucht(p_user uuid, p_von date, p_bis date)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(b.minuten), 0)::integer
    from public.zeitkonto_buchungen b
   where b.user_id = p_user and b.entfernt_am is null and b.tag between p_von and p_bis
$$;
revoke all on function app.zeitkonto_gebucht(uuid, date, date) from public, anon, authenticated;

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

-- 1. DER GESAMTSALDO rechnet die Buchungen des laufenden Dienstverhältnisses mit.
select pg_temp.ersetzen(pg_get_functiondef('public.zeitkonto_salden(uuid)'::regprocedure), array[
  array[
    $a$              else floor((p.anfang + coalesce(s.diff, 0) / 60) * 100 + 0.5) / 100 end,$a$,
    $b$              -- Auszahlungen und Berichtigungen (Z-3) stehen neben der Monatsrechnung und kommen erst hier dazu.
              else floor((p.anfang + (coalesce(s.diff, 0) + app.zeitkonto_gebucht(p.id, p.app_start_date, 'infinity')) / 60) * 100 + 0.5) / 100 end,$b$]
]);

-- 2. DER STAND FRÜHERER DIENSTVERHÄLTNISSE (Z-5) ebenso, bis zum Tag vor dem nächsten Beginn.
create or replace function public.zeitkonto_frueher(p_user uuid default null)
returns table (user_id uuid, austritt date, saldo_h numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select d.user_id, d.austritt,
         -- Wie `zeitkonto_salden`: halbe Hundertstel nach oben, auch im Minus.
         floor((d.start_saldo + (coalesce((
           select sum(r.ist_min + r.gutschrift_min - r.soll_min)
             from app.zeitkonto_rechnung(array[d.user_id], d.start, d.austritt) r), 0)
           + app.zeitkonto_gebucht(d.user_id, d.start, d.bis)) / 60) * 100 + 0.5) / 100
    from app.zeitkonto_dienste((select app.zeitkonto_lesbar(p_user))) d
   where not d.laufend
   order by 1, 2
$$;
revoke all on function public.zeitkonto_frueher(uuid) from public, anon;
grant execute on function public.zeitkonto_frueher(uuid) to authenticated, service_role;

/**
 * 3. DAS ZEITKONTO AM MONATSENDE, für die Lohn-Datei (Z-13 Teil 2).
 *
 * Je Person das Dienstverhältnis, das am Monatsletzten gilt oder zuletzt
 * galt. Im laufenden Monat ist es der Stand bis heute. `ausbezahlt_min`
 * nennt die Auszahlungen DIESES Monats, als positive Zahl.
 */
create or replace function public.zeitkonto_monatsende(p_monat date)
returns table (user_id uuid, saldo_h numeric, ausbezahlt_min integer)
language sql
stable
security definer
set search_path = ''
as $$
  with m as (
    select date_trunc('month', p_monat)::date as erster,
           (date_trunc('month', p_monat) + interval '1 month - 1 day')::date as letzter
  ),
  dienst as (
    select distinct on (d.user_id) d.*
      from m, app.zeitkonto_dienste((select app.zeitkonto_lesbar(null))) d
     where d.start <= m.letzter
     order by d.user_id, d.start desc
  ),
  -- Das laufende aus den Zwischenständen; ein früheres endet mitten im Monat und wird gerechnet.
  teile as (
    select g.user_id, g.ist_min + g.gutschrift_min - g.soll_min as diff
      from m, lateral app.zeitkonto_monate_gemerkt(array(select d.user_id from dienst d where d.laufend), '0001-01-01'::date, m.letzter) g
    union all
    select g.user_id, g.ist_min + g.gutschrift_min - g.soll_min
      from m, dienst d, lateral app.zeitkonto_rechnung(array[d.user_id], d.start, least(d.austritt, m.letzter)) g
     where not d.laufend
  ),
  summen as (select t.user_id, sum(t.diff) as diff from teile t group by t.user_id)
  select d.user_id,
         floor((d.start_saldo + (coalesce(s.diff, 0)
           + app.zeitkonto_gebucht(d.user_id, d.start, m.letzter)) / 60) * 100 + 0.5) / 100,
         coalesce((select -sum(b.minuten) from public.zeitkonto_buchungen b
                    where b.user_id = d.user_id and b.entfernt_am is null and b.art = 'ausbezahlt'
                      and b.tag between m.erster and m.letzter), 0)::integer
    from m cross join dienst d
    left join summen s on s.user_id = d.user_id
   order by 1
$$;
revoke all on function public.zeitkonto_monatsende(date) from public, anon;
grant execute on function public.zeitkonto_monatsende(date) to authenticated, service_role;

/**
 * 4. EINTRAGEN. Buchhaltung, Geschäftsführung und Administration; die
 * Buchhaltung nicht für sich selbst — die Zahl geht auf den Lohnzettel.
 *
 * `p_id` vergibt die App: bricht die Verbindung nach dem Speichern ab, bucht
 * der zweite Versuch dieselbe Auszahlung nicht noch einmal.
 */
create or replace function public.zeitkonto_buchung_eintragen(
  p_id uuid, p_user uuid, p_tag date, p_minuten integer, p_art text, p_vermerk text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  wer uuid := auth.uid();
  person public.users;
  erster date;
  bestand public.zeitkonto_buchungen;
  notiz text := nullif(btrim(coalesce(p_vermerk, '')), '');
begin
  if betrieb is null or wer is null or not app.angemeldet() or not app.betriebsmitglied(betrieb) then
    raise exception 'Keine Anmeldung' using errcode = '42501';
  end if;
  if not app.hat_rolle(array['Buchhaltung', 'Geschäftsführung', 'Administrator']) then
    raise exception 'Am Zeitkonto buchen Buchhaltung, Geschäftsführung oder Administration' using errcode = '42501';
  end if;
  select * into person from public.users u where u.id = p_user and u.company_id = betrieb;
  if person.id is null then
    raise exception 'Diese Person gibt es im Betrieb nicht' using errcode = 'P0002';
  end if;
  if person.id = wer and not app.hat_rolle(array['Geschäftsführung', 'Administrator']) then
    raise exception 'Am eigenen Zeitkonto bucht jemand anderer aus dem Büro' using errcode = '42501';
  end if;
  if p_id is null or p_tag is null then
    raise exception 'Bitte den Tag angeben' using errcode = '22023';
  end if;
  if p_art is null or p_art not in ('ausbezahlt', 'berichtigt') then
    raise exception 'Bitte angeben, ob ausbezahlt oder berichtigt wird' using errcode = '22023';
  end if;
  if p_minuten is null or p_minuten = 0 or abs(p_minuten) > 600000 or (p_art = 'ausbezahlt' and p_minuten > 0) then
    raise exception 'Bitte die Stunden angeben (nicht 0)' using errcode = '22023';
  end if;
  if p_art = 'berichtigt' and char_length(coalesce(notiz, '')) < 3 then
    raise exception 'Bitte einen Grund für die Berichtigung angeben' using errcode = '22023';
  end if;
  if char_length(coalesce(notiz, '')) > 500 then
    raise exception 'Der Vermerk ist zu lang (höchstens 500 Zeichen)' using errcode = '22023';
  end if;

  -- Zwei gleichzeitige Versuche mit derselben Kennung nacheinander, der zweite findet den ersten.
  perform pg_advisory_xact_lock(hashtextextended(p_id::text || ':zeitkonto', 0));
  select * into bestand from public.zeitkonto_buchungen b where b.id = p_id;
  if bestand.id is not null then
    if bestand.company_id = betrieb and bestand.user_id = p_user and bestand.tag = p_tag
       and bestand.minuten = p_minuten and bestand.art = p_art then
      return bestand.id;
    end if;
    raise exception 'Diese Buchung ist schon mit anderen Angaben gespeichert. Bitte die Liste neu laden.' using errcode = '22023';
  end if;

  select min(d.start) into erster from app.zeitkonto_dienste(array[p_user]) d;
  if erster is null then
    raise exception 'Für % wird kein Zeitkonto geführt', person.name using errcode = '22023';
  end if;
  if p_tag < erster then
    raise exception 'Das Zeitkonto beginnt am % — davor lässt sich nichts buchen', to_char(erster, 'DD.MM.YYYY') using errcode = '22023';
  end if;
  if p_tag > (now() at time zone 'Europe/Vienna')::date then
    raise exception 'Der Tag liegt in der Zukunft' using errcode = '22023';
  end if;
  if app.monat_abgeschlossen(betrieb, p_tag) then
    raise exception 'Der Monat % ist abgeschlossen — bitte einen Tag in einem offenen Monat wählen oder den Monat wieder öffnen', to_char(p_tag, 'MM/YYYY')
      using errcode = '23514';
  end if;

  insert into public.zeitkonto_buchungen (id, company_id, user_id, tag, minuten, art, vermerk, von_uid, von_name)
  values (p_id, betrieb, p_user, p_tag, p_minuten, p_art, notiz, wer, (select u.name from public.users u where u.id = wer));
  return p_id;
end;
$$;
revoke all on function public.zeitkonto_buchung_eintragen(uuid, uuid, date, integer, text, text) from public, anon;
grant execute on function public.zeitkonto_buchung_eintragen(uuid, uuid, date, integer, text, text) to authenticated, service_role;

create or replace function public.zeitkonto_buchung_entfernen(p_id uuid, p_grund text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  wer uuid := auth.uid();
  b public.zeitkonto_buchungen;
begin
  if betrieb is null or wer is null or not app.angemeldet() or not app.betriebsmitglied(betrieb) then
    raise exception 'Keine Anmeldung' using errcode = '42501';
  end if;
  if not app.hat_rolle(array['Buchhaltung', 'Geschäftsführung', 'Administrator']) then
    raise exception 'Am Zeitkonto buchen Buchhaltung, Geschäftsführung oder Administration' using errcode = '42501';
  end if;
  select * into b from public.zeitkonto_buchungen x where x.id = p_id and x.company_id = betrieb for update;
  if b.id is null then
    raise exception 'Diese Buchung gibt es nicht' using errcode = 'P0002';
  end if;
  if b.entfernt_am is not null then
    return;
  end if;
  if b.user_id = wer and not app.hat_rolle(array['Geschäftsführung', 'Administrator']) then
    raise exception 'Am eigenen Zeitkonto bucht jemand anderer aus dem Büro' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_grund, ''))) < 3 then
    raise exception 'Bitte einen Grund angeben' using errcode = '22023';
  end if;
  if app.monat_abgeschlossen(betrieb, b.tag) then
    raise exception 'Der Monat % ist abgeschlossen — die Buchung lässt sich erst entfernen, wenn er wieder geöffnet ist', to_char(b.tag, 'MM/YYYY')
      using errcode = '23514';
  end if;
  update public.zeitkonto_buchungen x
     set entfernt_am = now(), entfernt_von_uid = wer, entfernt_grund = left(btrim(p_grund), 500),
         entfernt_von_name = (select u.name from public.users u where u.id = wer)
   where x.id = p_id;
end;
$$;
revoke all on function public.zeitkonto_buchung_entfernen(uuid, text) from public, anon;
grant execute on function public.zeitkonto_buchung_entfernen(uuid, text) to authenticated, service_role;

-- 5. DATENAUSKUNFT UND LÖSCHUNG, an denselben Stellen wie die Anpassungen des Urlaubsanspruchs.
select pg_temp.ersetzen(pg_get_functiondef('public.person_auskunft(text,uuid,integer)'::regprocedure), array[
  array[
    $a$      'urlaubsanspruch_anpassungen', ($a$,
    $b$      'zeitkonto_buchungen', (
        select coalesce(jsonb_agg(to_jsonb(zb) - array['company_id'] order by zb.tag, zb.am), '[]'::jsonb)
          from public.zeitkonto_buchungen zb where zb.company_id = betrieb and zb.user_id = p_id),
      'urlaubsanspruch_anpassungen', ($b$],
  array[
    $a$      'urlaubsansprueche_angepasst', ($a$,
    $b$      'zeitkonto_gebucht', (select count(*) from public.zeitkonto_buchungen zb
        where zb.company_id = betrieb and zb.user_id <> p_id and p_id in (zb.von_uid, zb.entfernt_von_uid)),
      'urlaubsansprueche_angepasst', ($b$]
]);
select pg_temp.ersetzen(pg_get_functiondef('public.person_loeschen(text,uuid,boolean)'::regprocedure), array[
  array[
    $a$        select jsonb_build_object('was', 'Monatsbilanzen', 'anzahl', count(*),$a$,
    $b$        select jsonb_build_object('was', 'Buchungen am Zeitkonto', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(zb.tag)), 'grund', rechtsgrund)
          from public.zeitkonto_buchungen zb where zb.company_id = betrieb and zb.user_id = p_id
        union all
        select jsonb_build_object('was', 'Monatsbilanzen', 'anzahl', count(*),$b$],
  array[
    $a$            union all select count(*) from public.termine x where x.company_id = betrieb and x.angelegt_von_uid = p_id$a$,
    $b$            union all select count(*) from public.zeitkonto_buchungen x where x.company_id = betrieb and x.user_id <> p_id and p_id in (x.von_uid, x.entfernt_von_uid)
            union all select count(*) from public.termine x where x.company_id = betrieb and x.angelegt_von_uid = p_id$b$]
]);

drop function pg_temp.ersetzen(text, text[]);
