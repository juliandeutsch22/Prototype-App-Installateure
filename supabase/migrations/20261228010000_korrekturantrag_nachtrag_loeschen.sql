/*
  KORREKTURANTRAG: AUCH NACHTRAGEN UND LÖSCHEN (Durchsicht 23.11.2026, Z-6).

  Ist ein Monat abgeschlossen, verweist die Datenbank auf den Korrekturantrag.
  Der konnte bisher nur eine bestehende Buchung ändern. Wer im Oktober einen
  Tag vergessen oder doppelt gebucht hatte, stand vor einer Meldung, die auf
  einen Weg zeigte, den es nicht gab; es blieb nur, den ganzen Monat wieder zu
  öffnen.

  DIE GRENZEN STEHEN HIER AUSDRÜCKLICH (Vorgabe der Gegenprüfung). Sechs
  Wächter an `time_entries` (krank_nur_ueber_meldung, urlaub_nur_ueber_antrag,
  zeitausgleich_vier_augen, jugendschutz_buerobuchung,
  freistellung_nur_ueber_antrag, berufsschule_nur_ueber_eintrag) greifen nur,
  wenn `authenticated` schreibt. Diese Funktionen schreiben als Eigentümer —
  ohne `app.zeit_korrektur_grenzen` ließe sich über den Antrag Urlaub buchen
  oder ein Tag einer Krankmeldung löschen.

  VERTRÄGLICH MIT DER ÄLTEREN APP: `zeit_korrektur_beantragen` nimmt die drei
  bisherigen Angaben weiter an, `eintrag_id` bleibt Pflicht. Beim Nachtrag ist
  es die Kennung, unter der die Buchung angelegt wird — so entsteht auch bei
  einer zweiten Umsetzung keine doppelte.
*/

alter table public.zeitkorrekturen
  add column if not exists art text not null default 'aendern',
  add column if not exists entwurf jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'zeitkorrekturen_art' and conrelid = 'public.zeitkorrekturen'::regclass) then
    alter table public.zeitkorrekturen
      add constraint zeitkorrekturen_art check (art in ('aendern', 'nachtrag', 'loeschen')),
      add constraint zeitkorrekturen_entwurf check ((art = 'nachtrag') = (entwurf is not null));
  end if;
end $$;

comment on column public.zeitkorrekturen.art is
  'Was beantragt ist: eine Buchung ändern, eine fehlende nachtragen oder eine löschen (Z-6).';
comment on column public.zeitkorrekturen.entwurf is
  'Beim Nachtrag die gewünschte Buchung; das Büro bucht sie oder berichtigt sie vorher.';

/*
  Was der jeweilige Wächter an `time_entries` abweist, weist der Antrag
  ebenso ab. Beim Nachtrag ist `p_zeile` die gewünschte, beim Löschen die
  vorhandene Buchung.
*/
create or replace function app.zeit_korrektur_grenzen(p_art text, p_zeile public.time_entries)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- Verrechnet bleibt verrechnet (app.verrechnet_bleibt_verrechnet, Regel „anlegen“).
  if coalesce(p_zeile.is_billed, false) or coalesce(p_zeile.invoice_number, '') <> '' then
    raise exception 'Eine verrechnete Zeit ändert sich nur über die Rechnung' using errcode = '42501';
  end if;
  -- app.krank_nur_ueber_meldung
  if p_zeile.krankmeldung_id is not null or (p_art = 'nachtrag' and p_zeile.status = 'Krank') then
    raise exception 'Krank wird über die Krankmeldung erfasst und geändert, nicht über einen Korrekturantrag'
      using errcode = '42501';
  end if;
  -- app.urlaub_nur_ueber_antrag
  if p_zeile.vacation_id is not null or (p_art = 'nachtrag' and p_zeile.status = 'Urlaub') then
    raise exception 'Urlaub ändert sich nur über den Antrag auf der Seite Urlaub' using errcode = '42501';
  end if;
  -- app.freistellung_nur_ueber_antrag
  if p_zeile.freistellung_id is not null
     or p_zeile.status in ('Dienstverhinderung', 'Pflegefreistellung', 'Unbezahlt') then
    raise exception 'Sonderurlaub, Pflegefreistellung und unbezahlter Urlaub ändern sich nur über den Antrag auf der Seite Urlaub'
      using errcode = '42501';
  end if;
  if p_art = 'nachtrag' then
    -- app.zeitausgleich_vier_augen
    if p_zeile.status = 'Zeitausgleich' then
      raise exception 'Zeitausgleich beantragt man auf der Seite Urlaub' using errcode = '42501';
    end if;
    -- app.berufsschule_nur_ueber_eintrag
    if p_zeile.status = 'Berufsschule' then
      raise exception 'Berufsschule wird über „Berufsschule eintragen“ erfasst' using errcode = '42501';
    end if;
    if p_zeile.status is distinct from 'Anwesend' then
      raise exception 'Nachtragen lässt sich nur Arbeitszeit' using errcode = '22023';
    end if;
  end if;
