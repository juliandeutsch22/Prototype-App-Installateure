-- EINE ANGEFANGENE LÖSCHUNG LÄSST SICH ABSCHLIESSEN (Durchsicht 23.11.2026, S-3).
--
-- Zuerst gehen die Dateien, dann die Zeilen, zuletzt einzeln die
-- Anmeldekonten. Scheiterte der Anmeldedienst bei einem Konto oder endete die
-- Function mitten in der Schleife, gab es den Betrieb schon nicht mehr: ein
-- zweiter Aufruf bekam „gibt es nicht“, und die Adressen der Belegschaft
-- blieben auf Dauer im Anmeldedienst liegen, ohne dass jemand wusste, welche.
--
-- Jetzt stehen die noch offenen Kennungen beim gelöschten Betrieb, bis jedes
-- Konto weg ist. Nur Kennungen, kein Name — und nicht im Protokoll, das für
-- immer bleibt.

alter table public.betrieb_zustand add column if not exists konten_offen uuid[] not null default '{}';

/*
  EIN SCHON GELÖSCHTER BETRIEB MIT OFFENEN KONTEN bekommt nur diese Liste —
  keine Dateien, keine Zeilen. Grund und Eintippen der Kennung sind dafür
  nicht noch einmal nötig: beides steht vom Löschen im Protokoll, und hier
  geht nichts mehr weg, was dort nicht schon entschieden war.

  EIN KONTO, DAS (WIEDER) ZU EINEM BETRIEB GEHÖRT, bleibt außen vor. Das kann
  heute nicht vorkommen; träfe es doch ein, löschte dieser Schritt sonst
  jemanden aus einem fremden Betrieb.
*/
create or replace function public.betrieb_loeschen_pruefen(
  p_admin uuid, p_kennung text, p_bestaetigung text, p_grund text
) returns jsonb
  language plpgsql stable security definer
  set search_path = ''
as $$
declare
  rest jsonb;
begin
  perform app.plattform_konto_pflicht(p_admin);

  select jsonb_agg(k) into rest
    from public.betrieb_zustand z, unnest(z.konten_offen) k
   where z.betrieb_kennung = p_kennung
     and z.geloescht_am is not null
     and not exists (select 1 from public.companies c where c.id = p_kennung)
     and not exists (select 1 from public.users u where u.id = k);
  if rest is not null then
    return jsonb_build_object('dateien', '[]'::jsonb, 'konten', rest, 'geloescht', true);
  end if;

  perform app.grund_pflicht(p_grund);
  perform app.loeschung_pruefen(p_kennung, p_bestaetigung);
  return jsonb_build_object(
    'dateien', coalesce((
      select jsonb_agg(jsonb_build_object('eimer', o.bucket_id, 'pfad', o.name) order by o.bucket_id, o.name)
        from storage.objects o
       where o.bucket_id in (select e.eimer from app.datei_eimer() e)
         and app.datei_betrieb(o.bucket_id, o.name) = p_kennung), '[]'::jsonb),
    'konten', coalesce((
      select jsonb_agg(u.id) from public.users u where u.company_id = p_kennung), '[]'::jsonb));
end;
$$;

revoke all on function public.betrieb_loeschen_pruefen(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.betrieb_loeschen_pruefen(uuid, text, text, text) to service_role;

create or replace function public.betrieb_loeschen_ausfuehren(p_admin uuid, p_kennung text, p_bestaetigung text, p_grund text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  z public.betrieb_zustand;
  g text;
  t text;
  tabellen text[];
  offen text[];
  runde integer := 0;
  n bigint;
  zeilen bigint := 0;
  konten jsonb;
  dateien integer;
begin
  perform app.plattform_konto_pflicht(p_admin);
  g := app.grund_pflicht(p_grund);
  z := app.loeschung_pruefen(p_kennung, p_bestaetigung);

  -- Die Dateien müssen vorher weg sein: eine Zeile, deren Foto noch im Speicher liegt, bliebe sonst ohne Weg dorthin.
  select count(*) into dateien from storage.objects o
   where o.bucket_id in (select e.eimer from app.datei_eimer() e)
     and app.datei_betrieb(o.bucket_id, o.name) = p_kennung;
  if dateien > 0 then
    raise exception 'Im Speicher liegen noch % Dateien dieses Betriebs', dateien using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(u.id), '[]'::jsonb) into konten from public.users u where u.company_id = p_kennung;

  perform set_config('app.betrieb_loeschung', p_kennung, true);

  tabellen := app.auszug_tabellen();
  loop
    runde := runde + 1;
    offen := '{}';
    foreach t in array tabellen loop
      begin
        execute format('delete from public.%I where company_id = $1', t) using p_kennung;
        get diagnostics n = row_count;
        zeilen := zeilen + n;
      exception when foreign_key_violation then
        offen := offen || t;
      end;
    end loop;
    exit when cardinality(offen) = 0;
    if runde > cardinality(app.auszug_tabellen()) + 1 then
      raise exception 'Nicht alles liess sich löschen: %', array_to_string(offen, ', ');
    end if;
    tabellen := offen;
  end loop;

  delete from public.companies where id = p_kennung;

  update public.betrieb_zustand
     set geloescht_am = now(), geloescht_von = p_admin,
         -- In derselben Transaktion wie die Zeilen: danach weiß sonst niemand mehr, welche Konten dazugehörten.
         konten_offen = array(select jsonb_array_elements_text(konten)::uuid)
   where betrieb_kennung = p_kennung;

  insert into public.betrieb_protokoll (betrieb_kennung, aktion, grund, von, angaben)
  values (p_kennung, 'geloescht', g, p_admin,
          jsonb_build_object('zeilen', zeilen, 'konten', jsonb_array_length(konten),
                             'testbetrieb', z.testbetrieb, 'export_am', z.export_am,
                             'antrag', z.loeschung_grund));

  return jsonb_build_object('zeilen', zeilen, 'konten', konten);
end;
$function$;

revoke all on function public.betrieb_loeschen_ausfuehren(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.betrieb_loeschen_ausfuehren(uuid, text, text, text) to service_role;

/* Ein Anmeldekonto ist weg — gerufen nach jedem einzelnen, damit ein Abbruch nichts wiederholt. */
create or replace function public.betrieb_konto_entfernt(p_admin uuid, p_kennung text, p_uid uuid) returns void
  language plpgsql security definer
  set search_path = ''
as $$
begin
  perform app.plattform_konto_pflicht(p_admin);
  update public.betrieb_zustand
     set konten_offen = array_remove(konten_offen, p_uid)
   where betrieb_kennung = p_kennung and geloescht_am is not null;
end;
$$;

revoke all on function public.betrieb_konto_entfernt(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.betrieb_konto_entfernt(uuid, text, uuid) to service_role;

-- Die Übersicht nennt die Zahl, nicht die Kennungen. Eine Spalte mehr heißt bei Postgres: neu anlegen.
drop function if exists public.plattform_geloeschte_betriebe();
create function public.plattform_geloeschte_betriebe()
  returns table (kennung text, name text, geloescht_am timestamptz, testbetrieb boolean, konten_offen integer)
  language plpgsql stable security definer
  set search_path = ''
as $$
begin
  perform app.plattform_pflicht();
  return query
    select z.betrieb_kennung, z.name, z.geloescht_am, z.testbetrieb, cardinality(z.konten_offen)
      from public.betrieb_zustand z
     where z.geloescht_am is not null
     order by z.geloescht_am desc
     limit 500;
end;
$$;

revoke all on function public.plattform_geloeschte_betriebe() from public, anon;
grant execute on function public.plattform_geloeschte_betriebe() to authenticated;
