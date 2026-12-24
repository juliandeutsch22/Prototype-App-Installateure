/*
  EINE MAHNUNG ZURÜCKNEHMEN (Durchsicht 23.11.2026, G-7).

  WAS WAR: Mahnen ging, zurücknehmen nicht. Eine versehentliche
  Zahlungserinnerung blieb für immer Stufe 1 — die nächste war „Mahnung“,
  forderte die Spesen der ersten mit, und „Per Mail senden“ bot das falsche
  Schreiben an.

  DIE ZEILE BLEIBT. Das Schreiben kann schon beim Kunden sein; wer es später
  sucht, muss es finden, samt Tag, Grund und Person. Es zählt nur nicht mehr:
  jede Stelle, die aus `mahnungen` RECHNET, übergeht zurückgenommene. Welche
  das sind und welche bewusst alle nennen, hält `mahnungenLesestellen.test.ts`
  fest — eine vergessene forderte die Kosten weiter.

  NUR DIE JÜNGSTE. Jede Mahnung baut auf der vorigen auf (Stufe, Kosten); die
  mittlere herauszunehmen ließe eine letzte Mahnung ohne Mahnung davor stehen.

  NICHT NACH EINEM MAHNKOSTEN-EINGANG. Das Geld ist auf dieses Schreiben
  gebucht; ohne es hinge der Eingang an einer Forderung, die es nicht gibt.

  DER STAND DAVOR. Mit dem Mahnen hält die Datenbank ab jetzt fest, was an der
  Rechnung stand (`stand_vorher`). Das braucht der Fall, in dem die vorige
  Stufe KEINE Zeile hat: bis zum 10.10.2026 stand die Mahnung nur an der
  Rechnung. Reihenfolge beim Zurücknehmen:
    1. die vorige gültige Mahnung, wenn es ihre Zeile gibt;
    2. sonst, was `stand_vorher` festhält;
    3. sonst — alte Stufe, danach vor dieser Migration weitergemahnt: die
       Stufe eins tiefer, Mahntag, Frist und Spesen leer. Sie sind
       überschrieben und werden nicht erfunden. Ohne Frist gilt das
       Zahlungsziel, die Rechnung ist also gleich wieder zu mahnen — richtig,
       denn weitergemahnt wurde erst nach Ablauf der alten Frist.
  Bestand wird nicht umgeschrieben.

  EINE ÄLTERE APP-FASSUNG liest die Zeile weiter mit und rechnet ihre Kosten
  ins nächste Schreiben. Die Datenbank weist es dann ab („passen nicht zu den
  früheren Mahnungen“) — falsch gefordert wird nichts, nach dem Neuladen geht es.
*/
alter table public.mahnungen
  add column if not exists stand_vorher jsonb,
  add column if not exists zurueckgenommen_am timestamptz,
  add column if not exists zurueckgenommen_grund text,
  add column if not exists zurueckgenommen_von uuid,
  add column if not exists zurueckgenommen_von_name text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'mahnungen_zuruecknahme' and conrelid = 'public.mahnungen'::regclass) then
    alter table public.mahnungen add constraint mahnungen_zuruecknahme check (
      (zurueckgenommen_am is null and zurueckgenommen_grund is null and zurueckgenommen_von is null and zurueckgenommen_von_name is null)
      or (zurueckgenommen_am is not null and btrim(coalesce(zurueckgenommen_grund, '')) <> ''));
  end if;
end;
$$;

comment on column public.mahnungen.stand_vorher is
  'G-7: Mahnstand der Rechnung vor dieser Mahnung ({stufe, gemahnt_am, frist, spesen}) — dorthin geht sie beim Zurücknehmen, wenn die vorige Stufe keine Zeile hat. Leer bei Mahnungen von vor Paket 24.';
comment on column public.mahnungen.zurueckgenommen_am is
  'G-7: zurückgenommen — die Zeile bleibt als Schreiben, zählt aber in keiner Rechnung mehr. Setzt nur mahnung_zuruecknehmen().';