end;
$$;
revoke all on function app.zeit_korrektur_grenzen(text, public.time_entries) from public, anon, authenticated;

drop function if exists public.zeit_korrektur_beantragen(uuid, uuid, text);
create or replace function public.zeit_korrektur_beantragen(
  p_id uuid, p_eintrag uuid, p_wunsch text, p_art text default 'aendern')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare e public.time_entries; a public.zeitkorrekturen;
begin
 select * into e from public.time_entries where id=p_eintrag for share;
 if e.id is null or e.user_id is distinct from auth.uid() or app.betriebsmitglied(e.company_id) is not true then raise exception 'Diese Buchung gehört einer anderen Person' using errcode='42501'; end if;
 if p_art is null or p_art not in ('aendern','loeschen') then raise exception 'Diese Art von Antrag gibt es nicht' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(e.user_id::text || ':zeitkorrektur:' || p_eintrag::text,0));
 select * into a from public.zeitkorrekturen where id=p_id;
 if found then
   if a.user_id<>auth.uid() or a.eintrag_id<>p_eintrag or a.wunsch<>btrim(p_wunsch) or a.art<>p_art then raise exception 'Diese Antragskennung ist bereits vergeben' using errcode='22023'; end if;
   return a.id;
 end if;
 if exists(select 1 from public.zeitkorrekturen x where x.eintrag_id=p_eintrag and x.stand='offen') then raise exception 'Zu dieser Buchung liegt bereits ein offener Korrekturantrag vor' using errcode='23505'; end if;
 if not app.modul_aktiv(e.company_id,'zeiterfassung.korrekturantraege') then raise exception 'Korrekturanträge sind ausgeschaltet' using errcode='22023'; end if;
 if p_wunsch is null or btrim(p_wunsch)='' then raise exception 'Bitte die gewünschte Korrektur begründen' using errcode='22023'; end if;
 -- Schon beim Antrag sagen, was das Büro darüber nicht löschen kann.
 if p_art='loeschen' then perform app.zeit_korrektur_grenzen('loeschen', e); end if;
 insert into public.zeitkorrekturen(id,company_id,user_id,eintrag_id,datum,wunsch,art,vorher)
 values(p_id,e.company_id,e.user_id,e.id,e.date,btrim(p_wunsch),p_art,to_jsonb(e) || jsonb_build_object('freie_angaben',(select coalesce(jsonb_object_agg(w.feld_id::text,w.wert),'{}'::jsonb) from public.zeitbuchung_feldwerte w where w.eintrag_id=e.id)));
 return p_id;
end $$;
revoke all on function public.zeit_korrektur_beantragen(uuid, uuid, text, text) from public, anon;
grant execute on function public.zeit_korrektur_beantragen(uuid, uuid, text, text) to authenticated, service_role;

