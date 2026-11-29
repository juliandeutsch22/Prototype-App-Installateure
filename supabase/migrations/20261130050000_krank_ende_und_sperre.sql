/*
  „ENDE ÄNDERN“ AN EINER EIGENEN KRANKMELDUNG UND ZWEI GLEICHZEITIGE
  KRANKMELDUNGEN (Durchsicht 23.11.2026, Paket 5: Z-4, N-Z-2).

  Z-4. Die 14-Tage-Grenze für eine selbst erfasste Krankmeldung prüfte nur
  einen Beginn, der nach vorne rückt (`krank_rueckwirkend_pruefen`, Auslöser
  nur auf `von`). Über „Ende ändern“ an einer alten Meldung ließen sich
  beliebig alte, nicht gebuchte Arbeitstage als „Krank“ gutschreiben — genau
  das, was die Regel verhindern sollte —, und in die andere Richtung nahm ein
  gekürztes Ende Krank-Tage längst abgerechneter Wochen weg. Das Büro erfuhr
  von beidem nichts: eine Meldung gab es nur beim Anlegen.

  Jetzt zählt für die Person selbst der ABSCHNITT, der sich ändert: der
  früheste geänderte Tag (das kleinere von altem und neuem Ende, plus eins)
  darf nicht vor „heute − 14“ liegen. Eine laufende, lange Meldung bleibt
  damit verlängerbar und kürzbar; wer länger als 14 Tage nicht verlängert
  hat, verlängert danach nicht mehr selbst — das sagt die Meldung. Büro und
  Dienst ändern weiter ohne Grenze. Ändert die Person den Zeitraum, geht eine
  Meldung „Krankmeldung geändert“ ans Büro; eine geänderte Notiz meldet
  nichts (der Auslöser fragt `von` und `bis` ab, weil `krankmeldung_speichern`
  bei jedem Speichern beide schreibt).

  N-Z-2. `krankmeldung_speichern` sperrt die Person bis zum Ende der
  Transaktion (wie `zeit_korrektur_beantragen`).

  ALTDATEN: unberührt. Schon verlängerte Meldungen bleiben, wie sie sind;
  die Regel gilt für jedes künftige Speichern.

  Funktionstexte vom Endstand der Datenbank (`pg_get_functiondef`), nur an
  den genannten Stellen geändert. Rechte bleiben (`create or replace`).
*/

create or replace function app.krank_rueckwirkend_pruefen()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
declare
  grenze date := (now() at time zone 'Europe/Vienna')::date - 14;
begin
  if auth.uid() is null or app.ist_buch_oder_spitze() then
    return new;
  end if;
  if tg_op = 'INSERT' or new.von < old.von then
    if new.von < grenze then
      -- Die Meldung erreicht den Monteur wörtlich (`grundAus`): sie sagt, bis
      -- wohin er selbst melden kann, und wer den Rest einträgt.
      raise exception 'Selbst melden geht bis 14 Tage zurück (ab %). Was davor liegt, trägt das Büro ein.',
        to_char(grenze, 'DD.MM.YYYY')
        using errcode = '42501';
    end if;
  end if;
  /*
    DAS ENDE (Z-4): geändert werden dürfen nur Tage ab der Grenze. Der
    früheste Tag, der sich ändert, ist der nach dem kleineren der beiden
    Enden — gleich ob verlängert oder gekürzt.
  */
  if tg_op = 'UPDATE' and new.bis is distinct from old.bis
     and least(old.bis, new.bis) + 1 < grenze then
    raise exception 'Das Ende selbst ändern geht nur für Tage bis 14 Tage zurück (ab %). Nach 14 Tagen ohne Verlängerung verlängert oder kürzt diese Krankmeldung nur noch das Büro.',
      to_char(grenze, 'DD.MM.YYYY')
      using errcode = '42501';
  end if;
  return new;
end;
$function$;

