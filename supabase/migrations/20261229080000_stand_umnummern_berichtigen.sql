-- Die Nummer einer Baustelle und den Tag einer Wartung ändern — mit dem Stand,
-- auf dem die Eingabe beruht (Durchsicht 23.11.2026, A-2, N-P-4; E-F14).
--
-- Beide gehen einen eigenen Weg an der Datenbank und verglichen dort keinen
-- Stand. Die App sah davor nach und nahm danach den neuen Stand der Zeile; was
-- jemand anderer genau dazwischen speicherte, galt damit als gesehen und wurde
-- überschrieben. Jetzt vergleicht die Funktion unter der Sperre der Zeile und
-- gibt den Stand zurück, den sie selbst hinterlässt.
--
-- `p_stand` ist freiwillig: eine ältere App ruft mit zwei Angaben und wird
-- bedient wie bisher. Die alte Fassung muss weg, sonst gäbe es zwei Treffer
-- für denselben Aufruf.
--
-- Gezielter Textersatz am Endstand; fehlt eine Stelle, bricht die Migration ab,
-- ist sie schon gelaufen, geschieht nichts.
do $migration$
declare
  quelle text;
  stelle text[];
  vergleich constant text := $neu$
  -- Auf Millisekunden verglichen, genauer führt die App Zeitpunkte nicht.
  if p_stand is not null
     and date_trunc('milliseconds', ZEILE.updated_at) is distinct from date_trunc('milliseconds', p_stand) then
    raise exception 'Inzwischen anderswo geändert.' using errcode = 'SL409';
  end if;
$neu$;
begin
  if to_regprocedure('public.baustelle_umnummern(uuid, text)') is not null then
    quelle := replace(pg_get_functiondef('public.baustelle_umnummern(uuid, text)'::regprocedure), E'\r', '');
    foreach stelle slice 1 in array array[
      ['(p_projekt uuid, p_neu text)', '(p_projekt uuid, p_neu text, p_stand timestamptz default null)'],
      [E'  alt := p.project_number;\n', replace(vergleich, 'ZEILE', 'p') || E'  alt := p.project_number;\n'],
      [E'    return jsonb_build_object(''geaendert'', false);\n', E'    return jsonb_build_object(''geaendert'', false, ''stand'', p.updated_at);\n'],
      ['''bewegt'', bewegt);', E'''bewegt'', bewegt,\n    ''stand'', (select x.updated_at from public.projects x where x.id = p.id));']
    ] loop
      if position(stelle[1] in quelle) = 0 then
        raise exception 'baustelle_umnummern: Endstand anders als erwartet (%)', stelle[1];
      end if;
      quelle := replace(quelle, stelle[1], stelle[2]);
    end loop;
    drop function public.baustelle_umnummern(uuid, text);
    execute quelle;
  end if;

  if to_regprocedure('public.wartung_tag_berichtigen(uuid, date)') is not null then
    quelle := replace(pg_get_functiondef('public.wartung_tag_berichtigen(uuid, date)'::regprocedure), E'\r', '');
    foreach stelle slice 1 in array array[
      ['(p_wartung uuid, p_am date)', '(p_wartung uuid, p_am date, p_stand timestamptz default null)'],
      ['RETURNS void', 'RETURNS timestamptz'],
      [E'  baustelle_alt text;\n', E'  baustelle_alt text;\n  stand timestamptz;\n'],
      [E'  perform set_config(''app.wartung_bezug'', ''ja'', true);\n', replace(vergleich, 'ZEILE', 'w') || E'  perform set_config(''app.wartung_bezug'', ''ja'', true);\n'],
      ['set zuletzt_am = p_am where id = w.id;', 'set zuletzt_am = p_am where id = w.id returning updated_at into stand;'],
      [E'    return;\n', E'    return stand;\n'],
      [E'  end if;\nend;\n', E'  end if;\n  return stand;\nend;\n']
    ] loop
      if position(stelle[1] in quelle) = 0 then
        raise exception 'wartung_tag_berichtigen: Endstand anders als erwartet (%)', stelle[1];
      end if;
      quelle := replace(quelle, stelle[1], stelle[2]);
    end loop;
    drop function public.wartung_tag_berichtigen(uuid, date);
    execute quelle;
  end if;
end;
$migration$;

-- Eine neu angelegte Funktion hat die Rechte der Vorgabe: setzen wie zuvor.
revoke all on function public.baustelle_umnummern(uuid, text, timestamptz) from public, anon;
grant execute on function public.baustelle_umnummern(uuid, text, timestamptz) to authenticated, service_role;
revoke all on function public.wartung_tag_berichtigen(uuid, date, timestamptz) from public, anon;
grant execute on function public.wartung_tag_berichtigen(uuid, date, timestamptz) to authenticated, service_role;

notify pgrst, 'reload schema';
