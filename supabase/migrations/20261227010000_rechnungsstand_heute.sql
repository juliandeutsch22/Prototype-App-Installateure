/*
  „ÜBERFÄLLIG“ ENTSTEHT BEIM LESEN (Durchsicht 23.11.2026, N-G-6, E-B7).

  WAS WAR: „Überfällig“ stand erst an der Rechnung, wenn jemand mit
  Schreibrecht die Rechnungsliste geöffnet hatte; die App schrieb das Wort
  dann nach. Bis dahin sagten Exporte und der Storno eines Scheins „Offen“.

  JETZT RECHNET, WER LIEST. In der App tut es `standHeute`
  (`shared/forderungen.ts`) für jede geladene Rechnung. Zwei Funktionen der
  Datenbank geben den Stand als Wort hinaus, ohne dass die App ihn noch
  rechnen könnte: `schein_verrechnung` und die Datenauskunft an einen Kunden.
  Für sie steht dieselbe Regel hier.

  ALLE ANDEREN LESESTELLEN DER DATENBANK (31 Funktionen, ein Teilindex)
  unterscheiden „Offen“ und „Überfällig“ nicht: sie fragen nach „Storniert“,
  nach „bezahlt“ oder nach allen drei offenen Ständen. Sie bleiben, wie sie
  sind — die Liste steht in
  `docs/durchsicht-2026-11-23/umsetzung/paket-24.md`.

  BESTAND WIRD NICHT UMGESCHRIEBEN. Eine ältere App-Fassung darf das Wort
  während der Auslieferung weiter schreiben (`app.ueberfaellig_nach_frist`
  prüft es wie bisher); gelesen wird es nicht mehr.
*/
create or replace function app.rechnungsstand_heute(i public.invoices)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when i.payment_status not in ('Offen', 'Überfällig') then i.payment_status
    when i.total_brutto - i.bezahlt_betrag > 0
     and app.mahnbar_ab(i, (now() at time zone 'Europe/Vienna')::date) < (now() at time zone 'Europe/Vienna')::date
      then 'Überfällig'
    else 'Offen'
  end
$$;

comment on function app.rechnungsstand_heute(public.invoices) is
  'E-B7: der Stand einer Rechnung, wie er heute gilt — „Überfällig“ aus Fälligkeit und Rest, nicht aus dem gespeicherten Wort. Dieselbe Regel wie `standHeute` in shared/forderungen.ts.';

-- Nur für Funktionen der Datenbank, die selbst prüfen, wer fragt.
revoke all on function app.rechnungsstand_heute(public.invoices) from public, anon, authenticated;

-- Gezielter Textersatz am Endstand. Fehlt eine Stelle, bricht die Migration ab; ist sie schon ersetzt, geschieht nichts.
do $migration$
declare
  stelle text[];
  quelle text;
begin
  foreach stelle slice 1 in array array[
    array[
      'public.schein_verrechnung(uuid)',
      '''zahlung'', i.payment_status)',
      '''zahlung'', app.rechnungsstand_heute(i))'],
    array[
      'public.person_auskunft(text, uuid, integer)',
      E'jsonb_agg(to_jsonb(r) || jsonb_build_object(\n                 ''positionen''',
      E'jsonb_agg(to_jsonb(r) || jsonb_build_object(\n                 ''payment_status'', app.rechnungsstand_heute(r),\n                 ''positionen''']] loop
    quelle := pg_get_functiondef(stelle[1]::regprocedure);
    if position('app.rechnungsstand_heute(' in quelle) = 0 then
      if position(stelle[2] in quelle) = 0 then
        raise exception '%: Stelle fehlt: %', stelle[1], stelle[2];
      end if;
      execute replace(quelle, stelle[2], stelle[3]);
    end if;
  end loop;
end;
$migration$;
