-- DER BETRIEB ERFÄHRT VON EINEM NOTZUGANG (Durchsicht 23.11.2026, S-4).
--
-- Der Notzugang ist der einzige Weg, auf dem jemand ohne Zutun des Betriebs
-- bis zu 24 Stunden dessen Daten liest. Protokolliert war er immer, und
-- solange er offen ist, steht ein Band über der App. Wer in dieser Zeit nicht
-- hineinsah, erfuhr davon nur, wenn er von selbst das Protokoll aufschlug.
--
-- Jetzt: eine Meldung aufs Handy der Leitung beim Öffnen und eine Zeile auf
-- ihrer Startseite, bis sie es zur Kenntnis nimmt.

-- Ein Zeitpunkt des BETRIEBS, keine Angabe je Person — wer ihn setzte, tut nichts zur Sache.
alter table public.support_freigaben add column if not exists kenntnis_am timestamptz;

create or replace function app.support_freigabe_fest() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if new.grund is distinct from old.grund
     or new.stufe is distinct from old.stufe
     or new.gilt_bis is distinct from old.gilt_bis
     or new.notzugang is distinct from old.notzugang
     or new.gewaehrt_von is distinct from old.gewaehrt_von
     or new.created_at is distinct from old.created_at then
    raise exception 'An einer Freigabe lässt sich nur der Widerruf ändern' using errcode = '42501';
  end if;
  if old.widerrufen_am is not null and new.widerrufen_am is null then
    raise exception 'Ein Widerruf lässt sich nicht zurücknehmen — das ist eine neue Freigabe'
      using errcode = '42501';
  end if;
  -- Zur Kenntnis nimmt man einen beendeten Notzugang, und das einmal: vorher kann noch gelesen werden.
  if new.kenntnis_am is distinct from old.kenntnis_am
     and (old.kenntnis_am is not null or not old.notzugang
          or (new.widerrufen_am is null and new.gilt_bis > now())) then
    raise exception 'Zur Kenntnis nehmen lässt sich nur ein beendeter Notzugang' using errcode = '42501';
  end if;
  return new;
end;
$$;

/*
  WAS DIE LEITUNG NOCH WISSEN SOLL: offene Notzugänge und beendete, die noch
  niemand zur Kenntnis genommen hat, mit der Zahl der geöffneten Bereiche.

  `app.betrieb()`, nicht `app.lesebetrieb()`: gemeint ist der eigene Betrieb
  eines Kontos. Der Support selbst bekommt hier nichts und kann seinen eigenen
  Zugang nicht als gesehen abhaken.
*/
create or replace function public.notzugang_meldungen()
  returns table (id uuid, grund text, von timestamptz, bis timestamptz, offen boolean, zugriffe integer)
  language sql stable security definer
  set search_path = ''
as $$
  select f.id, f.grund, f.created_at, least(f.gilt_bis, coalesce(f.widerrufen_am, f.gilt_bis)),
         f.widerrufen_am is null and f.gilt_bis > now(),
         (select count(*)::integer from public.support_zugriffe z where z.freigabe_id = f.id)
    from public.support_freigaben f
   where app.hat_rolle(array['Geschäftsführung', 'Administrator']) is true
     and f.company_id = app.betrieb()
     and f.notzugang
     and f.kenntnis_am is null
   order by f.created_at desc
   limit 20
$$;

revoke all on function public.notzugang_meldungen() from public, anon;
grant execute on function public.notzugang_meldungen() to authenticated;

create or replace function public.notzugang_kenntnis(p_freigabe uuid) returns void
  language plpgsql security definer
  set search_path = ''
as $$
begin
  if app.hat_rolle(array['Geschäftsführung', 'Administrator']) is not true then
    raise exception 'Das nimmt nur die Leitung des Betriebs zur Kenntnis' using errcode = '42501';
  end if;
  -- Ein zweites Mal (zwei Personen, zwei Geräte) ist kein Fehler: der erste Zeitpunkt bleibt.
  update public.support_freigaben
     set kenntnis_am = now()
   where id = p_freigabe and company_id = app.betrieb() and kenntnis_am is null;
end;
$$;

revoke all on function public.notzugang_kenntnis(uuid) from public, anon;
grant execute on function public.notzugang_kenntnis(uuid) to authenticated;

/*
  WER DIE MELDUNG BEKOMMT — nur für die Function, die sie verschickt. Ohne den
  Grund (Entscheidung E-F17): er ist Freitext und stünde am Sperrbildschirm.
*/
create or replace function public.push_notzugang(p_freigabe uuid) returns jsonb
  language sql stable security definer
  set search_path = ''
as $$
  select jsonb_build_object(
    'freigabe', f.id,
    'bis', f.gilt_bis,
    'empfaenger', coalesce((
      select jsonb_agg(u.id)
        from public.users u
       where u.company_id = f.company_id and u.active
         and u.role in ('Geschäftsführung', 'Administrator')), '[]'::jsonb))
    from public.support_freigaben f
   where f.id = p_freigabe and f.notzugang
     and f.widerrufen_am is null and f.gilt_bis > now()
$$;

revoke all on function public.push_notzugang(uuid) from public, anon, authenticated;
grant execute on function public.push_notzugang(uuid) to service_role;

-- Am Öffnen hängt nichts: `push_anstossen` fängt jeden eigenen Fehler ab.
create or replace function app.push_bei_notzugang() returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  perform app.push_anstossen(jsonb_build_object(
    'quelle', 'support', 'art', 'notzugang',
    'zeile', jsonb_build_object('id', new.id, 'company_id', new.company_id)));
  return null;
end;
$$;

revoke all on function app.push_bei_notzugang() from public, anon, authenticated;

drop trigger if exists support_freigaben_melden on public.support_freigaben;
create trigger support_freigaben_melden after insert on public.support_freigaben
  for each row when (new.notzugang) execute function app.push_bei_notzugang();
