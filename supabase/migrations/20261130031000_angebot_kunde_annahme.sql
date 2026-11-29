/*
  ANGEBOTE: DER KUNDE PASST ZUR BAUSTELLE, „ANGENOMMEN“ BLEIBT ANGENOMMEN
  (Durchsicht 23.11.2026, Paket 3: A-3, A-14).

  Die Texte der geänderten Funktionen sind aus der Datenbank geholt
  (`pg_get_functiondef`), nicht aus den Dateien abgeschrieben. Signaturen
  und Rechte bleiben.
*/

CREATE OR REPLACE FUNCTION app.angebot_annehmen_kern(p_angebot uuid, p_praefix text, p_abrechnung text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  q public.quotes; k public.customers; p public.projects; nummer text; jahr integer; lfd bigint; mit_liegenschaft boolean;
begin
  select * into q from public.quotes where id = p_angebot for update;
  if q.id is null then raise exception 'Angebot nicht gefunden' using errcode = 'P0002'; end if;
  if p_abrechnung is null or p_abrechnung not in ('Regie', 'Pauschal', 'Einheitspreis') then
    raise exception 'Unbekannte Abrechnungsart' using errcode = '22023';
  end if;
  -- G15: vor dem Zähler, damit keine Baustellennummer für nichts vergeben wird.
  if q.status = 'Ersetzt' then
    raise exception 'Angebot % ist durch eine andere Fassung ersetzt', q.quote_number using errcode = '55000';
  end if;
  select * into p from public.projects
    where company_id = q.company_id and project_number = q.project_number
    for update;
  -- A3: schon angenommen — dieselbe Baustelle, ohne ein zweites Mal Budget zu buchen.
  if q.status = 'Angenommen' and p.id is not null then
    return p.project_number;
  end if;
  /*
    NEU (Durchsicht 23.11.2026, A-3): EIN NACHTRAG NUR AN EINE BAUSTELLE
    DESSELBEN KUNDEN — für jeden Weg, nicht nur für `angebot_annehmen_mit_ziel`.
    Über den Annahme-Link und den alten Weg `angebot_annehmen` landete ein
    Angebot an Familie Berger sonst an der Baustelle der Hausverwaltung:
    Budget, Akte und Pauschalrechnung eines fremden Kunden. Erst nach dem
    Zweig „schon angenommen“ — der wiederholte Aufruf nach verlorener
    Antwort gibt bei Altangeboten weiter dieselbe Baustelle zurück. Ohne
    Kundenkennung an einer der beiden Seiten (Altdaten) hängt es weiter an.
  */
  if p.id is not null and q.customer_id is not null and p.customer_id is not null
     and q.customer_id <> p.customer_id then
    raise exception 'Baustelle % gehört zu %, das Angebot % an % — ein Nachtrag geht nur an eine Baustelle desselben Kunden',
      p.project_number, p.customer_name, q.quote_number, q.customer_name
      using errcode = '22023';
  end if;
  if p.id is not null then
    -- A3: Nachtrag — die Baustelle besteht, ihr Budget wächst um die kalkulierten Stunden.
    nummer := p.project_number;
    update public.projects
       set estimated_hours = case when q.kalkulierte_stunden > 0
                                  then coalesce(estimated_hours, 0) + q.kalkulierte_stunden
                                  else estimated_hours end,
           status = case when status = 'Abgeschlossen' then 'Aktiv' else status end
     where id = p.id;
    update public.quotes set nachtrag = true where id = q.id;
  else
    jahr := extract(year from now() at time zone 'Europe/Vienna');
    lfd := app.naechste_nummer_kern(q.company_id, 'projects', jahr, null);
    nummer := case when coalesce(p_praefix, '') = '' then '' else p_praefix || '-' end
      || jahr || '-' || lpad(lfd::text, greatest(4, length(lfd::text)), '0');
    -- Hinweis 11: der Ansprechpartner aus der Kundenakte, änderbar in der Baustelle.
    select * into k from public.customers where id = q.customer_id and company_id = q.company_id;
    -- M02c: Liegenschaft und Top des Angebots, solange das Modul an ist.
    mit_liegenschaft := q.liegenschaft_id is not null and app.modul_aktiv(q.company_id, 'kunden.liegenschaften');
    -- A8: der Ansprechpartner vor Ort aus dem Angebot (aus dem Eingang), sonst der des Kunden.
    insert into public.projects(company_id, project_number, customer_id, customer_name, address,
      status, billing_mode, estimated_hours, description, contact_name, contact_phone, liegenschaft_id, top_id,
      dringlichkeit, wunschtermin)
    values(q.company_id, nummer, q.customer_id, q.customer_name, q.address, 'Aktiv', p_abrechnung,
      case when q.kalkulierte_stunden > 0 then q.kalkulierte_stunden end,
      coalesce(nullif(btrim(q.notes), '') || E'\n\n', '') || 'Aus Angebot ' || q.quote_number,
      coalesce(nullif(btrim(coalesce(q.ansprechpartner_name, '')), ''), nullif(btrim(coalesce(k.contact_name, '')), '')),
      coalesce(nullif(btrim(coalesce(q.ansprechpartner_telefon, '')), ''), nullif(btrim(coalesce(k.contact_phone, '')), '')),
      case when mit_liegenschaft then q.liegenschaft_id end, case when mit_liegenschaft then q.top_id end,
      q.dringlichkeit, q.wunschtermin);
  end if;
  -- Der Wächter am Status (`quotes_fassung_pruefen`) hält eine zweite angenommene Fassung auf.
  update public.quotes set status = 'Angenommen', project_number = nummer where id = q.id;
  -- G15: die übrigen offenen Fassungen desselben Angebots sind damit ersetzt.
  update public.quotes set status = 'Ersetzt'
   where id in (select app.angebot_fassungen(q.id))
     and id <> q.id
     and status in ('Entwurf', 'Versendet');
  return nummer;
end; $function$;

/*
  IST DAS ANGEBOT DER BAUSTELLE EINES ANDEREN KUNDEN ZUGEORDNET? (A-3) Dann
  die Baustelle mit Nummer und Kunde, sonst leer. Eine Stelle für den Zustand
  des Links, die Akte und das Erzeugen eines Links. Ohne Kundenkennung an
  einer der beiden Seiten (Altdaten) gilt die Zuordnung weiter.
*/
create or replace function app.angebot_fremde_baustelle(q public.quotes)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('nummer', p.project_number, 'kunde', p.customer_name)
    from public.projects p
   where q.id is not null
     and q.customer_id is not null
     and p.company_id = q.company_id
     and p.project_number = q.project_number
     and p.customer_id is not null
     and p.customer_id <> q.customer_id
   limit 1
$$;
revoke all on function app.angebot_fremde_baustelle(public.quotes) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION app.angebot_link_zustand(l angebot_links, q quotes)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when l.angenommen_am is not null then 'angenommen'
    when l.abgelehnt_am is not null then 'abgelehnt'
    when l.widerrufen_am is not null then 'widerrufen'
    when (now() at time zone 'Europe/Vienna')::date > l.gueltig_bis then 'abgelaufen'
    when q.id is null or q.status is distinct from 'Versendet' then 'gegenstandslos'
    -- A-3: der Baustelle eines anderen Kunden zugeordnet — der Kunde sieht „gilt nicht mehr“ statt eines Fehlers.
    when app.angebot_fremde_baustelle(q) is not null then 'gegenstandslos'
    when exists (select 1 from public.quotes x
                  where x.id in (select app.angebot_fassungen(q.id))
                    and x.id <> q.id and x.status = 'Angenommen') then 'gegenstandslos'
    -- A4: eine Fassung, die nach diesem Link entstand, überholt ihn.
    when app.angebot_link_neuere_fassung(l) is not null then 'neuere_fassung'
    -- A14: ein leeres Angebot (Link aus der Zeit vor A5) wird nicht angenommen.
    when not app.angebot_hat_position(q.id) then 'gegenstandslos'
    when app.angebot_link_inhalt(q) is distinct from l.schnappschuss -> 'angebot' then 'geaendert'
    else 'offen'
  end
$function$;

CREATE OR REPLACE FUNCTION public.angebot_links_stand(p_angebot uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  q public.quotes;
begin
  if not ((select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze())) then
    raise exception 'Annahme-Links liest, wer die Angebote liest' using errcode = '42501';
  end if;
  select * into q from public.quotes where id = p_angebot and company_id = (select app.lesebetrieb());
  if q.id is null then raise exception 'Angebot nicht gefunden' using errcode = 'P0002'; end if;
  return (
    select coalesce(jsonb_agg(
             to_jsonb(l) - array['schluessel_hash', 'schnappschuss', 'anfragen_fenster_ab', 'anfragen_im_fenster']
             || jsonb_build_object('zustand', app.angebot_link_zustand(l, q),
                                   'neuere_fassung', app.angebot_link_neuere_fassung(l),
                                   -- A-3: warum der Link nicht mehr gilt, steht in der Akte.
                                   'fremde_baustelle', app.angebot_fremde_baustelle(q))
             order by l.erzeugt_am desc, l.id), '[]'::jsonb)
      from public.angebot_links l
     where l.company_id = q.company_id and l.quote_id = q.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.angebot_link_erzeugen(p_angebot uuid, p_abrechnung text, p_praefix text, p_gueltig_bis date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  q public.quotes;
  andere public.quotes;
  heute date := (now() at time zone 'Europe/Vienna')::date;
  bis date;
  wer text;
  stand jsonb;
  schluessel text;
  neu public.angebot_links;
begin
  if app.hat_rolle(array['Projektleiter', 'Geschäftsführung', 'Administrator']) is not true then
    raise exception 'Annahme-Links erzeugt nur die Führung' using errcode = '42501';
  end if;
  select * into q from public.quotes where id = p_angebot and company_id = (select app.lesebetrieb());
  if q.id is null then raise exception 'Angebot nicht gefunden' using errcode = 'P0002'; end if;
  perform app.angebot_fassungen_sperren(q.id);
  select * into q from public.quotes where id = q.id;

  if not app.modul_aktiv(q.company_id, 'angebote.online_annahme') then
    raise exception 'Die Annahme per Link ist in diesem Betrieb ausgeschaltet (Einstellungen → Module)'
      using errcode = '55000';
  end if;
  if p_abrechnung is null or p_abrechnung not in ('Regie', 'Pauschal', 'Einheitspreis') then
    raise exception 'Ohne Abrechnungsart gibt es keinen Annahme-Link — Regie, Pauschal oder Einheitspreis'
      using errcode = '22023';
  end if;
  if p_praefix is null or p_praefix !~ '^[A-Z0-9-]{0,6}$' then
    raise exception 'Ohne Nummernvorsatz gibt es keinen Annahme-Link — höchstens sechs Großbuchstaben, Ziffern oder Bindestriche'
      using errcode = '22023';
  end if;
  if q.status not in ('Entwurf', 'Versendet') then
    raise exception 'Einen Annahme-Link gibt es nur für einen Entwurf oder ein versendetes Angebot — % ist „%“', q.quote_number, q.status
      using errcode = '55000';
  end if;
  select x.* into andere from public.quotes x
   where x.id in (select app.angebot_fassungen(q.id)) and x.id <> q.id and x.status = 'Angenommen'
   limit 1;
  if andere.id is not null then
    raise exception 'Von diesem Angebot ist schon die Fassung % angenommen — ein Annahme-Link entsteht nicht', andere.quote_number
      using errcode = '55000';
  end if;

  -- A-3: ein Link, den der Kunde nicht annehmen könnte, entsteht nicht — mit dem Grund.
  if app.angebot_fremde_baustelle(q) is not null then
    raise exception 'Angebot % ist der Baustelle % von % zugeordnet, einem anderen Kunden — ein Annahme-Link entsteht so nicht. Bitte die Zuordnung im Entwurf lösen („Kein Nachtrag“) oder eine Baustelle dieses Kunden wählen.',
      q.quote_number, app.angebot_fremde_baustelle(q) ->> 'nummer', app.angebot_fremde_baustelle(q) ->> 'kunde'
      using errcode = '22023';
  end if;

  bis := coalesce(p_gueltig_bis, case when q.valid_until >= heute then least(q.valid_until, heute + 365) else heute + 30 end);
  if bis < heute or bis > heute + 365 then
    raise exception 'Ein Annahme-Link gilt ab heute höchstens ein Jahr' using errcode = '22023';
  end if;

  -- Der Link ist der Versand: die Auslöser setzen `versendet_am`, die Firmendaten und das Journal.
  if q.status = 'Entwurf' then
    update public.quotes set status = 'Versendet' where id = q.id;
    select * into q from public.quotes where id = q.id;
  end if;

  wer := (select u.name from public.users u where u.id = auth.uid());
  update public.angebot_links a
     set widerrufen_am = now(), widerrufen_von_uid = auth.uid(), widerrufen_von_name = wer
   where a.quote_id = q.id
     and a.widerrufen_am is null and a.angenommen_am is null and a.abgelehnt_am is null;

  stand := app.angebot_link_schnappschuss(q);
  -- 32 Zufallsbytes, für eine Adresse lesbar (Base64 ohne „+/=“) — wie das Kalender-Abo.
  schluessel := translate(encode(extensions.gen_random_bytes(32), 'base64'), E'+/=\n', '-_');
  insert into public.angebot_links
    (company_id, quote_id, schluessel_hash, abrechnung, praefix, schnappschuss, schnappschuss_hash,
     gueltig_bis, erzeugt_von_uid, erzeugt_von_name)
  values
    (q.company_id, q.id, encode(sha256(convert_to(schluessel, 'UTF8')), 'hex'), p_abrechnung, p_praefix,
     stand, encode(sha256(convert_to(stand::text, 'UTF8')), 'hex'), bis, auth.uid(), wer)
  returning * into neu;

  return jsonb_build_object('id', neu.id, 'schluessel', schluessel, 'gueltig_bis', neu.gueltig_bis);
end;
$function$;

CREATE OR REPLACE FUNCTION app.angebot_versand_pruefen()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  andere text;
begin
  if app.ist_dienst() or coalesce(current_setting('app.annahme_zurueck', true), '') = 'ja'
     or new.status is not distinct from old.status then
    return new;
  end if;

  /*
    NEU (Durchsicht 23.11.2026, A-14): „ANGENOMMEN“ VERLÄSST NUR DIE RÜCKNAHME.
    Stand die Angebotsseite noch auf „Versendet“, während der Kunde über den
    Link annahm, setzte „Als abgelehnt markieren“ oder „Zurück in den
    Entwurf“ das Angebot zurück — die Baustelle blieb mit Budget stehen, ohne
    Grund und ohne Eintrag „Annahme zurückgenommen“. Die Rücknahme setzt
    ihren Merker (`app.annahme_zurueck`, oben), der Dienstschlüssel ebenso.
  */
  if old.status = 'Angenommen' then
    raise exception 'Angebot % ist angenommen — das nimmt nur „Annahme zurücknehmen“ zurück, mit Grund im Verlauf. Bitte die Seite neu laden.', old.quote_number
      using errcode = '55000';
  end if;

  if old.status = 'Entwurf' and new.status = 'Versendet' and not app.angebot_hat_position(new.id) then
    raise exception 'Angebot % hat keine Position — ein leeres Angebot wird nicht versendet', old.quote_number
      using errcode = '55000';
  end if;

  if old.status = 'Versendet' and new.status = 'Entwurf' then
    if exists (select 1 from public.angebot_links a
                where a.quote_id = new.id
                  and (a.zuerst_geoeffnet_am is not null or a.angenommen_am is not null or a.abgelehnt_am is not null)) then
      raise exception 'Der Kunde hat den Annahme-Link zu % schon geöffnet — zurück in den Entwurf geht nicht mehr; überarbeiten als neue Fassung', old.quote_number
        using errcode = '55000';
    end if;
    update public.angebot_links a
       set widerrufen_am = now(), widerrufen_von_uid = auth.uid(),
           widerrufen_von_name = (select u.name from public.users u where u.id = auth.uid())
     where a.quote_id = new.id
       and a.widerrufen_am is null and a.angenommen_am is null and a.abgelehnt_am is null;
    new.versendet_am := null;
    new.aussteller_stand := null;
  end if;

  if old.status = 'Abgelehnt' and new.status in ('Versendet', 'Entwurf') then
    if exists (select 1 from public.angebot_links a where a.quote_id = new.id and a.abgelehnt_am is not null) then
      raise exception 'Der Kunde hat % über den Link abgelehnt — das bleibt; überarbeiten als neue Fassung', old.quote_number
        using errcode = '55000';
    end if;
    select x.quote_number into andere from public.quotes x
     where x.id in (select app.angebot_fassungen(new.id)) and x.id <> new.id and x.status = 'Angenommen'
     limit 1;
    if andere is not null then
      raise exception 'Von diesem Angebot ist inzwischen die Fassung % angenommen — % bleibt abgelehnt', andere, old.quote_number
        using errcode = '55000';
    end if;
    new.abgelehnt_am := null;
    -- Wieder versendet heißt: wie vor der Ablehnung — derselbe Tag, dieselben Firmendaten.
    if new.status = 'Versendet' then
      new.versendet_am := old.versendet_am;
      new.aussteller_stand := old.aussteller_stand;
    else
      new.versendet_am := null;
      new.aussteller_stand := null;
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.angebot_speichern(p_id uuid, p_kopf jsonb, p_positionen jsonb)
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
