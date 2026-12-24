/*
  RECHNUNGEN: KEINE RECHNUNG ÜBER EINEN VERALTETEN STAND, KEINE FREIE NUMMER,
  SUMMEN, DIE AUFGEHEN (Durchsicht 23.11.2026, Paket 3: G-5, G-6, G-14, G-16,
  N-G-1, N-G-2).

  `rechnung_anlegen` WIRD HIER BEWUSST NEU DEFINIERT. Die geltende Fassung
  war die aus `20261116050400` plus der Textersatz aus `20261116060000`
  (Belegart `ruest_position`, `material_je_ausgabe`). Der Text unten ist aus
  der Datenbank geholt (`pg_get_functiondef`), nicht aus einer Datei
  abgeschrieben — beide Ergänzungen stehen darin. Am Ende prüft die
  Migration das selbst und bricht sonst ab.

  Altdaten bleiben, wie sie sind: keine ausgestellte Rechnung wird neu
  gerechnet. Die neuen Prüfungen greifen beim Anlegen einer Rechnung (und
  G-6, G-14 beim Aufheben eines Stornos, wie die übrigen Prüfungen dort).
*/

/*
  DIE MINUTEN EINER ZEITBUCHUNG — dieselbe Rechnung wie `calcWorkMin`
  (`shared/arbeitszeit.ts`): Ende minus Beginn, über Mitternacht weiter,
  in der Nacht der Zeitumstellung um den Sprung der Uhr berichtigt, minus
  Pause; ohne Uhrzeiten die Stunden. Nur „Anwesend“ zählt. Die Gleichheit
  mit der App prüft `rechnungHaertung.test.ts` an den Grenzfällen — eine
  abweichende zweite Rechnung wiese richtige Rechnungen ab (Risiko aus G-5).
*/
create or replace function app.wien_versatz_min(p_datum date, p_zeit time)
returns integer
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  m integer := extract(month from p_datum)::integer;
  t integer := extract(day from p_datum)::integer;
  letzter date := (date_trunc('month', p_datum) + interval '1 month - 1 day')::date;
  sonntag integer;
begin
  if m < 3 or m > 10 then return 60; end if;
  if m > 3 and m < 10 then return 120; end if;
  sonntag := extract(day from letzter)::integer - extract(dow from letzter)::integer;
  if m = 3 then
    return case when t > sonntag or (t = sonntag and p_zeit >= time '03:00') then 120 else 60 end;
  end if;
  return case when t < sonntag or (t = sonntag and p_zeit < time '02:00') then 120 else 60 end;
end;
$$;
revoke all on function app.wien_versatz_min(date, time) from public, anon;
grant execute on function app.wien_versatz_min(date, time) to authenticated;

create or replace function app.zeitbuchung_minuten(
  p_status text, p_datum date, p_beginn time, p_ende time, p_pause integer, p_stunden numeric)
returns numeric
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  spanne numeric;
  ueber boolean;
begin
  if p_status is distinct from 'Anwesend' then
    return 0;
  end if;
  if p_beginn is not null and p_ende is not null then
    spanne := extract(epoch from (p_ende - p_beginn)) / 60;
    ueber := spanne < 0;
    if ueber then
      spanne := spanne + 24 * 60;
    end if;
    if p_datum is not null then
      spanne := spanne - (app.wien_versatz_min(case when ueber then p_datum + 1 else p_datum end, p_ende)
                          - app.wien_versatz_min(p_datum, p_beginn));
    end if;
    return greatest(0, spanne - coalesce(p_pause, 0));
  end if;
  if p_stunden is not null then
    return greatest(0, round(p_stunden * 60));
  end if;
  return 0;
end;
$$;
revoke all on function app.zeitbuchung_minuten(text, date, time, time, integer, numeric) from public, anon;
grant execute on function app.zeitbuchung_minuten(text, date, time, time, integer, numeric) to authenticated;

