/*
  M-11 (Durchsicht 23.11.2026, Paket 6): GELIEFERTE KOMMISSIONSWARE IST
  KEINE ZUSAGE GEGEN DEN BESTAND.

  Kommissionsware geht bei der Lieferung nicht in den Bestand
  (`einkauf_geliefert`: `kommission = not gebucht`, M6) — sie liegt bei ihrer
  Anforderung. Gezählt wurde jede gelieferte, unverbuchte Einkaufszeile
  trotzdem als Zusage. Solange der Artikel nicht geführt war, fiel das nicht
  auf; nahm das Büro ihn danach ins Lager, stand „frei“ um die Kommission zu
  niedrig, und „Aus Lager“ wies ab, obwohl das Regal reichte.

  Die Bedingung steht in fünf Funktionen. Geändert wird sie hier in drei
  (`app.lager_zugesagt`, `app.bestellvorschlag_stand`, `app.deckung_frei_vor`)
  und als Textersatz in `lager_frei` (20261130070000 — die Funktion stellt
  Paket 1 auf den Supportzugang um). NICHT in `materialdeckung`: dort stuft
  sie eine Anforderung als „bereit“ ein, und abholbereite Kommissionsware ist
  bereit.

  Text jeder Funktion aus der Datenbank (Endstand), geändert nur in der
  Bedingung.
*/

create or replace function app.lager_zugesagt(p_material uuid, p_ausser uuid)
 returns numeric
 language sql
 stable security definer
 set search_path to ''
as $function$
  select (
  select coalesce(sum(o.quantity), 0)
    from public.material_orders o
   where o.material_id = p_material
     and o.id <> p_ausser
     and o.transaction_type = 'order'
     and not o.processed
     and o.lagerort_id is null
     and (o.beschaffung = 'lager'
          -- M-11: Kommissionsware liegt bei der Anforderung, nicht im Bestand.
          or (o.beschaffung = 'einkauf' and o.geliefert_am is not null and not o.kommission)
          or (o.beschaffung is null and o.status = 'Abholbereit'))
  ) + app.ruest_reserviert(p_material)
$function$;

create or replace function app.bestellvorschlag_stand(p_betrieb text, p_ids uuid[])
 returns table(material_id uuid, name text, einheit text, artikelnummer text, mindestmenge numeric, sollbestand numeric, verpackungseinheit numeric, frei numeric, zulauf numeric, grund text, menge numeric)
 language sql
 stable security definer
 set search_path to ''
as $function$
  with heute as (
    select (now() at time zone 'Europe/Vienna')::date as d
  ),
  kandidaten as (
    select m.id
      from public.materials m
     where m.company_id = p_betrieb
       and m.lagerartikel
       and m.mindestmenge is not null
       and (p_ids is null or m.id = any (p_ids))
    union
    select p.material_id
      from public.einsatz_material_positionen p
      join public.einsatz_material e on e.id = p.einsatz_material_id
     cross join heute h
     where e.company_id = p_betrieb
       and p.material_id is not null
       and e.date >= h.d
       and not coalesce(e.geladen ? p.id, false)
       and (p_ids is null or p.material_id = any (p_ids))
    union
    select o.material_id
      from public.material_orders o
     where o.company_id = p_betrieb
       and o.material_id is not null
       and o.transaction_type = 'order'
       and not o.processed
       and o.lagerort_id is null
       and (o.beschaffung = 'lager'
            -- M-11: Kommissionsware ist keine Zusage gegen den Bestand.
            or (o.beschaffung = 'einkauf' and o.geliefert_am is not null and not o.kommission)
            or (o.beschaffung is null and o.status = 'Abholbereit'))
       and (p_ids is null or o.material_id = any (p_ids))
  ),
  rechnung as (
    select m.id, m.name, m.unit, m.article_number, m.mindestmenge, m.sollbestand, m.verpackungseinheit,
           app.deckung_frei_vor(p_betrieb, m.id, h.d - 1, null, null, h.d) as frei,
           coalesce((select sum(k.menge) from public.einkauf_posten k
                      where k.company_id = p_betrieb and k.material_id = m.id and k.geliefert_am is null), 0) as zulauf
      from kandidaten c
      join public.materials m on m.id = c.id and m.company_id = p_betrieb and not m.ausgelaufen
     cross join heute h
  ),
  bewertet as (
    select r.*,
           case when r.frei + r.zulauf < 0 then 'fehlmenge'
                when r.mindestmenge is not null and r.frei + r.zulauf < r.mindestmenge then 'mindestmenge'
           end as grund,
           greatest(coalesce(r.sollbestand, r.mindestmenge, 0), 0) - (r.frei + r.zulauf) as roh
      from rechnung r
  )
  select b.id, b.name, b.unit, b.article_number, b.mindestmenge, b.sollbestand, b.verpackungseinheit,
         b.frei, b.zulauf, b.grund, app.bestellmenge(b.roh, b.verpackungseinheit, b.unit)
    from bewertet b
   where b.grund is not null
     and b.roh > 0
$function$;

create or replace function app.deckung_frei_vor(p_betrieb text, p_material uuid, p_datum date, p_angelegt timestamp with time zone, p_liste uuid, p_heute date)
 returns numeric
 language sql
 stable security definer
 set search_path to ''
as $function$
  select coalesce((select m.stock from public.materials m
                    where m.id = p_material and m.company_id = p_betrieb), 0)
       - (select coalesce(sum(o.quantity), 0)
            from public.material_orders o
           where o.company_id = p_betrieb
             and o.material_id = p_material
             and o.transaction_type = 'order'
             and not o.processed
             and o.lagerort_id is null
             and (o.beschaffung = 'lager'
                  -- M-11: Kommissionsware ist keine Zusage gegen den Bestand.
                  or (o.beschaffung = 'einkauf' and o.geliefert_am is not null and not o.kommission)
                  or (o.beschaffung is null and o.status = 'Abholbereit')))
       - (select coalesce(sum(greatest(p.menge - app.ruest_angefordert(e.id, p.id), 0)), 0)
            from public.einsatz_material_positionen p
            join public.einsatz_material e on e.id = p.einsatz_material_id
           where p.material_id = p_material
             and e.company_id = p_betrieb
             and e.date >= p_heute
             and not coalesce(e.geladen ? p.id, false)
             and (p_datum < p_heute
                  or (e.date, e.created_at, e.id) < (p_datum, p_angelegt, p_liste)))
$function$;
