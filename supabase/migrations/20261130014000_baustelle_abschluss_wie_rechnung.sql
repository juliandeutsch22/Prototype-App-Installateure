/*
  DER ABSCHLUSS ZÄHLT „NICHT VERRECHNET“ WIE DIE RECHNUNGSANSICHT (A-1, P-10,
  N-S-2, Entscheidung E-B2 — Durchsicht 23.11.2026).

  `app.baustelle_abschluss_zaehlen` zählte unterschriebene Scheine nur über die
  Abdeckung einer Rechnung und Stunden nur über `is_billed`. Der gemeinsame
  Kern für „nicht verrechnet“ (`app.scheine_verrechnet_kern`: Startseite,
  Rechnungen, Scheinliste) kennt dazu: Ersatzscheine verrechneter Scheine,
  alles auf einer Pauschal-/Einheitspreisbaustelle mit gültiger
  Schlussrechnung (weder Anzahlung noch Teilrechnung) und Scheine ohne
  Material im abgerechneten Zeitraum. Nachgestellt meldete der Abschluss in
  drei Fällen „nicht verrechnet“, wo die Rechnungsansicht nichts offen sah.

  JETZT
  - `unverrechnete_scheine`: unterschriebene Scheine der Baustelle, die der
    Kern nicht als verrechnet meldet (eine Quelle).
  - `unverrechnete_minuten`, `unverrechnetes_material`: 0 auf einer Pauschal-
    oder Einheitspreisbaustelle mit gültiger Schlussrechnung — „Stunden und
    Material danach sind darin enthalten“ sagt die Rechnungsansicht; sonst wie
    bisher.
  - NEU `nach_schlussrechnung` (E-B2): auf einer solchen Baustelle, was NACH
    der jüngsten Schlussrechnung dazukam — unterschriebene Scheine, die keine
    Rechnung trägt, und unverrechnete Stunden, je nach Leistungsende oder
    Ausstellung der Rechnung. Der Abschluss ist die letzte Stelle, an der
    Zusatzarbeit auffiele; die Oberfläche nennt es in einer eigenen Zeile
    ohne Sperre. Sonst `null` (auch für wer die Rechnungen nicht liest).
  - N-S-2: das Material zählt über `app.ausgegebenes_material_kern(betrieb, …)`
    ohne Token-Bezug — der Betrieb kommt von der Baustelle. Damit gehen Lage
    und Abschluss im Supportzugang mit „mitarbeiten“ (sie scheiterten an
    „Ausgegebenes Material sieht nur, wer Rechnungen schreibt“).
    `public.ausgegebenes_material` ruft denselben Kern und prüft wie bisher:
    nur ein Mitglied des Betriebs, das Rechnungen schreibt — dem Support bleibt
    der direkte Aufruf verschlossen (Papier 6).

  Gleich bleiben: die übrigen Schlüssel und ihre Form, `null` für Rollen ohne
  Einblick in die Rechnungen (alle vier Schlüssel und der neue), Material nur
  für Buchhaltung und Spitze, das Anhalten bei kommenden Einsätzen.
*/

/*
  DER KERN VON `ausgegebenes_material`: Rumpf Wort für Wort aus dem Endstand
  (Regel 13), nur der Betrieb kommt als Angabe statt aus dem Token. Intern —
  kein Konto ruft ihn direkt.
*/
create or replace function app.ausgegebenes_material_kern(p_betrieb text, p_baustelle text, p_bis date default null)
  returns table (art text, beleg_id text, datum date, material_id uuid, name text, einheit text, menge numeric)
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
#variable_conflict use_column
declare
  betrieb text := p_betrieb;
  schluessel text := regexp_replace(trim(coalesce(p_baustelle, '')), '^PR-', '', 'i');
