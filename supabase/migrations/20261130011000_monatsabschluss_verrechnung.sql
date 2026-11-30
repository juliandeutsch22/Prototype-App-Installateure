/*
  DER MONATSABSCHLUSS SCHÜTZT DIE ARBEITSZEITAUFZEICHNUNG, NICHT DEN
  VERRECHNUNGSSTAND (Z-1, N-Z-1, Entscheidung E-B1 — Durchsicht 23.11.2026).

  Seit dem Monatsabschluss (20261116022000) weist `time_entries_abgeschlossen`
  JEDES Ändern einer Buchung eines abgeschlossenen Monats ab. Damit scheiterten
  auch Handgriffe, die die Aufzeichnung gar nicht ändern:
  - Rechnung ausstellen, stornieren, Storno aufheben (`is_billed`,
    `invoice_number` an den verrechneten Buchungen),
  - eine Baustelle umnummern (`project_number` an ihren Buchungen),
  - Einstufung, Lehrbeginn oder Lehrzeit einer Person ändern: der Auslöser
    `users_satz_nachziehen` leert `satz` an allen unverrechneten Buchungen,
    ohne Datumsgrenze (N-Z-1).

  WAS SICH ÄNDERT
  1. Die Sperre lässt ein UPDATE durch, das außer `is_billed`,
     `invoice_number`, `updated_at` und `satz` nichts ändert. Verglichen wird
     über `to_jsonb(new) - Spalten`: eine später hinzukommende Spalte bleibt
     von selbst gesperrt — die Ausnahme ist eine feste, kurze Liste.
     `satz` gehört dazu (E-B1): der Satz ist Verrechnung und Nachkalkulation,
     nicht Arbeitszeitaufzeichnung; ein direkt geschriebener Wert hält ohnehin
     nicht (`app.satz_setzen` setzt ihn selbst).
  2. `baustelle_umnummern` gibt mit einem eigenen Merker zusätzlich
     `project_number` frei — und setzt ihn gleich nach seinem UPDATE zurück,
     damit in derselben Transaktion kein freies Ändern durchgeht.
  3. Im abgeschlossenen Monat rechnen die Auslöser nichts nach, solange sich
     Zeiten, Stand und Abwahl nicht ändern (die Sperre vergleicht, BEVOR sie
     laufen — nachgestellt kippte sonst `is_night_work` beim Ausstellen, wenn
     die Nachtzeit des Betriebs inzwischen geändert war):
     - `app.nacht_setzen`: Nacht-Kennzeichen bleibt.
     - `app.satz_setzen`: rechnet nur neu, wenn `satz` ausdrücklich geleert
       wurde (durch `app.satz_nachziehen`) oder Person bzw. Tag wechseln
       (nur über Korrekturantrag oder Dienst möglich). So zieht eine
       Berichtigung des Lehrbeginns den Satz unverrechneter Stunden weiter
       nach — wie heute —, eine Rechnung ändert ihn nicht.
     - Baustelle: die Kennung bleibt, solange die Nummer bleibt (eigener
       Auslöser, siehe unten).
  Offene Monate rechnen wie bisher. Anlegen und Löschen bleiben gesperrt.
  Der Korrekturantrag (Merker `app.monatsabschluss_korrektur`) und der
  Dienstschlüssel gehen wie bisher an allem vorbei.
*/

create or replace function app.monat_abgeschlossen_sperre() returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  tag date;
  -- Verrechnungsstand und Satz — nicht die Aufzeichnung (Z-1, E-B1).
  frei text[] := array['is_billed', 'invoice_number', 'updated_at', 'satz'];
