-- ═══════════════════════════════════════════════════════════════════════
-- SONDERURLAUB FÜR JEMANDEN EINTRAGEN (Durchsicht 23.11.2026, Z-9).
--
-- Stirbt der Vater eines Monteurs, ruft er an. Das Büro konnte die zwei Tage
-- nicht eintragen: `freistellung_beantragen` legt immer für den Aufrufer an.
-- Die Tage blieben als Lücke mit Minus stehen, bis er selbst den Antrag
-- stellte; ein stillgelegtes Konto konnte es gar nicht. Für Urlaub und Krank
-- gibt es den Weg des Büros längst.
--
-- 1. `freistellung_eintragen`: Büro, Geschäftsführung und Administration
--    legen den Antrag für jemanden an und bestätigen ihn in einem Zug
--    (unbezahlt nur Geschäftsführung und Administration, wie beim
--    Entscheiden). Bestätigt wird über `freistellung_entscheiden` — dort
--    stehen Nachweis, Teilung, Kontingent und Kürzung; hier nichts davon
--    ein zweites Mal. NIE FÜR SICH SELBST: ohne Bestätigungsschritt wäre das
--    Vier-Augen-Prinzip umgangen.
-- 2. EIGENE ANLÄSSE JE BETRIEB in `companies.freistellung_anlaesse`: neben
--    den Tagen der bekannten Schlüssel Einträge `eigen_…` mit Name und
--    Tagen; ohne Tage gilt „die notwendige Zeit“.
-- 3. Der Anlass „Bezahlte Freistellung“ ohne Kontingent, den nur das Büro
--    einträgt (etwa in der Kündigungsfrist).
--
-- DIE PRÜFUNGEN DES ANTRAGS stehen jetzt in `app.freistellung_anlegen`,
-- wortgleich vom Endstand übernommen; `freistellung_beantragen` ruft sie für
-- die eigene Person. So gelten für beide Wege dieselben Regeln.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.freistellungen
  add column if not exists anlass_name text,
  add column if not exists vom_buero boolean not null default false;

comment on column public.freistellungen.anlass_name is
  'Name eines eigenen Anlasses beim Eintragen — bleibt lesbar, wenn der Betrieb den Anlass umbenennt oder entfernt. Leer bei den festen Anlässen.';
comment on column public.freistellungen.vom_buero is
  'Vom Büro für die Person eingetragen (Z-9), nicht von ihr beantragt. Wer es war, steht in bestaetigt_von_name.';

-- Tabellenweite Leserechte gelten auch für neue Spalten; der Zeilenschutz bleibt: die Person selbst und das Büro.

/** Die Tage je Anlass und die eigenen Anlässe des Betriebs. */
create or replace function app.anlaesse_gueltig(a jsonb) returns boolean
  language sql
  immutable
  set search_path = ''
as $$
  select a is null or (
    jsonb_typeof(a) = 'object'
    and not exists (
      select 1 from jsonb_each(a) e
       where not case
         when e.key in ('hochzeit', 'tod_partner', 'tod_kind', 'tod_eltern', 'tod_geschwister',
                        'geburt', 'wohnungswechsel')
           then case when jsonb_typeof(e.value) = 'number' then (e.value)::numeric between 1 and 30 else false end
         when e.key ~ '^eigen_[a-z0-9]{4,32}$' and jsonb_typeof(e.value) = 'object'
           then coalesce(jsonb_typeof(e.value -> 'name') = 'string'
                  and length(btrim(e.value ->> 'name')) between 3 and 80, false)
                and (e.value - 'name' - 'tage') = '{}'::jsonb
                and case coalesce(jsonb_typeof(e.value -> 'tage'), 'null')
                      when 'null' then true
                      when 'number' then (e.value ->> 'tage')::numeric between 1 and 30
                                     and (e.value ->> 'tage')::numeric = trunc((e.value ->> 'tage')::numeric)
                      else false end
         else false end))
$$;

/** Ein eigener Anlass des Betriebs als `{name, tage}` — sonst null. */
create or replace function app.eigener_anlass(p_betrieb text, p_anlass text) returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select c.freistellung_anlaesse -> p_anlass
    from public.companies c
   where c.id = p_betrieb and p_anlass like 'eigen\_%'
     and jsonb_typeof(c.freistellung_anlaesse -> p_anlass) = 'object'
