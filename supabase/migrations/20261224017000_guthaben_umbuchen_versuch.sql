-- Dezember 2026, V1: ein Guthaben umbuchen — beim zweiten Anlauf nicht doppelt.
--
-- WAS VORHER WAR: Bricht das Netz nach dem Buchen und vor der Antwort ab,
-- sagt die App „bitte noch einmal“. Bei einem Teilbetrag (300 € von 1.200 €
-- Guthaben) reichten Guthaben und Rest auch für den zweiten Klick: 600 €
-- waren umgebucht. Beim vollen Betrag kam statt der Bestätigung „Auf … stehen
-- 0,00 € Guthaben“.
--
-- JETZT: die App gibt je Versuch eine Kennung mit; sie wird die Kennung der
-- Umbuchung (`umbuchung`). Steht sie schon da, kommt sie zurück, gebucht wird
-- nichts. Trägt sie andere Angaben, bucht die Funktion nichts und sagt, was
-- angekommen ist (SL409).
--
-- VERTRÄGLICH MIT DER ALTEN APP: `p_versuch` hat einen Vorgabewert; ohne ihn
-- läuft alles wie bisher. Die alte Fassung mit drei Parametern entfällt, sonst
-- könnte PostgREST den Aufruf keiner von beiden zuordnen. Übrige Regeln und
-- Meldungen unverändert aus `20261116050800_guthaben_umbuchen.sql`.

drop function if exists public.guthaben_umbuchen(uuid, uuid, numeric);
drop function if exists public.guthaben_umbuchen(uuid, uuid, numeric, uuid);

create function public.guthaben_umbuchen(p_von uuid, p_auf uuid, p_betrag numeric, p_versuch uuid default null) returns uuid
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  heute date := (now() at time zone 'Europe/Vienna')::date;
  von public.invoices;
  auf public.invoices;
  guthaben numeric(12,2);
  rest numeric(12,2);
  kennung uuid := coalesce(p_versuch, gen_random_uuid());
  frueher public.zahlungseingaenge;
  wer text;
begin
  if betrieb is null or not app.angemeldet() or not app.ist_buch_oder_spitze() then
    raise exception 'Umbuchen darf, wer Zahlungen erfasst.' using errcode = '42501';
  end if;
  if p_von is null or p_auf is null or p_von = p_auf then
    raise exception 'Umgebucht wird von einer Rechnung auf eine andere.' using errcode = '22023';
  end if;
  if p_betrag is null or p_betrag <= 0 or p_betrag <> round(p_betrag, 2) then
    raise exception 'Der Betrag der Umbuchung ist größer null und auf den Cent genau.' using errcode = '22023';
  end if;

  -- Beide sperren, in fester Reihenfolge: zwei Umbuchungen in Gegenrichtung warten aufeinander.
  perform 1 from public.invoices i where i.id in (p_von, p_auf) order by i.id for update;
  select * into von from public.invoices i where i.id = p_von and i.company_id = betrieb;
  select * into auf from public.invoices i where i.id = p_auf and i.company_id = betrieb;
  if von.id is null or auf.id is null then
    raise exception 'Eine der beiden Rechnungen gibt es hier nicht.' using errcode = 'P0002';
  end if;

  /*
    DERSELBE VERSUCH NOCH EINMAL: nach den Sperren, damit ein Anlauf, der noch
    läuft, fertig ist — und vor allen Prüfungen, denn die messen am Guthaben,
    das der erste Anlauf schon verbraucht hat.
  */
  if p_versuch is not null then
    select * into frueher from public.zahlungseingaenge z where z.umbuchung = p_versuch and z.betrag > 0 limit 1;
    if frueher.id is not null then
      if frueher.company_id <> betrieb then
        raise exception 'Die Umbuchung konnte nicht gebucht werden — bitte die Seite neu laden.' using errcode = '22023';
      end if;
      if frueher.invoice_id = auf.id and frueher.betrag = p_betrag and exists (
        select 1 from public.zahlungseingaenge z where z.umbuchung = p_versuch and z.invoice_id = von.id and z.betrag = -p_betrag
      ) then
        return p_versuch;
      end if;
      raise exception 'Die vorige Umbuchung ist doch angekommen: % € auf %. Bitte prüfen, ob diese noch dazugehört.',
        replace(frueher.betrag::text, '.', ','),
        (select i.invoice_number from public.invoices i where i.id = frueher.invoice_id)
        using errcode = 'SL409';
    end if;
  end if;

  if coalesce(von.customer_id::text, lower(btrim(von.customer_name))) is distinct from
     coalesce(auf.customer_id::text, lower(btrim(auf.customer_name))) then
    raise exception 'Ein Guthaben wird nur mit einer Rechnung desselben Kunden verrechnet.' using errcode = '22023';
  end if;
  if auf.payment_status = 'Storniert' then
    raise exception 'Auf eine stornierte Rechnung wird nicht umgebucht.' using errcode = '22023';
  end if;

  guthaben := coalesce(von.bezahlt_betrag, 0) - case when von.payment_status = 'Storniert' then 0 else von.total_brutto end;
  if p_betrag > guthaben then
    raise exception 'Auf % stehen % € Guthaben — mehr lässt sich nicht umbuchen.',
      von.invoice_number, replace(greatest(guthaben, 0)::text, '.', ',')
      using errcode = '22023';
  end if;
  rest := auf.total_brutto - coalesce(auf.bezahlt_betrag, 0);
  if p_betrag > rest then
    raise exception 'Auf % sind nur % € offen — mehr wäre wieder ein Guthaben.',
      auf.invoice_number, replace(greatest(rest, 0)::text, '.', ',')
      using errcode = '22023';
  end if;

  select u.name into wer from public.users u where u.id = auth.uid();
  perform set_config('app.umbuchung', 'ja', true);
  insert into public.zahlungseingaenge
    (company_id, invoice_id, datum, betrag, art, hinweis, erfasst_von, erfasst_von_name, umbuchung)
  values
    (betrieb, von.id, heute, -p_betrag, 'Umbuchung', 'Guthaben verrechnet mit ' || auf.invoice_number, auth.uid(), wer, kennung),
    (betrieb, auf.id, heute, p_betrag, 'Umbuchung', 'Guthaben aus ' || von.invoice_number, auth.uid(), wer, kennung);
  perform set_config('app.umbuchung', '', true);
  return kennung;
end;
$$;

revoke all on function public.guthaben_umbuchen(uuid, uuid, numeric, uuid) from public, anon;
grant execute on function public.guthaben_umbuchen(uuid, uuid, numeric, uuid) to authenticated, service_role;
