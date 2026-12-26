/*
  ABWEICHENDER RECHNUNGSEMPFÄNGER UND ZUSTELLANSCHRIFT (E-B9, M13 A10).

  WAS WAR: Jede Rechnung ging an den Kunden der Baustelle. Zahlt der Vermieter
  für die Therme des Mieters, musste die Baustelle auf den Vermieter lauten,
  und der Mieter verschwand; läuft die Post einer Eigentümergemeinschaft über
  die Hausverwaltung, ließ sich deren Anschrift nur statt der eigenen eintragen.

  JETZT ZWEI ANGABEN, weil es zwei verschiedene Dinge sind:
  - `projects.rechnung_an`: WER die Rechnung bekommt und schuldet, wenn es
    nicht der Kunde der Baustelle ist. Er steht als Empfänger der Leistung auf
    dem Beleg (§ 11 Abs 1 Z 3 lit b UStG), mit seiner UID, seinen Konditionen
    und seiner Forderung.
  - `customers.zustellung_an`: WOHIN die Rechnungen eines Kunden gehen („p. A.“,
    Hausverwaltung, Kanzlei, Erwachsenenvertretung). Empfänger der Leistung
    bleibt der Kunde; Name und Anschrift beider stehen auf dem Beleg.

  Beide sind Vorgaben. Was auf der Rechnung steht, wird dort festgehalten
  (`customer_id`, `customer_name`, `address`, `zustellung_*`) und ist mit ihr
  eingefroren.

  ALTBESTAND bleibt, wie er ist: Rechnungen ohne `customer_id` gehören weiter
  dem Kunden ihrer Baustelle.
*/

alter table public.projects
  add column if not exists rechnung_an uuid references public.customers (id);
alter table public.customers
  add column if not exists zustellung_an uuid references public.customers (id);
alter table public.invoices
  add column if not exists zustellung_customer_id uuid references public.customers (id),
  add column if not exists zustellung_name text,
  add column if not exists zustellung_anschrift text;

comment on column public.projects.rechnung_an is
  'Rechnungsempfänger, wenn es nicht der Kunde der Baustelle ist — Vorgabe für neue Rechnungen.';
comment on column public.customers.zustellung_an is
  'Rechnungen dieses Kunden gehen „p. A.“ an diesen anderen Kunden — Vorgabe für neue Rechnungen.';

alter table public.invoices drop constraint if exists invoices_zustellung_vollstaendig;
alter table public.invoices add constraint invoices_zustellung_vollstaendig check (
  (zustellung_name is null) = (zustellung_anschrift is null)
  and (zustellung_customer_id is null or zustellung_name is not null)
  and char_length(coalesce(zustellung_name, '')) <= 300
  and char_length(coalesce(zustellung_anschrift, '')) <= 500
);

-- Für „hängt an diesem Kunden noch etwas“ (Löschen, Zusammenführen, Akte).
create index if not exists projects_rechnung_an on public.projects (rechnung_an) where rechnung_an is not null;
create index if not exists customers_zustellung_an on public.customers (zustellung_an) where zustellung_an is not null;
create index if not exists invoices_zustellung on public.invoices (zustellung_customer_id) where zustellung_customer_id is not null;

/*
  SICH SELBST ZU NENNEN HEISST „KEIN ANDERER“. Entsteht auch von selbst: beim
  Zusammenführen zweier Kunden wird aus dem abweichenden der eigene.
*/
create or replace function app.rechnungsweg_vereinfachen()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if tg_table_name = 'projects' then
    if new.rechnung_an = new.customer_id then new.rechnung_an := null; end if;
  elsif new.zustellung_an = new.id then
    new.zustellung_an := null;
  end if;
  return new;
end;
$$;
revoke all on function app.rechnungsweg_vereinfachen() from public, anon;

/*
  NUR KUNDEN DES EIGENEN BETRIEBS — der Fremdschlüssel prüft das nicht.
  NACH der Zeile und nicht davor: beim Rückspielen einer Sicherung kommt der
  genannte Kunde in derselben Anweisung, eine Vorabprüfung sähe ihn nicht.
*/
create or replace function app.rechnungsweg_im_betrieb()
  returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  kennung uuid;
begin
  -- Über `to_jsonb`: die andere Tabelle hat die jeweils andere Spalte nicht.
  kennung := (to_jsonb(new) ->> case when tg_table_name = 'projects' then 'rechnung_an' else 'zustellung_an' end)::uuid;
  if kennung is not null and not exists (
    select 1 from public.customers c where c.id = kennung and c.company_id = new.company_id
  ) then
    raise exception 'Diesen Kunden gibt es in diesem Betrieb nicht.' using errcode = '42501';
  end if;
  return null;
end;
$$;
revoke all on function app.rechnungsweg_im_betrieb() from public, anon;

drop trigger if exists projects_rechnungsweg on public.projects;
create trigger projects_rechnungsweg before insert or update of rechnung_an, customer_id on public.projects
  for each row execute function app.rechnungsweg_vereinfachen();
drop trigger if exists projects_rechnungsweg_betrieb on public.projects;
create trigger projects_rechnungsweg_betrieb after insert or update of rechnung_an on public.projects
  for each row when (new.rechnung_an is not null) execute function app.rechnungsweg_im_betrieb();
drop trigger if exists customers_rechnungsweg on public.customers;
create trigger customers_rechnungsweg before insert or update of zustellung_an on public.customers
  for each row execute function app.rechnungsweg_vereinfachen();
drop trigger if exists customers_rechnungsweg_betrieb on public.customers;
create trigger customers_rechnungsweg_betrieb after insert or update of zustellung_an on public.customers
  for each row when (new.zustellung_an is not null) execute function app.rechnungsweg_im_betrieb();


create or replace function public.rechnung_anlegen(p_kopf jsonb, p_positionen jsonb, p_belege jsonb)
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
  kennungen uuid[];
  gesperrt integer;
  -- NEU (Durchsicht 23.11.2026, G-5): die Minuten je Zeitbuchung, wie die Vorschau sie sah.
  stand jsonb := p_kopf -> 'zeitbuchungen_minuten';
  geaendert text;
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
    zustellung_customer_id, zustellung_name, zustellung_anschrift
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
    neu.zustellung_customer_id, neu.zustellung_name, neu.zustellung_anschrift
  ) returning id into kennung;

  for zeile in select * from jsonb_array_elements(p_positionen) loop
    insert into public.invoice_lines (
      company_id, invoice_id, position, label, qty, unit, unit_price, netto,
      art, rabatt_prozent, material_id
    ) values (
      betrieb, kennung, lauf, zeile ->> 'label', (zeile ->> 'qty')::numeric,
      coalesce(zeile ->> 'unit', ''), (zeile ->> 'unit_price')::numeric,
      (zeile ->> 'netto')::numeric,
      coalesce(zeile ->> 'art', 'position'), (zeile ->> 'rabatt_prozent')::numeric,
      -- Runde 3, M12: der Katalogbezug aus dem Angebot — nur ein Artikel des eigenen Betriebs.
      (select m.id from public.materials m
        where m.company_id = betrieb
          and m.id::text = nullif(zeile ->> 'material_id', ''))
    );
    lauf := lauf + 1;
  end loop;

  for belegart in select * from jsonb_object_keys(coalesce(p_belege, '{}'::jsonb)) loop
    select coalesce(array_agg(distinct z::uuid), '{}'::uuid[]) into kennungen
      from jsonb_array_elements_text(p_belege -> belegart) z;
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

    insert into public.invoice_coverage (company_id, invoice_id, art, ziel_id)
    select betrieb, kennung, belegart, k from unnest(kennungen) k;
  end loop;

  perform set_config('app.rechnung_legt', '', true);
  return kennung;
end;
$function$;

create or replace function app.rechnung_eingefroren()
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
     or new.leistungsnachweis is distinct from old.leistungsnachweis then
    raise exception 'Eine ausgestellte Rechnung lässt sich nicht mehr ändern — nur stornieren'
      using errcode = '42501';
  end if;

  if not app.zahlstand_laeuft() then
    if (new.korrektur_netto, new.korrektur_vat, new.korrektur_brutto, new.korrektur_nummern)
       is distinct from (old.korrektur_netto, old.korrektur_vat, old.korrektur_brutto, old.korrektur_nummern) then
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

create or replace function app.rechnung_empfaenger_pruefen()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  k public.customers;
  z public.customers;
begin
  if app.ist_dienst() then
    return new;
  end if;
  /*
    NEU (E-B9): EINE ÄLTERE APP KENNT DEN ABWEICHENDEN EMPFÄNGER NICHT und
    schickt keine Kundenkennung — ihre Rechnung ginge still an den Falschen.
  */
  if new.customer_id is null and exists (
    select 1 from public.projects p where p.id = new.project_id and p.rechnung_an is not null
  ) then
    raise exception 'Die Rechnungen dieser Baustelle gehen an einen anderen Empfänger. Bitte die App neu laden und die Rechnung neu zusammenstellen.'
      using errcode = '22023';
  end if;
  -- Der Kunde der Baustelle; `invoices_baustelle` hat `project_id` schon gesetzt.
  select c.* into k
    from public.customers c
   where c.company_id = new.company_id
     and c.id = coalesce(new.customer_id,
                         (select p.customer_id from public.projects p where p.id = new.project_id));
  if k.id is not null then
    if k.adresse_pruefen then
      raise exception 'Die Anschrift von % ist als „Adresse prüfen“ markiert — bitte zuerst in der Kundenakte berichtigen', k.name
        using errcode = '22023';
    end if;
    if coalesce(btrim(k.plz), '') = '' or coalesce(btrim(k.ort), '') = '' then
      raise exception 'Zur Anschrift von % fehlen PLZ und Ort — bitte zuerst in der Kundenakte ergänzen', k.name
        using errcode = '22023';
    end if;
    if k.kundenart is null and coalesce(btrim(new.customer_vat_id), '') = '' then
      raise exception 'Für % ist keine Kundenart hinterlegt (Privatperson oder Unternehmen) — sie entscheidet über Zinsen und Mahnspesen; bitte in der Kundenakte festlegen', k.name
        using errcode = '22023';
    end if;
  /*
    Ohne Kunden im Stamm steht nur die Anschrift da: sie braucht eine PLZ
    (vier oder fünf Ziffern) vor dem Ort. Mit Kunden gelten seine Felder —
    so geht auch eine ausländische Postleitzahl anderer Form.
  */
  elsif coalesce(new.address, '') !~ '(^|[^0-9])[0-9]{4,5}[[:space:]]+[^[:space:]]' then
    raise exception 'Die Rechnungsanschrift hat keine PLZ und keinen Ort — bitte die Anschrift des Kunden ergänzen'
      using errcode = '22023';
  end if;
  if new.zustellung_customer_id is not null then
    select c.* into z from public.customers c
     where c.company_id = new.company_id and c.id = new.zustellung_customer_id;
    if z.adresse_pruefen or coalesce(btrim(z.plz), '') = '' or coalesce(btrim(z.ort), '') = '' then
      raise exception 'Die Zustellanschrift von % ist unvollständig oder als „Adresse prüfen“ markiert — bitte zuerst in der Kundenakte berichtigen', z.name
        using errcode = '22023';
    end if;
  end if;
  return new;
end;
$function$;

create or replace function app.vorrechnungen_pruefen()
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

/*
  WEM EINE RECHNUNG GEHÖRT. Steht der Empfänger auf ihr, zählt er; sonst der
  Kunde ihrer Baustelle (Altbestand). In der Akte steht mehr als das: der
  Kunde der Baustelle und wer die Post bekommt, sehen die Rechnung auch —
  gefragt wird bei ihnen. Offen ist sie nur bei dem, der sie schuldet.
*/
create or replace function public.rechnungen_des_kunden(p_kunde uuid, p_grenze integer default 500)
  returns setof public.invoices
  language sql
  stable
  set search_path = ''
as $$
  select i.*
    from public.invoices i
   where i.customer_id = p_kunde
      or i.zustellung_customer_id = p_kunde
      or i.project_id in (select p.id from public.projects p where p.customer_id = p_kunde)
   order by i.invoice_date desc, i.id
   limit greatest(1, least(coalesce(p_grenze, 500), 2000))
$$;

create or replace function public.rechnungen_des_kunden_zahl(p_kunde uuid)
  returns integer
  language sql
  stable
  set search_path = ''
as $$
  select count(*)::integer
    from public.invoices i
   where i.customer_id = p_kunde
      or i.zustellung_customer_id = p_kunde
      or i.project_id in (select p.id from public.projects p where p.customer_id = p_kunde)
$$;

create or replace function public.rechnungen_des_kunden_offen(p_kunde uuid)
  returns setof public.invoices
  language sql
  stable
  set search_path = ''
as $$
  select i.*
    from public.invoices i
   where (i.customer_id = p_kunde
          or (i.customer_id is null
              and i.project_id in (select p.id from public.projects p where p.customer_id = p_kunde)))
     and (i.payment_status in ('Offen', 'Überfällig', 'Teilbezahlt')
          -- Guthaben: der Kunde hat mehr bezahlt, als die Rechnung (noch) fordert.
          or i.bezahlt_betrag - i.korrektur_brutto
             > case when i.payment_status = 'Storniert' then 0 else i.total_brutto - i.korrektur_brutto end)
   order by i.invoice_date desc, i.id
$$;

