/*
  „BIS WANN“ AN DER ANFORDERUNG (Durchsicht 23.11.2026, Paket 14, D1-C3).

  „Ich brauche drei Artikel für morgen“ ließ sich nur in die Notiz schreiben.
  Das Lager konnte danach weder schauen noch bestellen, ohne jede Notiz zu
  lesen. Jetzt ein eigenes, freiwilliges Datum: der Monteur trägt es im Korb
  ein, das Büro sieht es in „Anforderungen“ und auf der Einkaufsliste.

  FREIWILLIG und ohne Vorgabe: eine ältere App-Fassung legt weiter ohne das
  Feld an, bestehende Zeilen bleiben leer. Wer eine Anforderung ändern darf,
  entscheidet wie bisher `app.anforderung_besitzer_offen`.

  EINE GETEILTE ANFORDERUNG BEHÄLT IHR DATUM in beiden Teilen — Textersatz am
  Endstand von `app.anforderung_abspalten` (wie die Einheit, M-10).
*/
alter table public.material_orders add column if not exists gebraucht_bis date;
comment on column public.material_orders.gebraucht_bis is
  'Bis wann das Material gebraucht wird — freiwillig, vom Besteller im Korb (D1-C3).';

do $migration$
declare
  quelle text := pg_get_functiondef('app.anforderung_abspalten(uuid, numeric)'::regprocedure);
begin
  -- Schon ersetzt: nichts zu tun (wiederholbar).
  if position('gebraucht_bis' in quelle) > 0 then
    return;
  end if;
  if position('bestellt_am, geliefert_am, liefertermin,' in quelle) = 0
     or position('a.bestellt_am, a.geliefert_am, a.liefertermin,' in quelle) = 0 then
    raise exception 'app.anforderung_abspalten: Stelle des Liefertermins fehlt';
  end if;
  quelle := replace(quelle, 'a.bestellt_am, a.geliefert_am, a.liefertermin,', 'a.bestellt_am, a.geliefert_am, a.liefertermin, a.gebraucht_bis,');
  quelle := replace(quelle, 'supplier_id, bestellt_am, geliefert_am, liefertermin,', 'supplier_id, bestellt_am, geliefert_am, liefertermin, gebraucht_bis,');
  execute quelle;
end;
$migration$;
