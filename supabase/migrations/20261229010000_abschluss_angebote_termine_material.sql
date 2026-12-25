/*
  DER ABSCHLUSS KENNT ANGEBOTE UND TERMINE (A-6, P-12, Paket 22) UND NENNT
  MATERIAL NACH DER SCHLUSSRECHNUNG.

  Eine Baustelle ließ sich abschließen, während ein Nachtrag beim Kunden lag:
  nahm der Kunde ihn danach an, war sie wieder „Aktiv“, ohne dass es jemand
  angestoßen hatte. Ebenso blieb ein Termin (Abnahme) im Plan der Teilnehmer
  stehen, ohne dass der Abschluss ihn nannte. Und auf einer Pauschalbaustelle
  nannte der Abschluss nach der Schlussrechnung Scheine und Stunden, nicht aber
  Material.

  NEU
  - `offene_angebote`: Entwürfe und versendete Angebote dieser Baustelle, je
    Zahl, mit offenem Annahme-Link; bei genau einem dessen Kennung und Nummer
    für den Weg dorthin. `null`, wenn die Rolle Angebote nicht liest.
  - `kommende_termine`, `naechster_termin`: Termine ab heute.
  - `nach_schlussrechnung.material`: Ausgaben (keine Rückgaben), die nach dem
    Leistungsende oder der Ausstellung dazukamen und auf keiner Rechnung
    stehen; wie alles Material nur für Buchhaltung und Spitze, sonst `null`.

  Nichts davon hält den Abschluss auf.

  Rumpf aus dem Endstand (`20261130014000`, Regel 13). Gleich bleiben alle
  bisherigen Schlüssel und Zahlen, `null` ohne Einblick und das Anhalten bei
  kommenden Einsätzen; eine ältere App überliest die neuen Schlüssel.
*/
create or replace function app.baustelle_abschluss_zaehlen(p projects)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  heute date := (now() at time zone 'Europe/Vienna')::date;
  spitze boolean := coalesce((select app.ist_buch_oder_spitze()), false);
  rechnungen_sichtbar boolean := spitze or coalesce((select auth.uid()) = any(p.project_managers), false);
  nr text := lower(regexp_replace(btrim(coalesce(p.project_number, '')), '^pr-', '', 'i'));
  unterschrieben uuid[];
  schluss_am timestamptz;
  schluss_bis date;
  pauschal_verrechnet boolean := false;
  material bigint;
  material_danach bigint;
  entwuerfe uuid[];
  versendet uuid[];
