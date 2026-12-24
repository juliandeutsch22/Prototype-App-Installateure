-- DIE PASSWORTHILFE ZÄHLT JE BETRIEB (Durchsicht 23.11.2026, Grenze 51).
--
-- Höchstens 200 Bitten je Stunde — über alle Betriebe zusammen. Wer an einem
-- Vormittag 200 Konten irgendeines Betriebs durchprobiert, nahm damit allen
-- anderen die Hilfe, und niemand erfuhr davon: die Antwort ist immer dieselbe.
--
-- Unverändert: die Antwort verrät nichts, je Konto eine offene Bitte, nach
-- einer erledigten zehn Minuten Ruhe.
create index if not exists passwort_anfragen_zeit on public.passwort_anfragen (angefragt_am);

create or replace function public.passwort_hilfe_anfragen(p_anmeldung text)
  returns void
  language plpgsql security definer
  set search_path = ''
as $$
declare
  adresse text := lower(btrim(coalesce(p_anmeldung, '')));
  konto public.users;
begin
  -- Nur Benutzernamen-Konten; die Endung ist dieselbe wie in `shared/benutzername.ts`.
  if length(adresse) > 200 or adresse not like '%@benutzer.senklot.invalid' then
    return;
  end if;
  -- Der ganze Dienst: ein Deckel gegen Fluten, weit über jedem echten Bedarf.
  if (select count(*) from public.passwort_anfragen a
       where a.angefragt_am > now() - interval '1 hour') >= 5000 then
    return;
  end if;

  select u.* into konto
    from auth.users a join public.users u on u.id = a.id
   where lower(a.email) = adresse;
  if konto.id is null or not konto.active or app.betrieb_ruht(konto.company_id) then
    return;
  end if;
  -- Je Betrieb: wer einen überhäuft, nimmt den anderen nicht die Hilfe weg.
  if (select count(*) from public.passwort_anfragen a
       where a.company_id = konto.company_id and a.angefragt_am > now() - interval '1 hour') >= 200 then
    return;
  end if;
  if exists (select 1 from public.passwort_anfragen a
              where a.user_id = konto.id
                and (a.erledigt_am is null or a.erledigt_am > now() - interval '10 minutes')) then
    return;
  end if;

  insert into public.passwort_anfragen (company_id, user_id) values (konto.company_id, konto.id)
  on conflict do nothing;
end;
$$;
revoke all on function public.passwort_hilfe_anfragen(text) from public;
grant execute on function public.passwort_hilfe_anfragen(text) to anon, authenticated;