$$;
revoke all on function app.eigener_anlass(text, text) from public, anon, authenticated;

create or replace function app.anlass_kontingent(p_betrieb text, p_anlass text) returns numeric
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select case
    when p_anlass in ('vorladung', 'musterung', 'arztbesuch', 'bezahlte_freistellung') then null
    -- Ein eigener Anlass ohne Tage heißt „die notwendige Zeit“: kein Kontingent.
    when p_anlass like 'eigen\_%' then (app.eigener_anlass(p_betrieb, p_anlass) ->> 'tage')::numeric
    else coalesce(
      (select case when jsonb_typeof(c.freistellung_anlaesse -> p_anlass) = 'number'
                   then (c.freistellung_anlaesse ->> p_anlass)::numeric end
         from public.companies c where c.id = p_betrieb),
      case p_anlass
        when 'hochzeit' then 3
        when 'tod_partner' then 3
        when 'tod_kind' then 3
        when 'tod_eltern' then 2
        when 'tod_geschwister' then 1
        when 'geburt' then 2
        when 'wohnungswechsel' then 2
      end)
  end
$$;
revoke all on function app.anlass_kontingent(text, text) from public, anon, authenticated;

/** Die Prüfungen eines Antrags und sein Eintrag — für die Person selbst und für das Büro. */
create or replace function app.freistellung_anlegen(
  p_person public.users,
  p_vom_buero boolean,
  p_art text,
  p_anlass text,
  p_ereignis date,
  p_von date,
  p_bis date,
  p_zeit_von time,
  p_zeit_bis time,
  p_kind_unter_12 boolean,
  p_zusatzwoche boolean,
  p_notiz text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  betrieb text := p_person.company_id;
  wer uuid := p_person.id;
  person public.users := p_person;
  notiz text := nullif(btrim(coalesce(p_notiz, '')), '');
  tage date[];
  kennung uuid;
  andere public.freistellungen;
  ereignis date := p_ereignis;
  eigener jsonb;
begin
  if p_art is null or p_art not in ('dienstverhinderung', 'pflegefreistellung', 'unbezahlt') then
    raise exception 'Unbekannte Art: %', p_art using errcode = '22023';
  end if;
  if p_von is null or p_bis is null then
    raise exception 'Beginn und Ende angeben' using errcode = '22023';
  end if;
  if p_bis < p_von then
    raise exception 'Das Ende liegt vor dem Beginn' using errcode = '22023';
  end if;
  if p_bis - p_von > 400 then
    raise exception 'Der Zeitraum ist zu lang' using errcode = '22023';
  end if;
  if (p_zeit_von is null) <> (p_zeit_bis is null) then
    raise exception 'Bitte Beginn und Ende der Uhrzeit angeben' using errcode = '22023';
  end if;
  if p_zeit_von is not null and (p_zeit_bis <= p_zeit_von or p_von <> p_bis) then
    raise exception 'Stundenweise geht an einem Tag, und das Ende liegt nach dem Beginn' using errcode = '22023';
  end if;

  if p_art = 'dienstverhinderung' then
    -- Die neun festen Anlässe und der Arztbesuch, dazu die eigenen des Betriebs.
    eigener := app.eigener_anlass(betrieb, p_anlass);
    if p_anlass is null or (eigener is null and p_anlass not in ('hochzeit', 'tod_partner', 'tod_kind', 'tod_eltern',
        'tod_geschwister', 'geburt', 'wohnungswechsel', 'vorladung', 'musterung', 'arztbesuch', 'bezahlte_freistellung')) then
      raise exception 'Bitte den Anlass wählen' using errcode = '22023';
    end if;
    if p_anlass = 'bezahlte_freistellung' then
      -- Sie steht niemandem zu, der Betrieb gewährt sie: beantragen kann man sie nicht.
      if p_vom_buero is not true then
        raise exception 'Eine bezahlte Freistellung trägt das Büro ein' using errcode = '42501';
      end if;
      -- Ein Ereignis gibt es nicht; der erste Tag steht dafür.
      ereignis := p_von;
    end if;
    if p_anlass = 'arztbesuch' then
      if p_zeit_von is null then
        raise exception 'Einen Arztbesuch bitte mit Beginn und Ende eintragen — wer den ganzen Tag arbeitsunfähig ist, meldet sich krank'
          using errcode = '22023';
      end if;
      -- Das Ereignis ist der Termin selbst.
      ereignis := coalesce(ereignis, p_von);
      if ereignis <> p_von then
        raise exception 'Beim Arztbesuch ist der Tag des Ereignisses der Tag des Termins' using errcode = '22023';
      end if;
    end if;
    if ereignis is null then
      raise exception 'Bitte den Tag des Ereignisses angeben' using errcode = '22023';
    end if;
    if p_zeit_von is not null and p_anlass not in ('vorladung', 'musterung', 'arztbesuch', 'bezahlte_freistellung')
       and (eigener is null or jsonb_typeof(eigener -> 'tage') = 'number') then
      raise exception '%', case when eigener is null
        then 'Stundenweise geht nur bei einer Vorladung, der Musterung oder einem Arztbesuch'
        else 'Stundenweise geht nur bei einem Anlass mit der notwendigen Zeit' end using errcode = '22023';
    end if;
    /*
      GETEILT: ein zweiter Antrag zum selben Fall. Beim Todesfall erlaubt
      (späte Beisetzung); sonst nur mit Begründung — bestätigen kann es dann
      nur die Spitze (`freistellung_entscheiden`). Zwei Arzttermine an einem
      Tag sind zwei Fälle, keine Teilung.
    */
    if p_anlass not like 'tod\_%' and p_anlass not in ('arztbesuch', 'bezahlte_freistellung') and notiz is null and exists (
         select 1 from public.freistellungen f
          where f.company_id = betrieb and f.user_id = wer and f.art = 'dienstverhinderung'
            and f.anlass = p_anlass and f.ereignis_datum = ereignis
            and f.status in ('Beantragt', 'Bestätigt')) then
      raise exception 'Zu diesem Anlass gibt es schon einen Antrag. Geteilt geht es nur mit einer Begründung in der Notiz.'
        using errcode = '22023';
    end if;
    if p_anlass = 'wohnungswechsel' and notiz is null and exists (
         select 1 from public.freistellungen f
          where f.company_id = betrieb and f.user_id = wer and f.art = 'dienstverhinderung'
            and f.anlass = 'wohnungswechsel'
            and extract(year from f.ereignis_datum) = extract(year from ereignis)
            and f.ereignis_datum <> ereignis
            and f.status in ('Beantragt', 'Bestätigt')) then
      raise exception 'Ein zweiter Wohnungswechsel im selben Jahr braucht eine Begründung in der Notiz (etwa ein beruflich veranlasster Ortswechsel).'
        using errcode = '22023';
    end if;
  else
    if p_anlass is not null or p_ereignis is not null then
      raise exception 'Einen Anlass gibt es nur beim Sonderurlaub' using errcode = '22023';
    end if;
  end if;

  if p_art = 'unbezahlt' and p_zeit_von is not null then
    raise exception 'Unbezahlten Urlaub gibt es nur ganztags' using errcode = '22023';
  end if;
  if p_art <> 'pflegefreistellung' and (coalesce(p_kind_unter_12, false) or coalesce(p_zusatzwoche, false)) then
    raise exception 'Kind und Zusatzwoche gibt es nur bei der Pflegefreistellung' using errcode = '22023';
  end if;
  /*
    DIE ZUSATZWOCHE (§ 16 Abs 2 UrlG): nur für ein Kind unter 12 und erst,
    wenn die erste Woche im laufenden Arbeitsjahr verbraucht ist.
  */
  if coalesce(p_zusatzwoche, false) then
    if not coalesce(p_kind_unter_12, false) then
      raise exception 'Die zweite Woche gibt es nur für ein erkranktes Kind unter 12 Jahren' using errcode = '22023';
    end if;
    if app.pflege_verbraucht(person, p_von) < 60 * coalesce(app.wochenstunden_am(person, p_von), 40) then
      raise exception 'Die zweite Woche gibt es erst, wenn die erste Woche in diesem Arbeitsjahr verbraucht ist'
        using errcode = '22023';
    end if;
  end if;

  /*
    ÜBERSCHNEIDUNG: im selben Zeitraum ein offener oder bestätigter eigener
    Antrag. Sind beide stundenweise am selben Tag, zählt die Uhrzeit.
  */
  select * into andere from public.freistellungen f
   where f.company_id = betrieb and f.user_id = wer
     and f.status in ('Beantragt', 'Bestätigt')
     and f.von <= p_bis and f.bis >= p_von
     and not (f.zeit_von is not null and p_zeit_von is not null
              and (f.zeit_bis <= p_zeit_von or f.zeit_von >= p_zeit_bis))
   order by f.von limit 1;
  if andere.id is not null then
    if andere.zeit_von is not null then
      raise exception 'Überschneidet sich mit dem Antrag am % von % bis %',
        to_char(andere.von, 'DD.MM.YYYY'), to_char(andere.zeit_von, 'HH24:MI'), to_char(andere.zeit_bis, 'HH24:MI')
        using errcode = '23P01';
    end if;
    raise exception 'Überschneidet sich mit dem Antrag vom % bis %',
      to_char(andere.von, 'DD.MM.YYYY'), to_char(andere.bis, 'DD.MM.YYYY')
      using errcode = '23P01';
  end if;

  tage := app.urlaubstage_person(person, p_von, p_bis);
  if coalesce(array_length(tage, 1), 0) = 0 then
    raise exception 'Im Zeitraum liegt kein Arbeitstag' using errcode = '55000';
  end if;

  insert into public.freistellungen (
    company_id, user_id, user_name, art, anlass, ereignis_datum, von, bis, zeit_von, zeit_bis,
    kind_unter12, zusatzwoche, notiz, anlass_name, vom_buero)
  values (betrieb, wer, person.name, p_art, p_anlass, ereignis, p_von, p_bis, p_zeit_von, p_zeit_bis,
          coalesce(p_kind_unter_12, false), coalesce(p_zusatzwoche, false), notiz,
          eigener ->> 'name', coalesce(p_vom_buero, false))
  returning id into kennung;
  return kennung;
end;
$function$;
revoke all on function app.freistellung_anlegen(public.users, boolean, text, text, date, date, date, time, time, boolean, boolean, text)
  from public, anon, authenticated;

create or replace function public.freistellung_beantragen(
  p_art text, p_anlass text, p_ereignis date, p_von date, p_bis date,
  p_zeit_von time default null, p_zeit_bis time default null,
  p_kind_unter_12 boolean default false, p_zusatzwoche boolean default false, p_notiz text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  wer uuid := auth.uid();
  person public.users;
begin
  if betrieb is null or wer is null or not app.angemeldet()
     or not app.betriebsmitglied(betrieb) then
    raise exception 'Keine Anmeldung' using errcode = '42501';
  end if;
  select * into person from public.users where id = wer and company_id = betrieb;
  if person.id is null then
    raise exception 'Kein Konto in diesem Betrieb' using errcode = '42501';
  end if;
  return app.freistellung_anlegen(person, false, p_art, p_anlass, p_ereignis, p_von, p_bis,
                                  p_zeit_von, p_zeit_bis, p_kind_unter_12, p_zusatzwoche, p_notiz);
end;
$$;
revoke all on function public.freistellung_beantragen(text, text, date, date, date, time, time, boolean, boolean, text) from public, anon;
grant execute on function public.freistellung_beantragen(text, text, date, date, date, time, time, boolean, boolean, text) to authenticated;

/**
 * FÜR JEMANDEN EINTRAGEN: anlegen und bestätigen in einer Transaktion. Lehnt
 * `freistellung_entscheiden` ab (Kontingent, Teilung, belegter Tag), bleibt
 * auch kein Antrag stehen.
 */
create or replace function public.freistellung_eintragen(
  p_user uuid, p_art text, p_anlass text, p_ereignis date, p_von date, p_bis date,
  p_zeit_von time default null, p_zeit_bis time default null,
  p_kind_unter_12 boolean default false, p_zusatzwoche boolean default false, p_notiz text default null,
  p_nachweis_geprueft boolean default false, p_kuerzung jsonb default null,
  p_ueber_kontingent text default null, p_ueber_grund text default null,
  p_angerechnet_min numeric default null, p_anrechnung_grund text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  wer uuid := auth.uid();
  person public.users;
  kennung uuid;
begin
  if betrieb is null or wer is null or not app.angemeldet()
     or app.betriebsmitglied(betrieb) is not true then
    raise exception 'Keine Anmeldung' using errcode = '42501';
  end if;
  if app.darf_freistellung_entscheiden(p_art) is not true then
    raise exception '%', case when p_art = 'unbezahlt'
      then 'Unbezahlten Urlaub tragen Geschäftsführung oder Administration ein'
      else 'Sonderurlaub für jemanden tragen Büro, Geschäftsführung oder Administration ein' end
      using errcode = '42501';
  end if;
  select * into person from public.users where id = p_user and company_id = betrieb;
  if person.id is null then
    raise exception 'Diese Person gibt es im Betrieb nicht' using errcode = 'P0002';
  end if;
  if person.id = wer then
    raise exception 'Für sich selbst stellt man einen Antrag — bestätigen tut ihn jemand anderer' using errcode = '42501';
  end if;

  kennung := app.freistellung_anlegen(person, true, p_art, p_anlass, p_ereignis, p_von, p_bis,
                                      p_zeit_von, p_zeit_bis, p_kind_unter_12, p_zusatzwoche, p_notiz);
  return public.freistellung_entscheiden(
    p_id => kennung, p_entscheidung => 'Bestätigt', p_grund => '',
    p_nachweis_geprueft => p_nachweis_geprueft, p_kuerzung => p_kuerzung,
    p_ueber_kontingent => p_ueber_kontingent, p_ueber_grund => p_ueber_grund,
    p_angerechnet_min => p_angerechnet_min, p_anrechnung_grund => p_anrechnung_grund)
    || jsonb_build_object('id', kennung);
end;
$$;
revoke all on function public.freistellung_eintragen(uuid, text, text, date, date, date, time, time, boolean, boolean, text, boolean, jsonb, text, text, numeric, text)
  from public, anon;
grant execute on function public.freistellung_eintragen(uuid, text, text, date, date, date, time, time, boolean, boolean, text, boolean, jsonb, text, text, numeric, text)
  to authenticated;

/*
  ZWEI STUNDENWEISE FREISTELLUNGEN AN EINEM TAG sind keine Teilung desselben
  Falls: die bezahlte Freistellung hat kein Ereignis, wie der Arztbesuch.
*/
do $do$
declare
  quelle text := pg_get_functiondef('public.freistellung_entscheiden(uuid,text,text,boolean,jsonb,text,text,numeric,text,text)'::regprocedure);
  alt text := $x$f.anlass not like 'tod\_%' and not arzt and exists ($x$;
  neu text := $x$f.anlass not like 'tod\_%' and not arzt
      and f.anlass <> 'bezahlte_freistellung' and exists ($x$;
begin
  if position('bezahlte_freistellung' in quelle) > 0 then
    return;
  end if;
  if position(alt in quelle) = 0 then
    raise exception 'Erwartete Stelle in freistellung_entscheiden nicht gefunden';
  end if;
  execute replace(quelle, alt, neu);
end;
$do$;

/*
  DIE MELDUNG. Trägt das Büro ein, wartet kein Antrag: „Neuer Antrag“ ans
  Büro entfällt, die Person bekommt „Sonderurlaub bestätigt“. Der Name eines
  eigenen Anlasses geht so wenig hinaus wie der Anlass selbst.
*/
create or replace function app.push_bei_freistellung() returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'Beantragt' and not new.vom_buero then
      perform app.push_anstossen(jsonb_build_object(
        'quelle', 'abwesenheit', 'art', 'freistellung-antrag',
        'zeile', to_jsonb(new) - 'anlass' - 'anlass_name' - 'notiz'
                 || jsonb_build_object('arztbesuch', new.anlass is not distinct from 'arztbesuch')));
    end if;
  elsif new.status is distinct from old.status
        and new.status in ('Bestätigt', 'Abgelehnt', 'Storniert')
        and new.entschieden_von_uid is distinct from new.user_id then
    perform app.push_anstossen(jsonb_build_object(
      'quelle', 'abwesenheit', 'art', 'freistellung-entschieden',
      'zeile', to_jsonb(new) - 'anlass' - 'anlass_name' - 'notiz'
               || jsonb_build_object('arztbesuch', new.anlass is not distinct from 'arztbesuch')));
  end if;
  return null;
end;
$$;
revoke all on function app.push_bei_freistellung() from public, anon, authenticated;
