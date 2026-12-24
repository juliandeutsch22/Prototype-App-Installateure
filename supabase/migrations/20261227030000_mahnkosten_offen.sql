/*
  OFFENE MAHNKOSTEN BLEIBEN SICHTBAR (Durchsicht 23.11.2026, G-8).

  WAS WAR: Der Kunde überweist die Rechnung, aber nicht die Mahnspesen und
  Zinsen. Die Rechnung ist „Bezahlt“ und verlässt Arbeitsliste und Mahnlauf;
  was von der Mahnung offen ist, stand nur noch im Zahlungsdialog.

  GERECHNET, NICHT GESPEICHERT. Das Papier schlug eine Zahl an der Rechnung
  vor. Sie wäre bei jeder Rechnung von vor dieser Migration leer, und Bestand
  wird nicht umgeschrieben; außerdem müssten Mahnen, Zurücknehmen und jeder
  Zahlungseingang sie nachziehen. `mahnkosten_offen` rechnet stattdessen beim
  Lesen aus dem, was schon gilt: `app.mahnforderung` (jüngste gültige Mahnung,
  bei alten Stufen die Spesen an der Rechnung) minus `mahnkosten_betrag`. So
  stimmt sie auch für alte Rechnungen und ohne eine zweite Rechengröße.

  VERZICHTEN IST EIN VERMERK, KEIN EINGANG: es ist kein Geld geflossen, und
  jeder Export läse einen Eingang als solches. Wer verzichtet hat, steht im
  Verlauf der Rechnung (Änderungsjournal). Der Vermerk gilt für die Mahnung,
  die es damals gab — ergeht danach eine neue, weil eine Zahlung
  zurückgebucht wurde, fordert sie wieder die ganze Summe. Zahlt der Kunde
  trotzdem, lässt sich das Geld weiter als Mahnkosten verbuchen.

  BLEIBT GLEICH: Zahlstand, Mahnlauf und die Kennzahlen „Offen“ und
  „Überfällig“. Auf offene Mahnkosten allein ergeht keine neue Mahnung.
*/
alter table public.invoices
  add column if not exists mahnkosten_verzicht_am timestamptz,
  add column if not exists mahnkosten_verzicht_grund text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoices_mahnkosten_verzicht' and conrelid = 'public.invoices'::regclass) then
    alter table public.invoices add constraint invoices_mahnkosten_verzicht check (
      (mahnkosten_verzicht_am is null) = (mahnkosten_verzicht_grund is null)
      and (mahnkosten_verzicht_grund is null or btrim(mahnkosten_verzicht_grund) <> ''));
  end if;
end;
$$;

comment on column public.invoices.mahnkosten_verzicht_am is
  'G-8: der Betrieb fordert die offenen Mahnkosten nicht mehr — Vermerk, kein Zahlungseingang. Setzt nur mahnkosten_verzichten().';

-- Nur gemahnte Rechnungen können offene Mahnkosten haben — sonst läse jede Abfrage alle bezahlten.
create index if not exists invoices_gemahnt on public.invoices using btree (company_id) where mahnstufe > 0;

create or replace function app.mahnkosten_rest(i public.invoices)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when i.payment_status = 'Storniert' or coalesce(i.mahnstufe, 0) = 0 then 0
    when i.mahnkosten_verzicht_am > coalesce(
           (select max(m.angelegt_am) from public.mahnungen m
             where m.invoice_id = i.id and m.zurueckgenommen_am is null), '-infinity') then 0
    else greatest(app.mahnforderung(i.id) - i.mahnkosten_betrag, 0)
  end
$$;
comment on function app.mahnkosten_rest(public.invoices) is
  'G-8: was von der letzten gültigen Mahnung an Spesen und Zinsen offen ist; 0 nach Storno, Zurücknahme oder Verzicht.';
revoke all on function app.mahnkosten_rest(public.invoices) from public, anon, authenticated;

