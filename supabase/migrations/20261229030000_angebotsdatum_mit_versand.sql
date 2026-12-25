-- Durchsicht 23.11.2026, N-A-2: Das neue Angebotsdatum gilt erst, wenn die Mail
-- wirklich hinausging.
--
-- WAS VORHER WAR: „Angebotsdatum auf heute setzen“ im Mailfenster speicherte
-- Datum und Bindefrist VOR dem Senden. Scheiterte die Mail (Mailserver,
-- Netz), blieb der Entwurf mit einem Datum stehen, an dem nichts hinausging.
-- Nachher setzen konnte die App es auch nicht: Mit dem Senden ist das Angebot
-- „Versendet“, und Datum und Frist sind dann fest.
--
-- JETZT merkt sich der Versand das Datum, das im gesendeten PDF steht, und
-- `beleg_versand_festhalten` setzt es zusammen mit „Versendet“ — beides oder
-- nichts. Ein eigener kleiner Aufruf statt zweier neuer Angaben an
-- `beleg_versand_vorbereiten`: dessen Aufrufform bleibt damit, wie sie ist,
-- und eine ältere Function arbeitet unverändert weiter.

alter table public.beleg_versand add column if not exists angebot_datum date;
alter table public.beleg_versand add column if not exists angebot_gueltig_bis date;

comment on column public.beleg_versand.angebot_datum is
  'N-A-2: Angebotsdatum im gesendeten PDF, wenn es mit dem Versand neu gesetzt wird; gilt am Angebot erst, wenn die Mail hinausging.';
comment on column public.beleg_versand.angebot_gueltig_bis is
  'N-A-2: die mitgerückte Bindefrist zu `angebot_datum`.';

create or replace function public.beleg_versand_angebotsdatum(p_id uuid, p_datum date, p_gueltig_bis date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.beleg_versand;
  q public.quotes;
  heute date := (now() at time zone 'Europe/Vienna')::date;
begin
  -- Nur zum eigenen, eben vorbereiteten Versand: die Rechte hat `beleg_versand_vorbereiten` schon geprüft.
  select * into v from public.beleg_versand x
   where x.id = p_id and x.company_id = app.betrieb() and x.von_uid = auth.uid() and x.zustand = 'laeuft' and x.art = 'angebot';
  if v.id is null then
    raise exception 'Diesen laufenden Versand gibt es nicht (mehr).' using errcode = 'P0002';
  end if;
  select * into q from public.quotes x where x.id = v.quote_id;
  if q.status is distinct from 'Entwurf' then
    raise exception 'Angebot % ist schon versendet — sein Datum bleibt. Bitte die Seite neu laden.', v.beleg_nummer using errcode = '55000';
  end if;
  -- Kein Datum in der Zukunft und keines vor dem bisherigen; ein Tag Spielraum gibt es nicht, um Mitternacht zählt der neue Tag.
  if p_datum is null or p_gueltig_bis is null or p_datum > heute or p_datum < q.quote_date or p_gueltig_bis < p_datum then
    raise exception 'Angebotsdatum und Bindefrist passen nicht zusammen.' using errcode = '22023';
  end if;
  update public.beleg_versand x set angebot_datum = p_datum, angebot_gueltig_bis = p_gueltig_bis where x.id = v.id;
end;
$$;

revoke all on function public.beleg_versand_angebotsdatum(uuid, date, date) from public, anon;
grant execute on function public.beleg_versand_angebotsdatum(uuid, date, date) to authenticated;

-- Gezielter Textersatz am Endstand. Fehlt eine Stelle, bricht die Migration ab; ist sie ersetzt, geschieht nichts.
do $migration$
declare
  stelle text[];
  quelle text;
begin
  foreach stelle slice 1 in array array[
    array['public.beleg_versand_festhalten(uuid, boolean, text, text)',
      E'         set status = ''Versendet'', versendet_am = now(), aussteller_stand = app.aussteller_stand(q.company_id)\n',
      E'         set status = ''Versendet'', versendet_am = now(), aussteller_stand = app.aussteller_stand(q.company_id),\n'
      '             quote_date = coalesce(v.angebot_datum, quote_date), valid_until = coalesce(v.angebot_gueltig_bis, valid_until)\n'],
    array['public.beleg_versand_festhalten(uuid, boolean, text, text)',
      E'         jsonb_build_object(''status'', jsonb_build_object(''alt'', ''Entwurf'', ''neu'', ''Versendet'')),\n',
      E'         jsonb_build_object(''status'', jsonb_build_object(''alt'', ''Entwurf'', ''neu'', ''Versendet''))\n'
      '           -- Wie bisher beim Ändern des Entwurfs: das neue Datum steht im Verlauf.\n'
      '           || case when v.angebot_datum is distinct from q.quote_date and v.angebot_datum is not null\n'
      '                   then jsonb_build_object(''quote_date'', jsonb_build_object(''alt'', q.quote_date, ''neu'', v.angebot_datum)) else ''{}''::jsonb end\n'
      '           || case when v.angebot_gueltig_bis is distinct from q.valid_until and v.angebot_gueltig_bis is not null\n'
      '                   then jsonb_build_object(''valid_until'', jsonb_build_object(''alt'', q.valid_until, ''neu'', v.angebot_gueltig_bis)) else ''{}''::jsonb end,\n']
  ] loop
    quelle := replace(pg_get_functiondef(stelle[1]::regprocedure), E'\r', '');
    if position(stelle[3] in quelle) > 0 then
      continue;
    end if;
    if position(stelle[2] in quelle) = 0 then
      raise exception '%: Stelle nicht gefunden', stelle[1];
    end if;
    execute replace(quelle, stelle[2], stelle[3]);
  end loop;
end;
$migration$;
