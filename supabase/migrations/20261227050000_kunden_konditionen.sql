/*
  ZAHLUNGSZIEL, SKONTO UND NACHLASS JE KUNDE (Durchsicht 23.11.2026, G-11).

  WAS WAR: Diese drei gab es nur je Betrieb oder je Rechnung. Die 30 Tage der
  Hausverwaltung, die 3 % des Bauträgers und der Nachlass des Stammkunden
  waren bei jeder Rechnung neu einzutippen; vergessen hieß ein falscher Beleg,
  der danach eingefroren ist.

  EINE VORGABE, KEINE REGEL: Die Angaben belegen eine neue Rechnung vor
  (Rechnung vor Kunde vor Betrieb). Bestehende Rechnungen und Angebote
  berührt das nicht. Leer heißt „wie der Betrieb“.

  SKONTO 0 IST EINE ANGABE: dieser Kunde bekommt keinen, auch wenn der
  Betrieb sonst einen zusagt. Deshalb unterscheidet sich 0 von leer.
*/
alter table public.customers
  add column if not exists zahlungsziel_tage integer,
  add column if not exists skonto_prozent numeric(5,2),
  add column if not exists skonto_tage integer,
  add column if not exists nachlass_prozent numeric(5,2),
  add column if not exists nachlass_bezeichnung text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'customers_konditionen' and conrelid = 'public.customers'::regclass) then
    alter table public.customers add constraint customers_konditionen check (
      coalesce(zahlungsziel_tage between 0 and 365, true)
      and coalesce(skonto_prozent >= 0 and skonto_prozent < 100, true)
      and coalesce(skonto_tage between 1 and 365, true)
      -- Ein Satz ohne Frist sagt nichts zu, eine Frist ohne Satz auch nicht.
      and (coalesce(skonto_prozent, 0) > 0) = (skonto_tage is not null)
      and coalesce(nachlass_prozent > 0 and nachlass_prozent < 100, true)
      and (nachlass_bezeichnung is null
           or (nachlass_prozent is not null and char_length(nachlass_bezeichnung) between 1 and 80)));
  end if;
end;
$$;

comment on column public.customers.zahlungsziel_tage is
  'G-11: Vorgabe für neue Rechnungen in Tagen; leer = Zahlungsziel des Betriebs.';
comment on column public.customers.skonto_prozent is
  'G-11: Vorgabe für neue Rechnungen; leer = Skonto des Betriebs, 0 = dieser Kunde bekommt keinen.';
comment on column public.customers.nachlass_prozent is
  'G-11: Nachlass auf das Netto neuer Angebote und Regierechnungen; leer = keiner.';

/*
  VIER FUNKTIONEN ZÄHLEN DIE FELDER DES KUNDEN AUF — gezielter Textersatz am
  Endstand. Fehlt eine Stelle, bricht die Migration ab; ist sie schon ersetzt,
  geschieht nichts. Die Datenauskunft gibt die ganze Zeile und braucht nichts.
*/
do $migration$
declare
  stelle text[];
  quelle text;
begin
  foreach stelle slice 1 in array array[
    -- Speichern aus Kundenakte und Kundenliste (`kundeUmbenennenFelder.test.ts`).
    array['public.kunde_umbenennen(uuid, text, jsonb)',
      E'''kundenart'', ''lieferantennummer''\n  ];',
      E'''kundenart'', ''lieferantennummer'',\n'
      '    ''zahlungsziel_tage'', ''skonto_prozent'', ''skonto_tage'', ''nachlass_prozent'', ''nachlass_bezeichnung''\n  ];'],
    array['public.kunde_umbenennen(uuid, text, jsonb)',
      E'then rest ->> ''lieferantennummer'' else lieferantennummer end\n   where',
      E'then rest ->> ''lieferantennummer'' else lieferantennummer end,\n'
      '         zahlungsziel_tage = case when rest ? ''zahlungsziel_tage'' then (rest ->> ''zahlungsziel_tage'')::integer else zahlungsziel_tage end,\n'
      '         skonto_prozent    = case when rest ? ''skonto_prozent''    then (rest ->> ''skonto_prozent'')::numeric    else skonto_prozent end,\n'
      '         skonto_tage       = case when rest ? ''skonto_tage''       then (rest ->> ''skonto_tage'')::integer       else skonto_tage end,\n'
      '         nachlass_prozent  = case when rest ? ''nachlass_prozent''  then (rest ->> ''nachlass_prozent'')::numeric  else nachlass_prozent end,\n'
      '         nachlass_bezeichnung = case when rest ? ''nachlass_bezeichnung'' then rest ->> ''nachlass_bezeichnung'' else nachlass_bezeichnung end\n   where'],
    -- Zusammenführen: Satz und Frist, Satz und Bezeichnung sind je EINE Wahl.
    array['public.kunden_zusammenfuehren(uuid, uuid, jsonb, text)',
      E'''kundenart'', ''lieferantennummer'', ''notes''\n',
      E'''kundenart'', ''lieferantennummer'', ''notes'',\n    ''zahlungsziel'', ''skonto'', ''nachlass''\n'],
    array['public.kunden_zusammenfuehren(uuid, uuid, jsonb, text)',
      E'then geht.lieferantennummer else c.lieferantennummer end,\n',
      E'then geht.lieferantennummer else c.lieferantennummer end,\n'
      '    zahlungsziel_tage = case when felder ->> ''zahlungsziel'' = ''geht'' then geht.zahlungsziel_tage else c.zahlungsziel_tage end,\n'
      '    skonto_prozent    = case when felder ->> ''skonto'' = ''geht'' then geht.skonto_prozent else c.skonto_prozent end,\n'
      '    skonto_tage       = case when felder ->> ''skonto'' = ''geht'' then geht.skonto_tage else c.skonto_tage end,\n'
      '    nachlass_prozent  = case when felder ->> ''nachlass'' = ''geht'' then geht.nachlass_prozent else c.nachlass_prozent end,\n'
      '    nachlass_bezeichnung = case when felder ->> ''nachlass'' = ''geht'' then geht.nachlass_bezeichnung else c.nachlass_bezeichnung end,\n'],
    -- Bleibt der Kunde nur wegen aufbewahrter Belege, haben die Vorgaben keinen Zweck mehr; die Bezeichnung ist freier Text.
    array['public.person_loeschen(text, uuid, boolean)',
      E'email = null, notes = null, active = false\n         where c.id = p_id',
      E'email = null, notes = null, active = false,\n'
      '               zahlungsziel_tage = null, skonto_prozent = null, skonto_tage = null,\n'
      '               nachlass_prozent = null, nachlass_bezeichnung = null\n         where c.id = p_id'],
    array['app.journal_kunde_vergessen(text, uuid, boolean)',
      E'array[''contact_name'', ''contact_phone'', ''email'', ''notes'']',
      E'array[''contact_name'', ''contact_phone'', ''email'', ''notes'', ''nachlass_bezeichnung'']']] loop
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