begin
  if app.ist_dienst() or coalesce(current_setting('app.monatsabschluss_korrektur', true), '') = 'an' then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' then
    -- Nur innerhalb von `baustelle_umnummern` gesetzt und gleich wieder geleert.
    if coalesce(current_setting('app.monatsabschluss_umnummern', true), '') = 'an' then
      frei := array_append(frei, 'project_number');
    end if;
    if (to_jsonb(new) - frei) = (to_jsonb(old) - frei) then
      return new;
    end if;
  end if;
  foreach tag in array array[
    case when tg_op in ('UPDATE', 'DELETE') then old.date end,
    case when tg_op in ('INSERT', 'UPDATE') then new.date end] loop
    if tag is not null and app.monat_abgeschlossen(coalesce(new.company_id, old.company_id), tag) then
      raise exception 'Der Monat % ist abgeschlossen — Änderungen nur über einen Korrekturantrag', to_char(tag, 'MM/YYYY')
        using errcode = '23514';
    end if;
  end loop;
  return coalesce(new, old);
end;
$$;

revoke all on function app.monat_abgeschlossen_sperre() from public, anon, authenticated;

create or replace function app.nacht_setzen() returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  m integer;
begin
  -- Verrechnet bleibt verrechnet — auch im Storno-Schritt (siehe `verrechnet_bleibt_verrechnet`).
  if tg_op = 'UPDATE' and coalesce(old.is_billed, false) then
    return new;
  end if;
  -- … und beim Rücklauf: er bringt die Buchung so, wie sie verrechnet wurde.
  if tg_op = 'INSERT' and coalesce(new.is_billed, false) and app.ist_dienst() then
    return new;
  end if;
  /*
    IM ABGESCHLOSSENEN MONAT RECHNET NICHTS NACH (Z-1), solange Tag, Zeiten,
    Stand und Abwahl bleiben. Das Kennzeichen steht in Lohn-CSV und
    Stundennachweis; eine inzwischen geänderte Nachtzeit des Betriebs darf es
    beim Ausstellen einer Rechnung nicht umdrehen.
  */
  if tg_op = 'UPDATE'
     and new.date is not distinct from old.date
     and new.start_time is not distinct from old.start_time
     and new.end_time is not distinct from old.end_time
     and new.status is not distinct from old.status
     and new.nacht_abgewaehlt is not distinct from old.nacht_abgewaehlt
     and app.monat_abgeschlossen(new.company_id, new.date) then
    return new;
  end if;
  new.nacht_abgewaehlt := nullif(btrim(coalesce(new.nacht_abgewaehlt, '')), '');
  if new.status = 'Anwesend' and new.start_time is not null and new.end_time is not null then
    select app.nacht_minuten(new.start_time, new.end_time, c.nacht_von, c.nacht_bis) into m
      from public.companies c where c.id = new.company_id;
    new.is_night_work := new.nacht_abgewaehlt is null and coalesce(m, 0) > 0;
  else
    -- Ohne Von und Bis gibt es nichts abzuwählen; es gilt der Haken.
    new.nacht_abgewaehlt := null;
  end if;
  return new;
end;
$$;

revoke all on function app.nacht_setzen() from public, anon, authenticated;

create or replace function app.satz_setzen() returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.is_billed then
    new.satz := old.satz;
    new.ins_budget := old.ins_budget;
    return new;
  end if;

  if tg_op = 'INSERT' or new.user_id is distinct from old.user_id then
    if not (app.ist_dienst() and tg_op = 'INSERT' and new.ins_budget is not null) then
      new.ins_budget := (
        select case when u.einstufung = 'lehrling' then u.stunden_ins_budget end
          from public.users u
         where u.id = new.user_id);
    end if;
  else
    new.ins_budget := old.ins_budget;
  end if;

  if app.ist_dienst() and new.satz is not null
     and (tg_op = 'INSERT' or new.satz is distinct from old.satz) then
    return new;
  end if;
  /*
    IM ABGESCHLOSSENEN MONAT (E-B1) rechnet der Satz nur neu, wenn er
    ausdrücklich geleert wurde — das tut `app.satz_nachziehen` nach einer
    Berichtigung von Einstufung, Lehrbeginn oder Lehrzeit — oder wenn Person
    oder Tag wechseln. Eine Rechnung, ein Storno, ein Umnummern lassen ihn,
    wie er ist.
  */
  if tg_op = 'UPDATE' and new.satz is not null
     and new.user_id is not distinct from old.user_id
     and new.date is not distinct from old.date
     and app.monat_abgeschlossen(new.company_id, new.date) then
    new.satz := old.satz;
    return new;
  end if;
  new.satz := app.satzklasse_am(new.user_id, new.date);
  return new;
