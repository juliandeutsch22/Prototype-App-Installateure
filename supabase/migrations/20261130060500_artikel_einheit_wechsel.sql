/*
  M-3 (Durchsicht 23.11.2026, Paket 6; entschieden E-F15): DIE EINHEIT EINES
  ARTIKELS ÄNDERT SICH NICHT STILL, WÄHREND BESTAND UND BEZÜGE IN DER ALTEN
  STEHEN.

  Bis hierher ließ sich `materials.unit` jederzeit ändern — von Hand ohne
  Warnung, und der Katalogimport tat es still (bei Artikeln mit einem
  einzigen Großhändler). Aus „20 Stg“ im Regal wurden „20 m“, die
  Mindestmenge galt für Meter, Anforderungen und Rüstlisten standen in der
  alten Einheit, und der Import schrieb den Preis je Meter an den Artikel.

  ENTSCHIEDEN (E-F15): von Hand eine Rückfrage mit den Zahlen; hart
  abgewiesen nur der stille Weg. So unterscheidet die Datenbank die beiden:

  - `artikel_einheit_aendern(p_material, p_einheit, p_stand)` ist der Weg
    von Hand. Steht etwas in der alten Einheit, ändert der erste Aufruf
    nichts und gibt die Zahlen zurück (`rueckfrage`, mit `stand`). Erst ein
    zweiter Aufruf mit diesem Stand ändert — hat sich inzwischen etwas
    bewegt, stimmt der Stand nicht mehr und es kommt eine neue Rückfrage mit
    den neuen Zahlen. Nur diese Funktion setzt für genau diesen Artikel und
    nur in diesem Zug `app.einheit_bestaetigt`.
  - Der Auslöser `materials_einheit_wechsel` weist jedes andere Update der
    Einheit ab, solange etwas in der alten steht — eine ältere App, die die
    Einheit direkt schreibt, ein Skript. Ohne Bestand und Bezug geht es wie
    bisher direkt. Ein Artikel ohne Einheit bekommt eine ohne Prüfung (es
    gab keine, in der etwas stehen könnte).
  - Der Import (`datanorm_uebernehmen`) lässt die Einheit in diesem Fall
    stehen, zählt es im Laufbericht („einheitNichtUebernommen“) und hält den
    Einkaufspreis dieser Zeile zurück — sonst stünde der Preis je Meter an
    einem Artikel, der in Stangen zählt. Der Lieferantenartikel speichert
    die neue Einheit wie bisher; der Lieferantenvergleich nennt die
    Abweichung schon. Auslöser und Import kommen in dieser einen Migration:
    der Import setzt `unit` in jedem Update mit, und ein Auslöser ohne die
    Rücksicht des Imports bräche den ganzen Block ab.

  WAS „IN DER ALTEN EINHEIT STEHT“ — eine Stelle für Rückfrage, Sperre und
  Import (`app.einheit_im_weg`): Bestand im Hauptlager und an weiteren
  Orten, unverbuchte Anforderungen und Retouren, offene eigene Posten,
  Rüstlisten ab heute, offene Zähllisten. Dazu als Hinweis in der Rückfrage,
  ohne zu sperren: Mindestmenge, Sollbestand, Verpackungseinheit,
  Verkaufs- und Einkaufspreis — sie bleiben als Zahl stehen und gelten
  danach je neuer Einheit.
*/

