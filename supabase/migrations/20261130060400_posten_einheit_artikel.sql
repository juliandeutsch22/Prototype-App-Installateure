/*
  M-4 und N-M-1 (Durchsicht 23.11.2026, Paket 6): EIN POSTEN DER
  EINKAUFSLISTE MIT KATALOGARTIKEL TRÄGT DESSEN EINHEIT; „GELIEFERT“ NIMMT DIE
  MENGE IN DER EINHEIT DES ARTIKELS.

  Bis hierher durfte ein eigener Posten „2 Pkg“ an einem Artikel in Stk
  stehen, und „Geliefert“ buchte die Zahl roh: +2 statt +20 (M-4). Über den
  Umweg ebenso: ein frei getippter Posten, dessen Name genau einem Artikel
  entspricht, wurde über den Namen gebucht — „3 Pkg Pressfitting 15“ → +3 Stk
  (N-M-1). Für Anforderungen ist das seit M8 geregelt (`app.anforderung_einheit`).

  1. AUSLÖSER `einkauf_posten_einheit_wie_artikel`: mit Katalogartikel gilt
     dessen Einheit. Ohne Einheit bekommt der Posten sie; eine andere Einheit
     wird abgewiesen (eine noch geladene ältere App, die „2 Pkg“ schickt,
     bekommt einen verständlichen Satz, statt dass still „2 Stk“ gespeichert
     würde). GEPRÜFT WIRD NUR, WAS SICH WIRKLICH ÄNDERT (Vergleich alt/neu):
     „Geliefert“ setzt `material_id` bei jedem Posten mit; ein Altposten mit
     abweichender Einheit muss sich trotzdem liefern, teilliefern und
     stornieren lassen. Der Name „…_wie_artikel“ ordnet ihn nach
     `…_einheit_norm` (er sieht die geglättete Schreibweise) und vor
     `…_menge` (die Mengenprüfung sieht schon die richtige Einheit).

  2. `einkauf_geliefert(…, p_mengen)`: weicht die Einheit eines Postens von
     der seines Artikels ab (Altposten, oder ein freier Posten mit dem Namen
     eines Artikels), bucht die Funktion nicht mehr die Zahl des Postens,
     sondern die Menge in der Einheit des Artikels aus `p_mengen`
     (Kennung → Menge). Fehlt sie, weist sie ab und nennt beide Einheiten —
     auch eine ältere App, die die Angabe nicht kennt; sie buchte bisher
     falsch. Der Posten selbst wird nicht umgeschrieben (Altdaten bleiben):
     er bleibt „2 Pkg“, und ein freier Posten bleibt frei.

  3. `einkauf_teillieferung(…, p_menge_artikel)`: dasselbe für die
     Teillieferung — `p_menge` teilt den Posten in seiner Einheit,
     `p_menge_artikel` kommt in den Bestand.

  4. `lager_eingang` (Textersatz): der Wareneingang gegen einen Posten buchte
     schon richtig — er verteilt die getippte Menge in der Einheit des
     Artikels. Er reicht diese Menge jetzt ausdrücklich weiter, damit er bei
     einem Altposten nicht an der neuen Abweisung scheitert. Die Zahlen
     bleiben genau wie vorher.

  Die Signaturen von `einkauf_geliefert` und `einkauf_teillieferung` wachsen
  um eine Angabe mit Vorgabe NULL. Die alte Fassung wird entfernt, damit ein
  Aufruf mit drei bzw. vier Angaben eindeutig bleibt; Rechte wie vorher.
*/

-- 0. Wozu ein Posten gebucht würde und ob seine Einheit abweicht — eine Stelle für Auslöser und Funktionen.
create or replace function app.posten_artikel(p public.einkauf_posten)
 returns table(katalog uuid, einheit text, abweichend boolean)
 language sql
 stable security definer
 set search_path to ''
as $function$
  select k.id,
         m.unit,
         nullif(btrim(coalesce(p.einheit, '')), '') is not null
           and nullif(btrim(coalesce(m.unit, '')), '') is not null
           and app.einheit_norm(p.einheit) is distinct from app.einheit_norm(m.unit)
    from (select coalesce(p.material_id, app.katalogeintrag(p.company_id, p.material_name)) as id) k
    left join public.materials m on m.id = k.id and m.company_id = p.company_id
$function$;
revoke all on function app.posten_artikel(public.einkauf_posten) from public, anon;
-- `einkauf_geliefert` läuft mit den Rechten des Aufrufers.
grant execute on function app.posten_artikel(public.einkauf_posten) to authenticated;

