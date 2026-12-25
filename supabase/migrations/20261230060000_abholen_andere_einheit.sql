/*
  RESTPUNKT AUS PAKET 6 (gebaut in Paket 25): EINE FREI GETIPPTE ANFORDERUNG IN
  ANDERER EINHEIT, DIREKT AUS DEM REGAL ABGEHOLT.

  „3 Pkg Pressfitting 15“ ohne Katalogartikel, ein Lagerartikel gleichen
  Namens in Stk: die Abholung buchte −3 Stk, auch wenn drei Packungen zu zehn
  aus dem Regal gingen. Wie viel eine Packung ist, weiß die Datenbank nicht —
  wer die Ware in der Hand hat, schon. Beim Abholen wird deshalb die Menge in
  der Einheit des Artikels gefragt (`p_menge_artikel`); gebucht wird sie, und
  die Zeile trägt danach Artikel und Menge, wie sie aus dem Regal gingen. Was
  angefordert war, steht in der Notiz.

  Eine ältere App fragt nicht und bucht wie bisher — am Tisch zu sperren, wer
  gerade etwas abholt, wäre schlimmer als die falsche Zahl, die sie immer
  schon gebucht hat.
*/

/**
 * Der Lagerartikel gleichen Namens, wenn die Anforderung in einer ANDEREN
 * Einheit getippt ist und direkt aus dem Regal kommt — sonst keine Zeile.
 * Über die Einkaufsliste bestellt bleibt sie Kommissionsware (20261130075000).
 */