/*
  GEHEN DIE SUMMEN EINER RECHNUNG AUF? (G-16) Leer heißt ja; sonst der Satz,
  was nicht aufgeht. Vier Festlegungen der Gegenprüfung, ohne die richtige
  Rechnungen abgewiesen würden:
    1. Bei Abzug von Anzahlungen werden Netto, Steuer und Brutto der
       GESAMTLEISTUNG (`gesamt_*`) geprüft, nie die Restforderung — deren
       Steuer ist die Gesamtsteuer minus die Steuer der Vorrechnungen, nicht
       Netto mal Satz; `app.vorrechnungen_pruefen` prüft sie schon.
    2. Gerechnet wird aus den ÜBERGEBENEN Werten, nicht aus den Spalten:
       Menge und Preis speichern drei bzw. vier Nachkommastellen.
    3. Negative Zeilen gibt es („Rabatt laut AN-…“ bei mehreren Angeboten).
    4. Ein leeres `subtotal_netto` heißt: die Summe der Zeilen gilt.
  Ein Cent Spielraum je Größe deckt Geräte mit der Rundung vor G7
  (`rundungBisher.ts`: höchstens ein Cent). Rücklass und Skonto mindern nur
  den Zahlbetrag und prüft `rechnung_anlegen` selbst.
*/
create or replace function app.rechnung_summen_abweichung(p_kopf jsonb, p_positionen jsonb)
returns text
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  neu public.invoices := jsonb_populate_record(null::public.invoices, p_kopf);
  zeile jsonb;
  nr integer := 0;
  menge numeric;
  preis numeric;
  rabatt numeric;
  netto numeric;
  erwartet numeric;
  summe numeric := 0;
  zwischen numeric;
  nachlass numeric;
  nachlass_soll numeric := 0;
  ges_netto numeric;
  ges_vat numeric;
  ges_brutto numeric;
  vat_soll numeric;
begin
  for zeile in select * from jsonb_array_elements(coalesce(p_positionen, '[]'::jsonb)) loop
    nr := nr + 1;
    -- Titel und Text tragen keinen Betrag; das hält der Check `invoice_lines_ohne_preis`.
    if coalesce(zeile ->> 'art', 'position') <> 'position' then
      continue;
    end if;
    menge := coalesce((zeile ->> 'qty')::numeric, 0);
    preis := coalesce((zeile ->> 'unit_price')::numeric, 0);
    rabatt := (zeile ->> 'rabatt_prozent')::numeric;
    netto := coalesce((zeile ->> 'netto')::numeric, 0);
    erwartet := round(menge * preis * case when rabatt > 0 and rabatt < 100 then 1 - rabatt / 100 else 1 end, 2);
    if abs(netto - erwartet) > 0.01 then
      return format('Position %s: %s × %s ergibt %s, angegeben sind %s', nr, menge, preis, erwartet, netto);
    end if;
    summe := summe + netto;
  end loop;

  zwischen := coalesce(neu.subtotal_netto, summe);
  if abs(zwischen - summe) > 0.01 then
    return format('Zwischensumme %s, die Positionen ergeben %s', zwischen, summe);
  end if;

  nachlass := coalesce(neu.discount_amount, 0);
  if neu.discount_value > 0 and neu.discount_mode in ('percent', 'amount') then
    nachlass_soll := least(
      case when neu.discount_mode = 'percent' then round(zwischen * least(neu.discount_value, 100) / 100, 2)
           else round(neu.discount_value, 2) end,
      zwischen);
  end if;
  if abs(nachlass - nachlass_soll) > 0.01 then
    return format('Rabatt %s, aus den Angaben ergeben sich %s', nachlass, nachlass_soll);
  end if;

  ges_netto := coalesce(neu.gesamt_netto, neu.total_netto);
  ges_vat := coalesce(neu.gesamt_vat, neu.total_vat);
  ges_brutto := coalesce(neu.gesamt_brutto, neu.total_brutto);
  if ges_netto is null or abs(ges_netto - (zwischen - nachlass)) > 0.01 then
    return format('Netto %s, Zwischensumme minus Rabatt ergibt %s', ges_netto, zwischen - nachlass);
  end if;
  if coalesce(neu.reverse_charge, false) then
    vat_soll := 0;
  elsif neu.vat_rate is not null then
    vat_soll := round(ges_netto * neu.vat_rate, 2);
  end if;
  if vat_soll is not null and (ges_vat is null or abs(ges_vat - vat_soll) > 0.01) then
    return format('Umsatzsteuer %s, aus Netto und Satz ergeben sich %s', ges_vat, vat_soll);
  end if;
  if ges_vat is null or ges_brutto is null or abs(ges_brutto - (ges_netto + ges_vat)) > 0.01 then
    return format('Brutto %s, Netto plus Steuer ergibt %s', ges_brutto, ges_netto + ges_vat);
  end if;
  return null;
