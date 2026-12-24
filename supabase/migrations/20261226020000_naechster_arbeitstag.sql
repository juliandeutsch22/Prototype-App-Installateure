/*
  DER NÄCHSTE ARBEITSTAG DER PERSON (Durchsicht 23.11.2026, P-7 und P-8).

  Zwei Stellen brauchen dieselbe Rechnung: die Meldung bei geändertem
  Einsatzplan (Freitag für Montag, P-7) und die Einsätze, die ohne Netz am
  Gerät liegen (P-8). Darum eine Funktion, nicht zwei.

  WAS EIN ARBEITSTAG IST — nichts davon wird hier neu gerechnet:
  - die Arbeitstage der Person ZUM DATUM (`app.urlaubstage_person` liest
    `arbeitszeit_verlauf`), nicht `users.work_days` von heute: wer ab Montag
    vier Tage arbeitet, hat am Freitag davor schon den neuen Plan;
  - kein gesetzlicher Feiertag (rechnet dieselbe Funktion);
  - kein Betriebsurlaub — außer die Person ist davon ausgenommen, dann
    arbeitet sie;
  - nicht nach dem Austritt.
  Der eigene Urlaub und Krankenstand zählen NICHT mit: sie ändern sich
  kurzfristig, und wer im Urlaub ist, soll Tage im Voraus nichts über den
  Tag seiner Rückkehr aufs Telefon bekommen.

  100 TAGE VORAUS: ein Betriebsurlaub reicht höchstens 93 Tage
  (`betriebsurlaub_anlegen`), dazu Feiertage und das Wochenende danach.
*/

create or replace function app.naechster_regeltag(p_user uuid, p_heute date)
 returns date
 language sql
 stable security definer
 set search_path to ''
as $function$
  select min(t.tag)
    from public.users u
    -- Die Arbeitstage zum Datum ohne Feiertage — dieselbe Rechnung wie beim Urlaub, als Menge statt Tag für Tag.
    cross join lateral unnest(app.urlaubstage_person(u, p_heute + 1, least(p_heute + 100, u.austritt))) t(tag)
   where u.id = p_user
     and not exists (
       select 1 from public.betriebsurlaube b
        where b.company_id = u.company_id and t.tag between b.von and b.bis
          and not (u.id = any(b.ausgenommen)))
$function$;

comment on function app.naechster_regeltag(uuid, date) is
  'Der nächste Tag nach p_heute, an dem die Person laut Arbeitszeit zum Datum arbeitet — ohne Feiertag und Betriebsurlaub (P-7).';

revoke all on function app.naechster_regeltag(uuid, date) from public, anon, authenticated;

/* Wie oben; hat die Person an einem früheren Tag einen Einsatz (Notdienst am Samstag), zählt der. */
create or replace function app.naechster_arbeitstag(p_user uuid, p_heute date)
 returns date
 language sql
 stable security definer
 set search_path to ''
as $function$
  -- `least` übergeht ein leeres Argument: ohne Regeltag zählt der Einsatz, ohne Einsatz der Regeltag.
  select least(
    app.naechster_regeltag(p_user, p_heute),
    (select min(a.date) from public.assignments a
      where a.user_id = p_user and a.date between p_heute + 1 and p_heute + 100))
$function$;

comment on function app.naechster_arbeitstag(uuid, date) is
  'Der nächste Arbeitstag der Person nach p_heute; ein früherer Tag mit eigenem Einsatz zählt (P-7, P-8).';

revoke all on function app.naechster_arbeitstag(uuid, date) from public, anon, authenticated;

/* Für die App: nur die eigene Person, gerechnet ab heute in Wien. Leer, wenn es keinen gibt. */
create or replace function public.mein_naechster_arbeitstag()
 returns date
 language sql
 stable security definer
 set search_path to ''
as $function$
  select case when app.angemeldet()
    then app.naechster_arbeitstag((select auth.uid()), (now() at time zone 'Europe/Vienna')::date) end
$function$;

comment on function public.mein_naechster_arbeitstag() is
  'Der nächste Arbeitstag der angemeldeten Person ab heute in Wien (P-8).';

revoke all on function public.mein_naechster_arbeitstag() from public, anon;
grant execute on function public.mein_naechster_arbeitstag() to authenticated;