/*
  NACHTRAG BEANTRAGEN. Nur für sich selbst und nur, wo das direkte Buchen
  gesperrt ist: im offenen Monat bucht jeder wie bisher selbst — ein zweiter
  Weg dorthin ließe Zeiten liegen, die gleich im Konto stehen könnten.
*/
create or replace function public.zeit_nachtrag_beantragen(
  p_id uuid, p_buchung uuid, p_eintrag jsonb, p_wunsch text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  z public.time_entries;
  a public.zeitkorrekturen;
  -- Nur, was die Maske füllt — Identität, Verrechnung und Ursprung nie aus dem Antrag.
  felder text[] := array['date','status','start_time','end_time','break_duration','travel_time','project_number',
    'customer_name','helper_name','vehicle_plate','comment','is_helper','is_emergency','is_night_work',
    'nacht_abgewaehlt','zeitfelder'];
begin
  if auth.uid() is null or app.betriebsmitglied(betrieb) is not true then
    raise exception 'Nachtragen kann nur, wer zum Betrieb gehört' using errcode = '42501';
  end if;
  if p_id is null or p_buchung is null or p_eintrag is null or jsonb_typeof(p_eintrag) <> 'object' then
    raise exception 'Der Nachtrag ist unvollständig' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || ':zeitkorrektur:' || p_buchung::text, 0));
  select * into a from public.zeitkorrekturen where id = p_id;
  if found then
    -- Derselbe Antrag noch einmal (die Antwort kam nicht an).
    if a.user_id <> auth.uid() or a.eintrag_id <> p_buchung or a.art <> 'nachtrag' or a.wunsch <> btrim(p_wunsch) then
      raise exception 'Diese Antragskennung ist bereits vergeben' using errcode = '22023';
    end if;
    return a.id;
  end if;
  if exists (select 1 from public.zeitkorrekturen x where x.eintrag_id = p_buchung)
     or exists (select 1 from public.time_entries t where t.id = p_buchung) then
    raise exception 'Diese Buchung gibt es schon' using errcode = '23505';
  end if;
  if not app.modul_aktiv(betrieb, 'zeiterfassung.korrekturantraege') then
    raise exception 'Korrekturanträge sind ausgeschaltet' using errcode = '22023';
  end if;
  if nullif(btrim(p_wunsch), '') is null then
    raise exception 'Bitte den Nachtrag begründen' using errcode = '22023';
  end if;
  z := jsonb_populate_record(null::public.time_entries, p_eintrag);
  perform app.zeit_korrektur_grenzen('nachtrag', z);
  if z.date is null or z.start_time is null or z.end_time is null then
    raise exception 'Bitte Tag, Von und Bis angeben' using errcode = '22023';
  end if;
  if not app.monat_abgeschlossen(betrieb, z.date) then
    raise exception 'Der Monat % ist offen — bitte die Zeit direkt buchen', to_char(z.date, 'MM/YYYY') using errcode = '22023';
  end if;
  insert into public.zeitkorrekturen (id, company_id, user_id, eintrag_id, datum, wunsch, art, vorher, entwurf)
  values (p_id, betrieb, auth.uid(), p_buchung, z.date, btrim(p_wunsch), 'nachtrag',
    -- Eine Buchung davor gibt es nicht; den Namen liest das Büro in der Liste.
    jsonb_build_object('user_name', (select u.name from public.users u where u.id = auth.uid())),
    (select jsonb_object_agg(x.key, x.value) from jsonb_each(p_eintrag) x where x.key = any (felder)));
  return p_id;
end;
$$;
revoke all on function public.zeit_nachtrag_beantragen(uuid, uuid, jsonb, text) from public, anon;
grant execute on function public.zeit_nachtrag_beantragen(uuid, uuid, jsonb, text) to authenticated;