create or replace function public.mahnkosten_offen()
returns table (invoice_id uuid, gefordert numeric, offen numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  betrieb text;
begin
  if coalesce(app.ist_buch_oder_spitze(), false) then
    betrieb := app.lesebetrieb();
  end if;
  -- Wer im Einblick lesen darf, sieht dieselbe Liste wie der Betrieb.
  betrieb := coalesce(betrieb, app.supportbetrieb());
  if betrieb is null then
    raise exception 'Offene Mahnkosten sieht, wer Rechnungen schreibt.' using errcode = '42501';
  end if;
  /*
    Nur beglichene Rechnungen. Solange die Rechnung selbst offen ist, steht
    sie im Arbeitsstand und im Mahnlauf — zweimal soll sie nirgends stehen.
    Das Fenster einer einzelnen Rechnung rechnet aus den Mahnungen, die es
    ohnehin zeigt (`mahnkostenRest` in der App).
  */
  return query
  select i.id, app.mahnforderung(i.id), r.rest
    from public.invoices i
   cross join lateral (select app.mahnkosten_rest(i) as rest) r
   where i.company_id = betrieb
     and i.mahnstufe > 0
     and r.rest > 0
     and i.payment_status in ('Bezahlt', 'Überzahlt')
   order by i.gemahnt_am, i.id;
end;
$$;
comment on function public.mahnkosten_offen() is
  'G-8: beglichene Rechnungen, auf denen nur noch Mahnspesen und Zinsen offen sind.';
revoke all on function public.mahnkosten_offen() from public, anon;
grant execute on function public.mahnkosten_offen() to authenticated;

/** Verzichten (mit Grund) — und den Verzicht aufheben (ohne). Zwei Namen, damit ein vergessener Grund kein Aufheben ist. */
create or replace function public.mahnkosten_verzichten(p_invoice uuid, p_grund text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.lesebetrieb(); -- nicht der Support: auf Geld verzichtet nur der Betrieb
  grund text := btrim(coalesce(p_grund, ''));
  rechnung public.invoices;
begin
  if betrieb is null or not coalesce(app.ist_buch_oder_spitze(), false) then
    raise exception 'Auf Mahnkosten verzichten kann, wer im Betrieb mahnt.' using errcode = '42501';
  end if;
  if char_length(grund) not between 1 and 500 then
    raise exception 'Bitte einen Grund angeben (höchstens 500 Zeichen) — er steht später an der Rechnung.' using errcode = '22023';
  end if;
  select i.* into rechnung from public.invoices i where i.id = p_invoice and i.company_id = betrieb for update;
  if rechnung.id is null then
    raise exception 'Diese Rechnung gibt es hier nicht.' using errcode = 'P0002';
  end if;
  if rechnung.payment_status not in ('Bezahlt', 'Überzahlt') then
    raise exception 'Verzichten lässt sich erst, wenn Rechnung % selbst bezahlt ist — bis dahin gehören die Mahnkosten zur Forderung.', rechnung.invoice_number
      using errcode = '22023';
  end if;
  if app.mahnkosten_rest(rechnung) <= 0 then
    raise exception 'Auf Rechnung % sind keine Mahnkosten mehr offen.', rechnung.invoice_number using errcode = '22023';
  end if;
  perform set_config('app.zahlstand', 'ja', true);
  update public.invoices i
     set mahnkosten_verzicht_am = now(), mahnkosten_verzicht_grund = grund
   where i.id = rechnung.id;
  perform set_config('app.zahlstand', '', true);
end;
$$;
revoke all on function public.mahnkosten_verzichten(uuid, text) from public, anon;
grant execute on function public.mahnkosten_verzichten(uuid, text) to authenticated;

create or replace function public.mahnkosten_verzicht_aufheben(p_invoice uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  betrieb text := app.lesebetrieb();
begin
  if betrieb is null or not coalesce(app.ist_buch_oder_spitze(), false) then
    raise exception 'Den Verzicht aufheben kann, wer im Betrieb mahnt.' using errcode = '42501';
  end if;
  perform set_config('app.zahlstand', 'ja', true);
  update public.invoices i
     set mahnkosten_verzicht_am = null, mahnkosten_verzicht_grund = null
   where i.id = p_invoice and i.company_id = betrieb and i.mahnkosten_verzicht_am is not null;
  if not found then
    raise exception 'An dieser Rechnung steht kein Verzicht.' using errcode = 'P0002';
  end if;
  perform set_config('app.zahlstand', '', true);
end;
$$;
revoke all on function public.mahnkosten_verzicht_aufheben(uuid) from public, anon;
grant execute on function public.mahnkosten_verzicht_aufheben(uuid) to authenticated;

/*
  DER VERMERK ENTSTEHT NUR ÜBER DIE FUNKTIONEN — wie der bezahlte Betrag.
  Gezielter Textersatz am Endstand; fehlt eine Stelle, bricht die Migration ab.
*/
do $migration$
declare
  stelle text[];
  quelle text;
begin
  foreach stelle slice 1 in array array[
    array['app.rechnung_eingefroren()',
      E'  if not app.zahlstand_laeuft() then\n',
      E'  if not app.zahlstand_laeuft() then\n'
      '    if new.mahnkosten_verzicht_am is distinct from old.mahnkosten_verzicht_am\n'
      '       or new.mahnkosten_verzicht_grund is distinct from old.mahnkosten_verzicht_grund then\n'
      '      raise exception ''Auf Mahnkosten verzichten geht nur über den dafür vorgesehenen Weg''\n'
      '        using errcode = ''42501'';\n'
      '    end if;\n'],
    array['app.rechnung_beginnt_offen()',
      '     or new.mahnspesen is not null then',
      E'     or new.mahnspesen is not null\n     or new.mahnkosten_verzicht_am is not null then']] loop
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
