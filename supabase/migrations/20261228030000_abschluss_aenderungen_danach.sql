-- ═══════════════════════════════════════════════════════════════════════
-- WAS SICH NACH DEM MONATSABSCHLUSS NOCH GEÄNDERT HAT (N-Z-3, Paket 21).
--
-- Eintritt, Austritt und Saldo-Start sind bewusste Berichtigungen des Büros
-- und bleiben auch nach dem Abschluss möglich. Trifft eine davon einen
-- abgeschlossenen Monat, ändert sich sein Soll (nachgestellt: Oktober
-- 168 → 96 Std. nach einem Austritt am 16.10.) — und am Abschluss stand
-- nichts davon. Die Lohnverrechnung hatte dann eine andere Zahl als die App.
--
-- AUS DEM ÄNDERUNGSJOURNAL GELESEN, KEINE EIGENE AUFZEICHNUNG: dort steht
-- jede dieser Änderungen schon mit altem und neuem Wert, Name und Zeit. Eine
-- zweite Tabelle hätte dieselben Personendaten noch einmal, müsste in
-- Auskunft und Löschung mit — und wüsste nichts von dem, was vor dieser
-- Migration geändert wurde. In `zeit_monatsabschluesse` gehört es auch
-- nicht: die Tabelle liest jeder im Betrieb, ein Austritt geht nur das Büro
-- an, und der jüngste Eintrag dort IST der Stand des Monats.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.zeit_abschluss_aenderungen(p_monat date)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  betrieb text := app.betrieb();
  m_von date := date_trunc('month', p_monat)::date;
  m_bis date := (date_trunc('month', p_monat) + interval '1 month')::date - 1;
  seit timestamptz;
begin
  if betrieb is null or auth.uid() is null or app.angemeldet() is not true
     or app.betriebsmitglied(betrieb) is not true then
    raise exception 'Keine Anmeldung' using errcode = '42501';
  end if;
  if app.hat_rolle(array['Buchhaltung', 'Geschäftsführung', 'Administrator']) is not true then
    raise exception 'Das sehen Buchhaltung, Geschäftsführung und Administration' using errcode = '42501';
  end if;
  if m_von is null then
    raise exception 'Bitte den Monat angeben' using errcode = '22023';
  end if;
  -- Ein offener Monat hat keinen Stand, von dem etwas abweichen könnte.
  if app.monat_abgeschlossen(betrieb, m_von) is not true then
    return '[]'::jsonb;
  end if;
  -- Wieder geöffnet und erneut abgeschlossen: dann gilt der neue Stand.
  select max(m.am) into seit from public.zeit_monatsabschluesse m
   where m.company_id = betrieb and m.monat = m_von and m.aktion = 'abgeschlossen';

  return coalesce((
    select jsonb_agg(jsonb_build_object('userId', x.user_id, 'name', x.name, 'feld', x.feld,
                                        'alt', x.alt, 'neu', x.neu, 'am', x.am, 'von', x.wer) order by x.am, x.name, x.feld)
      from (
        select j.objekt_id as user_id, coalesce(u.name, j.bezeichnung) as name, f.feld,
               w.alt, w.neu, j.am, j.von_name as wer
          from public.aenderungsjournal j
          left join public.users u on u.id = j.objekt_id
          cross join (values ('eintritt'), ('app_start_date'), ('austritt')) f(feld)
          cross join lateral (select nullif(j.aenderungen -> f.feld ->> 'alt', '')::date as alt,
                                     nullif(j.aenderungen -> f.feld ->> 'neu', '')::date as neu) w
         where j.company_id = betrieb and j.objektart = 'benutzer' and j.art = 'geaendert' and j.am > seit
           and j.aenderungen ? f.feld
           /*
             NUR WAS DIESEN MONAT TRIFFT: betroffen sind die Tage zwischen
             altem und neuem Wert. Ein leerer Beginn heißt „schon immer“, ein
             leerer Austritt „ohne Ende“. Ein Austritt im Dezember geht den
             abgeschlossenen Oktober nichts an.
           */
           and case when f.feld = 'austritt'
                 then daterange(least(w.alt, w.neu) + 1, case when w.alt is null or w.neu is null then null else greatest(w.alt, w.neu) + 1 end, '[)')
                 else daterange(case when w.alt is null or w.neu is null then null else least(w.alt, w.neu) end, greatest(w.alt, w.neu), '[)')
               end && daterange(m_von, m_bis, '[]')
        union all
        -- Erst danach angelegt, mit einem Beginn im Monat oder davor: im abgeschlossenen Monat steht jemand mehr.
        select u.id, u.name, 'angelegt', null, u.app_start_date, u.created_at, null
          from public.users u
         where u.company_id = betrieb and u.created_at > seit and u.app_start_date <= m_bis
           and (u.austritt is null or u.austritt >= m_von)
      ) x), '[]'::jsonb);
end;
$$;
revoke all on function public.zeit_abschluss_aenderungen(date) from public, anon;
grant execute on function public.zeit_abschluss_aenderungen(date) to authenticated;
comment on function public.zeit_abschluss_aenderungen(date) is
  'Liest aus dem Änderungsjournal, welche Änderungen an Eintritt, Austritt und Saldo-Start einen abgeschlossenen Monat nach dem Abschluss getroffen haben (N-Z-3).';