create or replace function public.guthaben_umbuchen(p_von uuid, p_auf uuid, p_betrag numeric, p_versuch uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  betrieb text := app.betrieb();
  heute date := (now() at time zone 'Europe/Vienna')::date;
  von public.invoices;
  auf public.invoices;
  guthaben numeric(12,2);
  rest numeric(12,2);
  kennung uuid := coalesce(p_versuch, gen_random_uuid());
  frueher public.zahlungseingaenge;
  wer text;
begin
  if betrieb is null or not app.angemeldet() or not app.ist_buch_oder_spitze() then
    raise exception 'Umbuchen darf, wer Zahlungen erfasst.' using errcode = '42501';
  end if;
  if p_von is null or p_auf is null or p_von = p_auf then
    raise exception 'Umgebucht wird von einer Rechnung auf eine andere.' using errcode = '22023';
  end if;
  if p_betrag is null or p_betrag <= 0 or p_betrag <> round(p_betrag, 2) then
    raise exception 'Der Betrag der Umbuchung ist größer null und auf den Cent genau.' using errcode = '22023';
  end if;

  -- Beide sperren, in fester Reihenfolge: zwei Umbuchungen in Gegenrichtung warten aufeinander.
  perform 1 from public.invoices i where i.id in (p_von, p_auf) order by i.id for update;
  select * into von from public.invoices i where i.id = p_von and i.company_id = betrieb;
  select * into auf from public.invoices i where i.id = p_auf and i.company_id = betrieb;
  if von.id is null or auf.id is null then
    raise exception 'Eine der beiden Rechnungen gibt es hier nicht.' using errcode = 'P0002';
  end if;

  /*
    DERSELBE VERSUCH NOCH EINMAL: nach den Sperren, damit ein Anlauf, der noch
    läuft, fertig ist — und vor allen Prüfungen, denn die messen am Guthaben,
    das der erste Anlauf schon verbraucht hat.
  */
  if p_versuch is not null then
    select * into frueher from public.zahlungseingaenge z where z.umbuchung = p_versuch and z.betrag > 0 limit 1;
    if frueher.id is not null then
      if frueher.company_id <> betrieb then
        raise exception 'Die Umbuchung konnte nicht gebucht werden — bitte die Seite neu laden.' using errcode = '22023';
      end if;
      if frueher.invoice_id = auf.id and frueher.betrag = p_betrag and exists (
        select 1 from public.zahlungseingaenge z where z.umbuchung = p_versuch and z.invoice_id = von.id and z.betrag = -p_betrag
      ) then
        return p_versuch;
      end if;
      raise exception 'Die vorige Umbuchung ist doch angekommen: % € auf %. Bitte prüfen, ob diese noch dazugehört.',
        replace(frueher.betrag::text, '.', ','),
        (select i.invoice_number from public.invoices i where i.id = frueher.invoice_id)
        using errcode = 'SL409';
    end if;
  end if;

  /*
    NEU (E-B9): neue Rechnungen tragen die Kundenkennung, ältere nur den Namen.
    Stehen beide da, entscheiden sie; sonst wie bisher der Name — oder derselbe
    Kunde an beiden Baustellen, auch wenn er inzwischen anders heißt.
  */
  if (case when von.customer_id is not null and auf.customer_id is not null
          then von.customer_id <> auf.customer_id
          else lower(btrim(von.customer_name)) is distinct from lower(btrim(auf.customer_name))
               and coalesce(von.customer_id, (select p.customer_id from public.projects p where p.id = von.project_id)) is distinct from
                   coalesce(auf.customer_id, (select p.customer_id from public.projects p where p.id = auf.project_id), '00000000-0000-0000-0000-000000000000'::uuid)
     end) then
    raise exception 'Ein Guthaben wird nur mit einer Rechnung desselben Kunden verrechnet.' using errcode = '22023';
  end if;
  if auf.payment_status = 'Storniert' then
    raise exception 'Auf eine stornierte Rechnung wird nicht umgebucht.' using errcode = '22023';
  end if;

  guthaben := coalesce(von.bezahlt_betrag, 0) - case when von.payment_status = 'Storniert' then 0 else von.total_brutto end;
  if p_betrag > guthaben then
    raise exception 'Auf % stehen % € Guthaben — mehr lässt sich nicht umbuchen.',
      von.invoice_number, replace(greatest(guthaben, 0)::text, '.', ',')
      using errcode = '22023';
  end if;
  rest := auf.total_brutto - coalesce(auf.bezahlt_betrag, 0);
  if p_betrag > rest then
    raise exception 'Auf % sind nur % € offen — mehr wäre wieder ein Guthaben.',
      auf.invoice_number, replace(greatest(rest, 0)::text, '.', ',')
      using errcode = '22023';
  end if;

  select u.name into wer from public.users u where u.id = auth.uid();
  perform set_config('app.umbuchung', 'ja', true);
  insert into public.zahlungseingaenge
    (company_id, invoice_id, datum, betrag, art, hinweis, erfasst_von, erfasst_von_name, umbuchung)
  values
    (betrieb, von.id, heute, -p_betrag, 'Umbuchung', 'Guthaben verrechnet mit ' || auf.invoice_number, auth.uid(), wer, kennung),
    (betrieb, auf.id, heute, p_betrag, 'Umbuchung', 'Guthaben aus ' || von.invoice_number, auth.uid(), wer, kennung);
  perform set_config('app.umbuchung', '', true);
  return kennung;
end;
$function$;

create or replace function public.kunde_umbenennen(p_kunde uuid, p_name text, p_rest jsonb DEFAULT '{}'::jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  rest jsonb := coalesce(p_rest, '{}'::jsonb);
  -- Was die Maske ändern darf. Kommt eine Spalte dazu: hier UND im
  -- `update` unten ergänzen (die Prüfung gegen die Datenbank,
  -- `tests/supabase/kundeUmbenennenFelder.test.ts`, fällt sonst um).
  uebernommen constant text[] := array[
    'address', 'contact_name', 'contact_phone', 'email', 'vat_id', 'notes', 'active',
    'strasse', 'plz', 'ort', 'land', 'kundennummer', 'kundenart', 'lieferantennummer',
    'zahlungsziel_tage', 'skonto_prozent', 'skonto_tage', 'nachlass_prozent', 'nachlass_bezeichnung',
    'zustellung_an'
  ];
  -- Setzt die Datenbank selbst (siehe Kopf) — mitgeschickt, wird es übergangen.
  uebergangen constant text[] := array[
    'id', 'company_id', 'created_at', 'updated_at', 'adresse_pruefen', 'angaben_pruefen'
  ];
  unbekannt text;
  betrieb text;
  stand timestamptz;
begin
  if jsonb_typeof(rest) <> 'object' then
    raise exception 'Kunde nicht gespeichert: die Angaben kamen nicht als Liste von Feldern.'
      using errcode = '22023';
  end if;

  -- Vor jedem Schreiben: lieber gar nichts speichern als still nur einen Teil.
  select string_agg('„' || k || '“', ', ' order by k) into unbekannt
    from jsonb_object_keys(rest) as k
   where k <> all (uebernommen) and k <> all (uebergangen);
  if unbekannt is not null then
    raise exception 'Kunde nicht gespeichert: die Datenbank übernimmt % beim Ändern nicht. Bitte dem Support melden.', unbekannt
      using errcode = '22023';
  end if;

  select c.company_id into betrieb from public.customers c where c.id = p_kunde;
  if betrieb is null then
    raise exception 'Kunde nicht gefunden' using errcode = '42501';
  end if;

  /*
    NEU: DER STAND. Mit Sperre gelesen, damit zwei gleichzeitige Speichern
    nicht beide denselben Stand sehen. Trifft das Lesen keine Zeile, fehlt das
    Recht zum Ändern — das meldet das Ändern unten wie bisher. Auf
    Millisekunden verglichen, genauer führt die App Zeitpunkte nicht.
  */
  if rest ->> 'updated_at' is not null then
    select c.updated_at into stand from public.customers c where c.id = p_kunde for update;
    if found and date_trunc('milliseconds', stand)
         is distinct from date_trunc('milliseconds', (rest ->> 'updated_at')::timestamptz) then
      raise exception 'Der Kunde wurde inzwischen anderswo geändert.' using errcode = 'SL409';
    end if;
  end if;

  update public.customers
     set name = p_name,
         address           = coalesce(rest ->> 'address',       address),
         contact_name      = coalesce(rest ->> 'contact_name',  contact_name),
         contact_phone     = coalesce(rest ->> 'contact_phone', contact_phone),
         email             = coalesce(rest ->> 'email',         email),
         vat_id            = coalesce(rest ->> 'vat_id',        vat_id),
         notes             = coalesce(rest ->> 'notes',         notes),
         active            = coalesce((rest ->> 'active')::boolean, active),
         strasse           = case when rest ? 'strasse'           then rest ->> 'strasse'           else strasse end,
         plz               = case when rest ? 'plz'               then rest ->> 'plz'               else plz end,
         ort               = case when rest ? 'ort'               then rest ->> 'ort'               else ort end,
         land              = case when rest ? 'land'              then rest ->> 'land'              else land end,
         kundennummer      = case when rest ? 'kundennummer'      then rest ->> 'kundennummer'      else kundennummer end,
         kundenart         = case when rest ? 'kundenart'         then rest ->> 'kundenart'         else kundenart end,
         lieferantennummer = case when rest ? 'lieferantennummer' then rest ->> 'lieferantennummer' else lieferantennummer end,
         zahlungsziel_tage = case when rest ? 'zahlungsziel_tage' then (rest ->> 'zahlungsziel_tage')::integer else zahlungsziel_tage end,
         skonto_prozent    = case when rest ? 'skonto_prozent'    then (rest ->> 'skonto_prozent')::numeric    else skonto_prozent end,
         skonto_tage       = case when rest ? 'skonto_tage'       then (rest ->> 'skonto_tage')::integer       else skonto_tage end,
         nachlass_prozent  = case when rest ? 'nachlass_prozent'  then (rest ->> 'nachlass_prozent')::numeric  else nachlass_prozent end,
         nachlass_bezeichnung = case when rest ? 'nachlass_bezeichnung' then rest ->> 'nachlass_bezeichnung' else nachlass_bezeichnung end,
         zustellung_an     = case when rest ? 'zustellung_an'     then nullif(rest ->> 'zustellung_an', '')::uuid else zustellung_an end
   where id = p_kunde;

  if not found then
    -- Der Zeilenschutz hat die Zeile nicht durchgelassen.
    raise exception 'Kunde darf nicht geändert werden' using errcode = '42501';
  end if;

  return app.kundenname_nachziehen(p_kunde, p_name);
end;
$function$;

create or replace function app.kundenbezug_tabellen()
 RETURNS text[]
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select array[
    'aenderungsjournal', 'auftragseingaenge', 'customers', 'invoices', 'liegenschaft_beteiligte', 'projects',
    'quotes', 'schein_klaerfaelle', 'termine', 'uid_pruefungen', 'wartungen', 'work_sheets'
  ]::text[]
$function$;

create or replace function app.kunden_zusammenfuehren_lage(p_bleibt uuid, p_geht uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  bleibt public.customers;
  geht public.customers;
  betrieb text;
  name_geht text;
  eindeutig boolean;
  zahlen jsonb;
  ueber_namen jsonb;
  ergebnis jsonb;
begin
  select * into bleibt from public.customers c where c.id = p_bleibt;
  select * into geht from public.customers c where c.id = p_geht;
  betrieb := bleibt.company_id;
  name_geht := lower(btrim(geht.name));
  -- Trägt ein dritter Kunde denselben Namen, ist ein Altbeleg mit diesem Namen nicht zuzuordnen.
  eindeutig := not exists (
    select 1 from public.customers c
     where c.company_id = betrieb and c.id <> p_bleibt and c.id <> p_geht
       and lower(btrim(c.name)) = name_geht);

  zahlen := jsonb_build_object(
    'baustellen', (select count(*) from public.projects x where x.company_id = betrieb and x.customer_id = p_geht),
    'angebote', (select count(*) from public.quotes x where x.company_id = betrieb and x.customer_id = p_geht),
    'rechnungen', (select count(*) from public.invoices x where x.company_id = betrieb and x.customer_id = p_geht),
    'scheine', (select count(*) from public.work_sheets x where x.company_id = betrieb and x.customer_id = p_geht),
    'wartungen', (select count(*) from public.wartungen x where x.company_id = betrieb and x.customer_id = p_geht),
    'termine', (select count(*) from public.termine x where x.company_id = betrieb and x.customer_id = p_geht),
    'eingaenge', (select count(*) from public.auftragseingaenge x where x.company_id = betrieb and x.customer_id = p_geht),
    'beteiligungen', (select count(*) from public.liegenschaft_beteiligte x where x.company_id = betrieb and x.customer_id = p_geht),
    'uid_pruefungen', (select count(*) from public.uid_pruefungen x where x.company_id = betrieb and x.customer_id = p_geht),
    -- E-B9: Baustellen, deren Rechnung an ihn geht, und Kunden bzw. Rechnungen mit Zustellung über ihn.
    'rechnung_an', (select count(*) from public.projects x where x.company_id = betrieb and x.rechnung_an = p_geht),
    'zustellungen', (select count(*) from public.customers x where x.company_id = betrieb and x.zustellung_an = p_geht)
                    + (select count(*) from public.invoices x where x.company_id = betrieb and x.zustellung_customer_id = p_geht),
    'verlauf', (select count(*) from public.aenderungsjournal x where x.company_id = betrieb and x.kunde_id = p_geht),
    -- Dieselbe Beteiligung zweimal (Liegenschaft, Top, Rolle, Zeitraum): die der Dublette geht.
    'beteiligungen_doppelt', (
      select count(*) from public.liegenschaft_beteiligte g
       where g.company_id = betrieb and g.customer_id = p_geht
         and exists (select 1 from public.liegenschaft_beteiligte b
                      where b.company_id = betrieb and b.customer_id = p_bleibt
                        and b.liegenschaft_id = g.liegenschaft_id
                        and b.top_id is not distinct from g.top_id
                        and b.rolle = g.rolle
                        and b.gueltig_ab is not distinct from g.gueltig_ab
                        and b.gueltig_bis is not distinct from g.gueltig_bis)));

  ueber_namen := jsonb_build_object(
    'baustellen', (select count(*) from public.projects x
                    where x.company_id = betrieb and x.customer_id is null and lower(btrim(x.customer_name)) = name_geht),
    'angebote', (select count(*) from public.quotes x
                  where x.company_id = betrieb and x.customer_id is null and lower(btrim(x.customer_name)) = name_geht),
    'rechnungen', (select count(*) from public.invoices x
                    where x.company_id = betrieb and x.customer_id is null and lower(btrim(x.customer_name)) = name_geht),
    'scheine', (select count(*) from public.work_sheets x
                 where x.company_id = betrieb and x.customer_id is null and lower(btrim(x.customer_name)) = name_geht),
    'wartungen', (select count(*) from public.wartungen x
                   where x.company_id = betrieb and x.customer_id is null and lower(btrim(x.customer_name)) = name_geht));

  ergebnis := jsonb_build_object(
    -- Die Zustellung ist eine Kennung; zur Wahl steht in der App der Name.
    'bleibt', to_jsonb(bleibt) - array['company_id'] || jsonb_build_object('zustellung_name',
      (select c.name from public.customers c where c.id = bleibt.zustellung_an)),
    'geht', to_jsonb(geht) - array['company_id'] || jsonb_build_object('zustellung_name',
      (select c.name from public.customers c where c.id = geht.zustellung_an)),
    'zahlen', zahlen,
    'ueber_namen', ueber_namen,
    'name_eindeutig', eindeutig);
  -- Der Stand: ändert sich ein Kunde (updated_at) oder eine Zahl, passt er nicht mehr.
  return ergebnis || jsonb_build_object('stand', md5(jsonb_build_array(
    bleibt.updated_at, geht.updated_at, zahlen, ueber_namen, eindeutig)::text));
end;
$function$;

create or replace function public.kunden_zusammenfuehren(p_bleibt uuid, p_geht uuid, p_felder jsonb, p_stand text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  felder jsonb := coalesce(p_felder, '{}'::jsonb);
  erlaubt constant text[] := array[
    'name', 'anschrift', 'contact_name', 'contact_phone', 'email', 'vat_id',
    'kundennummer', 'kundenart', 'lieferantennummer', 'notes',
    'zahlungsziel', 'skonto', 'nachlass', 'zustellung'
  ];
  falsch text;
  betrieb text;
  lage jsonb;
  bleibt public.customers;
  geht public.customers;
  neu public.customers;
  eindeutig boolean;
  name_geht text;
  wer text;
  von_geht boolean;
begin
  if jsonb_typeof(felder) <> 'object' then
    raise exception 'Nichts zusammengeführt: die Felder kamen nicht als Liste.' using errcode = '22023';
  end if;
  select string_agg('„' || k || '“', ', ' order by k) into falsch
    from jsonb_each_text(felder) as f(k, v)
   where k <> all (erlaubt)
      or v is null
      or v not in ('bleibt', 'geht', 'beide')
      or (v = 'beide' and k <> 'notes');
  if falsch is not null then
    raise exception 'Nichts zusammengeführt: % kennt das Zusammenführen nicht. Bitte dem Support melden.', falsch
      using errcode = '22023';
  end if;

  betrieb := app.kunden_zusammenfuehren_pruefen(p_bleibt, p_geht);

  -- Beide sperren, immer in derselben Reihenfolge — zwei gleichzeitige Läufe warten aufeinander.
  perform 1 from public.customers c where c.id in (p_bleibt, p_geht) order by c.id for update;

  lage := app.kunden_zusammenfuehren_lage(p_bleibt, p_geht);
  if p_stand is distinct from lage ->> 'stand' then
    return jsonb_build_object('art', 'veraltet', 'vorschau', lage);
  end if;

  select * into bleibt from public.customers c where c.id = p_bleibt;
  select * into geht from public.customers c where c.id = p_geht;
  eindeutig := (lage ->> 'name_eindeutig')::boolean;
  name_geht := lower(btrim(geht.name));

  perform set_config('app.kunde_wandert', p_geht::text || '>' || p_bleibt::text, true);

  -- Altbelege ohne Bezug mit dem Namen der Dublette (siehe Kopf) — nur bei eindeutigem Namen.
  if eindeutig then
    update public.projects x set customer_id = p_bleibt
     where x.company_id = betrieb and x.customer_id is null and lower(btrim(x.customer_name)) = name_geht;
    update public.quotes x set customer_id = p_bleibt
     where x.company_id = betrieb and x.customer_id is null and lower(btrim(x.customer_name)) = name_geht;
    update public.invoices x set customer_id = p_bleibt
     where x.company_id = betrieb and x.customer_id is null and lower(btrim(x.customer_name)) = name_geht;
    update public.work_sheets x set customer_id = p_bleibt
     where x.company_id = betrieb and x.customer_id is null and lower(btrim(x.customer_name)) = name_geht;
    update public.wartungen x set customer_id = p_bleibt
     where x.company_id = betrieb and x.customer_id is null and lower(btrim(x.customer_name)) = name_geht;
  end if;

  -- Eine Beteiligung, die „bleibt“ schon genauso hat, wandert nicht doppelt.
  delete from public.liegenschaft_beteiligte g
   where g.company_id = betrieb and g.customer_id = p_geht
     and exists (select 1 from public.liegenschaft_beteiligte b
                  where b.company_id = betrieb and b.customer_id = p_bleibt
                    and b.liegenschaft_id = g.liegenschaft_id
                    and b.top_id is not distinct from g.top_id
                    and b.rolle = g.rolle
                    and b.gueltig_ab is not distinct from g.gueltig_ab
                    and b.gueltig_bis is not distinct from g.gueltig_bis);

  -- Alles mit der Kennung der Dublette — jede Tabelle aus `app.kundenbezug_tabellen()`.
  update public.projects x set customer_id = p_bleibt where x.company_id = betrieb and x.customer_id = p_geht;
  update public.quotes x set customer_id = p_bleibt where x.company_id = betrieb and x.customer_id = p_geht;
  update public.invoices x set customer_id = p_bleibt where x.company_id = betrieb and x.customer_id = p_geht;
  update public.work_sheets x set customer_id = p_bleibt where x.company_id = betrieb and x.customer_id = p_geht;
  update public.wartungen x set customer_id = p_bleibt where x.company_id = betrieb and x.customer_id = p_geht;
  update public.termine x set customer_id = p_bleibt where x.company_id = betrieb and x.customer_id = p_geht;
  update public.auftragseingaenge x set customer_id = p_bleibt where x.company_id = betrieb and x.customer_id = p_geht;
  update public.liegenschaft_beteiligte x set customer_id = p_bleibt where x.company_id = betrieb and x.customer_id = p_geht;
  update public.uid_pruefungen x set customer_id = p_bleibt where x.company_id = betrieb and x.customer_id = p_geht;
  update public.aenderungsjournal x set kunde_id = p_bleibt where x.company_id = betrieb and x.kunde_id = p_geht;
  -- E-B9: Rechnungsempfänger und Zustellung. Wird daraus der Kunde selbst, leert `app.rechnungsweg_vereinfachen` die Angabe.
  update public.projects x set rechnung_an = p_bleibt where x.company_id = betrieb and x.rechnung_an = p_geht;
  update public.customers x set zustellung_an = p_bleibt where x.company_id = betrieb and x.zustellung_an = p_geht;
  update public.invoices x set zustellung_customer_id = p_bleibt where x.company_id = betrieb and x.zustellung_customer_id = p_geht;
  -- K-6: der Bezug eines nicht angekommenen Scheins im Klärfach.
  update public.schein_klaerfaelle x set kunde_id = p_bleibt where x.company_id = betrieb and x.kunde_id = p_geht;

  perform set_config('app.kunde_wandert', '', true);

  /*
    DAS SICHERHEITSNETZ. Zeigt danach noch irgendeine Zeile auf die Dublette,
    hätte das Löschen sie mitgenommen (`on delete cascade`) oder ihren Bezug
    geleert (`set null`). Dann lieber gar nichts.
  */
  declare
    t record;
    rest integer;
  begin
    for t in
      select con.conrelid::regclass as tabelle, a.attname as spalte
        from pg_catalog.pg_constraint con
        join pg_catalog.pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[1]
       where con.contype = 'f' and con.confrelid = 'public.customers'::regclass
    loop
      execute format('select count(*) from %s where %I = $1', t.tabelle, t.spalte) into rest using p_geht;
      if rest > 0 then
        raise exception 'Nichts zusammengeführt: in % zeigen noch % Zeilen auf den Kunden. Bitte dem Support melden.', t.tabelle, rest
          using errcode = '55000';
      end if;
    end loop;
  end;

  delete from public.customers c where c.id = p_geht;

  -- Die gewählten Stammfelder. Erst nach dem Löschen: die Kundennummer ist eindeutig.
  von_geht := felder ->> 'anschrift' = 'geht';
  update public.customers c set
    name              = case when felder ->> 'name' = 'geht' then geht.name else c.name end,
    address           = case when von_geht then geht.address else c.address end,
    strasse           = case when von_geht then geht.strasse else c.strasse end,
    plz               = case when von_geht then geht.plz else c.plz end,
    ort               = case when von_geht then geht.ort else c.ort end,
    land              = case when von_geht then geht.land else c.land end,
    contact_name      = case when felder ->> 'contact_name' = 'geht' then geht.contact_name else c.contact_name end,
    contact_phone     = case when felder ->> 'contact_phone' = 'geht' then geht.contact_phone else c.contact_phone end,
    email             = case when felder ->> 'email' = 'geht' then geht.email else c.email end,
    vat_id            = case when felder ->> 'vat_id' = 'geht' then geht.vat_id else c.vat_id end,
    kundennummer      = case when felder ->> 'kundennummer' = 'geht' then geht.kundennummer else c.kundennummer end,
    kundenart         = case when felder ->> 'kundenart' = 'geht' then geht.kundenart else c.kundenart end,
    lieferantennummer = case when felder ->> 'lieferantennummer' = 'geht' then geht.lieferantennummer else c.lieferantennummer end,
    zahlungsziel_tage = case when felder ->> 'zahlungsziel' = 'geht' then geht.zahlungsziel_tage else c.zahlungsziel_tage end,
    skonto_prozent    = case when felder ->> 'skonto' = 'geht' then geht.skonto_prozent else c.skonto_prozent end,
    skonto_tage       = case when felder ->> 'skonto' = 'geht' then geht.skonto_tage else c.skonto_tage end,
    nachlass_prozent  = case when felder ->> 'nachlass' = 'geht' then geht.nachlass_prozent else c.nachlass_prozent end,
    nachlass_bezeichnung = case when felder ->> 'nachlass' = 'geht' then geht.nachlass_bezeichnung else c.nachlass_bezeichnung end,
    zustellung_an     = case when felder ->> 'zustellung' = 'geht' then geht.zustellung_an else c.zustellung_an end,
    notes             = case felder ->> 'notes'
                          when 'geht' then geht.notes
                          when 'beide' then nullif(concat_ws(E'\n\n', nullif(btrim(c.notes), ''), nullif(btrim(geht.notes), '')), '')
                          else c.notes end,
    -- Aktiv ist, wer es in einer der beiden Fassungen war: an der Dublette hing laufende Arbeit.
    active            = c.active or geht.active
   where c.id = p_bleibt
  returning * into neu;

  -- Baustellen, Wartungen und Angebotsentwürfe tragen den Namen als Text — wie beim Umbenennen.
  perform app.kundenname_nachziehen(p_bleibt, neu.name);
  -- Ebenso Scheinentwürfe: unterschrieben steht der Name fest, ein Entwurf bekommt den richtigen.
  update public.work_sheets x set customer_name = neu.name
   where x.company_id = betrieb and x.customer_id = p_bleibt and x.status = 'Entwurf'
     and x.customer_name is distinct from neu.name;

  wer := coalesce(
    (select u.name from public.users u where u.id = auth.uid()),
    (select 'Support (' || coalesce(nullif(btrim(p.name), ''), 'Senklot') || ')'
       from public.platform_admins p where p.id = auth.uid()));
  insert into public.aenderungsjournal
    (company_id, objektart, objekt_id, kunde_id, art, aenderungen, bezeichnung, von_uid, von_name)
  values (
    betrieb, 'kunde', p_bleibt, p_bleibt, 'geaendert',
    jsonb_build_object('zusammengefuehrt', jsonb_build_object(
      'alt', jsonb_build_object(
        'id', geht.id, 'name', geht.name, 'kundennummer', geht.kundennummer,
        'anschrift', geht.address, 'uid', geht.vat_id),
      'neu', jsonb_build_object(
        'zahlen', lage -> 'zahlen',
        'ueber_namen', case when eindeutig then lage -> 'ueber_namen' else '{}'::jsonb end))),
    neu.name, auth.uid(), wer);

  return jsonb_build_object(
    'art', 'zusammengefuehrt',
    'kunde', p_bleibt,
    'name', neu.name,
    'zahlen', lage -> 'zahlen',
    'ueber_namen', case when eindeutig then lage -> 'ueber_namen' else '{}'::jsonb end);
end;
$function$;

create or replace function public.person_auskunft(p_art text, p_id uuid, p_max_bytes integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  betrieb text := app.betrieb();
  grenze bigint := case when current_setting('app.auskunft_in_teilen', true) = 'an' then null
                         else least(coalesce(p_max_bytes, 8 * 1024 * 1024), 8 * 1024 * 1024) end;
  person public.users;
  kunde public.customers;
  daten jsonb;
  bearbeitet jsonb;
  ergebnis jsonb;
  groesse bigint;
begin
  if betrieb is null or not app.betriebsmitglied(betrieb)
     or not app.hat_rolle(array['Geschäftsführung', 'Administrator']) then
    raise exception 'Eine Datenauskunft stellt die Geschäftsführung aus'
      using errcode = '42501';
  end if;

  if p_art = 'mitarbeiter' then
    select * into person from public.users u where u.id = p_id and u.company_id = betrieb;
    if person.id is null then
      raise exception 'Diese Person gibt es in diesem Betrieb nicht' using errcode = 'P0002';
    end if;

    daten := jsonb_build_object(
      'konto', to_jsonb(person) - array['initial_overtime', 'initial_vacation_days'],
      'anmeldung', (
        select jsonb_build_object(
                 'anmeldename', a.email, 'angelegt_am', a.created_at,
                 'zuletzt_angemeldet', a.last_sign_in_at,
                 -- Runde 3, H1: ob und seit wann ein zweiter Faktor besteht — nie das Geheimnis, nie die Codes.
                 'zweiter_faktor_seit', (
                   select min(f.created_at) from auth.mfa_factors f
                    where f.user_id = p_id and f.status = 'verified'),
                 'wiederherstellungscode_verwendet', (
                   select max(z.verbraucht_am) from public.zwei_faktor_codes z where z.user_id = p_id))
          from auth.users a where a.id = p_id),
      'zeitkonto_anfang', (
        select to_jsonb(z) - array['id', 'company_id', 'user_id']
          from public.zeitkonto_anfang z where z.user_id = p_id),
      'einstellungen', (
        select to_jsonb(p) - 'push_tokens'
               || jsonb_build_object('geraete_fuer_mitteilungen', coalesce(cardinality(p.push_tokens), 0))
          from public.user_prefs p where p.user_id = p_id),
      'startseite', (select s.wahl from public.startseite_wahl s where s.user_id = p_id and s.company_id = betrieb),
      'zeitbuchungen', (
        select coalesce(jsonb_agg(to_jsonb(t) order by t.date, t.start_time), '[]'::jsonb)
          from public.time_entries t where t.company_id = betrieb and t.user_id = p_id),
      'zeit_korrekturantraege',(select coalesce(jsonb_agg(to_jsonb(a) order by a.angelegt_am),'[]'::jsonb) from public.zeitkorrekturen a where a.company_id=betrieb and a.user_id=p_id),
      'zeit_sitzungen',(select coalesce(jsonb_agg(to_jsonb(s) order by s.aktualisiert_am),'[]'::jsonb) from public.zeitsitzungen s where s.company_id=betrieb and s.user_id=p_id),
      'zeit_monatsabschluesse',(select coalesce(jsonb_agg(jsonb_build_object('monat',m.monat,'aktion',m.aktion,'grund',m.grund,'am',m.am) order by m.am),'[]'::jsonb) from public.zeit_monatsabschluesse m where m.company_id=betrieb and m.von_uid=p_id),
      'zeitbuchungen_verlauf', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'buchung', v.eintrag_id, 'tag', v.datum, 'art', v.art, 'aenderungen', v.aenderungen,
                 'von', v.von_name, 'am', v.am) order by v.am, v.id), '[]'::jsonb)
          from public.zeitbuchung_verlauf v where v.company_id = betrieb and v.user_id = p_id),
      -- M06b: die freien Angaben ihrer Buchungen, mit dem Namen des Feldes.
      'zeitbuchungen_freie_angaben', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'buchung', w.eintrag_id, 'tag', w.datum, 'feld', d.name, 'fassung', w.fassung,
                 'wert', case when d.typ = 'auswahl'
                              then coalesce((select o -> 'text' from jsonb_array_elements(d.regeln -> 'optionen') o
                                              where o ->> 'id' = w.wert #>> '{}'), w.wert)
                              else w.wert end)
                 order by w.datum, d.reihenfolge, w.id), '[]'::jsonb)
          from public.zeitbuchung_feldwerte w
          join public.zeitfeld_definitionen d on d.id = w.feld_id
         where w.company_id = betrieb and w.user_id = p_id),
      -- M01b: der Verlauf der eigenen Stammdaten, laut Änderungsjournal.
      'stammdaten_verlauf', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'art', j.art, 'aenderungen', j.aenderungen, 'von', j.von_name, 'am', j.am)
                 order by j.am, j.id), '[]'::jsonb)
          from public.aenderungsjournal j
         where j.company_id = betrieb and j.objektart = 'benutzer' and j.objekt_id = p_id),
      'urlaube_und_zeitausgleich', (
        select coalesce(jsonb_agg(to_jsonb(v) order by v.von), '[]'::jsonb)
          from public.vacations v where v.company_id = betrieb and v.user_id = p_id),
      'krankmeldungen', (
        select coalesce(jsonb_agg(to_jsonb(k) order by k.von), '[]'::jsonb)
          from public.krankmeldungen k where k.company_id = betrieb and k.user_id = p_id),
      -- Ohne den Pfad einer Datei: die Datei selbst geht nie in eine Auskunft.
      'sonderurlaub_und_freistellungen', (
        select coalesce(jsonb_agg((to_jsonb(f) - array['company_id', 'nachweis_pfad'])
                 || jsonb_build_object('nachweis_gespeichert', f.nachweis_pfad is not null) order by f.von), '[]'::jsonb)
          from public.freistellungen f where f.company_id = betrieb and f.user_id = p_id),
      'urlaub_hinweise', (
        select coalesce(jsonb_agg(to_jsonb(uh) - array['company_id'] order by uh.urlaubsjahr, uh.am), '[]'::jsonb)
          from public.urlaub_hinweise uh where uh.company_id = betrieb and uh.user_id = p_id),
      'zeitkonto_buchungen', (
        select coalesce(jsonb_agg(to_jsonb(zb) - array['company_id'] order by zb.tag, zb.am), '[]'::jsonb)
          from public.zeitkonto_buchungen zb where zb.company_id = betrieb and zb.user_id = p_id),
      'urlaubsanspruch_anpassungen', (
        select coalesce(jsonb_agg(to_jsonb(a) - array['company_id'] order by a.urlaubsjahr, a.created_at), '[]'::jsonb)
          from public.urlaubsanspruch_anpassungen a where a.company_id = betrieb and a.user_id = p_id),
      'monatsbilanzen', (
        select coalesce(jsonb_agg(to_jsonb(m) order by m.monat), '[]'::jsonb)
          from public.monthly_stats m where m.company_id = betrieb and m.user_id = p_id),
      'einsaetze', (
        select coalesce(jsonb_agg(to_jsonb(e) order by e.date), '[]'::jsonb)
          from public.assignments e where e.company_id = betrieb and e.user_id = p_id),
      -- M04a: Fahrzeuge, deren Standardfahrer die Person ist.
      'fahrzeuge_als_standardfahrer', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'kennzeichen', f.kennzeichen, 'bezeichnung', f.bezeichnung, 'aktiv', f.aktiv)
                 order by f.kennzeichen), '[]'::jsonb)
          from public.fahrzeuge f where f.company_id = betrieb and f.standardfahrer_uid = p_id),
      -- M-7: Fahrzeuge, die sie als weiterer Fahrer fährt.
      'fahrzeuge_als_weiterer_fahrer', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'kennzeichen', f.kennzeichen, 'bezeichnung', f.bezeichnung, 'aktiv', f.aktiv, 'seit', w.angelegt_am)
                 order by f.kennzeichen), '[]'::jsonb)
          from public.fahrzeug_fahrer w join public.fahrzeuge f on f.id = w.fahrzeug_id
         where w.company_id = betrieb and w.user_id = p_id),
      'ruestlisten', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'datum', r.date, 'baustelle', r.project_number) order by r.date), '[]'::jsonb)
          from public.einsatz_material r where r.company_id = betrieb and p_id = any(r.uids)),
      'baustellen', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'baustelle', b.project_number,
                 'als', case when p_id = any(b.project_managers) then 'Leitung' else 'Team' end)
                 order by b.project_number), '[]'::jsonb)
          from public.projects b
         where b.company_id = betrieb
           and (p_id = any(b.assigned_employees) or p_id = any(b.project_managers))),
      'materialanforderungen', (
        select coalesce(jsonb_agg(to_jsonb(o) order by o.created_at), '[]'::jsonb)
          from public.material_orders o where o.company_id = betrieb and o.user_id = p_id),
      'scheine_erstellt', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'schein', s.id, 'datum', s.datum, 'baustelle', s.project_number,
                 'status', s.status) order by s.datum), '[]'::jsonb)
          from public.work_sheets s where s.company_id = betrieb and s.erstellt_von_uid = p_id),
      -- Nach dem Namen: die Stundenzeilen am Schein tragen keine Kennung.
      'stunden_auf_scheinen', (
        select coalesce(jsonb_agg(to_jsonb(h) - array['company_id'] order by h.datum, h.von), '[]'::jsonb)
          from public.work_sheet_hours h
         where h.company_id = betrieb and lower(btrim(h.mitarbeiter)) = lower(btrim(person.name))),
      -- G6: ihre Zeilen auf festgehaltenen Leistungsnachweisen — mit Rechnung und Tag, ohne die anderen Personen.
      'leistungsnachweise', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'rechnung', r.invoice_number, 'rechnungsdatum', r.invoice_date, 'baustelle', r.project_number,
                 'tag', z ->> 'datum', 'typ', z ->> 'typ', 'taetigkeit', z ->> 'taetigkeit',
                 'minuten', (z ->> 'minuten')::integer) order by r.invoice_date, z ->> 'datum'), '[]'::jsonb)
          from public.invoices r
          cross join lateral jsonb_array_elements(r.leistungsnachweis) z
         where r.company_id = betrieb and r.leistungsnachweis is not null
           and z ->> 'uid' = p_id::text),
      'fehlerprotokoll', (
        select coalesce(jsonb_agg(to_jsonb(f) order by f.created_at), '[]'::jsonb)
          from public.fehlerprotokoll f where f.company_id = betrieb and f.user_id = p_id),
      -- K7: wann und warum ihr zweiter Faktor zurückgesetzt wurde, und von wem.
      'zweiter_faktor_ruecksetzungen', (
        select coalesce(jsonb_agg(jsonb_build_object('am', z.am, 'grund', z.grund, 'von', z.durch_name)
                                  order by z.am), '[]'::jsonb)
          from public.zwei_faktor_ruecksetzungen z where z.company_id = betrieb and z.user_id = p_id),
      -- V14: ihre Bitten um ein neues Passwort, und wer sie erledigt hat.
      'passwort_anfragen', (
        select coalesce(jsonb_agg(jsonb_build_object('angefragt_am', a.angefragt_am, 'erledigt_am', a.erledigt_am,
                                  'erledigt_wie', a.erledigt_wie, 'erledigt_von', a.erledigt_von_name)
                                  order by a.angefragt_am), '[]'::jsonb)
          from public.passwort_anfragen a where a.company_id = betrieb and a.user_id = p_id),
      'kontoumstellungen', (
        select coalesce(jsonb_agg(to_jsonb(k) - array['company_id'] order by k.am), '[]'::jsonb)
          from public.konto_umstellungen k where k.company_id = betrieb and k.user_id = p_id),
      'kalenderabo', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'art', case a.art when 'gesamt' then 'ganzer Einsatzplan' else 'eigene Einsätze' end,
                 'angelegt_am', a.angelegt_am, 'zuletzt_abgerufen', a.zuletzt_abgerufen)
                 order by a.art), '[]'::jsonb)
          from public.kalender_abos a where a.company_id = betrieb and a.user_id = p_id),
      -- Ohne die übrigen Teilnehmer: deren Namen gehören ihnen.
      'termine', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'art', t.art, 'datum', t.datum, 'von', t.zeit_von, 'bis', t.zeit_bis,
                 'baustelle', t.project_number, 'notiz', t.notiz) order by t.datum), '[]'::jsonb)
          from public.termine t where t.company_id = betrieb and p_id = any(t.teilnehmer)),
      'geburtsdatum', (
        select g.geburtsdatum from public.geburtsdaten g
         where g.company_id = betrieb and g.user_id = p_id),
      -- M10/B09: Nachrichten nur als Anzahl und Zeitraum; den Inhalt exportiert die Person selbst.
      'nachrichten', jsonb_build_object(
        'gesendet', (select count(*) from public.nachrichten n
                      where n.company_id = betrieb and n.von_uid = p_id),
        'erste', (select min(n.gesendet_am) from public.nachrichten n
                   where n.company_id = betrieb and n.von_uid = p_id),
        'letzte', (select max(n.gesendet_am) from public.nachrichten n
                    where n.company_id = betrieb and n.von_uid = p_id),
        'gespraeche', (select count(*) from public.nachrichten_teilnehmer t
                        where t.company_id = betrieb and t.user_id = p_id),
        'hinweis', 'Inhalte privater Gespräche stehen hier bewusst nicht. Die Person erhält sie selbst unter Mein Konto → Meine Nachrichten exportieren.'),
      -- E77: Reaktionen nur als Anzahl; den Inhalt exportiert die Person selbst.
      'nachricht_reaktionen', jsonb_build_object(
        'gesetzt', (select count(*) from public.nachricht_reaktionen r
                     where r.company_id = betrieb and r.user_id = p_id),
        'hinweis', 'Auf welche Nachricht reagiert wurde, steht hier bewusst nicht. Die Person erhält es selbst unter Mein Konto → Meine Nachrichten exportieren.'),
      'nachrichten_meldungen', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'rolle', case when m.gemeldet_von = p_id then 'gemeldet' else 'absender' end,
                 'gemeldet_am', m.gemeldet_am, 'gesendet_am', m.gesendet_am, 'text', m.text_kopie,
                 'grund', m.grund, 'status', m.status, 'vermerk', m.vermerk) order by m.gemeldet_am), '[]'::jsonb)
          from public.nachricht_meldungen m
         where m.company_id = betrieb and (m.gemeldet_von = p_id or m.von_uid = p_id) and m.von_uid is distinct from (select auth.uid())),
      'begruendungen_arbeitszeit', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'grenze', b.art, 'bezug', b.bezug, 'begruendung', b.text,
                 'eingetragen_von', b.von_name, 'am', b.am) order by b.bezug, b.art), '[]'::jsonb)
          from public.arbeitszeit_begruendungen b where b.company_id = betrieb and b.user_id = p_id)
    );

    -- L13: die Zwischenstände des Zeitkontos, aus den Zeitbuchungen gerechnet.
    -- K-6: nicht angekommene Scheine, die sie gemeldet hat (Klärfach).
    daten := daten || jsonb_build_object('scheine_nicht_angekommen', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'schein', k.schein_id, 'baustelle', k.baustelle, 'datum', k.datum, 'grund', k.grund,
               'gemeldet_am', k.gemeldet_am, 'erledigt_am', k.erledigt_am, 'erledigt_wie', k.erledigt_wie)
               order by k.gemeldet_am), '[]'::jsonb)
        from public.schein_klaerfaelle k where k.company_id = betrieb and k.gemeldet_von = p_id));

    daten := daten || jsonb_build_object('zeitkonto_monatsstaende', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'monat', z.monat, 'soll_min', z.soll_min, 'ist_min', z.ist_min,
               'gutschrift_min', z.gutschrift_min, 'pflichttage', z.pflichttage,
               'tage_ohne_buchung', z.ohne_buchung, 'gerechnet_am', z.gerechnet_am) order by z.monat), '[]'::jsonb)
        from app.zeitkonto_monatsstand z where z.company_id = betrieb and z.user_id = p_id));

    bearbeitet := jsonb_build_object(
      -- Auch genehmigt und später von jemand anderem zurückgenommen (Stand 18, G2).
      'urlaube_entschieden', (select count(*) from public.vacations v
        where v.company_id = betrieb and v.user_id <> p_id
          and (v.entschieden_von_uid = p_id or v.genehmigt_von_uid = p_id)),
      'krankmeldungen_eingetragen', (select count(*) from public.krankmeldungen k
        where k.company_id = betrieb and k.gemeldet_von_uid = p_id and k.user_id <> p_id),
      'zeitbuchungen_bearbeitet', (select count(*) from public.time_entries t
        where t.company_id = betrieb and t.last_edited_by_uid = p_id and t.user_id <> p_id),
      -- Runde 3, M2: für andere angelegt (der Anleger steht seither an der Buchung).
      'zeitbuchungen_angelegt', (select count(*) from public.time_entries t
        where t.company_id = betrieb and t.angelegt_von = p_id and t.user_id <> p_id),
      -- E50: Änderungen an den Buchungen anderer, laut Protokoll.
      'zeitbuchungen_verlauf_fuer_andere', (select count(*) from public.zeitbuchung_verlauf v
        where v.company_id = betrieb and v.von_uid = p_id and v.user_id <> p_id),
      -- M06b: Fassungen der freien Zeitfelder, die sie veröffentlicht, und Felder, die sie zuletzt geändert hat.
      'zeitfeld_fassungen_veroeffentlicht', (select count(*) from public.zeitfeld_fassungen f
        where f.company_id = betrieb and f.von_uid = p_id),
      'zeitfeld_definitionen_geaendert', (select count(*) from public.zeitfeld_definitionen d
        where d.company_id = betrieb and d.geaendert_von_uid = p_id),
      -- M01b: Änderungen an Kunden, Baustellen, Belegen, Wartungen und an anderen Personen.
      'aenderungsjournal_eintraege', (select count(*) from public.aenderungsjournal j
        where j.company_id = betrieb and j.von_uid = p_id
          and not (j.objektart = 'benutzer' and j.objekt_id = p_id)),
      -- F13: Bankbewegungen, die sie aus einem Kontoauszug verbucht hat.
      'kontoauszug_verbucht', (select count(*) from public.bank_buchungen b
        where b.company_id = betrieb and b.verbucht_von = p_id),
      -- F16: Rechnungen und Angebote, die sie per Mail gesendet hat.
      'belege_per_mail', (select count(*) from public.beleg_versand v
        where v.company_id = betrieb and v.von_uid = p_id),
      'zahlungen_erfasst', (select count(*) from public.zahlungseingaenge z
        where z.company_id = betrieb and z.erfasst_von = p_id),
      -- M01d: Angebote, die sie in den Papierkorb gelegt hat.
      'angebote_verworfen', (select count(*) from public.quotes q
        where q.company_id = betrieb and q.verworfen_von_uid = p_id),
      -- M02b: Eingänge, die sie erfasst bzw. geändert, abgelehnt oder übernommen hat.
      'auftragseingaenge_erfasst', (select count(*) from public.auftragseingaenge e
        where e.company_id = betrieb and e.erfasst_von_uid = p_id),
      'auftragseingaenge_bearbeitet', (select count(*) from public.auftragseingaenge e
        where e.company_id = betrieb and e.erfasst_von_uid is distinct from p_id
          and (e.bearbeitet_von_uid = p_id or e.abgelehnt_von_uid = p_id or e.uebernommen_von_uid = p_id)),
      -- M02a: Annahme-Links, die sie erzeugt bzw. widerrufen hat.
      'annahme_links_erzeugt', (select count(*) from public.angebot_links a
        where a.company_id = betrieb and a.erzeugt_von_uid = p_id),
      'annahme_links_widerrufen', (select count(*) from public.angebot_links a
        where a.company_id = betrieb and a.widerrufen_von_uid = p_id),
      'anforderungen_fuer_andere_erfasst', (select count(*) from public.material_orders o
        where o.company_id = betrieb and o.erfasst_von = p_id and o.user_id is distinct from p_id),
      'abholbereit_trotz_fehlbestand', (select count(*) from public.material_orders o
        where o.company_id = betrieb
          and exists (select 1 from jsonb_array_elements(o.lager_uebersteuert) e where e ->> 'von' = p_id::text)),
      'mahnungen_ausgestellt', (select count(*) from public.mahnungen m
        where m.company_id = betrieb and m.gemahnt_von = p_id),
      'exporte_uebergeben', (select count(*) from public.export_uebergaben u
        where u.company_id = betrieb and p_id in (u.uebergeben_von, u.zurueckgenommen_von)),
      'export_nachtraege', (select count(*) from public.export_nachtraege n
        where n.company_id = betrieb and n.erfasst_von = p_id),
      'rueckgaben_geklaert', (select count(*) from public.rueckgaben_geklaert g
        where g.company_id = betrieb and g.geklaert_von = p_id),
      'rechnungskorrekturen_ausgestellt', (select count(*) from public.rechnungskorrekturen k
        where k.company_id = betrieb and k.erstellt_von = p_id),
      'mahnungen_zurueckgenommen', (select count(*) from public.mahnungen m
        where m.company_id = betrieb and m.zurueckgenommen_von = p_id),
      'betriebsurlaube_angelegt', (select count(*) from public.betriebsurlaube b
        where b.company_id = betrieb and b.angelegt_von_uid = p_id),
      'einkaufsposten_angelegt', (select count(*) from public.einkauf_posten e
        where e.company_id = betrieb and e.angelegt_von_uid = p_id),
      -- M-9: Bestellungen beim Großhändler, die sie ausgelöst hat.
      'bestellungen_ausgeloest', (select count(*) from public.bestellungen b
        where b.company_id = betrieb and b.besteller_uid = p_id),
      'plaene_hochgeladen', (select count(*) from public.project_documents d
        where d.company_id = betrieb and d.hochgeladen_von = p_id),
      'kataloge_eingespielt', (select count(*) from public.datanorm_laeufe l
        where l.company_id = betrieb and l.angelegt_von = p_id),
      -- M03a: Lieferantenartikel, deren Zuordnung sie von Hand entschieden hat.
      'lieferantenartikel_zugeordnet', (select count(*) from public.lieferantenartikel a
        where a.company_id = betrieb and a.bestaetigt_von_uid = p_id),
      'supportfreigaben', (select count(*) from public.support_freigaben f
        where f.company_id = betrieb and (f.gewaehrt_von = p_id or f.widerrufen_von = p_id)),
      -- M04a: Schreibbefehle mit Vorgangskennung, etwa Umlagerungen.
      'befehle_ausgefuehrt', (select count(*) from public.befehle_vorgaenge b
        where b.company_id = betrieb and b.von_uid = p_id),
      'lagerbewegungen_erfasst', (select count(*) from public.lagerbewegungen l
        where l.company_id = betrieb and l.erfasst_von = p_id),
      -- F14: Zählungen und Zähllisten der Inventur.
      'inventur_gezaehlt', (select count(*) from public.inventur_zeilen z
        where z.company_id = betrieb and z.gezaehlt_von = p_id),
      'inventuren_angelegt_oder_gebucht', (select count(*) from public.inventuren i
        where i.company_id = betrieb and (i.angelegt_von = p_id or i.gebucht_von = p_id)),
      'zweite_faktoren_zurueckgesetzt', (select count(*) from public.zwei_faktor_ruecksetzungen z
        where z.company_id = betrieb and z.durch = p_id and z.user_id <> p_id),
      'passwort_anfragen_erledigt', (select count(*) from public.passwort_anfragen a
        where a.company_id = betrieb and a.erledigt_von = p_id and a.user_id <> p_id),
      'konten_umgestellt', (select count(*) from public.konto_umstellungen k
        where k.company_id = betrieb and k.durch = p_id and k.user_id <> p_id),
      'uids_geprueft', (select count(*) from public.uid_pruefungen u
        where u.company_id = betrieb and u.durch = p_id),
      -- N-S-5: Zähler der Obergrenze; eine Zeile lebt einen Tag.
      'uid_versuche', (select count(*) from app.uid_pruefung_versuche v
        where v.company_id = betrieb and v.user_id = p_id),
      'freistellungen_entschieden', (select count(*) from public.freistellungen f
        where f.company_id = betrieb and f.user_id <> p_id
          and (f.entschieden_von_uid = p_id or f.bestaetigt_von_uid = p_id)),
      'urlaub_hinweise_nachgetragen', (select count(*) from public.urlaub_hinweise uh
        where uh.company_id = betrieb and uh.user_id <> p_id and p_id in (uh.erteilt_von_uid, uh.entfernt_von_uid)),
      'zeitkonto_gebucht', (select count(*) from public.zeitkonto_buchungen zb
        where zb.company_id = betrieb and zb.user_id <> p_id and p_id in (zb.von_uid, zb.entfernt_von_uid)),
      'urlaubsansprueche_angepasst', (select count(*) from public.urlaubsanspruch_anpassungen a
        where a.company_id = betrieb and a.user_id <> p_id
          and (a.angelegt_von_uid = p_id or a.entfernt_von_uid = p_id)),
      'termine_angelegt', (select count(*) from public.termine t
        where t.company_id = betrieb and t.angelegt_von_uid = p_id and not (p_id = any(t.teilnehmer))),
      'arbeitszeit_begruendet', (select count(*) from public.arbeitszeit_begruendungen b
        where b.company_id = betrieb and b.von_uid = p_id and b.user_id <> p_id)
    );

    ergebnis := jsonb_build_object(
      'art', 'mitarbeiter',
      'person', person.name,
      'hinweis', 'Stunden auf Scheinen sind über den Namen zugeordnet — bei Namensgleichheit bitte vor dem Weitergeben durchsehen. Bei „als Bearbeiter" steht nur die Anzahl: der Inhalt gehört den anderen Personen.',
      'daten', daten,
      'als_bearbeiter', bearbeitet);

  elsif p_art = 'kunde' then
    select * into kunde from public.customers c where c.id = p_id and c.company_id = betrieb;
    if kunde.id is null then
      raise exception 'Diesen Kunden gibt es in diesem Betrieb nicht' using errcode = 'P0002';
    end if;

    daten := jsonb_build_object(
      'stammdaten', to_jsonb(kunde),
      'baustellen', (
        select coalesce(jsonb_agg(to_jsonb(b) - array['assigned_employees', 'project_managers']
                                  order by b.created_at), '[]'::jsonb)
          from public.projects b
         where b.company_id = betrieb
           and (b.customer_id = p_id
                or (b.customer_id is null and lower(btrim(b.customer_name)) = lower(btrim(kunde.name))))),
      'angebote', (
        select coalesce(jsonb_agg(to_jsonb(q) - array['verworfen_von_uid', 'verworfen_von_name'] || jsonb_build_object('positionen', (
                 select coalesce(jsonb_agg(to_jsonb(l) - array['company_id'] order by l.position), '[]'::jsonb)
                   from public.quote_lines l where l.quote_id = q.id)) order by q.quote_date), '[]'::jsonb)
          from public.quotes q
         where q.company_id = betrieb
           and (q.customer_id = p_id
                or (q.customer_id is null and lower(btrim(q.customer_name)) = lower(btrim(kunde.name))))),
      'rechnungen', (
        select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object(
                 'payment_status', app.rechnungsstand_heute(r),
                 'positionen', (
                   select coalesce(jsonb_agg(to_jsonb(l) - array['company_id'] order by l.position), '[]'::jsonb)
                     from public.invoice_lines l where l.invoice_id = r.id),
                 'zahlungen', (
                   select coalesce(jsonb_agg(jsonb_build_object(
                            'datum', z.datum, 'betrag', z.betrag, 'art', z.art, 'hinweis', z.hinweis)
                            order by z.datum), '[]'::jsonb)
                     from public.zahlungseingaenge z where z.invoice_id = r.id),
                 'zahlungen_nachgemeldet', (
                   select coalesce(jsonb_agg(jsonb_build_object(
                            'vorgang', n.vorgang, 'alt', n.alt, 'neu', n.neu, 'grund', n.grund, 'am', n.erfasst_am)
                            order by n.erfasst_am), '[]'::jsonb)
                     from public.export_nachtraege n where n.invoice_id = r.id),
                 'rueckgaben_geklaert', (
                   select coalesce(jsonb_agg(jsonb_build_object(
                            'menge', g.menge, 'vermerk', g.vermerk, 'am', g.geklaert_am)
                            order by g.geklaert_am), '[]'::jsonb)
                     from public.rueckgaben_geklaert g where g.invoice_id = r.id),
                 'korrekturen', (
                   select coalesce(jsonb_agg(jsonb_build_object(
                            'nummer', k.nummer, 'datum', k.datum, 'grund', k.grund, 'positionen', k.positionen,
                            'netto', k.netto, 'vat', k.vat, 'brutto', k.brutto,
                            'hebt_auf', (select h.nummer from public.rechnungskorrekturen h where h.id = k.hebt_auf))
                            order by k.erstellt_am), '[]'::jsonb)
                     from public.rechnungskorrekturen k where k.invoice_id = r.id),
                 'mahnungen', (
                   select coalesce(jsonb_agg(jsonb_build_object(
                            'stufe', m.stufe, 'datum', m.datum, 'frist', m.frist,
                            'spesen', m.spesen, 'inhalt', m.inhalt,
                            'zurueckgenommen_am', m.zurueckgenommen_am, 'zurueckgenommen_grund', m.zurueckgenommen_grund)
                            order by m.datum, m.angelegt_am), '[]'::jsonb)
                     from public.mahnungen m where m.invoice_id = r.id))
                 order by r.invoice_date), '[]'::jsonb)
          from public.invoices r
         where r.company_id = betrieb
           and (r.customer_id = p_id
                or (r.customer_id is null and lower(btrim(r.customer_name)) = lower(btrim(kunde.name))))),
      /*
        E-B9: Belege und Baustellen ANDERER, auf denen er vorkommt. Nur, was ihn
        betrifft — Leistung, Beträge und Name des anderen gehören nicht in
        seine Auskunft (Art 15 Abs 4 DSGVO).
      */
      'zustellanschrift_auf_rechnungen', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'nummer', r.invoice_number, 'datum', r.invoice_date,
                 'name', r.zustellung_name, 'anschrift', r.zustellung_anschrift) order by r.invoice_date), '[]'::jsonb)
          from public.invoices r where r.company_id = betrieb and r.zustellung_customer_id = p_id),
      -- Eine Mahnung geht über die Stelle von heute; ihr Schreiben hält nur Name und Anschrift fest.
      'zustellanschrift_auf_mahnungen', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'nummer', r.invoice_number, 'datum', m.datum, 'stufe', m.stufe,
                 'name', m.inhalt -> 'empfaenger' -> 'zustellung' ->> 'name',
                 'anschrift', m.inhalt -> 'empfaenger' -> 'zustellung' ->> 'anschrift') order by m.datum, m.angelegt_am), '[]'::jsonb)
          from public.mahnungen m join public.invoices r on r.id = m.invoice_id
         where m.company_id = betrieb
           and lower(btrim(m.inhalt -> 'empfaenger' -> 'zustellung' ->> 'name')) = lower(btrim(kunde.name))),
      'rechnungsempfaenger_von_baustellen', (
        select coalesce(jsonb_agg(jsonb_build_object('nummer', b.project_number) order by b.created_at), '[]'::jsonb)
          from public.projects b where b.company_id = betrieb and b.rechnung_an = p_id),
      'zustellanschrift_fuer_kunden', (
        select coalesce(jsonb_agg(jsonb_build_object('kennung', c.id) order by c.id), '[]'::jsonb)
          from public.customers c where c.company_id = betrieb and c.zustellung_an = p_id),
      'scheine', (
        select coalesce(jsonb_agg(
                 to_jsonb(s) - array['erstellt_von_uid', 'unterschrift_monteur']
                 || jsonb_build_object(
                   'stunden', (
                     select coalesce(jsonb_agg(to_jsonb(h) - array['company_id'] order by h.position), '[]'::jsonb)
                       from public.work_sheet_hours h where h.work_sheet_id = s.id),
                   'material', (
                     select coalesce(jsonb_agg(to_jsonb(m) - array['company_id'] order by m.position), '[]'::jsonb)
                       from public.work_sheet_material m where m.work_sheet_id = s.id),
                   'fotos', (
                     select coalesce(jsonb_agg(jsonb_build_object('ablage', f.pfad, 'bytes', f.bytes)
                                               order by f.position), '[]'::jsonb)
                       from public.work_sheet_photos f where f.work_sheet_id = s.id))
                 order by s.datum), '[]'::jsonb)
          from public.work_sheets s
         where s.company_id = betrieb
           and (s.customer_id = p_id
                or (s.customer_id is null and lower(btrim(s.customer_name)) = lower(btrim(kunde.name))))),
      'wartungen', (
        select coalesce(jsonb_agg(to_jsonb(w) || jsonb_build_object('ausfuehrungen', (
                 select coalesce(jsonb_agg(jsonb_build_object('am', a.am, 'baustelle', a.baustelle)
                                           order by a.am), '[]'::jsonb)
                   from public.wartung_ausfuehrungen a where a.wartung_id = w.id))
                 order by w.faellig_am), '[]'::jsonb)
          from public.wartungen w
         where w.company_id = betrieb
           and (w.customer_id = p_id
                or (w.customer_id is null and lower(btrim(w.customer_name)) = lower(btrim(kunde.name))))),
      'uid_pruefungen', (
        select coalesce(jsonb_agg(to_jsonb(u) - array['company_id', 'durch'] order by u.am), '[]'::jsonb)
          from public.uid_pruefungen u where u.company_id = betrieb and u.customer_id = p_id),
      -- M02c: seine Beteiligungen an Liegenschaften, mit Rolle und Zeitraum.
      'liegenschaft_beteiligungen', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'rolle', app.beteiligter_rolle_text(lb.rolle), 'liegenschaft', ll.bezeichnung,
                 'anschrift', ll.anschrift, 'top', lt.bezeichnung, 'hinweis', lb.hinweis,
                 'gueltig_ab', lb.gueltig_ab, 'gueltig_bis', lb.gueltig_bis, 'eingetragen_am', lb.created_at)
                 order by lb.created_at, lb.id), '[]'::jsonb)
          from public.liegenschaft_beteiligte lb
          join public.liegenschaften ll on ll.id = lb.liegenschaft_id
          left join public.liegenschaft_tops lt on lt.id = lb.top_id
         where lb.company_id = betrieb and lb.customer_id = p_id),
      -- M02b: seine Eingänge — ohne wer im Betrieb erfasst, geändert, abgelehnt oder übernommen hat.
      'auftragseingaenge', (
        select coalesce(jsonb_agg(to_jsonb(e) - array['company_id', 'dringlichkeit_rang',
                 'erfasst_von_uid', 'erfasst_von_name', 'bearbeitet_von_uid', 'bearbeitet_von_name',
                 'abgelehnt_von_uid', 'abgelehnt_von_name', 'uebernommen_von_uid', 'uebernommen_von_name']
                 order by e.eingegangen_am, e.id), '[]'::jsonb)
          from public.auftragseingaenge e
         where e.company_id = betrieb and e.customer_id = p_id),
      -- M02a: die Annahme-Links seiner Angebote — ohne wer im Betrieb erzeugt oder widerrufen hat.
      'annahme_links', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'angebot', q.quote_number, 'erzeugt_am', a.erzeugt_am, 'gueltig_bis', a.gueltig_bis,
                 'widerrufen_am', a.widerrufen_am,
                 'zuerst_geoeffnet_am', a.zuerst_geoeffnet_am, 'zuletzt_geoeffnet_am', a.zuletzt_geoeffnet_am,
                 'geoeffnet_anzahl', a.geoeffnet_anzahl,
                 'angenommen_am', a.angenommen_am, 'angenommen_name', a.angenommen_name,
                 'angenommen_unterschrift', a.angenommen_unterschrift,
                 'abgelehnt_am', a.abgelehnt_am, 'abgelehnt_name', a.abgelehnt_name,
                 'abgelehnt_grund', a.abgelehnt_grund, 'pruefsumme', a.schnappschuss_hash,
                 -- K-4: E-Mail, Rechtstexte, Verlangen und Widerruf über den Link.
                 'angenommen_email', a.angenommen_email, 'rechtstexte_gelesen', a.rechtstexte_gelesen,
                 'vorzeitig_verlangt', a.vorzeitig_verlangt, 'vertrag_widerrufen_am', a.vertrag_widerrufen_am,
                 'widerruf_name', a.widerruf_name, 'widerruf_email', a.widerruf_email)
                 order by a.erzeugt_am, a.id), '[]'::jsonb)
          from public.angebot_links a
          join public.quotes q on q.id = a.quote_id
         where a.company_id = betrieb
           and (q.customer_id = p_id
                or (q.customer_id is null and lower(btrim(q.customer_name)) = lower(btrim(kunde.name))))),
      -- F16: seine Rechnungen und Angebote per Mail — an welche Adressen, wann; ohne wer im Betrieb gesendet hat.
      'belege_per_mail', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'beleg', v.beleg_nummer, 'art', v.art, 'an', to_jsonb(v.an), 'betreff', v.betreff,
                 'anhang', v.anhang_name, 'mit_link', v.mit_link, 'zustand', v.zustand, 'am', v.angefragt_am)
                 order by v.angefragt_am, v.id), '[]'::jsonb)
          from public.beleg_versand v
          left join public.invoices r on r.id = v.invoice_id
          left join public.quotes q on q.id = v.quote_id
         where v.company_id = betrieb
           -- E-B9: auch die, die er „p. A.“ für einen anderen bekam.
           and (r.customer_id = p_id or r.zustellung_customer_id = p_id or q.customer_id = p_id
                or (coalesce(r.customer_id, q.customer_id) is null
                    and lower(btrim(coalesce(r.customer_name, q.customer_name))) = lower(btrim(kunde.name))))),
      -- M01b: was an ihm und seinen Objekten geändert wurde — ohne die Namen der Bearbeiter.
      'aenderungsjournal', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'objekt', j.objektart, 'bezeichnung', j.bezeichnung, 'art', j.art,
                 'aenderungen', j.aenderungen - array['assigned_employees', 'project_managers'], 'am', j.am)
                 order by j.am, j.id), '[]'::jsonb)
          from public.aenderungsjournal j
         where j.company_id = betrieb and j.kunde_id = p_id),
      -- Ohne Teilnehmer und Anleger: das sind Mitarbeiter, nicht der Kunde.
      'termine', (
        select coalesce(jsonb_agg(jsonb_build_object(
                 'art', t.art, 'datum', t.datum, 'von', t.zeit_von, 'bis', t.zeit_bis,
                 'baustelle', t.project_number, 'notiz', t.notiz) order by t.datum), '[]'::jsonb)
          from public.termine t
         where t.company_id = betrieb
           and (t.customer_id = p_id
                or t.project_id in (select b.id from public.projects b
                                     where b.company_id = betrieb and b.customer_id = p_id)))
    );

    -- K-6: nicht angekommene Scheine mit seinem Namen, samt seiner Unterschrift (Klärfach).
    daten := daten || jsonb_build_object('scheine_nicht_angekommen', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'schein', k.schein_id, 'baustelle', k.baustelle, 'datum', k.datum, 'grund', k.grund,
               'gemeldet_am', k.gemeldet_am, 'erledigt_am', k.erledigt_am,
               'unterschrift_kunde', (
                 select v -> 'daten' -> 'parameter' -> 'p_kunde' from jsonb_array_elements(k.vorgaenge) v
                  where v -> 'daten' ->> 'funktion' = 'schein_unterschreiben'
                  order by (v ->> 'folge')::numeric desc nulls last limit 1))
               order by k.gemeldet_am), '[]'::jsonb)
        from public.schein_klaerfaelle k
       where k.company_id = betrieb
         and (k.kunde_id = p_id
              or (k.kunde_id is null and lower(btrim(k.kunde_name)) = lower(btrim(kunde.name))))));

    ergebnis := jsonb_build_object(
      'art', 'kunde',
      'person', kunde.name,
      'hinweis', 'Ältere Baustellen, Angebote, Rechnungen, Scheine und Wartungen ohne Kundenkennung sind über den Namen zugeordnet — bei Namensgleichheit bitte vor dem Weitergeben durchsehen. Fotos stehen mit ihrem Ablageort darin; die Dateien selbst liegen im Speicher.',
      'daten', daten);

  else
    raise exception 'Unbekannte Art: % — erwartet „mitarbeiter" oder „kunde"', p_art
      using errcode = '22023';
  end if;


  if exists(select 1 from app.auszug_arbeitsstand a where a.betrieb = (select app.betrieb())
      and a.inhalt->>'sammlung' = case when p_art = 'mitarbeiter' then 'users' else 'customers' end
      and a.inhalt->'daten'->>'id' = p_id::text) then
    ergebnis := jsonb_set(ergebnis, '{daten,sicherung_arbeitskopien}', (
      select jsonb_agg(z.daten) from (
        select distinct jsonb_build_object('angelegt_am', a.erstellt,
          'spaetestens_geloescht_am', a.erstellt + interval '25 hours') as daten
        from app.auszug_arbeitsstand a where a.betrieb = (select app.betrieb())
          and a.inhalt->>'sammlung' = case when p_art = 'mitarbeiter' then 'users' else 'customers' end
          and a.inhalt->'daten'->>'id' = p_id::text
      ) z
    ));
  end if;
  ergebnis := ergebnis || jsonb_build_object(
    'betrieb', (select jsonb_build_object('id', c.id, 'name', c.name)
                  from public.companies c where c.id = betrieb),
    'erstellt_am', now(),
    'anzahl', (select coalesce(jsonb_object_agg(k, case jsonb_typeof(v)
                                                     when 'array' then jsonb_array_length(v)
                                                     when 'null' then 0
                                                     else 1 end), '{}'::jsonb)
                 from jsonb_each(ergebnis -> 'daten') as e(k, v)));

  groesse := octet_length(ergebnis::text);
  if groesse > grenze then
    raise exception 'Die Auskunft ist mit % MB zu groß für den Abruf in der App. Bitte die Datensicherung herunterladen und die Zeilen dieser Person daraus nehmen.',
      round(groesse / 1048576.0, 1)
      using errcode = '54000';
  end if;

  return ergebnis;
