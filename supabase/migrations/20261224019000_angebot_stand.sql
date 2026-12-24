-- Dezember 2026, G3: ein Angebotsentwurf überschreibt keine fremde Änderung
-- mehr, ohne zu fragen.
--
-- WAS VORHER WAR: Öffnen zwei denselben Entwurf und speichern nacheinander,
-- ersetzt der zweite Kopf und Positionen des ersten — ohne Hinweis auf
-- beiden Seiten.
--
-- JETZT schickt das Formular mit, auf welchem Stand (`updated_at`) seine
-- Eingabe beruht. Weicht die Datenbank ab, lehnt sie mit SL409 ab — derselbe
-- Code wie bei Einsatz und Rüstliste —, und die App fragt: übernehmen oder
-- die eigene Eingabe behalten.
--
-- VERTRÄGLICH MIT DER ALTEN APP: `p_stand` hat einen Vorgabewert; ohne ihn
-- speichert die Funktion wie bisher. Die Fassung mit drei Parametern entfällt,
-- sonst könnte PostgREST den Aufruf keiner von beiden zuordnen. Übriger Inhalt
-- unverändert aus `20261130031000_angebot_kunde_annahme.sql`. Das Recht zum
-- Aufruf haben Angemeldete; die Funktion wies andere schon bisher ab.

drop function if exists public.angebot_speichern(uuid, jsonb, jsonb);
drop function if exists public.angebot_speichern(uuid, jsonb, jsonb, timestamptz);

CREATE FUNCTION public.angebot_speichern(p_id uuid, p_kopf jsonb, p_positionen jsonb, p_stand timestamptz DEFAULT NULL)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  betrieb text := app.arbeitsbetrieb();
  alt public.quotes;
  neu public.quotes;
  kennung uuid;
  zeile jsonb;
  lauf integer := 0;
