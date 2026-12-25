/*
  „ANGEBOTE SCHREIBEN“ — EIN ZUSATZRECHT JE PERSON (A-13, Entscheidung E-A13,
  Paket 22).

  Angebote schrieb nur die Führung. In vielen Betrieben tippt sie das Büro:
  dort blieb nur, der Verwaltung die Projektleitung zu geben — samt
  Baustellen, Einsatzplan und Annahme. Wie bei „Kunden pflegen“ entscheidet
  jetzt die Geschäftsführung je Person, für Verwaltung und Buchhaltung.

  WAS DAZUGEHÖRT: Angebote lesen, Nummer ziehen, Entwurf anlegen und ändern,
  neue Fassung, versenden (auch per Mail), als abgelehnt vermerken, verwerfen
  und wiederherstellen, aus dem Auftragseingang übernehmen.

  WAS BEI DER FÜHRUNG BLEIBT, jeweils hier geprüft und nicht nur in der App:
  - ANNEHMEN und ZURÜCKNEHMEN: beides bucht Budget auf eine Baustelle. Die
    Funktionen fragen weiter nach der Führung, und die Schreibregel unten lässt
    „Angenommen“ auch auf direktem Weg nicht zu.
  - DER ANNAHME-LINK: mit ihm bietet der Betrieb den Vertragsschluss an.
    Erzeugen und zurückziehen bleiben; ebenso das Mitschicken per Mail und
    „Zurück in den Entwurf“, solange ein Link offen ist — das zöge ihn zurück.
  - ENDGÜLTIG LÖSCHEN aus dem Papierkorb.

  In der Tabelle und nicht im Token, aus demselben Grund wie bei
  `kunden_pflegen` (20260924200000): entzogen wirkt sofort.

  GLEICH BLEIBT: ohne den Haken alles. Die Regeln der Führung sind nicht
  angefasst, der Haken wirkt weder bei Monteuren noch beim Support.
*/

alter table public.users
  add column if not exists angebote_schreiben boolean not null default false;

comment on column public.users.angebote_schreiben is
  'Darf Angebote lesen, schreiben und versenden — nicht annehmen, zurücknehmen '
  'oder zur Annahme verlinken. Wirkt für Verwaltung und Buchhaltung; die '
  'Führung darf es ohnehin, Monteure nie.';

/*
  Nur das Zusatzrecht, ohne die Führung (wie `app.darf_rechnungen_lesen`): so
  steht an jeder Stelle beides da, und wo die Führung den Support mitmeint,
  kommt er nicht unbemerkt über diesen Weg dazu.
*/
create or replace function app.darf_angebote_schreiben() returns boolean
  language sql stable
  security definer
  set search_path = ''
as $$
  select app.hat_rolle(array['Verwaltung', 'Buchhaltung'])
     and exists (
       select 1 from public.users u
        where u.id = auth.uid()
          and u.angebote_schreiben
          and u.active)
$$;

revoke all on function app.darf_angebote_schreiben() from public, anon;
grant execute on function app.darf_angebote_schreiben() to authenticated;

-- ── Lesen ────────────────────────────────────────────────────────────────
alter policy quotes_lesen on public.quotes using (
  (company_id = (select app.lesebetrieb()) or company_id = (select app.supportbetrieb()))
  and ((select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze()) or (select app.darf_angebote_schreiben())));

alter policy quote_lines_lesen on public.quote_lines using (
  (company_id = (select app.lesebetrieb()) or company_id = (select app.supportbetrieb()))
  and ((select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze()) or (select app.darf_angebote_schreiben())));

-- Wer das Angebot liest, liest seine Links: sonst wüsste er nicht, ob der Kunde schon geöffnet hat.
alter policy angebot_links_lesen on public.angebot_links using (
  company_id = (select app.lesebetrieb())
  and ((select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze()) or (select app.darf_angebote_schreiben())));

alter policy annahme_agb_dateien_lesen on public.annahme_agb_dateien using (
  company_id = (select app.lesebetrieb())
  and ((select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze()) or (select app.darf_angebote_schreiben())));

-- Rechnungen und Mahnungen im Protokoll bleiben, wo sie sind.
alter policy beleg_versand_lesen on public.beleg_versand using (
  (company_id = (select app.lesebetrieb())
   and case
     when art in ('rechnung', 'mahnung') then (select app.ist_buch_oder_spitze())
     when art in ('angebot', 'annahme', 'widerruf') then
       (select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze()) or (select app.darf_angebote_schreiben())
     else false
   end)
  or company_id = (select app.supportbetrieb()));

-- ── Schreiben ────────────────────────────────────────────────────────────
/*
  EIGENE REGELN NEBEN DENEN DER FÜHRUNG. `using` nennt keinen Stand: eine
  Zeile, die die Regel nicht findet, meldete null geänderte Zeilen und damit
  Erfolg. So fragt erst `with check` — und weist mit Fehler ab.
*/
drop policy if exists quotes_anlegen_mit_recht on public.quotes;
create policy quotes_anlegen_mit_recht on public.quotes for insert
  with check (company_id = (select app.lesebetrieb())
              and (select app.darf_angebote_schreiben())
              and status = 'Entwurf');

