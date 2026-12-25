/*
  ANGEBOTE NACHFASSEN AUF DER STARTSEITE (Durchsicht 23.11.2026, Befund A-16)

  Bisher kannte die Startseite nur Angebote, die über den Link angenommen
  wurden. Dass eine Bindefrist abläuft oder ein Entwurf aus dem
  Auftragseingang liegen blieb, sah nur, wer die Angebotsliste öffnete.

  `angebote_offen_stand` zählt über ALLE offenen Angebote und gibt je Gruppe
  die ältesten (höchstens drei, Budget B3) — dieselbe Bedingung für „offen“
  wie `listOffeneQuotes` (Entwurf oder Versendet) und dieselben Gruppen wie
  die Angebotsliste:
  - „abgelaufen“: versendet, die Bindefrist ist vorbei (dort „Nachfassen“);
  - „bald“: versendet, heute oder in den nächsten sieben Tagen zu Ende
    (dort „Wartet auf Antwort“, mit „Nur noch N Tage gültig“);
  - „entwurf“: Entwurf, vor mehr als sieben Tagen angelegt. Ein Entwurf mit
    abgelaufener Frist steht hier und nicht oben: beim Kunden ist er ja nicht.
  Kein Angebot steht in zwei Gruppen.

  RECHTE: die Führung, wie die Hinweise „Über Link angenommen“ und „Vom
  Kunden widerrufen“ — nachfassen und annehmen ist ihre Sache. Beträge
  stehen keine darin.
*/

create or replace function public.angebote_offen_stand(p_heute date, p_anzahl integer default 3)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  ergebnis jsonb;
begin
  if betrieb is null or app.ist_fuehrung() is not true then
    raise exception 'Offene Angebote fasst die Führung nach' using errcode = '42501';
  end if;
  if p_heute is null or p_anzahl is null or p_anzahl < 0 then
    raise exception 'Unbekannte Angabe für die offenen Angebote' using errcode = '22023';
  end if;

  with offen as (
    select q.id, q.quote_number, q.customer_name, q.valid_until,
           -- Kalendertage in Wien: ein abends angelegter Entwurf gehört zu diesem Abend, nicht zum nächsten Tag.
           (q.created_at at time zone 'Europe/Vienna')::date as angelegt,
           case when q.status = 'Entwurf' then 'entwurf'
                when q.valid_until < p_heute then 'abgelaufen'
                else 'bald' end as gruppe
      from public.quotes q
     where q.company_id = betrieb
       and q.status in ('Entwurf', 'Versendet')
  ),
  faellig as (
    select o.*, case when o.gruppe = 'entwurf' then o.angelegt else o.valid_until end as seit
      from offen o
     where case o.gruppe when 'entwurf' then o.angelegt < p_heute - 7
                         when 'bald' then o.valid_until <= p_heute + 7
                         else true end
  ),
  gereiht as (
    select f.*, row_number() over (partition by f.gruppe order by f.seit, f.quote_number) as platz,
           count(*) over (partition by f.gruppe) as menge
      from faellig f
  )
  select coalesce(jsonb_object_agg(g.gruppe, g.stand), '{}'::jsonb) into ergebnis
    from (
      select r.gruppe, jsonb_build_object(
               'anzahl', max(r.menge),
               'zeilen', coalesce(jsonb_agg(jsonb_build_object(
                           'id', r.id, 'nummer', r.quote_number, 'kunde', r.customer_name, 'seit', r.seit)
                         order by r.platz) filter (where r.platz <= p_anzahl), '[]'::jsonb)) as stand
        from gereiht r
       group by r.gruppe) g;
  return ergebnis;
end;
$$;

comment on function public.angebote_offen_stand(date, integer) is
  'A-16: offene Angebote zum Nachfassen — Zahl und die ältesten je Gruppe, für die Startseite der Führung.';

revoke all on function public.angebote_offen_stand(date, integer) from public, anon;
grant execute on function public.angebote_offen_stand(date, integer) to authenticated;
