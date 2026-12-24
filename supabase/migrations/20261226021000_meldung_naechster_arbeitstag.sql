/*
  WER AM FREITAG FÜR MONTAG UMGEPLANT WIRD, ERFÄHRT ES (Durchsicht
  23.11.2026, P-7; Grenze 20).

  WAS FEHLTE. Die Meldung „Dein Einsatzplan hat sich geändert“ (E85) galt
  für heute und morgen. Die nächste Woche plant das Büro am Freitag: der
  Montag war da weder heute noch morgen, und am Sonntag ändert sich nichts
  mehr — die Meldung kam nie.

  WAS JETZT GILT. Die Meldung reicht von heute bis zum nächsten Arbeitstag
  der Person laut Arbeitszeit (`app.naechster_regeltag`), mindestens bis
  morgen, samt den Tagen dazwischen. Ein Notdienst am Samstag meldet sich
  also am Freitag — und verdeckt den Montag nicht: endete die Reichweite beim
  Samstag, erführe gerade der Monteur mit Notdienst seinen Montag nicht. Der
  Endpunkt hängt darum an der Arbeitszeit, nicht am Plan; so vergleicht der
  Prüfwert vorher und nachher immer dieselben Tage.

  WAS GLEICH BLEIBT: zwei Minuten Ruhe, eine Meldung, nichts bei
  unverändertem Plan, nichts über den eigenen Eintrag, abschaltbar, nichts
  für spätere Tage.

  DAS EREIGNIS WIRD NUR ERGÄNZT (`stand`, `weitere`): Datenbank und Edge
  Function werden getrennt ausgeliefert. Die Fassung von vorher liest
  `heute`/`morgen`/`termine_…` unverändert weiter und lässt die weiteren Tage
  bis zu ihrer Auslieferung weg.

  Ein Prüfwert, der vor dieser Fassung gemerkt wurde, weicht vor einem
  Wochenende einmal ab — dann kommt eine Meldung mehr, nicht eine weniger.

  DAZU K-6: BEIM TERMIN STAND DER KUNDENNAME ALS ORT. `termine.ort_name` ist
  der Name des Kunden oder der Baustelle (`app.termin_pruefen` füllt ihn aus
  `customers.name` bzw. `projects.customer_name`), die Anschrift steht in
  `ort_adresse`. Die Meldung zeigte ihn auch bei ausgeschalteten
  Kundennamen: „Besichtigung 08:00 in Familie Huber“. Der Ort kommt jetzt aus
  der Anschrift.

  Funktionstexte vom Endstand (`pg_get_functiondef`), nur ergänzt.
*/

/*
  DER ORT OHNE STRASSE. Bisher der Teil nach dem letzten Komma — bei „8010
  Graz, Hauptstraße 12“ war das die Straße. Jetzt zählt zuerst der Teil mit
  Postleitzahl; ein Teil, in dem danach noch eine Ziffer steht, ist
  vermutlich eine Hausnummer und wird nicht gezeigt. Lieber kein Ort als eine
  Anschrift auf dem gesperrten Bildschirm.
*/
create or replace function app.ort_aus_adresse(p_adresse text)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select case when o.ort ~ '\d' then null else nullif(o.ort, '') end
    from (select coalesce(
            (select btrim(regexp_replace(s.teil, '^\s*([A-Z]{1,3}-)?\d{4,5}\s+', ''))
               from regexp_split_to_table(coalesce(p_adresse, ''), '[,\n]') with ordinality s(teil, nr)
              where s.teil ~ '^\s*([A-Z]{1,3}-)?\d{4,5}\s+\S'
              order by s.nr limit 1),
            case when position(',' in coalesce(p_adresse, '')) > 0 then btrim(substring(p_adresse from '[^,]*$')) end) as ort) o
$function$;

/* Der Plan einer Person von heute bis zum nächsten Arbeitstag, als Prüfwert — gleich heißt: nichts geändert. */
create or replace function app.einsatz_planstand(p_user uuid, p_heute date)
 returns text
 language sql
 stable security definer
 set search_path to ''
