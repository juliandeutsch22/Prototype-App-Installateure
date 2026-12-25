/*
  RECHNUNGSKORREKTUR (Durchsicht 23.11.2026, G-10 Teil 2, mit K-10).

  WAS WAR: Wird nach der Rechnung weniger geschuldet — Ware kommt zurück, der
  Preis wird nachgelassen —, gab es nur Storno und Neuausstellung. Für einen
  bezahlten Monat heißt das: ein stornierter Beleg, ein neuer, eine Umbuchung.

  JETZT ein eigener Beleg des Betriebs: eigene Nummer aus dem Rechnungskreis,
  Bezug auf die Rechnung, Grund, die geminderten Positionen, der Steuersatz der
  Rechnung (§ 11 und § 16 UStG). Er heißt nicht „Gutschrift“ — so heißt im
  UStG die Abrechnung durch den Kunden (§ 11 Abs 7 und 8).

  DIE RECHNUNG BLEIBT, WIE SIE AUSGESTELLT IST. Die Minderung steht daneben:
  - als Zeile „Rechnungskorrektur“ unter ihren Eingängen, wie der Skonto. So
    rechnen Zahlstand, offene Posten, Mahnlauf, Guthaben, Rückzahlung und
    Umbuchung ohne eine zweite Regel richtig weiter;
  - als Summen an der Rechnung (`korrektur_*`), für alles, was den Umsatz
    braucht: Schlussrechnung, Skonto, Nachkalkulation, Ausgangsbuch.

  FALSCH AUSGESTELLT wird sie nicht gelöscht, sondern mit einem eigenen Beleg
  aufgehoben (`hebt_auf`) — wie die Rechnung mit der Stornorechnung.
*/
create table if not exists public.rechnungskorrekturen (
  id uuid primary key default gen_random_uuid(),
  company_id text not null references public.companies (id),
  invoice_id uuid not null references public.invoices (id) on delete cascade,
  nummer text not null,
  datum date not null,
  grund text not null,
  -- [{label, qty, unit, unitPrice, netto}] — Menge und Betrag mit dem Vorzeichen des Belegs.
  positionen jsonb not null,
  vat_rate numeric(5,4) not null,
  netto numeric(12,2) not null,
  vat numeric(12,2) not null,
  brutto numeric(12,2) not null,
  hebt_auf uuid references public.rechnungskorrekturen (id) on delete cascade,
  aussteller_stand uuid references public.aussteller_staende (id),
  versuch uuid,
  erstellt_am timestamptz not null default now(),
  erstellt_von uuid,
  erstellt_von_name text,
  constraint rechnungskorrekturen_grund check (char_length(btrim(grund)) between 1 and 500),
  constraint rechnungskorrekturen_positionen check (jsonb_typeof(positionen) = 'array' and jsonb_array_length(positionen) between 1 and 100),
  constraint rechnungskorrekturen_summe check (brutto = netto + vat),
  -- Eine Korrektur mindert, ihre Aufhebung stellt wieder her. Mehr als verrechnet ist eine neue Rechnung.
  constraint rechnungskorrekturen_richtung check (case when hebt_auf is null then netto < 0 and vat <= 0 else netto > 0 and vat >= 0 end)
);
comment on table public.rechnungskorrekturen is
  'G-10: Beleg über eine Minderung nach der Rechnung (§ 16 UStG). Schreiben nur rechnungskorrektur_ausstellen() und rechnungskorrektur_aufheben(); danach unveränderlich.';
create unique index if not exists rechnungskorrekturen_nummer on public.rechnungskorrekturen (company_id, lower(nummer));
create unique index if not exists rechnungskorrekturen_einmal_aufgehoben on public.rechnungskorrekturen (hebt_auf) where hebt_auf is not null;
create unique index if not exists rechnungskorrekturen_versuch on public.rechnungskorrekturen (versuch) where versuch is not null;
create index if not exists rechnungskorrekturen_rechnung on public.rechnungskorrekturen (invoice_id);
create index if not exists rechnungskorrekturen_zeitraum on public.rechnungskorrekturen (company_id, datum);

