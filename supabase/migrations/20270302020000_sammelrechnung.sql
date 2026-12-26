/*
  SAMMELRECHNUNG: EINE RECHNUNG ÜBER MEHRERE BAUSTELLEN (E-F5, I-G8, M13).

  Hausverwaltungen, Generalunternehmer und Gemeinden wollen für zwanzig
  Reparaturen im Monat eine Rechnung, nicht zwanzig. Jede Baustelle steht
  darauf als eigener Block mit Leistungszeitraum und Summe; Tag oder Zeitraum
  gehören zu jeder Leistung (§ 11 Abs 1 Z 3 lit d UStG).

  WAS JE BAUSTELLE GILT, STEHT AN DER RECHNUNG (`baustellen`), eingefroren wie
  `vorrechnungen`: Netto, Nachlass und Zeitraum. Der Kopf trägt Nummer und
  Kennung der ersten; `app.rechnung_baustellen` nennt für jede Rechnung alle.
  Gewöhnliche Rechnungen bleiben, wie sie sind — die neuen Spalten sind bei
  ihnen leer, umgeschrieben wird nichts.

  NUR ALS EINZELRECHNUNG: Anzahlung, Teil- und Schlussrechnung gehören zu
  EINER Baustelle — die Endrechnung zieht genau deren Teilentgelte ab (§ 11
  Abs 1 Z 4 UStG).
*/
alter table public.invoices
  add column if not exists baustellen jsonb,
  -- Die Nummern ab der zweiten, als Text: für Liste und Suche, wie `korrektur_nummern`.
  add column if not exists weitere_baustellen text,
  -- Was Korrekturen je Baustelle gemindert haben: {"Nummer": Netto}.
  add column if not exists korrektur_baustellen jsonb;

alter table public.invoices drop constraint if exists invoices_sammelrechnung;
alter table public.invoices add constraint invoices_sammelrechnung check (
  (baustellen is null and weitere_baustellen is null and korrektur_baustellen is null)
  or (baustellen is not null and jsonb_typeof(baustellen) = 'array' and jsonb_array_length(baustellen) >= 2 and weitere_baustellen is not null
      and art = 'einzel' and vorrechnungen is null and material_je_ausgabe));

create index if not exists invoices_sammelrechnungen on public.invoices (company_id) where baustellen is not null;
create index if not exists invoices_suche_weitere_baustellen on public.invoices using gin (weitere_baustellen gin_trgm_ops);

-- Zu welcher Baustelle eine Zeile und ein verrechneter Beleg gehören — nur auf Sammelrechnungen.
alter table public.invoice_lines add column if not exists project_number text;
alter table public.invoice_coverage add column if not exists project_number text;

alter table public.invoice_lines drop constraint if exists invoice_lines_art;
alter table public.invoice_lines add constraint invoice_lines_art
  check (art in ('position', 'titel', 'text', 'baustelle'));

/*
  DIESELBE WARTUNG AUF ZWEI BAUSTELLEN EINER SAMMELRECHNUNG sind zwei
  Durchgänge. Ohne die Baustelle im Schlüssel fiele der zweite heraus.
*/
alter table public.invoice_coverage drop constraint if exists invoice_coverage_invoice_id_art_ziel_id_key;
create unique index if not exists invoice_coverage_einmal_je_rechnung
  on public.invoice_coverage (invoice_id, art, ziel_id, coalesce(project_number, ''));

/*
  WELCHE BAUSTELLEN EINE RECHNUNG ABRECHNET — eine Zeile je Baustelle. Mit den
  Rechten des Aufrufers: wer die Rechnung nicht lesen darf, sieht sie auch
  hier nicht.
*/
create or replace view app.rechnung_baustellen with (security_invoker = true) as
  select i.id as invoice_id, i.company_id, i.project_number, i.project_id, i.leistung_von, i.leistung_bis
    from public.invoices i
   where i.baustellen is null
  union all
  select i.id, i.company_id, b."projectNumber", b."projectId", b."leistungVon", b."leistungBis"
    from public.invoices i
   cross join lateral jsonb_to_recordset(i.baustellen)
     as b("projectNumber" text, "projectId" uuid, "leistungVon" date, "leistungBis" date)
   where i.baustellen is not null;
revoke all on app.rechnung_baustellen from public, anon;
grant select on app.rechnung_baustellen to authenticated, service_role;

/*
  DIE SPERRE JE BAUSTELLE, für alle Baustellen einer Rechnung in fester
  Reihenfolge: zwei Sammelrechnungen mit denselben Baustellen warteten sonst
  aufeinander. Derselbe Schlüssel wie bisher in jeder Funktion darunter.
*/
create or replace function app.rechnungsbaustellen_sperren(p_betrieb text, p_nummern text[])
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  schluessel integer;
begin
  for schluessel in
    select distinct hashtext('schlussrechnung:' || p_betrieb || ':'
             || lower(regexp_replace(trim(coalesce(n, '')), '^PR-', '', 'i')))
      from unnest(p_nummern) n
     order by 1
  loop
    perform pg_advisory_xact_lock(schluessel);
  end loop;
end;
$function$;
revoke all on function app.rechnungsbaustellen_sperren(text, text[]) from public, anon;
grant execute on function app.rechnungsbaustellen_sperren(text, text[]) to authenticated;

/*
  EINE OFFENE ANZAHLUNG ODER TEILRECHNUNG zöge die Sammelrechnung nicht ab;
  ihre Umsatzsteuer stünde zweimal auf Belegen (§ 11 Abs 12 UStG). Diese
  Baustelle bekommt ihre eigene Schlussrechnung. Gefragt beim Ausstellen und
  beim Aufheben eines Stornos, für alle Baustellen in einem Zug: je Baustelle
  einzeln wären es bei zweihundert zweihundert Durchgänge durch die Rechnungen.
*/
create or replace function app.sammelrechnung_ohne_anzahlung(p_nummern text[])
 returns void
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
declare
  betrieb text := app.betrieb();
  nummer text;
  offen text;
begin
  select n.nummer, string_agg(i.invoice_number, ', ' order by i.invoice_number) into nummer, offen
    from public.invoices i
    join (select x as nummer, lower(regexp_replace(trim(x), '^PR-', '', 'i')) as schluessel from unnest(p_nummern) x) n
      on n.schluessel = lower(regexp_replace(trim(coalesce(i.project_number, '')), '^PR-', '', 'i'))
   where i.company_id = betrieb
     and i.art in ('anzahlung', 'teil')
     and i.payment_status is distinct from 'Storniert'
     and not (i.korrektur_brutto > 0 and i.korrektur_brutto = i.total_brutto)
     and not exists (select 1 from public.invoice_coverage c where c.invoice_id = i.id and c.art <> 'wartung')
     and not exists (
       select 1 from public.invoices a
        where a.company_id = betrieb and a.payment_status is distinct from 'Storniert'
          and a.vorrechnungen @> jsonb_build_array(jsonb_build_object('invoiceId', i.id::text)))
   group by n.nummer
   order by n.nummer
   limit 1;
  if offen is not null then
    raise exception 'Auf der Baustelle % ist % noch nicht abgezogen. Sie braucht ihre eigene Schlussrechnung (§ 11 Abs 1 Z 4 UStG).', nummer, offen
      using errcode = '22023';
  end if;
end;
$function$;
revoke all on function app.sammelrechnung_ohne_anzahlung(text[]) from public, anon;
grant execute on function app.sammelrechnung_ohne_anzahlung(text[]) to authenticated;

/*
  DIE TEILE EINER SAMMELRECHNUNG, geprüft und mit den Beträgen, die die
  Datenbank selbst rechnet. Die App schickt je Baustelle Nummer, Zeitraum,
  Nachlass und Belege; das Netto ergibt sich aus den Zeilen ihres Blocks.
*/
create or replace function app.sammelrechnung_teile(p_kopf jsonb, p_positionen jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  betrieb text := app.betrieb();
  kopf public.invoices := jsonb_populate_record(null::public.invoices, p_kopf);
  teile jsonb := p_kopf -> 'baustellen';
  teil jsonb;
  zeile jsonb;
  nr integer := 0;
  p public.projects;
  summen numeric[] := '{}';
  gesehen uuid[] := '{}';
  nachlass numeric(12,2);
  netto numeric(12,2);
  von date;
  bis date;
  ergebnis jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(teile) <> 'array' or jsonb_array_length(teile) not between 2 and 200 then
    raise exception 'Eine Sammelrechnung fasst 2 bis 200 Baustellen zusammen.' using errcode = '22023';
  end if;
  if coalesce(kopf.art, 'einzel') <> 'einzel' or jsonb_array_length(coalesce(kopf.vorrechnungen, '[]'::jsonb)) > 0 then
    raise exception 'Eine Sammelrechnung zieht nichts ab: Anzahlung, Teil- und Schlussrechnung gehören zu einer Baustelle (§ 11 Abs 1 Z 4 UStG).'
      using errcode = '22023';
  end if;
  if kopf.customer_id is null then
    raise exception 'Eine Sammelrechnung braucht einen Empfänger aus dem Kundenstamm.' using errcode = '22023';
  end if;

  -- Jeder Block beginnt mit der Zeile seiner Baustelle; davor steht nichts.
  for zeile in select * from jsonb_array_elements(p_positionen) loop
    if zeile ->> 'art' = 'baustelle' then
      summen := summen || 0::numeric;
    elsif cardinality(summen) = 0 then
      raise exception 'Die Sammelrechnung beginnt mit der Zeile ihrer ersten Baustelle — bitte neu zusammenstellen.' using errcode = '22023';
    elsif coalesce(zeile ->> 'art', 'position') = 'position' then
      summen[cardinality(summen)] := summen[cardinality(summen)] + coalesce((zeile ->> 'netto')::numeric, 0);
    end if;
  end loop;
  if cardinality(summen) <> jsonb_array_length(teile) then
    raise exception 'Die Blöcke der Sammelrechnung passen nicht zu ihren Baustellen — bitte neu zusammenstellen.' using errcode = '22023';
  end if;

  /*
    DIE BAUSTELLEN BLEIBEN, BIS DIE RECHNUNG STEHT. Die erste hält ihr
    Schlüssel fest, die übrigen stehen nur in `baustellen`: ohne diese Sperre
    ließe sich eine im selben Augenblick umnummern oder löschen, und die
    Rechnung trüge eine Nummer, die es nicht mehr gibt.
  */
  perform 1 from public.projects x
    where x.company_id = betrieb
      and x.project_number in (select b ->> 'projectNumber' from jsonb_array_elements(teile) b)
    order by x.id
      for key share;

  for teil in select * from jsonb_array_elements(teile) loop
    nr := nr + 1;
    select * into p from public.projects x
     where x.company_id = betrieb and x.project_number = teil ->> 'projectNumber';
    if p.id is null then
      raise exception 'Die Baustelle % gibt es nicht (mehr) unter dieser Nummer — bitte neu zusammenstellen.', coalesce(teil ->> 'projectNumber', '–')
        using errcode = '22023';
    end if;
    if p.id = any (gesehen) then
      raise exception 'Die Baustelle % steht zweimal auf der Sammelrechnung.', p.project_number using errcode = '22023';
    end if;
    gesehen := gesehen || p.id;
    if nr = 1 and p.project_number is distinct from kopf.project_number then
      raise exception 'Die erste Baustelle der Sammelrechnung ist nicht die der Rechnung — bitte neu zusammenstellen.' using errcode = '22023';
    end if;
    /*
      DENSELBEN EMPFÄNGER. Für die erste Baustelle darf das Büro einen anderen
      wählen; jede weitere kommt nur dazu, wenn ihre Rechnungen ohnehin an ihn
      gehen — sonst stünde die Leistung für den einen auf der Rechnung des
      anderen.
    */
    if nr > 1 and coalesce(p.rechnung_an, p.customer_id) is distinct from kopf.customer_id then
      raise exception 'Die Rechnungen der Baustelle % gehen an einen anderen Empfänger — auf diese Sammelrechnung kommt sie nicht.', p.project_number
        using errcode = '22023';
    end if;

    von := (teil ->> 'leistungVon')::date;
    bis := (teil ->> 'leistungBis')::date;
    if von is null or bis is null or bis < von then
      raise exception 'Für die Baustelle % fehlt der Leistungszeitraum, oder er ist verdreht (§ 11 Abs 1 Z 3 lit d UStG).', p.project_number
        using errcode = '22023';
    end if;

    nachlass := coalesce((teil ->> 'nachlass')::numeric, 0);
    netto := summen[nr] - nachlass;
    if nachlass < 0 or netto <= 0 then
      raise exception 'Auf die Baustelle % entfällt kein Betrag — bitte eine Position eintragen oder sie von der Rechnung nehmen.', p.project_number
        using errcode = '22023';
    end if;

    ergebnis := ergebnis || jsonb_build_array(jsonb_build_object(
      'projectId', p.id, 'projectNumber', p.project_number, 'netto', netto, 'nachlass', nachlass,
      'leistungVon', von, 'leistungBis', bis,
      -- Woraus der Nachlass entstand: „Stornieren und neu ausstellen“ stellt ihn daraus wieder her.
      'nachAufwand', coalesce((teil ->> 'nachAufwand')::boolean, true),
      'rabatt', case when jsonb_typeof(teil -> 'rabatt') = 'object' then teil -> 'rabatt' end));
  end loop;

  perform app.sammelrechnung_ohne_anzahlung(array(select b ->> 'projectNumber' from jsonb_array_elements(ergebnis) b));

  if (select sum((t ->> 'nachlass')::numeric) from jsonb_array_elements(ergebnis) t) <> coalesce(kopf.discount_amount, 0)
     or (select sum((t ->> 'netto')::numeric) from jsonb_array_elements(ergebnis) t) <> kopf.total_netto then
    raise exception 'Die Beträge der Baustellen ergeben nicht den Rechnungsbetrag — bitte neu zusammenstellen.' using errcode = '22023';
  end if;
  if (select min((t ->> 'leistungVon')::date) from jsonb_array_elements(ergebnis) t) is distinct from kopf.leistung_von
     or (select max((t ->> 'leistungBis')::date) from jsonb_array_elements(ergebnis) t) is distinct from kopf.leistung_bis then
    raise exception 'Der Leistungszeitraum der Rechnung umfasst nicht den ihrer Baustellen — bitte neu zusammenstellen.' using errcode = '22023';
  end if;
  return ergebnis;
end;
$function$;
revoke all on function app.sammelrechnung_teile(jsonb, jsonb) from public, anon;
grant execute on function app.sammelrechnung_teile(jsonb, jsonb) to authenticated;


/*
  DIE SAMMELRECHNUNGEN DIESER BAUSTELLEN — neben der Suche nach der Nummer im
  Kopf, unter der sie nur bei ihrer ersten Baustelle stünden. Mit den Rechten
  des Aufrufers.
*/
create or replace function public.sammelrechnungen_der_baustellen(p_nummern text[])
 returns setof public.invoices
 language sql
 stable
 set search_path to ''
as $function$
  select i.*
    from public.invoices i
   where i.baustellen is not null
     and i.company_id in ((select app.lesebetrieb()), (select app.supportbetrieb()))
     and exists (select 1 from jsonb_array_elements(i.baustellen) b
                  where b ->> 'projectNumber' = any (p_nummern))
   -- Geblättert gelesen: ohne feste Reihenfolge fehlte am Seitenrand etwas.
   order by i.id
$function$;
revoke all on function public.sammelrechnungen_der_baustellen(text[]) from public, anon;
grant execute on function public.sammelrechnungen_der_baustellen(text[]) to authenticated;

/*
  WELCHE BAUSTELLEN AUF DIE SAMMELRECHNUNG KÖNNEN: alle, deren Rechnungen an
  denselben Empfänger gehen. Ohne Suchwort die mit offener Leistung — Scheine,
  Stunden, ausgegebenes Material, eine Wartung zum vereinbarten Preis oder die
  noch nicht verrechnete Pauschale —, mit Suchwort auch die übrigen. Was nicht
  geht, steht mit seinem Grund dabei: eine offene Anzahlung (eigene
  Schlussrechnung, § 11 Abs 1 Z 4 UStG) oder die schon verrechnete Pauschale.

  Offen ist, was `app.scheine_verrechnet_kern`, `is_billed` und
  `app.ausgegebenes_material_kern` offen nennen; das Material hier in einem
  Zug, weil der Kern je Baustelle einmal alle Anforderungen durchsähe.
*/
create or replace function public.sammelrechnung_auswahl(p_empfaenger uuid, p_suche text default null)
 returns jsonb
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
declare
  -- Nicht der Support (`lesebetrieb` ist der eigene Betrieb): er schreibt keine Rechnungen, und die Zahl der Zeitbuchungen ist ihm verschlossen.
  betrieb text := app.lesebetrieb();
  wort text := nullif(btrim(coalesce(p_suche, '')), '');
  ergebnis jsonb;
begin
  if betrieb is null or not coalesce(app.ist_buch_oder_spitze(), false) then
    raise exception 'Eine Rechnung über mehrere Baustellen stellt zusammen, wer Rechnungen schreibt.' using errcode = '42501';
  end if;
  with b as (
    select p.id, p.project_number, p.customer_id, p.customer_name, p.bezeichnung, p.address, p.billing_mode, p.status,
           lower(regexp_replace(btrim(p.project_number), '^PR-', '', 'i')) as nr,
           regexp_replace(btrim(p.project_number), '^PR-', '', 'i') as blank
      from public.projects p
     where p.company_id = betrieb
       and (p.rechnung_an = p_empfaenger or (p.rechnung_an is null and p.customer_id = p_empfaenger))
       and (wort is null or strpos(lower(concat_ws(' ', p.project_number, p.customer_name, p.bezeichnung, p.address)), lower(wort)) > 0)
  ),
  gueltig as (
    select i.id, coalesce(i.art, 'einzel') as art, i.invoice_number, i.material_je_ausgabe, i.created_at,
           coalesce(i.leistung_bis, i.invoice_date) as bis, i.korrektur_brutto, i.total_brutto,
           lower(regexp_replace(btrim(coalesce(r.project_number, '')), '^PR-', '', 'i')) as nr
      from public.invoices i
      join app.rechnung_baustellen r on r.invoice_id = i.id
     where i.company_id = betrieb and i.payment_status is distinct from 'Storniert'
       and lower(regexp_replace(btrim(coalesce(r.project_number, '')), '^PR-', '', 'i')) in (select b.nr from b)
  ),
  scheine as (
    select b.id, w.id as schein, w.datum
      from b join public.work_sheets w
        on w.company_id = betrieb and w.project_number in (b.project_number, b.blank, 'PR-' || b.blank)
     where w.status = 'Unterschrieben'
  ),
  schein_offen as (
    select s.id, count(*) as zahl, max(s.datum) as zuletzt from scheine s
     where s.schein not in (select k from app.scheine_verrechnet_kern(betrieb, array(select schein from scheine)) k)
     group by s.id
  ),
  stunden as (
    select b.id, count(*) as zahl, max(t.date) as zuletzt
      from b join public.time_entries t
        on t.company_id = betrieb and t.project_number in (b.project_number, b.blank, 'PR-' || b.blank)
     where t.status = 'Anwesend' and t.is_billed = false
     group by b.id
  ),
  ausgaben as (
    select b.id, b.nr, 'material_order'::text as art, o.id as ziel, coalesce(o.erledigt_am, o.updated_at) as am, o.erledigt_am as zeitpunkt
      from b join public.material_orders o
        on o.company_id = betrieb and o.project_number in (b.project_number, b.blank, 'PR-' || b.blank)
     where o.transaction_type = 'order' and o.status = 'Erledigt' and o.quantity <> 0
    union all
    select b.id, b.nr, 'ruest_position', p.beleg_id, k.date::timestamp at time zone 'Europe/Vienna',
           case when jsonb_typeof(k.geladen -> p.id -> 'am') = 'number'
                then to_timestamp((k.geladen -> p.id ->> 'am')::numeric / 1000) end
      from b join public.einsatz_material k
        on k.company_id = betrieb and lower(regexp_replace(btrim(k.project_number), '^PR-', '', 'i')) = b.nr
      join public.einsatz_material_positionen p on p.einsatz_material_id = k.id
     where k.geladen ? p.id::text and p.menge > app.ruest_angefordert(k.id, p.id)
  ),
  material as (
    select a.id, count(*) as zahl, max((a.am at time zone 'Europe/Vienna')::date) as zuletzt
      from ausgaben a
     where not exists (select 1 from public.invoice_coverage c join gueltig g on g.id = c.invoice_id
                        where c.company_id = betrieb and c.art = a.art and c.ziel_id = a.ziel)
       -- Rechnungen von vor M2 decken ihr Material über das Leistungsende (`app.ausgabe_alt_abgerechnet`).
       and not exists (select 1 from gueltig g
                        where g.nr = a.nr and g.art <> 'anzahlung' and not g.material_je_ausgabe
                          and (a.am at time zone 'Europe/Vienna')::date <= g.bis
                          and (a.zeitpunkt is null or a.zeitpunkt <= g.created_at))
     group by a.id
  ),
  wartung as (
    select x.id, count(*) as zahl, max(x.am) as zuletzt
      from (select b.id, b.nr, w.id as wartung, max(a.am) as am, count(*) as durchgaenge
              from b join public.wartung_ausfuehrungen a on a.company_id = betrieb and app.baustelle_wie_js(a.baustelle) = b.nr
              join public.wartungen w on w.id = a.wartung_id and w.company_id = betrieb and w.preis > 0
             group by b.id, b.nr, w.id) x
     where x.durchgaenge > (select count(*) from public.invoice_coverage c join gueltig g on g.id = c.invoice_id and g.nr = x.nr
                             where c.company_id = betrieb and c.art = 'wartung' and c.ziel_id = x.wartung
                               and (c.project_number is null or app.baustelle_wie_js(c.project_number) = x.nr))
     group by x.id
  ),
  je as (
    select b.*, coalesce(s.zahl, 0) as scheine, coalesce(t.zahl, 0) as stunden, coalesce(m.zahl, 0) as material, coalesce(w.zahl, 0) as wartungen,
           greatest(s.zuletzt, t.zuletzt, m.zuletzt, w.zuletzt) as zuletzt,
           b.billing_mode in ('Pauschal', 'Einheitspreis') as pauschal,
           (select string_agg(distinct g.invoice_number, ', ') from gueltig g
             where g.nr = b.nr and g.art not in ('anzahlung', 'teil')) as verrechnet,
           (select string_agg(distinct g.invoice_number, ', ') from gueltig g
             where g.nr = b.nr and g.art in ('anzahlung', 'teil')
               and not (g.korrektur_brutto > 0 and g.korrektur_brutto = g.total_brutto)
               and not exists (select 1 from public.invoice_coverage c where c.invoice_id = g.id and c.art <> 'wartung')
               and not exists (select 1 from public.invoices a
                                where a.company_id = betrieb and a.payment_status is distinct from 'Storniert'
                                  and a.vorrechnungen @> jsonb_build_array(jsonb_build_object('invoiceId', g.id::text)))) as anzahlung,
           exists (select 1 from public.quotes q
                    where q.project_id = b.id and q.company_id = betrieb and q.status = 'Angenommen') as angebot
      from b
      left join schein_offen s on s.id = b.id
      left join stunden t on t.id = b.id
      left join material m on m.id = b.id
      left join wartung w on w.id = b.id
  ),
  gewertet as (
    select je.*, case when je.pauschal then je.verrechnet is null and (je.angebot or je.scheine + je.stunden + je.material + je.wartungen > 0)
                      else je.scheine + je.stunden + je.material + je.wartungen > 0 end as offen
      from je
  ),
  gezeigt as (
    select * from gewertet g where g.offen or wort is not null
     order by g.offen desc, g.zuletzt desc nulls last, g.project_number desc
     limit 500
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', g.id, 'projectNumber', g.project_number, 'customerName', coalesce(g.customer_name, ''),
           'bezeichnung', g.bezeichnung, 'address', g.address, 'offen', g.offen,
           'scheine', g.scheine, 'stunden', g.stunden, 'material', g.material, 'wartungen', g.wartungen,
           'pauschale', g.pauschal and g.verrechnet is null, 'zuletzt', g.zuletzt,
           'anzahlung', g.anzahlung, 'verrechnet', case when g.pauschal then g.verrechnet end)
         order by g.offen desc, g.zuletzt desc nulls last, g.project_number desc), '[]'::jsonb)
    into ergebnis
    from gezeigt g;
  return ergebnis;