as $function$
  with f as (select coalesce(app.naechster_regeltag(p_user, p_heute), p_heute + 1) as bis)
  select md5(
    coalesce((select string_agg(
               a.date::text || '|' || a.project_number || '|' || coalesce(a.zeit_von::text, '') || '|'
                 || coalesce(a.zeit_bis::text, '') || '|' || coalesce(a.comment, '') || '|' || a.as_helper::text,
               ';' order by a.date, a.project_number, a.zeit_von nulls first)
                from public.assignments a, f
               where a.user_id = p_user and a.date between p_heute and f.bis), '')
    || '#' ||
    coalesce((select string_agg(
               t.datum::text || '|' || t.art || '|' || coalesce(t.zeit_von::text, '') || '|' || coalesce(t.zeit_bis::text, '')
                 || '|' || coalesce(t.project_number, '') || '|' || coalesce(t.ort_name, ''),
               ';' order by t.datum, t.zeit_von nulls first, t.id)
                from public.termine t, f
               where p_user = any (t.teilnehmer) and t.datum between p_heute and f.bis), ''))
$function$;

create or replace function app.einsatz_aenderung_merken()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  heute date := (now() at time zone 'Europe/Vienna')::date;
  wer uuid;
  tag date;
begin
  for wer, tag in
    select x.u, x.d from (values
      (case when tg_op <> 'INSERT' then old.user_id end, case when tg_op <> 'INSERT' then old.date end),
      (case when tg_op <> 'DELETE' then new.user_id end, case when tg_op <> 'DELETE' then new.date end)
    ) as x(u, d)
    where x.u is not null
  loop
    continue when tag < heute;
    -- Wer sich selbst einträgt, weiß es schon.
    continue when wer = auth.uid();
    -- Weiter als morgen: nur bis zum nächsten Arbeitstag der Person (P-7).
    if tag > heute + 1 then
      /*
        ERST DAS BILLIGE: `naechster_regeltag` rechnet rund 3 ms, und
        „Auch an den folgenden Tagen“ legt bis zu einem Jahr auf einmal an.
        Weiter als 100 Tage sucht sie nie; wer keine Meldungen will, bekommt keine.
      */
      continue when tag > heute + 100;
      continue when not exists (select 1 from public.user_prefs p where p.user_id = wer and p.notify_einsaetze);
      continue when tag > coalesce(app.naechster_regeltag(wer, heute), heute + 1);
    end if;
    update public.user_prefs p
       set einsatz_meldung_vorher = app.einsatz_planstand(wer, heute),
           einsatz_meldung_ab = now()
     where p.user_id = wer and p.notify_einsaetze and p.einsatz_meldung_ab is null;
    -- Schon wartend: nur die Ruhe verlängern, der Stand von vorher bleibt.
    update public.user_prefs p
       set einsatz_meldung_ab = now()
     where p.user_id = wer and p.notify_einsaetze and p.einsatz_meldung_ab is not null
       and p.einsatz_meldung_ab < now();
  end loop;
  return coalesce(new, old);
end;
$function$;

create or replace function app.termin_aenderung_merken()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  heute date := (now() at time zone 'Europe/Vienna')::date;
  wer uuid;
  tag date;
begin
  for wer, tag in
    -- Je Person der frühere der beiden Tage: liegt er in Reichweite, genügt das; vergangene zählen nicht.
    select x.u, min(x.d) from (
      select unnest(old.teilnehmer) as u, old.datum as d where tg_op <> 'INSERT'
      union all
      select unnest(new.teilnehmer), new.datum where tg_op <> 'DELETE'
    ) x
    where x.d >= heute and x.u is not null
    group by x.u
  loop
    continue when wer = auth.uid();
    if tag > heute + 1 then
      /*
        ERST DAS BILLIGE: `naechster_regeltag` rechnet rund 3 ms, und
        „Auch an den folgenden Tagen“ legt bis zu einem Jahr auf einmal an.
        Weiter als 100 Tage sucht sie nie; wer keine Meldungen will, bekommt keine.
      */
      continue when tag > heute + 100;
      continue when not exists (select 1 from public.user_prefs p where p.user_id = wer and p.notify_einsaetze);
      continue when tag > coalesce(app.naechster_regeltag(wer, heute), heute + 1);
    end if;
    update public.user_prefs p
       set einsatz_meldung_vorher = app.einsatz_planstand(wer, heute),
           einsatz_meldung_ab = now()
     where p.user_id = wer and p.notify_einsaetze and p.einsatz_meldung_ab is null;
    update public.user_prefs p
       set einsatz_meldung_ab = now()
     where p.user_id = wer and p.notify_einsaetze and p.einsatz_meldung_ab is not null
       and p.einsatz_meldung_ab < now();
  end loop;
  return coalesce(new, old);
end;
$function$;

