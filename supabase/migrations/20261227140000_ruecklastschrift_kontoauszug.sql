/*
  RÜCKLASTSCHRIFT IM KONTOAUSZUG (Durchsicht 23.11.2026, E-B15).

  Holt die Bank einen schon verbuchten Eingang zurück, ist das ein Vorgang an
  der Rechnung: sie ist wieder offen. Bisher zählte der Abgleich solche
  Bewegungen nur. Jetzt schlägt er sie als negativen Eingang vor, und dafür
  braucht es zweierlei:

  1. `kontoauszug_verbuchen` nimmt eine Abbuchung mit `rueckbuchung: true` an.
     Dann gilt nicht die Grenze des Guthabens, sondern die der Tabelle selbst
     („höchstens, was eingegangen ist“, `app.zahlung_nicht_unter_null`) — wie
     bei einer von Hand erfassten Rücklastschrift. Auch der Anteil, der auf
     Mahnspesen und Zinsen ging, geht zurück. Ohne das Feld bleibt alles, wie
     es war.
  2. `kontoauszug_fruehere` nennt die Zahlungen, zu denen eine Rückbuchung
     gehören kann. Die Zahlung liegt oft Wochen zurück und damit nicht im
     Zeitraum der Datei.
*/
do $migration$
declare
  stelle text[];
  quelle text;
begin
  foreach stelle slice 1 in array array[
    array[E'  v_aus boolean;\n',
          E'  v_aus boolean;\n  v_zurueck boolean;\n'],
    array[E'      v_aus := coalesce(posten ->> ''richtung'', ''ein'') = ''aus'';\n',
          E'      v_aus := coalesce(posten ->> ''richtung'', ''ein'') = ''aus'';\n'
          '      -- Die Bank hat einen Eingang zurückgeholt: kein Guthaben, sondern der Eingang selbst geht zurück (E-B15).\n'
          '      v_zurueck := v_aus and coalesce((posten ->> ''rueckbuchung'')::boolean, false);\n'],
    array['if v_aus and (v_betrag <> 0 or v_skonto <> 0 or v_mahnkosten <> 0 or v_rueck = 0) then',
          'if v_aus and (v_betrag <> 0 or v_skonto <> 0 or (v_mahnkosten <> 0 and not v_zurueck) or v_rueck + v_mahnkosten = 0) then'],
    array[E'        if v_aus then\n          -- Dieselbe Grenze',
          E'        if v_aus and not v_zurueck then\n          -- Dieselbe Grenze'],
    array['(v_mahnkosten, ''Mahnkosten'', v_hinweis)',
          '(case when v_aus then -v_mahnkosten else v_mahnkosten end, ''Mahnkosten'', v_hinweis)']
  ] loop
    quelle := pg_get_functiondef('public.kontoauszug_verbuchen(jsonb)'::regprocedure);
    if position(stelle[2] in quelle) > 0 then
      continue;
    end if;
    if position(stelle[1] in quelle) = 0 then
      raise exception 'kontoauszug_verbuchen: die Stelle „%“ fehlt — ist die Funktion inzwischen anders?', left(stelle[1], 60);
    end if;
    execute replace(quelle, stelle[1], stelle[2]);
  end loop;
end;
$migration$;

/*
  Die Zahlungen, zu denen eine Rückbuchung gehören kann: über die Beträge der
  Bewegungen, dazu alles auf den Rechnungen, deren Nummer im Zweck steht.

  `gruppe` sagt, was die Bank als EINE Bewegung sah — bei einem verbuchten
  Auszug die Bewegung selbst (auch eine Sammelüberweisung), bei Handeinträgen
  Rechnung und Tag (Rechnung und Mahnspesen sind dort zwei Zeilen). Deshalb
  zählt neben dem Betrag der Zeile auch die Summe der Gruppe.

  Nur, was über die Bank lief: Bargeld, Skonto, Umbuchung und
  Rechnungskorrektur kann sie nicht zurückholen. Als eine Antwort (jsonb),
  damit die Zeilengrenze der Schnittstelle nichts abschneidet.
*/
create or replace function public.kontoauszug_fruehere(p_betraege numeric[], p_nummern text[], p_ab date)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with bank as (
    select z.invoice_id, z.datum, z.art, z.betrag,
           coalesce(z.bank_buchung::text, z.invoice_id || ' ' || z.datum) || case when z.betrag < 0 then ' zurück' else '' end as gruppe
      from public.zahlungseingaenge z
     where z.company_id = (select app.betrieb())
       and (select app.betriebsmitglied(app.betrieb()))
       and (select app.hat_rolle(array['Buchhaltung', 'Geschäftsführung', 'Administrator']))
       and z.art in ('Überweisung', 'Karte', 'Sonstiges', 'Mahnkosten')
       and z.geldweg is distinct from 'Bar'
       and (z.datum >= p_ab
            or z.invoice_id in (select i.id from public.invoices i
                                 where i.company_id = (select app.betrieb()) and i.invoice_number = any(coalesce(p_nummern, '{}'))))
  ), summiert as (
    select b.*, sum(b.betrag) over (partition by b.gruppe) as summe from bank b
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'rechnung', s.invoice_id, 'nummer', i.invoice_number, 'datum', s.datum,
           'art', s.art, 'betrag', s.betrag, 'gruppe', s.gruppe, 'summe', s.summe) order by s.datum, s.gruppe, s.art), '[]'::jsonb)
    from summiert s
    join public.invoices i on i.id = s.invoice_id
   where i.invoice_number = any(coalesce(p_nummern, '{}'))
      or abs(s.betrag) = any(coalesce(p_betraege, '{}'))
      or abs(s.summe) = any(coalesce(p_betraege, '{}'))
$$;
revoke all on function public.kontoauszug_fruehere(numeric[], text[], date) from public, anon;
grant execute on function public.kontoauszug_fruehere(numeric[], text[], date) to authenticated;
comment on function public.kontoauszug_fruehere(numeric[], text[], date) is
  'Zahlungen über die Bank, zu denen eine Rückbuchung im Kontoauszug gehören kann (E-B15).';