end;
$function$;
revoke all on function public.sammelrechnung_auswahl(uuid, text) from public, anon;
grant execute on function public.sammelrechnung_auswahl(uuid, text) to authenticated;

-- Der Text darunter ist der bisherige, wo nicht „NEU (E-F5)“ steht.

CREATE OR REPLACE FUNCTION public.rechnung_anlegen(p_kopf jsonb, p_positionen jsonb, p_belege jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  betrieb text := app.betrieb();
  neu public.invoices;
  kennung uuid;
  zeile jsonb;
  belegart text;
  lauf integer := 0;
  block integer := 0;
  kennungen uuid[];
  gesperrt integer;
  -- NEU (Durchsicht 23.11.2026, G-5): die Minuten je Zeitbuchung, wie die Vorschau sie sah.
  stand jsonb := p_kopf -> 'zeitbuchungen_minuten';
  geaendert text;
  -- NEU (E-F5): die Baustellen einer Sammelrechnung, geprüft — leer bei jeder anderen.
  sammel jsonb;
  belege jsonb;
  baustelle text;
  -- NEU (G-16): was an den Summen nicht aufgeht — leer heißt: alles geht auf.
  abweichung text;
  -- NEU (G-3): was die Teilrechnungen der Baustelle schon verrechnet haben, und wovon der Rücklass gerechnet ist.
  teile numeric(12,2) := 0;
  grundlage numeric(12,2);
begin
  if betrieb is null or not app.angemeldet() then
    raise exception 'Nicht angemeldet' using errcode = '42501';
  end if;

  neu := jsonb_populate_record(null::public.invoices, p_kopf);

  /*
    DIE NUMMER KOMMT AUS „RECHNUNG AUSSTELLEN“ (Durchsicht 23.11.2026,
    N-G-1). `rechnung_ausstellen` zieht sie und setzt dafür einen Merker in
    dieser Transaktion. Ein direkter Aufruf mit frei gewählter Nummer riss
    eine Lücke in den Nummernkreis — oder blockierte ihn ganz: der Zähler
    rollte mit jedem Versuch zurück und traf jedes Mal dieselbe vergebene
    Nummer. Ein `revoke` geht nicht, `rechnung_ausstellen` läuft mit den
    Rechten des Aufrufers und ruft diese Funktion. Über die Schnittstelle
    lässt sich der Merker nicht setzen: `set_config` ist dort nicht
    erreichbar, und keine erreichbare Funktion setzt ihn außer
    `rechnung_ausstellen` (`rechnungHaertung.test.ts`).
  */
  if neu.invoice_number is null
     or neu.invoice_number is distinct from nullif(current_setting('app.rechnungsnummer_gezogen', true), '') then
    raise exception 'Eine Rechnung entsteht nur über „Rechnung ausstellen“ — mit der Nummer, die dabei gezogen wird. Ein Aufruf mit eigener Nummer wird nicht angenommen.'
      using errcode = '42501';
  end if;

  /*
    DER KUNDE GEHÖRT ZUM BETRIEB (N-G-2). Der Fremdschlüssel prüft das
    nicht: eine fremde Kennung hätte einen Verweis über die Betriebsgrenze
    hinterlassen, etwa beim Löschen des Kunden im anderen Betrieb.
  */
  if neu.customer_id is not null and not exists (
    select 1 from public.customers c where c.id = neu.customer_id and c.company_id = betrieb
  ) then
    raise exception 'Der Kunde dieser Rechnung gehört nicht zu diesem Betrieb — die Rechnung ist nicht angelegt.'
      using errcode = '42501';
  end if;

  /*
    NEU (E-B9): DIE ZUSTELLANSCHRIFT („p. A.“) kommt ganz oder gar nicht, aus
    dem eigenen Kundenstamm und nie auf den Empfänger selbst — „X, p. A. X“
    wäre kein anderer Weg, nur eine doppelte Zeile.
  */
  neu.zustellung_name := nullif(btrim(coalesce(neu.zustellung_name, '')), '');
  neu.zustellung_anschrift := nullif(btrim(coalesce(neu.zustellung_anschrift, '')), '');
  if num_nonnulls(neu.zustellung_customer_id, neu.zustellung_name, neu.zustellung_anschrift) not in (0, 3) then
    raise exception 'Die Zustellanschrift ist unvollständig — Name und Anschrift kommen aus dem Kundenstamm. Bitte die Rechnung neu zusammenstellen.'
      using errcode = '22023';
  end if;
  if neu.zustellung_customer_id is not null then
    if neu.zustellung_customer_id = neu.customer_id then
      raise exception 'Die Rechnung geht schon an diesen Kunden — eine Zustellung über ihn selbst gibt es nicht.'
        using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.customers c where c.id = neu.zustellung_customer_id and c.company_id = betrieb
    ) then
      raise exception 'Der Kunde der Zustellanschrift gehört nicht zu diesem Betrieb — die Rechnung ist nicht angelegt.'
        using errcode = '42501';
    end if;
  end if;

  if p_positionen is null or jsonb_typeof(p_positionen) <> 'array'
     or jsonb_array_length(p_positionen) = 0 then
    raise exception 'Eine Rechnung ohne Positionen ist eine Rechnung über nichts — sie wird nicht angelegt.'
      using errcode = '22023';
  end if;
  if coalesce(neu.gesamt_netto, neu.total_netto, 0) <= 0 then
    raise exception 'Eine Rechnung über null Euro wird nicht angelegt — bitte die Beträge der Positionen prüfen.'
      using errcode = '22023';
  end if;

  /*
    OHNE UMSATZSTEUER UND OHNE ÜBERGANG DER STEUERSCHULD braucht die Rechnung
    den Grund der Befreiung (§ 11 Abs 1 Z 3 lit e UStG) — sonst sieht sie
    aus wie eine, auf der die Steuer vergessen wurde.
  */
  if neu.vat_rate = 0 and not coalesce(neu.reverse_charge, false)
     and btrim(coalesce(neu.steuerbefreiung, '')) = '' then
    raise exception 'Eine Rechnung ohne Umsatzsteuer braucht den Grund der Befreiung — etwa „Kleinunternehmer, § 6 Abs 1 Z 27 UStG".'
      using errcode = '22023';
  end if;

  /*
    SKONTO NUR AUF EINER RECHNUNG, DIE ABGERECHNET WIRD — Einzel- oder
    Schlussrechnung. Auf einer Anzahlung zöge die Schlussrechnung später die
    volle Anzahlung ab, obwohl der Kunde weniger gezahlt hat. Die Frist liegt
    zwischen Rechnungsdatum und Zahlungsziel.
  */
  if neu.skonto_prozent is not null then
    if coalesce(neu.art, 'einzel') not in ('einzel', 'schluss') then
      raise exception 'Skonto gibt es nur auf einer Rechnung oder Schlussrechnung, nicht auf einer Anzahlungs- oder Teilrechnung.'
        using errcode = '22023';
    end if;
    if neu.skonto_bis is null or neu.skonto_bis < neu.invoice_date
       or (neu.due_date is not null and neu.skonto_bis > neu.due_date) then
      raise exception 'Die Skontofrist muss zwischen Rechnungsdatum und Zahlungsziel liegen.'
        using errcode = '22023';
    end if;
  end if;

  /*
    DER RÜCKLASS (Stand-Datei 11.1, Punkt 5). Ein Haftrücklass behält der
    Kunde von der Rechnung über die ganze Leistung ein, bis die Gewährleistung
    abläuft; ein Deckungsrücklass von einer Teilrechnung, bis abgerechnet
    ist. Beides mindert den Zahlbetrag, nicht das Entgelt — die Steuer steht
    voll auf der Rechnung.
  */
  if neu.ruecklass_prozent is not null or neu.ruecklass_art is not null or neu.ruecklass_bis is not null then
    if neu.ruecklass_prozent is null or neu.ruecklass_art is null or neu.ruecklass_bis is null then
      raise exception 'Ein Rücklass braucht Art, Prozentsatz und Fälligkeit.' using errcode = '22023';
    end if;
    if neu.ruecklass_art = 'haft' and coalesce(neu.art, 'einzel') not in ('einzel', 'schluss') then
      raise exception 'Einen Haftrücklass gibt es auf einer Rechnung oder Schlussrechnung.' using errcode = '22023';
    end if;
    if neu.ruecklass_art = 'deckung' and coalesce(neu.art, 'einzel') <> 'teil' then
      raise exception 'Einen Deckungsrücklass gibt es auf einer Teilrechnung.' using errcode = '22023';
    end if;
    if neu.ruecklass_prozent <= 0 or neu.ruecklass_prozent > 20 then
      raise exception 'Der Rücklass liegt zwischen 0 und 20 %%.' using errcode = '22023';
    end if;
    if neu.ruecklass_bis <= neu.invoice_date then
      raise exception 'Der Rücklass wird nach dem Rechnungsdatum fällig.' using errcode = '22023';
    end if;
    -- Skonto und Rücklass zusammen seit 10.10.2026: der Skonto gilt auf den Zahlbetrag (`app.skonto_passt`).
    /*
      DER BETRAG KOMMT VOM BELEG, die Datenbank rechnet nach. Gedruckt ist,
      was die App gerechnet hat; stimmt es mit dieser Rechnung nicht auf den
      Cent, wird nichts angelegt. So können Beleg und Datensatz nicht
      auseinanderlaufen — auch nicht an einer Rundungsgrenze.
    */
    /*
      DIE GRUNDLAGE IST DIE GANZE LEISTUNG (G-3): bei der Schlussrechnung
      samt den Teilrechnungen, deren Leistung sie nicht mehr enthält. Eine
      ältere Fassung der App schickt keine Grundlage; ihre Rechnung wird
      bis zum Stichtag so angenommen, wie sie gerechnet ist.
    */
    if neu.ruecklass_basis is not null and neu.ruecklass_basis not in ('brutto', 'netto') then
      raise exception 'Der Rücklass wird vom Brutto oder vom Netto bemessen.' using errcode = '22023';
    end if;
    if neu.ruecklass_art = 'haft' and neu.art = 'schluss' then
      teile := app.ruecklass_teile(neu.project_number, neu.ruecklass_basis);
    end if;
    grundlage := teile + case when neu.ruecklass_basis = 'netto'
                              then coalesce(neu.gesamt_netto, neu.total_netto)
                              else coalesce(neu.gesamt_brutto, neu.total_brutto) end;
    if neu.ruecklass_grundlage is null and teile > 0 then
      if (now() at time zone 'Europe/Vienna')::date > app.ruecklass_alte_grundlage_bis() then
        raise exception 'Der Haftrücklass rechnet von der ganzen Leistung samt Teilrechnungen. Bitte die App neu laden und die Rechnung neu zusammenstellen.'
          using errcode = '22023';
      end if;
      grundlage := grundlage - teile;
    end if;
    if abs(coalesce(neu.ruecklass_grundlage, grundlage) - grundlage) > 0.01 then
      raise exception 'Der Rücklass rechnet nicht von der ganzen Leistung (% €) — bitte die Rechnung neu zusammenstellen.', replace(grundlage::text, '.', ',')
        using errcode = '22023';
    end if;
    if neu.ruecklass_betrag is null
       or abs(neu.ruecklass_betrag - least(
            round(coalesce(neu.ruecklass_grundlage, grundlage) * neu.ruecklass_prozent / 100, 2),
            neu.total_brutto)) > 0.01 then
      raise exception 'Der Rücklass ist falsch gerechnet — bitte die Rechnung neu zusammenstellen.'
        using errcode = '22023';
    end if;
  else
    neu.ruecklass_betrag := null;
    neu.ruecklass_grundlage := null;
    neu.ruecklass_basis := null;
  end if;

  /*
    DIE SUMMEN GEHEN AUF (Durchsicht 23.11.2026, G-16). Vorher nahm die
    Datenbank Kopf und Zeilen, wie sie kamen — ein Rechenfehler einer
    künftigen Fassung oder ein direkter Aufruf schrieb einen eingefrorenen
    Beleg, dessen Kopf nicht zu seinen Zeilen passt. Gerechnet wird aus den
    übergebenen Werten, mit einem Cent Spielraum für Geräte mit der alten
    Rundung; Einzelheiten in `app.rechnung_summen_abweichung`.
  */
  abweichung := app.rechnung_summen_abweichung(p_kopf, p_positionen);
  if abweichung is not null then
    raise exception 'Die Summen passen nicht zu den Positionen (%) — die Rechnung ist nicht angelegt, keine Nummer verbraucht. Bitte die Rechnung neu zusammenstellen.', abweichung
      using errcode = '22023';
  end if;

  if jsonb_typeof(p_kopf -> 'baustellen') = 'array' then
    sammel := app.sammelrechnung_teile(p_kopf, p_positionen);
    -- Der Ort steht je Baustelle in ihrer Zeile, die Belege kommen je Baustelle.
    neu.leistungsort := null;
    neu.material_je_ausgabe := true;
    if exists (select 1 from jsonb_each(coalesce(p_belege, '{}'::jsonb)) b where jsonb_array_length(b.value) > 0) then
      raise exception 'Die Belege einer Sammelrechnung gehören zu ihren Baustellen — bitte neu zusammenstellen.' using errcode = '22023';
    end if;
  elsif exists (select 1 from jsonb_array_elements(p_positionen) z where z ->> 'art' = 'baustelle') then
    raise exception 'Zeilen einer Baustelle gibt es nur auf einer Sammelrechnung — bitte neu zusammenstellen.' using errcode = '22023';
  end if;

  perform set_config('app.rechnung_legt', 'ja', true);

  insert into public.invoices (
    company_id, invoice_number, project_number, customer_id, customer_name,
    invoice_date, due_date, subtotal_netto, discount_mode, discount_value,
    discount_label, discount_amount, total_netto, total_vat, total_brutto,
    vat_rate, reverse_charge, steuerbefreiung, customer_vat_id, address, leistungsort,
    leistung_von, leistung_bis, payment_status,
    art, vorrechnungen, gesamt_netto, gesamt_vat, gesamt_brutto,
    skonto_prozent, skonto_bis, bestellnummer,
    ruecklass_art, ruecklass_prozent, ruecklass_betrag, ruecklass_bis, material_je_ausgabe,
    ruecklass_grundlage, ruecklass_basis,
    erstellungsversuch, leistungsnachweis,
    zustellung_customer_id, zustellung_name, zustellung_anschrift,
    baustellen, weitere_baustellen
  ) values (
    betrieb, neu.invoice_number, neu.project_number, neu.customer_id,
    neu.customer_name, neu.invoice_date, neu.due_date, neu.subtotal_netto,
    neu.discount_mode, neu.discount_value, neu.discount_label,
    neu.discount_amount, neu.total_netto, neu.total_vat, neu.total_brutto,
    neu.vat_rate, coalesce(neu.reverse_charge, false),
    nullif(btrim(coalesce(neu.steuerbefreiung, '')), ''), neu.customer_vat_id,
    neu.address, neu.leistungsort, neu.leistung_von, neu.leistung_bis,
    coalesce(neu.payment_status, 'Offen'),
    coalesce(neu.art, 'einzel'), neu.vorrechnungen,
    neu.gesamt_netto, neu.gesamt_vat, neu.gesamt_brutto,
    neu.skonto_prozent, neu.skonto_bis,
    nullif(btrim(coalesce(neu.bestellnummer, '')), ''),
    neu.ruecklass_art, neu.ruecklass_prozent, neu.ruecklass_betrag, neu.ruecklass_bis,
    -- NEU (M2): fehlt der Schlüssel (alte App), gilt für diese Rechnung der Stichtag wie bisher.
    coalesce(neu.material_je_ausgabe, false),
    neu.ruecklass_grundlage, neu.ruecklass_basis,
    -- Die Kennung des Erstellungsversuchs (G2, `rechnung_ausstellen`).
    neu.erstellungsversuch,
    -- Der Leistungsnachweis, wie er gedruckt wurde (G6) — leer heißt: keiner angehängt.
    case when jsonb_typeof(neu.leistungsnachweis) = 'array' and jsonb_array_length(neu.leistungsnachweis) > 0
         then neu.leistungsnachweis end,
    neu.zustellung_customer_id, neu.zustellung_name, neu.zustellung_anschrift,
    sammel, (select string_agg(t.b ->> 'projectNumber', ', ' order by t.nr)
               from jsonb_array_elements(sammel) with ordinality t(b, nr) where t.nr > 1)
  ) returning id into kennung;

  for zeile in select * from jsonb_array_elements(p_positionen) loop
    -- NEU (E-F5): jede Zeile gehört zur Baustelle ihres Blocks.
    if zeile ->> 'art' = 'baustelle' then
      block := block + 1;
      baustelle := sammel -> (block - 1) ->> 'projectNumber';
    end if;
    insert into public.invoice_lines (
      company_id, invoice_id, position, label, qty, unit, unit_price, netto,
      art, rabatt_prozent, material_id, project_number
    ) values (
      betrieb, kennung, lauf, zeile ->> 'label', (zeile ->> 'qty')::numeric,
      coalesce(zeile ->> 'unit', ''), (zeile ->> 'unit_price')::numeric,
      (zeile ->> 'netto')::numeric,
      coalesce(zeile ->> 'art', 'position'), (zeile ->> 'rabatt_prozent')::numeric,
      -- Runde 3, M12: der Katalogbezug aus dem Angebot — nur ein Artikel des eigenen Betriebs.
      (select m.id from public.materials m
        where m.company_id = betrieb
          and m.id::text = nullif(zeile ->> 'material_id', '')),
      baustelle
    );
    lauf := lauf + 1;
  end loop;

  /*
    NEU (E-F5): je Baustelle der Sammelrechnung ihre Belege, sonst wie bisher
    die der Rechnung. Ein Beleg in zwei Blöcken fällt auf: beim zweiten Mal ist
    er schon verrechnet, und nichts wird angelegt.
  */
  for baustelle, belege, belegart in
    select q.nummer, q.belege, k.belegart
      from (select null::text as nummer, coalesce(p_belege, '{}'::jsonb) as belege, 0::bigint as nr where sammel is null
            union all
            select sammel -> (t.nr::integer - 1) ->> 'projectNumber', coalesce(t.b -> 'belege', '{}'::jsonb), t.nr
              from jsonb_array_elements(p_kopf -> 'baustellen') with ordinality t(b, nr) where sammel is not null) q
     cross join lateral jsonb_object_keys(q.belege) k(belegart)
     order by q.nr, k.belegart
  loop
    select coalesce(array_agg(distinct z::uuid), '{}'::uuid[]) into kennungen
      from jsonb_array_elements_text(belege -> belegart) z;
    if cardinality(kennungen) = 0 then
      continue;
    end if;

    if belegart = 'time_entry' then
      /*
        DIE BUCHUNG IST NOCH, WIE DIE VORSCHAU SIE SAH (Durchsicht
        23.11.2026, G-5). Berichtigte der Monteur zwischen Vorschau und
        Ausstellen von 8 auf 10 Stunden, verrechnete die Rechnung 8 und
        sperrte die Buchung mit 10 — die zwei Stunden kamen nie auf eine
        Rechnung. Die App schickt die Minuten je Buchung im Kopf (ein
        eigener Schlüssel; `jsonb_populate_record` übergeht ihn). Fehlt er
        (ältere App), wird nicht verglichen. Nicht über `updated_at`: auch
        `app.satz_nachziehen` und `baustelle_umnummern` ändern es, und eine
        geänderte Einstufung wiese sonst jede offene Vorschau ab.
      */
      if jsonb_typeof(stand) = 'object' then
        -- Erst sperren, dann vergleichen: sonst schlüpft eine Änderung dazwischen.
        perform 1 from public.time_entries t
         where t.company_id = betrieb and t.id = any(kennungen)
         order by t.id
           for update;
        select string_agg(to_char(t.date, 'DD.MM.YYYY') || ' ' || coalesce(t.user_name, ''), ', ' order by t.date)
          into geaendert
          from public.time_entries t
         where t.company_id = betrieb
           and t.id = any(kennungen)
           and jsonb_typeof(stand -> t.id::text) = 'number'
           and abs(app.zeitbuchung_minuten(t.status, t.date, t.start_time, t.end_time, t.break_duration, t.hours)
                   - (stand ->> t.id::text)::numeric) >= 0.5;
        if geaendert is not null then
          raise exception 'Eine Zeitbuchung wurde nach dem Zusammenstellen geändert (%) — die Rechnung ist nicht angelegt und nichts ist gesperrt. Bitte die Positionen neu zusammenstellen.', geaendert
            using errcode = '22023';
        end if;
      end if;
      update public.time_entries t
         set is_billed = true, invoice_number = neu.invoice_number
       where t.company_id = betrieb
         and t.id = any(kennungen)
         and t.is_billed = false;
      get diagnostics gesperrt = row_count;
    elsif belegart = 'material_order' then
      update public.material_orders m
         set is_billed = true, invoice_number = neu.invoice_number
       where m.company_id = betrieb
         and m.id = any(kennungen)
         and m.is_billed = false;
      get diagnostics gesperrt = row_count;
    elsif belegart = 'work_sheet' then
      -- Scheine tragen keinen Verrechnungsstand; über sie wacht
      -- `app.beleg_nur_einmal` an der Abdeckung. Gezählt wird hier nur, ob
      -- jeder Schein zu diesem Betrieb gehört (M01e, siehe oben).
      select count(*) into gesperrt
        from public.work_sheets s
       where s.company_id = betrieb
         and s.id = any(kennungen);
    elsif belegart = 'wartung' then
      -- Wie beim Schein: kein Verrechnungsstand an der Wartung, der Wächter
      -- zählt die Durchgänge. Hier nur: die Wartung gehört zu diesem Betrieb.
      select count(*) into gesperrt
        from public.wartungen w
       where w.company_id = betrieb
         and w.id = any(kennungen);
    elsif belegart = 'ruest_position' then
      -- NEU (M2): eine eingeladene Rüstlistenposition über ihre feste
      -- Kennung (`beleg_id`); auch sie trägt keinen Verrechnungsstand, über
      -- sie wacht `app.beleg_nur_einmal`. Hier nur: sie gehört zum Betrieb.
      select count(*) into gesperrt
        from public.einsatz_material_positionen p
       where p.company_id = betrieb
         and p.beleg_id = any(kennungen);
    else
      -- Eine unbekannte Art weist der Check der Abdeckung ab.
      gesperrt := cardinality(kennungen);
    end if;

    if gesperrt <> cardinality(kennungen) then
      raise exception 'Ein Teil der Belege ist inzwischen verrechnet oder gehört nicht zu diesem Betrieb — die Rechnung ist nicht angelegt und nichts ist gesperrt. Bitte die Positionen neu zusammenstellen.'
        using errcode = '23505';
    end if;

    -- NEU (E-F5): Scheine und Rüstpositionen tragen keinen Verrechnungsstand — hier fiele der doppelte nicht auf.
    if sammel is not null and belegart <> 'wartung' and exists (
      select 1 from public.invoice_coverage c where c.invoice_id = kennung and c.art = belegart and c.ziel_id = any(kennungen)
    ) then
      raise exception 'Ein Beleg steht in zwei Baustellen dieser Sammelrechnung — bitte neu zusammenstellen.' using errcode = '23505';
    end if;
    insert into public.invoice_coverage (company_id, invoice_id, art, ziel_id, project_number)
    select betrieb, kennung, belegart, k, baustelle from unnest(kennungen) k;
  end loop;

  perform set_config('app.rechnung_legt', '', true);
  return kennung;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rechnung_ausstellen(p_kopf jsonb, p_positionen jsonb, p_belege jsonb, p_praefix text, p_jahr integer DEFAULT NULL::integer, p_wunsch integer DEFAULT NULL::integer, p_datum_ausdruecklich boolean DEFAULT false, p_versuch uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  betrieb text := app.betrieb();
  heute date := (now() at time zone 'Europe/Vienna')::date;
  datum date;
  jahr integer;
  lfd integer;
  nummer text;
  kennung uuid;
  schon record;
begin
  if p_versuch is not null then
    if betrieb is null or not app.angemeldet() then
      raise exception 'Nicht angemeldet' using errcode = '42501';
    end if;
    /*
      DERSELBE VERSUCH ENTSTEHT NUR EINMAL (G2). Die Sperre wartet auf einen
      gleichen Aufruf, der noch läuft, und auf eine laufende Klärung; danach
      wird mit deren Ergebnis entschieden.
    */
    perform app.rechnungsversuch_sperren(betrieb, p_versuch);
    select i.id, i.invoice_number, i.invoice_date, i.due_date, i.skonto_bis into schon
      from public.invoices i
     where i.company_id = betrieb and i.erstellungsversuch = p_versuch;
    if found then
      return jsonb_build_object('id', schon.id, 'invoice_number', schon.invoice_number,
                                'invoice_date', schon.invoice_date, 'due_date', schon.due_date, 'skonto_bis', schon.skonto_bis, 'bereits', true);
    end if;
    if app.rechnungsversuch_ohne_beleg(betrieb, p_versuch) then
      raise exception 'Dieser Erstellungsversuch ist bereits als „nicht entstanden“ geklärt — es wurde keine Rechnung angelegt. Bitte neu erstellen.'
        using errcode = '22023';
    end if;
  end if;

  -- `p_jahr` zählt nicht mehr: das Jahr folgt dem Rechnungsdatum (G5).
  datum := coalesce(nullif(p_kopf ->> 'invoice_date', '')::date, heute);
  if datum <> heute and not coalesce(p_datum_ausdruecklich, false) then
    raise exception 'Das Datum dieses Geräts (%) ist nicht der heutige Tag (%). Die Rechnung ist nicht angelegt, keine Nummer verbraucht — bitte Datum und Uhrzeit des Geräts prüfen und neu laden.',
      to_char(datum, 'DD.MM.YYYY'), to_char(heute, 'DD.MM.YYYY')
      using errcode = '22023';
  end if;
  jahr := extract(year from datum)::integer;
  -- Zahlungsziel und Skontofrist zählen ab DIESEM Tag, nicht ab dem des Geräts (Grenze 30).
  p_kopf := coalesce(p_kopf, '{}'::jsonb) || app.rechnungsfristen(p_kopf, datum);

  -- Die Nummer entsteht nur hier, mit ihrer Rechnung (G11).
  -- NEU (Dezember 2026, G4): erst die Baustelle sperren wie der Storno, dann den Zähler.
  -- NEU (E-F5): bei der Sammelrechnung alle ihre Baustellen.
  perform app.rechnungsbaustellen_sperren(betrieb, array[p_kopf ->> 'project_number'] || case
    when jsonb_typeof(p_kopf -> 'baustellen') = 'array'
    then array(select b ->> 'projectNumber' from jsonb_array_elements(p_kopf -> 'baustellen') b) end);
  lfd := app.rechnungsnummer_ziehen(jahr, p_wunsch);
  nummer := app.rechnungsnummer_text(p_praefix, jahr, lfd);

  /*
    DER MERKER FÜR `rechnung_anlegen` (Durchsicht 23.11.2026, N-G-1): nur die
    hier gezogene Nummer wird angenommen. Transaktionslokal — er endet mit
    diesem Aufruf und reicht in keinen anderen hinüber.
  */
  perform set_config('app.rechnungsnummer_gezogen', nummer, true);
  kennung := public.rechnung_anlegen(
    coalesce(p_kopf, '{}'::jsonb)
      || jsonb_build_object('invoice_number', nummer, 'invoice_date', datum,
                            'erstellungsversuch', p_versuch),
    p_positionen,
    p_belege);
  perform set_config('app.rechnungsnummer_gezogen', '', true);

  return jsonb_build_object('id', kennung, 'invoice_number', nummer, 'invoice_date', datum,
                            'due_date', p_kopf -> 'due_date', 'skonto_bis', p_kopf -> 'skonto_bis', 'bereits', false);
end;
$function$;

CREATE OR REPLACE FUNCTION public.rechnung_stornieren(p_id uuid, p_grund text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  getroffen integer;
  betrieb text;
begin
  /*
    NEU (Dezember 2026, G4): DIESELBE SPERRE JE BAUSTELLE wie beim Anlegen
    einer Schluss-, Anzahlungs- oder Teilrechnung (`app.vorrechnungen_pruefen`),
    und vor der Prüfung darunter. Erst die Rechnung, dann die Baustelle — wie
    `rechnung_ersetzen` und `rechnung_storno_aufheben`; in umgekehrter Folge
    warteten zwei Vorgänge aufeinander.
  */
  select i.company_id into betrieb
    from public.invoices i
   where i.id = p_id and i.company_id = app.betrieb()
     for update;
  if betrieb is not null then
    -- NEU (E-F5): alle Baustellen der Rechnung.
    perform app.rechnungsbaustellen_sperren(betrieb,
      array(select b.project_number from app.rechnung_baustellen b where b.invoice_id = p_id));
  end if;

  if exists (
    select 1
      from public.invoices i
     where i.company_id = app.betrieb()
       and i.id is distinct from p_id
       and i.payment_status is distinct from 'Storniert'
       and i.vorrechnungen @> jsonb_build_array(jsonb_build_object('invoiceId', p_id::text))
  ) then
    raise exception 'Diese Rechnung ist auf einer anderen abgezogen — erst diese stornieren'
      using errcode = '42501';
  end if;

  perform set_config('app.zahlstand', 'ja', true);
  update public.invoices
     set payment_status = 'Storniert',
         cancellation_note = p_grund,
         cancelled_at = now()
   where id = p_id
     and company_id = app.betrieb()
     and payment_status <> 'Storniert';
  /*
    `get diagnostics` LIEST DIE LETZTE ANWEISUNG — deshalb steht es vor dem
    Zurücksetzen des Merkers (siehe `20260919120000_zahlungseingaenge.sql`).
  */
  get diagnostics getroffen = row_count;
  perform set_config('app.zahlstand', '', true);

  if getroffen = 0 then
    if exists (select 1 from public.invoices i
                where i.id = p_id and i.company_id = app.betrieb()) then
      raise exception 'Diese Rechnung ist bereits storniert' using errcode = '22023';
    end if;
    raise exception 'Diese Rechnung gibt es nicht' using errcode = 'P0002';
  end if;

  update public.time_entries t
     set is_billed = false, invoice_number = null
    from public.invoice_coverage c
   where c.invoice_id = p_id and c.art = 'time_entry' and t.id = c.ziel_id;

  update public.material_orders m
     set is_billed = false, invoice_number = null
    from public.invoice_coverage c
   where c.invoice_id = p_id and c.art = 'material_order' and m.id = c.ziel_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rechnung_storno_aufheben(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  nummer text;
  storniert_am timestamptz;
  woanders text;
  baustelle text;
  wartung uuid;
  verrechnet integer;
  zuletzt text;
begin
  select i.invoice_number, i.cancelled_at, i.project_number into nummer, storniert_am, baustelle
    from public.invoices i
   where i.id = p_id and i.company_id = app.betrieb() and i.payment_status = 'Storniert';
  if nummer is null then
    raise exception 'Diese Rechnung gibt es nicht, oder sie ist nicht storniert' using errcode = 'P0002';
  end if;

  if storniert_am is null
     or (storniert_am at time zone 'Europe/Vienna')::date <> (now() at time zone 'Europe/Vienna')::date then
    raise exception 'Ein Storno lässt sich nur am selben Tag aufheben — danach steht er in der Buchhaltung. Für die Leistung bitte eine neue Rechnung stellen.'
      using errcode = '42501';
  end if;

  /*
    NEU (E-F5): EINE ANZAHLUNG, DIE SEIT DEM STORNO DAZUKAM, zieht die
    Sammelrechnung so wenig ab wie eine davor. Gesperrt wie beim Storno: erst
    die Rechnung, dann ihre Baustellen.
  */
  perform 1 from public.invoices i where i.id = p_id and i.baustellen is not null for update;
  if found then
    perform app.rechnungsbaustellen_sperren(app.betrieb(),
      array(select b.project_number from app.rechnung_baustellen b where b.invoice_id = p_id));
    perform app.sammelrechnung_ohne_anzahlung(
      array(select b.project_number from app.rechnung_baustellen b where b.invoice_id = p_id));
  end if;

  select coalesce(t.invoice_number, m.invoice_number) into woanders
    from public.invoice_coverage c
    left join public.time_entries t on c.art = 'time_entry' and t.id = c.ziel_id
    left join public.material_orders m on c.art = 'material_order' and m.id = c.ziel_id
   where c.invoice_id = p_id
     and coalesce(t.is_billed, m.is_billed, false)
     and coalesce(t.invoice_number, m.invoice_number) is distinct from nummer
   limit 1;

  if woanders is null then
    select i.invoice_number into woanders
      from public.invoice_coverage c
      join public.invoice_coverage anders
        on anders.company_id = c.company_id
       and anders.art = c.art
       and anders.ziel_id = c.ziel_id
       and anders.invoice_id <> c.invoice_id
      join public.invoices i on i.id = anders.invoice_id
     where c.invoice_id = p_id
       and c.art <> 'wartung'
       and i.payment_status <> 'Storniert'
     limit 1;
  end if;

  /*
    DIE WARTUNG ZÄHLT IHRE DURCHGÄNGE (M01e). Dieselbe Wartung steht zu Recht
    auf mehreren gültigen Rechnungen — eine je Durchgang. Der Storno bleibt
    nur, wenn die Durchgänge dieser Baustelle inzwischen alle auf anderen
    gültigen Rechnungen stehen. Gesperrt wie beim Anlegen, damit nicht im
    selben Augenblick eine neue Rechnung denselben Durchgang nimmt.
  */
  if woanders is null then
    -- NEU (E-F5): je Baustelle, der die Wartung auf einer Sammelrechnung zugeordnet ist.
    for wartung, baustelle in
      select c.ziel_id, coalesce(c.project_number, i.project_number)
        from public.invoice_coverage c
        join public.invoices i on i.id = c.invoice_id
       where c.invoice_id = p_id and c.art = 'wartung'
       order by c.ziel_id
    loop
      perform pg_advisory_xact_lock(
        hashtextextended('rechnungsbeleg:wartung:' || wartung::text, 0));
      select count(*), (array_agg(i.invoice_number order by i.invoice_date desc, i.invoice_number desc))[1]
        into verrechnet, zuletzt
        from public.invoice_coverage c
        join public.invoices i on i.id = c.invoice_id
       where c.company_id = app.betrieb()
         and c.art = 'wartung'
         and c.ziel_id = wartung
         and c.invoice_id <> p_id
         and i.payment_status <> 'Storniert'
         and app.baustelle_wie_js(coalesce(c.project_number, i.project_number)) = app.baustelle_wie_js(baustelle);
      if verrechnet >= greatest(coalesce(app.wartung_durchgaenge(wartung, baustelle), 0), 1) then
        woanders := zuletzt;
        exit;
      end if;
    end loop;
  end if;

  if woanders is not null then
    raise exception 'Die Leistung dieser Rechnung steht inzwischen auf %. Der Storno bleibt — sonst hinge sie an zwei Rechnungen.', woanders
      using errcode = '42501';
  end if;

  perform set_config('app.zahlstand', 'ja', true);
  update public.invoices
     set payment_status = 'Offen',
         cancellation_note = null,
         cancelled_at = null
   where id = p_id and company_id = app.betrieb();
  perform set_config('app.zahlstand', '', true);

  update public.time_entries t
     set is_billed = true, invoice_number = nummer
    from public.invoice_coverage c
   where c.invoice_id = p_id and c.art = 'time_entry' and t.id = c.ziel_id;

  update public.material_orders m
     set is_billed = true, invoice_number = nummer
    from public.invoice_coverage c
   where c.invoice_id = p_id and c.art = 'material_order' and m.id = c.ziel_id;

  -- Und jetzt das, was die Zahlungen sagen.
  perform app.zahlstand_setzen(p_id);
end;
$function$;

CREATE OR REPLACE FUNCTION app.beleg_nur_einmal()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  schon text;
  baustelle text;
  durchgaenge integer;
  verrechnet integer;
begin
  if app.ist_dienst() then
    return new;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('rechnungsbeleg:' || new.art || ':' || new.ziel_id::text, 0));

  if new.art = 'wartung' then
    -- NEU (E-F5): auf einer Sammelrechnung nennt die Abdeckung ihre Baustelle.
    select coalesce(new.project_number, i.project_number) into baustelle
      from public.invoices i
     where i.id = new.invoice_id;
    durchgaenge := coalesce(app.wartung_durchgaenge(new.ziel_id, baustelle), 0);
    if durchgaenge = 0 then
      raise exception 'Diese Wartung ist auf der Baustelle % weder eingeplant noch ausgeführt — auf deren Rechnung kommt sie nicht.', baustelle
        using errcode = '22023';
    end if;

    select count(*), (array_agg(i.invoice_number order by i.invoice_date desc, i.invoice_number desc))[1]
      into verrechnet, schon
      from public.invoice_coverage c
      join public.invoices i on i.id = c.invoice_id
     where c.company_id = new.company_id
       and c.art = 'wartung'
       and c.ziel_id = new.ziel_id
       and c.invoice_id <> new.invoice_id
       and i.payment_status <> 'Storniert'
       and app.baustelle_wie_js(coalesce(c.project_number, i.project_number)) = app.baustelle_wie_js(baustelle);

    if verrechnet >= durchgaenge then
      raise exception 'Diese Wartung steht für diesen Durchgang schon auf der Rechnung % — ein zweites Mal wird sie nicht verrechnet.', schon
        using errcode = '23505';
    end if;
    return new;
  end if;

  select i.invoice_number into schon
    from public.invoice_coverage c
    join public.invoices i on i.id = c.invoice_id
   where c.company_id = new.company_id
     and c.art = new.art
     and c.ziel_id = new.ziel_id
     and c.invoice_id <> new.invoice_id
     and i.payment_status <> 'Storniert'
   limit 1;

  if schon is not null then
    raise exception 'Dieser Beleg steht schon auf der Rechnung % — ein zweites Mal wird er nicht verrechnet.', schon
      using errcode = '23505';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION app.pauschale_nur_einmal()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  schluessel text;
  kennung uuid;
  modus text;
  pauschal text[] := '{}';
  arten text[] := '{}';
  vorhanden text;
begin
  if app.ist_dienst() or coalesce(new.art, 'einzel') not in ('einzel', 'schluss')
     or new.payment_status = 'Storniert' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.payment_status is distinct from 'Storniert' then
    return new;
  end if;

  /*
    NEU (E-F5): JEDE BAUSTELLE DER RECHNUNG, bei der Sammelrechnung also alle.
    Dieselbe Sperre je Baustelle wie `app.vorrechnungen_pruefen` und
    `app.eine_schlussrechnung`, für alle in fester Reihenfolge und vor der
    ersten Prüfung.
  */
  perform app.rechnungsbaustellen_sperren(new.company_id, case when new.baustellen is null then array[new.project_number]
    else array(select b ->> 'projectNumber' from jsonb_array_elements(new.baustellen) b) end);
  for schluessel, kennung in
    select lower(regexp_replace(trim(coalesce(q.nummer, '')), '^PR-', '', 'i')), q.id
      from (select new.project_number as nummer, new.project_id as id where new.baustellen is null
            union all
            select b ->> 'projectNumber', (b ->> 'projectId')::uuid from jsonb_array_elements(new.baustellen) b) q
  loop
    if schluessel = '' then
      continue;
    end if;
    if new.baustellen is not null then
      select p.billing_mode into modus from public.projects p where p.id = kennung and p.company_id = new.company_id;
    else
      select p.billing_mode into modus
        from public.projects p
       where p.company_id = new.company_id
         and (p.id = kennung
              or lower(regexp_replace(trim(p.project_number), '^PR-', '', 'i')) = schluessel)
       order by (p.id = kennung) desc
       limit 1;
    end if;
    if coalesce(modus, 'Regie') in ('Pauschal', 'Einheitspreis') then
      pauschal := pauschal || schluessel;
      arten := arten || modus;
    end if;
  end loop;
  if cardinality(pauschal) = 0 then
    return new;
  end if;

  -- In einem Zug für alle: je Baustelle einzeln ginge jede durch sämtliche Rechnungen des Betriebs.
  select q.schluessel, string_agg(distinct q.invoice_number, ', ' order by q.invoice_number) into schluessel, vorhanden
    from (select i.invoice_number, lower(regexp_replace(trim(coalesce(b.project_number, '')), '^PR-', '', 'i')) as schluessel
            from public.invoices i
            join app.rechnung_baustellen b on b.invoice_id = i.id
           where i.company_id = new.company_id
             and i.id is distinct from new.id
             and coalesce(i.art, 'einzel') not in ('anzahlung', 'teil')
             and i.payment_status is distinct from 'Storniert') q
   where q.schluessel = any (pauschal)
   group by q.schluessel
   order by q.schluessel
   limit 1;
  if vorhanden is not null then
    raise exception '%baustelle%: die Leistung ist mit % bereits verrechnet. Mehrarbeit außerhalb des Angebots verrechnet, wer die Baustelle in der Akte auf „Regie“ stellt — oder % stornieren und neu ausstellen.',
      case when arten[array_position(pauschal, schluessel)] = 'Einheitspreis' then 'Einheitspreis' else 'Pauschal' end,
      case when new.baustellen is null then '' else ' ' || schluessel end, vorhanden, vorhanden
      using errcode = '23514';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION app.vorrechnungen_pruefen()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  /*
    NEU (Durchsicht 09.11.2026): GILT DIE RECHNUNG AB JETZT? Beim Anlegen
    und beim Aufheben eines Stornos — dann gelten dieselben Prüfungen.
  */
  neu_gueltig boolean := tg_op = 'INSERT';
  -- Die Baustelle in beiden Schreibweisen der Nummer, wie `app.eine_schlussrechnung`.
  schluessel text := lower(regexp_replace(trim(coalesce(new.project_number, '')), '^PR-', '', 'i'));
  schluss text;
  eintrag jsonb;
  kennung uuid;
  bezogen public.invoices;
  belegt integer;
  doppelt integer;
  summe_netto numeric(12,2) := 0;
  summe_vat numeric(12,2) := 0;
  summe_brutto numeric(12,2) := 0;
  fehlend text;
  -- NEU (E-B9): wem diese und die abgezogene Rechnung gelten.
  empfaenger uuid := coalesce(new.customer_id, (select p.customer_id from public.projects p where p.id = new.project_id));
  empfaenger_bezogen uuid;
  /*
    NEU (Durchsicht 23.11.2026, G-14): DER SATZ DES BETRIEBS für Rechnungen
    ohne gespeicherten Satz (Altdaten) — wie die App (`alt.vatRate ?? Satz
    des Betriebs`). Ein Vergleich mit leer wiese sonst den Abzug jeder
    alten Anzahlung ab.
  */
  satz_betrieb numeric := coalesce(
    (select nullif(c.rates ->> 'vatRate', '')::numeric from public.companies c where c.id = new.company_id), 0.2);
begin
  if tg_op = 'UPDATE' then
    neu_gueltig := old.payment_status = 'Storniert' and new.payment_status is distinct from 'Storniert';
  end if;

  /*
    DIESELBE SPERRE WIE `app.eine_schlussrechnung`, aber VOR der Prüfung
    der Vorrechnungen. Sonst sähe eine Schlussrechnung die Anzahlung nicht,
    die im selben Augenblick angelegt wird, und die Anzahlung die
    Schlussrechnung nicht — beide gingen durch, keine zöge die andere ab.
  */
  if neu_gueltig and not app.ist_dienst() and coalesce(new.art, 'einzel') in ('schluss', 'anzahlung', 'teil') then
    perform pg_advisory_xact_lock(hashtext('schlussrechnung:' || new.company_id || ':' || schluessel));
  end if;

  /*
    NEU (Durchsicht 09.11.2026): NACH DER SCHLUSSRECHNUNG KEINE ANZAHLUNGS-
    ODER TEILRECHNUNG MEHR, die sie nicht abzieht — weder neu noch durch
    das Aufheben eines Stornos.

    Die Schlussrechnung prüft beim Anlegen, dass sie abzieht, was vor ihr
    kam (unten). Was danach als Anzahlung oder Teilbetrag hinausginge, zöge
    niemand mehr ab, und seine Umsatzsteuer stünde zweimal auf Belegen
    desselben Betriebs (§ 11 Abs 12 UStG). Ebenso eine stornierte Anzahlung,
    deren Storno aufgehoben wird, nachdem eine neue Schlussrechnung ohne sie
    ausgestellt ist. Was nach der Schlussrechnung geleistet wird, geht als
    Rechnung; soll sie die Anzahlung abziehen, wird sie storniert und neu
    ausgestellt. Bestehende Daten bleiben, der Dienstschlüssel ist
    ausgenommen.
  */
  if neu_gueltig and not app.ist_dienst() and new.art in ('anzahlung', 'teil')
     and new.payment_status is distinct from 'Storniert' then
    select string_agg(s.invoice_number, ', ' order by s.invoice_number) into schluss
      from public.invoices s
     where s.company_id = new.company_id
       and s.id is distinct from new.id
       and s.art = 'schluss'
       and s.payment_status is distinct from 'Storniert'
       and lower(regexp_replace(trim(coalesce(s.project_number, '')), '^PR-', '', 'i')) = schluessel
       and not coalesce(s.vorrechnungen, '[]'::jsonb)
             @> jsonb_build_array(jsonb_build_object('invoiceId', new.id::text));
    if schluss is not null then
      raise exception 'Für diese Baustelle gibt es schon die Schlussrechnung %. Eine Anzahlungs- oder Teilrechnung danach zöge sie nicht mehr ab (§ 11 Abs 12 UStG) — was danach geleistet wurde, geht als Rechnung; sonst zuerst % stornieren.', schluss, schluss
        using errcode = '23514';
    end if;
  end if;

  /*
    NEU (Testbericht 30.09.2026, K2): EINE SCHLUSSRECHNUNG ZIEHT AB, WAS
    ABZUZIEHEN IST — und zwar ohne dass jemand daran denken muss.

    Bis hierher war der Abzug ein Häkchen, das niemand vorauswählte. Im
    Pilotbetrieb ging RE-2026-1502 ohne die Anzahlung RE-2026-1501 hinaus:
    der Kunde sollte 12.765,48 € für einen Auftrag über 9.819,60 € zahlen,
    und die Umsatzsteuer der Anzahlung stand zweimal auf Belegen desselben
    Betriebs (§ 11 Abs 12 UStG). Alles dahinter — PDF, offene Posten,
    Skonto, Mahnlauf, Nachkalkulation, BMD — rechnete richtig, aber mit dem,
    was es bekam.

    ABZUZIEHEN IST jede Anzahlungs- und Teilrechnung derselben Baustelle, die
    gültig ist, keine Belege verbraucht hat, noch auf keiner anderen
    Schlussrechnung steht und dieselbe Steuerbehandlung trägt — genau die,
    die die Maske zum Abzug anbietet. Eine mit anderer Steuerbehandlung
    lässt sich gar nicht abziehen (unten); sie gehört berichtigt, und die
    Maske sagt das.

    Nur beim Anlegen und beim Aufheben eines Stornos (seit 09.11.2026), nicht
    für den Dienstschlüssel: ein zurückgespielter Bestand ist, wie er war.
  */
  if neu_gueltig and not app.ist_dienst() and new.art = 'schluss' then
    select string_agg(i.invoice_number, ', ' order by i.invoice_number) into fehlend
      from public.invoices i
     where i.company_id = new.company_id
       and i.project_number = new.project_number
       and i.id is distinct from new.id
       and i.art in ('anzahlung', 'teil')
       and i.payment_status is distinct from 'Storniert'
       and not (i.korrektur_brutto > 0 and i.korrektur_brutto = i.total_brutto)
       and coalesce(i.reverse_charge, false) = coalesce(new.reverse_charge, false)
       -- NEU (G-14): und denselben Steuersatz — dieselbe Regel wie unten und in der App (`nachSteuer`).
       and (coalesce(new.reverse_charge, false)
            or coalesce(i.vat_rate, satz_betrieb) = coalesce(new.vat_rate, satz_betrieb))
       -- Eine Wartung verbraucht keinen Beleg im Sinn des Abzugs (M01e, siehe oben).
       and not exists (select 1 from public.invoice_coverage c
                        where c.invoice_id = i.id and c.art <> 'wartung')
       and not exists (
         select 1 from public.invoices a
          where a.company_id = i.company_id
            and a.payment_status is distinct from 'Storniert'
            and a.vorrechnungen @> jsonb_build_array(jsonb_build_object('invoiceId', i.id::text)))
       and not coalesce(new.vorrechnungen, '[]'::jsonb)
             @> jsonb_build_array(jsonb_build_object('invoiceId', i.id::text));
    if fehlend is not null then
      raise exception 'Die Schlussrechnung muss abziehen, was auf dieser Baustelle schon verrechnet ist: % (§ 11 Abs 12 UStG)', fehlend
        using errcode = '42501';
    end if;
  end if;

  if new.vorrechnungen is null or jsonb_array_length(new.vorrechnungen) = 0 then
    /*
      OHNE ABZUG KEINE GESAMTLEISTUNG. Stünde sie allein da, gäbe es zwei
      Zahlen für dieselbe Sache — und beim nächsten Rechenweg wäre offen,
      welche gilt.
    */
    if new.gesamt_netto is not null or new.gesamt_vat is not null
       or new.gesamt_brutto is not null then
      raise exception 'Eine Gesamtleistung ohne abgezogene Vorrechnung wäre dasselbe wie der Rechnungsbetrag'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if new.gesamt_netto is null or new.gesamt_vat is null or new.gesamt_brutto is null then
    raise exception 'Wer abzieht, muss sagen, wovon — die Gesamtleistung fehlt'
      using errcode = '42501';
  end if;

  for eintrag in select * from jsonb_array_elements(new.vorrechnungen) loop
    kennung := (eintrag ->> 'invoiceId')::uuid;

    select * into bezogen
      from public.invoices i
     where i.id = kennung
       and i.company_id = new.company_id
       and i.project_number = new.project_number;
    if not found then
      raise exception 'Abgezogen werden kann nur eine Rechnung desselben Betriebs auf derselben Baustelle'
        using errcode = '42501';
    end if;

    -- NEU (E-F5): sie trägt auch Beträge anderer Baustellen; abgezogen würde fremde Leistung.
    if bezogen.baustellen is not null then
      raise exception 'Die Rechnung % ist eine Sammelrechnung über mehrere Baustellen — abziehen lässt sie sich nicht.', bezogen.invoice_number
        using errcode = '42501';
    end if;

    /*
      NEU (Prüflauf 25.09.2026, P2-08 und P2-15) — nur beim Anlegen und
      beim Aufheben eines Stornos (seit 09.11.2026: sonst zöge eine wieder
      gültige Schlussrechnung eine inzwischen stornierte Anzahlung ab), und
      nicht für den Dienstschlüssel: ein zurückgespielter Bestand ist, wie er
      war, und eine später stornierte Anzahlung auf einer längst stornierten
      Schlussrechnung ist dort kein Fehler, sondern Geschichte.

      EINE STORNIERTE RECHNUNG WIRD NICHT ABGEZOGEN. Sie fordert nichts
      mehr; ihr Betrag vom Rest abgezogen hiesse, dem Kunden eine Zahlung
      gutzuschreiben, die es nicht gibt.

      ANZAHLUNG UND SCHLUSSRECHNUNG TRAGEN DIESELBE STEUERBEHANDLUNG. Eine
      Anzahlung mit 20 % USt auf einer Schlussrechnung mit Übergang der
      Steuerschuld abzuziehen, zöge ihre Steuer von einem Betrag ohne Steuer
      ab — die Restforderung wäre um genau diese Steuer zu niedrig, und die
      ausgewiesene Steuer der Anzahlung bliebe unberichtigt stehen (§ 11
      Abs 12 UStG). Umgekehrt ebenso. Ein solcher Fall gehört berichtigt,
      nicht verrechnet.
    */
    if neu_gueltig and not app.ist_dienst() then
      if bezogen.payment_status = 'Storniert' then
        raise exception 'Die Rechnung % ist storniert — abgezogen werden kann nur eine gültige Rechnung', bezogen.invoice_number
          using errcode = '42501';
      end if;
      /*
        NEU (E-B9): UND DENSELBEN EMPFÄNGER. Die Anzahlung des Vermieters von
        der Schlussrechnung an den Mieter abgezogen hieße, dem einen eine
        Zahlung des anderen gutzuschreiben, und die Umsatzsteuer der Anzahlung
        stünde auf einem Beleg, den ihr Empfänger nie bekommt.
      */
      empfaenger_bezogen := coalesce(bezogen.customer_id, (select p.customer_id from public.projects p where p.id = bezogen.project_id));
      -- Weder die Rechnung noch ihre Baustelle nennt einen Kunden im Stamm (Altbestand): dann entscheidet der Name.
      if empfaenger_bezogen <> empfaenger
         or (empfaenger_bezogen is null and empfaenger is not null
             and lower(btrim(bezogen.customer_name)) <> lower(btrim(new.customer_name))) then
        raise exception 'Die Rechnung % ging an %, diese geht an %. Anzahlung und Schlussrechnung brauchen denselben Empfänger — bitte denselben wählen oder % stornieren und an den richtigen neu ausstellen.',
          bezogen.invoice_number, bezogen.customer_name, new.customer_name, bezogen.invoice_number
          using errcode = '42501';
      end if;
      if bezogen.reverse_charge is distinct from coalesce(new.reverse_charge, false) then
        raise exception 'Die Rechnung % ist % ausgestellt, diese %. Anzahlung und Schlussrechnung brauchen dieselbe Steuerbehandlung — sonst stimmt die abgezogene Umsatzsteuer nicht.',
          bezogen.invoice_number,
          case when bezogen.reverse_charge then 'mit Übergang der Steuerschuld' else 'mit Umsatzsteuer' end,
          case when coalesce(new.reverse_charge, false) then 'mit Übergang der Steuerschuld' else 'mit Umsatzsteuer' end
          using errcode = '42501';
      end if;
      /*
        NEU (Durchsicht 23.11.2026, G-14): UND DENSELBEN STEUERSATZ. Eine
        Anzahlung mit 0 % (Kleinunternehmer) von einer Schlussrechnung mit
        20 % abgezogen ergab 2.000 € Steuer auf 7.000 € Netto — die Steuer
        der Restforderung stimmte nicht mehr. Wie bei der Steuerbehandlung:
        berichtigen, nicht verrechnen. Beim Übergang der Steuerschuld trägt
        keine der beiden eine Steuer.
      */
      if not coalesce(new.reverse_charge, false)
         and coalesce(bezogen.vat_rate, satz_betrieb) is distinct from coalesce(new.vat_rate, satz_betrieb) then
        raise exception 'Die Rechnung % ist mit % %% Umsatzsteuer ausgestellt, diese mit % %%. Anzahlung und Schlussrechnung brauchen denselben Steuersatz — sonst stimmt die abgezogene Umsatzsteuer nicht. Das gehört mit der Kanzlei berichtigt.',
          bezogen.invoice_number,
          trim(to_char(coalesce(bezogen.vat_rate, satz_betrieb) * 100, 'FM990D##')),
          trim(to_char(coalesce(new.vat_rate, satz_betrieb) * 100, 'FM990D##'))
          using errcode = '42501';
      end if;
    end if;

    /*
      NUR WAS KEINE BELEGE VERBRAUCHT HAT, WIRD ABGEZOGEN — und das ist die
      Falle, an der eine Schlussrechnung sonst doppelt kürzt.

      Eine Teilrechnung über einen abgeschlossenen Bauabschnitt hat die
      Zeiteinträge und Scheine dieses Abschnitts verbraucht: sie sind als
      verrechnet markiert und tauchen in der Schlussrechnung gar nicht mehr
      auf. Ihre Summe ist also schon heraussen. Zöge man sie zusätzlich ab,
      fehlte sie zweimal — und der Betrieb stellte seine eigene Leistung dem
      Kunden gut.

      Eine Anzahlung verbraucht nichts: sie ist Geld auf Rechnung einer
      Leistung, die noch kommt. Sie MUSS abgezogen werden, sonst steht ihre
      Steuer zweimal auf Belegen desselben Betriebs.
    */
    select count(*) into belegt
      from public.invoice_coverage c
     where c.invoice_id = kennung
       and c.art <> 'wartung';
    if belegt > 0 then
      raise exception 'Diese Rechnung hat Belege verbraucht — ihre Leistung steht in der Schlussrechnung gar nicht mehr, ein Abzug zöge sie doppelt ab'
        using errcode = '42501';
    end if;

    if new.payment_status = 'Storniert' then
      bezogen.total_netto := (eintrag ->> 'netto')::numeric;
      bezogen.total_vat := (eintrag ->> 'vat')::numeric;
      bezogen.total_brutto := (eintrag ->> 'brutto')::numeric;
    else
      bezogen.total_netto := bezogen.total_netto - bezogen.korrektur_netto;
      bezogen.total_vat := bezogen.total_vat - bezogen.korrektur_vat;
      bezogen.total_brutto := bezogen.total_brutto - bezogen.korrektur_brutto;
    end if;
    /*
      DIE KOPIE MUSS DIE ORIGINALBETRÄGE TRAGEN. Sie steht auf dem Beleg und
      wird nie wieder nachgerechnet — ein Zahlendreher hier wäre ein
      Zahlendreher für immer.
    */
    if (eintrag ->> 'netto')::numeric is distinct from bezogen.total_netto
       or (eintrag ->> 'vat')::numeric is distinct from bezogen.total_vat
       or (eintrag ->> 'brutto')::numeric is distinct from bezogen.total_brutto then
      raise exception 'Der abgezogene Betrag stimmt nicht mit der abgezogenen Rechnung überein'
        using errcode = '42501';
    end if;

    select count(*) into doppelt
      from public.invoices i
     where i.company_id = new.company_id
       and i.id is distinct from new.id
       and i.payment_status is distinct from 'Storniert'
       and i.vorrechnungen @> jsonb_build_array(jsonb_build_object('invoiceId', kennung::text));
    if doppelt > 0 then
      raise exception 'Diese Rechnung ist bereits auf einer anderen Schlussrechnung abgezogen'
        using errcode = '42501';
    end if;

    summe_netto := summe_netto + bezogen.total_netto;
    summe_vat := summe_vat + bezogen.total_vat;
    summe_brutto := summe_brutto + bezogen.total_brutto;
  end loop;

  if new.total_netto is distinct from new.gesamt_netto - summe_netto
     or new.total_vat is distinct from new.gesamt_vat - summe_vat
     or new.total_brutto is distinct from new.gesamt_brutto - summe_brutto then
    raise exception 'Der Rechnungsbetrag ist nicht die Gesamtleistung abzüglich der Vorrechnungen'
      using errcode = '42501';
  end if;

  /*
    EINE NEGATIVE SCHLUSSRECHNUNG IST EINE GUTSCHRIFT, und die kann diese App
    noch nicht: der Zahlungsstand, die offenen Posten und der Mahnlauf rechnen
    alle mit einer Forderung, die man begleichen kann.

    Abgewiesen statt auf null gekappt. Gekappt verschwände der Betrag, den der
    Betrieb dem Kunden zurückschuldet — lautlos und zu seinen Gunsten.
  */
  if new.total_brutto < 0 then
    raise exception 'Die Vorrechnungen übersteigen die Gesamtleistung. Bitte zuerst eine Anzahlungsrechnung mit einer Rechnungskorrektur mindern.'
      using errcode = '42501';
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION app.scheine_verrechnet_kern(p_betrieb text, p_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with recursive s as (
    select w.id, w.status, w.datum,
           lower(regexp_replace(btrim(coalesce(w.project_number, '')), '^pr-', '', 'i')) as nr
      from public.work_sheets w
     where w.company_id = p_betrieb
       and (p_ids is null or w.id = any (p_ids))
       and (p_ids is not null or w.status = 'Unterschrieben')
  ),
  gueltig as (
    -- NEU (E-F5): je Baustelle der Rechnung eine Zeile, mit deren Zeitraum.
    select i.id, coalesce(i.art, 'einzel') as art, b.leistung_von,
           coalesce(b.leistung_bis, i.invoice_date) as bis,
           lower(regexp_replace(btrim(coalesce(b.project_number, '')), '^pr-', '', 'i')) as nr
      from public.invoices i
      join app.rechnung_baustellen b on b.invoice_id = i.id
     where i.company_id = p_betrieb
       and i.payment_status is distinct from 'Storniert'
  ),
  abgedeckt as (
    select c.ziel_id as id
      from public.invoice_coverage c
      join gueltig g on g.id = c.invoice_id
     where c.company_id = p_betrieb and c.art = 'work_sheet'
  ),
  -- NEU (P4): die Ersatzscheine verrechneter Scheine, über jede Stufe.
  ersatz as (
    select w.id from public.work_sheets w
     where w.company_id = p_betrieb and w.ersetzt in (select id from abgedeckt)
    union
    select w.id from public.work_sheets w join ersatz e on w.ersetzt = e.id
     where w.company_id = p_betrieb
  ),
  pauschale as (
    select s.id
      from s
     where s.status = 'Unterschrieben' and s.nr <> ''
       and exists (select 1 from public.projects p
                    where p.company_id = p_betrieb
                      and p.billing_mode in ('Pauschal', 'Einheitspreis')
                      and lower(regexp_replace(btrim(coalesce(p.project_number, '')), '^pr-', '', 'i')) = s.nr)
       and exists (select 1 from gueltig g where g.nr = s.nr and g.art not in ('anzahlung', 'teil'))
  ),
  zeitraum as (
    select s.id
      from s
     where s.status = 'Unterschrieben' and s.nr <> '' and s.datum is not null
       and not exists (select 1 from public.work_sheet_material m
                        where m.work_sheet_id = s.id and m.menge > 0 and btrim(coalesce(m.name, '')) <> '')
       and exists (select 1 from gueltig g
                    where g.nr = s.nr and g.art <> 'anzahlung' and g.bis is not null
                      and s.datum <= g.bis and (g.leistung_von is null or s.datum >= g.leistung_von)
                      and exists (select 1 from public.invoice_coverage c
                                   where c.invoice_id = g.id
                                     and (c.project_number is null
                                          or lower(regexp_replace(btrim(c.project_number), '^pr-', '', 'i')) = g.nr)
                                     and c.art in ('time_entry', 'material_order', 'work_sheet')))
  )
  select s.id from s where s.id in (select id from abgedeckt) or s.id in (select id from ersatz)
  union
  select id from pauschale
  union
  select id from zeitraum
$function$;

CREATE OR REPLACE FUNCTION app.baustelle_abschluss_zaehlen(p projects)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    -- NEU (E-F5): auch als Teil einer Sammelrechnung.
    select i.created_at, coalesce(b.leistung_bis, i.invoice_date) into schluss_am, schluss_bis
      from public.invoices i
      join app.rechnung_baustellen b on b.invoice_id = i.id
     where i.company_id = p.company_id
       and i.payment_status is distinct from 'Storniert'
       and coalesce(i.art, 'einzel') not in ('anzahlung', 'teil')
       and lower(regexp_replace(btrim(coalesce(b.project_number, '')), '^pr-', '', 'i')) = nr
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
        where i.id in (select b.invoice_id from app.rechnung_baustellen b where b.project_id = p.id and b.company_id = p.company_id)
          and i.payment_status in ('Offen', 'Überfällig', 'Teilbezahlt')) end,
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
$function$;

CREATE OR REPLACE FUNCTION app.baustelle_verwendung(p_projekt uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'zeitbuchungen', (select count(*) from public.time_entries t where t.project_id = p_projekt),
    'einsaetze',     (select count(*) from public.assignments a where a.project_id = p_projekt),
    'scheine',       (select count(*) from public.work_sheets w where w.project_id = p_projekt),
    'rechnungen',    (select count(distinct b.invoice_id) from app.rechnung_baustellen b where b.project_id = p_projekt),
    'anforderungen', (select count(*) from public.material_orders m where m.project_id = p_projekt),
    'ruestlisten',   (select count(*) from public.einsatz_material e where e.project_id = p_projekt),
    'dokumente',     (select count(*) from public.project_documents d where d.project_id = p_projekt),
    'termine',       (select count(*) from public.termine t where t.project_id = p_projekt),
    'nachrichten',   (select count(*) from public.nachrichten n
                        join public.nachrichten_kanaele k on k.id = n.kanal_id
                       where k.project_id = p_projekt),
    'angebote',      (select coalesce(jsonb_agg(jsonb_build_object(
                                'id', q.id, 'nummer', q.quote_number, 'status', q.status)
                              order by q.created_at, q.id), '[]'::jsonb)
                        from public.quotes q where q.project_id = p_projekt)
  )
$function$;

CREATE OR REPLACE FUNCTION app.rueckgaben_offen(p_betrieb text)
 RETURNS TABLE(retoure_id uuid, invoice_id uuid, menge numeric, netto numeric, am timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with retouren as materialized (
    select o.id, o.project_number, app.baustelle_wie_js(o.project_number) as baustelle,
           o.material_id, o.material_name, app.name_wie_js(o.material_name) as name, o.quantity,
           coalesce(o.angenommen_am, o.created_at) as am,
           lower(btrim(coalesce(o.einheit, m.unit))) as einheit,
           g.retoure_id is not null as geklaert,
           -- Ein Vermerk gleicht nur aus, solange seine Rechnung gilt: nach Storno und Ersatz sagt die neue, was verrechnet ist.
           case when gi.payment_status <> 'Storniert' then g.menge else 0 end as geklaert_menge
      from public.material_orders o
      left join public.materials m on m.id = o.material_id and m.company_id = o.company_id
      left join public.rueckgaben_geklaert g on g.retoure_id = o.id
      left join public.invoices gi on gi.id = g.invoice_id
     where o.company_id = p_betrieb and o.transaction_type = 'return' and o.processed
       and btrim(coalesce(o.project_number, '')) <> ''
  ), zeilen as materialized (
    select i.id as invoice_id, i.created_at, i.payment_status <> 'Storniert' as gueltig,
           -- NEU (E-F5): auf einer Sammelrechnung nennt die Zeile ihre Baustelle.
           app.baustelle_wie_js(coalesce(l.project_number, i.project_number)) as baustelle,
           l.material_id, app.name_wie_js(l.label) as name, l.qty, l.netto, lower(btrim(l.unit)) as einheit, l.position
      from public.invoices i
      join public.invoice_lines l on l.invoice_id = i.id
     where i.company_id = p_betrieb and l.art = 'position' and l.qty > 0 and l.netto > 0
       and app.baustelle_wie_js(coalesce(l.project_number, i.project_number)) in (select r.baustelle from retouren r)
       -- Eine abgezogene Rechnung steht mit ihrer Leistung noch einmal auf der Schlussrechnung.
       and not exists (
         select 1 from public.invoices s
          where s.company_id = p_betrieb and s.payment_status <> 'Storniert'
            and s.project_number = i.project_number
            and s.vorrechnungen @> jsonb_build_array(jsonb_build_object('invoiceId', i.id::text)))
  ), treffer as (
    -- Zuerst über die Baustelle verbunden: so vergleicht Postgres nur, was zusammengehören kann.
    select r.id, z.invoice_id, z.gueltig, z.qty, z.netto / z.qty as preis, z.created_at, z.position,
           z.created_at < r.am as vorher, r.einheit is null or z.einheit = r.einheit as gleich
      from retouren r
      join zeilen z on z.baustelle = r.baustelle
       and (z.material_id = r.material_id or ((z.material_id is null or r.material_id is null) and z.name = r.name))
     where not r.geklaert
  ), summe as materialized (
    select t.id, sum(t.qty) filter (where t.gueltig) as verrechnet,
           bool_and(t.gleich) filter (where t.gueltig) as gleiche_einheit,
           -- Genannt wird die jüngste gültige Rechnung mit dieser Ware.
           (array_agg(t.invoice_id order by t.created_at desc, t.position) filter (where t.gueltig))[1] as rechnung,
           (array_agg(t.preis order by t.created_at desc, t.position) filter (where t.gueltig))[1] as preis
      from treffer t
     group by t.id
    -- „Nach der Rechnung“: es gab schon eine mit dieser Ware — auch eine inzwischen ersetzte.
    having bool_or(t.vorher) and sum(t.qty) filter (where t.gueltig) > 0
  ), alle as (
    select r.id, sum(x.quantity) as zurueck, sum(x.geklaert_menge) as schon_geklaert
      from retouren r
      join retouren x on x.baustelle = r.baustelle
       and (x.material_id = r.material_id or ((x.material_id is null or r.material_id is null) and x.name = r.name))
     group by r.id
  ), ausgaben as materialized (
    /*
      Dieselben drei Wege hinaus wie in `app.retoure_rahmen_rechnen` —
      erledigte Anforderung, geladene Rüstliste, Verbrauch am Schein. Jene
      Funktion rechnet je Artikel und prüft dabei auch, was abgerechnet ist;
      für eine Liste über den ganzen Betrieb dauerte das je Rückgabe fast
      eine Sekunde. `rueckgabeNachRechnung.test.ts` hält beide gleich.
    */
    select app.baustelle_wie_js(o.project_number) as baustelle, o.material_id, app.name_wie_js(o.material_name) as name, o.quantity as menge
      from public.material_orders o
     where o.company_id = p_betrieb and o.transaction_type = 'order' and o.status = 'Erledigt'
       and app.baustelle_wie_js(o.project_number) in (select r.baustelle from retouren r join summe u on u.id = r.id)
    union all
    select app.baustelle_wie_js(k.project_number), p.material_id, app.name_wie_js(p.name), greatest(p.menge - app.ruest_angefordert(k.id, p.id), 0)
      from public.einsatz_material k
      join public.einsatz_material_positionen p on p.einsatz_material_id = k.id
     where k.company_id = p_betrieb and k.geladen ? p.id
       and app.baustelle_wie_js(k.project_number) in (select r.baustelle from retouren r join summe u on u.id = r.id)
    union all
    -- Am Schein steht immer die Katalogkennung — ohne sie an der Rückgabe passt er nicht (kein Name).
    select app.baustelle_wie_js(w.project_number), (b ->> 'material_id')::uuid, null, (b ->> 'menge')::numeric
      from public.schein_verbrauch v
      join public.work_sheets w on w.id = v.work_sheet_id
     cross join lateral jsonb_array_elements(v.buchungen) b
     where v.company_id = p_betrieb
       and app.baustelle_wie_js(w.project_number) in (select r.baustelle from retouren r join summe u on u.id = r.id)
  ), je as (
    select r.*, u.verrechnet, u.gleiche_einheit, u.rechnung, u.preis, a.zurueck, a.schon_geklaert, h.ausgegeben
      from summe u
      join retouren r on r.id = u.id
      join alle a on a.id = u.id
     cross join lateral (
       select coalesce(sum(g.menge), 0) as ausgegeben
         from ausgaben g
        where g.baustelle = r.baustelle
          and (g.material_id = r.material_id or ((g.material_id is null or r.material_id is null) and g.name = r.name))) h
  ), zuviel as (
    select j.*,
           case when j.gleiche_einheit then j.verrechnet - greatest(j.ausgegeben - j.zurueck, 0) - j.schon_geklaert
                else j.quantity end
           -- Mehrere Rückgaben desselben Artikels teilen sich, was zu viel ist: die jüngste zuerst.
           - case when j.gleiche_einheit then coalesce(sum(j.quantity) over (
               partition by j.baustelle, coalesce(j.material_id::text, j.name) order by j.am desc, j.id
               rows between unbounded preceding and 1 preceding), 0) else 0 end as rest
      from je j
  )
  select z.id, z.rechnung, least(z.quantity, z.rest), round(least(z.quantity, z.rest) * z.preis, 2), z.am
    from zuviel z
   where z.rest > 0;
$function$;

CREATE OR REPLACE FUNCTION app.rechnungskorrektur_pruefen(p_rechnung uuid, p_grund text)
 RETURNS invoices
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  betrieb text := app.lesebetrieb(); -- nicht der Support: einen Beleg stellt der Betrieb aus
  rechnung public.invoices;
  schluss text;
begin
  if betrieb is null or not coalesce(app.ist_buch_oder_spitze(), false) then
    raise exception 'Eine Rechnungskorrektur stellt aus, wer im Betrieb Rechnungen schreibt.' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_grund, ''))) not between 1 and 500 then
    raise exception 'Bitte den Grund angeben (höchstens 500 Zeichen) — er steht auf dem Beleg.' using errcode = '22023';
  end if;
  select * into rechnung from public.invoices i where i.id = p_rechnung and i.company_id = betrieb for update;
  if rechnung.id is null then
    raise exception 'Diese Rechnung gibt es nicht' using errcode = 'P0002';
  end if;
  -- NEU (E-F5): alle Baustellen der Rechnung.
  perform app.rechnungsbaustellen_sperren(betrieb,
    array(select b.project_number from app.rechnung_baustellen b where b.invoice_id = p_rechnung));
  if rechnung.payment_status = 'Storniert' then
    raise exception 'Die Rechnung % ist storniert — da gibt es nichts mehr zu mindern.', rechnung.invoice_number using errcode = '22023';
  end if;
  select i.invoice_number into schluss
    from public.invoices i
   where i.company_id = betrieb and i.payment_status is distinct from 'Storniert'
     and i.vorrechnungen @> jsonb_build_array(jsonb_build_object('invoiceId', p_rechnung::text))
   limit 1;
  if schluss is not null then
    raise exception 'Die Rechnung % ist auf der Schlussrechnung % abgezogen — bitte dort korrigieren.', rechnung.invoice_number, schluss
      using errcode = '22023';
  end if;
  return rechnung;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rechnungskorrektur_ausstellen(p_rechnung uuid, p_grund text, p_positionen jsonb, p_praefix text, p_versuch uuid DEFAULT NULL::uuid, p_retouren uuid[] DEFAULT '{}'::uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  rechnung public.invoices;
  frueher public.rechnungskorrekturen;
  neu public.rechnungskorrekturen;
  satz numeric;
  zeilen jsonb;
  netto numeric(12,2);
  steuer numeric(12,2);
  rest_netto numeric(12,2);
  rest_vat numeric(12,2);
  skonto_neu numeric(12,2);
  geklaert integer;
  zuviel record;
begin
  rechnung := app.rechnungskorrektur_pruefen(p_rechnung, p_grund);
  -- Derselbe Versuch noch einmal (die Antwort ging verloren): derselbe Beleg, keine zweite Nummer.
  if p_versuch is not null then
    select * into frueher from public.rechnungskorrekturen k where k.versuch = p_versuch;
    if frueher.id is not null then
      if frueher.invoice_id <> rechnung.id then
        raise exception 'Die Korrektur konnte nicht ausgestellt werden — bitte die Seite neu laden.' using errcode = '22023';
      end if;
      return to_jsonb(frueher);
    end if;
  end if;

  if coalesce(jsonb_typeof(p_positionen), '') <> 'array' or jsonb_array_length(p_positionen) not between 1 and 100 then
    raise exception 'Bitte mindestens eine Position angeben, die gemindert wird.' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_positionen) x(label text, qty numeric, unit text, "unitPrice" numeric)
     where char_length(btrim(coalesce(x.label, ''))) not between 1 and 500 or btrim(coalesce(x.unit, '')) = ''
        or coalesce(x.qty, 0) <= 0 or round(x.qty, 3) <> x.qty
        or coalesce(x."unitPrice", 0) <= 0 or round(x."unitPrice", 4) <> x."unitPrice"
        or round(x.qty * x."unitPrice", 2) <= 0) then
    raise exception 'Jede Position braucht eine Bezeichnung, eine Einheit, eine Menge und einen Preis über null.' using errcode = '22023';
  end if;
  /*
    NEU (E-F5): AUF EINER SAMMELRECHNUNG NENNT JEDE ZEILE IHRE BAUSTELLE, und
    keine wird unter null gemindert — sonst stimmte weder ihr Ergebnis noch
    das der anderen.
  */
  if rechnung.baustellen is not null then
    if exists (
      select 1 from jsonb_array_elements(p_positionen) x
       where not exists (select 1 from jsonb_array_elements(rechnung.baustellen) b
                          where b ->> 'projectNumber' = x ->> 'projectNumber')) then
      raise exception 'Bitte zu jeder Position die Baustelle wählen, die gemindert wird.' using errcode = '22023';
    end if;
    select b ->> 'projectNumber' as nummer,
           (b ->> 'netto')::numeric - coalesce((rechnung.korrektur_baustellen ->> (b ->> 'projectNumber'))::numeric, 0) as rest
      into zuviel
      from jsonb_array_elements(rechnung.baustellen) b
     where (select sum(round((x ->> 'qty')::numeric * (x ->> 'unitPrice')::numeric, 2)) from jsonb_array_elements(p_positionen) x
             where x ->> 'projectNumber' = b ->> 'projectNumber')
           > (b ->> 'netto')::numeric - coalesce((rechnung.korrektur_baustellen ->> (b ->> 'projectNumber'))::numeric, 0)
     limit 1;
    if zuviel.nummer is not null then
      raise exception 'Auf die Baustelle % sind noch % € netto verrechnet — mehr lässt sich nicht mindern.', zuviel.nummer, replace(zuviel.rest::text, '.', ',')
        using errcode = '22023';
    end if;
  end if;
  -- Gerechnet wird hier, nicht im Browser: Menge und Betrag stehen negativ auf dem Beleg.
  select jsonb_agg(jsonb_build_object('label', btrim(x.label), 'qty', -x.qty, 'unit', btrim(x.unit), 'unitPrice', x."unitPrice",
                                      'netto', -round(x.qty * x."unitPrice", 2))
                   || case when rechnung.baustellen is null then '{}'::jsonb
                           else jsonb_build_object('projectNumber', x."projectNumber") end order by x.nr),
         -sum(round(x.qty * x."unitPrice", 2))
    into zeilen, netto
    from rows from (jsonb_to_recordset(p_positionen) as (label text, qty numeric, unit text, "unitPrice" numeric, "projectNumber" text))
         with ordinality x(label, qty, unit, "unitPrice", "projectNumber", nr);

  -- Der Steuersatz der Rechnung; ohne gespeicherten (Altdaten) der des Betriebs, wie überall (G-14).
  satz := case when rechnung.reverse_charge then 0
               else coalesce(rechnung.vat_rate, (select nullif(c.rates ->> 'vatRate', '')::numeric from public.companies c where c.id = rechnung.company_id), 0.2) end;
  /*
    HÖCHSTENS, WAS VERRECHNET IST. Eine Schlussrechnung fordert nur den Rest,
    abgerechnet hat sie die ganze Leistung — gemindert werden kann diese.
    Bleibt vom Netto nichts, geht auch der Rest der Steuer mit: sonst blieben
    Cent stehen, die niemand schuldet.
  */
  rest_netto := coalesce(rechnung.gesamt_netto, rechnung.total_netto) - rechnung.korrektur_netto;
  rest_vat := coalesce(rechnung.gesamt_vat, rechnung.total_vat) - rechnung.korrektur_vat;
  if -netto > rest_netto then
    raise exception 'Verrechnet sind noch % € netto — mehr lässt sich nicht mindern.', replace(greatest(rest_netto, 0)::text, '.', ',')
      using errcode = '22023';
  end if;
  steuer := case when -netto = rest_netto then -rest_vat else -least(round(-netto * satz, 2), rest_vat) end;

  if rechnung.skonto_betrag > 0 then
    skonto_neu := round(greatest(rechnung.total_brutto - rechnung.korrektur_brutto + netto + steuer - coalesce(rechnung.ruecklass_betrag, 0), 0)
                        * rechnung.skonto_prozent / 100, 2);
    if rechnung.skonto_betrag > skonto_neu then
      raise exception 'Auf diese Rechnung sind % € Skonto gebucht. Nach der Korrektur stehen dem Kunden höchstens % € zu — bitte zuerst den Skonto-Eintrag berichtigen.',
        replace(rechnung.skonto_betrag::text, '.', ','), replace(skonto_neu::text, '.', ',') using errcode = '22023';
    end if;
  end if;

  neu := app.rechnungskorrektur_schreiben(rechnung, p_grund, zeilen, satz, netto, steuer, null, p_praefix, p_versuch);

  if coalesce(cardinality(p_retouren), 0) > 0 then
    insert into public.rueckgaben_geklaert (retoure_id, company_id, invoice_id, menge, vermerk, geklaert_von, geklaert_von_name, korrektur_id)
    select r.retoure_id, rechnung.company_id, rechnung.id, r.menge, 'Rechnungskorrektur ' || neu.nummer, neu.erstellt_von, neu.erstellt_von_name, neu.id
      from app.rueckgaben_offen(rechnung.company_id) r
     where r.retoure_id = any(p_retouren) and r.invoice_id = rechnung.id
    on conflict (retoure_id) do nothing;
    get diagnostics geklaert = row_count;
    if geklaert <> (select count(distinct x) from unnest(p_retouren) x) then
      raise exception 'Eine dieser Rückgaben ist nicht mehr offen — bitte neu laden.' using errcode = 'P0002';
    end if;
  end if;
  return to_jsonb(neu);