end;
$function$;

create or replace function public.person_loeschen(p_art text, p_id uuid, p_nur_pruefen boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  betrieb text := app.betrieb();
  person public.users;
  kunde public.customers;
  sofort jsonb;
  vorher jsonb;
  aufbewahren jsonb;
  ganz boolean := false;
  rechtsgrund constant text := '§ 132 BAO — sieben Jahre ab Ende des Kalenderjahrs';
begin
  if betrieb is null or not app.betriebsmitglied(betrieb)
     or not app.hat_rolle(array['Geschäftsführung', 'Administrator']) then
    raise exception 'Eine Löschung nach DSGVO veranlasst die Geschäftsführung'
      using errcode = '42501';
  end if;

  if p_art = 'mitarbeiter' then
    select * into person from public.users u where u.id = p_id and u.company_id = betrieb;
    if person.id is null then
      raise exception 'Diese Person gibt es in diesem Betrieb nicht' using errcode = 'P0002';
    end if;
    if person.active is distinct from false then
      raise exception 'Zuerst das Konto deaktivieren — wer noch arbeitet, braucht Einsätze und Zeiten'
        using errcode = '55000';
    end if;

    sofort := jsonb_build_object(
      'einstellungen', (select count(*) from public.user_prefs p where p.user_id = p_id),
      'startseite', (select count(*) from public.startseite_wahl s where s.user_id = p_id),
      'fehlerprotokoll', (select count(*) from public.fehlerprotokoll f
                           where f.company_id = betrieb and f.user_id = p_id),
      'einsaetze', (select count(*) from public.assignments e
                     where e.company_id = betrieb and e.user_id = p_id),
      'ruestlisten', (select count(*) from public.einsatz_material r
                       where r.company_id = betrieb and p_id = any(r.uids)),
      'baustellen', (select count(*) from public.projects b
                      where b.company_id = betrieb
                        and (p_id = any(b.assigned_employees) or p_id = any(b.project_managers))),
      'termine', (select count(*) from public.termine t
                   where t.company_id = betrieb and p_id = any(t.teilnehmer)),
      -- M04a: als Standardfahrer eingetragen.
      'standardfahrer', (select count(*) from public.fahrzeuge f
                          where f.company_id = betrieb and f.standardfahrer_uid = p_id),
      -- M-7: als weiterer Fahrer eingetragen.
      'weiterer_fahrer', (select count(*) from public.fahrzeug_fahrer w
                           where w.company_id = betrieb and w.user_id = p_id),
      -- M10/B09: ihre Nachrichten (Text und Anhänge) und Teilnahmen.
      'nachrichten', (select count(*) from public.nachrichten n
                       where n.company_id = betrieb and n.von_uid = p_id and n.text is not null),
      -- E77: ihre Reaktionen.
      'nachricht_reaktionen', (select count(*) from public.nachricht_reaktionen r
                                where r.company_id = betrieb and r.user_id = p_id),
      'nachrichten_teilnehmer', (select count(*) from public.nachrichten_teilnehmer t
                                  where t.company_id = betrieb and t.user_id = p_id),
      'zwei_faktor_ruecksetzungen', (select count(*) from public.zwei_faktor_ruecksetzungen z
                                      where z.company_id = betrieb and (z.user_id = p_id or z.durch = p_id)),
      'passwort_anfragen', (select count(*) from public.passwort_anfragen a
                             where a.company_id = betrieb and (a.user_id = p_id or a.erledigt_von = p_id)),
      'kontoumstellungen', (select count(*) from public.konto_umstellungen k
                             where k.company_id = betrieb and (k.user_id = p_id or k.durch = p_id)),
      -- F14: ihre Zählungen in offenen Zähllisten — noch kein Protokoll.
      'offene_zaehllisten', (select count(*) from public.inventur_zeilen z
                              where z.company_id = betrieb and z.offen and z.gezaehlt_von = p_id),
      'bank_buchungen', (select count(*) from public.bank_buchungen b
                          where b.company_id = betrieb and b.verbucht_von = p_id),
      'beleg_versand', (select count(*) from public.beleg_versand v
                         where v.company_id = betrieb and v.von_uid = p_id),
      -- K-6: von ihr gemeldete Klärfälle — Kennung und Name gehen, der Fall bleibt als Beleg.
      'scheine_nicht_angekommen', (select count(*) from public.schein_klaerfaelle k
                                    where k.company_id = betrieb and k.gemeldet_von = p_id),
      -- S-12: ihr Name an Plänen, Zuordnungen und Zeitfeldern — dafür gibt es keine Aufbewahrungspflicht.
      'plaene_hochgeladen', (select count(*) from public.project_documents d
                              where d.company_id = betrieb and d.hochgeladen_von = p_id),
      'lieferantenartikel_zugeordnet', (select count(*) from public.lieferantenartikel a
                                         where a.company_id = betrieb and a.bestaetigt_von_uid = p_id),
      'zeitfeld_definitionen', (select count(*) from public.zeitfeld_definitionen d
                                 where d.company_id = betrieb and d.geaendert_von_uid = p_id),
      -- N-S-5: Zähler der Obergrenze für UID-Prüfungen.
      'uid_versuche', (select count(*) from app.uid_pruefung_versuche v
                        where v.company_id = betrieb and v.user_id = p_id),
      'geburtsdatum', (select count(*) from public.geburtsdaten g
                        where g.company_id = betrieb and g.user_id = p_id));

    select coalesce(jsonb_agg(z) filter (where (z ->> 'anzahl')::integer > 0), '[]'::jsonb)
      into aufbewahren
      from (
        select jsonb_build_object('was', 'Zeitbuchungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(t.date)), 'grund', rechtsgrund) as z
          from public.time_entries t where t.company_id = betrieb and t.user_id = p_id
        union all
        -- G6: ihr Name auf festgehaltenen Leistungsnachweisen — Teil der Rechnung, aufbewahrt wie sie.
        select jsonb_build_object('was', 'Leistungsnachweise auf Rechnungen', 'anzahl', count(distinct r.id),
                                  'bis', max(app.aufbewahrt_bis(r.invoice_date)),
                                  'grund', '§ 132 BAO — der Leistungsnachweis gehört zur Rechnung, die sieben Jahre aufbewahrt wird')
          from public.invoices r
         where r.company_id = betrieb and r.leistungsnachweis is not null
           and exists (select 1 from jsonb_array_elements(r.leistungsnachweis) z where z ->> 'uid' = p_id::text)
        union all
        select jsonb_build_object('was','Korrekturanträge zu Arbeitszeiten','anzahl',count(*),'bis',max(app.aufbewahrt_bis(a.datum)),'grund',rechtsgrund)
        from public.zeitkorrekturen a where a.company_id=betrieb and a.user_id=p_id
        union all
        select jsonb_build_object('was','Zeitsitzungen mit Verlauf','anzahl',count(*),'bis',max(app.aufbewahrt_bis((s.aktualisiert_am at time zone 'Europe/Vienna')::date)),'grund',rechtsgrund)
        from public.zeitsitzungen s where s.company_id=betrieb and s.user_id=p_id
        union all
        -- E50: das Änderungsprotokoll gehört zur Arbeitszeitaufzeichnung und bleibt mit ihr.
        select jsonb_build_object('was', 'Änderungsprotokoll der Zeitbuchungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(v.datum)), 'grund', rechtsgrund)
          from public.zeitbuchung_verlauf v where v.company_id = betrieb and v.user_id = p_id
        union all
        -- M06b: die freien Angaben gehören zur Arbeitszeitaufzeichnung und bleiben mit ihr.
        select jsonb_build_object('was', 'Freie Angaben der Zeitbuchungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(w.datum)), 'grund', rechtsgrund)
          from public.zeitbuchung_feldwerte w where w.company_id = betrieb and w.user_id = p_id
        union all
        -- M01b: der Verlauf der Stammdaten ist Lohnunterlage wie die Buchungen.
        select jsonb_build_object('was', 'Änderungsjournal der Stammdaten', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis((j.am at time zone 'Europe/Vienna')::date)),
                                  'grund', rechtsgrund)
          from public.aenderungsjournal j
         where j.company_id = betrieb and j.objektart = 'benutzer' and j.objekt_id = p_id
        union all
        select jsonb_build_object('was', 'Urlaube und Zeitausgleich', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(v.bis)), 'grund', rechtsgrund)
          from public.vacations v where v.company_id = betrieb and v.user_id = p_id
        union all
        select jsonb_build_object('was', 'Krankmeldungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(k.bis)), 'grund', rechtsgrund)
          from public.krankmeldungen k where k.company_id = betrieb and k.user_id = p_id
        union all
        select jsonb_build_object('was', 'Sonderurlaub und Freistellungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(f.bis)), 'grund', rechtsgrund)
          from public.freistellungen f where f.company_id = betrieb and f.user_id = p_id
        union all
        -- Sie bestimmen den Resturlaub — Teil der Lohnverrechnung wie die Urlaube.
        select jsonb_build_object('was', 'Anpassungen des Urlaubsanspruchs', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(make_date(a.urlaubsjahr + 1, 12, 31))),
                                  'grund', rechtsgrund)
          from public.urlaubsanspruch_anpassungen a where a.company_id = betrieb and a.user_id = p_id
        union all
        select jsonb_build_object('was', 'Hinweise vor der Verjährung von Urlaub', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(uh.verjaehrt_am)), 'grund', rechtsgrund)
          from public.urlaub_hinweise uh where uh.company_id = betrieb and uh.user_id = p_id
        union all
        select jsonb_build_object('was', 'Buchungen am Zeitkonto', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(zb.tag)), 'grund', rechtsgrund)
          from public.zeitkonto_buchungen zb where zb.company_id = betrieb and zb.user_id = p_id
        union all
        select jsonb_build_object('was', 'Monatsbilanzen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis((m.monat || '-01')::date)), 'grund', rechtsgrund)
          from public.monthly_stats m where m.company_id = betrieb and m.user_id = p_id
        union all
        select jsonb_build_object('was', 'Materialanforderungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(o.created_at::date)), 'grund', rechtsgrund)
          from public.material_orders o where o.company_id = betrieb and o.user_id = p_id
        union all
        -- Sie gehören zu den Arbeitszeitaufzeichnungen und bleiben mit ihnen.
        select jsonb_build_object('was', 'Begründungen zu Arbeitszeitgrenzen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(b.bezug)), 'grund', rechtsgrund)
          from public.arbeitszeit_begruendungen b where b.company_id = betrieb and b.user_id = p_id
        union all
        -- F14: das Inventurprotokoll ist Buchhaltungsunterlage wie die Bewegungen im Lager.
        select jsonb_build_object('was', 'Inventurprotokolle', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis((i.gebucht_am at time zone 'Europe/Vienna')::date)),
                                  'grund', rechtsgrund)
          from public.inventuren i
         where i.company_id = betrieb and i.zustand = 'gebucht'
           and (i.angelegt_von = p_id or i.gebucht_von = p_id
                or exists (select 1 from public.inventur_zeilen z where z.inventur_id = i.id and z.gezaehlt_von = p_id))
        union all
        -- Ihr Name an den Bewegungen des Lagers — Buchhaltungsunterlage wie die Anforderungen.
        select jsonb_build_object('was', 'Bewegungsprotokoll des Lagers', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis((l.created_at at time zone 'Europe/Vienna')::date)),
                                  'grund', rechtsgrund)
          from public.lagerbewegungen l where l.company_id = betrieb and l.erfasst_von = p_id
        union all
        -- S-12: was die Auskunft längst zählt, nennt jetzt auch dieser Bericht.
        -- Ein Entwurf ist kein Beleg: er hat keine Frist, und die Leitung kann ihn löschen.
        select jsonb_build_object('was', 'Handwerksscheine mit Unterschrift', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(s.datum)), 'grund', rechtsgrund)
          from public.work_sheets s where s.company_id = betrieb and s.erstellt_von_uid = p_id
           and s.status in ('Unterschrieben', 'Storniert')
        union all
        select jsonb_build_object('was', 'Entwürfe und verworfene Handwerksscheine', 'anzahl', count(*), 'bis', null,
                                  'grund', 'Arbeitsstand ohne Unterschrift — bleibt, bis die Leitung den Schein löscht')
          from public.work_sheets s
         where s.company_id = betrieb and s.status in ('Entwurf', 'Verworfen')
           and (s.erstellt_von_uid = p_id
                or exists (select 1 from public.work_sheet_hours h
                            where h.work_sheet_id = s.id and lower(btrim(h.mitarbeiter)) = lower(btrim(person.name))))
        union all
        -- Nach dem Namen, wie in der Auskunft: die Stundenzeilen tragen keine Kennung.
        select jsonb_build_object('was', 'Stunden auf Handwerksscheinen (nach dem Namen)', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(s.datum)), 'grund', rechtsgrund)
          from public.work_sheet_hours h join public.work_sheets s on s.id = h.work_sheet_id
         where h.company_id = betrieb and lower(btrim(h.mitarbeiter)) = lower(btrim(person.name))
           and s.status in ('Unterschrieben', 'Storniert')
        union all
        select jsonb_build_object('was', 'Mahnungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(m.datum)), 'grund', rechtsgrund)
          from public.mahnungen m where m.company_id = betrieb and p_id in (m.gemahnt_von, m.zurueckgenommen_von)
        union all
        select jsonb_build_object('was', 'Rechnungskorrekturen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(k.datum)), 'grund', rechtsgrund)
          from public.rechnungskorrekturen k where k.company_id = betrieb and k.erstellt_von = p_id
        union all
        select jsonb_build_object('was', 'Geklärte Rückgaben nach der Rechnung', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis((g.geklaert_am at time zone 'Europe/Vienna')::date)), 'grund', rechtsgrund)
          from public.rueckgaben_geklaert g
         where g.company_id = betrieb and g.geklaert_von = p_id
        union all
        select jsonb_build_object('was', 'Übergaben an die Kanzlei und Nachträge', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(x.tag)), 'grund', rechtsgrund)
          from (select u.bis as tag from public.export_uebergaben u
                 where u.company_id = betrieb and p_id in (u.uebergeben_von, u.zurueckgenommen_von)
                union all
                select (n.erfasst_am at time zone 'Europe/Vienna')::date from public.export_nachtraege n
                 where n.company_id = betrieb and n.erfasst_von = p_id) x
        union all
        select jsonb_build_object('was', 'Angebote und Annahme-Links', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(q.quote_date)), 'grund', rechtsgrund)
          from public.quotes q
         where q.company_id = betrieb
           and (q.verworfen_von_uid = p_id
                or exists (select 1 from public.angebot_links a
                            where a.quote_id = q.id and p_id in (a.erzeugt_von_uid, a.widerrufen_von_uid)))
        union all
        select jsonb_build_object('was', 'Auftragseingänge', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis((e.created_at at time zone 'Europe/Vienna')::date)),
                                  'grund', rechtsgrund)
          from public.auftragseingaenge e
         where e.company_id = betrieb
           and p_id in (e.erfasst_von_uid, e.bearbeitet_von_uid, e.abgelehnt_von_uid, e.uebernommen_von_uid)
        union all
        /*
          DER REST ALS EINE ZEILE: wer an Einträgen anderer steht (genehmigt,
          eingetragen, verbucht, geprüft). Ohne eigene Frist — der Vermerk ist
          Teil des Eintrags. Welche Tabellen das sind, hält die Zuordnung in
          `personLoeschen.test.ts` gegen die Auskunft.
        */
        select jsonb_build_object('was', 'Vermerke als Bearbeiter an anderen Einträgen', 'anzahl', sum(v.n), 'bis', null,
                                  'grund', 'Wer etwas eingetragen oder entschieden hat, gehört zum Eintrag und bleibt so lange wie er')
          from (
            select count(*) as n from public.vacations x where x.company_id = betrieb and x.user_id <> p_id and p_id in (x.entschieden_von_uid, x.genehmigt_von_uid)
            union all select count(*) from public.krankmeldungen x where x.company_id = betrieb and x.user_id <> p_id and x.gemeldet_von_uid = p_id
            union all select count(*) from public.time_entries x where x.company_id = betrieb and x.user_id <> p_id and p_id in (x.last_edited_by_uid, x.angelegt_von)
            union all select count(*) from public.zeitbuchung_verlauf x where x.company_id = betrieb and x.user_id <> p_id and x.von_uid = p_id
            union all select count(*) from public.zeitfeld_fassungen x where x.company_id = betrieb and x.von_uid = p_id
            union all select count(*) from public.aenderungsjournal x where x.company_id = betrieb and x.von_uid = p_id and not (x.objektart = 'benutzer' and x.objekt_id = p_id)
            union all select count(*) from public.zahlungseingaenge x where x.company_id = betrieb and x.erfasst_von = p_id
            union all select count(*) from public.material_orders x where x.company_id = betrieb and x.user_id is distinct from p_id and x.erfasst_von = p_id
            union all select count(*) from public.material_orders x where x.company_id = betrieb and exists (select 1 from jsonb_array_elements(x.lager_uebersteuert) e where e ->> 'von' = p_id::text)
            union all select count(*) from public.betriebsurlaube x where x.company_id = betrieb and x.angelegt_von_uid = p_id
            union all select count(*) from public.einkauf_posten x where x.company_id = betrieb and x.angelegt_von_uid = p_id
            union all select count(*) from public.datanorm_laeufe x where x.company_id = betrieb and x.angelegt_von = p_id
            union all select count(*) from public.support_freigaben x where x.company_id = betrieb and p_id in (x.gewaehrt_von, x.widerrufen_von)
            union all select count(*) from public.befehle_vorgaenge x where x.company_id = betrieb and x.von_uid = p_id
            union all select count(*) from public.uid_pruefungen x where x.company_id = betrieb and x.durch = p_id
            union all select count(*) from public.freistellungen x where x.company_id = betrieb and x.user_id <> p_id and p_id in (x.entschieden_von_uid, x.bestaetigt_von_uid)
            union all select count(*) from public.urlaubsanspruch_anpassungen x where x.company_id = betrieb and x.user_id <> p_id and p_id in (x.angelegt_von_uid, x.entfernt_von_uid)
            union all select count(*) from public.urlaub_hinweise x where x.company_id = betrieb and x.user_id <> p_id and p_id in (x.erteilt_von_uid, x.entfernt_von_uid)
            union all select count(*) from public.zeitkonto_buchungen x where x.company_id = betrieb and x.user_id <> p_id and p_id in (x.von_uid, x.entfernt_von_uid)
            union all select count(*) from public.termine x where x.company_id = betrieb and x.angelegt_von_uid = p_id
            union all select count(*) from public.arbeitszeit_begruendungen x where x.company_id = betrieb and x.user_id <> p_id and x.von_uid = p_id
          ) v
        union all
        -- M10/B09: Meldungen bleiben bei der Führung, bis sie sie als erledigt löscht.
        select jsonb_build_object('was', 'Gemeldete Nachrichten', 'anzahl', count(*), 'bis', null,
                                  'grund', 'Art. 17 Abs. 3 lit. e DSGVO — bis die Geschäftsführung die Meldung als erledigt löscht')
          from public.nachricht_meldungen m
         where m.company_id = betrieb and (m.gemeldet_von = p_id or m.von_uid = p_id) and m.von_uid is distinct from (select auth.uid())
      ) teile;

    -- Offene Anträge mit hochgeladenem Nachweis: erst das Entscheiden entfernt die Datei.
    select coalesce(jsonb_agg(jsonb_build_object('was', 'Offener Antrag auf Sonderurlaub mit Nachweis',
                                                 'von', f.von, 'bis', f.bis) order by f.von), '[]'::jsonb)
      into vorher
      from public.freistellungen f
     where f.company_id = betrieb and f.user_id = p_id
       and f.status = 'Beantragt' and f.nachweis_pfad is not null;
    if not p_nur_pruefen and jsonb_array_length(vorher) > 0 then
      raise exception 'Zuerst über den offenen Sonderurlaub entscheiden — dabei wird der hochgeladene Nachweis entfernt'
        using errcode = '55000';
    end if;

    if not p_nur_pruefen then
      delete from app.auszug_arbeitsstand a where a.betrieb = (select app.betrieb());
      delete from public.user_prefs p where p.user_id = p_id;
      -- L13: gerechnete Zwischenstände; gefüllt wird nur für aktive Konten, sie entstehen nicht neu.
      delete from app.zeitkonto_monatsstand z where z.user_id = p_id;
      delete from public.startseite_wahl s where s.user_id = p_id;
      delete from public.fehlerprotokoll f where f.company_id = betrieb and f.user_id = p_id;
      delete from public.assignments e where e.company_id = betrieb and e.user_id = p_id;
      update public.einsatz_material r
         set uids = array_remove(r.uids, p_id)
       where r.company_id = betrieb and p_id = any(r.uids);
      update public.projects b
         set assigned_employees = array_remove(b.assigned_employees, p_id),
             project_managers = array_remove(b.project_managers, p_id)
       where b.company_id = betrieb
         and (p_id = any(b.assigned_employees) or p_id = any(b.project_managers));
      update public.termine t
         set teilnehmer = array_remove(t.teilnehmer, p_id)
       where t.company_id = betrieb and p_id = any(t.teilnehmer);
      delete from public.geburtsdaten g where g.company_id = betrieb and g.user_id = p_id;
      delete from app.uid_pruefung_versuche v where v.company_id = betrieb and v.user_id = p_id;
      update public.schein_klaerfaelle k set gemeldet_von = null, gemeldet_von_name = 'Gelöschtes Konto'
       where k.company_id = betrieb and k.gemeldet_von = p_id;
      update public.beleg_versand v set von_uid = null, von_name = null
       where v.company_id = betrieb and v.von_uid = p_id;
      -- M-9: die Bestellung bleibt als Beleg, der Name des Bestellers geht.
      update public.bestellungen b set besteller_uid = null, besteller_name = null
       where b.company_id = betrieb and b.besteller_uid = p_id;
      -- S-12: Pläne, Zuordnungen und Zeitfelder bleiben, ihr Name daran geht.
      update public.project_documents d set hochgeladen_von = null, hochgeladen_von_name = null
       where d.company_id = betrieb and d.hochgeladen_von = p_id;
      perform set_config('app.person_geht', 'ja', true);
      update public.lieferantenartikel a set bestaetigt_von_uid = null, bestaetigt_von_name = null
       where a.company_id = betrieb and a.bestaetigt_von_uid = p_id;
      perform set_config('app.person_geht', '', true);
      update public.zeitfeld_definitionen d set geaendert_von_uid = null, geaendert_von_name = null
       where d.company_id = betrieb and d.geaendert_von_uid = p_id;
      update public.bank_buchungen b set verbucht_von = null, verbucht_von_name = null
       where b.company_id = betrieb and b.verbucht_von = p_id;
      delete from public.konto_umstellungen k where k.company_id = betrieb and k.user_id = p_id;
      update public.konto_umstellungen k set durch = null, durch_name = null
       where k.company_id = betrieb and k.durch = p_id;
      delete from public.passwort_anfragen a where a.company_id = betrieb and a.user_id = p_id;
      update public.passwort_anfragen a set erledigt_von = null, erledigt_von_name = null
       where a.company_id = betrieb and a.erledigt_von = p_id;
      delete from public.zwei_faktor_ruecksetzungen z where z.company_id = betrieb and z.user_id = p_id;
      update public.zwei_faktor_ruecksetzungen z set durch = null, durch_name = null
       where z.company_id = betrieb and z.durch = p_id;
      -- Z6: der Stand des Monats bleibt, wer ihn gesetzt hat, nicht.
      update public.zeit_monatsabschluesse m set von_uid = null, von_name = 'Gelöschtes Konto'
       where m.company_id = betrieb and m.von_uid = p_id;
      -- M10/B09: Text, Erwähnungen und Anhänge ihrer Nachrichten gehen; die Zeile bleibt als Platzhalter.
      perform app.nachrichten_anhaenge_entfernen(array(
        select n.id from public.nachrichten n where n.company_id = betrieb and n.von_uid = p_id));
      update public.nachrichten n
         set text = null, erwaehnt = '{}', bearbeitet_am = null, von_uid = null, von_name = 'Gelöschtes Konto',
             geloescht_am = coalesce(n.geloescht_am, now())
       where n.company_id = betrieb and n.von_uid = p_id;
      update public.nachrichten n set erwaehnt = array_remove(n.erwaehnt, p_id)
       where n.company_id = betrieb and p_id = any(n.erwaehnt);
      -- E77: ihre Reaktionen gehen sofort.
      delete from public.nachricht_reaktionen r where r.company_id = betrieb and r.user_id = p_id;
      delete from public.nachrichten_teilnehmer t where t.company_id = betrieb and t.user_id = p_id;
      perform app.nachrichten_anhaenge_entfernen(array(
        select n.id from public.nachrichten n join public.nachrichten_kanaele k on k.id = n.kanal_id
         where k.company_id = betrieb and k.privat
           and not exists (select 1 from public.nachrichten_teilnehmer t where t.kanal_id = k.id and t.verlassen_am is null)));
      delete from public.nachrichten_kanaele k
       where k.company_id = betrieb and k.privat
         and not exists (select 1 from public.nachrichten_teilnehmer t where t.kanal_id = k.id and t.verlassen_am is null);
      perform app.nachrichten_aufraeumen_anstossen();
      update public.fahrzeuge f set standardfahrer_uid = null, geaendert_am = now()
       where f.company_id = betrieb and f.standardfahrer_uid = p_id;
      delete from public.fahrzeug_fahrer w where w.company_id = betrieb and w.user_id = p_id;
      -- Runde 3, H1: der zweite Faktor und seine Codes gehen sofort — sie dienen nur der Anmeldung.
      -- F14: in offenen Zähllisten (noch kein Protokoll) gehen Name und Kennung.
      update public.inventur_zeilen z set gezaehlt_von = null, gezaehlt_von_name = null
       where z.company_id = betrieb and z.offen and z.gezaehlt_von = p_id;
      update public.inventuren i set angelegt_von = null, angelegt_von_name = null
       where i.company_id = betrieb and i.zustand = 'offen' and i.angelegt_von = p_id;
      delete from public.zwei_faktor_codes z where z.user_id = p_id;
      delete from public.zwei_faktor_fehlversuche v where v.user_id = p_id;
      delete from auth.mfa_factors f where f.user_id = p_id;
    end if;

    return jsonb_build_object(
      'art', 'mitarbeiter', 'person', person.name, 'geloescht', not p_nur_pruefen,
      'vorher', vorher,
      'sofort', sofort, 'aufbewahren', aufbewahren, 'ganz', false,
      'hinweis', 'Das Konto bleibt deaktiviert. Name und Anmeldename bleiben, solange Einträge aufbewahrt werden müssen — sie stehen auf ihnen.');

  elsif p_art = 'kunde' then
    select * into kunde from public.customers c where c.id = p_id and c.company_id = betrieb;
    if kunde.id is null then
      raise exception 'Diesen Kunden gibt es in diesem Betrieb nicht' using errcode = 'P0002';
    end if;

    sofort := jsonb_build_object(
      'wartungen', (select count(*) from public.wartungen w
                     where w.company_id = betrieb and w.customer_id = p_id),
      'termine', (select count(*) from public.termine t
                   where t.company_id = betrieb and t.customer_id = p_id),
      -- M02c: seine Beteiligungen an Liegenschaften.
      'liegenschaft_beteiligungen', (select count(*) from public.liegenschaft_beteiligte lb
                                      where lb.company_id = betrieb and lb.customer_id = p_id),
      -- E-B9: Kunden, deren Rechnungen über ihn gehen — die Vorgabe wird geleert.
      'zustellungen', (select count(*) from public.customers c
                        where c.company_id = betrieb and c.zustellung_an = p_id),
      -- M02b: offene und abgelehnte Eingänge, übernommene ohne Baustelle bzw. Angebot.
      'auftragseingaenge', (select count(*) from public.auftragseingaenge e
                             where e.company_id = betrieb and e.customer_id = p_id
                               and (e.stand <> 'uebernommen' or (e.project_id is null and e.quote_id is null))),
      'kontaktdaten', (select count(*) from (
                         select 1 where num_nonnulls(kunde.contact_name, kunde.contact_phone,
                                                     kunde.email, kunde.notes) > 0
                         union all
                         select 1 from public.projects b
                          where b.company_id = betrieb and b.customer_id = p_id
                            and num_nonnulls(b.contact_name, b.contact_phone) > 0
                         union all
                         -- A8: Ansprechpartner vor Ort an seinen Angeboten.
                         select 1 from public.quotes q
                          where q.company_id = betrieb and q.customer_id = p_id
                            and num_nonnulls(q.ansprechpartner_name, q.ansprechpartner_telefon) > 0) k),
      -- F16: Empfängeradressen seiner Rechnungen und Angebote per Mail.
      'mailversand_adressen', (select count(*) from public.beleg_versand v
                                 left join public.invoices r on r.id = v.invoice_id
                                 left join public.quotes q on q.id = v.quote_id
                                where v.company_id = betrieb and v.an <> array['entfernt']::text[]
                                  and (r.customer_id = p_id or r.zustellung_customer_id = p_id or q.customer_id = p_id
                                       or (coalesce(r.customer_id, q.customer_id) is null
                                           and lower(btrim(coalesce(r.customer_name, q.customer_name))) = lower(btrim(kunde.name))))),
      -- M02a: offene Annahme-Links seiner Angebote werden widerrufen.
      'annahme_links', (select count(*) from public.angebot_links a
                          join public.quotes q on q.id = a.quote_id
                         where a.company_id = betrieb
                           and a.widerrufen_am is null and a.angenommen_am is null and a.abgelehnt_am is null
                           and (q.customer_id = p_id
                                or (q.customer_id is null and lower(btrim(q.customer_name)) = lower(btrim(kunde.name))))));

    -- Über Kennung ODER Namen: im Zweifel bleibt der Kunde gesperrt.
    select coalesce(jsonb_agg(z) filter (where (z ->> 'anzahl')::integer > 0), '[]'::jsonb)
      into aufbewahren
      from (
        select jsonb_build_object('was', 'Rechnungen samt Zahlungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(r.invoice_date)), 'grund', rechtsgrund) as z
          from public.invoices r
         where r.company_id = betrieb
           and (r.customer_id = p_id or lower(btrim(r.customer_name)) = lower(btrim(kunde.name))
                -- E-B9: seine Anschrift steht als Zustellanschrift auf dem Beleg.
                or r.zustellung_customer_id = p_id)
        union all
        select jsonb_build_object('was', 'Scheine samt Unterschrift und Fotos', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(s.datum)), 'grund', rechtsgrund)
          from public.work_sheets s
         where s.company_id = betrieb
           and (s.customer_id = p_id or lower(btrim(s.customer_name)) = lower(btrim(kunde.name)))
        union all
        select jsonb_build_object('was', 'Nicht angekommene Scheine samt Unterschrift (Klärfach)', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(coalesce(k.datum, k.gemeldet_am::date))), 'grund', rechtsgrund)
          from public.schein_klaerfaelle k
         where k.company_id = betrieb
           and (k.kunde_id = p_id or lower(btrim(k.kunde_name)) = lower(btrim(kunde.name)))
        union all
        select jsonb_build_object('was', 'Angebote', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(q.quote_date)), 'grund', rechtsgrund)
          from public.quotes q
         where q.company_id = betrieb
           and (q.customer_id = p_id or lower(btrim(q.customer_name)) = lower(btrim(kunde.name)))
        union all
        -- Die Baustelle trägt Zeiten und Material der Belegschaft; sie geht
        -- mit dem letzten Beleg an ihr, frühestens sieben Jahre nach Anlage.
        select jsonb_build_object('was', 'Baustellen mit Name und Adresse', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(coalesce(b.end_date, b.created_at::date))),
                                  'grund', rechtsgrund)
          from public.projects b
         where b.company_id = betrieb
           and (b.customer_id = p_id or lower(btrim(b.customer_name)) = lower(btrim(kunde.name))
                -- E-B9: er ist der vereinbarte Rechnungsempfänger; geleert ginge die nächste Rechnung an den Falschen.
                or b.rechnung_an = p_id)
      ) teile;

    ganz := jsonb_array_length(aufbewahren) = 0;

    if not p_nur_pruefen then
      delete from app.auszug_arbeitsstand a where a.betrieb = (select app.betrieb());
      delete from public.wartungen w where w.company_id = betrieb and w.customer_id = p_id;
      -- F16: die Empfängeradressen seiner Versände; Zeitpunkt, Beleg und Betreff bleiben neben dem Beleg.
      update public.beleg_versand v set an = array['entfernt']::text[]
        from (select v2.id from public.beleg_versand v2
                left join public.invoices r on r.id = v2.invoice_id
                left join public.quotes q on q.id = v2.quote_id
               where v2.company_id = betrieb
                 and (r.customer_id = p_id or r.zustellung_customer_id = p_id or q.customer_id = p_id
                      or (coalesce(r.customer_id, q.customer_id) is null
                          and lower(btrim(coalesce(r.customer_name, q.customer_name))) = lower(btrim(kunde.name))))) t
       where v.id = t.id;
      delete from public.termine t where t.company_id = betrieb and t.customer_id = p_id;
      update public.customers c set zustellung_an = null where c.company_id = betrieb and c.zustellung_an = p_id;
      -- M02c: seine Beteiligungen gehen; ihre Werte im Journal ebenso.
      delete from public.liegenschaft_beteiligte lb where lb.company_id = betrieb and lb.customer_id = p_id;
      update public.aenderungsjournal j
         set aenderungen = (select coalesce(jsonb_object_agg(x.key, '{"entfernt": true}'::jsonb), '{}'::jsonb)
                              from jsonb_each(j.aenderungen) x),
             bezeichnung = nullif(split_part(coalesce(j.bezeichnung, ''), ' · ', 1), '')
       where j.company_id = betrieb and j.objektart = 'beteiligter' and j.kunde_id = p_id;
      -- M02b: Eingänge — offene, abgelehnte und gegenstandslose gehen; übernommene ohne Kontaktdaten.
      delete from public.auftragseingaenge e
       where e.company_id = betrieb and e.customer_id = p_id
         and (ganz or e.stand <> 'uebernommen' or (e.project_id is null and e.quote_id is null));
      update public.auftragseingaenge e
         set ansprechpartner_name = null, ansprechpartner_telefon = null,
             neukunde_telefon = null, neukunde_email = null
       where e.company_id = betrieb and e.customer_id = p_id
         and num_nonnulls(e.ansprechpartner_name, e.ansprechpartner_telefon, e.neukunde_telefon, e.neukunde_email) > 0;
      update public.aenderungsjournal j
         set aenderungen = (select coalesce(jsonb_object_agg(x.key, '{"entfernt": true}'::jsonb), '{}'::jsonb)
                              from jsonb_each(j.aenderungen) x)
       where j.company_id = betrieb and j.objektart = 'eingang' and j.kunde_id = p_id
         and j.aenderungen <> '{}'::jsonb;
      -- M02a: offene Annahme-Links widerrufen — wer gelöscht werden will, löst keine Baustelle mehr aus.
      update public.angebot_links a
         set widerrufen_am = now(), widerrufen_von_uid = auth.uid(),
             widerrufen_von_name = coalesce((select u.name from public.users u where u.id = auth.uid())
                                            || ' (Löschung des Kunden)', 'Löschung des Kunden')
        from public.quotes q
       where q.id = a.quote_id
         and a.company_id = betrieb
         and a.widerrufen_am is null and a.angenommen_am is null and a.abgelehnt_am is null
         and (q.customer_id = p_id
              or (q.customer_id is null and lower(btrim(q.customer_name)) = lower(btrim(kunde.name))));
      -- K-4: die E-Mail-Adressen an seinen Annahme-Links; Name und Zeitpunkte bleiben als Nachweis neben dem Angebot.
      update public.angebot_links a
         set angenommen_email = null, widerruf_email = null
        from public.quotes q
       where q.id = a.quote_id
         and a.company_id = betrieb
         and (a.angenommen_email is not null or a.widerruf_email is not null)
         and (q.customer_id = p_id
              or (q.customer_id is null and lower(btrim(q.customer_name)) = lower(btrim(kunde.name))));
      if ganz then
        delete from public.customers c where c.id = p_id;
      else
        update public.customers c
           set contact_name = null, contact_phone = null, email = null, notes = null, active = false,
               zahlungsziel_tage = null, skonto_prozent = null, skonto_tage = null,
               nachlass_prozent = null, nachlass_bezeichnung = null, zustellung_an = null
         where c.id = p_id;
        update public.projects b
           set contact_name = null, contact_phone = null
         where b.company_id = betrieb and b.customer_id = p_id
           and num_nonnulls(b.contact_name, b.contact_phone) > 0;
        -- A8: dasselbe am aufbewahrten Angebot.
        update public.quotes q
           set ansprechpartner_name = null, ansprechpartner_telefon = null
         where q.company_id = betrieb and q.customer_id = p_id
           and num_nonnulls(q.ansprechpartner_name, q.ansprechpartner_telefon) > 0;
        -- M01b: dieselben Werte auch im Änderungsjournal (geht er ganz, tut es der Trigger).
        perform app.journal_kunde_vergessen(betrieb, p_id, false);
      end if;
    end if;

    return jsonb_build_object(
      'art', 'kunde', 'person', kunde.name, 'geloescht', not p_nur_pruefen,
      'sofort', sofort, 'aufbewahren', aufbewahren, 'ganz', ganz,
      'hinweis', case when ganz
        then 'Keine Belege — der Kunde geht ganz.'
        else 'Der Kunde bleibt inaktiv. Name, Adresse und UID bleiben, solange Belege aufbewahrt werden müssen — sie stehen auf ihnen.'
      end);

  else
    raise exception 'Unbekannte Art: % — erwartet „mitarbeiter" oder „kunde"', p_art
      using errcode = '22023';
  end if;
end;
$function$;

-- Die Kennung der Zustellung bleibt aus dem Journal wie die des Kunden: Name und Anschrift stehen schon darin.

drop trigger if exists invoices_journal on public.invoices;
create trigger invoices_journal after insert or update or delete on public.invoices
  for each row execute function app.journal_protokollieren('rechnung', '{id,company_id,created_at,updated_at,aussteller_stand,storno_aussteller_stand,project_id,customer_id,vorrechnungen,bezahlt_betrag,skonto_betrag,mahnkosten_betrag,mahnstufe,gemahnt_am,mahnfrist,mahnspesen,erstellungsversuch,leistungsnachweis,storno_bezahlt,material_je_ausgabe,korrektur_netto,korrektur_vat,korrektur_brutto,korrektur_nummern,zustellung_customer_id}');
