-- ═══════════════════════════════════════════════════════════════════════
-- WAS VOR DEM MONATSABSCHLUSS NOCH OFFEN IST (Z-7, D4-C4, Paket 21).
--
-- „Monat abschließen“ zeigte einen festen Text und prüfte nichts. Ein
-- offener Antrag auf Urlaub oder Zeitausgleich mit Tagen im Monat ließ sich
-- danach nicht mehr genehmigen (das Genehmigen legt Buchungen an), ein
-- beendeter Arbeitstag nicht mehr buchen — beides fiel erst später auf und
-- kostete ein Öffnen mit Grund.
--
-- Diese Funktion LIEST nur. Je Person eine Zahl, kein Anlass: warum jemand
-- eine Freistellung beantragt hat, gehört nicht in eine Prüfliste.
--
-- NICHT HIER: „Tage ohne Buchung“ und die Arbeitszeitgrenzen. Beide rechnet
-- die Mitarbeiterübersicht schon aus ihren geladenen Daten; in SQL wäre es
-- ein zweiter Rechenweg, der eines Tages etwas anderes sagt.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.zeit_monat_stand(p_monat date)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  betrieb text := app.betrieb();
  m_von date := date_trunc('month', p_monat)::date;
  m_bis date := (date_trunc('month', p_monat) + interval '1 month')::date - 1;
begin
  if betrieb is null or auth.uid() is null or app.angemeldet() is not true
     or app.betriebsmitglied(betrieb) is not true then
    raise exception 'Keine Anmeldung' using errcode = '42501';
  end if;
  if app.hat_rolle(array['Buchhaltung', 'Geschäftsführung', 'Administrator']) is not true then
    raise exception 'Einen Monat schließen Buchhaltung, Geschäftsführung oder Administration ab' using errcode = '42501';
  end if;
  if m_von is null then
    raise exception 'Bitte den Monat angeben' using errcode = '22023';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object('art', o.art, 'userId', o.user_id, 'name', o.name, 'anzahl', o.anzahl)
                     order by o.art, o.name, o.user_id)
      from (
        select x.art, x.user_id, count(*) as anzahl,
               coalesce((select u.name from public.users u where u.id = x.user_id), 'Ausgeschiedene Person') as name
          from (
            select 'korrektur' as art, z.user_id
              from public.zeitkorrekturen z
             where z.company_id = betrieb and z.stand = 'offen' and z.datum between m_von and m_bis
            union all
            select case v.art when 'Zeitausgleich' then 'zeitausgleich' else 'urlaub' end, v.user_id
              from public.vacations v
             where v.company_id = betrieb and v.status = 'Beantragt' and v.von <= m_bis and v.bis >= m_von
            union all
            select 'freistellung', f.user_id
              from public.freistellungen f
             where f.company_id = betrieb and f.status = 'Beantragt' and f.von <= m_bis and f.bis >= m_von
            union all
            -- Auch ein vergessenes „Stopp“: der Tag ist gearbeitet und nicht gebucht. Gezählt je Arbeitstag, nicht je Abschnitt.
            select 'arbeitstag', s.user_id
              from public.zeitsitzungen s
             where s.company_id = betrieb and s.stand <> 'verworfen' and not s.abgeschlossen
               and exists (
                 select 1 from jsonb_array_elements(s.segmente) g
                  where g ->> 'art' = 'arbeit' and not g ? 'buchung' and not g ? 'verworfen_grund'
                    and ((g ->> 'von')::timestamptz at time zone 'Europe/Vienna')::date between m_von and m_bis)
          ) x
         group by x.art, x.user_id
      ) o), '[]'::jsonb);
end;
$$;
revoke all on function public.zeit_monat_stand(date) from public, anon;
grant execute on function public.zeit_monat_stand(date) to authenticated;
comment on function public.zeit_monat_stand(date) is
  'Liest, was vor dem Monatsabschluss offen ist: Anträge und nicht gebuchte Arbeitstage je Person, ohne Anlass (Z-7).';