/*
  NACHTRAG UMSETZEN — nur aus `zeit_korrektur_entscheiden`, das Rolle, Stand
  und Begründung geprüft hat. Überschneidung, Eintritt, Austritt, „ganzer Tag
  allein“ und die Pflichtangaben prüfen die Auslöser wie bei jeder Buchung.
*/
create or replace function app.zeit_nachtrag_umsetzen(p_antrag public.zeitkorrekturen, p_eintrag jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  z public.time_entries;
  person text;
  ich text;
begin
  if p_eintrag is null then
    -- „Bereits durchgeführt“: der Monat war kurz offen, und die Zeit wurde gebucht.
    if not exists (
      select 1 from public.time_entries t
       where t.company_id = p_antrag.company_id and t.user_id = p_antrag.user_id
         and t.date = p_antrag.datum and t.created_at >= p_antrag.angelegt_am) then
      raise exception 'An diesem Tag wurde seit dem Antrag nichts gebucht — bitte den Nachtrag buchen' using errcode = '22023';
    end if;
    return;
  end if;
  z := jsonb_populate_record(null::public.time_entries, p_eintrag);
  perform app.zeit_korrektur_grenzen('nachtrag', z);
  if z.date is null or z.start_time is null or z.end_time is null then
    raise exception 'Bitte Tag, Von und Bis angeben' using errcode = '22023';
  end if;
  select u.name into person from public.users u where u.id = p_antrag.user_id;
  select u.name into ich from public.users u where u.id = auth.uid();
  -- Der Korrekturantrag ist der Weg in einen abgeschlossenen Monat (Z6) — nur für diese eine Zeile.
  perform set_config('app.monatsabschluss_korrektur', 'an', true);
  insert into public.time_entries (id, company_id, user_id, user_name, date, status, start_time, end_time,
    break_duration, travel_time, project_number, customer_name, helper_name, vehicle_plate, comment,
    is_helper, is_emergency, is_night_work, nacht_abgewaehlt, zeitfelder, source, last_edited_by, last_edited_by_uid)
  values (p_antrag.eintrag_id, p_antrag.company_id, p_antrag.user_id, person, z.date, 'Anwesend', z.start_time, z.end_time,
    coalesce(z.break_duration, 0), z.travel_time, z.project_number, z.customer_name, z.helper_name, z.vehicle_plate, z.comment,
    coalesce(z.is_helper, false), coalesce(z.is_emergency, false), coalesce(z.is_night_work, false), z.nacht_abgewaehlt, z.zeitfelder,
    'manual', ich, auth.uid());
  perform set_config('app.monatsabschluss_korrektur', '', true);
end;
$$;
revoke all on function app.zeit_nachtrag_umsetzen(public.zeitkorrekturen, jsonb) from public, anon, authenticated;

/* LÖSCHEN UMSETZEN — nur aus `zeit_korrektur_entscheiden`, siehe oben. */
create or replace function app.zeit_loeschung_umsetzen(
  p_antrag public.zeitkorrekturen, p_zeile public.time_entries, p_eintrag jsonb, p_geaendert_am timestamptz, p_ohne text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Eine ältere App kennt die Art nicht und schickt die Werte ihrer Maske.
  if p_eintrag -> 'loeschen' is distinct from 'true'::jsonb then
    raise exception 'Beantragt ist, die Buchung zu löschen — bitte die App neu laden und den Antrag noch einmal öffnen' using errcode = '22023';
  end if;
  if (p_geaendert_am is not null and p_zeile.updated_at is distinct from p_geaendert_am)
     or (p_geaendert_am is null and (to_jsonb(p_zeile) || jsonb_build_object('freie_angaben',
           (select coalesce(jsonb_object_agg(w.feld_id::text, w.wert), '{}'::jsonb)
              from public.zeitbuchung_feldwerte w where w.eintrag_id = p_zeile.id))) - p_ohne <> p_antrag.vorher - p_ohne) then
    raise exception 'Die Buchung hat sich inzwischen geändert. Bitte neu öffnen und prüfen.' using errcode = '22023';
  end if;
  perform app.zeit_korrektur_grenzen('loeschen', p_zeile);
  -- app.zeitausgleich_vier_augen: die freie Zeit stünde sonst wieder als eigenes Guthaben da.
  if p_zeile.status = 'Zeitausgleich' and p_zeile.user_id = auth.uid()
     and app.entscheidet_jemand_anderer(p_zeile.company_id, p_zeile.user_id) then
    raise exception 'Über den eigenen Zeitausgleich entscheidet jemand anderer (Vier-Augen-Prinzip).' using errcode = '42501';
  end if;
  -- app.jugendschutz_buerobuchung: heute hält das schon die Rolle — über den Antrag entscheidet nur das Büro.
  if app.jugendschutz_gesperrt(p_zeile.id) is not null then
    raise exception 'Diese vom Büro gebuchte Zeit überschreitet die Grenze für Jugendliche — löschen kann sie nur das Büro.' using errcode = '42501';
  end if;
  perform set_config('app.monatsabschluss_korrektur', 'an', true);
  delete from public.time_entries where id = p_zeile.id;
  perform set_config('app.monatsabschluss_korrektur', '', true);
end;
$$;
revoke all on function app.zeit_loeschung_umsetzen(public.zeitkorrekturen, public.time_entries, jsonb, timestamptz, text[]) from public, anon, authenticated;

/*
  DIE ENTSCHEIDUNG VERZWEIGT NACH DER ART — gezielter Textersatz am Endstand;
  der Weg für „ändern“ bleibt Zeichen für Zeichen, wie er war.
*/
do $migration$
declare
  quelle text;
  paar text[];
begin
  quelle := pg_get_functiondef('public.zeit_korrektur_entscheiden(uuid, text, text, jsonb, timestamptz)'::regprocedure);
  if position('app.zeit_nachtrag_umsetzen(' in quelle) = 0 then
    foreach paar slice 1 in array array[
      array[
        E' if p_stand=''umgesetzt'' then\n   select * into e from public.time_entries where id=a.eintrag_id for update;\n   if e.id is null then',
        E' if p_stand=''umgesetzt'' and a.art=''nachtrag'' then\n'
        '   perform app.zeit_nachtrag_umsetzen(a, p_eintrag);\n'
        ' elsif p_stand=''umgesetzt'' then\n   select * into e from public.time_entries where id=a.eintrag_id for update;\n'
        '   if a.art=''loeschen'' and e.id is not null and p_eintrag is not null then\n'
        '     perform app.zeit_loeschung_umsetzen(a, e, p_eintrag, p_geaendert_am, ohne);\n'
        '   elsif e.id is null then']] loop
      if position(paar[1] in quelle) = 0 then
        raise exception 'zeit_korrektur_entscheiden: Stelle fehlt: %', paar[1];
      end if;
      quelle := replace(quelle, paar[1], paar[2]);
    end loop;
    execute quelle;
  end if;

  /*
    DIE SPERRMELDUNG NENNT BEIDE WEGE: ohne das Modul Korrekturanträge und
    beim Buchen für jemand anderen bleibt nur, den Monat wieder zu öffnen.
  */
  quelle := pg_get_functiondef('app.monat_abgeschlossen_sperre()'::regprocedure);
  if position('oder nachdem das Büro ihn wieder geöffnet hat' in quelle) = 0 then
    if position('Änderungen nur über einen Korrekturantrag''' in quelle) = 0 then
      raise exception 'monat_abgeschlossen_sperre: Stelle fehlt';
    end if;
    execute replace(quelle, 'Änderungen nur über einen Korrekturantrag''',
      'Änderungen nur über einen Korrekturantrag oder nachdem das Büro ihn wieder geöffnet hat''');
  end if;
end;
$migration$;
