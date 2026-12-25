/*
  RÜCKLASS VON DER GANZEN LEISTUNG, DECKUNGSRÜCKLASS MIT DER SCHLUSSRECHNUNG
  FÄLLIG (Durchsicht 23.11.2026, G-3 mit K-2).

  WAS WAR: Die Schlussrechnung bemaß den Haftrücklass von ihrer eigenen Summe.
  Teilrechnungen mit Belegen zieht sie nicht ab, sie nennt sie nur — bei
  100.000 € Auftrag, davon 80.000 € in Teilrechnungen, ergaben 5 % so 1.000
  statt 5.000 €. Und der Deckungsrücklass der Teilrechnungen blieb bis zu dem
  Tag stehen, den jemand beim Ausstellen geschätzt hatte; nach ÖNORM B 2110
  Pkt. 8.7.2 löst ihn die Schlussrechnung ab.

  WAS JETZT GILT: Grundlage ist diese Rechnung samt den gültigen
  Teilrechnungen der Baustelle, die ihre Belege selbst verbraucht haben. Der
  Beleg hält Grundlage und Bemessung (brutto oder netto, je nach Vertrag)
  fest. Einzelrechnung und Schlussrechnung ohne solche Teilrechnungen rechnen
  wie bisher; ausgestellte Belege bleiben, wie sie sind.

  DER DECKUNGSRÜCKLASS lässt sich auf einen FRÜHEREN Tag fällig stellen
  (`ruecklass_faellig_stellen`). Der Tag auf dem Beleg bleibt stehen; daneben
  steht, seit wann er gilt — wie bei der Bankgarantie. Eine durch
  Bankgarantie abgelöste Teilrechnung wird nicht noch einmal angefasst.
*/
alter table public.invoices
  add column if not exists ruecklass_grundlage numeric(12,2),
  add column if not exists ruecklass_basis text,
  add column if not exists ruecklass_faellig_gestellt date;

alter table public.invoices drop constraint if exists invoices_ruecklass_grundlage;
alter table public.invoices add constraint invoices_ruecklass_grundlage check (
  (ruecklass_basis is null or ruecklass_basis in ('brutto', 'netto'))
  and (ruecklass_art is not null or (ruecklass_grundlage is null and ruecklass_basis is null))
  and (ruecklass_faellig_gestellt is null or coalesce(ruecklass_art = 'deckung', false))
);

comment on column public.invoices.ruecklass_grundlage is
  'G-3: wovon der Rücklass bemessen ist — bei der Schlussrechnung samt den Teilrechnungen. Leer bei Belegen von davor.';
comment on column public.invoices.ruecklass_basis is
  'K-2: brutto oder netto, wie der Vertrag es bestimmt. Leer bei Belegen von davor (brutto).';
comment on column public.invoices.ruecklass_faellig_gestellt is
  'G-3: mit der Schlussrechnung fällig gestellt — früher als ruecklass_bis; nur beim Deckungsrücklass.';

-- Dieselbe Regel steht in `shared/forderungen.ts` (`ruecklassFaelligAm`). `least` übergeht leere Angaben.
create or replace function app.mahnbar_ab(i public.invoices, p_heute date) returns date
  language sql stable
  security definer
  set search_path = ''
as $$
  select case
    when coalesce(i.ruecklass_betrag, 0) <= 0 then i.due_date
    when i.total_brutto - i.bezahlt_betrag > i.ruecklass_betrag then i.due_date
    else least(i.ruecklass_bis, i.ruecklass_garantie_am, i.ruecklass_faellig_gestellt)
  end
$$;

/*
  WAS DIE TEILRECHNUNGEN DER BAUSTELLE SCHON VERRECHNET HABEN — dieselbe
  Auswahl wie in der App (`verrechneteTeile`): gültig, mit eigenen Belegen;
  eine ohne Belege zieht die Schlussrechnung ab, ihre Leistung steht schon in
  der Gesamtsumme. Mit der Sperre der Schlussrechnung (`app.vorrechnungen_
  pruefen`), damit keine Teilrechnung dazwischen entsteht.
*/
create or replace function app.ruecklass_teile(p_projekt text, p_basis text) returns numeric
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  schluessel text := lower(regexp_replace(trim(coalesce(p_projekt, '')), '^PR-', '', 'i'));
begin
  perform pg_advisory_xact_lock(hashtext('schlussrechnung:' || betrieb || ':' || schluessel));
  return (
    select coalesce(sum(case when p_basis = 'netto'
                             then coalesce(t.gesamt_netto, t.total_netto)
                             else coalesce(t.gesamt_brutto, t.total_brutto) end), 0)
      from public.invoices t
     where t.company_id = betrieb
       and t.art = 'teil'
       and t.payment_status <> 'Storniert'
       and lower(regexp_replace(trim(coalesce(t.project_number, '')), '^PR-', '', 'i')) = schluessel
       and exists (select 1 from public.invoice_coverage c where c.invoice_id = t.id and c.art <> 'wartung'));