-- 1. Der Auslöser.
create or replace function app.posten_einheit_wie_artikel()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  einheit text;
begin
  if new.material_id is null then
    return new; -- frei getippt: die Einheit bleibt, wie sie getippt ist
  end if;
  if tg_op = 'UPDATE'
     and new.material_id is not distinct from old.material_id
     and new.einheit is not distinct from old.einheit then
    return new;
  end if;
  -- Die Teillieferung eines Altpostens legt den gelieferten Teil mit dessen Einheit an (Altdaten bleiben).
  if tg_op = 'INSERT' and new.id::text = coalesce(current_setting('app.posten_teil', true), '') then
    return new;
  end if;
  select nullif(btrim(m.unit), '') into einheit from public.materials m where m.id = new.material_id;
  if einheit is null then
    return new; -- ein Artikel ohne Einheit sagt nichts über Stück oder Meter
  end if;
  if nullif(btrim(coalesce(new.einheit, '')), '') is not null
     and app.einheit_norm(new.einheit) is distinct from app.einheit_norm(einheit) then
    raise exception 'Der Artikel „%“ zählt in %, der Posten in % — ein Posten mit Katalogartikel trägt dessen Einheit. Die Menge in % angeben; eine Packung steht als Verpackungseinheit am Artikel.',
      new.material_name, einheit, btrim(new.einheit), einheit
      using errcode = '23514';
  end if;
  new.einheit := einheit;
  return new;
end;
$function$;
revoke all on function app.posten_einheit_wie_artikel() from public, anon;

drop trigger if exists einkauf_posten_einheit_wie_artikel on public.einkauf_posten;
create trigger einkauf_posten_einheit_wie_artikel
  before insert or update of material_id, einheit on public.einkauf_posten
  for each row execute function app.posten_einheit_wie_artikel();

-- 2. „Geliefert“ — Text aus der Datenbank (Endstand); neu ist der Teil der eigenen Posten.
drop function if exists public.einkauf_geliefert(uuid[], uuid, text);
create or replace function public.einkauf_geliefert(
  p_ids uuid[], p_ort uuid default null, p_lieferschein text default null, p_mengen jsonb default null)
 returns integer
 language plpgsql
 set search_path to ''
as $function$
declare
  a public.material_orders%rowtype;
  p public.einkauf_posten%rowtype;
  katalog uuid;
  gebucht boolean;
  n integer := 0;
  ort public.lagerorte;
  schein text := nullif(btrim(coalesce(p_lieferschein, '')), '');
  artikel_einheit text;
  abweichend boolean;
  menge numeric;
  fehler text;