drop trigger if exists krankmeldungen_rueckwirkend on public.krankmeldungen;
create trigger krankmeldungen_rueckwirkend
  before insert or update of von, bis on public.krankmeldungen
  for each row execute function app.krank_rueckwirkend_pruefen();

CREATE OR REPLACE FUNCTION app.push_bei_abwesenheit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_table_name = 'krankmeldungen' then
    if tg_op = 'INSERT' then
      perform app.push_anstossen(jsonb_build_object(
        'quelle', 'abwesenheit', 'art', 'krank', 'zeile', to_jsonb(new)));
    /*
      DER ZEITRAUM HAT SICH GEÄNDERT (Durchsicht 23.11.2026, Z-4). Bisher
      erfuhr das Büro nur von einer neuen Meldung; ein verlängertes oder
      gekürztes Ende blieb still. Gemeldet wird, wenn die Person selbst
      ändert — ändert das Büro, weiß es davon. Dieselbe Art „krank“ mit dem
      Zusatz `geaendert`: eine Edge Function von vorher sendet dann die
      gewohnte Meldung „Krankmeldung“, statt gar keine (Regel 14).
    */
    elsif new.user_id = (select auth.uid()) then
      perform app.push_anstossen(jsonb_build_object(
        'quelle', 'abwesenheit', 'art', 'krank', 'geaendert', true, 'zeile', to_jsonb(new)));
    end if;
    return null;
  end if;

  if new.betriebsurlaub_id is not null then return null; end if;

  if tg_op = 'INSERT' then
    if new.status = 'Beantragt' then
      perform app.push_anstossen(jsonb_build_object(
        'quelle', 'abwesenheit', 'art', 'antrag', 'zeile', to_jsonb(new)));
    end if;
  elsif new.status is distinct from old.status
        and new.status in ('Genehmigt', 'Abgelehnt', 'Storniert')
        -- Wer seinen eigenen Antrag zurücknimmt, braucht keine Meldung
        -- darüber.
        and new.entschieden_von_uid is distinct from new.user_id then
    perform app.push_anstossen(jsonb_build_object(
      'quelle', 'abwesenheit', 'art', 'entschieden', 'zeile', to_jsonb(new)));
  end if;
  return null;
end;
$function$;

drop trigger if exists krankmeldungen_push_geaendert on public.krankmeldungen;
create trigger krankmeldungen_push_geaendert
  after update of von, bis on public.krankmeldungen
  for each row
  when (old.von is distinct from new.von or old.bis is distinct from new.bis)
  execute function app.push_bei_abwesenheit();

