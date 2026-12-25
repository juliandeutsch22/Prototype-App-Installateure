/*
  WIE VIELE RECHNUNGEN EIN KUNDE HAT (Durchsicht 23.11.2026, L-3).

  WAS WAR. Die Kundenakte lädt die jüngsten 500 Rechnungen und dazu alle
  offenen. Ab 500 stand keine Zahl mehr im Kartenkopf, und die Akte sagte
  nicht, wie viele ältere fehlen.

  WAS JETZT GILT. An der Grenze fragt die Akte die Zahl eigens ab. Aus der
  geladenen Liste lässt sie sich nicht bestimmen: das `limit` in
  `rechnungen_des_kunden` deckelt auch eine Zählung über PostgREST.

  WARUM MIT DEN RECHTEN DES AUFRUFERS: wie `rechnungen_des_kunden`
  (20261116043500) — wer welche Rechnung lesen darf, sagt allein die Regel
  `invoices_lesen`; die Zahl zählt genau das, was dieselbe Person auch
  auflisten könnte. `anon` darf nicht ausführen. Lesend (`stable`), steht in
  `LESENDE_FUNKTIONEN`.
*/
create or replace function public.rechnungen_des_kunden_zahl(p_kunde uuid)
  returns integer
  language sql
  stable
  set search_path = ''
as $$
  select count(*)::integer
    from public.invoices i
   where i.customer_id = p_kunde
      or i.project_id in (select p.id from public.projects p where p.customer_id = p_kunde)
$$;

revoke all on function public.rechnungen_des_kunden_zahl(uuid) from public, anon;
grant execute on function public.rechnungen_des_kunden_zahl(uuid) to authenticated;