end;
$function$;

CREATE OR REPLACE FUNCTION app.rechnungskorrektur_schreiben(p_rechnung invoices, p_grund text, p_positionen jsonb, p_satz numeric, p_netto numeric, p_vat numeric, p_hebt_auf uuid, p_praefix text, p_versuch uuid)
 RETURNS rechnungskorrekturen
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  heute date := (now() at time zone 'Europe/Vienna')::date;
  jahr integer := extract(year from heute)::integer;
  wer text;
  neu public.rechnungskorrekturen;
begin
  select u.name into wer from public.users u where u.id = (select auth.uid());
  insert into public.rechnungskorrekturen
    (company_id, invoice_id, nummer, datum, grund, positionen, vat_rate, netto, vat, brutto, hebt_auf,
     aussteller_stand, versuch, erstellt_von, erstellt_von_name)
  values
    (p_rechnung.company_id, p_rechnung.id,
     app.rechnungsnummer_text(p_praefix, jahr, app.rechnungsnummer_ziehen(jahr, null)), heute, btrim(p_grund), p_positionen, p_satz,
     p_netto, p_vat, p_netto + p_vat, p_hebt_auf, app.aussteller_stand(p_rechnung.company_id), p_versuch, (select auth.uid()), wer)
  returning * into neu;

  -- Vor der Zeile darunter: der Skonto misst an der geminderten Rechnung.
  perform set_config('app.zahlstand', 'ja', true);
  update public.invoices i
     set korrektur_netto = i.korrektur_netto - neu.netto,
         korrektur_vat = i.korrektur_vat - neu.vat,
         korrektur_brutto = i.korrektur_brutto - neu.brutto,
         korrektur_nummern = concat_ws(', ', i.korrektur_nummern, neu.nummer),
         -- NEU (E-F5): je Baustelle mitgezählt, beim Aufheben zurück (die Beträge stehen dann positiv da).
         korrektur_baustellen = case when i.baustellen is not null then (
           select jsonb_object_agg(b ->> 'projectNumber',
                    coalesce((i.korrektur_baustellen ->> (b ->> 'projectNumber'))::numeric, 0)
                    - coalesce((select sum((z ->> 'netto')::numeric) from jsonb_array_elements(p_positionen) z
                                 where z ->> 'projectNumber' = b ->> 'projectNumber'), 0))
             from jsonb_array_elements(i.baustellen) b) end
   where i.id = p_rechnung.id;
  perform set_config('app.zahlstand', '', true);

  perform set_config('app.rechnungskorrektur', 'ja', true);
  insert into public.zahlungseingaenge
    (company_id, invoice_id, datum, betrag, art, hinweis, erfasst_von, erfasst_von_name, korrektur_id)
  values (neu.company_id, neu.invoice_id, heute, -neu.brutto, 'Rechnungskorrektur', neu.nummer, neu.erstellt_von, wer, neu.id);
  perform set_config('app.rechnungskorrektur', '', true);
  return neu;