drop policy if exists quotes_aendern_mit_recht on public.quotes;
create policy quotes_aendern_mit_recht on public.quotes for update
  using (company_id = (select app.lesebetrieb()) and (select app.darf_angebote_schreiben()))
  with check (company_id = (select app.lesebetrieb())
              and (select app.darf_angebote_schreiben())
              and status in ('Entwurf', 'Versendet', 'Abgelehnt', 'Verworfen'));

-- Positionen nur am Entwurf: was beim Kunden liegt, ändert sich nicht mehr.
drop policy if exists quote_lines_schreiben_mit_recht on public.quote_lines;
create policy quote_lines_schreiben_mit_recht on public.quote_lines for all
  using (company_id = (select app.lesebetrieb())
         and (select app.darf_angebote_schreiben())
         and exists (select 1 from public.quotes q
                      where q.id = quote_lines.quote_id and q.company_id = quote_lines.company_id and q.status = 'Entwurf'))
  with check (company_id = (select app.lesebetrieb())
              and (select app.darf_angebote_schreiben())
              and exists (select 1 from public.quotes q
                           where q.id = quote_lines.quote_id and q.company_id = quote_lines.company_id and q.status = 'Entwurf'));

-- ── Funktionen: gezielter Textersatz am Endstand ─────────────────────────
-- Fehlt eine Stelle, bricht die Migration ab; ist sie schon ersetzt, geschieht nichts.
do $migration$
declare
  stelle record;
  quelle text;
begin
  for stelle in
    select * from (values
      -- Angebotsnummer
      ('public.naechste_nummer(text, integer, integer, integer)',
       $a$if p_art = 'quotes' and not (app.ist_fuehrung() or app.ist_buch_oder_spitze()) then$a$,
       $n$if p_art = 'quotes' and not (app.ist_fuehrung() or app.ist_buch_oder_spitze() or app.darf_angebote_schreiben()) then$n$),
      -- Eingang → Angebot
      ('public.eingang_zu_angebot(uuid)',
       $a$  if app.hat_rolle(array['Projektleiter', 'Geschäftsführung', 'Administrator']) is not true then
    raise exception 'Einen Eingang übernimmt nur die Führung — wie ein neues Angebot' using errcode = '42501';$a$,
       $n$  if (app.hat_rolle(array['Projektleiter', 'Geschäftsführung', 'Administrator']) or app.darf_angebote_schreiben()) is not true then
    raise exception 'Einen Eingang übernimmt nur die Führung — wie ein neues Angebot — oder wer das Recht „Angebote schreiben“ hat' using errcode = '42501';$n$),
      -- Per Mail, ohne Annahme-Link
      ('public.beleg_versand_vorbereiten(text, uuid, text[], boolean, text, integer, text, boolean)',
       $a$    if not app.hat_rolle(array['Projektleiter', 'Geschäftsführung', 'Administrator']) then
      raise exception 'Angebote per Mail sendet die Führung.' using errcode = '42501';
    end if;$a$,
       $n$    if not app.hat_rolle(array['Projektleiter', 'Geschäftsführung', 'Administrator']) then
      if app.darf_angebote_schreiben() is not true then
        raise exception 'Angebote per Mail sendet die Führung oder wer das Recht „Angebote schreiben“ hat.' using errcode = '42501';
      end if;
      if coalesce(p_mit_link, false) then
        raise exception 'Den Annahme-Link verschickt die Führung.' using errcode = '42501';
      end if;
    end if;$n$),
      -- Stand der Links lesen
      ('public.angebot_links_stand(uuid)',
       $a$if not ((select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze())) then$a$,
       $n$if not ((select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze()) or (select app.darf_angebote_schreiben())) then$n$),
      -- „Zurück in den Entwurf“ zieht offene Links zurück
      ('app.angebot_versand_pruefen()',
       $a$    update public.angebot_links a
       set widerrufen_am = now(), widerrufen_von_uid = auth.uid(),$a$,
       $n$    -- A-13: mit „Angebote schreiben“ allein nicht, solange ein Link offen ist — ihn zieht die Führung zurück.
    if not coalesce(app.ist_fuehrung(), false) and app.darf_angebote_schreiben()
       and exists (select 1 from public.angebot_links a
                    where a.quote_id = new.id
                      and a.widerrufen_am is null and a.angenommen_am is null and a.abgelehnt_am is null) then
      raise exception 'Zu Angebot % gibt es einen offenen Annahme-Link — zurück in den Entwurf nimmt es die Führung.', old.quote_number
        using errcode = '42501';
    end if;
    update public.angebot_links a
       set widerrufen_am = now(), widerrufen_von_uid = auth.uid(),$n$)
    ) as s(ziel, alt, neu)
  loop
    quelle := replace(pg_get_functiondef(stelle.ziel::regprocedure), E'\r', '');
    if position('app.darf_angebote_schreiben()' in quelle) > 0 then
      continue;
    end if;
    if position(stelle.alt in quelle) = 0 then
      raise exception '%: Endstand anders als erwartet', stelle.ziel;
    end if;
    execute replace(quelle, stelle.alt, stelle.neu);
  end loop;
end;
$migration$;