alter table public.rechnungskorrekturen enable row level security;
revoke all on public.rechnungskorrekturen from public, anon, authenticated;
grant select on public.rechnungskorrekturen to authenticated;
grant all on public.rechnungskorrekturen to service_role;
-- Wer die Rechnung liest, liest ihre Korrektur (wie die Positionen, `invoice_lines_lesen`).
drop policy if exists rechnungskorrekturen_lesen on public.rechnungskorrekturen;
create policy rechnungskorrekturen_lesen on public.rechnungskorrekturen for select to authenticated using (
  (company_id = (select app.lesebetrieb()) and (select app.ist_buch_oder_spitze()))
  or company_id = (select app.supportbetrieb())
  or (company_id = (select app.lesebetrieb()) and (select app.darf_rechnungen_lesen())
      and exists (select 1 from public.invoices i where i.id = rechnungskorrekturen.invoice_id)));

-- Riegel wie an jeder Tabelle eines Betriebs: ein Supportzugang mit „ansehen“ schreibt nichts.
drop trigger if exists support_schreibt_nicht on public.rechnungskorrekturen;
create trigger support_schreibt_nicht
  before insert or update or delete on public.rechnungskorrekturen
  for each row execute function app.support_schreibt_nicht();

create or replace function app.rechnungskorrektur_fest() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if app.ist_dienst() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception 'Eine ausgestellte Rechnungskorrektur bleibt, wie sie ist — berichtigt wird sie mit einem eigenen Beleg.'
    using errcode = '42501';
end;
$$;
revoke all on function app.rechnungskorrektur_fest() from public, anon;
drop trigger if exists rechnungskorrekturen_fest on public.rechnungskorrekturen;
create trigger rechnungskorrekturen_fest
  before update or delete on public.rechnungskorrekturen
  for each row execute function app.rechnungskorrektur_fest();

-- Die Summen an der Rechnung, positiv: um so viel ist sie gemindert.
alter table public.invoices
  add column if not exists korrektur_netto numeric(12,2) not null default 0,
  add column if not exists korrektur_vat numeric(12,2) not null default 0,
  add column if not exists korrektur_brutto numeric(12,2) not null default 0,
  -- Für die Suche: wer die Nummer der Korrektur eintippt, findet die Rechnung.
  add column if not exists korrektur_nummern text;
create index if not exists invoices_suche_korrektur_nummern on public.invoices using gin (korrektur_nummern gin_trgm_ops);

alter table public.zahlungseingaenge
  add column if not exists korrektur_id uuid references public.rechnungskorrekturen (id) on delete cascade;
create index if not exists zahlungseingaenge_korrektur on public.zahlungseingaenge (korrektur_id) where korrektur_id is not null;
alter table public.zahlungseingaenge drop constraint if exists zahlungseingaenge_art_check;
alter table public.zahlungseingaenge add constraint zahlungseingaenge_art_check
  check (art in ('Überweisung', 'Bar', 'Karte', 'Sonstiges', 'Skonto', 'Mahnkosten', 'Umbuchung', 'Rechnungskorrektur'));
alter table public.zahlungseingaenge drop constraint if exists zahlungseingaenge_korrektur_beleg;
alter table public.zahlungseingaenge add constraint zahlungseingaenge_korrektur_beleg
  check ((art = 'Rechnungskorrektur') = (korrektur_id is not null));

-- Eine Rückgabe, die mit einer Korrektur geklärt ist, hängt an ihr.
alter table public.rueckgaben_geklaert
  add column if not exists korrektur_id uuid references public.rechnungskorrekturen (id) on delete cascade;
create index if not exists rueckgaben_geklaert_korrektur on public.rueckgaben_geklaert (korrektur_id) where korrektur_id is not null;

