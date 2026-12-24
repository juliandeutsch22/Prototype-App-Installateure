-- Dezember 2026, G6: der Rest einer teilweise zugeordneten Bankbewegung.
--
-- WAS VORHER WAR: Wer von einem Eingang über 1.000 € nur 600 € zuordnet und
-- verbucht, sah die Bewegung danach — und bei jedem neuen Einlesen — nur noch
-- als „schon verbucht“. Dass 400 € keiner Rechnung zugeordnet sind, stand
-- nirgends mehr.
--
-- JETZT sagt die Abfrage dazu, was von der Bewegung keinem Eingang
-- entspricht. Skonto zählt nicht: er ist kein Geld auf dem Konto. Die Sperre
-- gegen doppeltes Verbuchen bleibt, wie sie ist; den Rest erfasst der Betrieb
-- bewusst von Hand.
--
-- VERTRÄGLICH MIT DER ALTEN APP: sie liest die ersten drei Spalten und
-- übergeht die neue. Ein anderer Rückgabetyp geht nur über Löschen und neu
-- Anlegen.

drop function if exists public.kontoauszug_schon_verbucht(text[]);

create function public.kontoauszug_schon_verbucht(p_kennungen text[])
  returns table (kennung text, verbucht_am timestamptz, verbucht_von_name text, rest numeric)
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select b.kennung, b.verbucht_am, b.verbucht_von_name,
         greatest(b.betrag - abs(coalesce((
           select sum(z.betrag) from public.zahlungseingaenge z
            where z.bank_buchung = b.id and z.art <> 'Skonto'), 0)), 0)
    from public.bank_buchungen b
   where b.company_id = app.betrieb()
     and app.betriebsmitglied(b.company_id)
     and app.hat_rolle(array['Buchhaltung', 'Geschäftsführung', 'Administrator'])
     and b.kennung = any(coalesce(p_kennungen, '{}'::text[]))
$$;

revoke all on function public.kontoauszug_schon_verbucht(text[]) from public, anon;
grant execute on function public.kontoauszug_schon_verbucht(text[]) to authenticated;
