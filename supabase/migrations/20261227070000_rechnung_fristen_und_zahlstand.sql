/*
  RECHNUNGSDATUM UND FRISTEN AUS EINER HAND, ZAHLSTAND NEU RECHNEN
  (Durchsicht 23.11.2026, Grenzen 30 und 29).

  GRENZE 30. Seit G5 (`20261116050200_rechnungsdatum_vom_server.sql`) gilt der
  Tag der Datenbank, die App schickte ihren trotzdem mit — ein Gerät mit
  falscher Uhr konnte deshalb gar nicht ausstellen. Jetzt schickt sie statt
  dreier Tage die Vereinbarung: `zahlungsziel_tage` und `skonto_tage` im Kopf.
  Datum, Zahlungsziel und Skontofrist rechnet diese Funktion und gibt sie
  zurück; genau so kommen sie auf das PDF.

  EINE ÄLTERE APP-FASSUNG schickt weiter Tage und keine Vereinbarung: für sie
  ändert sich nichts, auch die Absage bei falscher Uhr bleibt.

  GRENZE 29. Eine Schlussrechnung mit Rest null gilt seit G4 beim Ausstellen
  als bezahlt; ältere stehen „Offen“, und ein Eingang über null Euro geht
  nicht. Der Bestand wird nicht umgeschrieben (Altdaten) — `zahlstand_neu_rechnen`
  rechnet auf Wunsch des Betriebs EINE Rechnung nach, mit derselben Funktion
  wie jeder Eingang.
*/
create or replace function app.rechnungsfristen(p_kopf jsonb, p_datum date)
returns jsonb
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  ziel integer := floor(nullif(p_kopf ->> 'zahlungsziel_tage', '')::numeric);
  skonto integer := floor(nullif(p_kopf ->> 'skonto_tage', '')::numeric);
  zugesagt boolean := nullif(p_kopf ->> 'skonto_prozent', '') is not null;
begin
  if ziel is null then
    return '{}'::jsonb;
  end if;
  if ziel not between 0 and 3650 or skonto not between 0 and 3650 or (zugesagt and skonto is null) then
    raise exception 'Zahlungsziel und Skontofrist sind Tage ab dem Rechnungsdatum — bitte die Konditionen prüfen.'
      using errcode = '22023';
  end if;
  -- Die Skontofrist endet spätestens mit dem Zahlungsziel, wie in der Vorschau (`skontoBedingung`).
  return jsonb_build_object(
    'due_date', p_datum + ziel,
    'skonto_bis', case when zugesagt then p_datum + least(skonto, ziel) end);
end;
$$;
revoke all on function app.rechnungsfristen(jsonb, date) from public, anon;
grant execute on function app.rechnungsfristen(jsonb, date) to authenticated;

do $$
declare
  s text[];
  def text;
begin
  foreach s slice 1 in array array[
    array['public.rechnung_ausstellen(jsonb,jsonb,jsonb,text,integer,integer,boolean,uuid)',
          'select i.id, i.invoice_number, i.invoice_date into schon',
          'select i.id, i.invoice_number, i.invoice_date, i.due_date, i.skonto_bis into schon'],
    array['public.rechnung_ausstellen(jsonb,jsonb,jsonb,text,integer,integer,boolean,uuid)',
          '''invoice_date'', schon.invoice_date, ''bereits'', true)',
          '''invoice_date'', schon.invoice_date, ''due_date'', schon.due_date, ''skonto_bis'', schon.skonto_bis, ''bereits'', true)'],
    array['public.rechnung_ausstellen(jsonb,jsonb,jsonb,text,integer,integer,boolean,uuid)',
          '  jahr := extract(year from datum)::integer;',
          '  jahr := extract(year from datum)::integer;
  -- Zahlungsziel und Skontofrist zählen ab DIESEM Tag, nicht ab dem des Geräts (Grenze 30).
  p_kopf := coalesce(p_kopf, ''{}''::jsonb) || app.rechnungsfristen(p_kopf, datum);'],
    array['public.rechnung_ausstellen(jsonb,jsonb,jsonb,text,integer,integer,boolean,uuid)',
          '''invoice_date'', datum, ''bereits'', false)',
          '''invoice_date'', datum,
                            ''due_date'', p_kopf -> ''due_date'', ''skonto_bis'', p_kopf -> ''skonto_bis'', ''bereits'', false)'],
    array['public.rechnung_ersetzen(uuid,text,jsonb,jsonb,jsonb,text,integer,uuid)',
          'select i.id, i.invoice_number, i.invoice_date into schon',
          'select i.id, i.invoice_number, i.invoice_date, i.due_date, i.skonto_bis into schon'],
    array['public.rechnung_ersetzen(uuid,text,jsonb,jsonb,jsonb,text,integer,uuid)',
          '''invoice_date'', schon.invoice_date, ''bereits'', true)',
          '''invoice_date'', schon.invoice_date, ''due_date'', schon.due_date, ''skonto_bis'', schon.skonto_bis, ''bereits'', true)']
  ] loop
    def := pg_get_functiondef(s[1]::regprocedure);
    if position(s[3] in def) = 0 then
      if position(s[2] in def) = 0 then
        raise exception 'Die Stelle in % ist nicht mehr da: %', s[1], s[2];
      end if;
      execute replace(def, s[2], s[3]);
    end if;
  end loop;
end;
$$;

create or replace function public.zahlstand_neu_rechnen(p_invoice uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Nicht der Support: `lesebetrieb` ist der eigene Betrieb.
  betrieb text := app.lesebetrieb();
  stand text;
begin
  if betrieb is null or not coalesce(app.ist_buch_oder_spitze(), false) then
    raise exception 'Den Zahlstand rechnet neu, wer im Betrieb Zahlungen erfasst.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.invoices i where i.id = p_invoice and i.company_id = betrieb) then
    raise exception 'Diese Rechnung gibt es hier nicht.' using errcode = 'P0002';
  end if;
  perform app.zahlstand_setzen(p_invoice);
  select i.payment_status into stand from public.invoices i where i.id = p_invoice;
  return stand;
end;
$$;
revoke all on function public.zahlstand_neu_rechnen(uuid) from public, anon;
grant execute on function public.zahlstand_neu_rechnen(uuid) to authenticated;