begin
  if not (app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung()) then
    raise exception 'Den Wareneingang bucht die Verwaltung oder die Leitung'
      using errcode = '42501';
  end if;
  if p_mengen is not null and jsonb_typeof(p_mengen) <> 'object' then
    raise exception 'Die Mengen kamen nicht als Zuordnung Posten → Menge' using errcode = '22023';
  end if;
  ort := app.ort_pruefen(app.arbeitsbetrieb(), p_ort, true);
  if ort.id is not null then
    perform app.lagerort_wahl_pruefen(app.arbeitsbetrieb());
  end if;
  for a in
    select * from public.material_orders
     where id = any(p_ids)
       and beschaffung = 'einkauf'
       and geliefert_am is null
       and not processed
     order by id
     for update
  loop
    katalog := coalesce(a.material_id, app.katalogeintrag_passend(a.company_id, a.material_name, a.quantity));
    /*
      NEU (M6): Kommissionsware — ein Artikel, den das Lager nicht führt —
      kommt für diese Anforderung und liegt bis zur Abholung bei ihr, nicht
      im Bestand. Geführt wird ein Artikel, weil jemand es so eingestellt
      hat, nicht weil eine Lieferung kam.
    */
    if katalog is not null and exists (
      select 1 from public.materials m
       where m.id = katalog and m.company_id = a.company_id and m.lagerartikel
    ) then
      perform app.lager_kontext('eingang', null,
        (select s.name from public.suppliers s where s.id = a.supplier_id), schein,
        'Einkaufsliste · Anforderung' || coalesce(' Baustelle ' || nullif(a.project_number, ''), ''), a.id);
      if ort.id is null then
        perform public.bestand_anpassen(katalog, coalesce(a.quantity, 0));
      else
        perform app.ort_anpassen(ort.id, katalog, coalesce(a.quantity, 0), false);
      end if;
      perform app.lager_kontext_leeren();
      gebucht := true;
    else
      gebucht := false;
    end if;
    perform set_config('app.ort_setzen', case when ort.id is not null then 'ja' else '' end, true);
    update public.material_orders
       set geliefert_am = now(),
           -- NEU (M6): festgehalten, damit die Abholung nichts abbucht, was nie eingebucht wurde.
           kommission = not gebucht,
           -- NEU (M4): der Lieferschein auch an der Zeile — Kommissionsware hat keine Bewegung, die ihn trüge.
           lieferschein = coalesce(schein, lieferschein),
           -- Wer die Bestellung vergessen hat abzuhaken, hat sie trotzdem
           -- bekommen: ohne Datum sähe die Liste aus, als wäre nie bestellt.
           bestellt_am = coalesce(bestellt_am, now()),
           material_id = coalesce(a.material_id, katalog),
           status = case when status in ('Offen', 'In Bearbeitung') then 'Abholbereit' else status end,
           lagerort_id = coalesce(ort.id, lagerort_id)
     where id = a.id;
    perform set_config('app.ort_setzen', '', true);
    n := n + 1;
  end loop;

  for p in
    select * from public.einkauf_posten
     where id = any(p_ids)
       and geliefert_am is null
     order by id
     for update
  loop
    select x.katalog, x.einheit, x.abweichend into katalog, artikel_einheit, abweichend
      from app.posten_artikel(p) x;
    menge := p.menge;
    /*
      M-4, N-M-1: trägt der Posten eine andere Einheit als sein Artikel,
      ist seine Zahl keine Menge des Artikels („2 Pkg“ sind nicht 2 Stk).
      Gebucht wird die Menge in der Einheit des Artikels, die der Dialog
      erfragt — ohne sie nichts.
    */
    if katalog is not null and abweichend then
      menge := case when jsonb_typeof(p_mengen -> p.id::text) = 'number'
                    then (p_mengen ->> p.id::text)::numeric end;
      if menge is null then
        raise exception 'Bestellt war „% % %“, der Artikel zählt in % — wie viele % kamen? Die Menge in der Einheit des Artikels angeben; fragt die App nicht danach, sie neu laden.',
          trim_scale(p.menge), btrim(p.einheit), p.material_name, artikel_einheit, artikel_einheit
          using errcode = '22023';
      end if;
      if menge <= 0 then
        raise exception 'Die gelieferte Menge muss größer als null sein.' using errcode = '22023';
      end if;
      fehler := app.menge_fehler(menge, artikel_einheit);
      if fehler is not null then
        raise exception '%', fehler using errcode = '23514';
      end if;
    end if;
    if katalog is not null then
      perform app.lager_kontext('eingang', null,
        (select s.name from public.suppliers s where s.id = p.supplier_id), schein, 'Einkaufsliste · fürs Lager', null);
      if ort.id is null then
        perform public.bestand_anpassen(katalog, menge);
      else
        perform app.ort_anpassen(ort.id, katalog, menge, false);
      end if;
      perform app.lager_kontext_leeren();
    end if;
    update public.einkauf_posten
       set geliefert_am = now(),
           lieferschein = coalesce(schein, lieferschein),
           bestellt_am = coalesce(bestellt_am, now()),
           -- Ein freier Posten in anderer Einheit bleibt frei: „3 Pkg“ am Artikel in Stk wäre ein neuer Widerspruch.
           material_id = case when p.material_id is null and abweichend then null
                              else coalesce(p.material_id, katalog) end
     where id = p.id;
    n := n + 1;
  end loop;
  return n;
end;
$function$;
revoke all on function public.einkauf_geliefert(uuid[], uuid, text, jsonb) from public, anon;
grant execute on function public.einkauf_geliefert(uuid[], uuid, text, jsonb) to authenticated;