/*
  DER PLAN FÜR DIE MELDUNG, MIT DEM TAG ALS EINGABE — so lässt sich ein
  Freitag vor einem Feiertag prüfen, ohne auf ihn zu warten. `push_einsatz`
  reicht den heutigen Tag in Wien hinein.

  `weitere`: die Tage nach morgen bis zum nächsten Arbeitstag — die mit einem
  Einsatz oder Termin, dazu der Arbeitstag selbst auch leer („Montag: kein
  Einsatz“: auch ein weggefallener Einsatz gehört in die Meldung).
*/
create or replace function app.einsatz_plan(p_user uuid, p_heute date)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  with h as (select p_heute as heute, coalesce(app.naechster_regeltag(p_user, p_heute), p_heute + 1) as bis),
  tage as (
    select a.date, a.project_number, a.zeit_von, coalesce(nullif(btrim(pr.customer_name), ''), a.project_number) as kunde,
           app.ort_aus_adresse(pr.address) as ort
      from h
      join public.assignments a on a.user_id = p_user and a.date between h.heute and h.bis
      left join public.projects pr on pr.company_id = a.company_id and pr.project_number = a.project_number
  ),
  termine as (
    select t.datum, t.art, t.zeit_von,
           coalesce(nullif(btrim(t.ort_name), ''), nullif(btrim(pr.customer_name), ''), t.project_number, '') as wo,
           coalesce(t.project_number, '') as nr,
           app.ort_aus_adresse(coalesce(nullif(btrim(t.ort_adresse), ''), pr.address)) as ort
      from h
      join public.termine t on p_user = any (t.teilnehmer) and t.datum between h.heute and h.bis
      left join public.projects pr on pr.company_id = t.company_id and pr.project_number = t.project_number
  ),
  einsaetze_je_tag as (
    select t.date as tag, jsonb_agg(jsonb_build_object('nr', t.project_number, 'kunde', t.kunde, 'ort', t.ort, 'von', to_char(t.zeit_von, 'HH24:MI'))
                                    order by t.zeit_von nulls first, t.kunde) as liste
      from tage t group by t.date
  ),
  termine_je_tag as (
    select x.datum as tag, jsonb_agg(jsonb_build_object('art', x.art, 'wo', x.wo, 'nr', x.nr, 'ort', x.ort, 'von', to_char(x.zeit_von, 'HH24:MI'))
                                     order by x.zeit_von nulls first, x.art) as liste
      from termine x group by x.datum
  ),
  weitere as (
    select e.tag from einsaetze_je_tag e
    union
    select t.tag from termine_je_tag t
    union
    select h.bis from h
  )
  select jsonb_build_object(
    'uid', p_user,
    'kundenname', coalesce((select c.push_kundenname from public.users u join public.companies c on c.id = u.company_id
                             where u.id = p_user), false),
    'heute', coalesce((select e.liste from einsaetze_je_tag e, h where e.tag = h.heute), '[]'::jsonb),
    'morgen', coalesce((select e.liste from einsaetze_je_tag e, h where e.tag = h.heute + 1), '[]'::jsonb),
    'termine_heute', coalesce((select t.liste from termine_je_tag t, h where t.tag = h.heute), '[]'::jsonb),
    'termine_morgen', coalesce((select t.liste from termine_je_tag t, h where t.tag = h.heute + 1), '[]'::jsonb),
    'stand', (select h.heute from h),
    'weitere', coalesce((
      select jsonb_agg(jsonb_build_object('datum', w.tag, 'einsaetze', coalesce(e.liste, '[]'::jsonb),
                                          'termine', coalesce(t.liste, '[]'::jsonb)) order by w.tag)
        from h
        join weitere w on w.tag > h.heute + 1
        left join einsaetze_je_tag e on e.tag = w.tag
        left join termine_je_tag t on t.tag = w.tag), '[]'::jsonb))
$function$;

revoke all on function app.einsatz_plan(uuid, date) from public, anon, authenticated;

create or replace function public.push_einsatz(p_user uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select app.einsatz_plan(p_user, (now() at time zone 'Europe/Vienna')::date)
$function$;

comment on column public.user_prefs.notify_einsaetze is
  'Push bei geändertem Einsatz oder Termin von heute bis zum nächsten Arbeitstag der Person (E85, P-7).';
comment on column public.user_prefs.einsatz_meldung_vorher is
  'Prüfwert des Plans (heute bis nächster Arbeitstag) vor der ersten wartenden Änderung (E85, P-7).';
