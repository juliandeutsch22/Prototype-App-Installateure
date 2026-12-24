/*
  DIE ZAHL AM REITER „EINGANG“ (V11, 24.12.2026).

  Seit der Eingang ein Reiter der Aufträge ist, sieht man ihn erst, wenn man
  dort hingeht. Die Zahl sagt schon in der Leiste, dass etwas wartet — aus
  derselben einen Abfrage wie die übrigen (`offene_posten`).

  GEZÄHLT WIRD NUR FÜR JENE, DIE DARAUF ANTWORTEN KÖNNEN: dieselben Rollen wie
  in der Regel `auftragseingaenge_aendern`. Führt der Betrieb keinen
  Auftragseingang, fehlt der Reiter und mit ihm die Zahl — wie bei den übrigen
  Zahlen entscheidet das die Navigation. Eine neue Spalte ändert den
  Rückgabetyp, deshalb wird die Funktion neu angelegt; die vier Zahlen davor
  sind wortgleich.
*/
drop function public.offene_posten(date);

create function public.offene_posten(p_heute date default current_date)
  returns table (urlaub bigint, anforderungen bigint, mahnungen bigint, nachrichten bigint, eingaenge bigint)
  language sql stable
  set search_path = ''
as $$
  select
    case when app.darf_urlaub_entscheiden(app.betrieb())
      then (select count(*) from public.vacations v
             where v.company_id = app.betrieb()
               and v.status = 'Beantragt'
               and (v.user_id is distinct from auth.uid()
                    or not app.entscheidet_jemand_anderer(v.company_id, v.user_id)))
      else 0::bigint end,

    case when app.hat_rolle(array['Verwaltung']) or app.ist_fuehrung()
      then (select count(*) from public.material_orders m
             where m.company_id = app.betrieb()
               and m.status = 'Offen')
      else 0::bigint end,

    case when app.ist_buch_oder_spitze()
      then (select count(*) from public.invoices i
             where i.company_id = app.betrieb()
               -- Wortgleich zum Teilindex `invoices_offen`; steht hier etwas
               -- anderes, greift er nicht mehr.
               and i.payment_status in ('Offen', 'Überfällig', 'Teilbezahlt')
               and i.total_brutto - i.bezahlt_betrag > 0
               and app.mahnung_faellig(i.payment_status, app.mahnbar_ab(i, p_heute), i.mahnstufe,
                                       i.gemahnt_am, i.mahnfrist, p_heute))
      else 0::bigint end,

    public.nachrichten_ungelesen(),

    case when app.hat_rolle(array['Verwaltung', 'Buchhaltung']) or app.ist_fuehrung()
      then (select count(*) from public.auftragseingaenge e
             where e.company_id = app.betrieb()
               and e.stand = 'offen')
      else 0::bigint end
$$;

revoke all on function public.offene_posten(date) from public, anon;
grant execute on function public.offene_posten(date) to authenticated, service_role;

notify pgrst, 'reload schema';
