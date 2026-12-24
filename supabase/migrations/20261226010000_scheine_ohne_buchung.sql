/*
  P-9 (Durchsicht 23.11.2026) — „STUNDEN OHNE BUCHUNG“ ÜBER ALLE SCHEINE.

  WAS VORHER WAR. Die Karte in der Scheinliste prüfte im Browser: über die 50
  zuletzt angelegten Scheine, auf Knopfdruck über höchstens 150. Begründet war
  die Grenze mit den Unterschriftsbildern (rund 70 KB je Stück) — die kommen
  seit der Umstellung der Listen gar nicht mehr mit. Acht Monteure, je ein
  Schein am Tag: die Karte sah sechs Arbeitstage. Eine Stunde des Kollegen,
  die nur auf dem Schein steht, wird nie verrechnet (die Rechnung nimmt ihre
  Stunden aus den Zeitbuchungen) — und gerade der alte Schein, den niemand
  mehr von selbst nachbucht, lag außerhalb.

  WAS JETZT GILT. Die Datenbank vergleicht alle unterschriebenen Scheine mit
  allen Zeitbuchungen und gibt die Zahl, die Minuten ohne Buchung und eine
  Seite, älteste zuerst. Die Startseite fragt mit `p_anzahl = 0` nur die Zahl.

  DIE REGELN SIND DIE BISHERIGEN (`scheineOhneBuchung`, jetzt als Vergleich in
  `tests/faelle/ohneBuchung.ts`; `scheineOhneBuchung.test.ts` prüft beide
  gegeneinander):
    - nur unterschriebene Scheine, deren Leistungstag mindestens zwei Tage
      zurückliegt — gebucht wird oft erst am Morgen danach;
    - verglichen werden Tag und Name, nicht die Minuten: die dürfen abweichen;
    - nur „Anwesend“ ist eine Buchung;
    - mehrere Zeilen derselben Person sind eine;
    - „keine“ Buchung und Buchung auf eine andere Baustelle sind zwei Befunde,
      und nur der erste zählt in die Minuten.

  DIE BAUSTELLE wird verglichen wie `normProjectNumber`: ohne Rand und ohne das
  alte „PR-“, aber mit Groß- und Kleinschreibung. `app.baustelle_wie_js`
  schriebe klein — die Rechnung sucht ihre Stunden aber in der Schreibweise
  der Baustelle, eine Buchung auf „sk-a“ kommt nicht auf die Rechnung von
  „SK-A“ und ist deshalb weiter ein Befund.

  WER. Wie `canEditTime`: Buchhaltung, Geschäftsführung, Administrator, nur der
  eigene Betrieb. Alle anderen bekommen einen Fehler, keine leere Liste. Auch
  der Support (beide Stufen): Zeitbuchungen sind ihm verschlossen.

  SCHNELL AUCH BEI VIELEN SCHEINEN. Namen und Baustellen werden je
  Schreibweise einmal vereinheitlicht, nicht je Zeile — ein Betrieb hat
  Dutzende Namen und Zehntausende Zeilen. Ausgegeben wird nur die Seite.
*/

/*
  Ein Name, vergleichbar gemacht wie `normName` in der alten Rechnung:
  klein, Leerraum zusammengezogen, kein Rand. `\s` aus JavaScript kennt
  mehr Zeichen als Postgres je nach Sprachraum (geschütztes Leerzeichen aus
  der Handytastatur) — deshalb stehen sie einzeln da.
*/
create or replace function app.name_wie_js(p_name text) returns text
  language sql immutable parallel safe
  set search_path = ''
as $$
  select btrim(lower(regexp_replace(coalesce(p_name, ''),
    '[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+', ' ', 'g')), ' ')
$$;

revoke all on function app.name_wie_js(text) from public, anon, authenticated;

create or replace function public.scheine_ohne_buchung(
  p_heute date,
  p_ab integer default 0,
  p_anzahl integer default 20
)
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  betrieb text := app.lesebetrieb();
  -- Der jüngste Leistungstag, der schon geprüft wird (`OFFEN_AB_TAGEN`).
  geprueft_bis date := p_heute - 2;
  ergebnis jsonb;