end;
$$;
revoke all on function app.rechnung_summen_abweichung(jsonb, jsonb) from public, anon;
grant execute on function app.rechnung_summen_abweichung(jsonb, jsonb) to authenticated;

/*
  EINE PAUSCHALE WIRD EINMAL VERRECHNET (Durchsicht 23.11.2026, G-6). Die
  Sperre gab es nur beim Zusammenstellen (`pauschaleVerrechnetMit`); aus
  einer veralteten Vorschau — zwei Personen, zwei Reiter — ließ sich dieselbe
  Pauschale ein zweites Mal ausstellen. Jetzt hält die Datenbank dieselbe
  Regel: auf einer Baustelle mit Pauschale oder Einheitspreis gibt es nur
  eine gültige Rechnung, die weder Anzahlung noch Teilrechnung ist — auch
  nicht durch das Aufheben eines Stornos.

  Gleich bleibt: Regiebaustellen; eine Baustelle ohne Abrechnungsart
  (Altdaten) gilt als Regie; eine Baustelle, die nach der Pauschale auf
  „Regie“ gestellt wurde (der Weg, den die Meldung nennt); „Stornieren und
  neu ausstellen“ (`rechnung_ersetzen` storniert zuerst); der Dienstschlüssel.
  Der Auslöser läuft nach `invoices_baustelle` (Auslöser laufen nach Namen)
  und sucht die Baustelle zudem über beide Schreibweisen der Nummer.
*/
create or replace function app.pauschale_nur_einmal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  schluessel text := lower(regexp_replace(trim(coalesce(new.project_number, '')), '^PR-', '', 'i'));
  modus text;
  vorhanden text;
begin
  if app.ist_dienst() or coalesce(new.art, 'einzel') not in ('einzel', 'schluss')
     or new.payment_status = 'Storniert' or schluessel = '' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.payment_status is distinct from 'Storniert' then
    return new;
  end if;

  select p.billing_mode into modus
    from public.projects p
   where p.company_id = new.company_id
     and (p.id = new.project_id
          or lower(regexp_replace(trim(p.project_number), '^PR-', '', 'i')) = schluessel)
   order by (p.id = new.project_id) desc
   limit 1;
  if coalesce(modus, 'Regie') not in ('Pauschal', 'Einheitspreis') then
    return new;
  end if;

  -- Dieselbe Sperre je Baustelle wie `app.vorrechnungen_pruefen` und `app.eine_schlussrechnung`.
  perform pg_advisory_xact_lock(hashtext('schlussrechnung:' || new.company_id || ':' || schluessel));

  select string_agg(i.invoice_number, ', ' order by i.invoice_number) into vorhanden
    from public.invoices i
   where i.company_id = new.company_id
     and i.id is distinct from new.id
     and coalesce(i.art, 'einzel') not in ('anzahlung', 'teil')
     and i.payment_status is distinct from 'Storniert'
     and lower(regexp_replace(trim(coalesce(i.project_number, '')), '^PR-', '', 'i')) = schluessel;
  if vorhanden is not null then
    raise exception '%baustelle: die Leistung ist mit % bereits verrechnet. Mehrarbeit außerhalb des Angebots verrechnet, wer die Baustelle in der Akte auf „Regie“ stellt — oder % stornieren und neu ausstellen.',
      case when modus = 'Einheitspreis' then 'Einheitspreis' else 'Pauschal' end, vorhanden, vorhanden
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function app.pauschale_nur_einmal() from public, anon, authenticated;

drop trigger if exists invoices_pauschale_einmal on public.invoices;
create trigger invoices_pauschale_einmal
  before insert or update of payment_status on public.invoices
  for each row execute function app.pauschale_nur_einmal();

