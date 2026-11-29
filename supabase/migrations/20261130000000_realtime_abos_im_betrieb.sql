-- Echtzeit-Abos nur auf den eigenen Betrieb (Verdacht S-4, Durchsicht 23.11.2026).
--
-- DER BEFUND, AM STAPEL NACHGESTELLT (tests/supabase/realtimeLoeschung.test.ts):
-- Ein Konto des Betriebs B, das eine Tabelle des Betriebs ohne Filter
-- abonniert, bekommt jede LÖSCHUNG aus Betrieb A geliefert — Tabelle,
-- Zeitpunkt und Primärschlüssel. Für Einfügen und Ändern prüft Realtime den
-- Zeilenschutz je Abonnent; für eine gelöschte Zeile kann es das nicht, weil
-- es die Zeile nicht mehr gibt (so beschreibt es Supabase selbst). Dasselbe
-- gilt für ein Abo mit dem Filter `company_id=eq.<fremder Betrieb>`: der
-- Filter passt auf die alte Zeile (`REPLICA IDENTITY FULL`), der Zeilenschutz
-- greift nicht.
--
-- WARUM AN DER TÜR UND NICHT AM KANAL. Die App filtert jedes ihrer Abos schon
-- heute auf den eigenen Betrieb (`company_id=eq.…`) oder das eigene Konto
-- (`user_id=eq.…`), alle über `kanalHalten` (src/lib/db/pg/kern.ts). Durch
-- die App gab es den Fehler also nie — wohl aber für jeden, der mit seinem
-- Anmeldetoken an ihr vorbei ein Abo öffnet. Deshalb prüft die Datenbank beim
-- Anlegen eines Abos (Realtime schreibt dafür eine Zeile in
-- `realtime.subscription`), ob es so gefiltert ist, wie die App filtert;
-- sonst nimmt sie es nicht an. Ein Umbau auf „Broadcast aus der Datenbank“
-- hätte das Problem nur verschoben: dort prüft niemand mehr den Zeilenschutz
-- je Abonnent, und der Monteur bekäme die Rechnungen geliefert.
--
-- ERLAUBT IST:
--   - ein Filter `company_id = eq.<eigener Betrieb>` — eigener Betrieb aus
--     dem Token, oder im Supportzugang der Betrieb des laufenden Einblicks
--     (`app.supportbetrieb()`, wie überall im Lesen);
--   - ein Filter `user_id = eq.<eigene Kennung>`;
--   - jedes Abo des Dienstschlüssels (Server, Prüfungen);
--   - Abos außerhalb des Schemas `public` (dort liegen keine Tabellen des
--     Betriebs; Realtime selbst nutzt eigene Schemata).
-- Ein Filter mit `negate` zählt nicht: „nicht gleich“ ist kein Betriebsfilter.
--
-- WAS GLEICH BLEIBT: jedes Abo der App (alle elf in abonnements.test.ts),
-- Zeilenschutz für Einfügen und Ändern wie bisher, der Supportzugang hört den
-- Betrieb, den er gerade einsieht.

create or replace function app.realtime_abo_pruefen()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Die Ansprüche, unter denen die Verbindung gerade läuft, merken: die
  -- Prüfung setzt die des Abonnenten nur für sich und stellt danach zurück.
  vorher text := current_setting('request.jwt.claims', true);
  schema_name text;
  betrieb text;
  support text;
  konto text;
  f realtime.user_defined_filter;
  erlaubt boolean := false;
begin
  select n.nspname into schema_name
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where c.oid = new.entity;
  if schema_name is distinct from 'public' then
    return new;
  end if;
  if coalesce(new.claims ->> 'role', '') = 'service_role' then
    return new;
  end if;

  /*
    DIESELBEN FUNKTIONEN WIE IM LESEN. `app.betrieb()` und
    `app.supportbetrieb()` lesen die Ansprüche aus `request.jwt.claims`;
    Realtime selbst setzt sie ebenso, wenn es den Zeilenschutz prüft
    (`realtime.apply_rls`). Eine eigene Fassung der Regel „welcher Betrieb
    gilt für dieses Konto“ wäre eine zweite, die auseinanderlaufen könnte.
  */
  perform pg_catalog.set_config('request.jwt.claims', new.claims::text, true);
  betrieb := app.betrieb();
  support := app.supportbetrieb();
  konto := nullif(new.claims ->> 'sub', '');
  perform pg_catalog.set_config('request.jwt.claims', coalesce(vorher, ''), true);

  foreach f in array coalesce(new.filters, '{}'::realtime.user_defined_filter[]) loop
    if coalesce(f.negate, false) is false and f.op = 'eq' then
      if f.column_name = 'company_id' and f.value is not null
         and (f.value = betrieb or f.value = support) then
        erlaubt := true;
      elsif f.column_name = 'user_id' and f.value is not null and f.value = konto then
        erlaubt := true;
      end if;
    end if;
  end loop;

  if not erlaubt then
    raise exception 'Echtzeit-Abo nur auf den eigenen Betrieb oder das eigene Konto (Filter company_id oder user_id).'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function app.realtime_abo_pruefen() from public, anon, authenticated;

drop trigger if exists realtime_abo_im_betrieb on realtime.subscription;
create trigger realtime_abo_im_betrieb
  before insert or update on realtime.subscription
  for each row execute function app.realtime_abo_pruefen();
