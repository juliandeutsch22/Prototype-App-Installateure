/*
  KOSTENSÄTZE „GÜLTIG AB“ (Durchsicht 23.11.2026, G-15)

  Je Betrieb gab es genau einen Kostensatz. Nach der Lohnerhöhung im Jänner
  rechnete die Nachkalkulation damit auch jede Stunde des Vorjahres teurer:
  eine längst abgeschlossene Baustelle bekam im Nachhinein einen anderen
  Deckungsbeitrag.

  DER SATZ, DER DASTEHT, BLEIBT DER SATZ VON ANFANG AN — nichts wird
  umgeschrieben. Dazu kommen Änderungen mit ihrem ersten Tag:

    [{"ab": "2027-01-01", "fach": 47.5, "helper": 36, "stufen": {"lj1": 18}}]

  In derselben Zeile statt in einer eigenen Tabelle: es sind eine Handvoll
  Einträge je Betrieb, immer zusammen gelesen, mit genau den Leserechten der
  Zeile (nur die Spitze). Ohne Änderungen rechnet alles wie bisher.
*/
create or replace function app.kostensatz_aenderungen_gueltig(a jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  e jsonb;
  tag date;
  tage date[] := '{}';
begin
  if jsonb_typeof(a) <> 'array' then return false; end if;
  for e in select value from jsonb_array_elements(a) loop
    if jsonb_typeof(e) <> 'object'
       or jsonb_typeof(e -> 'ab') is distinct from 'string'
       or (e ->> 'ab') !~ '^\d{4}-\d{2}-\d{2}$'
       or jsonb_typeof(e -> 'fach') is distinct from 'number'
       or jsonb_typeof(e -> 'helper') is distinct from 'number' then
      return false;
    end if;
    if (e ->> 'fach')::numeric < 0 or (e ->> 'fach')::numeric > 10000
       or (e ->> 'helper')::numeric < 0 or (e ->> 'helper')::numeric > 10000
       or not app.stufen_gueltig(e -> 'stufen') then
      return false;
    end if;
    begin
      tag := (e ->> 'ab')::date;
    exception when others then
      return false;
    end;
    -- Zwei Sätze ab demselben Tag: welcher gälte, wüsste niemand.
    if tag = any (tage) then return false; end if;
    tage := tage || tag;
  end loop;
  return true;
end;
$$;

-- Die Prüfung läuft mit den Rechten der Person, die speichert.
revoke all on function app.kostensatz_aenderungen_gueltig(jsonb) from public, anon;
grant execute on function app.kostensatz_aenderungen_gueltig(jsonb) to authenticated, service_role;

alter table public.betrieb_kostensaetze
  add column if not exists aenderungen jsonb not null default '[]'::jsonb;
alter table public.betrieb_kostensaetze drop constraint if exists betrieb_kostensaetze_aenderungen;
alter table public.betrieb_kostensaetze add constraint betrieb_kostensaetze_aenderungen
  check (app.kostensatz_aenderungen_gueltig(aenderungen));

comment on column public.betrieb_kostensaetze.aenderungen is
  'Spätere Kostensätze mit ihrem ersten Tag (G-15): [{ab, fach, helper, stufen}]. Davor gilt fach/helper/stufen der Zeile.';

/*
  DER EINLASS NIMMT DIE ÄNDERUNGEN MIT. Fehlt der Schlüssel, bleiben sie, wie
  sie sind: eine ältere Fassung der App, die noch auf einem Gerät läuft,
  schickt ihn nicht und darf sie nicht löschen (wie bei `stufen`).
*/
create or replace function app.kostensaetze_einlass()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.cost_rates is null then
    return new;
  end if;
  insert into public.betrieb_kostensaetze (company_id, fach, helper, stufen, aenderungen)
  values (new.id, (new.cost_rates ->> 'fach')::numeric, (new.cost_rates ->> 'helper')::numeric,
          new.cost_rates -> 'stufen', coalesce(new.cost_rates -> 'aenderungen', '[]'::jsonb))
  on conflict (company_id) do update
    set fach = excluded.fach,
        helper = excluded.helper,
        stufen = case when new.cost_rates ? 'stufen' then excluded.stufen
                      else public.betrieb_kostensaetze.stufen end,
        aenderungen = case when new.cost_rates ? 'aenderungen' then excluded.aenderungen
                           else public.betrieb_kostensaetze.aenderungen end;
  new.cost_rates := null;
  return new;
end;
$$;
