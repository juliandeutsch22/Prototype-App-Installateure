/*
  EINSATZ ÜBER MEHRERE TAGE: BIS ZU EINEM JAHR STATT 62 TAGE (Durchsicht
  23.11.2026, Grenze 23).

  WARUM ES 62 WAREN: `einsatz_folgetage` fragte die Abwesenheiten über
  `wochenplan_abwesend`, und das antwortet höchstens für 62 Tage — die Weite
  des Monatsplans, kein fachlicher Grund. Eine Baustelle über den Winter
  musste man dafür zweimal planen.

  JETZT DIREKT GEGEN `app.abwesenheiten`: dieselbe Quelle, einmal für den
  ganzen Zeitraum gelesen statt je Tag und Person. Wer die Einsätze plant,
  ist in den Zeilen davor geprüft (Führung, eigener Betrieb); die Funktion
  gibt wie bisher nur Namen zurück, nie den Grund.

  EIN JAHR BLEIBT DIE GRENZE, gegen Tippfehler: „bis 2072“ statt „2027“
  legte sonst zehntausende Einsätze an.

  GEZIELTER TEXTERSATZ am Endstand der Funktionen. Fehlt eine Stelle, bricht
  die Migration ab; ist sie schon ersetzt, geschieht nichts.
*/
do $migration$
declare
  quelle text;
  paar text[];
begin
  quelle := pg_get_functiondef('public.einsatz_folgetage(date, date, text, jsonb, boolean, boolean)'::regprocedure);
  if position('app.abwesenheiten(' in quelle) = 0 then
    foreach paar slice 1 in array array[
      array[
        E'  feiertage date[];\nbegin',
        E'  feiertage date[];\n  -- Ganztags Abwesende des Zeitraums, einmal gelesen: Person und Tag.\n  weg_tage text[];\nbegin'],
      array[
        'p_bis - p_von > 61 then',
        'p_bis - p_von > 365 then'],
      array[
        'Der Zeitraum geht über höchstens 62 Tage',
        'Der Zeitraum geht über höchstens 366 Tage'],
      array[
        E'  feiertage := array(select f.tag from app.feiertage(p_von, p_bis) f);\n',
        E'  feiertage := array(select f.tag from app.feiertage(p_von, p_bis) f);\n'
        '  weg_tage := array(\n'
        '    select w.user_id::text || ''|'' || t.d::date::text\n'
        '      from app.abwesenheiten(betrieb, p_von, p_bis) w\n'
        '     cross join lateral generate_series(w.von, w.bis, interval ''1 day'') t(d)\n'
        '     where w.zeiten is null and w.user_id = any (personen));\n'],
      array[
        'if exists (select 1 from public.wochenplan_abwesend(tag, tag) w where w.user_id = uid and w.zeiten is null) then',
        'if uid::text || ''|'' || tag::text = any (weg_tage) then']] loop
      if position(paar[1] in quelle) = 0 then
        raise exception 'einsatz_folgetage: Stelle fehlt: %', paar[1];
      end if;
      quelle := replace(quelle, paar[1], paar[2]);
    end loop;
    execute quelle;
  end if;

  quelle := pg_get_functiondef('public.einsatz_folgetage_entfernen(date, date, text, uuid, text)'::regprocedure);
  if position('p_bis - p_von > 365' in quelle) = 0 then
    foreach paar slice 1 in array array[
      array['p_bis - p_von > 61 then', 'p_bis - p_von > 365 then'],
      array['Der Zeitraum geht über höchstens 62 Tage', 'Der Zeitraum geht über höchstens 366 Tage']] loop
      if position(paar[1] in quelle) = 0 then
        raise exception 'einsatz_folgetage_entfernen: Stelle fehlt: %', paar[1];
      end if;
      quelle := replace(quelle, paar[1], paar[2]);
    end loop;
    execute quelle;
  end if;
end
$migration$;
