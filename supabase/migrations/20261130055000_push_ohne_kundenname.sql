/*
  KEIN KUNDENNAME AM SPERRBILDSCHIRM (Durchsicht 23.11.2026, Kanzlei-
  Recherche K-6, Grenze 28; Entscheidung des Auftraggebers vom 29.11.2026).

  Die Meldung „Dein Einsatzplan hat sich geändert“ nannte den Kundennamen —
  auf einem gesperrten Telefon für jeden lesbar. Die Notfall-Meldung nennt
  bewusst nur Nummer und Ort (Grenze 28). K-6 empfiehlt (Art. 5 Abs 1 lit c,
  Art. 25 DSGVO: datenschutzfreundliche Voreinstellung): Vorgabe ohne
  Kundenname — Uhrzeit, Baustellennummer, Ort ohne Straße —, und eine
  Einstellung je Betrieb „Kundennamen in Push-Meldungen zeigen“ (Vorgabe aus).

  `push_einsatz` gibt dafür zusätzlich `kundenname` (die Einstellung) und je
  Einsatz bzw. Termin `ort` (aus der Adresse der Baustelle: der Teil nach dem
  letzten Komma, ohne Postleitzahl; ohne Komma kein Ort — sonst stünde die
  Straße da) und beim Termin `nr`. Die Felder von vorher bleiben, damit eine
  Edge Function von vorher weiter arbeitet (Regel 14); sie zeigt den Namen
  bis zu ihrer Auslieferung wie bisher.

  ALTDATEN: jeder Betrieb steht danach auf „aus“ — das ist die Empfehlung.
  Funktionstext vom Endstand (`pg_get_functiondef`), nur ergänzt.
*/

alter table public.companies
  add column if not exists push_kundenname boolean not null default false;

comment on column public.companies.push_kundenname is
  'K-6: Kundennamen in der Einsatzplan-Meldung zeigen (steht dann auch auf dem gesperrten Bildschirm). Vorgabe aus.';

create or replace function app.ort_aus_adresse(p_adresse text)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select case when position(',' in coalesce(p_adresse, '')) = 0 then null
    else nullif(btrim(regexp_replace(substring(p_adresse from '[^,]*$'), '^\s*(A-|AT-)?\d{4,5}\s+', '')), '')
  end
$function$;

revoke all on function app.ort_aus_adresse(text) from public, anon;

create or replace function public.push_einsatz(p_user uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  with h as (select (now() at time zone 'Europe/Vienna')::date as heute),
  tage as (
    select a.date, a.project_number, a.zeit_von, coalesce(nullif(btrim(pr.customer_name), ''), a.project_number) as kunde,
           app.ort_aus_adresse(pr.address) as ort
      from h
      join public.assignments a on a.user_id = p_user and a.date between h.heute and h.heute + 1
      left join public.projects pr on pr.company_id = a.company_id and pr.project_number = a.project_number
  ),
  termine as (
    select t.datum, t.art, t.zeit_von,
           coalesce(nullif(btrim(t.ort_name), ''), nullif(btrim(pr.customer_name), ''), t.project_number, '') as wo,
           coalesce(t.project_number, '') as nr,
           coalesce(nullif(btrim(t.ort_name), ''), app.ort_aus_adresse(pr.address)) as ort
      from h
      join public.termine t on p_user = any (t.teilnehmer) and t.datum between h.heute and h.heute + 1
      left join public.projects pr on pr.company_id = t.company_id and pr.project_number = t.project_number
  )
  select jsonb_build_object(
    'uid', p_user,
    'kundenname', coalesce((select c.push_kundenname from public.users u join public.companies c on c.id = u.company_id
                             where u.id = p_user), false),
    'heute', coalesce((select jsonb_agg(jsonb_build_object('nr', t.project_number, 'kunde', t.kunde, 'ort', t.ort, 'von', to_char(t.zeit_von, 'HH24:MI'))
                                 order by t.zeit_von nulls first, t.kunde)
                         from tage t, h where t.date = h.heute), '[]'::jsonb),
    'morgen', coalesce((select jsonb_agg(jsonb_build_object('nr', t.project_number, 'kunde', t.kunde, 'ort', t.ort, 'von', to_char(t.zeit_von, 'HH24:MI'))
                                  order by t.zeit_von nulls first, t.kunde)
                          from tage t, h where t.date = h.heute + 1), '[]'::jsonb),
    'termine_heute', coalesce((select jsonb_agg(jsonb_build_object('art', x.art, 'wo', x.wo, 'nr', x.nr, 'ort', x.ort, 'von', to_char(x.zeit_von, 'HH24:MI'))
                                        order by x.zeit_von nulls first, x.art)
                                 from termine x, h where x.datum = h.heute), '[]'::jsonb),
    'termine_morgen', coalesce((select jsonb_agg(jsonb_build_object('art', x.art, 'wo', x.wo, 'nr', x.nr, 'ort', x.ort, 'von', to_char(x.zeit_von, 'HH24:MI'))
                                         order by x.zeit_von nulls first, x.art)
                                  from termine x, h where x.datum = h.heute + 1), '[]'::jsonb))
$function$;