-- Die Zeile unter den Eingängen entsteht und bleibt nur mit ihrem Beleg.
create or replace function app.zahlung_korrektur_fest() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if coalesce(current_setting('app.rechnungskorrektur', true), '') <> 'ja' and not app.ist_dienst()
     and 'Rechnungskorrektur' in (case when tg_op <> 'DELETE' then new.art else '' end, case when tg_op <> 'INSERT' then old.art else '' end) then
    raise exception 'Eine Rechnungskorrektur ist ein Beleg — sie lässt sich nicht als Zahlung erfassen, ändern oder löschen, nur mit einem eigenen Beleg aufheben.'
      using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function app.zahlung_korrektur_fest() from public, anon;
drop trigger if exists zahlungen_korrektur_fest on public.zahlungseingaenge;
create trigger zahlungen_korrektur_fest
  before insert or update or delete on public.zahlungseingaenge
  for each row execute function app.zahlung_korrektur_fest();

/*
  WIE VIEL SICH ZURÜCKZAHLEN LÄSST. Bisher: was eingegangen ist. Eine Korrektur
  ist kein Geld — von einer unbezahlten Rechnung gibt sie nichts zurück. Was
  über der Rechnung steht, ist aber ein Guthaben des Kunden, auch wenn es aus
  einer Korrektur kommt (Schlussrechnung: die Anzahlung war schon bezahlt).
  Ohne Korrektur kommt `p_summe` unverändert zurück.
*/
create or replace function app.rueckzahlbar(p_rechnung uuid, p_summe numeric) returns numeric
  language sql
  stable security definer
  set search_path = ''
as $$
  select case when k.betrag = 0 then p_summe
              else greatest(p_summe - k.betrag, p_summe - (select i.total_brutto from public.invoices i where i.id = p_rechnung)) end
    from (select coalesce(sum(z.betrag), 0) as betrag from public.zahlungseingaenge z
           where z.invoice_id = p_rechnung and z.art = 'Rechnungskorrektur') k
$$;
revoke all on function app.rueckzahlbar(uuid, numeric) from public, anon, authenticated;

-- Das Journal nennt die Korrektur an ihrer Zahlungszeile; die Summen an der Rechnung wären dasselbe noch einmal.
drop trigger if exists invoices_journal on public.invoices;
create trigger invoices_journal after insert or delete or update on public.invoices
  for each row execute function app.journal_protokollieren('rechnung', '{id,company_id,created_at,updated_at,aussteller_stand,storno_aussteller_stand,project_id,customer_id,vorrechnungen,bezahlt_betrag,skonto_betrag,mahnkosten_betrag,mahnstufe,gemahnt_am,mahnfrist,mahnspesen,erstellungsversuch,leistungsnachweis,storno_bezahlt,material_je_ausgabe,korrektur_netto,korrektur_vat,korrektur_brutto,korrektur_nummern}');
drop trigger if exists zahlungen_journal on public.zahlungseingaenge;
create trigger zahlungen_journal after insert or delete or update on public.zahlungseingaenge
  for each row execute function app.journal_protokollieren('zahlung', '{id,company_id,created_at,updated_at,erfasst_von,erfasst_von_name,invoice_id,umbuchung,bank_buchung,korrektur_id}');

do $migration$
declare
  stelle text[];
  quelle text;
