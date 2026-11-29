/*
  EINE EINDEUTIGE REIHENFOLGE FÜR DAS BLÄTTERN (L-1, M-2 — Durchsicht
  23.11.2026).

  Die App holt `ausgegebenes_material_gesamt` und `schein_einkaufspreise` jetzt
  seitenweise (`rpcAlle` in `src/lib/db/pg/kern.ts`), weil PostgREST jede
  Antwort bei `db-max-rows` still abschneidet. Seitenweise holen geht nur mit
  einer Reihenfolge, die jede Zeile genau einmal an eine Stelle setzt:
  - `ausgegebenes_material_gesamt` ordnete nach Baustelle, Tag, Name — im
    gewachsenen Bestand stehen bis zu hundert Zeilen mit gleichem Schlüssel;
    dazu kommt die Kennung des Belegs (`beleg_id`, je Zeile eindeutig).
  - `schein_einkaufspreise` hatte keine Reihenfolge; jetzt Schein und
    Materialzeile (`wm.id`).
  `ausgegebenes_material` ordnet schon eindeutig (… `a.beleg_id`) und bleibt.

  Textersatz am Endstand (Regel 13): sonst bleibt jedes Wort, auch Rechte und
  Rechteprüfung im Rumpf. Am Ergebnis ändert sich nur die Reihenfolge.
*/
do $migration$
declare
  quelle text;
  marke text;
  zahl integer;
begin
  quelle := pg_get_functiondef('public.ausgegebenes_material_gesamt(text[])'::regprocedure);
  if position('a.name, a.beleg_id' in quelle) = 0 then
    marke := 'order by a.baustelle, a.datum, a.name;';
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then
      raise exception 'ausgegebenes_material_gesamt: Stelle „%“ % mal gefunden', marke, zahl;
    end if;
    execute replace(quelle, marke, 'order by a.baustelle, a.datum, a.name, a.beleg_id;');
  end if;

  quelle := pg_get_functiondef('public.schein_einkaufspreise(uuid[])'::regprocedure);
  if position('order by wm.work_sheet_id, wm.id' in quelle) = 0 then
    marke := $m$and wm.work_sheet_id = any(coalesce(p_scheine, '{}'::uuid[]))$m$;
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then
      raise exception 'schein_einkaufspreise: Stelle „%“ % mal gefunden', marke, zahl;
    end if;
    execute replace(quelle, marke, marke || E'\n   order by wm.work_sheet_id, wm.id');
  end if;
end;
$migration$;