CREATE OR REPLACE FUNCTION public.krankmeldung_speichern(p_id uuid, p_user uuid, p_von date, p_bis date, p_notiz text DEFAULT NULL::text, p_melder_name text DEFAULT NULL::text, p_urlaub_anrechnen boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  betrieb text := app.betrieb();
  wer uuid := auth.uid();
  k public.krankmeldungen;
  person public.users;
  tage date[];
  kennung uuid;
  angelegt integer := 0;
  entfernt integer := 0;
  andere public.krankmeldungen;
  kalendertage integer := p_bis - p_von + 1;
  darf_anrechnen boolean;
  angerechnet integer := 0;
  zurueckgegeben integer := 0;
  u record;
  -- Die Tage noch einmal unter eigenem Namen: neben `vacations.tage` wäre `tage` mehrdeutig.
  zeitraum date[];
begin
  if betrieb is null or wer is null or not app.angemeldet()
     or not app.betriebsmitglied(betrieb) then
    raise exception 'Keine Anmeldung' using errcode = '42501';
  end if;
  if p_von is null or p_bis is null then
    raise exception 'Beginn und Ende angeben' using errcode = '22023';
  end if;
  if p_bis < p_von then
    raise exception 'Das Ende liegt vor dem Beginn' using errcode = '22023';
  end if;

  if p_id is not null then
    select * into k from public.krankmeldungen where id = p_id for update;
    if k.id is null or k.company_id is distinct from betrieb then
      raise exception 'Diese Krankmeldung gibt es nicht' using errcode = 'P0002';
    end if;
    select * into person from public.users where id = k.user_id;
  else
    select * into person from public.users
     where id = coalesce(p_user, wer) and company_id = betrieb;
    if person.id is null then
      raise exception 'Diesen Mitarbeiter gibt es nicht' using errcode = 'P0002';
    end if;
  end if;

  if person.id <> wer and not app.ist_buch_oder_spitze() then
    raise exception 'Eine Krankmeldung für jemand anderen erfasst das Büro'
      using errcode = '42501';
  end if;

  /*
    EINE PERSON ZUR ZEIT (Durchsicht 23.11.2026, N-Z-2). Die Prüfung auf
    Überschneidung unten liest nur, was schon festgeschrieben ist; zwei
    Verbindungen, die dieselbe Person zugleich krank melden, sahen einander
    nicht und gingen beide durch — danach zwei überschneidende Meldungen und
    an den gemeinsamen Tagen je zwei Zeilen „Krank“. Die Sperre gilt bis zum
    Ende der Transaktion; die zweite Meldung wartet und sieht dann die erste.
  */
  perform pg_advisory_xact_lock(hashtextextended(person.id::text || ':krankmeldung', 0));

  /*
    WER URLAUB IN KRANKENSTAND UMWANDELT: wer über Urlaub entscheidet — es
    gibt verbrauchte Urlaubstage zurück. Für sich selbst nur, wenn sonst
    niemand entscheidet (Vier-Augen-Prinzip wie beim Urlaub).
  */
  darf_anrechnen := app.darf_urlaub_entscheiden(betrieb)
    and (person.id <> wer or not app.entscheidet_jemand_anderer(betrieb, person.id));
  if coalesce(p_urlaub_anrechnen, false) then
    if not darf_anrechnen then
      raise exception 'Urlaubstage in Krankenstand umwandeln darf, wer über Urlaub entscheidet — für sich selbst nur, wenn sonst niemand entscheidet'
        using errcode = '42501';
    end if;
    if kalendertage <= 3 then
      raise exception 'Der Urlaub zählt weiter: angerechnet wird eine Erkrankung im Urlaub erst, wenn sie länger als drei Kalendertage dauert (§ 5 UrlG)'
        using errcode = '22023';
    end if;
  end if;

  tage := app.urlaubstage_person(person, p_von, p_bis);
  if coalesce(array_length(tage, 1), 0) = 0 then
    raise exception 'Im Zeitraum liegt kein Arbeitstag' using errcode = '55000';
  end if;
  if array_length(tage, 1) > 480 then
    raise exception 'Der Zeitraum ist zu lang' using errcode = '22023';
  end if;
  zeitraum := tage;

  -- Zwei Krankmeldungen über denselben Tag hiessen: wer den einen Zeitraum
  -- kürzt, räumt Tage weg, die der andere noch braucht.
  select * into andere from public.krankmeldungen
   where company_id = betrieb and user_id = person.id
     and id is distinct from p_id
     and von <= p_bis and bis >= p_von
   order by von limit 1;
  if andere.id is not null then
    raise exception 'Überschneidet sich mit der Krankmeldung vom % bis % — bitte dort das Ende ändern',
      to_char(andere.von, 'DD.MM.YYYY'), to_char(andere.bis, 'DD.MM.YYYY')
      using errcode = '23P01';
  end if;

  if k.id is null then
    insert into public.krankmeldungen (
      company_id, user_id, user_name, von, bis, notiz, gemeldet_von_uid, gemeldet_von_name)
    values (betrieb, person.id, person.name, p_von, p_bis, nullif(btrim(coalesce(p_notiz, '')), ''),
            wer, coalesce(p_melder_name, person.name))
    returning id into kennung;
  else
    kennung := k.id;
    update public.krankmeldungen
       set von = p_von, bis = p_bis,
           notiz = nullif(btrim(coalesce(p_notiz, '')), '')
     where id = kennung;
    /*
      Umgewandelte Urlaubstage, die nicht mehr im Zeitraum liegen — oder alle,
      wenn die Erkrankung nicht mehr länger als drei Kalendertage dauert —,
      werden wieder Urlaub.
    */
    zurueckgegeben := app.krank_im_urlaub_zurueck(
      kennung, case when kalendertage > 3 then tage else '{}'::date[] end);
  end if;

  delete from public.time_entries
   where krankmeldung_id = kennung and not (date = any(tage));
  get diagnostics entfernt = row_count;

  insert into public.time_entries (
    id, company_id, user_id, date, status, break_duration, user_name, krankmeldung_id, comment)
  select gen_random_uuid(), betrieb, person.id, t, 'Krank', 0, person.name, kennung, 'Krankmeldung'
    from unnest(tage) t
   where not exists (
     select 1 from public.time_entries e
      where e.company_id = betrieb and e.user_id = person.id and e.date = t);
  get diagnostics angelegt = row_count;

  /*
    GENEHMIGTER URLAUB IM ZEITRAUM WIRD KRANKENSTAND — nur auf ausdrückliche
    Bestätigung (oben geprüft). Urlaub, kein Zeitausgleich: der ist kein
    Urlaubsanspruch.
  */
  if coalesce(p_urlaub_anrechnen, false) then
    for u in
      select e.id as eintrag, e.date as tag, e.freistellung_id as frei, e.comment as vermerk, v.id as antrag
        from public.time_entries e
        join public.vacations v on v.id = e.vacation_id
       where e.company_id = betrieb and e.user_id = person.id and e.date = any(zeitraum)
         and e.status = 'Urlaub' and e.krankmeldung_id is null
         and v.status = 'Genehmigt' and coalesce(v.art, 'Urlaub') = 'Urlaub'
       order by e.date
    loop
      delete from public.time_entries where id = u.eintrag;
      insert into public.time_entries (
        id, company_id, user_id, date, status, break_duration, user_name, krankmeldung_id, comment)
      values (gen_random_uuid(), betrieb, person.id, u.tag, 'Krank', 0, person.name, kennung, 'Krankmeldung');
      update public.vacations
         set tage = coalesce(public.vacations.tage, 0) - app.tagesanteil(betrieb, u.tag),
             krank_tage = krank_tage || jsonb_build_array(jsonb_build_object(
               'tag', u.tag, 'anteil', app.tagesanteil(betrieb, u.tag), 'meldung', kennung::text,
               'frei', u.frei, 'vermerk', u.vermerk, 'am', now()))
       where id = u.antrag;
      angerechnet := angerechnet + 1;
    end loop;
  end if;

  return jsonb_build_object(
    'id', kennung,
    'angelegt', angelegt,
    'entfernt', entfernt,
    -- Tage mit einem Eintrag, der nicht von dieser Meldung stammt: dort war
    -- schon gearbeitet oder Urlaub gebucht. Sie bleiben, wie sie sind.
    'uebersprungen', (
      select count(*) from unnest(tage) t
       where exists (
         select 1 from public.time_entries e
          where e.company_id = betrieb and e.user_id = person.id and e.date = t
            and e.krankmeldung_id is distinct from kennung)),
    'kalendertage', kalendertage,
    -- Genehmigte Urlaubstage, die noch im Zeitraum stehen: das Büro kann sie
    -- umwandeln, wenn die Erkrankung länger als drei Kalendertage dauert.
    'urlaub_im_zeitraum', (
      select count(*) from public.time_entries e
        join public.vacations v on v.id = e.vacation_id
       where e.company_id = betrieb and e.user_id = person.id and e.date = any(zeitraum)
         and e.status = 'Urlaub' and e.krankmeldung_id is null
         and v.status = 'Genehmigt' and coalesce(v.art, 'Urlaub') = 'Urlaub'),
    'darf_anrechnen', darf_anrechnen and kalendertage > 3,
    'urlaub_angerechnet', angerechnet,
    'urlaub_zurueck', zurueckgegeben);
end;
$function$;