-- 1. Was in der alten Einheit steht.
create or replace function app.einheit_im_weg(p_material uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  m public.materials;
  e text;
  n bigint;
  menge numeric;
  gruende text[] := '{}';
  hinweise text[] := '{}';
  heute date := (now() at time zone 'Europe/Vienna')::date;
  zahl text;
begin
  select * into m from public.materials x where x.id = p_material;
  if m.id is null then
    return null;
  end if;
  e := coalesce(nullif(btrim(m.unit), ''), 'Stk');

  if coalesce(m.stock, 0) <> 0 then
    gruende := gruende || format('%s %s im Lager', replace(trim_scale(m.stock)::text, '.', ','), e);
  end if;

  select count(*), coalesce(sum(b.menge), 0) into n, menge
    from public.lagerbestaende b
   where b.material_id = m.id and b.menge <> 0;
  if n > 0 then
    gruende := gruende || format('%s %s %s', replace(trim_scale(menge)::text, '.', ','), e,
      case when n = 1 then 'an einem weiteren Lagerort oder Fahrzeug'
           else format('an %s weiteren Lagerorten oder Fahrzeugen', n) end);
  end if;

  select count(*), coalesce(sum(o.quantity), 0) into n, menge
    from public.material_orders o
   where o.material_id = m.id and o.transaction_type = 'order' and not o.processed and o.status <> 'Erledigt';
  if n > 0 then
    gruende := gruende || format('%s über %s %s',
      case when n = 1 then '1 offene Anforderung' else format('%s offene Anforderungen', n) end,
      replace(trim_scale(menge)::text, '.', ','), e);
  end if;

  select count(*), coalesce(sum(o.quantity), 0) into n, menge
    from public.material_orders o
   where o.material_id = m.id and o.transaction_type = 'return' and not o.processed;
  if n > 0 then
    gruende := gruende || format('%s über %s %s',
      case when n = 1 then '1 noch nicht angenommene Retoure' else format('%s noch nicht angenommene Retouren', n) end,
      replace(trim_scale(menge)::text, '.', ','), e);
  end if;

  select count(*), coalesce(sum(k.menge), 0) into n, menge
    from public.einkauf_posten k
   where k.material_id = m.id and k.geliefert_am is null;
  if n > 0 then
    gruende := gruende || format('%s über %s %s',
      case when n = 1 then '1 offener Posten auf der Einkaufsliste' else format('%s offene Posten auf der Einkaufsliste', n) end,
      replace(trim_scale(menge)::text, '.', ','), e);
  end if;

  select count(distinct p.einsatz_material_id), coalesce(sum(p.menge), 0) into n, menge
    from public.einsatz_material_positionen p
    join public.einsatz_material l on l.id = p.einsatz_material_id
   where p.material_id = m.id and l.date >= heute and not coalesce(l.geladen ? p.id, false);
  if n > 0 then
    gruende := gruende || format('%s über %s %s',
      case when n = 1 then '1 Rüstliste ab heute' else format('%s Rüstlisten ab heute', n) end,
      replace(trim_scale(menge)::text, '.', ','), e);
  end if;

  select count(distinct z.inventur_id) into n
    from public.inventur_zeilen z
   where z.material_id = m.id and z.offen;
  if n > 0 then
    gruende := gruende || case when n = 1 then '1 offene Zählliste' else format('%s offene Zähllisten', n) end;
  end if;

  if m.mindestmenge is not null then
    hinweise := hinweise || format('Mindestmenge %s %s', replace(trim_scale(m.mindestmenge)::text, '.', ','), e);
  end if;
  if m.sollbestand is not null then
    hinweise := hinweise || format('Sollbestand %s %s', replace(trim_scale(m.sollbestand)::text, '.', ','), e);
  end if;
  if m.verpackungseinheit is not null then
    hinweise := hinweise || format('Verpackungseinheit %s %s', replace(trim_scale(m.verpackungseinheit)::text, '.', ','), e);
  end if;
  if coalesce(m.verkaufspreis, 0) > 0 then
    zahl := replace(to_char(round(m.verkaufspreis, 2), 'FM999999990.00'), '.', ',');
    hinweise := hinweise || format('Verkaufspreis %s € je %s', zahl, e);
  end if;
  -- Den Betrag nennt die Rückfrage nicht: Einkaufspreise sieht nicht jede Rolle, die die Einheit ändert.
  if exists (select 1 from public.material_einkaufspreise k where k.material_id = m.id and k.einkaufspreis is not null) then
    hinweise := hinweise || format('Einkaufspreis je %s', e);
  end if;

  return jsonb_build_object(
    'gruende', to_jsonb(gruende),
    'hinweise', to_jsonb(hinweise),
    -- Der Stand, den eine Bestätigung bestätigt: ändert sich eine Zahl, passt er nicht mehr.
    'stand', md5(e || '|' || array_to_string(gruende, '|') || '|' || array_to_string(hinweise, '|')));
end;
$function$;
revoke all on function app.einheit_im_weg(uuid) from public, anon;

/*
  Für den Import (er läuft mit den Rechten des Aufrufers): nur ja/nein, und
  nur für einen Artikel des eigenen Betriebs — die Zahlen selbst bleiben in
  der Rückfrage.
*/
create or replace function app.einheit_bleibt(p_material uuid, p_einheit text)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select nullif(btrim(coalesce(p_einheit, '')), '') is not null
         and nullif(btrim(coalesce(m.unit, '')), '') is not null
         and app.einheit_norm(p_einheit) is distinct from app.einheit_norm(m.unit)
         and jsonb_array_length(app.einheit_im_weg(m.id) -> 'gruende') > 0
    from public.materials m
   where m.id = p_material
     and m.company_id = (select app.arbeitsbetrieb())
$function$;
revoke all on function app.einheit_bleibt(uuid, text) from public, anon;
grant execute on function app.einheit_bleibt(uuid, text) to authenticated;

-- 2. Der Auslöser für den stillen Weg.
create or replace function app.einheit_wechsel_pruefen()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  weg jsonb;
begin
  if nullif(btrim(coalesce(old.unit, '')), '') is null
     or app.einheit_norm(new.unit) is not distinct from app.einheit_norm(old.unit) then
    return new;
  end if;
  if coalesce(current_setting('app.einheit_bestaetigt', true), '') = old.id::text then
    return new;
  end if;
  weg := app.einheit_im_weg(old.id);
  if jsonb_array_length(weg -> 'gruende') > 0 then
    raise exception 'Die Einheit von „%“ steht noch in %: %. Geändert wird sie im Katalog mit einer Rückfrage zu diesen Zahlen — erscheint keine, die App neu laden.',
      old.name, btrim(old.unit),
      (select string_agg(g, '; ') from jsonb_array_elements_text(weg -> 'gruende') g)
      using errcode = '23514';
  end if;
  return new;
end;
$function$;
revoke all on function app.einheit_wechsel_pruefen() from public, anon;

-- Nach `materials_einheit_norm` (Name): er sieht die geglättete Schreibweise.
drop trigger if exists materials_einheit_wechsel on public.materials;
create trigger materials_einheit_wechsel
  before update of unit on public.materials
  for each row execute function app.einheit_wechsel_pruefen();

-- 3. Der Weg von Hand: mit Rückfrage und den Zahlen.
create or replace function public.artikel_einheit_aendern(p_material uuid, p_einheit text, p_stand text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  betrieb text := app.arbeitsbetrieb();
  m public.materials;
  neu text := app.einheit_norm(nullif(btrim(coalesce(p_einheit, '')), ''));
  weg jsonb;
begin
  if betrieb is null
     or not coalesce(app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung(), false) then
    raise exception 'Den Katalog pflegt die Verwaltung oder die Führung' using errcode = '42501';
  end if;
  if neu is null then
    raise exception 'Ohne Einheit lässt sich die Einheit nicht ändern' using errcode = '22023';
  end if;
  if char_length(neu) > 20 then
    raise exception 'Die Einheit ist länger als 20 Zeichen' using errcode = '22023';
  end if;
  select * into m from public.materials x where x.id = p_material and x.company_id = betrieb for update;
  if m.id is null then
    raise exception 'Diesen Artikel gibt es in diesem Betrieb nicht' using errcode = 'P0002';
  end if;
  if app.einheit_norm(m.unit) is not distinct from neu then
    return jsonb_build_object('ergebnis', 'unveraendert', 'einheit', m.unit);
  end if;

  weg := app.einheit_im_weg(m.id);
  if nullif(btrim(coalesce(m.unit, '')), '') is not null
     and (jsonb_array_length(weg -> 'gruende') > 0 or jsonb_array_length(weg -> 'hinweise') > 0)
     and p_stand is distinct from (weg ->> 'stand') then
    return jsonb_build_object(
      'ergebnis', 'rueckfrage',
      'alt', btrim(m.unit),
      'neu', neu,
      'gruende', weg -> 'gruende',
      'hinweise', weg -> 'hinweise',
      'stand', weg ->> 'stand');
  end if;

  perform set_config('app.einheit_bestaetigt', m.id::text, true);
  update public.materials set unit = neu where id = m.id;
  perform set_config('app.einheit_bestaetigt', '', true);
  return jsonb_build_object('ergebnis', 'geaendert', 'einheit', neu);
end;
$function$;
revoke all on function public.artikel_einheit_aendern(uuid, text, text) from public, anon;
grant execute on function public.artikel_einheit_aendern(uuid, text, text) to authenticated;

-- 4. Der Import lässt die Einheit stehen und hält den Preis zurück (Textersatz am Endstand).
do $migration$
declare
  quelle text;
  ersatz text[][] := array[
    -- Variablen
    array[$a$  offen      integer;
begin$a$,
          $b$  offen      integer;
  -- M-3: Artikel, deren Einheit dieser Block stehen ließ — ihr Einkaufspreis bleibt ebenfalls.
  einheit_nicht integer := 0;
  -- Die ersten zwanzig Namen, damit das Büro weiß, wo es nachsehen muss.
  einheit_namen jsonb := '[]';
  zurueck    uuid[] := '{}';
  bleibt     boolean;
begin$b$],
    -- Zwischenstand über die Blöcke
    array[$a$  spruenge  := coalesce((stand ->> 'preisspruenge')::integer, 0);$a$,
          $b$  spruenge  := coalesce((stand ->> 'preisspruenge')::integer, 0);
  einheit_nicht := coalesce((stand ->> 'einheitNichtUebernommen')::integer, 0);
  einheit_namen := coalesce(stand -> 'einheitNichtUebernommenArtikel', '[]');$b$],
    -- 3. Stammartikel: steht etwas in der alten Einheit, bleibt sie
    array[$a$                      where a.material_id = la.material_id and a.supplier_id <> la.supplier_id) then
        update public.materials m set
          name = case when z.name = '' then m.name else z.name end,
          unit = coalesce(z.einheit, m.unit),$a$,
          $b$                      where a.material_id = la.material_id and a.supplier_id <> la.supplier_id) then
        bleibt := coalesce(app.einheit_bleibt(la.material_id, z.einheit), false);
        if bleibt then
          einheit_nicht := einheit_nicht + 1;
          zurueck := zurueck || la.material_id;
          if jsonb_array_length(einheit_namen) < 20 then
            einheit_namen := einheit_namen || jsonb_build_array(
              (select x.name from public.materials x where x.id = la.material_id));
          end if;
        end if;
        update public.materials m set
          name = case when z.name = '' then m.name else z.name end,
          unit = case when bleibt then m.unit else coalesce(z.einheit, m.unit) end,$b$],
    array[$a$            app.einheit_norm(coalesce(z.einheit, m.unit)),$a$,
          $b$            app.einheit_norm(case when bleibt then m.unit else coalesce(z.einheit, m.unit) end),$b$],
    -- 5. Einkaufspreis: nicht für einen Artikel, dessen Einheit stehen blieb
    array[$a$      if einkauf is not null then
        ek_artikel := ek_artikel || la.material_id;$a$,
          $b$      if einkauf is not null and not (la.material_id = any (zurueck)) then
        ek_artikel := ek_artikel || la.material_id;$b$],
    -- Laufbericht
    array[$a$    'preisspruenge', spruenge,$a$,
          $b$    'preisspruenge', spruenge,
    'einheitNichtUebernommen', einheit_nicht,
    'einheitNichtUebernommenArtikel', einheit_namen,$b$]
  ];
  i integer;
begin
  quelle := pg_get_functiondef('public.datanorm_uebernehmen(uuid, integer)'::regprocedure);
  if position('einheitNichtUebernommen' in quelle) > 0 then
    return;
  end if;
  for i in 1 .. array_length(ersatz, 1) loop
    if position(ersatz[i][1] in quelle) = 0 then
      raise exception 'datanorm_uebernehmen: Stelle % (M-3) fehlt', i;
    end if;
    quelle := replace(quelle, ersatz[i][1], ersatz[i][2]);
  end loop;
  execute quelle;
end;
$migration$;