begin
  select coalesce(array_agg(w.id), '{}') into unterschrieben
    from public.work_sheets w
   where w.project_id = p.id and w.status = 'Unterschrieben';

  /*
    PAUSCHALE VERRECHNET — dieselbe Bedingung wie Regel 2 des Kerns: Pauschal-
    oder Einheitspreisbaustelle, eine gültige Rechnung unter ihrer Nummer, die
    weder Anzahlung noch Teilrechnung ist. Die jüngste ist die Grenze für
    „nach der Schlussrechnung dazugekommen“.
  */
  if p.billing_mode in ('Pauschal', 'Einheitspreis') and nr <> '' then
    select i.created_at, coalesce(i.leistung_bis, i.invoice_date) into schluss_am, schluss_bis
      from public.invoices i
     where i.company_id = p.company_id
       and i.payment_status is distinct from 'Storniert'
       and coalesce(i.art, 'einzel') not in ('anzahlung', 'teil')
       and lower(regexp_replace(btrim(coalesce(i.project_number, '')), '^pr-', '', 'i')) = nr
     order by i.created_at desc, i.id desc
     limit 1;
    pauschal_verrechnet := schluss_am is not null;
  end if;

  if spitze then
    material := case when pauschal_verrechnet then 0 else (
      select count(*) from app.ausgegebenes_material_kern(p.company_id, p.project_number)) end;
  end if;

  /*
    MATERIAL NACH DER SCHLUSSRECHNUNG: derselbe Kern wie „nicht verrechnet“, er
    lässt weg, was eine Rechnung trägt. Der Kern nennt nur den Tag; für den Tag
    der Rechnung selbst entscheidet bei Anforderungen die Uhrzeit.
  */
  if spitze and pauschal_verrechnet then
    select count(*) into material_danach
      from app.ausgegebenes_material_kern(p.company_id, p.project_number) k
      left join public.material_orders o on k.art = 'anforderung' and o.id::text = k.beleg_id
     where k.menge > 0
       and (k.datum > schluss_bis
            or k.datum > (schluss_am at time zone 'Europe/Vienna')::date
            or o.erledigt_am > schluss_am);
  end if;

  if coalesce((select app.ist_fuehrung()), false) or spitze then
    select coalesce(array_agg(q.id) filter (where q.status = 'Entwurf'), '{}'),
           coalesce(array_agg(q.id) filter (where q.status = 'Versendet'), '{}')
      into entwuerfe, versendet
      from public.quotes q
     where q.company_id = p.company_id and q.project_id = p.id and q.status in ('Entwurf', 'Versendet');
  end if;

  return jsonb_build_object(
    'status', p.status,
    'kommende_einsaetze', (select count(*) from public.assignments a where a.project_id = p.id and a.date >= heute),
    'naechster_einsatz', (select min(a.date) from public.assignments a where a.project_id = p.id and a.date >= heute),
    'kommende_termine', (select count(*) from public.termine t where t.project_id = p.id and t.datum >= heute),
    'naechster_termin', (select min(t.datum) from public.termine t where t.project_id = p.id and t.datum >= heute),
    'offene_angebote', case when entwuerfe is not null then jsonb_build_object(
       'entwuerfe', cardinality(entwuerfe),
       'versendet', cardinality(versendet),
       -- Über einen offenen Link nimmt der Kunde an, ohne dass das Büro es anstößt.
       'link_offen', (select count(distinct l.quote_id)
                        from public.angebot_links l join public.quotes q on q.id = l.quote_id
                       where l.quote_id = any (versendet) and app.angebot_link_zustand(l, q) = 'offen'),
       'eines', case when cardinality(entwuerfe) + cardinality(versendet) = 1 then (
          select jsonb_build_object('id', q.id, 'nummer', q.quote_number)
            from public.quotes q where q.id = any (entwuerfe || versendet)) end) end,
    'schein_entwuerfe', (select count(*) from public.work_sheets w where w.project_id = p.id and w.status = 'Entwurf'),
    'offene_anforderungen', (select count(*) from public.material_orders m
                              where m.project_id = p.id and m.transaction_type = 'order' and m.status <> 'Erledigt'),
    -- Wie die Rechnungsansicht: was der gemeinsame Kern nicht als verrechnet kennt.
    'unverrechnete_scheine', case when rechnungen_sichtbar then (
       select count(*) from unnest(unterschrieben) s(id)
        where s.id not in (select k from app.scheine_verrechnet_kern(p.company_id, unterschrieben) k)) end,
    'unverrechnete_minuten', case when rechnungen_sichtbar then (
       case when pauschal_verrechnet then 0 else (
         select coalesce(sum(app.arbeitsminuten(t.status, t.start_time, t.end_time, t.break_duration, t.hours, t.date)), 0)::integer
           from public.time_entries t
          where t.project_id = p.id and t.status = 'Anwesend' and t.is_billed = false) end) end,
    'unverrechnetes_material', material,
    'offene_rechnungen', case when rechnungen_sichtbar then (
       select count(*) from public.invoices i
        where i.project_id = p.id and i.payment_status in ('Offen', 'Überfällig', 'Teilbezahlt')) end,
    -- E-B2: nach der Schlussrechnung Dazugekommenes — ein Hinweis, keine Sperre.
    'nach_schlussrechnung', case when rechnungen_sichtbar and pauschal_verrechnet then jsonb_build_object(
       'scheine', (
         select count(*) from public.work_sheets w
          where w.project_id = p.id and w.status = 'Unterschrieben'
            and (w.unterschrieben_am > schluss_am or w.datum > schluss_bis)
            and not exists (select 1 from public.invoice_coverage c
                              join public.invoices i on i.id = c.invoice_id
                             where c.art = 'work_sheet' and c.ziel_id = w.id
                               and i.payment_status is distinct from 'Storniert')),
       'minuten', (
         select coalesce(sum(app.arbeitsminuten(t.status, t.start_time, t.end_time, t.break_duration, t.hours, t.date)), 0)::integer
           from public.time_entries t
          where t.project_id = p.id and t.status = 'Anwesend' and t.is_billed = false
            and (t.date > schluss_bis or t.created_at > schluss_am)),
       'material', material_danach) end
  );
end;
$$;

-- Intern wie bisher: nur `baustelle_abschluss_lage` und `baustelle_abschliessen` rufen ihn.
revoke all on function app.baustelle_abschluss_zaehlen(public.projects) from public, anon, authenticated;