create or replace function app.anforderung_andere_einheit(a public.material_orders)
returns table (katalog uuid, artikel text, einheit text, verpackungseinheit numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.name, btrim(m.unit), m.verpackungseinheit
    from public.materials m
   where m.id = app.katalogeintrag(a.company_id, a.material_name)
     and m.company_id = a.company_id
     and m.lagerartikel
     and a.material_id is null
     and a.transaction_type = 'order'
     and not a.processed
     and not a.kommission
     and a.beschaffung is distinct from 'einkauf'
     and nullif(btrim(coalesce(a.einheit, '')), '') is not null
     and nullif(btrim(coalesce(m.unit, '')), '') is not null
     and app.einheit_norm(a.einheit) is distinct from app.einheit_norm(m.unit)
$$;
revoke all on function app.anforderung_andere_einheit(public.material_orders) from public, anon, authenticated;

/** Bei welchen dieser Anforderungen ist beim Abholen die Menge des Artikels zu fragen? */
create or replace function public.anforderung_abholen_fragen(p_orders uuid[])
returns table (id uuid, artikel text, einheit text, verpackungseinheit numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, e.artikel, e.einheit, e.verpackungseinheit
    from public.material_orders a
   cross join lateral app.anforderung_andere_einheit(a) e
   where a.id = any(p_orders)
     and (app.betriebsmitglied(a.company_id) or app.support_schreibt(a.company_id))
     and (app.hat_rolle(array['Verwaltung', 'Buchhaltung']) or app.ist_fuehrung() or a.user_id = (select auth.uid()))
   order by a.id
$$;
revoke all on function public.anforderung_abholen_fragen(uuid[]) from public, anon;
grant execute on function public.anforderung_abholen_fragen(uuid[]) to authenticated, service_role;

do $migration$
declare
  quelle text;
  fall text[];
begin
  if to_regprocedure('app.anforderung_abschliessen_ganz(uuid, text, uuid, text, numeric)') is null then
    quelle := replace(pg_get_functiondef('app.anforderung_abschliessen_ganz(uuid, text, uuid, text)'::regprocedure), E'\r', '');
    foreach fall slice 1 in array array[
      array['p_herkunft text DEFAULT NULL::text)',
            'p_herkunft text DEFAULT NULL::text, p_menge_artikel numeric DEFAULT NULL::numeric)'],
      array[E'  kommissionsartikel uuid;\nbegin\n',
            E'  kommissionsartikel uuid;\n  andere record;\nbegin\n'],
      array['  -- M04a: der Quellort.',
            $neu$  -- Paket 25: abgeholt in der Einheit des Artikels, angefordert in einer anderen.
  if p_menge_artikel is not null then
    select * into andere from app.anforderung_andere_einheit(a);
    -- Der Artikel heißt inzwischen anders oder trägt eine andere Einheit: die Frage galt einem alten Stand.
    if andere.katalog is null then
      return 0;
    end if;
    if p_herkunft = 'haendler' then
      raise exception 'Beim Händler mitgenommen wird nichts abgebucht — ohne Menge des Artikels' using errcode = '22023';
    end if;
    if p_menge_artikel <= 0 then
      raise exception 'Die abgeholte Menge muss größer als null sein.' using errcode = '22023';
    end if;
    if app.menge_fehler(p_menge_artikel, andere.einheit) is not null then
      raise exception '%', app.menge_fehler(p_menge_artikel, andere.einheit) using errcode = '23514';
    end if;
    a.note := concat_ws(' — ', nullif(btrim(coalesce(a.note, '')), ''),
      'angefordert: ' || replace(trim_scale(a.quantity)::text, '.', ',') || ' ' || btrim(a.einheit));
    a.material_id := andere.katalog;
    a.quantity := p_menge_artikel;
  end if;

  -- M04a: der Quellort.$neu$],
      array[E'         processed = true,\n',
            E'         processed = true,\n         quantity = a.quantity,\n         note = a.note,\n']
    ] loop
      if (length(quelle) - length(replace(quelle, fall[1], ''))) <> length(fall[1]) then
        raise exception 'anforderung_abschliessen_ganz: die Stelle „%“ fehlt oder ist mehrdeutig', fall[1];
      end if;
      quelle := replace(quelle, fall[1], fall[2]);
    end loop;
    execute quelle;
  end if;

  if to_regprocedure('public.anforderung_abschliessen(uuid, text, uuid, text, numeric, numeric, numeric)') is null then
    quelle := replace(pg_get_functiondef('public.anforderung_abschliessen(uuid, text, uuid, text, numeric, numeric)'::regprocedure), E'\r', '');
    foreach fall slice 1 in array array[
      array['p_erwartet numeric DEFAULT NULL::numeric)',
            'p_erwartet numeric DEFAULT NULL::numeric, p_menge_artikel numeric DEFAULT NULL::numeric)'],
      -- Erst fragen, dann teilen: sonst bliebe bei einem überholten Stand eine geteilte Anforderung liegen.
      array['  teil := app.anforderung_abspalten(p_order, p_menge);',
            E'  if p_menge_artikel is not null and not exists (select 1 from app.anforderung_andere_einheit(a)) then\n    return 0;\n  end if;\n  teil := app.anforderung_abspalten(p_order, p_menge);'],
      array['ganz(teil, a.status, p_ort, p_herkunft)', 'ganz(teil, a.status, p_ort, p_herkunft, p_menge_artikel)']
    ] loop
      if (length(quelle) - length(replace(quelle, fall[1], ''))) <> length(fall[1]) then
        raise exception 'anforderung_abschliessen: die Stelle „%“ fehlt oder ist mehrdeutig', fall[1];
      end if;
      quelle := replace(quelle, fall[1], fall[2]);
    end loop;
    -- Diese steht zweimal da: ohne Teilmenge und mit der ganzen.
    if position('ganz(p_order, p_status, p_ort, p_herkunft)' in quelle) = 0 then
      raise exception 'anforderung_abschliessen: der Aufruf mit der ganzen Menge fehlt';
    end if;
    quelle := replace(quelle, 'ganz(p_order, p_status, p_ort, p_herkunft)', 'ganz(p_order, p_status, p_ort, p_herkunft, p_menge_artikel)');
    execute quelle;
  end if;
end;
$migration$;

/*
  DIE ALTEN FASSUNGEN WEG: zwei Überladungen, und PostgREST weiß beim Aufruf
  mit den bisherigen Angaben nicht, welche gemeint ist. Die neuen nehmen
  dieselben Angaben — eine ältere App merkt nichts.
*/
drop function if exists public.anforderung_abschliessen(uuid, text, uuid, text, numeric, numeric);
drop function if exists app.anforderung_abschliessen_ganz(uuid, text, uuid, text);

revoke all on function app.anforderung_abschliessen_ganz(uuid, text, uuid, text, numeric) from public, anon, authenticated;
revoke all on function public.anforderung_abschliessen(uuid, text, uuid, text, numeric, numeric, numeric) from public, anon;
grant execute on function public.anforderung_abschliessen(uuid, text, uuid, text, numeric, numeric, numeric) to authenticated, service_role;

notify pgrst, 'reload schema';