end;
$$;
revoke all on function app.ruecklass_teile(text, text) from public, anon;
grant execute on function app.ruecklass_teile(text, text) to authenticated, service_role;

/*
  WIE LANGE EIN GERÄT MIT ALTER FASSUNG NOCH OHNE GRUNDLAGE AUSSTELLEN DARF:
  30 Tage ab der Auslieferung. Der Tag wird hier einmal festgeschrieben;
  danach weist `rechnung_anlegen` mit „Bitte die App neu laden“ ab.
*/
do $$
begin
  if to_regprocedure('app.ruecklass_alte_grundlage_bis()') is null then
    execute format(
      'create function app.ruecklass_alte_grundlage_bis() returns date language sql immutable set search_path = '''' as $f$ select date %L $f$',
      ((now() at time zone 'Europe/Vienna')::date + 30)::text);
  end if;
end;
$$;
revoke all on function app.ruecklass_alte_grundlage_bis() from public, anon;
grant execute on function app.ruecklass_alte_grundlage_bis() to authenticated, service_role;

do $migration$
declare
  stelle text[];
  quelle text;
begin
  foreach stelle slice 1 in array array[
    array['public.rechnung_anlegen(jsonb, jsonb, jsonb)',
      E'  abweichung text;\nbegin',
      E'  abweichung text;\n'
      '  -- NEU (G-3): was die Teilrechnungen der Baustelle schon verrechnet haben, und wovon der Rücklass gerechnet ist.\n'
      '  teile numeric(12,2) := 0;\n'
      '  grundlage numeric(12,2);\nbegin'],
    array['public.rechnung_anlegen(jsonb, jsonb, jsonb)',
      E'    if neu.ruecklass_betrag is null\n'
      '       or abs(neu.ruecklass_betrag - least(\n'
      '            round(coalesce(neu.gesamt_brutto, neu.total_brutto) * neu.ruecklass_prozent / 100, 2),\n'
      '            neu.total_brutto)) > 0.01 then',
      E'    /*\n'
      '      DIE GRUNDLAGE IST DIE GANZE LEISTUNG (G-3): bei der Schlussrechnung\n'
      '      samt den Teilrechnungen, deren Leistung sie nicht mehr enthält. Eine\n'
      '      ältere Fassung der App schickt keine Grundlage; ihre Rechnung wird\n'
      '      bis zum Stichtag so angenommen, wie sie gerechnet ist.\n'
      '    */\n'
      '    if neu.ruecklass_basis is not null and neu.ruecklass_basis not in (''brutto'', ''netto'') then\n'
      '      raise exception ''Der Rücklass wird vom Brutto oder vom Netto bemessen.'' using errcode = ''22023'';\n'
      '    end if;\n'
      '    if neu.ruecklass_art = ''haft'' and neu.art = ''schluss'' then\n'
      '      teile := app.ruecklass_teile(neu.project_number, neu.ruecklass_basis);\n'
      '    end if;\n'
      '    grundlage := teile + case when neu.ruecklass_basis = ''netto''\n'
      '                              then coalesce(neu.gesamt_netto, neu.total_netto)\n'
      '                              else coalesce(neu.gesamt_brutto, neu.total_brutto) end;\n'
      '    if neu.ruecklass_grundlage is null and teile > 0 then\n'
      '      if (now() at time zone ''Europe/Vienna'')::date > app.ruecklass_alte_grundlage_bis() then\n'
      '        raise exception ''Der Haftrücklass rechnet von der ganzen Leistung samt Teilrechnungen. Bitte die App neu laden und die Rechnung neu zusammenstellen.''\n'
      '          using errcode = ''22023'';\n'
      '      end if;\n'
      '      grundlage := grundlage - teile;\n'
      '    end if;\n'
      '    if abs(coalesce(neu.ruecklass_grundlage, grundlage) - grundlage) > 0.01 then\n'
      '      raise exception ''Der Rücklass rechnet nicht von der ganzen Leistung (% €) — bitte die Rechnung neu zusammenstellen.'', replace(grundlage::text, ''.'', '','')\n'
      '        using errcode = ''22023'';\n'
      '    end if;\n'
      '    if neu.ruecklass_betrag is null\n'
      '       or abs(neu.ruecklass_betrag - least(\n'
      '            round(coalesce(neu.ruecklass_grundlage, grundlage) * neu.ruecklass_prozent / 100, 2),\n'
      '            neu.total_brutto)) > 0.01 then'],
    array['public.rechnung_anlegen(jsonb, jsonb, jsonb)',
      E'    neu.ruecklass_betrag := null;\n',
      E'    neu.ruecklass_betrag := null;\n    neu.ruecklass_grundlage := null;\n    neu.ruecklass_basis := null;\n'],
    array['public.rechnung_anlegen(jsonb, jsonb, jsonb)',
      E'ruecklass_bis, material_je_ausgabe,\n',
      E'ruecklass_bis, material_je_ausgabe,\n    ruecklass_grundlage, ruecklass_basis,\n'],
    array['public.rechnung_anlegen(jsonb, jsonb, jsonb)',
      E'    coalesce(neu.material_je_ausgabe, false),\n',
      E'    coalesce(neu.material_je_ausgabe, false),\n    neu.ruecklass_grundlage, neu.ruecklass_basis,\n'],
    array['app.rechnung_eingefroren()',
      E'     or new.ruecklass_bis is distinct from old.ruecklass_bis\n',
      E'     or new.ruecklass_bis is distinct from old.ruecklass_bis\n'
      '     or new.ruecklass_grundlage is distinct from old.ruecklass_grundlage\n'
      '     or new.ruecklass_basis is distinct from old.ruecklass_basis\n'],
    -- Die schmale Tür, wie beim Verzicht auf Mahnkosten: nur über `ruecklass_faellig_stellen`.
    array['app.rechnung_eingefroren()',
      E'  if not app.zahlstand_laeuft() then\n',
      E'  if not app.zahlstand_laeuft() then\n'
      '    if new.ruecklass_faellig_gestellt is distinct from old.ruecklass_faellig_gestellt then\n'
      '      raise exception ''Einen Deckungsrücklass fällig stellen geht nur über den dafür vorgesehenen Weg''\n'
      '        using errcode = ''42501'';\n'
      '    end if;\n'],
    array['public.rechnungsvorgaben_speichern(jsonb)',
      E'''basiszinssaetze''];',
      E'''basiszinssaetze'', ''ruecklassHaft'', ''ruecklassDeckung'', ''ruecklassBasis''];'],
    array['public.rechnungsvorgaben_speichern(jsonb)',
      E'    elsif schluessel in (''mahnspesen'', ''mahnspesenVerbraucher'') then\n',
      E'    elsif schluessel in (''ruecklassHaft'', ''ruecklassDeckung'') then\n'
      '      if jsonb_typeof(wert) <> ''number'' or (wert #>> ''{}'')::numeric <= 0 or (wert #>> ''{}'')::numeric > 20 then\n'
      '        raise exception ''Ein Rücklass liegt zwischen 0 und 20 %%'' using errcode = ''22023'';\n'
      '      end if;\n'
      '    elsif schluessel = ''ruecklassBasis'' then\n'
      '      if wert not in (''"brutto"''::jsonb, ''"netto"''::jsonb) then\n'
      '        raise exception ''Der Rücklass wird vom Brutto oder vom Netto bemessen'' using errcode = ''22023'';\n'
      '      end if;\n'
      '    elsif schluessel in (''mahnspesen'', ''mahnspesenVerbraucher'') then\n']] loop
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
  DECKUNGSRÜCKLÄSSE FÄLLIG STELLEN — alle genannten oder keinen. `p_tag` leer
  nimmt es zurück: dann gilt wieder der Tag auf dem Beleg.
*/
create or replace function public.ruecklass_faellig_stellen(p_rechnungen uuid[], p_tag date) returns void
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  betrieb text := app.lesebetrieb(); -- nicht der Support: das entscheidet der Betrieb
  r public.invoices;
  anzahl integer := 0;
begin
  if betrieb is null or not coalesce(app.ist_buch_oder_spitze(), false) then
    raise exception 'Einen Deckungsrücklass fällig stellen kann, wer im Betrieb mahnt.' using errcode = '42501';
  end if;
  perform set_config('app.zahlstand', 'ja', true);
  for r in
    select i.* from public.invoices i
     where i.company_id = betrieb and i.id = any(p_rechnungen)
     order by i.id for update
  loop
    anzahl := anzahl + 1;
    if r.ruecklass_art is distinct from 'deckung' or r.payment_status = 'Storniert' then
      raise exception 'Rechnung % hat keinen Deckungsrücklass.', r.invoice_number using errcode = '22023';
    end if;
    if r.ruecklass_garantie_am is not null then
      raise exception 'Der Deckungsrücklass von % ist schon durch Bankgarantie abgelöst.', r.invoice_number using errcode = '22023';
    end if;
    if r.total_brutto - r.bezahlt_betrag <= 0 then
      raise exception 'Auf Rechnung % ist kein Rücklass mehr offen.', r.invoice_number using errcode = '22023';
    end if;
    if p_tag is not null and (p_tag >= r.ruecklass_bis or p_tag <= r.invoice_date) then
      raise exception 'Der Deckungsrücklass von % lässt sich nur vorziehen: auf einen Tag nach dem % und vor dem %.',
        r.invoice_number, to_char(r.invoice_date, 'DD.MM.YYYY'), to_char(r.ruecklass_bis, 'DD.MM.YYYY') using errcode = '22023';
    end if;
    update public.invoices i set ruecklass_faellig_gestellt = p_tag where i.id = r.id;
  end loop;
  if anzahl = 0 or anzahl <> (select count(distinct x) from unnest(p_rechnungen) x) then
    raise exception 'Diese Rechnung gibt es hier nicht.' using errcode = 'P0002';
  end if;
  perform set_config('app.zahlstand', '', true);
end;
$$;
revoke all on function public.ruecklass_faellig_stellen(uuid[], date) from public, anon;
grant execute on function public.ruecklass_faellig_stellen(uuid[], date) to authenticated;