-- 3. Teillieferung — Text aus der Datenbank (Endstand); neu ist `p_menge_artikel` für die eigenen Posten.
drop function if exists public.einkauf_teillieferung(uuid, numeric, text, uuid);
create or replace function public.einkauf_teillieferung(
  p_id uuid, p_menge numeric, p_lieferschein text default null, p_ort uuid default null,
  p_menge_artikel numeric default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  betrieb text := app.arbeitsbetrieb();
  a public.material_orders%rowtype;
  p public.einkauf_posten%rowtype;
  teil uuid;
  menge numeric;
  abweichend boolean;
  artikel_einheit text;
begin
  if not (app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung()) then
    raise exception 'Den Wareneingang bucht die Verwaltung oder die Leitung'
      using errcode = '42501';
  end if;
  if p_menge is null or p_menge <= 0 then
    raise exception 'Die gelieferte Menge muss größer als null sein.' using errcode = '22023';
  end if;

  select * into a from public.material_orders
   where id = p_id and company_id = betrieb for update;
  if a.id is not null then
    if a.beschaffung is distinct from 'einkauf' or a.geliefert_am is not null or a.processed then
      return jsonb_build_object('ergebnis', 'veraltet');
    end if;
    menge := a.quantity;
    if p_menge > menge then
      raise exception 'Bestellt sind % — mehr lässt sich hier nicht als geliefert buchen. Was zusätzlich kam, geht über den Wareneingang im Lager.', trim_scale(menge)
        using errcode = '22023';
    end if;
    teil := case when p_menge < menge then app.anforderung_abspalten(a.id, p_menge) else a.id end;
    perform public.einkauf_geliefert(array[teil], p_ort, p_lieferschein);
    return jsonb_build_object('ergebnis', 'geliefert', 'teil', teil);
  end if;

  select * into p from public.einkauf_posten
   where id = p_id and company_id = betrieb for update;
  if p.id is null or p.geliefert_am is not null then
    return jsonb_build_object('ergebnis', 'veraltet');
  end if;
  if p_menge > p.menge then
    raise exception 'Bestellt sind % — mehr lässt sich hier nicht als geliefert buchen. Was zusätzlich kam, geht über den Wareneingang im Lager.', trim_scale(p.menge)
      using errcode = '22023';
  end if;
  -- M-4: weicht die Einheit ab, vor dem Teilen fragen — sonst stünde ein halber Posten ohne Buchung da.
  select x.abweichend, x.einheit into abweichend, artikel_einheit
    from app.posten_artikel(p) x where x.katalog is not null;
  if coalesce(abweichend, false) and p_menge_artikel is null then
    raise exception 'Bestellt war „% % %“, der Artikel zählt in % — wie viele % kamen? Die Menge in der Einheit des Artikels angeben; fragt die App nicht danach, sie neu laden.',
      trim_scale(p.menge), btrim(p.einheit), p.material_name, artikel_einheit, artikel_einheit
      using errcode = '22023';
  end if;
  if p_menge < p.menge then
    teil := gen_random_uuid();
    -- Der gelieferte Teil eines Altpostens behält dessen Einheit (Altdaten werden nicht umgeschrieben).
    perform set_config('app.posten_teil', teil::text, true);
    insert into public.einkauf_posten (
      id, company_id, supplier_id, material_id, material_name, menge, einheit, notiz,
      angelegt_von_uid, angelegt_von_name, bestellt_am, liefertermin, created_at
    ) values (
      teil, p.company_id, p.supplier_id, p.material_id, p.material_name, p_menge, p.einheit, p.notiz,
      p.angelegt_von_uid, p.angelegt_von_name, p.bestellt_am, p.liefertermin, p.created_at
    );
    perform set_config('app.posten_teil', '', true);
    update public.einkauf_posten set menge = p.menge - p_menge where id = p.id;
  else
    teil := p.id;
  end if;
  perform public.einkauf_geliefert(array[teil], p_ort, p_lieferschein,
    case when p_menge_artikel is not null then jsonb_build_object(teil::text, p_menge_artikel) end);
  return jsonb_build_object('ergebnis', 'geliefert', 'teil', teil);
end;
$function$;
revoke all on function public.einkauf_teillieferung(uuid, numeric, text, uuid, numeric) from public, anon;
grant execute on function public.einkauf_teillieferung(uuid, numeric, text, uuid, numeric) to authenticated;

-- 4. Der Wareneingang reicht die Menge, die er einem Posten zuteilt, ausdrücklich weiter (Textersatz).
do $migration$
declare
  quelle text;
  alt_g text := $t$perform public.einkauf_geliefert(array[zeile.id], ort.id, schein);$t$;
  neu_g text := $t$perform public.einkauf_geliefert(array[zeile.id], ort.id, schein, jsonb_build_object(zeile.id::text, teil));$t$;
  alt_t text := $t$perform public.einkauf_teillieferung(zeile.id, teil, schein, ort.id);$t$;
  neu_t text := $t$perform public.einkauf_teillieferung(zeile.id, teil, schein, ort.id, teil);$t$;
begin
  quelle := pg_get_functiondef('public.lager_eingang(uuid, numeric, text, text, text, uuid, uuid, uuid[])'::regprocedure);
  if position(neu_g in quelle) = 0 then
    if position(alt_g in quelle) = 0 or position(alt_t in quelle) = 0 then
      raise exception 'lager_eingang: Stelle der Bestellungen (M-4) fehlt';
    end if;
    execute replace(replace(quelle, alt_g, neu_g), alt_t, neu_t);
  end if;
end;
$migration$;
