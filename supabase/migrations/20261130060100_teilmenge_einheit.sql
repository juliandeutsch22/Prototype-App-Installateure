/*
  M-10 (Durchsicht 23.11.2026, Paket 6): DIE EINHEIT EINER FREI GETIPPTEN
  ANFORDERUNG GEHT BEIM TEILEN MIT.

  `app.anforderung_abspalten` (Teilmengen, M5) entstand, bevor die Spalte
  `einheit` kam (M8), und wurde danach nicht mehr angefasst: der abgespaltene
  Teil einer freien Anforderung „30 m“ stand als „10“ ohne Einheit da. Der
  Auslöser `material_orders_einheit` setzt sie nur für Katalogartikel — für
  die bleibt alles, wie es ist (er überschreibt mit der Einheit des Artikels).

  Text aus der Datenbank (Endstand); neu ist nur `einheit` in der Liste.
*/
create or replace function app.anforderung_abspalten(p_id uuid, p_menge numeric)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  a public.material_orders%rowtype;
  neu uuid := gen_random_uuid();
begin
  select * into a from public.material_orders where id = p_id for update;
  if a.id is null then
    raise exception 'Diese Anforderung gibt es nicht mehr' using errcode = 'P0002';
  end if;
  if a.transaction_type <> 'order' or a.processed then
    raise exception 'Eine verbuchte Anforderung oder eine Retoure lässt sich nicht teilen' using errcode = '23514';
  end if;
  if p_menge is null or p_menge <= 0 or p_menge >= a.quantity then
    raise exception 'Die Teilmenge liegt zwischen null und der angeforderten Menge (%).', trim_scale(a.quantity)
      using errcode = '22023';
  end if;

  perform set_config('app.anforderung_teil', neu::text, true);
  perform set_config('app.ort_setzen', 'ja', true);
  insert into public.material_orders (
    id, company_id, material_id, material_name, quantity, note, project_number, project_id,
    status, is_urgent, transaction_type, condition, user_id, user_name, processed, source,
    beschaffung, supplier_id, bestellt_am, geliefert_am, liefertermin,
    erfasst_von, erfasst_von_name, ruestliste_id, ruest_position, lagerort_id, kommission, created_at,
    -- M-10: sonst stünde der Teil einer freien Zeile ohne Einheit da.
    einheit
  ) values (
    neu, a.company_id, a.material_id, a.material_name, p_menge, a.note, a.project_number, a.project_id,
    a.status, a.is_urgent, a.transaction_type, a.condition, a.user_id, a.user_name, false, a.source,
    a.beschaffung, a.supplier_id, a.bestellt_am, a.geliefert_am, a.liefertermin,
    a.erfasst_von, a.erfasst_von_name, a.ruestliste_id, a.ruest_position, a.lagerort_id, a.kommission, a.created_at,
    a.einheit
  );
  update public.material_orders set quantity = a.quantity - p_menge where id = p_id;
  perform set_config('app.ort_setzen', '', true);
  perform set_config('app.anforderung_teil', '', true);
  return neu;
end;
$function$;
