-- ═══════════════════════════════════════════════════════════════════════
-- SALDO-START ÄNDERN, BETRIEBSURLAUB IM ABGESCHLOSSENEN MONAT (N-Z-4).
--
-- Ein früherer Saldo-Start bucht die Betriebsurlaube seither nach. Liegt
-- einer davon in einem abgeschlossenen Monat, wird das Speichern der
-- Benutzerakte zu Recht abgewiesen — der Monat bekäme sonst Urlaubstage
-- dazu. Die Meldung sprach aber von einer Buchung in einem Monat, die in
-- der Akte niemand gemacht hat. Jetzt nennt sie die Ursache und den Weg.
--
-- NUR DIESE ABWEISUNG wird übersetzt, jede andere geht unverändert durch.
-- Gezielter Textersatz am Endstand (`20261224006000`).
-- ═══════════════════════════════════════════════════════════════════════
do $migration$
declare
  quelle text;
  paar text[];
begin
  quelle := pg_get_functiondef('app.betriebsurlaub_nachbuchen()'::regprocedure);
  if position('Mit diesem Saldo-Start' in quelle) = 0 then
    foreach paar slice 1 in array array[
      array[
        E'    select id from public.betriebsurlaube\n',
        E'    select id, von from public.betriebsurlaube\n'],
      array[
        E'    perform app.betriebsurlaub_fuer_person(b.id, new.id, ab);\n',
        E'    begin\n'
        '      perform app.betriebsurlaub_fuer_person(b.id, new.id, ab);\n'
        '    exception when check_violation then\n'
        '      if sqlerrm not like ''Der Monat % ist abgeschlossen%'' then\n'
        '        raise;\n'
        '      end if;\n'
        '      raise exception ''Mit diesem Saldo-Start käme der Betriebsurlaub ab % ins Zeitkonto, und dieser Monat ist abgeschlossen. Bitte den Saldo-Start später setzen oder den Monat in der Mitarbeiterübersicht zuerst wieder öffnen.'', to_char(b.von, ''DD.MM.YYYY'')\n'
        '        using errcode = ''23514'';\n'
        '    end;\n']] loop
      if position(paar[1] in quelle) = 0 then
        raise exception 'betriebsurlaub_nachbuchen: Stelle fehlt: %', paar[1];
      end if;
      quelle := replace(quelle, paar[1], paar[2]);
    end loop;
    execute quelle;
  end if;
end
$migration$;
