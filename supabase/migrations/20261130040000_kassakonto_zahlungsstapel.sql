-- ===========================================================================
-- KASSAKONTO IM ZAHLUNGSSTAPEL (Durchsicht 23.11.2026, G-4; Kanzleirecherche
-- K-1 a, entschieden am 29.11.2026)
-- ===========================================================================
--
-- BEFUND. Der BMD-Zahlungsstapel buchte jede Zahlung außer Skonto,
-- Mahnkosten und Umbuchung „Bank an Debitoren“ — auch Bar, Karte und
-- „Sonstiges“ (Scheck, Gegenverrechnung). 180 € bar beim Kunden kassiert
-- standen als Bankbewegung im Stapel, die es nie gab; auffallen konnte das
-- erst beim Abstimmen des Bankkontos.
--
-- 1. Drei neue Kontozwecke, je Betrieb wie die übrigen Konten des
--    Kontenrahmens: `kassa` (Barzahlungen), `karte` (Verrechnungskonto für
--    Kartenzahlungen — bis zur Auszahlung des Anbieters eine Forderung gegen
--    ihn, kein Bankgeld) und `zahlung_sonstige` (Verrechnungskonto für Scheck
--    und Gegenverrechnung). Kein Steuersatz: die bestehende Regel
--    `buchungskonten_satz_nur_bei_erloes` sagt für jeden anderen Zweck
--    `ust_satz is null` und gilt damit auch für diese.
--
-- 2. `zahlungseingaenge.geldweg`: nur beim Eingang „Mahnkosten“, wie das Geld
--    gekommen ist. Dessen Art ist schon „Mahnkosten“; ohne den Geldweg ginge
--    ein bar mitbezahlter Anteil an Mahnspesen und Zinsen weiter auf die
--    Bank. Bestehende Zeilen bleiben ohne Geldweg (nichts wird
--    umgeschrieben) und gelten wie bisher als Überweisung — ebenso die
--    Mahnkosten aus dem Kontoauszug (`kontoauszug_verbuchen`), die ja über
--    die Bank kamen. Eine ältere App-Fassung schreibt keinen Geldweg; ihre
--    Eingänge buchen wie bisher.
--
-- Was fehlt, entscheidet der Export: kommt eine Zahlungsart im Zeitraum vor,
-- deren Konto nicht hinterlegt ist, entsteht keine Datei, und die Meldung
-- nennt das Konto. Ein Betrieb ohne die neuen Konten, der nur Überweisungen
-- hat, exportiert wie bisher.

-- ---------------------------------------------------------------------------
-- 1. Kontenrahmen: Geldkonten für Bar, Karte und „Sonstiges“
-- ---------------------------------------------------------------------------

alter table public.buchungskonten drop constraint if exists buchungskonten_zweck_check;
alter table public.buchungskonten add constraint buchungskonten_zweck_check
  check (zweck in ('erloes', 'reverse_charge', 'anzahlung', 'anzahlung_rc',
                   'debitoren', 'bank', 'skonto', 'mahnkosten',
                   'kassa', 'karte', 'zahlung_sonstige'));

-- ---------------------------------------------------------------------------
-- 2. Der Geldweg eines Eingangs „Mahnkosten“
-- ---------------------------------------------------------------------------

alter table public.zahlungseingaenge add column if not exists geldweg text;

comment on column public.zahlungseingaenge.geldweg is
  'Nur bei art = ''Mahnkosten'': wie das Geld gekommen ist (Überweisung, Bar, Karte, Sonstiges). '
  'Leer = Überweisung (Altbestand, Kontoauszug). Bestimmt das Geldkonto im BMD-Zahlungsstapel.';

alter table public.zahlungseingaenge drop constraint if exists zahlungseingaenge_geldweg_check;
alter table public.zahlungseingaenge add constraint zahlungseingaenge_geldweg_check
  check (geldweg is null
         or (art = 'Mahnkosten' and geldweg in ('Überweisung', 'Bar', 'Karte', 'Sonstiges')));
