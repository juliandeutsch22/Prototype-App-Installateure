/*
  DIE EIGENE ABWESENHEIT, UNABHÄNGIG VOM WOCHENPLAN FÜR ALLE — UND KEIN
  STILLES „NIEMAND FEHLT“ (Durchsicht 23.11.2026, Paket 5: P-2).

  „Mein Einsatzplan“, die Startseite des Monteurs und „Meine Baustellen“
  fragten die EIGENEN Urlaubs- und Krankentage über `wochenplan_abwesend`.
  Die Funktion gibt einem Monteur nichts, wenn der Betrieb „Wochenplan für
  alle“ ausgeschaltet hat — auch nicht die eigene Abwesenheit —, und über
  62 Tage eine leere Menge. Lag ein Einsatz mehr als 62 Tage voraus, zeigte
  der Einsatzplan jeden Einsatz auch an genehmigten Urlaubstagen; der Satz
  „das Büro plant ihn neu“ erschien nicht mehr (nachgestellt, Prüfbericht 3).

  `meine_abwesenheit` gibt aus `app.abwesenheiten` nur die Zeilen des
  Aufrufers — mit Grund (die eigene Abwesenheit darf jeder sehen), ohne den
  Schalter und bis 400 Tage; darüber ein Fehler statt einer leeren Antwort.
  Die Mitgliedschaft im Betrieb (`app.betriebsmitglied`) bleibt Bedingung:
  ein deaktiviertes Konto bekommt nichts.

  `wochenplan_abwesend` meldet über 62 Tage jetzt einen Fehler (22023) statt
  einer leeren Menge — eine leere Antwort sieht aus wie „niemand fehlt“.
  Dafür wird sie plpgsql (`language sql` kann keinen Fehler werfen); Rückgabe,
  Rechte und Inhalt bis 62 Tage bleiben. Alle Aufrufer liegen darunter: in
  der App Woche, Monat, Tag, Startseite und „Meine Baustellen“ (62 Tage), in
  der Datenbank `einsatz_umplanen` und `einsatz_folgetage` (je ein Tag).
  Bewusst geändert wird dadurch `tests/supabase/wochenplanFuerAlle.test.ts`
  („nimmt keinen beliebig langen Zeitraum an“).

  Funktionstext von `wochenplan_abwesend` vom Endstand der Datenbank.
*/

create or replace function public.wochenplan_abwesend(p_von date, p_bis date)
 returns table(user_id uuid, von date, bis date, grund text, zeiten text)
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
#variable_conflict use_column
begin
  if p_bis - p_von > 62 then
    raise exception 'Abwesenheiten höchstens für 62 Tage auf einmal' using errcode = '22023';
  end if;
  return query
  with erlaubt as (
    select exists (
             select 1 from public.companies c
              where c.id = app.betrieb()
                and (c.wochenplan_fuer_alle or app.ist_fuehrung() or app.ist_buch_oder_spitze()))
           and app.betriebsmitglied(app.betrieb()) as ok,
           (app.ist_fuehrung() or app.ist_buch_oder_spitze()) as leitung,
           app.ist_buch_oder_spitze() as buero
  )
  select a.user_id, a.von, a.bis,
         case when a.art in ('Krank', 'Arztbesuch') then case when e.buero then a.art end
              else case when e.leitung then a.art end
         end,
         a.zeiten
    from erlaubt e, app.abwesenheiten(app.betrieb(), p_von, p_bis) a
   where e.ok
     and p_bis >= p_von and p_bis - p_von <= 62;
end;
$function$;

create or replace function public.meine_abwesenheit(p_von date, p_bis date)
 returns table(user_id uuid, von date, bis date, grund text, zeiten text)
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
#variable_conflict use_column
declare
  betrieb text := app.betrieb();
  ich uuid := (select auth.uid());
begin
  if ich is null or betrieb is null or not app.betriebsmitglied(betrieb) then
    raise exception 'Nicht angemeldet' using errcode = '42501';
  end if;
  if p_bis - p_von > 400 then
    raise exception 'Die eigene Abwesenheit höchstens für 400 Tage auf einmal' using errcode = '22023';
  end if;
  return query
  select a.user_id, a.von, a.bis, a.art, a.zeiten
    from app.abwesenheiten(betrieb, p_von, p_bis) a
   where a.user_id = ich
     and p_bis >= p_von;
end;
$function$;

revoke all on function public.meine_abwesenheit(date, date) from public, anon;
grant execute on function public.meine_abwesenheit(date, date) to authenticated;