begin
  if betrieb is null or not app.angemeldet() then
    raise exception 'Nicht angemeldet' using errcode = '42501';
  end if;

  if p_id is not null then
    -- NEU (Dezember 2026, G3): erst sperren, dann lesen — sonst verglichen zwei gleichzeitige denselben alten Stand.
    if p_stand is not null then
      perform 1 from public.quotes where id = p_id for update;
    end if;
    select * into alt from public.quotes where id = p_id;
  end if;

  if alt.id is null then
    neu := jsonb_populate_record(null::public.quotes, p_kopf);
    -- Eine neue Fassung verweist nur auf ein Angebot DIESES Betriebs.
    if neu.vorgaenger_id is not null and not exists (
      select 1 from public.quotes v where v.id = neu.vorgaenger_id and v.company_id = betrieb
    ) then
      raise exception 'Das Angebot, das überarbeitet werden soll, gibt es in diesem Betrieb nicht'
        using errcode = '23503';
    end if;
    insert into public.quotes (
      company_id, quote_number, customer_id, customer_name, address,
      quote_date, valid_until, status, discount_mode, discount_value,
      discount_label, discount_amount, subtotal_netto, total_netto,
      total_vat, total_brutto, vat_rate, kalkulierte_stunden, notes,
      project_number, vorgaenger_id, liegenschaft_id, top_id,
      ansprechpartner_name, ansprechpartner_telefon, dringlichkeit, wunschtermin
    ) values (
      betrieb, neu.quote_number, neu.customer_id, neu.customer_name,
      neu.address, neu.quote_date, neu.valid_until,
      coalesce(neu.status, 'Entwurf'), neu.discount_mode, neu.discount_value,
      neu.discount_label, neu.discount_amount,
      coalesce(neu.subtotal_netto, 0), coalesce(neu.total_netto, 0),
      coalesce(neu.total_vat, 0), coalesce(neu.total_brutto, 0),
      neu.vat_rate, coalesce(neu.kalkulierte_stunden, 0), neu.notes,
      neu.project_number, neu.vorgaenger_id, neu.liegenschaft_id, neu.top_id,
      neu.ansprechpartner_name, neu.ansprechpartner_telefon, neu.dringlichkeit, neu.wunschtermin
    ) returning id into kennung;
  else
    kennung := alt.id;
    neu := jsonb_populate_record(alt, p_kopf);

    /*
      NUR DER ENTWURF ÄNDERT SEINEN INHALT. Verglichen wird Spalte für
      Spalte statt „wurde etwas mitgeschickt": die Ansicht schickt beim
      Annehmen den Status und die Baustelle, und das soll weiter gehen.
      Liegenschaft und Top gehören nicht zum Inhalt (oben, 5a).
    */
    if alt.status <> 'Entwurf' and (
         p_positionen is not null
      or (neu.quote_number, neu.customer_id, neu.customer_name, neu.address,
          neu.quote_date, neu.valid_until, neu.discount_mode, neu.discount_value,
          neu.discount_label, neu.discount_amount, neu.subtotal_netto,
          neu.total_netto, neu.total_vat, neu.total_brutto, neu.vat_rate,
          neu.kalkulierte_stunden, neu.notes)
         is distinct from
         (alt.quote_number, alt.customer_id, alt.customer_name, alt.address,
          alt.quote_date, alt.valid_until, alt.discount_mode, alt.discount_value,
          alt.discount_label, alt.discount_amount, alt.subtotal_netto,
          alt.total_netto, alt.total_vat, alt.total_brutto, alt.vat_rate,
          alt.kalkulierte_stunden, alt.notes)
    ) then
      raise exception 'Nur ein Entwurf lässt sich ändern — dieses Angebot ist „%"', alt.status
        using errcode = '55000';
    end if;

    /*
      NEU (Dezember 2026, G3): DER STAND, AUF DEM DIE EINGABE BERUHT. Hat
      inzwischen jemand anderer den Entwurf gespeichert, gingen dessen
      Positionen still verloren — jetzt fragt die App nach. Auf Millisekunden
      verglichen, genauer führt die App Zeitpunkte nicht. Ohne `p_stand`
      (ältere App, bloßer Statuswechsel) wird nicht verglichen.
    */
    if p_stand is not null
       and date_trunc('milliseconds', alt.updated_at) is distinct from date_trunc('milliseconds', p_stand) then
      raise exception 'Angebot % wurde inzwischen anderswo geändert.', alt.quote_number
        using errcode = 'SL409';
    end if;

    /*
      NEU (Durchsicht 23.11.2026, A-14): EIN ANGENOMMENES ANGEBOT BLEIBT AN
      SEINER BAUSTELLE. Die Annahme hat dort Budget gebucht; umgehängt stünde
      es an einer Baustelle ohne Budget und fehlte in der Rechnung der
      richtigen. Abgewiesen mit Meldung statt still übergangen. Ein
      versendetes Angebot umzuhängen bleibt (`angebot_annehmen_mit_ziel`),
      `baustelle_umnummern` zieht die Nummer weiter direkt nach.
    */
    if alt.status = 'Angenommen' and neu.project_number is distinct from alt.project_number then
      raise exception 'Angebot % ist angenommen und gehört zur Baustelle % — umhängen geht nicht; dafür zuerst „Annahme zurücknehmen“.', alt.quote_number, alt.project_number
        using errcode = '55000';
    end if;

    update public.quotes set
      quote_number        = neu.quote_number,
      customer_id         = neu.customer_id,
      customer_name       = neu.customer_name,
      address             = neu.address,
      quote_date          = neu.quote_date,
      valid_until         = neu.valid_until,
      status              = neu.status,
      discount_mode       = neu.discount_mode,
      discount_value      = neu.discount_value,
      discount_label      = neu.discount_label,
      discount_amount     = neu.discount_amount,
      subtotal_netto      = neu.subtotal_netto,
      total_netto         = neu.total_netto,
      total_vat           = neu.total_vat,
      total_brutto        = neu.total_brutto,
      vat_rate            = neu.vat_rate,
      kalkulierte_stunden = neu.kalkulierte_stunden,
      notes               = neu.notes,
      project_number      = neu.project_number,
      liegenschaft_id     = neu.liegenschaft_id,
      top_id              = neu.top_id,
      ansprechpartner_name    = neu.ansprechpartner_name,
      ansprechpartner_telefon = neu.ansprechpartner_telefon,
      dringlichkeit           = neu.dringlichkeit,
      wunschtermin            = neu.wunschtermin
     where id = kennung;
  end if;

  if p_positionen is not null then
    delete from public.quote_lines where quote_id = kennung;
    for zeile in select * from jsonb_array_elements(p_positionen) loop
      insert into public.quote_lines (
        company_id, quote_id, position, label, qty, unit, unit_price, netto,
        ist_arbeitszeit, art, rabatt_prozent, material_id
      ) values (
        betrieb, kennung, lauf, zeile ->> 'label', (zeile ->> 'qty')::numeric,
        coalesce(zeile ->> 'unit', ''), (zeile ->> 'unit_price')::numeric,
        (zeile ->> 'netto')::numeric, (zeile ->> 'ist_arbeitszeit')::boolean,
        coalesce(zeile ->> 'art', 'position'), (zeile ->> 'rabatt_prozent')::numeric,
        -- Ein Artikel aus einem fremden Betrieb bleibt kein Verweis.
        (select m.id from public.materials m
          where m.id = nullif(zeile ->> 'material_id', '')::uuid and m.company_id = betrieb)
      );
      lauf := lauf + 1;
    end loop;
  end if;

  return kennung;
end;
$function$;

revoke all on function public.angebot_speichern(uuid, jsonb, jsonb, timestamptz) from public, anon;
grant execute on function public.angebot_speichern(uuid, jsonb, jsonb, timestamptz) to authenticated, service_role;