end;
$$;

revoke all on function app.satz_setzen() from public, anon, authenticated;

/*
  DIE BAUSTELLE IM ABGESCHLOSSENEN MONAT: `app.baustelle_aufloesen` sucht die
  Kennung bei jedem Schreiben neu über die Nummer — mit den Rechten des
  Aufrufers (es liest `projects` unter dessen Zeilenschutz) und soll das
  behalten. Ob der Monat abgeschlossen ist, darf ein Konto dagegen nicht selbst
  fragen (`app.monat_abgeschlossen` ist intern). Deshalb ein eigener Auslöser
  mit Eigentümerrechten gleich danach (Name sortiert direkt hinter
  `time_entries_baustelle`): bleibt die Nummer, bleibt die Kennung.
*/
create or replace function app.baustelle_im_abschluss_halten() returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if new.project_number is not distinct from old.project_number
     and new.project_id is distinct from old.project_id
     and app.monat_abgeschlossen(new.company_id, new.date) then
    new.project_id := old.project_id;
  end if;
  return new;
end;
$$;

revoke all on function app.baustelle_im_abschluss_halten() from public, anon, authenticated;

drop trigger if exists time_entries_baustelle_im_abschluss on public.time_entries;
create trigger time_entries_baustelle_im_abschluss
  before update on public.time_entries
  for each row execute function app.baustelle_im_abschluss_halten();

/*
  BAUSTELLE UMNUMMERN: der Merker gilt nur für das eine UPDATE der Buchungen
  (Textersatz am Endstand, Regel 13). Dazu die Rollenprüfung als `is not
  true` (N-S-4): `app.ist_fuehrung()` kann NULL ergeben.
*/
do $migration$
declare
  quelle text := pg_get_functiondef('public.baustelle_umnummern(uuid,text)'::regprocedure);
  stellen constant text[][] := array[
    [$a$  if not app.ist_fuehrung() then
    raise exception 'Die Nummer einer Baustelle ändert nur die Leitung' using errcode = '42501';$a$,
     $n$  if app.ist_fuehrung() is not true then
    raise exception 'Die Nummer einer Baustelle ändert nur die Leitung' using errcode = '42501';$n$],
    [$a$  update public.time_entries set project_number = neu
   where company_id = betrieb and project_number = alt;
  get diagnostics n = row_count; bewegt := bewegt || jsonb_build_object('buchungen', n);$a$,
     $n$  -- Z-1: im abgeschlossenen Monat gibt der Merker genau diese Spalte frei —
  -- und nur für dieses eine UPDATE.
  perform set_config('app.monatsabschluss_umnummern', 'an', true);
  update public.time_entries set project_number = neu
   where company_id = betrieb and project_number = alt;
  get diagnostics n = row_count; bewegt := bewegt || jsonb_build_object('buchungen', n);
  perform set_config('app.monatsabschluss_umnummern', '', true);$n$]
  ];
  i integer;
begin
  if position('app.monatsabschluss_umnummern' in quelle) > 0 then
    return;
  end if;
  for i in 1 .. array_length(stellen, 1) loop
    if (length(quelle) - length(replace(quelle, stellen[i][1], ''))) / length(stellen[i][1]) <> 1 then
      raise exception 'baustelle_umnummern: Stelle % fehlt oder ist nicht eindeutig', i;
    end if;
    quelle := replace(quelle, stellen[i][1], stellen[i][2]);
  end loop;
  execute quelle;
end;
$migration$;
