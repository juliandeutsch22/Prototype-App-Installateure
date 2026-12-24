/*
  WELCHE TAGE EINES URLAUBS IN WELCHES URLAUBSJAHR FALLEN (Prüfung
  24.12.2026, Fund 4).

  Am Antrag steht nur die Summe der gebuchten Tage. Verteilt wurde sie nach
  dem Kalender — falsch, sobald beim Genehmigen Tage übersprungen wurden, weil
  dort schon etwas gebucht war: die im Dezember gebuchten zählten zum neuen
  Jahr. Welche es sind, steht im Zeitkonto, und das darf, wer über Urlaub
  entscheidet, nicht lesen (Krankenstände, Art. 9 DSGVO). Deshalb gibt diese
  Funktion je Urlaub und Abschnitt nur den ersten Tag und die SUMME heraus —
  an dieselben Personen, die den Antrag selbst lesen (`vacations_lesen`).

  ABSCHNITT wie `urlaubsAbschnitt` in src/lib/time.ts: das Urlaubsjahr, bei
  einem vereinbarten Verfallstag dazu davor oder danach. Zeilen gibt es nur
  für Urlaube, die über eine solche Grenze reichen.
*/
create or replace function public.urlaub_teile(p_user uuid)
 returns table(vacation_id uuid, von date, tage numeric)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  with betrieb as (
    select c.id, c.urlaub_jahresbeginn as beginn,
           case when c.urlaub_uebertrag = 'stichtag' then c.urlaub_stichtag end as stichtag
      from public.companies c
     where c.id = (select app.lesebetrieb())
       and (p_user = (select auth.uid())
            or (select app.ist_fuehrung())
            or (select app.ist_buch_oder_spitze())
            or app.darf_urlaub_entscheiden(c.id))
  ),
  urlaube as (
    select v.id, b.id as company_id, b.beginn, b.stichtag, v.von, v.bis
      from betrieb b
      join public.vacations v on v.company_id = b.id and v.user_id = p_user
     where v.status = 'Genehmigt' and v.art = 'Urlaub'
  ),
  tage as (
    select u.id, u.company_id, t.tag, t.zaehlt,
           extract(year from t.tag)::integer
             - case when to_char(t.tag, 'MM-DD') >= u.beginn then 0 else 1 end as jahr,
           -- Vor oder nach dem Verfallstag, gezählt ab dem Beginn des Urlaubsjahrs.
           coalesce((case when to_char(t.tag, 'MM-DD') >= u.beginn then '0' else '1' end || to_char(t.tag, 'MM-DD'))
                    > (case when u.stichtag >= u.beginn then '0' else '1' end || u.stichtag), false) as danach
      from urlaube u
      cross join lateral (
        select u.von as tag, false as zaehlt
        union all
        select u.bis, false
        union all
        select e.date, true from public.time_entries e
         where e.vacation_id = u.id and e.company_id = u.company_id and e.status = 'Urlaub') t
  )
  select t.id, min(t.tag) filter (where t.zaehlt), sum(app.tagesanteil(t.company_id, t.tag)) filter (where t.zaehlt)
    from tage t
   where t.id in (select g.id from tage g group by g.id having count(distinct (g.jahr, g.danach)) > 1)
   group by t.id, t.jahr, t.danach
  having bool_or(t.zaehlt)
   order by 1, 2
$function$;

revoke all on function public.urlaub_teile(uuid) from public, anon;
grant execute on function public.urlaub_teile(uuid) to authenticated;
