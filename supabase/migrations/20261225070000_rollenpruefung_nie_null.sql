-- EINE ROLLENPRÜFUNG SAGT JA ODER NEIN, NIE NICHTS (Durchsicht 23.11.2026, N-S-4).
--
-- `app.hat_rolle` antwortete einem Konto ohne Rolle — das gibt es nur bei der
-- Plattform — mit NULL. `if … and not app.hat_rolle(…) then raise` lässt NULL
-- durch: rund siebzig Funktionen hielten den Support deshalb nicht selbst auf,
-- sondern verliessen sich auf den Auslöser der Tabelle. Mit „mitarbeiten“ hält
-- auch der nicht: der Support konnte jemanden zum Administrator machen. Ein
-- solcher Administrator bliebe, wenn der eine Tag längst um ist.
--
-- AN DER WURZEL statt an siebzig Stellen; `ist_fuehrung`, `ist_spitze` und
-- `ist_buch_oder_spitze` bauen darauf auf. Für Konten eines Betriebs ändert
-- sich nichts: sie haben immer eine Rolle, die Antwort war nie NULL.
create or replace function app.hat_rolle(rollen text[])
  returns boolean
  language sql stable
  set search_path = ''
as $$
  select coalesce(app.angemeldet() and app.rolle() = any(rollen), false)
$$;

-- Was „Mitarbeiten“ zusagt, bleibt: „fast alles, was ein Administrator ändern
-- kann“. Module und Genehmigende stellt der Support weiter ein — bisher nur,
-- weil NULL durchging, jetzt ausdrücklich. Die Aufbewahrung der Nachrichten
-- löscht Inhalte und weist ihn in `nachrichten_aufbewahrung_setzen` längst ab.
create or replace function app.firmeneinstellungen_geschuetzt()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if app.ist_dienst() then return new; end if;
  if new.modules is distinct from old.modules
     and not (app.hat_rolle(array['Administrator']) or app.support_arbeitet()) then
    raise exception 'Module schaltet nur die Administration' using errcode = '42501';
  end if;
  if new.vacation_approvers is distinct from old.vacation_approvers
     and not app.ist_spitze() then
    raise exception 'Die Genehmigenden legt nur die Geschäftsführung fest'
      using errcode = '42501';
  end if;
  if new.nachrichten_aufbewahrung_monate is distinct from old.nachrichten_aufbewahrung_monate
     and not app.hat_rolle(array['Geschäftsführung', 'Administrator']) then
    raise exception 'Die Aufbewahrung der Nachrichten legt die Geschäftsführung fest'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Die Rolle Administrator vergibt und nimmt der Support nicht mehr. Stammdaten
-- eines Administrators (Telefon, Sollstunden) ändert er weiter wie bisher.
create or replace function app.adminrolle_geschuetzt()
  returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if app.ist_dienst() or app.ist_anmeldedienst() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    if old.role = 'Administrator' and not app.hat_rolle(array['Administrator']) then
      raise exception 'Einen Administrator entfernt nur ein Administrator'
        using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and new.role is not distinct from old.role and app.support_arbeitet() then
    return new;
  end if;
  if (new.role = 'Administrator' or (tg_op = 'UPDATE' and old.role = 'Administrator'))
     and not app.hat_rolle(array['Administrator']) then
    raise exception 'Die Rolle Administrator vergibt und ändert nur ein Administrator'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
