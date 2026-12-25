/*
  M-6 (Durchsicht 23.11.2026, Paket 25): OFFENE VERBRAUCHSENTSCHEIDUNGEN UND
  „BUCHUNG ZURÜCKNEHMEN“.

  1. Nach dem Unterschreiben fragt das Fenster des Scheins, ob der Verbrauch
     ohne Anforderung vom Lager abzubuchen ist. Wer es schließt, ohne zu
     entscheiden, oder ohne Netz unterschreibt, wurde nie mehr daran erinnert.
     `schein_verbrauch_offen` nennt diese Scheine: dem Ersteller seine eigenen,
     dem Lager und der Leitung alle. Gebucht wird davon nichts.

  2. Grenze 37: entschieden wurde einmal je Schein. War der Ort falsch
     gewählt, blieb nur die Inventur. `schein_verbrauch_zuruecknehmen` bucht
     genau das zurück, was am Schein gebucht wurde, und stellt die Frage
     wieder — solange der Schein auf keiner Rechnung steht.
*/

/*
  DIESELBE RECHNUNG WIE `app.schein_verbrauch_rechnen`, nur über alle Scheine
  zugleich: je Baustelle und Artikel eine Summe statt fünf Abfragen je Schein.
  Sonst kostete die Startseite nach einem Jahr eine Sekunde und mehr.
  `scheinVerbrauchOffen.test.ts` hält beide gleich.

  AB DEM 16.11.2026: seit diesem Tag stellt der Schein die Frage. Ältere
  Scheine hat nie jemand entschieden — sie alle zu nennen, begrübe die neuen,
  und ihr Bestand ist längst gezählt.
*/
create or replace function app.schein_verbrauch_offene(p_betrieb text, p_ersteller uuid)
returns table (schein uuid, material_id uuid, name text, einheit text, vorschlag numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with dran as materialized (
    select w.id, app.baustelle_wie_js(w.project_number) as baustelle, wm.material_id, sum(wm.menge) as menge
      from public.work_sheets w
      join public.work_sheet_material wm on wm.work_sheet_id = w.id
      join public.materials m on m.id = wm.material_id and m.company_id = w.company_id and m.lagerartikel
     where w.company_id = p_betrieb and w.status = 'Unterschrieben'
       and w.unterschrieben_am >= timestamptz '2026-11-16 00:00:00+01'
       and (p_ersteller is null or w.erstellt_von_uid = p_ersteller)
       and wm.menge > 0
       and not exists (select 1 from public.schein_verbrauch v where v.work_sheet_id = w.id)
     group by w.id, w.project_number, wm.material_id
  ),
  paare as materialized (select distinct d.baustelle, d.material_id from dran d),
  artikel as materialized (select distinct d.material_id from dran d),
  bewegt as (
    -- abgeholt (+) und zurück (−)
    select app.baustelle_wie_js(o.project_number) as baustelle, o.material_id,
           case when o.transaction_type = 'return' then -o.quantity else o.quantity end as menge
      from public.material_orders o
     where o.company_id = p_betrieb and o.material_id in (select a.material_id from artikel a)
       and (o.transaction_type = 'return' or (o.transaction_type = 'order' and o.status = 'Erledigt'))
    union all
    -- eingeladene Rüstlisten, ohne den Teil der Anforderung
    select app.baustelle_wie_js(k.project_number), p.material_id,
           greatest(p.menge - app.ruest_angefordert(k.id, p.id), 0)
      from public.einsatz_material_positionen p
      join public.einsatz_material k on k.id = p.einsatz_material_id
     where k.company_id = p_betrieb and p.material_id in (select a.material_id from artikel a) and k.geladen ? p.id
    union all
    -- am Schein schon gebucht
    select app.baustelle_wie_js(w.project_number), (b ->> 'material_id')::uuid, (b ->> 'menge')::numeric
      from public.schein_verbrauch v
      join public.work_sheets w on w.id = v.work_sheet_id, jsonb_array_elements(v.buchungen) b
     where v.company_id = p_betrieb and (b ->> 'material_id')::uuid in (select a.material_id from artikel a)
    union all
    -- auf den unterschriebenen Scheinen (der eigene kommt unten wieder dazu)
    select app.baustelle_wie_js(w.project_number), wm.material_id, -wm.menge
      from public.work_sheet_material wm
      join public.work_sheets w on w.id = wm.work_sheet_id
     where w.company_id = p_betrieb and w.status = 'Unterschrieben'
       and wm.material_id in (select a.material_id from artikel a)
  ),
  summe as (
    select b.baustelle, b.material_id, sum(b.menge) as menge
      from bewegt b join paare using (baustelle, material_id)
     group by b.baustelle, b.material_id
  ),
  -- Was der Schein selbst trägt, aber ohne Menge über null, zählt oben mit und gehört nicht zu den anderen.
  eigen as (
    select d.id, d.material_id,
           (select coalesce(sum(wm.menge), 0) from public.work_sheet_material wm
             where wm.work_sheet_id = d.id and wm.material_id = d.material_id) as menge
      from dran d
  )
  select d.id, d.material_id, m.name, coalesce(nullif(btrim(m.unit), ''), 'Stk'),
         d.menge - greatest(coalesce(s.menge, 0) + e.menge, 0)
    from dran d
    join eigen e on e.id = d.id and e.material_id = d.material_id
    join public.materials m on m.id = d.material_id
    left join summe s on s.baustelle = d.baustelle and s.material_id = d.material_id
   where d.menge - greatest(coalesce(s.menge, 0) + e.menge, 0) > 0
$$;
revoke all on function app.schein_verbrauch_offene(text, uuid) from public, anon, authenticated;

create or replace function public.schein_verbrauch_offen(p_ab integer default 0, p_anzahl integer default 20)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  betrieb text := app.lesebetrieb();
  lager boolean := app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung();
begin
  if betrieb is null then
    raise exception 'Nicht angemeldet' using errcode = '42501';
  end if;
  return (
    with offen as materialized (
      select * from app.schein_verbrauch_offene(betrieb, case when lager is true then null else (select auth.uid()) end)
    ),
    koepfe as (
      select w.id, w.customer_name, w.project_number, w.datum, w.erstellt_von_name, w.unterschrieben_am
        from public.work_sheets w where w.id in (select o.schein from offen o)
    ),
    seite as (
      select * from koepfe k order by k.unterschrieben_am, k.id
       offset greatest(coalesce(p_ab, 0), 0) limit least(greatest(coalesce(p_anzahl, 20), 0), 200)
    )
    select jsonb_build_object(
      'anzahl', (select count(*) from koepfe),
      'seite', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', s.id, 'kunde', s.customer_name, 'baustelle', s.project_number, 'datum', s.datum,
                 'ersteller', s.erstellt_von_name,
                 'artikel', (select jsonb_agg(jsonb_build_object('name', o.name, 'einheit', o.einheit, 'menge', o.vorschlag)
                                              order by o.name, o.material_id)
                               from offen o where o.schein = s.id))
               order by s.unterschrieben_am, s.id)
          from seite s), '[]'::jsonb)));