create or replace function public.mahnung_zuruecknehmen(p_mahnung uuid, p_grund text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Nicht der Support: `lesebetrieb` ist der eigene Betrieb. Dazu hält ihn `mahnungen_support_niemals` ab.
  betrieb text := app.lesebetrieb();
  grund text := btrim(coalesce(p_grund, ''));
  rechnung public.invoices;
  mahnung public.mahnungen;
  davor public.mahnungen;
  vorher jsonb;
  eingegangen numeric(12,2);
begin
  if betrieb is null or not coalesce(app.ist_buch_oder_spitze(), false) then
    raise exception 'Eine Mahnung zurücknehmen kann, wer im Betrieb mahnt.' using errcode = '42501';
  end if;
  if char_length(grund) not between 1 and 500 then
    raise exception 'Bitte einen Grund angeben (höchstens 500 Zeichen) — er steht später im Verlauf der Rechnung.' using errcode = '22023';
  end if;

  -- Erst die Rechnung sperren: Mahnen und Zahlungen warten auf dieselbe Zeile.
  select i.* into rechnung
    from public.invoices i
   where i.company_id = betrieb
     and i.id = (select m.invoice_id from public.mahnungen m where m.id = p_mahnung and m.company_id = betrieb)
     for update;
  if rechnung.id is null then
    raise exception 'Diese Mahnung gibt es hier nicht.' using errcode = 'P0002';
  end if;
  select m.* into mahnung from public.mahnungen m where m.id = p_mahnung;

  if mahnung.zurueckgenommen_am is not null then
    raise exception 'Diese Mahnung ist schon zurückgenommen.' using errcode = '22023';
  end if;
  if rechnung.payment_status = 'Storniert' then
    raise exception 'Rechnung % ist storniert — damit ist auch die Mahnung hinfällig.', rechnung.invoice_number using errcode = '22023';
  end if;
  if exists (select 1 from public.mahnungen m
              where m.invoice_id = rechnung.id and m.id <> mahnung.id and m.zurueckgenommen_am is null
                and (m.stufe, m.datum, m.angelegt_am) > (mahnung.stufe, mahnung.datum, mahnung.angelegt_am)) then
    raise exception 'Zu Rechnung % gibt es eine neuere Mahnung — zurücknehmen lässt sich nur die jüngste.', rechnung.invoice_number
      using errcode = '22023';
  end if;
  select coalesce(sum(z.betrag), 0) into eingegangen
    from public.zahlungseingaenge z
   where z.invoice_id = rechnung.id and z.art = 'Mahnkosten' and z.created_at > mahnung.angelegt_am;
  if eingegangen > 0 then
    raise exception 'Nach dieser Mahnung sind % € an Mahnspesen und Zinsen eingegangen. Zuerst den Eingang berichtigen oder löschen, dann die Mahnung zurücknehmen.',
      replace(eingegangen::text, '.', ',')
      using errcode = '22023';
  end if;

  update public.mahnungen m
     set zurueckgenommen_am = now(),
         zurueckgenommen_grund = grund,
         zurueckgenommen_von = (select auth.uid()),
         zurueckgenommen_von_name = (select u.name from public.users u where u.id = (select auth.uid()))
   where m.id = mahnung.id;

  select m.* into davor
    from public.mahnungen m
   where m.invoice_id = rechnung.id and m.zurueckgenommen_am is null
   order by m.stufe desc, m.datum desc, m.angelegt_am desc
   limit 1;
  vorher := case
    when davor.id is not null then jsonb_build_object(
      'stufe', davor.stufe, 'gemahnt_am', davor.datum, 'frist', davor.frist, 'spesen', davor.spesen)
    when mahnung.stand_vorher is not null then mahnung.stand_vorher
    else jsonb_build_object('stufe', mahnung.stufe - 1)
  end;
  update public.invoices i
     set mahnstufe = coalesce((vorher ->> 'stufe')::integer, 0),
         gemahnt_am = (vorher ->> 'gemahnt_am')::date,
         mahnfrist = (vorher ->> 'frist')::date,
         mahnspesen = (vorher ->> 'spesen')::numeric
   where i.id = rechnung.id;

  -- Frühere Eingänge müssen zu dem passen, was die vorigen Schreiben fordern (Altfall ohne Zeile).
  if rechnung.mahnkosten_betrag > app.mahnforderung(rechnung.id) then
    raise exception 'Auf diese Rechnung sind % € an Mahnspesen und Zinsen verbucht — mehr, als ohne diese Mahnung gefordert wäre. Zuerst den Eingang berichtigen.',
      replace(rechnung.mahnkosten_betrag::text, '.', ',')
      using errcode = '22023';
  end if;
end;
$$;

comment on function public.mahnung_zuruecknehmen(uuid, text) is
  'G-7: nimmt die jüngste Mahnung einer Rechnung mit Grund zurück; Stufe, Mahntag, Frist und Spesen gehen auf den Stand davor. Buchhaltung und Spitze, nicht der Support.';
revoke all on function public.mahnung_zuruecknehmen(uuid, text) from public, anon;
grant execute on function public.mahnung_zuruecknehmen(uuid, text) to authenticated;

/*
  DIE STELLEN, DIE RECHNEN ODER ZÄHLEN — gezielter Textersatz am Endstand.
  Fehlt eine Stelle, bricht die Migration ab; ist sie schon ersetzt, geschieht nichts.
*/
do $migration$
declare
  stelle text[];
  quelle text;
begin
  foreach stelle slice 1 in array array[
    -- Was die letzte Mahnung fordert — die Grenze für jeden Mahnkosten-Eingang.
    array['app.mahnforderung(uuid)',
      E'where m.invoice_id = p_invoice\n      order by',
      E'where m.invoice_id = p_invoice and m.zurueckgenommen_am is null\n      order by'],
    -- Die Kosten der früheren Schreiben im nächsten.
    array['public.mahnung_festhalten(uuid, integer, date, date, numeric, jsonb, boolean)',
      'from public.mahnungen m where m.invoice_id = p_invoice)',
      'from public.mahnungen m where m.invoice_id = p_invoice and m.zurueckgenommen_am is null)'],
    -- … und der Stand davor (`rechnung` ist vor dem Update gelesen).
    array['public.mahnung_festhalten(uuid, integer, date, date, numeric, jsonb, boolean)',
      E'(company_id, invoice_id, stufe, datum, frist, spesen, inhalt)\n  values (rechnung.company_id, p_invoice, p_stufe, p_datum, p_frist, coalesce(p_spesen, 0), p_inhalt)',
      E'(company_id, invoice_id, stufe, datum, frist, spesen, inhalt, stand_vorher)\n  values (rechnung.company_id, p_invoice, p_stufe, p_datum, p_frist, coalesce(p_spesen, 0), p_inhalt,\n'
      '    jsonb_build_object(''stufe'', rechnung.mahnstufe, ''gemahnt_am'', rechnung.gemahnt_am, ''frist'', rechnung.mahnfrist, ''spesen'', rechnung.mahnspesen))'],
    -- Per Mail geht nur die jüngste gültige.
    array['public.beleg_versand_vorbereiten(text, uuid, text[], boolean, text, integer, text, boolean)',
      E'where m.invoice_id = rechnung.id order by',
      E'where m.invoice_id = rechnung.id and m.zurueckgenommen_am is null order by'],
    array['public.beleg_versand_vorbereiten(text, uuid, text[], boolean, text, integer, text, boolean)',
      E'    select * into rechnung from public.invoices i where i.id = mahnung.invoice_id;\n',
      E'    if mahnung.zurueckgenommen_am is not null then\n'
      '      raise exception ''Diese Mahnung ist zurückgenommen — sie geht nicht mehr hinaus.'' using errcode = ''55000'';\n'
      '    end if;\n'
      '    select * into rechnung from public.invoices i where i.id = mahnung.invoice_id;\n'],
    -- Datenauskunft: der Kunde sieht, dass ein Schreiben nicht mehr gilt; bei der Person zählt auch das Zurücknehmen.
    array['public.person_auskunft(text, uuid, integer)',
      E'''spesen'', m.spesen, ''inhalt'', m.inhalt)',
      E'''spesen'', m.spesen, ''inhalt'', m.inhalt,\n                            ''zurueckgenommen_am'', m.zurueckgenommen_am, ''zurueckgenommen_grund'', m.zurueckgenommen_grund)'],
    array['public.person_auskunft(text, uuid, integer)',
      E'where m.company_id = betrieb and m.gemahnt_von = p_id),\n',
      E'where m.company_id = betrieb and m.gemahnt_von = p_id),\n'
      '      ''mahnungen_zurueckgenommen'', (select count(*) from public.mahnungen m\n'
      '        where m.company_id = betrieb and m.zurueckgenommen_von = p_id),\n'],
    -- Bericht nach dem Entfernen einer Person: was von ihr bleibt und wie lange.
    array['public.person_loeschen(text, uuid, boolean)',
      'where m.company_id = betrieb and m.gemahnt_von = p_id',
      'where m.company_id = betrieb and p_id in (m.gemahnt_von, m.zurueckgenommen_von)']] loop
    quelle := pg_get_functiondef(stelle[1]::regprocedure);
    if position(stelle[3] in quelle) = 0 then
      if position(stelle[2] in quelle) = 0 then
        raise exception '%: Stelle fehlt: %', stelle[1], stelle[2];
      end if;
      execute replace(quelle, stelle[2], stelle[3]);
    end if;
  end loop;

  -- Der Verlauf der Rechnung nennt beides: gemahnt und zurückgenommen.
  quelle := pg_get_viewdef('public.objekt_verlauf'::regclass, true);
  if position('mahnung_zurueckgenommen' in quelle) = 0 then
    if quelle !~ '   FROM mahnungen m\nUNION ALL\n' then
      raise exception 'objekt_verlauf: Stelle fehlt';
    end if;
    execute 'create or replace view public.objekt_verlauf with (security_invoker = true) as '
      || replace(quelle, E'   FROM mahnungen m\nUNION ALL\n',
           E'   FROM mahnungen m\nUNION ALL\n'
           ' SELECT ''mahnung''::text AS quelle,\n'
           '    m.id::text || ''-zurueck''::text AS id,\n'
           '    m.company_id,\n'
           '    ''rechnung''::text AS objektart,\n'
           '    m.invoice_id AS objekt_id,\n'
           '    NULL::uuid AS bezug_id,\n'
           '    ''mahnung_zurueckgenommen''::text AS art,\n'
           '    jsonb_build_object(''stufe'', m.stufe, ''datum'', m.datum, ''grund'', m.zurueckgenommen_grund) AS aenderungen,\n'
           '    NULL::text AS bezeichnung,\n'
           '    m.zurueckgenommen_von_name AS von_name,\n'
           '    m.zurueckgenommen_am AS am\n'
           '   FROM mahnungen m\n'
           '  WHERE m.zurueckgenommen_am IS NOT NULL\n'
           'UNION ALL\n');
  end if;
end;
$migration$;
