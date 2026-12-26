-- Durchsicht 23.11.2026, A-8 (Paket 18): Einleitung, Schlusstext und
-- Bedingungen des Angebots je Betrieb.
--
-- WAS VORHER WAR: „Vielen Dank für Ihre Anfrage …“ und „… Wir freuen uns auf
-- Ihren Auftrag.“ standen fest im Programm. Wer 30 % Anzahlung verlangt, tippte
-- das in jedem Angebot von Hand in die Anmerkungen.
--
-- JETZT trägt der Betrieb Einleitung und Schlusstext (leer = die bisherigen
-- Sätze) und eine Vorgabe für die Bedingungen. Die Bedingungen selbst stehen
-- am Angebot: Sie sind Teil dessen, was der Kunde annimmt, im Entwurf je
-- Auftrag änderbar und danach fest wie die Positionen.
--
-- WAS GLEICH BLEIBT: ein Angebot ohne Bedingungen und ein Betrieb ohne eigene
-- Texte. Beide Schlüssel entstehen nur, wenn etwas dasteht — der Stand der
-- Firmendaten bleibt derselbe (keine zweite Zeile je Betrieb), und ein offener
-- Annahme-Link meldet nicht „geändert“, nur weil es das Feld jetzt gibt.

alter table public.companies
  add column if not exists angebot_einleitung text,
  add column if not exists angebot_schluss text,
  add column if not exists angebot_bedingungen text;
alter table public.quotes add column if not exists bedingungen text;

alter table public.companies drop constraint if exists companies_angebotstexte;
alter table public.companies add constraint companies_angebotstexte check (
  (angebot_einleitung is null or char_length(btrim(angebot_einleitung)) between 1 and 2000)
  and (angebot_schluss is null or char_length(btrim(angebot_schluss)) between 1 and 2000)
  and (angebot_bedingungen is null or char_length(btrim(angebot_bedingungen)) between 1 and 10000));
alter table public.quotes drop constraint if exists quotes_bedingungen;
alter table public.quotes add constraint quotes_bedingungen
  check (bedingungen is null or char_length(btrim(bedingungen)) between 1 and 10000);

comment on column public.companies.angebot_einleitung is
  'A-8: Text über den Positionen des Angebots; leer = der feste Satz der App. Platzhalter {gueltig_bis}.';
comment on column public.companies.angebot_schluss is
  'A-8: Text am Ende des Angebots; leer = der feste Satz der App. Platzhalter {gueltig_bis}.';
comment on column public.companies.angebot_bedingungen is
  'A-8: Vorgabe für quotes.bedingungen eines neuen Angebots (Zahlung, Ausführung, Verweis auf die AGB).';
comment on column public.quotes.bedingungen is
  'A-8: Bedingungen dieses Angebots, auf dem PDF und im Schnappschuss des Annahme-Links. Nur im Entwurf änderbar.';

/*
  VIER FUNKTIONEN AM ENDSTAND (gezielter Textersatz): jede Stelle muss genau
  einmal vorkommen, sonst bricht die Migration ab, statt halb zu greifen.
*/
do $migration$
declare
  stellen constant text[][] := array[
    -- Der Stand der Firmendaten trägt die Texte des Augenblicks: das PDF von damals bleibt das von damals.
    ['app.aussteller_stand(text)',
     '           ''firmenbuchgericht'', c.firmenbuchgericht)
    into angaben',
     '           ''firmenbuchgericht'', c.firmenbuchgericht)
           || jsonb_strip_nulls(jsonb_build_object(
                ''angebotEinleitung'', c.angebot_einleitung,
                ''angebotSchluss'',    c.angebot_schluss))
    into angaben'],
    ['app.angebot_link_inhalt(public.quotes)',
     '        from public.quote_lines l where l.quote_id = q.id))',
     '        from public.quote_lines l where l.quote_id = q.id))
    || jsonb_strip_nulls(jsonb_build_object(''bedingungen'', q.bedingungen))'],
    ['public.angebot_speichern(uuid,jsonb,jsonb,timestamptz,boolean)',
     '      ansprechpartner_name, ansprechpartner_telefon, dringlichkeit, wunschtermin
    ) values (',
     '      ansprechpartner_name, ansprechpartner_telefon, dringlichkeit, wunschtermin, bedingungen
    ) values ('],
    ['public.angebot_speichern(uuid,jsonb,jsonb,timestamptz,boolean)',
     'neu.dringlichkeit, neu.wunschtermin
    ) returning id',
     'neu.dringlichkeit, neu.wunschtermin, nullif(btrim(neu.bedingungen), '''')
    ) returning id'],
    ['public.angebot_speichern(uuid,jsonb,jsonb,timestamptz,boolean)',
     '          neu.kalkulierte_stunden, neu.notes)',
     '          neu.kalkulierte_stunden, neu.notes, nullif(btrim(neu.bedingungen), ''''))'],
    ['public.angebot_speichern(uuid,jsonb,jsonb,timestamptz,boolean)',
     '          alt.kalkulierte_stunden, alt.notes)',
     '          alt.kalkulierte_stunden, alt.notes, alt.bedingungen)'],
    ['public.angebot_speichern(uuid,jsonb,jsonb,timestamptz,boolean)',
     '      notes               = neu.notes,
',
     '      notes               = neu.notes,
      bedingungen         = nullif(btrim(neu.bedingungen), ''''),
'],
    -- Aus einem Eingang entsteht das Angebot in der Datenbank — mit derselben Vorgabe wie aus dem Formular.
    ['public.eingang_zu_angebot(uuid)',
     '    ''quote_number'', nummer,
',
     '    ''quote_number'', nummer,
    ''bedingungen'', c.angebot_bedingungen,
']
  ];
  i integer;
  ziel regprocedure;
  quelle text;
begin
  for i in 1 .. array_length(stellen, 1) loop
    ziel := stellen[i][1]::regprocedure;
    quelle := replace(pg_get_functiondef(ziel), E'\r', '');
    continue when position(stellen[i][3] in quelle) > 0;
    if (length(quelle) - length(replace(quelle, stellen[i][2], ''))) <> length(stellen[i][2]) then
      raise exception '%: Stelle % nicht genau einmal gefunden', stellen[i][1], i;
    end if;
    execute replace(quelle, stellen[i][2], stellen[i][3]);
  end loop;
end;
$migration$;