end;
$$;
revoke all on function public.schein_verbrauch_offen(integer, integer) from public, anon;
grant execute on function public.schein_verbrauch_offen(integer, integer) to authenticated;

/*
  WARUM SICH EINE BUCHUNG NICHT ZURÜCKNEHMEN LÄSST — oder null. Eine Stelle
  für die Anzeige und für das Buchen, damit der Knopf nicht etwas verspricht,
  was dann abgewiesen wird.
*/
create or replace function app.schein_verbrauch_gesperrt(p_schein uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.work_sheets;
  v public.schein_verbrauch;
  z record;
  rahmen jsonb;
begin
  select * into s from public.work_sheets w where w.id = p_schein;
  select * into v from public.schein_verbrauch x where x.work_sheet_id = p_schein;
  if v.id is null then
    return 'Zu diesem Schein ist nichts entschieden';
  end if;
  if s.status <> 'Unterschrieben' then
    return 'Zurücknehmen lässt sich die Buchung nur an einem unterschriebenen Schein';
  end if;
  -- Die Nachkalkulation der Rechnung steht auf diesem Verbrauch.
  if exists (select 1 from app.scheine_verrechnet_kern(s.company_id, array[p_schein])) then
    return 'Der Schein ist schon verrechnet — den Bestand berichtigt die Inventur';
  end if;
  for z in
    select (b ->> 'material_id')::uuid as material_id, nullif(b ->> 'ort_id', '')::uuid as ort_id, sum((b ->> 'menge')::numeric) as menge
      from jsonb_array_elements(v.buchungen) b group by 1, 2
  loop
    -- An einen stillgelegten Ort bucht nichts: die Ware läge dort, wo sie niemand mehr sieht.
    if exists (select 1 from public.lagerorte o where o.id = z.ort_id and not o.aktiv) then
      return app.ort_name(s.company_id, z.ort_id) || ' ist stillgelegt — zuerst wieder in Betrieb nehmen';
    end if;
    /*
      SEITHER GEZÄHLT: die Inventur hat den Bestand schon berichtigt. Käme die
      Menge jetzt dazu, stünde mehr im Bestand, als jemand gezählt hat.
    */
    if exists (select 1 from public.lagerbewegungen l
                where l.material_id = z.material_id and l.art = 'inventur'
                  and l.lagerort_id is not distinct from z.ort_id and l.created_at > v.entschieden_am) then
      return 'Seither wurde ' || (select m.name from public.materials m where m.id = z.material_id)
        || ' gezählt (' || app.ort_name(s.company_id, z.ort_id) || ') — die Inventur hat den Bestand schon berichtigt';
    end if;
    /*
      SCHON ZURÜCKGEGEBEN: die Retoure hat diese Ware gutgeschrieben. Beides
      zusammen brächte sie zweimal ins Lager.
    */
    rahmen := app.retoure_rahmen_rechnen(s.company_id, s.project_number, z.material_id,
                (select m.name from public.materials m where m.id = z.material_id));
    if (rahmen ->> 'hoechstens')::numeric
       < (select sum((b ->> 'menge')::numeric) from jsonb_array_elements(v.buchungen) b
           where (b ->> 'material_id')::uuid = z.material_id) then
      return 'Von ' || (select m.name from public.materials m where m.id = z.material_id)
        || ' ist für diese Baustelle schon etwas zurückgekommen — die Retoure hat es gutgeschrieben';
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function app.schein_verbrauch_gesperrt(uuid) from public, anon, authenticated;

/*
  DAS ZURÜCKNEHMEN. Wer buchen darf, darf zurücknehmen. Die Bewegungen bleiben
  beide im Protokoll — Abgang und Gegenbuchung, wie beim Löschen einer
  Anforderung; weg ist nur die Entscheidung, damit der Schein wieder fragt.
*/
create or replace function public.schein_verbrauch_zuruecknehmen(p_schein uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.lesebetrieb();
  s public.work_sheets;
  v public.schein_verbrauch;
  z record;
  grund text;
begin
  select * into s from public.work_sheets w where w.id = p_schein for update;
  if s.id is null or betrieb is null or not app.schein_verbrauch_darf(p_schein) then
    raise exception 'Den Verbrauch dieses Scheins bucht, wer ihn angelegt hat, oder das Lager' using errcode = '42501';
  end if;
  -- Dieselbe Sperre wie beim Anlegen einer Retoure: sonst käme die Ware auf beiden Wegen zurück.
  perform pg_advisory_xact_lock(hashtextextended(
    'retoure:' || s.company_id || ':' || app.baustelle_wie_js(s.project_number), 0));
  select * into v from public.schein_verbrauch x where x.work_sheet_id = p_schein for update;
  if v.id is null then
    return jsonb_build_object('ergebnis', 'schon');
  end if;
  grund := app.schein_verbrauch_gesperrt(p_schein);
  if grund is not null then
    raise exception '%', grund using errcode = '55000';
  end if;

  for z in
    select (b ->> 'material_id')::uuid as material_id, nullif(b ->> 'ort_id', '')::uuid as ort_id, sum((b ->> 'menge')::numeric) as menge
      from jsonb_array_elements(v.buchungen) b group by 1, 2 order by 1, 2 nulls first
  loop
    perform app.lager_kontext('zugang',
      'Schein ' || to_char(s.datum, 'DD.MM.YYYY') || ' · Verbrauch zurückgenommen',
      null, null, 'Baustelle ' || s.project_number, null);
    if z.ort_id is null then
      perform public.bestand_anpassen(z.material_id, z.menge);
    else
      perform app.ort_anpassen(z.ort_id, z.material_id, z.menge, false);
    end if;
    perform app.lager_kontext_leeren();
  end loop;

  delete from public.schein_verbrauch x where x.id = v.id;
  return jsonb_build_object('ergebnis', 'zurueck');
end;
$$;
revoke all on function public.schein_verbrauch_zuruecknehmen(uuid) from public, anon;
grant execute on function public.schein_verbrauch_zuruecknehmen(uuid) to authenticated;

-- Das Fenster des Scheins erfährt, ob (und warum nicht) sich zurücknehmen lässt. Ältere Apps lesen die Angabe nicht.
do $migration$
declare
  quelle text := replace(pg_get_functiondef('public.schein_verbrauch_vorschlag(uuid)'::regprocedure), E'\r', '');
  alt text := E'      ''zeilen'', ''[]''::jsonb,\n      ''orte'', ''[]''::jsonb);';
begin
  if position('app.schein_verbrauch_gesperrt' in quelle) > 0 then
    return;
  end if;
  if position(alt in quelle) = 0 then
    raise exception 'schein_verbrauch_vorschlag: Endstand anders als erwartet';
  end if;
  execute replace(quelle, alt, E'      ''gesperrt'', app.schein_verbrauch_gesperrt(p_schein),\n' || alt);
end;
$migration$;

notify pgrst, 'reload schema';
