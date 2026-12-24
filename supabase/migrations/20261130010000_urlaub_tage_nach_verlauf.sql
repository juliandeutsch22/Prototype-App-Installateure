/*
  URLAUB GENEHMIGEN UND KÜRZEN MIT DEN ARBEITSTAGEN ZUM DATUM (Z-2,
  Durchsicht 23.11.2026).

  `20261116020000` stellte `urlaub_entscheiden` per Textersatz auf
  `app.urlaubstage_person` um. `20261116030000` definierte die Funktion danach
  vollständig neu — mit dem Rumpf von vor dem Textersatz — und verwarf damit
  die Umstellung still (Rückfall hinter Z3). `urlaub_kuerzen` rechnete von
  Anfang an mit den heutigen Arbeitstagen (`users.work_days`). Wer seine
  Arbeitstage ab einem Tag ändert (Teilzeit, Vier-Tage-Woche), bekam beim
  Genehmigen einen Tag zu viel oder zu wenig gebucht.

  WIE: Textersatz am Endstand (Regel 13) — beide Rümpfe bleiben Wort für Wort,
  wie sie zuletzt eingespielt wurden; ersetzt wird nur, wo die Arbeitstage
  gelesen werden. Fehlt eine erwartete Stelle oder steht sie mehrfach da,
  bricht die Migration ab, statt still eine zu übergehen. Ist eine Funktion
  schon umgestellt (zweiter Lauf), bleibt sie.

  „GESTRICHENER TAG IST ARBEITSTAG“ lässt zusätzlich einen Tag gelten, an dem
  eine Zeile genau dieses Antrags steht. Sonst würde ein unter dem Fehler
  gebuchter Tag (der Freitag einer Vier-Tage-Woche) unkürzbar: „Der 08.01.2027
  ist kein Urlaubstag“ (nachgestellt in der Gegenprüfung, Bericht 1, 2a).

  ALTDATEN BLEIBEN: kein genehmigter Antrag wird neu gerechnet. Was seit
  16.11. abweichend gebucht wurde, nennt `public.urlaub_abweichungen_seit_z2()`
  — nur für den Betreiber (Dienstschlüssel), der es den betroffenen Betrieben
  sagt; geändert wird es dort von Hand über „Kürzen“ oder „Zurücknehmen“.
*/
do $migration$
declare
  quelle text;
  ersetzen constant text[][] := array[
    -- Urlaubstage der Teile, Zeitausgleich und die neue Zahl: mit dem Verlauf.
    ['app.urlaubstage(arbeitstage, ',
     'app.urlaubstage_person((select u from public.users u where u.id = a.user_id), ']
  ];
  marke text;
  zahl integer;
begin
  -- urlaub_entscheiden: genau die Zeile, die 20261116020000 schon einmal ersetzt hatte.
  quelle := pg_get_functiondef('public.urlaub_entscheiden(uuid,text,text,text)'::regprocedure);
  if position('app.urlaubstage_person(' in quelle) = 0 then
    marke := 'app.urlaubstage(arbeitstage, a.von, a.bis)';
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then
      raise exception 'urlaub_entscheiden: Stelle „%“ % mal gefunden', marke, zahl;
    end if;
    execute replace(quelle, marke,
      'app.urlaubstage_person((select u from public.users u where u.id = a.user_id), a.von, a.bis)');
  end if;

  quelle := pg_get_functiondef('public.urlaub_kuerzen(uuid,date,date,date[],text,text)'::regprocedure);
  if position('app.urlaubstage_person(' in quelle) = 0 then
    -- Zuerst die Prüfung des gestrichenen Tags: sie bekommt die Ausnahme dazu.
    marke := 'if coalesce(array_length(app.urlaubstage(arbeitstage, t, t), 1), 0) = 0 then';
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then
      raise exception 'urlaub_kuerzen: Stelle „%“ % mal gefunden', marke, zahl;
    end if;
    quelle := replace(quelle, marke,
      $neu$if coalesce(array_length(app.urlaubstage(arbeitstage, t, t), 1), 0) = 0
       -- Z-2: ein Tag, an dem eine Zeile dieses Antrags steht, bleibt streichbar —
       -- auch wenn er unter dem früheren Fehler auf einen Tag ohne Soll gebucht wurde.
       and not exists (select 1 from public.time_entries e
                        where e.company_id = betrieb and e.vacation_id = a.id and e.date = t) then$neu$);

    -- Dann jede Stelle, die die Arbeitstage liest (Prüfung, Teile, ZA-Tage, neue Zahl).
    marke := ersetzen[1][1];
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 4 then
      raise exception 'urlaub_kuerzen: Stelle „%“ % mal gefunden statt 4', marke, zahl;
    end if;
    execute replace(quelle, marke, ersetzen[1][2]);
  end if;
end;
$migration$;

/*
  DIE ABFRAGE FÜR DEN BESTAND: genehmigte, ganztägige Anträge seit dem
  16.11.2026 (Einspielen von 20261116030000), deren gebuchte Tage von den
  Arbeitstagen zum Datum abweichen.

  - `zu_viel`: gebucht, aber nach dem Verlauf kein Arbeitstag — immer falsch.
  - `fehlend`: nach dem Verlauf ein Arbeitstag, aber nicht gebucht, und an dem
    Tag steht auch sonst nichts der Person. Übersprungene Tage (dort stand
    schon Arbeit, Krankenstand …) sind gewollt und stehen nicht darin.

  Nur lesen, über alle Betriebe — deshalb nur für den Dienstschlüssel. Kein
  Konto erreicht sie; der Betreiber nennt das Ergebnis dem Betrieb.
*/
create or replace function public.urlaub_abweichungen_seit_z2()
  returns table (
    company_id text, antrag uuid, user_id uuid, person text, von date, bis date,
    zu_viel date[], fehlend date[])
  language sql
  stable
  security definer
  set search_path = ''
as $$
  with antraege as (
    select v.*, app.urlaubstage_person(u, v.von, v.bis) as soll
      from public.vacations v
      join public.users u on u.id = v.user_id
     where v.status = 'Genehmigt'
       and v.art in ('Urlaub', 'Zeitausgleich')
       and v.za_von is null
       and v.betriebsurlaub_id is null
       and v.entschieden_am >= timestamptz '2026-11-16 00:00:00+01'
       and v.von is not null and v.bis is not null
  ), verglichen as (
    select a.company_id, a.id, a.user_id, a.user_name, a.von, a.bis,
           array(select e.date from public.time_entries e
                  where e.vacation_id = a.id and not (e.date = any (a.soll))
                  order by e.date) as zu_viel,
           array(select t from unnest(a.soll) t
                  where not exists (select 1 from public.time_entries e
                                     where e.company_id = a.company_id and e.user_id = a.user_id
                                       and e.date = t)
                  order by t) as fehlend
      from antraege a
  )
  select x.company_id, x.id, x.user_id, x.user_name, x.von, x.bis, x.zu_viel, x.fehlend
    from verglichen x
   where cardinality(x.zu_viel) > 0 or cardinality(x.fehlend) > 0
   order by x.company_id, x.von, x.id
$$;

revoke all on function public.urlaub_abweichungen_seit_z2() from public, anon, authenticated;
grant execute on function public.urlaub_abweichungen_seit_z2() to service_role;
