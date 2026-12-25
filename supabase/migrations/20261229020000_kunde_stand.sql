-- Kunde speichern mit dem Stand, auf dem die Eingabe beruht (Durchsicht
-- 23.11.2026, A-2; Entscheidung E-F14).
--
-- Die Kundenakte schrieb alles zurück, was beim Öffnen dastand; hatte
-- inzwischen jemand anderer die Telefonnummer berichtigt, war das weg. Die App
-- schickt jetzt nur die geänderten Angaben und den gesehenen Stand. Weicht
-- der gespeicherte ab, wird nichts geschrieben: SL409, derselbe Code wie beim
-- Angebot (20261224019000) und beim Einsatz — die App fragt nach.
--
-- DER STAND STEHT IN p_rest ALS „updated_at“ und nicht als eigener Parameter:
-- das Feld hat die Funktion immer übergangen. So nimmt auch eine Datenbank
-- ohne diese Migration den neuen Aufruf, und eine ältere App, die keinen
-- Stand schickt, speichert wie bisher.
--
-- Gezielter Textersatz am Endstand (20261227050000). Fehlt eine Stelle, bricht
-- die Migration ab; ist sie schon ersetzt, geschieht nichts.
do $migration$
declare
  ziel constant regprocedure := 'public.kunde_umbenennen(uuid, text, jsonb)';
  quelle text := replace(pg_get_functiondef(ziel), E'\r', '');
  anmeldung constant text := E'  betrieb text;\nbegin';
  gefunden constant text := E'    raise exception ''Kunde nicht gefunden'' using errcode = ''42501'';\n  end if;\n';
begin
  if position('NEU: DER STAND' in quelle) > 0 then
    return;
  end if;
  if position(anmeldung in quelle) = 0 or position(gefunden in quelle) = 0 then
    raise exception 'kunde_umbenennen: Endstand anders als erwartet';
  end if;
  quelle := replace(quelle, anmeldung, E'  betrieb text;\n  stand timestamptz;\nbegin');
  quelle := replace(quelle, gefunden, gefunden || $neu$
  /*
    NEU: DER STAND. Mit Sperre gelesen, damit zwei gleichzeitige Speichern
    nicht beide denselben Stand sehen. Trifft das Lesen keine Zeile, fehlt das
    Recht zum Ändern — das meldet das Ändern unten wie bisher. Auf
    Millisekunden verglichen, genauer führt die App Zeitpunkte nicht.
  */
  if rest ->> 'updated_at' is not null then
    select c.updated_at into stand from public.customers c where c.id = p_kunde for update;
    if found and date_trunc('milliseconds', stand)
         is distinct from date_trunc('milliseconds', (rest ->> 'updated_at')::timestamptz) then
      raise exception 'Der Kunde wurde inzwischen anderswo geändert.' using errcode = 'SL409';
    end if;
  end if;
$neu$);
  execute quelle;
end;
$migration$;
