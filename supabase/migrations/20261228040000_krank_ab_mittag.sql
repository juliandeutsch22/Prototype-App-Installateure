-- ═══════════════════════════════════════════════════════════════════════
-- KRANK AB MITTAG (Durchsicht 23.11.2026, Z-8).
--
-- Wer von 7 bis 11 Uhr arbeitet und krank heimgeht, stand mit vier Stunden
-- Arbeit und vier Stunden Minus da: „Krank“ gilt für den ganzen Tag, und die
-- Krankmeldung überging jeden Tag, an dem schon etwas gebucht war. Für die
-- restlichen Stunden besteht aber Entgeltfortzahlung.
--
-- DIE REGEL, dieselbe wie beim Berufsschultag mit Arbeit danach: am ERSTEN
-- Tag einer Krankmeldung steht „Krank“ neben gearbeiteter Zeit, und
-- gutgeschrieben wird nur, was die Arbeit vom Tagessoll offen lässt. An
-- jedem späteren Tag bleibt „Krank“ allein: wer zwischendurch arbeitet, ist
-- nicht krank, dann endet die Meldung.
--
-- BEIDE REIHENFOLGEN: erst gebucht, dann krank gemeldet
-- (`krankmeldung_speichern`) und erst krank gemeldet, dann den Vormittag
-- nachgetragen (`app.ganzer_tag_allein`, auch für den Timer).
--
-- WAS GLEICH BLEIBT. Die Regel greift nur bei Zeilen aus einer Krankmeldung.
-- Eine ältere Zeile „Krank“ ohne Meldung neben Arbeit (Einspielung, Zeit vor
-- der Sperre) zählt weiter wie bisher. Wird bei einer bestehenden Meldung
-- nur das Ende geändert, rührt das den ersten Tag nicht an.
--
-- Gezielter Textersatz am Endstand; fehlt eine Stelle, bricht sie ab. Der
-- Rechenstand (`app.zeitkonto_rechenstand`) ändert sich mit der Funktion:
-- die Zwischenstände rechnen sich einmal neu, mit denselben Zahlen.
-- ═══════════════════════════════════════════════════════════════════════

