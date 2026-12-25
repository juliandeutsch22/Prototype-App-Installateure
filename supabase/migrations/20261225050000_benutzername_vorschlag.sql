-- EIN FREIER BENUTZERNAME ALS NÄCHSTER SCHRITT (Durchsicht 23.11.2026, S-8).
--
-- Eine Adresse und ein Benutzername gelten über alle Betriebe, weil der
-- Anmeldedienst jede Adresse nur einmal führt. Wechselt ein Monteur den
-- Betrieb, lässt sich seine Adresse beim neuen nicht anlegen; die Maske sagte
-- nur „bitte eine andere“. Jetzt schlägt `mitarbeiter-anlegen` einen freien
-- Benutzernamen vor.
--
-- Nur für den Dienst: im Browser wäre das ein Verzeichnis aller Anmeldenamen.
create or replace function public.benutzername_frei(p_kandidaten text[]) returns text
  language sql stable security definer
  set search_path = ''
as $$
  select k.name
    from unnest(p_kandidaten[1:120]) with ordinality as k(name, nr)
   where not exists (select 1 from auth.users u
                      where lower(u.email) = lower(k.name) || '@benutzer.senklot.invalid')
   order by k.nr
   limit 1
$$;

revoke all on function public.benutzername_frei(text[]) from public, anon, authenticated;
grant execute on function public.benutzername_frei(text[]) to service_role;
