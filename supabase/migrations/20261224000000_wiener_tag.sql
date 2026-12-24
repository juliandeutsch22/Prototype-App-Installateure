/*
  „HEUTE“ IST DER TAG IN WIEN, AUCH IN DER DATENBANK (24.12.2026).

  Die Datenbank läuft in UTC; `current_date` ist dort zwischen Mitternacht und
  1 Uhr (im Sommer 2 Uhr) noch der Vortag. Überall sonst rechnen die
  Funktionen mit `now() at time zone 'Europe/Vienna'`; drei Stellen nicht:

    datanorm_uebernehmen        ein kurz nach Mitternacht eingespielter
                                Katalogpreis galt ab gestern
    betriebsurlaub_nachbuchen   wer kurz nach Mitternacht (wieder) aktiv
                                gestellt wurde, bekam einen gestern beendeten
                                Betriebsurlaub noch nachgebucht
    material_prices.gueltig_ab  die Vorgabe, wenn kein Tag mitkommt

  Als Textersatz auf dem Endstand (Muster 20261130070000): ersetzt wird nur
  `current_date`, sonst nichts. Bestehende Zeilen bleiben, wie sie sind.
*/

do $migration$
declare
  funktion regprocedure;
  quelle text;
  erwartet integer;
  gefunden integer;
begin
  for funktion, erwartet in
    values ('app.betriebsurlaub_nachbuchen()'::regprocedure, 2),
           ('public.datanorm_uebernehmen(uuid, integer)'::regprocedure, 1)
  loop
    quelle := pg_get_functiondef(funktion);
    gefunden := (length(quelle) - length(replace(quelle, 'current_date', ''))) / length('current_date');
    -- Schon ersetzt: nichts zu tun (wiederholbar).
    continue when gefunden = 0;
    if gefunden <> erwartet then
      raise exception '%: % Stellen mit current_date, erwartet %', funktion, gefunden, erwartet;
    end if;
    execute replace(quelle, 'current_date', $t$(now() at time zone 'Europe/Vienna')::date$t$);
  end loop;
end;
$migration$;

alter table public.material_prices
  alter column gueltig_ab set default ((now() at time zone 'Europe/Vienna')::date);
