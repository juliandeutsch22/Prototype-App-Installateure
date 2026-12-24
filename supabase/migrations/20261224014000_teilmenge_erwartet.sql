/*
  TEILMENGEN BUCHEN NUR AUF DEM STAND, DEN DIE ANSICHT GEZEIGT HAT
  (Prüfung 24.12.2026, Material, Fund 2).

  10 m bestellt, 4 m gekommen: „Teillieferung 4“ ging durch, die Antwort im
  Funkloch verloren, die App bat um einen zweiten Versuch — und weil 6 m
  bestellt blieben, buchte derselbe Tipp noch einmal 4. Ebenso zwei Personen
  mit demselben Lieferschein, „teilweise aus Lager“ und die teilweise
  Abholung. Am Stand der Zeile ändert eine Teilbuchung nichts, nur an ihrer
  Menge; „veraltet“ verglich aber nur den Stand.

  Jetzt nennt der Aufruf die Menge, die er gesehen hat (`p_erwartet`). Steht
  dort inzwischen eine andere, wird nichts gebucht („veraltet“).

  OHNE DEN WERT WIE BISHER: eine App-Fassung, die vor der Auslieferung geladen
  wurde, nennt ihn nicht. Die alte Parameterliste fällt weg — zwei gleichnamige
  Fassungen, die sich nur in einer Vorgabe unterscheiden, kann die
  Schnittstelle nicht auseinanderhalten.

  Textersatz am Endstand: alle drei tragen Ersätze früherer Migrationen
  (Support, Einheit des Artikels).
*/
do $migration$
declare
  -- Funktion, Ende der Parameterliste, dann Paare alt/neu (leer: kein zweites Paar).
  umbau constant text[][] := array[
    ['public.einkauf_teillieferung(uuid,numeric,text,uuid,numeric)',
     'p_menge_artikel numeric DEFAULT NULL::numeric)',
     'or a.geliefert_am is not null or a.processed then',
     'or a.geliefert_am is not null or a.processed
       or (p_erwartet is not null and a.quantity <> p_erwartet) then',
     'if p.id is null or p.geliefert_am is not null then',
     'if p.id is null or p.geliefert_am is not null
     or (p_erwartet is not null and p.menge <> p_erwartet) then'],
    ['public.anforderung_abschliessen(uuid,text,uuid,text,numeric)',
     'p_menge numeric DEFAULT NULL::numeric)',
     'or a.processed then',
     'or a.processed
     or (p_erwartet is not null and a.quantity <> p_erwartet) then',
     '', ''],
    ['public.anforderung_aus_lager(uuid,text,numeric,text,uuid)',
     'p_supplier uuid DEFAULT NULL::uuid)',
     'or a.status is distinct from p_status then',
     'or a.status is distinct from p_status
     or (p_erwartet is not null and a.quantity <> p_erwartet) then',
     '', '']
  ];
  quelle text;
  neu text;
  i integer;
  j integer;
begin
  for i in 1 .. array_length(umbau, 1) loop
    -- Zweiter Lauf: die alte Parameterliste gibt es nicht mehr.
    if to_regprocedure(umbau[i][1]) is null then
      continue;
    end if;
    quelle := pg_get_functiondef(umbau[i][1]::regprocedure);
    foreach j in array array[2, 3, 5] loop
      if umbau[i][j] <> '' and (length(quelle) - length(replace(quelle, umbau[i][j], ''))) / length(umbau[i][j]) <> 1 then
        raise exception '%: Stelle „%“ nicht genau einmal gefunden', umbau[i][1], umbau[i][j];
      end if;
    end loop;
    neu := replace(quelle, umbau[i][2], left(umbau[i][2], -1) || ', p_erwartet numeric DEFAULT NULL::numeric)');
    neu := replace(neu, umbau[i][3], umbau[i][4]);
    if umbau[i][5] <> '' then
      neu := replace(neu, umbau[i][5], umbau[i][6]);
    end if;
    execute 'drop function ' || umbau[i][1];
    execute neu;
  end loop;
end;
$migration$;

revoke all on function public.einkauf_teillieferung(uuid, numeric, text, uuid, numeric, numeric) from public, anon;
grant execute on function public.einkauf_teillieferung(uuid, numeric, text, uuid, numeric, numeric) to authenticated;
revoke all on function public.anforderung_abschliessen(uuid, text, uuid, text, numeric, numeric) from public, anon;
grant execute on function public.anforderung_abschliessen(uuid, text, uuid, text, numeric, numeric) to authenticated;
revoke all on function public.anforderung_aus_lager(uuid, text, numeric, text, uuid, numeric) from public, anon;
grant execute on function public.anforderung_aus_lager(uuid, text, numeric, text, uuid, numeric) to authenticated;

comment on function public.einkauf_teillieferung(uuid, numeric, text, uuid, numeric, numeric) is
  'Teillieferung: p_menge ist da, der Rest bleibt bestellt. p_erwartet: die gesehene Menge — sonst „veraltet“.';
comment on function public.anforderung_abschliessen(uuid, text, uuid, text, numeric, numeric) is
  'Abgeholt, ganz oder mit p_menge teilweise. p_erwartet (nur mit p_menge): die gesehene Menge — sonst 0, nichts gebucht.';
comment on function public.anforderung_aus_lager(uuid, text, numeric, text, uuid, numeric) is
  'Ganz oder teilweise aus dem Lager bereitstellen. p_erwartet: die gesehene Menge — sonst „veraltet“.';
