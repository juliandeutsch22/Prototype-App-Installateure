-- ═══════════════════════════════════════════════════════════════════════
-- „FÜHRT EIN ZEITKONTO“ AUCH FÜR DIE ROLLE ADMINISTRATOR (Grenze 11).
--
-- Bisher galt: die Administration ist eine Funktion im System, kein
-- Arbeitsverhältnis. In kleinen Betrieben hat aber oft eine angestellte
-- Person beides, und dann fehlten Soll, Saldo und Resturlaub ganz. Jetzt
-- entscheidet es wie bei der Geschäftsführung der Schalter in der
-- Benutzerakte. Er steht auf „aus“; ohne ihn bleibt alles, wie es ist.
--
-- Gezielter Textersatz am Endstand (zuletzt `20261117012000`).
-- ═══════════════════════════════════════════════════════════════════════
do $migration$
declare
  quelle text := pg_get_functiondef('public.zeitkonto_salden(uuid)'::regprocedure);
  alt constant text := 'or (u.role = ''Geschäftsführung'' and u.fuehrt_zeitkonto)) as konto';
begin
  if position('u.role in (''Geschäftsführung'', ''Administrator'') and u.fuehrt_zeitkonto' in quelle) = 0 then
    if position(alt in quelle) = 0 then
      raise exception 'zeitkonto_salden: Stelle fehlt';
    end if;
    execute replace(quelle, alt, 'or (u.role in (''Geschäftsführung'', ''Administrator'') and u.fuehrt_zeitkonto)) as konto');
  end if;
end
$migration$;

comment on column public.users.fuehrt_zeitkonto is
  'Führt diese Person ein Zeitkonto? Wirkt für Geschäftsführung und Administrator; die übrigen Rollen führen immer eines.';
