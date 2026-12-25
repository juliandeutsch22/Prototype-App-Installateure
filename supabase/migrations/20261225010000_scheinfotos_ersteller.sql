-- DIE FOTODATEIEN FOLGEN DEM SCHEIN (Durchsicht 23.11.2026, S-7 und N-S-3).
--
-- Die Tabelle der Fotos verlangt, wer den Schein schreiben darf
-- (`app.schein_schreibt`: wer ihn erstellt hat, oder die Leitung). Der Eimer
-- fragte nur nach dem Betrieb: jedes Konto konnte über die Schnittstelle das
-- Bild eines fremden Entwurfs überschreiben oder löschen, und in den Ordner
-- jedes Scheins, auch eines unterschriebenen, eine Datei legen.
--
-- NACH DER UNTERSCHRIFT kommt nur noch an, was der Schein selbst verzeichnet.
-- „Gar nichts mehr“ wäre falsch: ohne Empfang hat jedes Foto seine eigene
-- Reihe (`fotoHochladen`), damit es die Unterschrift nicht aufhält — es kann
-- also NACH ihr ankommen. Abgewiesen hieße: der unterschriebene Schein
-- verweist samt Prüfsumme auf ein Bild, das es nie gab.
--
-- ES GIBT DEN SCHEIN NOCH NICHT: bleibt erlaubt. Die Fotos gehen hoch, bevor
-- er das erste Mal gespeichert ist. Das heißt auch: unter einer erfundenen
-- Kennung kann jedes Konto des Betriebs weiter eine Datei ablegen (benannte
-- Grenze) — sie gehört zu keinem Schein und erscheint nirgends.

/*
  SECURITY DEFINER aus demselben Grund wie `app.foto_schein_offen`: die
  Antwort soll nicht an der Leseregel des Scheins hängen. Sie gibt nur einen
  Wahrheitswert zurück; wer fragt, entscheidet `app.schein_schreibt` über die
  Anmeldung.
*/
create or replace function app.foto_schreibbar(objektname text, p_neu boolean) returns boolean
  language sql stable
  security definer
  set search_path = ''
as $$
  select coalesce((
    select coalesce(app.schein_schreibt(w.erstellt_von_uid), false)
       and (w.status in ('Entwurf', 'Verworfen')
            or (p_neu and exists (
                  select 1 from public.work_sheet_photos f
                   where f.work_sheet_id = w.id and f.pfad = objektname)))
      from public.work_sheets w
     where w.id = case
             when (storage.foldername(objektname))[3]
                  ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             then ((storage.foldername(objektname))[3])::uuid
           end
       and w.company_id = (storage.foldername(objektname))[2]), true)
$$;

revoke all on function app.foto_schreibbar(text, boolean) from public, anon;
grant execute on function app.foto_schreibbar(text, boolean) to authenticated, service_role;

drop policy if exists scheinfotos_anlegen on storage.objects;
create policy scheinfotos_anlegen on storage.objects for insert to authenticated
  with check (bucket_id = 'scheinfotos' and app.betriebsmitglied(app.foto_betrieb(name))
              and app.foto_schreibbar(name, true));

drop policy if exists scheinfotos_ersetzen on storage.objects;
create policy scheinfotos_ersetzen on storage.objects for update to authenticated
  using (bucket_id = 'scheinfotos' and app.betriebsmitglied(app.foto_betrieb(name))
         and app.foto_schreibbar(name, false))
  with check (bucket_id = 'scheinfotos' and app.betriebsmitglied(app.foto_betrieb(name))
              and app.foto_schreibbar(name, false));

drop policy if exists scheinfotos_loeschen on storage.objects;
create policy scheinfotos_loeschen on storage.objects for delete to authenticated
  using (bucket_id = 'scheinfotos' and app.betriebsmitglied(app.foto_betrieb(name))
         and app.foto_schreibbar(name, false));

-- Hat keinen Aufrufer mehr: die neue Funktion beantwortet beides.
drop function if exists app.foto_schein_offen(text);