/* rechnung_anlegen: N-G-1 (Merker), N-G-2 (Kunde des Betriebs), G-16 (Summen), G-5 (Stand der Zeitbuchungen). */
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
  kennungen uuid[];
  gesperrt integer;
  -- NEU (Durchsicht 23.11.2026, G-5): die Minuten je Zeitbuchung, wie die Vorschau sie sah.
  stand jsonb := p_kopf -> 'zeitbuchungen_minuten';
  geaendert text;
  -- NEU (G-16): was an den Summen nicht aufgeht — leer heißt: alles geht auf.
  abweichung text;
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
    if neu.ruecklass_betrag is null
       or abs(neu.ruecklass_betrag - least(
            round(coalesce(neu.gesamt_brutto, neu.total_brutto) * neu.ruecklass_prozent / 100, 2),
            neu.total_brutto)) > 0.01 then
      raise exception 'Der Rücklass ist falsch gerechnet — bitte die Rechnung neu zusammenstellen.'
        using errcode = '22023';
    end if;
  else
    neu.ruecklass_betrag := null;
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
    erstellungsversuch, leistungsnachweis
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
    -- Die Kennung des Erstellungsversuchs (G2, `rechnung_ausstellen`).
    neu.erstellungsversuch,
    -- Der Leistungsnachweis, wie er gedruckt wurde (G6) — leer heißt: keiner angehängt.
    case when jsonb_typeof(neu.leistungsnachweis) = 'array' and jsonb_array_length(neu.leistungsnachweis) > 0
         then neu.leistungsnachweis end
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

/* rechnung_ausstellen: setzt den Merker mit der gezogenen Nummer (N-G-1). Signatur unverändert — eine ältere App ruft weiter dieselbe Funktion. */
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
    select i.id, i.invoice_number, i.invoice_date into schon
      from public.invoices i
     where i.company_id = betrieb and i.erstellungsversuch = p_versuch;
    if found then
      return jsonb_build_object('id', schon.id, 'invoice_number', schon.invoice_number,
                                'invoice_date', schon.invoice_date, 'bereits', true);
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

  -- Die Nummer entsteht nur hier, mit ihrer Rechnung (G11).
  lfd := app.rechnungsnummer_ziehen(jahr, p_wunsch);
  nummer := case when coalesce(p_praefix, '') = '' then '' else p_praefix || '-' end
         || jahr::text || '-'
         || case when lfd >= 10000 then lfd::text else lpad(lfd::text, 4, '0') end;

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

  return jsonb_build_object('id', kennung, 'invoice_number', nummer, 'invoice_date', datum, 'bereits', false);
end;
$function$;

/* app.vorrechnungen_pruefen: derselbe Steuersatz an beiden Stellen (G-14). */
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
    raise exception 'Die Vorrechnungen übersteigen die Gesamtleistung — das wäre eine Gutschrift, und die gibt es hier noch nicht'
      using errcode = '42501';
  end if;

  return new;
end;
$function$;

/*
  SELBSTPRÜFUNG: die neue Fassung trägt alles, was die geltende trug — der
  Textersatz aus `20261116060000` (Belegart `ruest_position`,
  `material_je_ausgabe`) und die Vergleiche dieser Migration.
*/
do $pruefung$
declare
  quelle text := pg_get_functiondef('public.rechnung_anlegen(jsonb,jsonb,jsonb)'::regprocedure);
  stelle text;
begin
  foreach stelle in array array[
    'ruest_position', 'material_je_ausgabe', 'erstellungsversuch', 'leistungsnachweis',
    'app.rechnungsnummer_gezogen', 'app.rechnung_summen_abweichung', 'zeitbuchungen_minuten', 'c.company_id = betrieb'
  ] loop
    if position(stelle in quelle) = 0 then
      raise exception 'rechnung_anlegen: % fehlt in der neuen Fassung', stelle;
    end if;
  end loop;
  if position('app.rechnungsnummer_gezogen' in pg_get_functiondef(
       'public.rechnung_ausstellen(jsonb,jsonb,jsonb,text,integer,integer,boolean,uuid)'::regprocedure)) = 0 then
    raise exception 'rechnung_ausstellen: der Merker fehlt';
  end if;
end;
$pruefung$;