end;
$function$;

CREATE OR REPLACE FUNCTION app.suche_treffer(p_tabelle text, p_spalten text[], p_begriff text, p_muster text[] DEFAULT NULL::text[])
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  erlaubt constant jsonb := '{"customers": ["name", "address", "contact_name", "contact_phone", "email"], "projects": ["project_number", "customer_name", "bezeichnung", "address"], "wartungen": ["customer_name", "anlage", "address"], "work_sheets": ["customer_name", "notizen"], "material_orders": ["material_name", "user_name", "project_number", "note"], "auftragseingaenge": ["nummer", "kunde_name", "ort", "anliegen", "auftraggeber_nummer"], "invoices": ["invoice_number", "storno_nummer", "korrektur_nummern", "customer_name", "project_number", "weitere_baustellen"], "quotes": ["quote_number", "customer_name", "address", "project_number"]}';
  betriebe text[] := array_remove(array[app.lesebetrieb(), app.supportbetrieb()], null);
  begriff text := btrim(coalesce(p_begriff, ''));
  bedingung text;
  treffer uuid[];
begin
  if not erlaubt ? coalesce(p_tabelle, '') then
    raise exception 'Keine Suche über %', p_tabelle using errcode = '22023';
  end if;
  if coalesce(cardinality(p_spalten), 0) = 0
     or exists (select 1 from unnest(p_spalten) s where not (erlaubt -> p_tabelle) ? s) then
    raise exception 'Keine Suche über diese Spalten' using errcode = '22023';
  end if;
  -- Ohne Anmeldung kein Betrieb, also nichts zu finden (die Leseregel gäbe ohnehin nichts heraus).
  if cardinality(betriebe) = 0 then
    return '{}';
  end if;

  if p_muster is not null then
    if cardinality(p_muster) > 200 then
      raise exception 'Höchstens 200 Muster je Anfrage' using errcode = '22023';
    end if;
    -- Je Muster eine Abfrage über den Index — ein `ilike any(…)` könnte ihn nicht nutzen.
    execute format(
      'select coalesce(array_agg(distinct x.id), ''{}'') from unnest($2) mu(m)
         cross join lateral (select t.id from public.%I t where t.company_id = any($1) and t.%I ilike mu.m) x',
      p_tabelle, p_spalten[1])
      into treffer using betriebe, p_muster;
    return treffer;
  end if;

  if begriff = '' then
    raise exception 'Ohne Suchbegriff keine Suche' using errcode = '22023';
  end if;
  select string_agg(format('t.%I ilike $2', s), ' or ') into bedingung from unnest(p_spalten) s;
  -- `execute … using`: Postgres plant mit dem Muster, nicht mit einem allgemeinen Plan.
  execute format('select coalesce(array_agg(t.id), ''{}'') from public.%I t where t.company_id = any($1) and (%s)',
                 p_tabelle, bedingung)
    into treffer
    using betriebe, '%' || replace(replace(replace(begriff, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return treffer;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rechnungen_des_kunden(p_kunde uuid, p_grenze integer DEFAULT 500)
 RETURNS SETOF invoices
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select i.*
    from public.invoices i
   where i.customer_id = p_kunde
      or i.zustellung_customer_id = p_kunde
      or i.project_id in (select p.id from public.projects p where p.customer_id = p_kunde)
      -- NEU (E-F5): auch die weiteren Baustellen einer Sammelrechnung.
      or (i.baustellen is not null and exists (
            select 1 from jsonb_array_elements(i.baustellen) b
              join public.projects p on p.id = (b ->> 'projectId')::uuid
             where p.customer_id = p_kunde))
   order by i.invoice_date desc, i.id
   limit greatest(1, least(coalesce(p_grenze, 500), 2000))
$function$;

CREATE OR REPLACE FUNCTION public.rechnungen_des_kunden_zahl(p_kunde uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select count(*)::integer
    from public.invoices i
   where i.customer_id = p_kunde
      or i.zustellung_customer_id = p_kunde
      or i.project_id in (select p.id from public.projects p where p.customer_id = p_kunde)
      -- NEU (E-F5): auch die weiteren Baustellen einer Sammelrechnung.
      or (i.baustellen is not null and exists (
            select 1 from jsonb_array_elements(i.baustellen) b
              join public.projects p on p.id = (b ->> 'projectId')::uuid
             where p.customer_id = p_kunde))
$function$;

CREATE OR REPLACE FUNCTION app.rechnung_eingefroren()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.invoice_number is distinct from old.invoice_number
     or new.invoice_date is distinct from old.invoice_date
     or new.due_date is distinct from old.due_date
     or new.total_netto is distinct from old.total_netto
     or new.total_vat is distinct from old.total_vat
     or new.total_brutto is distinct from old.total_brutto
     or new.subtotal_netto is distinct from old.subtotal_netto
     or new.discount_mode is distinct from old.discount_mode
     or new.discount_value is distinct from old.discount_value
     or new.discount_label is distinct from old.discount_label
     or new.discount_amount is distinct from old.discount_amount
     or new.vat_rate is distinct from old.vat_rate
     or new.reverse_charge is distinct from old.reverse_charge
     or new.steuerbefreiung is distinct from old.steuerbefreiung
     or (new.customer_id is distinct from old.customer_id
         and not app.kunde_wandert(old.customer_id, new.customer_id))
     or (new.zustellung_customer_id is distinct from old.zustellung_customer_id
         and not app.kunde_wandert(old.zustellung_customer_id, new.zustellung_customer_id))
     or new.zustellung_name is distinct from old.zustellung_name
     or new.zustellung_anschrift is distinct from old.zustellung_anschrift
     or new.customer_name is distinct from old.customer_name
     or new.customer_vat_id is distinct from old.customer_vat_id
     or new.address is distinct from old.address
     or new.leistungsort is distinct from old.leistungsort
     or new.bestellnummer is distinct from old.bestellnummer
     or new.ruecklass_art is distinct from old.ruecklass_art
     or new.ruecklass_prozent is distinct from old.ruecklass_prozent
     or new.ruecklass_betrag is distinct from old.ruecklass_betrag
     or new.ruecklass_bis is distinct from old.ruecklass_bis
     or new.ruecklass_grundlage is distinct from old.ruecklass_grundlage
     or new.ruecklass_basis is distinct from old.ruecklass_basis
     or new.project_number is distinct from old.project_number
     or new.leistung_von is distinct from old.leistung_von
     or new.leistung_bis is distinct from old.leistung_bis
     or new.art is distinct from old.art
     or new.vorrechnungen is distinct from old.vorrechnungen
     or new.gesamt_netto is distinct from old.gesamt_netto
     or new.gesamt_vat is distinct from old.gesamt_vat
     or new.gesamt_brutto is distinct from old.gesamt_brutto
     or new.skonto_prozent is distinct from old.skonto_prozent
     or new.skonto_bis is distinct from old.skonto_bis
     or new.skonto_zugesagt is distinct from old.skonto_zugesagt
     or new.erstellungsversuch is distinct from old.erstellungsversuch
     or new.baustellen is distinct from old.baustellen
     or new.weitere_baustellen is distinct from old.weitere_baustellen
     or new.leistungsnachweis is distinct from old.leistungsnachweis then
    raise exception 'Eine ausgestellte Rechnung lässt sich nicht mehr ändern — nur stornieren'
      using errcode = '42501';
  end if;

  if not app.zahlstand_laeuft() then
    if (new.korrektur_netto, new.korrektur_vat, new.korrektur_brutto, new.korrektur_nummern, new.korrektur_baustellen)
       is distinct from (old.korrektur_netto, old.korrektur_vat, old.korrektur_brutto, old.korrektur_nummern, old.korrektur_baustellen) then
      raise exception 'Eine Rechnung mindert nur eine ausgestellte Rechnungskorrektur'
        using errcode = '42501';
    end if;
    if new.ruecklass_faellig_gestellt is distinct from old.ruecklass_faellig_gestellt then
      raise exception 'Einen Deckungsrücklass fällig stellen geht nur über den dafür vorgesehenen Weg'
        using errcode = '42501';
    end if;
    if new.mahnkosten_verzicht_am is distinct from old.mahnkosten_verzicht_am
       or new.mahnkosten_verzicht_grund is distinct from old.mahnkosten_verzicht_grund then
      raise exception 'Auf Mahnkosten verzichten geht nur über den dafür vorgesehenen Weg'
        using errcode = '42501';
    end if;
    if new.bezahlt_betrag is distinct from old.bezahlt_betrag
       or new.skonto_betrag is distinct from old.skonto_betrag
       or new.mahnkosten_betrag is distinct from old.mahnkosten_betrag then
      raise exception 'Der bezahlte Betrag ergibt sich aus den Zahlungseingängen'
        using errcode = '42501';
    end if;
    if new.payment_status is distinct from old.payment_status
       and (new.payment_status in ('Teilbezahlt', 'Bezahlt', 'Überzahlt')
            or (old.payment_status in ('Teilbezahlt', 'Bezahlt', 'Überzahlt')
                and new.payment_status <> 'Storniert')) then
      raise exception 'Der Zahlungsstand ergibt sich aus den Zahlungseingängen'
        using errcode = '42501';
    end if;

    if not app.ist_dienst()
       and ((new.payment_status = 'Storniert') is distinct from (old.payment_status = 'Storniert')
            or new.cancelled_at is distinct from old.cancelled_at
            or new.cancellation_note is distinct from old.cancellation_note) then
      raise exception 'Stornieren und einen Storno aufheben geht nur über die dafür vorgesehenen Wege — dort werden die Belege freigegeben und die Regeln geprüft'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.baustelle_umnummern(p_projekt uuid, p_neu text, p_stand timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  betrieb text := app.betrieb();
  p public.projects;
  neu text := btrim(coalesce(p_neu, ''));
  alt text;
  gesperrt text[] := '{}';
  n integer;
  bewegt jsonb := '{}';
begin
  if betrieb is null or not app.betriebsmitglied(betrieb) then
    raise exception 'Keine Anmeldung' using errcode = '42501';
  end if;
  -- Dieselbe Grenze wie `projects_aendern`: wer die Baustelle nicht ändern
  -- darf, darf auch ihre Nummer nicht ändern.
  if app.ist_fuehrung() is not true then
    raise exception 'Die Nummer einer Baustelle ändert nur die Leitung' using errcode = '42501';
  end if;
  if neu = '' then
    raise exception 'Ohne Projektnummer geht es nicht' using errcode = '22023';
  end if;

  select * into p from public.projects
   where id = p_projekt and company_id = betrieb
   for update;
  if p.id is null then
    raise exception 'Diese Baustelle gibt es nicht' using errcode = 'P0002';
  end if;

  -- Auf Millisekunden verglichen, genauer führt die App Zeitpunkte nicht.
  if p_stand is not null
     and date_trunc('milliseconds', p.updated_at) is distinct from date_trunc('milliseconds', p_stand) then
    raise exception 'Inzwischen anderswo geändert.' using errcode = 'SL409';
  end if;
  alt := p.project_number;
  if alt = neu then
    return jsonb_build_object('geaendert', false, 'stand', p.updated_at);
  end if;

  if exists (select 1 from public.projects
              where company_id = betrieb and project_number = neu) then
    raise exception 'Die Nummer „%" ist schon vergeben', neu using errcode = '23505';
  end if;

  -- Was die Nummer festhält — gesammelt, damit die Meldung ALLE Gründe nennt.
  -- NEU (E-F5): auch als Teil einer Sammelrechnung.
  select count(distinct b.invoice_id) into n from app.rechnung_baustellen b
   where b.company_id = betrieb and b.project_number = alt;
  if n > 0 then gesperrt := gesperrt || format('%s Rechnung(en)', n); end if;

  select count(*) into n from public.work_sheets
   where company_id = betrieb and project_number = alt
     and status in ('Unterschrieben', 'Storniert');
  if n > 0 then gesperrt := gesperrt || format('%s unterschriebene(r) Schein(e)', n); end if;

  select count(*) into n from public.time_entries
   where company_id = betrieb and project_number = alt and is_billed;
  if n > 0 then gesperrt := gesperrt || format('%s verrechnete Buchung(en)', n); end if;

  select count(*) into n from public.material_orders
   where company_id = betrieb and project_number = alt and is_billed;
  if n > 0 then gesperrt := gesperrt || format('%s verrechnete Anforderung(en)', n); end if;

  if array_length(gesperrt, 1) > 0 then
    raise exception 'Die Nummer steht schon auf Belegen und bleibt: %',
      array_to_string(gesperrt, ', ') using errcode = '55000';
  end if;

  -- ZUERST die Baustelle, DANN die Zeilen: `baustelle_aufloesen` sucht die
  -- Kennung über die neue Nummer und soll sie dort auch finden.
  update public.projects set project_number = neu where id = p.id;

  -- Z-1: im abgeschlossenen Monat gibt der Merker genau diese Spalte frei —
  -- und nur für dieses eine UPDATE.
  perform set_config('app.monatsabschluss_umnummern', 'an', true);
  update public.time_entries set project_number = neu
   where company_id = betrieb and project_number = alt;
  get diagnostics n = row_count; bewegt := bewegt || jsonb_build_object('buchungen', n);
  perform set_config('app.monatsabschluss_umnummern', '', true);

  update public.assignments set project_number = neu
   where company_id = betrieb and project_number = alt;
  get diagnostics n = row_count; bewegt := bewegt || jsonb_build_object('einsaetze', n);

  update public.einsatz_material set project_number = neu
   where company_id = betrieb and project_number = alt;
  get diagnostics n = row_count; bewegt := bewegt || jsonb_build_object('ruestlisten', n);

  -- Entwürfe UND verworfene Entwürfe. Der verworfene blieb bisher auf der
  -- alten Nummer stehen — wer ihn zurückholte, hatte einen Schein zu einer
  -- Baustelle, die es so nicht mehr gibt. `schein_zustandswechsel` lässt an
  -- ihm genau diese eine Änderung zu, und nur aus dieser Funktion heraus.
  -- Unterschriebene und stornierte Scheine halten die Nummer ohnehin fest
  -- (siehe oben): der Kunde hat sie so unterschrieben.
  update public.work_sheets set project_number = neu
   where company_id = betrieb and project_number = alt and status in ('Entwurf', 'Verworfen');
  get diagnostics n = row_count; bewegt := bewegt || jsonb_build_object('scheine', n);

  update public.material_orders set project_number = neu
   where company_id = betrieb and project_number = alt;
  get diagnostics n = row_count; bewegt := bewegt || jsonb_build_object('anforderungen', n);

  update public.quotes set project_number = neu
   where company_id = betrieb and project_number = alt;
  get diagnostics n = row_count; bewegt := bewegt || jsonb_build_object('angebote', n);

  -- Die Wartungen merken sich die letzte und die offene Baustelle als Text.
  -- Blieb dort die alte Nummer, führte „zur Baustelle" aus der Wartung ins
  -- Leere.
  update public.wartungen
     set letzte_baustelle = case when letzte_baustelle = alt then neu else letzte_baustelle end,
         offene_baustelle = case when offene_baustelle = alt then neu else offene_baustelle end
   where company_id = betrieb and (letzte_baustelle = alt or offene_baustelle = alt);
  get diagnostics n = row_count; bewegt := bewegt || jsonb_build_object('wartungen', n);

  -- Ebenso jede Ausführung (17 G): sonst nennte der Verlauf der Anlage eine
  -- Baustelle, die es unter dieser Nummer nicht mehr gibt.
  update public.wartung_ausfuehrungen set baustelle = neu
   where company_id = betrieb and baustelle = alt;
  get diagnostics n = row_count; bewegt := bewegt || jsonb_build_object('ausfuehrungen', n);

  return jsonb_build_object('geaendert', true, 'alt', alt, 'neu', neu, 'bewegt', bewegt,
    'stand', (select x.updated_at from public.projects x where x.id = p.id));
end;
$function$;

/*
  EINE BAUSTELLE AUF EINER RECHNUNG BLEIBT, auch die weitere einer
  Sammelrechnung. Bei der ersten sorgt dafür der Schlüssel
  `invoices.project_id`; hier dieselbe Absage mit demselben Fehlercode, den
  App und Betriebslöschung schon kennen.
*/
create or replace function app.baustelle_auf_sammelrechnung()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if exists (select 1 from public.invoices i
              where i.company_id = old.company_id and i.baustellen is not null
                and i.baustellen @> jsonb_build_array(jsonb_build_object('projectId', old.id))) then
    raise exception 'Die Baustelle % steht auf einer Rechnung und bleibt.', old.project_number using errcode = '23503';
  end if;
  return old;
end;
$function$;
revoke all on function app.baustelle_auf_sammelrechnung() from public, anon, authenticated;
drop trigger if exists projects_auf_sammelrechnung on public.projects;
create trigger projects_auf_sammelrechnung before delete on public.projects
  for each row execute function app.baustelle_auf_sammelrechnung();

/*
  DIE PROJEKTLEITUNG liest mit ihrem Recht „Rechnungen lesen“ jede Rechnung,
  auf der eine ihrer Baustellen steht — auch als weitere einer Sammelrechnung.
  Ein eigener Zweig, damit gewöhnliche Rechnungen weiter über den Schlüssel
  ihrer Baustelle geprüft werden.
*/
drop policy if exists invoices_lesen on public.invoices;
create policy invoices_lesen on public.invoices for select
  using (
    ((company_id = (select app.lesebetrieb()) or company_id = (select app.supportbetrieb())) and (select app.ist_buch_oder_spitze()))
    or company_id = (select app.supportbetrieb())
    or (company_id = (select app.lesebetrieb()) and (select app.darf_rechnungen_lesen())
        and (exists (select 1 from public.projects p
                      where p.id = invoices.project_id and p.company_id = invoices.company_id
                        and (select auth.uid()) = any (p.project_managers))
             or (baustellen is not null and exists (
                   -- Von den Baustellen der Rechnung aus: umgekehrt ginge jede Sammelrechnung alle Baustellen des Betriebs durch.
                   select 1 from jsonb_array_elements(invoices.baustellen) b
                     join public.projects p on p.id = (b ->> 'projectId')::uuid
                    where p.company_id = invoices.company_id and (select auth.uid()) = any (p.project_managers))))));

-- Im Verlauf stehen die weiteren Nummern; die Aufteilung bleibt draußen wie die Vorrechnungen.
drop trigger if exists invoices_journal on public.invoices;
create trigger invoices_journal after insert or update or delete on public.invoices
  for each row execute function app.journal_protokollieren('rechnung', '{id,company_id,created_at,updated_at,aussteller_stand,storno_aussteller_stand,project_id,customer_id,vorrechnungen,bezahlt_betrag,skonto_betrag,mahnkosten_betrag,mahnstufe,gemahnt_am,mahnfrist,mahnspesen,erstellungsversuch,leistungsnachweis,storno_bezahlt,material_je_ausgabe,korrektur_netto,korrektur_vat,korrektur_brutto,korrektur_nummern,zustellung_customer_id,baustellen,korrektur_baustellen}');

-- Eine Spalte mehr geht nur über eine neue Funktion; Name, Rechte und Aufruf bleiben.
drop function if exists public.rueckgaben_nach_rechnung(uuid);
create function public.rueckgaben_nach_rechnung(p_invoice uuid default null)
returns table (
  retoure_id uuid, invoice_id uuid, invoice_number text, customer_name text, artikel text, einheit text,
  menge numeric, netto numeric, am timestamptz, geklaert_am timestamptz, geklaert_von_name text, vermerk text,
  project_number text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  betrieb text;
begin
  if coalesce(app.ist_buch_oder_spitze(), false) then
    betrieb := app.lesebetrieb();
  end if;
  betrieb := coalesce(betrieb, app.supportbetrieb());
  if betrieb is null then
    raise exception 'Rückgaben nach der Rechnung sieht, wer Rechnungen schreibt.' using errcode = '42501';
  end if;
  return query
  select x.retoure_id, i.id, i.invoice_number, i.customer_name, o.material_name, coalesce(o.einheit, m.unit),
         x.menge, x.netto, x.am, x.geklaert_am, x.geklaert_von_name, x.vermerk,
         -- NEU (E-F5): die Korrektur einer Sammelrechnung mindert die Baustelle der Rückgabe.
         o.project_number
    from (
      select r.retoure_id, r.invoice_id, r.menge, r.netto, r.am,
             null::timestamptz as geklaert_am, null::text as geklaert_von_name, null::text as vermerk
        from app.rueckgaben_offen(betrieb) r
       where p_invoice is null or r.invoice_id = p_invoice
      union all
      select g.retoure_id, g.invoice_id, g.menge, null, coalesce(a.angenommen_am, a.created_at),
             g.geklaert_am, g.geklaert_von_name, g.vermerk
        from public.rueckgaben_geklaert g
        join public.material_orders a on a.id = g.retoure_id
       where g.company_id = betrieb and g.invoice_id = p_invoice) x
    join public.invoices i on i.id = x.invoice_id
    join public.material_orders o on o.id = x.retoure_id
    left join public.materials m on m.id = o.material_id and m.company_id = o.company_id
   order by x.am, x.retoure_id;
end;
$$;
revoke all on function public.rueckgaben_nach_rechnung(uuid) from public, anon;
grant execute on function public.rueckgaben_nach_rechnung(uuid) to authenticated;
