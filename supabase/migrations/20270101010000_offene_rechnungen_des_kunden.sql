/*
  ALLE OFFENEN RECHNUNGEN EINES KUNDEN (Durchsicht 23.11.2026, D2-C4, D2-I2).

  WAS WAR. Die Kundenakte nennt zuoberst, was beim Kunden offen ist. Sie las
  das aus den jüngsten 500 Rechnungen (`rechnungen_des_kunden`). Bei einer
  Hausverwaltung mit mehr Rechnungen fehlte eine unbezahlte aus dem Vorjahr:
  in der Summe und in der Liste, ohne dass die Akte es sagte.

  WAS JETZT GILT. Ist die Grenze erreicht, holt die Akte zusätzlich ALLE
  Rechnungen, auf die noch Geld kommt oder von denen Geld zurückgeht. Damit
  stimmt die Summe bei jeder Zahl von Rechnungen.

  WARUM ZEILEN UND KEINE SUMME. Was von einer Rechnung offen und was davon
  überfällig ist (Teilzahlung, Rechnungskorrektur, Rücklass mit eigener
  Fälligkeit), steht an einer Stelle: `shared/forderungen.ts`. Eine Summe aus
  SQL wäre eine zweite Fassung, die von der Zeile darunter abweichen könnte.
  Die Datenbank wählt deshalb nur aus, und sie tut es ohne Grenze.

  WARUM MIT DEN RECHTEN DES AUFRUFERS: wie `rechnungen_des_kunden`
  (20261116043500) — wer welche Rechnung lesen darf, sagt allein die Regel
  `invoices_lesen`. `anon` darf nicht ausführen. Lesend (`stable`), steht in
  `LESENDE_FUNKTIONEN`. Der Aufrufer blättert (`rpcAlle`), deshalb die
  eindeutige Ordnung.
*/
create or replace function public.rechnungen_des_kunden_offen(p_kunde uuid)
  returns setof public.invoices
  language sql
  stable
  set search_path = ''
as $$
  select i.*
    from public.invoices i
   where (i.customer_id = p_kunde
          or i.project_id in (select p.id from public.projects p where p.customer_id = p_kunde))
     and (i.payment_status in ('Offen', 'Überfällig', 'Teilbezahlt')
          -- Guthaben: der Kunde hat mehr bezahlt, als die Rechnung (noch) fordert.
          or i.bezahlt_betrag - i.korrektur_brutto
             > case when i.payment_status = 'Storniert' then 0 else i.total_brutto - i.korrektur_brutto end)
   order by i.invoice_date desc, i.id
$$;

revoke all on function public.rechnungen_des_kunden_offen(uuid) from public, anon;
grant execute on function public.rechnungen_des_kunden_offen(uuid) to authenticated;