begin
  foreach stelle slice 1 in array array[
    array['app.rechnung_beginnt_offen()',
      E'     or new.cancelled_at is not null\n',
      E'     or new.korrektur_brutto <> 0\n     or new.cancelled_at is not null\n'],
    -- Zahlstand: die Korrektur ist kein Geld (siehe `app.rueckzahlbar`), und ihre Aufhebung keine Rückzahlung.
    array['app.zahlung_nicht_unter_null()',
      E'  if tg_op <> ''DELETE'' and new.betrag <',
      E'  if tg_op <> ''DELETE'' and new.art is distinct from ''Rechnungskorrektur'' and new.betrag <'],
    array['app.zahlung_nicht_unter_null()',
      E'       and (z.art = ''Mahnkosten'') = mk_neu;\n    if andere',
      E'       and (z.art = ''Mahnkosten'') = mk_neu;\n    if not mk_neu then\n      andere := app.rueckzahlbar(new.invoice_id, andere);\n    end if;\n    if andere'],
    array['app.zahlung_nicht_unter_null()',
      E'       and (z.art = ''Mahnkosten'') = mk_alt;\n    if andere',
      E'       and (z.art = ''Mahnkosten'') = mk_alt;\n    if not mk_alt then\n      andere := app.rueckzahlbar(old.invoice_id, andere);\n    end if;\n    if andere'],
    -- Gemindert ist nicht angezahlt: ohne einen Eingang bleibt die Rechnung „Offen“.
    array['app.zahlstand_setzen(uuid)',
      E'  elsif summe < brutto then\n    neu := ''Teilbezahlt'';',
      E'  elsif summe < brutto then\n    neu := case when exists (select 1 from public.zahlungseingaenge z\n'
      '      where z.invoice_id = p_id and z.betrag > 0 and z.art not in (''Mahnkosten'', ''Rechnungskorrektur''))\n'
      '      then ''Teilbezahlt'' else ''Offen'' end;'],
    -- Zugesagt ist der Skonto auf das, was noch geschuldet wird.
    array['app.skonto_passt()',
      'round((rechnung.total_brutto - coalesce(rechnung.ruecklass_betrag, 0)) *',
      'round(greatest(rechnung.total_brutto - rechnung.korrektur_brutto - coalesce(rechnung.ruecklass_betrag, 0), 0) *'],
    array['app.skonto_vor_storno()',
      E'  return new;\n',
      E'  if new.payment_status = ''Storniert'' and old.payment_status is distinct from ''Storniert'' and new.korrektur_brutto <> 0 then\n'
      '    raise exception ''Zu dieser Rechnung gibt es eine Rechnungskorrektur (%). Bitte zuerst die Korrektur aufheben — sonst wäre die Minderung zweimal gebucht.'', new.korrektur_nummern\n'
      '      using errcode = ''55000'';\n'
      '  end if;\n'
      '  return new;\n'],
    array['app.rechnung_eingefroren()',
      E'  if not app.zahlstand_laeuft() then\n',
      E'  if not app.zahlstand_laeuft() then\n'
      '    if (new.korrektur_netto, new.korrektur_vat, new.korrektur_brutto, new.korrektur_nummern)\n'
      '       is distinct from (old.korrektur_netto, old.korrektur_vat, old.korrektur_brutto, old.korrektur_nummern) then\n'
      '      raise exception ''Eine Rechnung mindert nur eine ausgestellte Rechnungskorrektur''\n'
      '        using errcode = ''42501'';\n'
      '    end if;\n'],
    /*
      ABGEZOGEN WIRD, WAS VON DER ANZAHLUNG ÜBRIG IST. Eine ganz berichtigte
      ist nicht mehr abzuziehen. Bei einer stornierten Schlussrechnung gilt
      ihre Kopie — sie darf sich nach einer späteren Korrektur der Anzahlung
      weiter bezahlen, mahnen und mit einer Stornorechnung versehen lassen.
    */
    array['app.vorrechnungen_pruefen()',
      E'       and i.payment_status is distinct from ''Storniert''\n       and coalesce(i.reverse_charge',
      E'       and i.payment_status is distinct from ''Storniert''\n'
      '       and not (i.korrektur_brutto > 0 and i.korrektur_brutto = i.total_brutto)\n'
      '       and coalesce(i.reverse_charge'],
    array['app.vorrechnungen_pruefen()',
      E'    /*\n      DIE KOPIE MUSS DIE ORIGINALBETRÄGE TRAGEN.',
      E'    if new.payment_status = ''Storniert'' then\n'
      '      bezogen.total_netto := (eintrag ->> ''netto'')::numeric;\n'
      '      bezogen.total_vat := (eintrag ->> ''vat'')::numeric;\n'
      '      bezogen.total_brutto := (eintrag ->> ''brutto'')::numeric;\n'
      '    else\n'
      '      bezogen.total_netto := bezogen.total_netto - bezogen.korrektur_netto;\n'
      '      bezogen.total_vat := bezogen.total_vat - bezogen.korrektur_vat;\n'
      '      bezogen.total_brutto := bezogen.total_brutto - bezogen.korrektur_brutto;\n'
      '    end if;\n'
      '    /*\n      DIE KOPIE MUSS DIE ORIGINALBETRÄGE TRAGEN.'],
    array['app.vorrechnungen_pruefen()',
      E'    raise exception ''Die Vorrechnungen übersteigen die Gesamtleistung — das wäre eine Gutschrift, und die gibt es hier noch nicht''',
      E'    raise exception ''Die Vorrechnungen übersteigen die Gesamtleistung. Bitte zuerst eine Anzahlungsrechnung mit einer Rechnungskorrektur mindern.'''],
    -- Der Haftrücklass sichert die Leistung, wie sie nach der Korrektur verrechnet ist (G-3).
    array['app.ruecklass_teile(text, text)',
      'then coalesce(t.gesamt_netto, t.total_netto)',
      'then coalesce(t.gesamt_netto, t.total_netto) - t.korrektur_netto'],
    array['app.ruecklass_teile(text, text)',
      'else coalesce(t.gesamt_brutto, t.total_brutto) end',
      'else coalesce(t.gesamt_brutto, t.total_brutto) - t.korrektur_brutto end'],
    -- Die Nummern der Korrekturen zählen im selben Kreis.
    array['app.hoechste_lfd(text, text, integer)',
      E'    union all\n    select (regexp_match(q.quote_number',
      E'    union all\n    select (regexp_match(k.nummer, ''(?:^|-)'' || p_jahr || ''-(\\d+)$''))[1]::bigint\n'
      '      from public.rechnungskorrekturen k\n'
      '     where p_art = ''invoices'' and k.company_id = p_betrieb\n'
      '    union all\n    select (regexp_match(q.quote_number'],
    array['public.nummernschema_setzen(integer, boolean)',
      E'                        or (i.storno_nummer is not null and (i.storno_am at time zone ''Europe/Vienna'')::date >= heuer))) then',
      E'                        or (i.storno_nummer is not null and (i.storno_am at time zone ''Europe/Vienna'')::date >= heuer)))\n'
      '     or exists (select 1 from public.rechnungskorrekturen k where k.company_id = betrieb and k.datum >= heuer) then'],
    array['public.nummernschema_setzen(integer, boolean)',
      E'        from public.invoices i cross join lateral (values (i.invoice_number), (i.storno_nummer)) v(n)\n       where i.company_id = betrieb and n',
      E'        from (select i.company_id, v.n from public.invoices i cross join lateral (values (i.invoice_number), (i.storno_nummer)) v(n)\n'
      '              union all select k.company_id, k.nummer from public.rechnungskorrekturen k) i\n'
      '       where i.company_id = betrieb and n'],
    array['app.suche_treffer(text, text[], text, text[])',
      '"invoices": ["invoice_number", "storno_nummer",',
      '"invoices": ["invoice_number", "storno_nummer", "korrektur_nummern",'],
    -- Mit einer Korrektur geklärt: nur ihre Aufhebung öffnet die Rückgabe wieder.
    array['public.rueckgabe_wieder_oeffnen(uuid)',
      E'  delete from public.rueckgaben_geklaert g',
      E'  if exists (select 1 from public.rueckgaben_geklaert g\n'
      '              where g.retoure_id = p_retoure and g.company_id = betrieb and g.korrektur_id is not null) then\n'
      '    raise exception ''Diese Rückgabe ist mit einer Rechnungskorrektur geklärt — sie öffnet sich wieder, wenn die Korrektur aufgehoben wird.''\n'
      '      using errcode = ''22023'';\n'
      '  end if;\n'
      '  delete from public.rueckgaben_geklaert g'],
    -- Auskunft und Löschung.
    array['public.person_auskunft(text, uuid, integer)',
      E'      ''mahnungen_zurueckgenommen'', (select',
      E'      ''rechnungskorrekturen_ausgestellt'', (select count(*) from public.rechnungskorrekturen k\n'
      '        where k.company_id = betrieb and k.erstellt_von = p_id),\n'
      '      ''mahnungen_zurueckgenommen'', (select'],
    array['public.person_auskunft(text, uuid, integer)',
      E'                 ''mahnungen'', (\n',
      E'                 ''korrekturen'', (\n'
      '                   select coalesce(jsonb_agg(jsonb_build_object(\n'
      '                            ''nummer'', k.nummer, ''datum'', k.datum, ''grund'', k.grund, ''positionen'', k.positionen,\n'
      '                            ''netto'', k.netto, ''vat'', k.vat, ''brutto'', k.brutto,\n'
      '                            ''hebt_auf'', (select h.nummer from public.rechnungskorrekturen h where h.id = k.hebt_auf))\n'
      '                            order by k.erstellt_am), ''[]''::jsonb)\n'
      '                     from public.rechnungskorrekturen k where k.invoice_id = r.id),\n'
      '                 ''mahnungen'', (\n'],
    array['public.person_loeschen(text, uuid, boolean)',
      'p_id in (m.gemahnt_von, m.zurueckgenommen_von)
        union all
',
      'p_id in (m.gemahnt_von, m.zurueckgenommen_von)
        union all
        select jsonb_build_object(''was'', ''Rechnungskorrekturen'', ''anzahl'', count(*),
                                  ''bis'', max(app.aufbewahrt_bis(k.datum)), ''grund'', rechtsgrund)
          from public.rechnungskorrekturen k where k.company_id = betrieb and k.erstellt_von = p_id
        union all
']] loop
    quelle := pg_get_functiondef(stelle[1]::regprocedure);
    if position(stelle[3] in quelle) = 0 then
      if position(stelle[2] in quelle) = 0 then
        raise exception '%: Stelle fehlt: %', stelle[1], stelle[2];
      end if;
      execute replace(quelle, stelle[2], stelle[3]);
    end if;
  end loop;
end;
$migration$;

/*
  DER GEMEINSAME WEG beider Belege: Nummer, Zeile unter den Eingängen, Summen
  an der Rechnung. Die Rechnung ist beim Aufruf gesperrt und geprüft.
*/
create or replace function app.rechnungskorrektur_schreiben(
  p_rechnung public.invoices, p_grund text, p_positionen jsonb, p_satz numeric,
  p_netto numeric, p_vat numeric, p_hebt_auf uuid, p_praefix text, p_versuch uuid) returns public.rechnungskorrekturen
  language plpgsql
  security definer
  set search_path = ''
as $$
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
         korrektur_nummern = concat_ws(', ', i.korrektur_nummern, neu.nummer)
   where i.id = p_rechnung.id;
  perform set_config('app.zahlstand', '', true);

  perform set_config('app.rechnungskorrektur', 'ja', true);
  insert into public.zahlungseingaenge
    (company_id, invoice_id, datum, betrag, art, hinweis, erfasst_von, erfasst_von_name, korrektur_id)
  values (neu.company_id, neu.invoice_id, heute, -neu.brutto, 'Rechnungskorrektur', neu.nummer, neu.erstellt_von, wer, neu.id);
  perform set_config('app.rechnungskorrektur', '', true);
  return neu;
end;
$$;
revoke all on function app.rechnungskorrektur_schreiben(public.invoices, text, jsonb, numeric, numeric, numeric, uuid, text, uuid)
  from public, anon, authenticated;

/*
  WAS BEIDE WEGE ZUERST PRÜFEN: Berechtigung, die Rechnung, und dass keine
  gültige Schlussrechnung sie abgezogen hat — dort stehen ihre Beträge schon
  auf einem Beleg, und dort gehört dann auch die Korrektur hin. Dieselbe
  Sperre je Baustelle wie Storno und Schlussrechnung, in derselben Folge.
*/
create or replace function app.rechnungskorrektur_pruefen(p_rechnung uuid, p_grund text) returns public.invoices
  language plpgsql
  security definer
  set search_path = ''
as $$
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
  perform pg_advisory_xact_lock(hashtext('schlussrechnung:' || betrieb || ':'
    || lower(regexp_replace(trim(coalesce(rechnung.project_number, '')), '^PR-', '', 'i'))));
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
$$;
revoke all on function app.rechnungskorrektur_pruefen(uuid, text) from public, anon, authenticated;

create or replace function public.rechnungskorrektur_ausstellen(
  p_rechnung uuid, p_grund text, p_positionen jsonb, p_praefix text, p_versuch uuid default null, p_retouren uuid[] default '{}')
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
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
  -- Gerechnet wird hier, nicht im Browser: Menge und Betrag stehen negativ auf dem Beleg.
  select jsonb_agg(jsonb_build_object('label', btrim(x.label), 'qty', -x.qty, 'unit', btrim(x.unit), 'unitPrice', x."unitPrice",
                                      'netto', -round(x.qty * x."unitPrice", 2)) order by x.nr),
         -sum(round(x.qty * x."unitPrice", 2))
    into zeilen, netto
    from rows from (jsonb_to_recordset(p_positionen) as (label text, qty numeric, unit text, "unitPrice" numeric))
         with ordinality x(label, qty, unit, "unitPrice", nr);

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
$$;
revoke all on function public.rechnungskorrektur_ausstellen(uuid, text, jsonb, text, uuid, uuid[]) from public, anon;
grant execute on function public.rechnungskorrektur_ausstellen(uuid, text, jsonb, text, uuid, uuid[]) to authenticated;

create or replace function public.rechnungskorrektur_aufheben(p_korrektur uuid, p_grund text, p_praefix text, p_versuch uuid default null)
  returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  alt public.rechnungskorrekturen;
  frueher public.rechnungskorrekturen;
  neu public.rechnungskorrekturen;
  rechnung public.invoices;
begin
  select * into alt from public.rechnungskorrekturen k where k.id = p_korrektur and k.company_id = app.lesebetrieb();
  if alt.id is null then
    raise exception 'Diese Rechnungskorrektur gibt es nicht' using errcode = 'P0002';
  end if;
  rechnung := app.rechnungskorrektur_pruefen(alt.invoice_id, p_grund);
  -- Nach der Sperre: ein zweiter Anlauf sieht den Beleg des ersten.
  select * into frueher from public.rechnungskorrekturen k where k.hebt_auf = alt.id;
  if frueher.id is not null then
    if p_versuch is not null and frueher.versuch = p_versuch then
      return to_jsonb(frueher);
    end if;
    raise exception 'Die Rechnungskorrektur % ist schon aufgehoben, mit %.', alt.nummer, frueher.nummer using errcode = '22023';
  end if;
  if alt.hebt_auf is not null then
    raise exception 'Dieser Beleg hebt selbst eine Korrektur auf. Bitte die Rechnung neu korrigieren.' using errcode = '22023';
  end if;
  neu := app.rechnungskorrektur_schreiben(rechnung, p_grund,
    (select jsonb_agg(p || jsonb_build_object('qty', -(p ->> 'qty')::numeric, 'netto', -(p ->> 'netto')::numeric) order by nr)
       from jsonb_array_elements(alt.positionen) with ordinality x(p, nr)),
    alt.vat_rate, -alt.netto, -alt.vat, alt.id, p_praefix, p_versuch);
  delete from public.rueckgaben_geklaert g where g.korrektur_id = alt.id;
  return to_jsonb(neu);
end;
$$;
revoke all on function public.rechnungskorrektur_aufheben(uuid, text, text, uuid) from public, anon;
grant execute on function public.rechnungskorrektur_aufheben(uuid, text, text, uuid) to authenticated;