begin
  if betrieb is null or schluessel = '' then
    return;
  end if;

  return query
  with ausgaben as (
    select 'anforderung'::text as art, o.id::text as beleg_id, 'material_order'::text as abdeckung, o.id as ziel,
           (coalesce(o.erledigt_am, o.updated_at) at time zone 'Europe/Vienna')::date as datum,
           -- Ohne `erledigt_am` (Altdaten) ist der Zeitpunkt unbekannt: dann zählt der Tag allein.
           o.erledigt_am as zeitpunkt,
           o.material_id, o.material_name as name, m.unit as einheit, o.quantity as menge
      from public.material_orders o
      left join public.materials m on m.id = o.material_id and m.company_id = o.company_id
     where o.company_id = betrieb
       and o.transaction_type = 'order'
       and o.status = 'Erledigt'
       and regexp_replace(trim(coalesce(o.project_number, '')), '^PR-', '', 'i') = schluessel
    union all
    select 'retoure'::text, o.id::text, 'material_order'::text, o.id,
           (o.created_at at time zone 'Europe/Vienna')::date,
           o.created_at,
           o.material_id, o.material_name, m.unit, -o.quantity
      from public.material_orders o
      left join public.materials m on m.id = o.material_id and m.company_id = o.company_id
     where o.company_id = betrieb
       and o.transaction_type = 'return'
       and regexp_replace(trim(coalesce(o.project_number, '')), '^PR-', '', 'i') = schluessel
    union all
    -- Ohne den Teil, den eine Anforderung bringt — der steht oben als „anforderung“ (M5).
    select 'ruestliste'::text, p.beleg_id::text, 'ruest_position'::text, p.beleg_id, k.date,
           case when jsonb_typeof(k.geladen -> p.id -> 'am') = 'number'
                then to_timestamp((k.geladen -> p.id ->> 'am')::numeric / 1000) end,
           p.material_id, p.name, coalesce(nullif(p.einheit, ''), m.unit),
           greatest(p.menge - app.ruest_angefordert(k.id, p.id), 0)
      from public.einsatz_material k
      join public.einsatz_material_positionen p on p.einsatz_material_id = k.id
      left join public.materials m on m.id = p.material_id and m.company_id = k.company_id
     where k.company_id = betrieb
       and regexp_replace(trim(k.project_number), '^PR-', '', 'i') = schluessel
       and k.geladen ? p.id::text
  )
  select a.art, a.beleg_id, a.datum, a.material_id, a.name, a.einheit, a.menge
    from ausgaben a
   where a.menge <> 0
     and not exists (
       select 1
         from public.invoice_coverage c
         join public.invoices i on i.id = c.invoice_id
        where c.company_id = betrieb
          and c.art = a.abdeckung
          and c.ziel_id = a.ziel
          and i.payment_status <> 'Storniert')
     and app.ausgabe_alt_abgerechnet(betrieb, schluessel, a.datum, a.zeitpunkt) is null
     and (p_bis is null or a.datum <= p_bis)
   order by a.datum, a.name, a.beleg_id;
end;
$$;

revoke all on function app.ausgegebenes_material_kern(text, text, date) from public, anon, authenticated;

create or replace function public.ausgegebenes_material(p_baustelle text, p_bis date default null)
  returns table (art text, beleg_id text, datum date, material_id uuid, name text, einheit text, menge numeric)
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
begin
  -- Wie bisher: nur ein Mitglied des Betriebs, das Rechnungen schreibt — der Support nicht.
  if not coalesce(app.betriebsmitglied(betrieb) and app.ist_buch_oder_spitze(), false) then
    raise exception 'Ausgegebenes Material sieht nur, wer Rechnungen schreibt' using errcode = '42501';
  end if;
  return query
  select k.art, k.beleg_id, k.datum, k.material_id, k.name, k.einheit, k.menge
    from app.ausgegebenes_material_kern(betrieb, p_baustelle, p_bis) k
   order by k.datum, k.name, k.beleg_id;
end;
$$;

revoke all on function public.ausgegebenes_material(text, date) from public, anon;
grant execute on function public.ausgegebenes_material(text, date) to authenticated;

create or replace function app.baustelle_abschluss_zaehlen(p public.projects) returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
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

  return jsonb_build_object(
    'status', p.status,
    'kommende_einsaetze', (select count(*) from public.assignments a where a.project_id = p.id and a.date >= heute),
    'naechster_einsatz', (select min(a.date) from public.assignments a where a.project_id = p.id and a.date >= heute),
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
            and (t.date > schluss_bis or t.created_at > schluss_am))) end
  );
end;
$$;

revoke all on function app.baustelle_abschluss_zaehlen(public.projects) from public, anon, authenticated;