begin
  if betrieb is null or not coalesce(app.ist_buch_oder_spitze(), false) then
    raise exception 'Stunden ohne Buchung sieht nur, wer fremde Zeiten bearbeiten darf' using errcode = '42501';
  end if;
  if p_heute is null then
    raise exception 'Der heutige Tag fehlt' using errcode = '22023';
  end if;

  with rest as materialized (
    /*
      Zuerst weg, was Zeichen für Zeichen gebucht ist — das ist fast alles:
      gleicher Tag, gleicher Name, gleiche Baustelle bleiben auch
      vereinheitlicht gleich. Nur was übrig bleibt, wird genau verglichen.
    */
    select h.work_sheet_id, w.datum, w.project_number, h.mitarbeiter, h.minuten, h.position
      from public.work_sheets w
      join public.work_sheet_hours h on h.work_sheet_id = w.id
     where w.company_id = betrieb and w.status = 'Unterschrieben' and w.datum <= geprueft_bis
       and h.company_id = betrieb and h.minuten > 0
       and not exists (select 1 from public.time_entries t
                        where t.company_id = betrieb and t.status = 'Anwesend'
                          and t.date = w.datum and t.user_name = h.mitarbeiter and t.project_number = w.project_number)
  ),
  -- Je Tag, Name und Baustelle einmal, und nur an den Tagen, um die es noch geht.
  buchungen as materialized (
    select t.date, t.user_name, coalesce(t.project_number, '') as project_number
      from public.time_entries t
     where t.company_id = betrieb and t.status = 'Anwesend' and t.user_name <> ''
       and t.date in (select r.datum from rest r)
     group by 1, 2, 3
  ),
  namen as materialized (
    select n.roh, app.name_wie_js(n.roh) as schluessel
      from (select r.mitarbeiter as roh from rest r union select b.user_name from buchungen b) n
  ),
  orte as materialized (
    select o.roh, regexp_replace(app.text_wie_js(o.roh), '^pr-', '', 'i') as ort
      from (select r.project_number as roh from rest r union select b.project_number from buchungen b) o
  ),
  gebucht as materialized (
    select b.date, n.schluessel, o.ort
      from buchungen b
      join namen n on n.roh = b.user_name
      join orte o on o.roh = b.project_number
  ),
  -- Die Zeilen ohne Buchung auf dieser Baustelle — mit der Auskunft, ob es an dem Tag irgendeine gibt.
  offen as materialized (
    select r.work_sheet_id, r.datum, r.mitarbeiter, r.minuten, r.position, n.schluessel, t.date is null as keine
      from rest r
      join namen n on n.roh = r.mitarbeiter and n.schluessel <> ''
      join orte o on o.roh = r.project_number
      left join (select distinct g.date, g.schluessel from gebucht g) t
        on t.date = r.datum and t.schluessel = n.schluessel
     where not exists (select 1 from gebucht g
                        where g.date = r.datum and g.schluessel = n.schluessel and g.ort = o.ort)
  ),
  befunde as materialized (
    select o.work_sheet_id as id, o.datum, sum(o.minuten) filter (where o.keine) as minuten
      from offen o
     group by o.work_sheet_id, o.datum
  ),
  -- Je Antwort höchstens 500: die Karte blättert, sie holt nie den ganzen Bestand.
  seite as materialized (
    select b.id, b.datum
      from befunde b
     order by b.datum, b.id
     limit least(greatest(coalesce(p_anzahl, 0), 0), 500)
    offset greatest(coalesce(p_ab, 0), 0)
  ),
  -- Mehrere Zeilen derselben Person sind eine, mit dem Namen der ersten.
  personen as materialized (
    select o.work_sheet_id, o.datum, o.schluessel, o.keine,
           (array_agg(o.mitarbeiter order by o.position))[1] as name,
           sum(o.minuten) as minuten, min(o.position) as platz
      from offen o
     where o.work_sheet_id in (select se.id from seite se)
     group by o.work_sheet_id, o.datum, o.schluessel, o.keine
  ),
  anderswo as materialized (
    -- „ohne Baustelle gebucht“ ist eine Aussage, kein fehlender Wert.
    select x.date, x.schluessel, jsonb_agg(x.ort order by x.ort collate "C") as orte
      from (select distinct g.date, g.schluessel, coalesce(nullif(g.ort, ''), 'ohne Baustelle') as ort
              from gebucht g
             where g.date in (select se.datum from seite se)) x
     group by x.date, x.schluessel
  ),
  je_schein as materialized (
    select p.work_sheet_id,
           jsonb_agg(jsonb_build_object(
             'name', app.text_wie_js(p.name),
             'minuten', p.minuten,
             'art', case when p.keine then 'keine' else 'andereBaustelle' end,
             'gebucht_auf', a.orte) order by p.platz, p.name) as liste
      from personen p
      left join anderswo a on a.date = p.datum and a.schluessel = p.schluessel
     group by p.work_sheet_id
  )
  select jsonb_build_object(
    'anzahl', (select count(*) from befunde),
    'minuten', (select coalesce(sum(b.minuten), 0) from befunde b),
    -- Unterschrieben mit Zeit, aber noch zu jung: ohne diese Zahl hieße „nichts offen“ mehr, als geprüft wurde.
    'zu_jung', (select count(*) from public.work_sheets w
                 where w.company_id = betrieb and w.status = 'Unterschrieben' and w.datum > geprueft_bis
                   and exists (select 1 from public.work_sheet_hours h
                                where h.work_sheet_id = w.id and h.company_id = betrieb and h.minuten > 0)),
    'seite', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', w.id, 'project_number', w.project_number, 'customer_name', w.customer_name,
               'datum', w.datum, 'tage', p_heute - w.datum, 'zeilen', j.liste)
             order by w.datum, w.id), '[]'::jsonb)
        from je_schein j
        join public.work_sheets w on w.id = j.work_sheet_id))
    into ergebnis;
  return ergebnis;
end;
$$;

revoke all on function public.scheine_ohne_buchung(date, integer, integer) from public, anon;
grant execute on function public.scheine_ohne_buchung(date, integer, integer) to authenticated;