/** Ist diese Zeile der erste Tag einer Krankmeldung? Nur dort steht „Krank“ neben Arbeit. */
create or replace function app.krank_erster_tag(p_status text, p_meldung uuid, p_tag date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_status = 'Krank' and p_meldung is not null
     and exists (select 1 from public.krankmeldungen k where k.id = p_meldung and k.von = p_tag)
$$;
revoke all on function app.krank_erster_tag(text, uuid, date) from public, anon, authenticated;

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

-- 1. Die Sperre „ein ganzer Tag steht allein“.
select pg_temp.ersetzen(pg_get_functiondef('app.ganzer_tag_allein()'::regprocedure), array[
  array[
    $a$and not (new.status = 'Berufsschule' and t.status = 'Anwesend')$a$,
    $b$and not (new.status = 'Berufsschule' and t.status = 'Anwesend')
       -- Krank ab Mittag (Z-8): am ersten Tag der Meldung neben Arbeit.
       and not (t.status = 'Anwesend' and app.krank_erster_tag(new.status, new.krankmeldung_id, new.date))$b$],
  array[
    $a$and t.status <> 'Berufsschule'$a$,
    $b$and t.status <> 'Berufsschule'
       and not app.krank_erster_tag(t.status, t.krankmeldung_id, t.date)$b$]
]);

-- 2. Die Krankmeldung legt den ersten Tag zur gebuchten Arbeit dazu.
select pg_temp.ersetzen(pg_get_functiondef('public.krankmeldung_speichern(uuid,uuid,date,date,text,text,boolean)'::regprocedure), array[
  array[
    $a$  zeitraum date[];
begin$a$,
    $b$  zeitraum date[];
  -- Krank ab Mittag (Z-8): kommt der erste Tag neu dazu, steht er auch neben Arbeit.
  neuer_beginn boolean;
begin$b$],
  array[
    $a$  delete from public.time_entries
   where krankmeldung_id = kennung and not (date = any(tage));$a$,
    $b$  /*
    Nur ein NEUER Beginn: wer eine bestehende Meldung verlängert, ändert den
    ersten Tag nicht mit. Ein abgeschlossener Monat bleibt, wie er war — der
    Tag wird dann wie bisher übersprungen, statt die Meldung abzuweisen.
  */
  neuer_beginn := (k.id is null or k.von is distinct from p_von) and not app.monat_abgeschlossen(betrieb, p_von);

  -- Rückt der Beginn nach vorne, ist der alte erste Tag ein mittlerer: neben Arbeit steht „Krank“ dort nicht.
  delete from public.time_entries t
   where t.krankmeldung_id = kennung
     and (not (t.date = any(tage))
          or (t.date = k.von and k.von is distinct from p_von and exists (
                select 1 from public.time_entries a
                 where a.company_id = betrieb and a.user_id = person.id and a.date = t.date
                   and a.status = 'Anwesend')));$b$],
  array[
    $a$      where e.company_id = betrieb and e.user_id = person.id and e.date = t);
  get diagnostics angelegt = row_count;$a$,
    $b$      where e.company_id = betrieb and e.user_id = person.id and e.date = t
        and not (neuer_beginn and t = p_von and e.status = 'Anwesend'));
  get diagnostics angelegt = row_count;$b$],
  array[
    $a$            and e.krankmeldung_id is distinct from kennung)),$a$,
    $b$            and e.krankmeldung_id is distinct from kennung)
         -- Der erste Tag neben Arbeit ist eingetragen, nicht übersprungen.
         and not exists (
         select 1 from public.time_entries m
          where m.company_id = betrieb and m.user_id = person.id and m.date = t
            and m.krankmeldung_id = kennung)),$b$]
]);

-- 3. Das Zeitkonto: gutgeschrieben wird, was die Arbeit vom Tagessoll offen lässt.
select pg_temp.ersetzen(pg_get_functiondef('app.zeitkonto_rechnung(uuid[],date,date)'::regprocedure), array[
  array[
    $a$e.unterricht_min, p.halbe,$a$,
    $b$e.unterricht_min, e.krankmeldung_id, p.halbe,$b$],
  array[
    $a$when b.status = 'Berufsschule' and coalesce(b.unterricht_min, 0) > 0 then ($a$,
    $b$when (b.status = 'Berufsschule' and coalesce(b.unterricht_min, 0) > 0)
                       -- Krank ab Mittag (Z-8): ohne Unterricht bleibt `Soll − Arbeit`, nie unter null.
                       or (b.status = 'Krank' and b.krankmeldung_id is not null) then ($b$],
  array[
    $a$greatest(least(b.unterricht_min, s.soll), s.soll - x.arbeit)$a$,
    $b$greatest(least(case when b.status = 'Berufsschule' then b.unterricht_min else 0 end, s.soll), s.soll - x.arbeit)$b$]
]);

drop function pg_temp.ersetzen(text, text[]);

/*
  4. Der Zwischenstand eines Monats gilt nur, solange seine Eingaben gelten —
  dazu zählt jetzt, ob ein Krank-Tag aus einer Meldung stammt (der
  Fremdschlüssel löst ihn beim Löschen der Meldung davon).
*/
create or replace trigger time_entries_zeitkonto_stand_aendern
  after update on public.time_entries
  for each row
  when (old.user_id is distinct from new.user_id
     or old.company_id is distinct from new.company_id
     or old.date is distinct from new.date
     or old.status is distinct from new.status
     or old.start_time is distinct from new.start_time
     or old.end_time is distinct from new.end_time
     or old.break_duration is distinct from new.break_duration
     or old.hours is distinct from new.hours
     or old.unterricht_min is distinct from new.unterricht_min
     or old.krankmeldung_id is distinct from new.krankmeldung_id)
  execute function app.zeitkonto_stand_buchung();
