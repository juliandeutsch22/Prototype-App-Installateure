/*
  PASSWORT GEÄNDERT — DIE ANDEREN GERÄTE BEKOMMEN KEINE MELDUNGEN MEHR
  (Durchsicht 23.11.2026, Paket 5: S-2).

  „Passwort ändern“ und „Passwort vergessen“ beenden beim Anmeldedienst die
  anderen Sitzungen des Kontos, ließen aber deren Push-Anmeldungen stehen.
  Der typische Fall ist „Telefon verloren, ich ändere mein Passwort“: das
  abgemeldete Gerät zeigte weiter Nachrichten, Einsätze mit Kundennamen und
  Abwesenheiten am Sperrbildschirm. Es kann seine Marke auch nicht mehr
  selbst abmelden (seine Sitzung ist fort).

  `app.push_anmeldungen_entfernen` (K2) taugt dafür nicht: es leert ALLE
  Marken des Kontos — auch die des Geräts, an dem gerade geändert wird, und
  dann hinge „dieses Gerät bekommt weiter Meldungen“ allein am nächsten
  Abgleich. Diese Funktion behält die übergebene Marke (die des Geräts, auf
  dem geändert wird) und entfernt alle übrigen des eigenen Kontos. `null`
  oder eine Marke, die das Konto nicht hat, behält nichts.

  Prüfung wie `push_geraete_abmelden` (eigenes Konto, Sitzung lebt); nach dem
  Rücksetzlink gilt die Sitzung des Links. Geschrieben wird über denselben
  Riegel wie K2 (`app.plattform_sperrt`), damit der Supportzugang hier nicht
  im Weg steht.
*/

create or replace function public.push_andere_geraete_abmelden(p_behalten text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  ich uuid := (select auth.uid());
begin
  if ich is null or not app.sitzung_lebt() then
    raise exception 'Nicht angemeldet' using errcode = '42501';
  end if;
  perform set_config('app.plattform_sperrt', 'an', true);
  update public.user_prefs
     set push_tokens = case when nullif(p_behalten, '') is not null and p_behalten = any(push_tokens)
                            then array[p_behalten] else '{}'::text[] end,
         updated_at = now()
   where user_id = ich
     and push_tokens <> case when nullif(p_behalten, '') is not null and p_behalten = any(push_tokens)
                             then array[p_behalten] else '{}'::text[] end;
  perform set_config('app.plattform_sperrt', '', true);
end;
$function$;

revoke all on function public.push_andere_geraete_abmelden(text) from public, anon;
grant execute on function public.push_andere_geraete_abmelden(text) to authenticated;
