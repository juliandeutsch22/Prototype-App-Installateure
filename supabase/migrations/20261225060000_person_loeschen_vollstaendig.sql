-- DER BERICHT NACH „PERSON LÖSCHEN“ IST VOLLSTÄNDIG (Durchsicht 23.11.2026, S-12).
--
-- Die Datenauskunft zählte die Handwerksscheine, Mahnungen, Angebote und
-- Eingänge einer ausgeschiedenen Person, der Bericht nach dem Löschen nicht.
-- Der Betrieb sagte ihr also anhand einer unvollständigen Liste, was bleibt
-- (Rechenschaft, Art. 5 Abs. 2 DSGVO). Und an Plänen, Katalogzuordnungen und
-- Zeitfeldern blieb ihr Name stehen, obwohl ihn dort nichts verlangt.
--
-- ALS GANZES NEU GESCHRIEBEN, nicht noch ein Textersatz: das ist die Fassung
-- der Datenbank samt allen Nachträgen, ergänzt um die mit „S-12“ markierten
-- Stellen. Für Kunden ist kein Buchstabe anders.
--
-- Wartungsdurchgänge stehen nicht dabei: die Tabelle trägt keinen Namen.
-- Der Auslöser hält fest, wer eine Zuordnung bestätigt hat — auch gegen das
-- Löschen: der Name stand nach dem Update wieder da (von der Prüfung gefunden).
create or replace function app.lieferantenartikel_stand()
  returns trigger
  language plpgsql security definer
  set search_path = ''
as $$
begin
  if app.ist_dienst() then
    return new;
  end if;
  -- S-12: beim Löschen der Person geht genau ihr Name; sonst hielte der Zweig unten ihn fest.
  if current_setting('app.person_geht', true) = 'ja' then
    return new;
  end if;

  if new.material_id is null and new.zuordnung is distinct from 'geloest' then
    new.zuordnung := null;
  elsif new.material_id is not null and (new.zuordnung is null or new.zuordnung = 'geloest') then
    new.zuordnung := 'bestaetigt';
  end if;

  if new.zuordnung is distinct from 'bestand' then
    new.zu_pruefen := false;
  elsif tg_op = 'UPDATE' and old.zuordnung = 'bestand' then
    new.zu_pruefen := old.zu_pruefen;
  end if;

  if tg_op = 'UPDATE'
     and old.zuordnung is not distinct from new.zuordnung
     and old.material_id is not distinct from new.material_id then
    new.bestaetigt_von_uid := old.bestaetigt_von_uid;
    new.bestaetigt_von_name := old.bestaetigt_von_name;
    new.bestaetigt_am := old.bestaetigt_am;
  elsif new.zuordnung in ('bestaetigt', 'geloest') then
    new.bestaetigt_von_uid := auth.uid();
    new.bestaetigt_von_name := coalesce(
      (select u.name from public.users u where u.id = auth.uid()),
      (select 'Support (' || coalesce(nullif(btrim(p.name), ''), 'Senklot') || ')'
         from public.platform_admins p where p.id = auth.uid()));
    new.bestaetigt_am := now();
  else
    new.bestaetigt_von_uid := null;
    new.bestaetigt_von_name := null;
    new.bestaetigt_am := null;
  end if;
  return new;
end;
$$;

create or replace function public.person_loeschen(p_art text, p_id uuid, p_nur_pruefen boolean default true)
  returns jsonb
  language plpgsql security definer
  set search_path = ''
as $$
declare
  betrieb text := app.betrieb();
  person public.users;
  kunde public.customers;
  sofort jsonb;
  vorher jsonb;
  aufbewahren jsonb;
  ganz boolean := false;
  rechtsgrund constant text := '§ 132 BAO — sieben Jahre ab Ende des Kalenderjahrs';
