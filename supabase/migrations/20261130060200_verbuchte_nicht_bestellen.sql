/*
  M-14 (Durchsicht 23.11.2026, Paket 6): EINE VERBUCHTE ANFORDERUNG KOMMT
  NICHT AUF DIE EINKAUFSLISTE.

  „Auf ‚Offen‘ setzen“ ist für eine schon abgeholte Zeile erlaubt — mit
  Absicht, der Bestand bleibt abgezogen (`anforderung_status_setzen`). Danach
  ließ sich dieselbe Zeile mit „Nicht auf Lager“ auf die Einkaufsliste
  setzen: die Ware wurde ein zweites Mal bestellt, und „Geliefert“ wie
  „Stornieren“ übersprangen die verbuchte Zeile — sie hing unter „Bestellt —
  noch nicht da“.

  Die App schreibt „Nicht auf Lager“ ab jetzt nur für unverbuchte Zeilen.
  Dieser Auslöser hält dasselbe für eine noch geladene ältere App fest, die
  das Update ohne diese Bedingung schickt. Nur der Wechsel AUF „einkauf“ ist
  gesperrt; was eine verbuchte Zeile sonst darf (Zurücksetzen, „Abgeholt“
  ohne zweiten Abzug), bleibt.
*/
create or replace function app.verbucht_nicht_bestellen()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  if old.processed
     and new.beschaffung = 'einkauf'
     and old.beschaffung is distinct from 'einkauf' then
    raise exception 'Diese Anforderung ist schon abgeholt und verbucht — sie kommt nicht mehr auf die Einkaufsliste. Fehlt die Ware noch, bitte neu anfordern.'
      using errcode = '23514';
  end if;
  return new;
end;
$function$;
revoke all on function app.verbucht_nicht_bestellen() from public, anon;

drop trigger if exists material_orders_verbucht_nicht_bestellen on public.material_orders;
create trigger material_orders_verbucht_nicht_bestellen
  before update of beschaffung on public.material_orders
  for each row execute function app.verbucht_nicht_bestellen();