begin
  if betrieb is null or not app.betriebsmitglied(betrieb)
     or not app.hat_rolle(array['Geschäftsführung', 'Administrator']) then
    raise exception 'Eine Löschung nach DSGVO veranlasst die Geschäftsführung'
      using errcode = '42501';
  end if;

  if p_art = 'mitarbeiter' then
    select * into person from public.users u where u.id = p_id and u.company_id = betrieb;
    if person.id is null then
      raise exception 'Diese Person gibt es in diesem Betrieb nicht' using errcode = 'P0002';
    end if;
    if person.active is distinct from false then
      raise exception 'Zuerst das Konto deaktivieren — wer noch arbeitet, braucht Einsätze und Zeiten'
        using errcode = '55000';
    end if;

    sofort := jsonb_build_object(
      'einstellungen', (select count(*) from public.user_prefs p where p.user_id = p_id),
      'startseite', (select count(*) from public.startseite_wahl s where s.user_id = p_id),
      'fehlerprotokoll', (select count(*) from public.fehlerprotokoll f
                           where f.company_id = betrieb and f.user_id = p_id),
      'einsaetze', (select count(*) from public.assignments e
                     where e.company_id = betrieb and e.user_id = p_id),
      'ruestlisten', (select count(*) from public.einsatz_material r
                       where r.company_id = betrieb and p_id = any(r.uids)),
      'baustellen', (select count(*) from public.projects b
                      where b.company_id = betrieb
                        and (p_id = any(b.assigned_employees) or p_id = any(b.project_managers))),
      'termine', (select count(*) from public.termine t
                   where t.company_id = betrieb and p_id = any(t.teilnehmer)),
      -- M04a: als Standardfahrer eingetragen.
      'standardfahrer', (select count(*) from public.fahrzeuge f
                          where f.company_id = betrieb and f.standardfahrer_uid = p_id),
      -- M10/B09: ihre Nachrichten (Text und Anhänge) und Teilnahmen.
      'nachrichten', (select count(*) from public.nachrichten n
                       where n.company_id = betrieb and n.von_uid = p_id and n.text is not null),
      -- E77: ihre Reaktionen.
      'nachricht_reaktionen', (select count(*) from public.nachricht_reaktionen r
                                where r.company_id = betrieb and r.user_id = p_id),
      'nachrichten_teilnehmer', (select count(*) from public.nachrichten_teilnehmer t
                                  where t.company_id = betrieb and t.user_id = p_id),
      'zwei_faktor_ruecksetzungen', (select count(*) from public.zwei_faktor_ruecksetzungen z
                                      where z.company_id = betrieb and (z.user_id = p_id or z.durch = p_id)),
      'passwort_anfragen', (select count(*) from public.passwort_anfragen a
                             where a.company_id = betrieb and (a.user_id = p_id or a.erledigt_von = p_id)),
      'kontoumstellungen', (select count(*) from public.konto_umstellungen k
                             where k.company_id = betrieb and (k.user_id = p_id or k.durch = p_id)),
      -- F14: ihre Zählungen in offenen Zähllisten — noch kein Protokoll.
      'offene_zaehllisten', (select count(*) from public.inventur_zeilen z
                              where z.company_id = betrieb and z.offen and z.gezaehlt_von = p_id),
      'bank_buchungen', (select count(*) from public.bank_buchungen b
                          where b.company_id = betrieb and b.verbucht_von = p_id),
      'beleg_versand', (select count(*) from public.beleg_versand v
                         where v.company_id = betrieb and v.von_uid = p_id),
      -- K-6: von ihr gemeldete Klärfälle — Kennung und Name gehen, der Fall bleibt als Beleg.
      'scheine_nicht_angekommen', (select count(*) from public.schein_klaerfaelle k
                                    where k.company_id = betrieb and k.gemeldet_von = p_id),
      -- S-12: ihr Name an Plänen, Zuordnungen und Zeitfeldern — dafür gibt es keine Aufbewahrungspflicht.
      'plaene_hochgeladen', (select count(*) from public.project_documents d
                              where d.company_id = betrieb and d.hochgeladen_von = p_id),
      'lieferantenartikel_zugeordnet', (select count(*) from public.lieferantenartikel a
                                         where a.company_id = betrieb and a.bestaetigt_von_uid = p_id),
      'zeitfeld_definitionen', (select count(*) from public.zeitfeld_definitionen d
                                 where d.company_id = betrieb and d.geaendert_von_uid = p_id),
      -- N-S-5: Zähler der Obergrenze für UID-Prüfungen.
      'uid_versuche', (select count(*) from app.uid_pruefung_versuche v
                        where v.company_id = betrieb and v.user_id = p_id),
      'geburtsdatum', (select count(*) from public.geburtsdaten g
                        where g.company_id = betrieb and g.user_id = p_id));

    select coalesce(jsonb_agg(z) filter (where (z ->> 'anzahl')::integer > 0), '[]'::jsonb)
      into aufbewahren
      from (
        select jsonb_build_object('was', 'Zeitbuchungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(t.date)), 'grund', rechtsgrund) as z
          from public.time_entries t where t.company_id = betrieb and t.user_id = p_id
        union all
        -- G6: ihr Name auf festgehaltenen Leistungsnachweisen — Teil der Rechnung, aufbewahrt wie sie.
        select jsonb_build_object('was', 'Leistungsnachweise auf Rechnungen', 'anzahl', count(distinct r.id),
                                  'bis', max(app.aufbewahrt_bis(r.invoice_date)),
                                  'grund', '§ 132 BAO — der Leistungsnachweis gehört zur Rechnung, die sieben Jahre aufbewahrt wird')
          from public.invoices r
         where r.company_id = betrieb and r.leistungsnachweis is not null
           and exists (select 1 from jsonb_array_elements(r.leistungsnachweis) z where z ->> 'uid' = p_id::text)
        union all
        select jsonb_build_object('was','Korrekturanträge zu Arbeitszeiten','anzahl',count(*),'bis',max(app.aufbewahrt_bis(a.datum)),'grund',rechtsgrund)
        from public.zeitkorrekturen a where a.company_id=betrieb and a.user_id=p_id
        union all
        select jsonb_build_object('was','Zeitsitzungen mit Verlauf','anzahl',count(*),'bis',max(app.aufbewahrt_bis((s.aktualisiert_am at time zone 'Europe/Vienna')::date)),'grund',rechtsgrund)
        from public.zeitsitzungen s where s.company_id=betrieb and s.user_id=p_id
        union all
        -- E50: das Änderungsprotokoll gehört zur Arbeitszeitaufzeichnung und bleibt mit ihr.
        select jsonb_build_object('was', 'Änderungsprotokoll der Zeitbuchungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(v.datum)), 'grund', rechtsgrund)
          from public.zeitbuchung_verlauf v where v.company_id = betrieb and v.user_id = p_id
        union all
        -- M06b: die freien Angaben gehören zur Arbeitszeitaufzeichnung und bleiben mit ihr.
        select jsonb_build_object('was', 'Freie Angaben der Zeitbuchungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(w.datum)), 'grund', rechtsgrund)
          from public.zeitbuchung_feldwerte w where w.company_id = betrieb and w.user_id = p_id
        union all
        -- M01b: der Verlauf der Stammdaten ist Lohnunterlage wie die Buchungen.
        select jsonb_build_object('was', 'Änderungsjournal der Stammdaten', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis((j.am at time zone 'Europe/Vienna')::date)),
                                  'grund', rechtsgrund)
          from public.aenderungsjournal j
         where j.company_id = betrieb and j.objektart = 'benutzer' and j.objekt_id = p_id
        union all
        select jsonb_build_object('was', 'Urlaube und Zeitausgleich', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(v.bis)), 'grund', rechtsgrund)
          from public.vacations v where v.company_id = betrieb and v.user_id = p_id
        union all
        select jsonb_build_object('was', 'Krankmeldungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(k.bis)), 'grund', rechtsgrund)
          from public.krankmeldungen k where k.company_id = betrieb and k.user_id = p_id
        union all
        select jsonb_build_object('was', 'Sonderurlaub und Freistellungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(f.bis)), 'grund', rechtsgrund)
          from public.freistellungen f where f.company_id = betrieb and f.user_id = p_id
        union all
        -- Sie bestimmen den Resturlaub — Teil der Lohnverrechnung wie die Urlaube.
        select jsonb_build_object('was', 'Anpassungen des Urlaubsanspruchs', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(make_date(a.urlaubsjahr + 1, 12, 31))),
                                  'grund', rechtsgrund)
          from public.urlaubsanspruch_anpassungen a where a.company_id = betrieb and a.user_id = p_id
        union all
        select jsonb_build_object('was', 'Monatsbilanzen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis((m.monat || '-01')::date)), 'grund', rechtsgrund)
          from public.monthly_stats m where m.company_id = betrieb and m.user_id = p_id
        union all
        select jsonb_build_object('was', 'Materialanforderungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(o.created_at::date)), 'grund', rechtsgrund)
          from public.material_orders o where o.company_id = betrieb and o.user_id = p_id
        union all
        -- Sie gehören zu den Arbeitszeitaufzeichnungen und bleiben mit ihnen.
        select jsonb_build_object('was', 'Begründungen zu Arbeitszeitgrenzen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(b.bezug)), 'grund', rechtsgrund)
          from public.arbeitszeit_begruendungen b where b.company_id = betrieb and b.user_id = p_id
        union all
        -- F14: das Inventurprotokoll ist Buchhaltungsunterlage wie die Bewegungen im Lager.
        select jsonb_build_object('was', 'Inventurprotokolle', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis((i.gebucht_am at time zone 'Europe/Vienna')::date)),
                                  'grund', rechtsgrund)
          from public.inventuren i
         where i.company_id = betrieb and i.zustand = 'gebucht'
           and (i.angelegt_von = p_id or i.gebucht_von = p_id
                or exists (select 1 from public.inventur_zeilen z where z.inventur_id = i.id and z.gezaehlt_von = p_id))
        union all
        -- Ihr Name an den Bewegungen des Lagers — Buchhaltungsunterlage wie die Anforderungen.
        select jsonb_build_object('was', 'Bewegungsprotokoll des Lagers', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis((l.created_at at time zone 'Europe/Vienna')::date)),
                                  'grund', rechtsgrund)
          from public.lagerbewegungen l where l.company_id = betrieb and l.erfasst_von = p_id
        union all
        -- S-12: was die Auskunft längst zählt, nennt jetzt auch dieser Bericht.
        -- Ein Entwurf ist kein Beleg: er hat keine Frist, und die Leitung kann ihn löschen.
        select jsonb_build_object('was', 'Handwerksscheine mit Unterschrift', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(s.datum)), 'grund', rechtsgrund)
          from public.work_sheets s where s.company_id = betrieb and s.erstellt_von_uid = p_id
           and s.status in ('Unterschrieben', 'Storniert')
        union all
        select jsonb_build_object('was', 'Entwürfe und verworfene Handwerksscheine', 'anzahl', count(*), 'bis', null,
                                  'grund', 'Arbeitsstand ohne Unterschrift — bleibt, bis die Leitung den Schein löscht')
          from public.work_sheets s
         where s.company_id = betrieb and s.status in ('Entwurf', 'Verworfen')
           and (s.erstellt_von_uid = p_id
                or exists (select 1 from public.work_sheet_hours h
                            where h.work_sheet_id = s.id and lower(btrim(h.mitarbeiter)) = lower(btrim(person.name))))
        union all
        -- Nach dem Namen, wie in der Auskunft: die Stundenzeilen tragen keine Kennung.
        select jsonb_build_object('was', 'Stunden auf Handwerksscheinen (nach dem Namen)', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(s.datum)), 'grund', rechtsgrund)
          from public.work_sheet_hours h join public.work_sheets s on s.id = h.work_sheet_id
         where h.company_id = betrieb and lower(btrim(h.mitarbeiter)) = lower(btrim(person.name))
           and s.status in ('Unterschrieben', 'Storniert')
        union all
        select jsonb_build_object('was', 'Mahnungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(m.datum)), 'grund', rechtsgrund)
          from public.mahnungen m where m.company_id = betrieb and m.gemahnt_von = p_id
        union all
        select jsonb_build_object('was', 'Angebote und Annahme-Links', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(q.quote_date)), 'grund', rechtsgrund)
          from public.quotes q
         where q.company_id = betrieb
           and (q.verworfen_von_uid = p_id
                or exists (select 1 from public.angebot_links a
                            where a.quote_id = q.id and p_id in (a.erzeugt_von_uid, a.widerrufen_von_uid)))
        union all
        select jsonb_build_object('was', 'Auftragseingänge', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis((e.created_at at time zone 'Europe/Vienna')::date)),
                                  'grund', rechtsgrund)
          from public.auftragseingaenge e
         where e.company_id = betrieb
           and p_id in (e.erfasst_von_uid, e.bearbeitet_von_uid, e.abgelehnt_von_uid, e.uebernommen_von_uid)
        union all
        /*
          DER REST ALS EINE ZEILE: wer an Einträgen anderer steht (genehmigt,
          eingetragen, verbucht, geprüft). Ohne eigene Frist — der Vermerk ist
          Teil des Eintrags. Welche Tabellen das sind, hält die Zuordnung in
          `personLoeschen.test.ts` gegen die Auskunft.
        */
        select jsonb_build_object('was', 'Vermerke als Bearbeiter an anderen Einträgen', 'anzahl', sum(v.n), 'bis', null,
                                  'grund', 'Wer etwas eingetragen oder entschieden hat, gehört zum Eintrag und bleibt so lange wie er')
          from (
            select count(*) as n from public.vacations x where x.company_id = betrieb and x.user_id <> p_id and p_id in (x.entschieden_von_uid, x.genehmigt_von_uid)
            union all select count(*) from public.krankmeldungen x where x.company_id = betrieb and x.user_id <> p_id and x.gemeldet_von_uid = p_id
            union all select count(*) from public.time_entries x where x.company_id = betrieb and x.user_id <> p_id and p_id in (x.last_edited_by_uid, x.angelegt_von)
            union all select count(*) from public.zeitbuchung_verlauf x where x.company_id = betrieb and x.user_id <> p_id and x.von_uid = p_id
            union all select count(*) from public.zeitfeld_fassungen x where x.company_id = betrieb and x.von_uid = p_id
            union all select count(*) from public.aenderungsjournal x where x.company_id = betrieb and x.von_uid = p_id and not (x.objektart = 'benutzer' and x.objekt_id = p_id)
            union all select count(*) from public.zahlungseingaenge x where x.company_id = betrieb and x.erfasst_von = p_id
            union all select count(*) from public.material_orders x where x.company_id = betrieb and x.user_id is distinct from p_id and x.erfasst_von = p_id
            union all select count(*) from public.material_orders x where x.company_id = betrieb and exists (select 1 from jsonb_array_elements(x.lager_uebersteuert) e where e ->> 'von' = p_id::text)
            union all select count(*) from public.betriebsurlaube x where x.company_id = betrieb and x.angelegt_von_uid = p_id
            union all select count(*) from public.einkauf_posten x where x.company_id = betrieb and x.angelegt_von_uid = p_id
            union all select count(*) from public.datanorm_laeufe x where x.company_id = betrieb and x.angelegt_von = p_id
            union all select count(*) from public.support_freigaben x where x.company_id = betrieb and p_id in (x.gewaehrt_von, x.widerrufen_von)
            union all select count(*) from public.befehle_vorgaenge x where x.company_id = betrieb and x.von_uid = p_id
            union all select count(*) from public.uid_pruefungen x where x.company_id = betrieb and x.durch = p_id
            union all select count(*) from public.freistellungen x where x.company_id = betrieb and x.user_id <> p_id and p_id in (x.entschieden_von_uid, x.bestaetigt_von_uid)
            union all select count(*) from public.urlaubsanspruch_anpassungen x where x.company_id = betrieb and x.user_id <> p_id and p_id in (x.angelegt_von_uid, x.entfernt_von_uid)
            union all select count(*) from public.termine x where x.company_id = betrieb and x.angelegt_von_uid = p_id
            union all select count(*) from public.arbeitszeit_begruendungen x where x.company_id = betrieb and x.user_id <> p_id and x.von_uid = p_id
          ) v
        union all
        -- M10/B09: Meldungen bleiben bei der Führung, bis sie sie als erledigt löscht.
        select jsonb_build_object('was', 'Gemeldete Nachrichten', 'anzahl', count(*), 'bis', null,
                                  'grund', 'Art. 17 Abs. 3 lit. e DSGVO — bis die Geschäftsführung die Meldung als erledigt löscht')
          from public.nachricht_meldungen m
         where m.company_id = betrieb and (m.gemeldet_von = p_id or m.von_uid = p_id) and m.von_uid is distinct from (select auth.uid())
      ) teile;

    -- Offene Anträge mit hochgeladenem Nachweis: erst das Entscheiden entfernt die Datei.
    select coalesce(jsonb_agg(jsonb_build_object('was', 'Offener Antrag auf Sonderurlaub mit Nachweis',
                                                 'von', f.von, 'bis', f.bis) order by f.von), '[]'::jsonb)
      into vorher
      from public.freistellungen f
     where f.company_id = betrieb and f.user_id = p_id
       and f.status = 'Beantragt' and f.nachweis_pfad is not null;
    if not p_nur_pruefen and jsonb_array_length(vorher) > 0 then
      raise exception 'Zuerst über den offenen Sonderurlaub entscheiden — dabei wird der hochgeladene Nachweis entfernt'
        using errcode = '55000';
    end if;

    if not p_nur_pruefen then
      delete from app.auszug_arbeitsstand a where a.betrieb = (select app.betrieb());
      delete from public.user_prefs p where p.user_id = p_id;
      -- L13: gerechnete Zwischenstände; gefüllt wird nur für aktive Konten, sie entstehen nicht neu.
      delete from app.zeitkonto_monatsstand z where z.user_id = p_id;
      delete from public.startseite_wahl s where s.user_id = p_id;
      delete from public.fehlerprotokoll f where f.company_id = betrieb and f.user_id = p_id;
      delete from public.assignments e where e.company_id = betrieb and e.user_id = p_id;
      update public.einsatz_material r
         set uids = array_remove(r.uids, p_id)
       where r.company_id = betrieb and p_id = any(r.uids);
      update public.projects b
         set assigned_employees = array_remove(b.assigned_employees, p_id),
             project_managers = array_remove(b.project_managers, p_id)
       where b.company_id = betrieb
         and (p_id = any(b.assigned_employees) or p_id = any(b.project_managers));
      update public.termine t
         set teilnehmer = array_remove(t.teilnehmer, p_id)
       where t.company_id = betrieb and p_id = any(t.teilnehmer);
      delete from public.geburtsdaten g where g.company_id = betrieb and g.user_id = p_id;
      delete from app.uid_pruefung_versuche v where v.company_id = betrieb and v.user_id = p_id;
      update public.schein_klaerfaelle k set gemeldet_von = null, gemeldet_von_name = 'Gelöschtes Konto'
       where k.company_id = betrieb and k.gemeldet_von = p_id;
      update public.beleg_versand v set von_uid = null, von_name = null
       where v.company_id = betrieb and v.von_uid = p_id;
      -- S-12: Pläne, Zuordnungen und Zeitfelder bleiben, ihr Name daran geht.
      update public.project_documents d set hochgeladen_von = null, hochgeladen_von_name = null
       where d.company_id = betrieb and d.hochgeladen_von = p_id;
      perform set_config('app.person_geht', 'ja', true);
      update public.lieferantenartikel a set bestaetigt_von_uid = null, bestaetigt_von_name = null
       where a.company_id = betrieb and a.bestaetigt_von_uid = p_id;
      perform set_config('app.person_geht', '', true);
      update public.zeitfeld_definitionen d set geaendert_von_uid = null, geaendert_von_name = null
       where d.company_id = betrieb and d.geaendert_von_uid = p_id;
      update public.bank_buchungen b set verbucht_von = null, verbucht_von_name = null
       where b.company_id = betrieb and b.verbucht_von = p_id;
      delete from public.konto_umstellungen k where k.company_id = betrieb and k.user_id = p_id;
      update public.konto_umstellungen k set durch = null, durch_name = null
       where k.company_id = betrieb and k.durch = p_id;
      delete from public.passwort_anfragen a where a.company_id = betrieb and a.user_id = p_id;
      update public.passwort_anfragen a set erledigt_von = null, erledigt_von_name = null
       where a.company_id = betrieb and a.erledigt_von = p_id;
      delete from public.zwei_faktor_ruecksetzungen z where z.company_id = betrieb and z.user_id = p_id;
      update public.zwei_faktor_ruecksetzungen z set durch = null, durch_name = null
       where z.company_id = betrieb and z.durch = p_id;
      -- Z6: der Stand des Monats bleibt, wer ihn gesetzt hat, nicht.
      update public.zeit_monatsabschluesse m set von_uid = null, von_name = 'Gelöschtes Konto'
       where m.company_id = betrieb and m.von_uid = p_id;
      -- M10/B09: Text, Erwähnungen und Anhänge ihrer Nachrichten gehen; die Zeile bleibt als Platzhalter.
      perform app.nachrichten_anhaenge_entfernen(array(
        select n.id from public.nachrichten n where n.company_id = betrieb and n.von_uid = p_id));
      update public.nachrichten n
         set text = null, erwaehnt = '{}', bearbeitet_am = null, von_uid = null, von_name = 'Gelöschtes Konto',
             geloescht_am = coalesce(n.geloescht_am, now())
       where n.company_id = betrieb and n.von_uid = p_id;
      update public.nachrichten n set erwaehnt = array_remove(n.erwaehnt, p_id)
       where n.company_id = betrieb and p_id = any(n.erwaehnt);
      -- E77: ihre Reaktionen gehen sofort.
      delete from public.nachricht_reaktionen r where r.company_id = betrieb and r.user_id = p_id;
      delete from public.nachrichten_teilnehmer t where t.company_id = betrieb and t.user_id = p_id;
      perform app.nachrichten_anhaenge_entfernen(array(
        select n.id from public.nachrichten n join public.nachrichten_kanaele k on k.id = n.kanal_id
         where k.company_id = betrieb and k.privat
           and not exists (select 1 from public.nachrichten_teilnehmer t where t.kanal_id = k.id and t.verlassen_am is null)));
      delete from public.nachrichten_kanaele k
       where k.company_id = betrieb and k.privat
         and not exists (select 1 from public.nachrichten_teilnehmer t where t.kanal_id = k.id and t.verlassen_am is null);
      perform app.nachrichten_aufraeumen_anstossen();
      update public.fahrzeuge f set standardfahrer_uid = null, geaendert_am = now()
       where f.company_id = betrieb and f.standardfahrer_uid = p_id;
      -- Runde 3, H1: der zweite Faktor und seine Codes gehen sofort — sie dienen nur der Anmeldung.
      -- F14: in offenen Zähllisten (noch kein Protokoll) gehen Name und Kennung.
      update public.inventur_zeilen z set gezaehlt_von = null, gezaehlt_von_name = null
       where z.company_id = betrieb and z.offen and z.gezaehlt_von = p_id;
      update public.inventuren i set angelegt_von = null, angelegt_von_name = null
       where i.company_id = betrieb and i.zustand = 'offen' and i.angelegt_von = p_id;
      delete from public.zwei_faktor_codes z where z.user_id = p_id;
      delete from public.zwei_faktor_fehlversuche v where v.user_id = p_id;
      delete from auth.mfa_factors f where f.user_id = p_id;
    end if;

    return jsonb_build_object(
      'art', 'mitarbeiter', 'person', person.name, 'geloescht', not p_nur_pruefen,
      'vorher', vorher,
      'sofort', sofort, 'aufbewahren', aufbewahren, 'ganz', false,
      'hinweis', 'Das Konto bleibt deaktiviert. Name und Anmeldename bleiben, solange Einträge aufbewahrt werden müssen — sie stehen auf ihnen.');

  elsif p_art = 'kunde' then
    select * into kunde from public.customers c where c.id = p_id and c.company_id = betrieb;
    if kunde.id is null then
      raise exception 'Diesen Kunden gibt es in diesem Betrieb nicht' using errcode = 'P0002';
    end if;

    sofort := jsonb_build_object(
      'wartungen', (select count(*) from public.wartungen w
                     where w.company_id = betrieb and w.customer_id = p_id),
      'termine', (select count(*) from public.termine t
                   where t.company_id = betrieb and t.customer_id = p_id),
      -- M02c: seine Beteiligungen an Liegenschaften.
      'liegenschaft_beteiligungen', (select count(*) from public.liegenschaft_beteiligte lb
                                      where lb.company_id = betrieb and lb.customer_id = p_id),
      -- M02b: offene und abgelehnte Eingänge, übernommene ohne Baustelle bzw. Angebot.
      'auftragseingaenge', (select count(*) from public.auftragseingaenge e
                             where e.company_id = betrieb and e.customer_id = p_id
                               and (e.stand <> 'uebernommen' or (e.project_id is null and e.quote_id is null))),
      'kontaktdaten', (select count(*) from (
                         select 1 where num_nonnulls(kunde.contact_name, kunde.contact_phone,
                                                     kunde.email, kunde.notes) > 0
                         union all
                         select 1 from public.projects b
                          where b.company_id = betrieb and b.customer_id = p_id
                            and num_nonnulls(b.contact_name, b.contact_phone) > 0
                         union all
                         -- A8: Ansprechpartner vor Ort an seinen Angeboten.
                         select 1 from public.quotes q
                          where q.company_id = betrieb and q.customer_id = p_id
                            and num_nonnulls(q.ansprechpartner_name, q.ansprechpartner_telefon) > 0) k),
      -- F16: Empfängeradressen seiner Rechnungen und Angebote per Mail.
      'mailversand_adressen', (select count(*) from public.beleg_versand v
                                 left join public.invoices r on r.id = v.invoice_id
                                 left join public.quotes q on q.id = v.quote_id
                                where v.company_id = betrieb and v.an <> array['entfernt']::text[]
                                  and (r.customer_id = p_id or q.customer_id = p_id
                                       or (coalesce(r.customer_id, q.customer_id) is null
                                           and lower(btrim(coalesce(r.customer_name, q.customer_name))) = lower(btrim(kunde.name))))),
      -- M02a: offene Annahme-Links seiner Angebote werden widerrufen.
      'annahme_links', (select count(*) from public.angebot_links a
                          join public.quotes q on q.id = a.quote_id
                         where a.company_id = betrieb
                           and a.widerrufen_am is null and a.angenommen_am is null and a.abgelehnt_am is null
                           and (q.customer_id = p_id
                                or (q.customer_id is null and lower(btrim(q.customer_name)) = lower(btrim(kunde.name))))));

    -- Über Kennung ODER Namen: im Zweifel bleibt der Kunde gesperrt.
    select coalesce(jsonb_agg(z) filter (where (z ->> 'anzahl')::integer > 0), '[]'::jsonb)
      into aufbewahren
      from (
        select jsonb_build_object('was', 'Rechnungen samt Zahlungen', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(r.invoice_date)), 'grund', rechtsgrund) as z
          from public.invoices r
         where r.company_id = betrieb
           and (r.customer_id = p_id or lower(btrim(r.customer_name)) = lower(btrim(kunde.name)))
        union all
        select jsonb_build_object('was', 'Scheine samt Unterschrift und Fotos', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(s.datum)), 'grund', rechtsgrund)
          from public.work_sheets s
         where s.company_id = betrieb
           and (s.customer_id = p_id or lower(btrim(s.customer_name)) = lower(btrim(kunde.name)))
        union all
        select jsonb_build_object('was', 'Nicht angekommene Scheine samt Unterschrift (Klärfach)', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(coalesce(k.datum, k.gemeldet_am::date))), 'grund', rechtsgrund)
          from public.schein_klaerfaelle k
         where k.company_id = betrieb
           and (k.kunde_id = p_id or lower(btrim(k.kunde_name)) = lower(btrim(kunde.name)))
        union all
        select jsonb_build_object('was', 'Angebote', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(q.quote_date)), 'grund', rechtsgrund)
          from public.quotes q
         where q.company_id = betrieb
           and (q.customer_id = p_id or lower(btrim(q.customer_name)) = lower(btrim(kunde.name)))
        union all
        -- Die Baustelle trägt Zeiten und Material der Belegschaft; sie geht
        -- mit dem letzten Beleg an ihr, frühestens sieben Jahre nach Anlage.
        select jsonb_build_object('was', 'Baustellen mit Name und Adresse', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(coalesce(b.end_date, b.created_at::date))),
                                  'grund', rechtsgrund)
          from public.projects b
         where b.company_id = betrieb
           and (b.customer_id = p_id or lower(btrim(b.customer_name)) = lower(btrim(kunde.name)))
      ) teile;

    ganz := jsonb_array_length(aufbewahren) = 0;

    if not p_nur_pruefen then
      delete from app.auszug_arbeitsstand a where a.betrieb = (select app.betrieb());
      delete from public.wartungen w where w.company_id = betrieb and w.customer_id = p_id;
      -- F16: die Empfängeradressen seiner Versände; Zeitpunkt, Beleg und Betreff bleiben neben dem Beleg.
      update public.beleg_versand v set an = array['entfernt']::text[]
        from (select v2.id from public.beleg_versand v2
                left join public.invoices r on r.id = v2.invoice_id
                left join public.quotes q on q.id = v2.quote_id
               where v2.company_id = betrieb
                 and (r.customer_id = p_id or q.customer_id = p_id
                      or (coalesce(r.customer_id, q.customer_id) is null
                          and lower(btrim(coalesce(r.customer_name, q.customer_name))) = lower(btrim(kunde.name))))) t
       where v.id = t.id;
      delete from public.termine t where t.company_id = betrieb and t.customer_id = p_id;
      -- M02c: seine Beteiligungen gehen; ihre Werte im Journal ebenso.
      delete from public.liegenschaft_beteiligte lb where lb.company_id = betrieb and lb.customer_id = p_id;
      update public.aenderungsjournal j
         set aenderungen = (select coalesce(jsonb_object_agg(x.key, '{"entfernt": true}'::jsonb), '{}'::jsonb)
                              from jsonb_each(j.aenderungen) x),
             bezeichnung = nullif(split_part(coalesce(j.bezeichnung, ''), ' · ', 1), '')
       where j.company_id = betrieb and j.objektart = 'beteiligter' and j.kunde_id = p_id;
      -- M02b: Eingänge — offene, abgelehnte und gegenstandslose gehen; übernommene ohne Kontaktdaten.
      delete from public.auftragseingaenge e
       where e.company_id = betrieb and e.customer_id = p_id
         and (ganz or e.stand <> 'uebernommen' or (e.project_id is null and e.quote_id is null));
      update public.auftragseingaenge e
         set ansprechpartner_name = null, ansprechpartner_telefon = null,
             neukunde_telefon = null, neukunde_email = null
       where e.company_id = betrieb and e.customer_id = p_id
         and num_nonnulls(e.ansprechpartner_name, e.ansprechpartner_telefon, e.neukunde_telefon, e.neukunde_email) > 0;
      update public.aenderungsjournal j
         set aenderungen = (select coalesce(jsonb_object_agg(x.key, '{"entfernt": true}'::jsonb), '{}'::jsonb)
                              from jsonb_each(j.aenderungen) x)
       where j.company_id = betrieb and j.objektart = 'eingang' and j.kunde_id = p_id
         and j.aenderungen <> '{}'::jsonb;
      -- M02a: offene Annahme-Links widerrufen — wer gelöscht werden will, löst keine Baustelle mehr aus.
      update public.angebot_links a
         set widerrufen_am = now(), widerrufen_von_uid = auth.uid(),
             widerrufen_von_name = coalesce((select u.name from public.users u where u.id = auth.uid())
                                            || ' (Löschung des Kunden)', 'Löschung des Kunden')
        from public.quotes q
       where q.id = a.quote_id
         and a.company_id = betrieb
         and a.widerrufen_am is null and a.angenommen_am is null and a.abgelehnt_am is null
         and (q.customer_id = p_id
              or (q.customer_id is null and lower(btrim(q.customer_name)) = lower(btrim(kunde.name))));
      -- K-4: die E-Mail-Adressen an seinen Annahme-Links; Name und Zeitpunkte bleiben als Nachweis neben dem Angebot.
      update public.angebot_links a
         set angenommen_email = null, widerruf_email = null
        from public.quotes q
       where q.id = a.quote_id
         and a.company_id = betrieb
         and (a.angenommen_email is not null or a.widerruf_email is not null)
         and (q.customer_id = p_id
              or (q.customer_id is null and lower(btrim(q.customer_name)) = lower(btrim(kunde.name))));
      if ganz then
        delete from public.customers c where c.id = p_id;
      else
        update public.customers c
           set contact_name = null, contact_phone = null, email = null, notes = null, active = false
         where c.id = p_id;
        update public.projects b
           set contact_name = null, contact_phone = null
         where b.company_id = betrieb and b.customer_id = p_id
           and num_nonnulls(b.contact_name, b.contact_phone) > 0;
        -- A8: dasselbe am aufbewahrten Angebot.
        update public.quotes q
           set ansprechpartner_name = null, ansprechpartner_telefon = null
         where q.company_id = betrieb and q.customer_id = p_id
           and num_nonnulls(q.ansprechpartner_name, q.ansprechpartner_telefon) > 0;
        -- M01b: dieselben Werte auch im Änderungsjournal (geht er ganz, tut es der Trigger).
        perform app.journal_kunde_vergessen(betrieb, p_id, false);
      end if;
    end if;

    return jsonb_build_object(
      'art', 'kunde', 'person', kunde.name, 'geloescht', not p_nur_pruefen,
      'sofort', sofort, 'aufbewahren', aufbewahren, 'ganz', ganz,
      'hinweis', case when ganz
        then 'Keine Belege — der Kunde geht ganz.'
        else 'Der Kunde bleibt inaktiv. Name, Adresse und UID bleiben, solange Belege aufbewahrt werden müssen — sie stehen auf ihnen.'
      end);

  else
    raise exception 'Unbekannte Art: % — erwartet „mitarbeiter" oder „kunde"', p_art
      using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.person_loeschen(text, uuid, boolean) from public, anon;
grant execute on function public.person_loeschen(text, uuid, boolean) to authenticated;
