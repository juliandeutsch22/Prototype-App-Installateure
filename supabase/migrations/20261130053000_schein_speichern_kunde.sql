/*
  EIN VORGEMERKTER SCHEIN SCHEITERT NICHT MEHR AN DINGEN, DIE ER NICHT
  WISSEN KANN — UND „GESPEICHERT“ HEISST GESPEICHERT (Durchsicht 23.11.2026,
  Paket 5: P-1 Fall b, N-P-7, N-P-3).

  P-1 b) Wurde ein Kunde inzwischen zusammengeführt, ist die Dublette
  gelöscht; ein im Keller vorgemerkter Kopf trägt aber noch ihre Kennung.
  `schein_speichern` scheiterte dann am Fremdschlüssel (23503) — beim Anlegen
  und beim Ändern eines bestehenden Entwurfs —, und das Ausgangsfach gab den
  Schein samt Unterschrift auf. Jetzt setzt die Funktion einen Kunden, den es
  im Betrieb nicht (mehr) gibt, auf den Kunden der Baustelle; die Kopie des
  Namens bleibt, wie der Monteur sie sah.

  SO NICHT (Prüfbericht 3, 3.1): `schein_speichern` läuft mit den Rechten des
  Aufrufers, und ein Monteur liest die Kundentabelle nicht. Eine Prüfung „gibt
  es den Kunden“ in der Funktion selbst hielte JEDEN Kunden für unbekannt und
  setzte bei jedem Schein eines Monteurs den Kunden der Baustelle ein (bei
  Altbaustellen ohne Kunde: keinen). Deshalb die Hilfsfunktion
  `app.schein_kunde` mit Eigentümerrechten; sie gibt nur über den eigenen
  Betrieb Auskunft und behält einen bestehenden Kunden genau so.

  N-P-7) Traf das `update` am Zeilenschutz null Zeilen (eine Rolle ohne
  Schreibrecht am Schein), antwortete die Funktion trotzdem mit der Kennung.
  Jetzt meldet sie es (42501).

  N-P-3) `angemeldet_pruefen` sagt dem Ausgangsfach nach einer Abweisung mit
  42501, ob die Sitzung überhaupt angemeldet ist (`app.angemeldet()`: aktiv,
  Sitzung lebt, zweiter Faktor, wo verlangt). Ist sie es nicht — Sitzung nur
  mit Passwort vor der Code-Eingabe, beendete Sitzung —, war die Abweisung
  keine Aussage über den Vorgang: er bleibt im Fach und geht später durch,
  statt aufgegeben zu werden. Lesend (`stable`), deshalb in
  `LESENDE_FUNKTIONEN` (`src/lib/netzFrist.ts`).

  ALTDATEN: unberührt. Funktionstext von `schein_speichern` vom Endstand der
  Datenbank, nur an den genannten Stellen geändert; Rechte bleiben.
*/

create or replace function app.schein_kunde(p_kunde uuid, p_baustelle text)
 returns uuid
 language sql
 stable security definer
 set search_path to ''
as $function$
  select case
    when p_kunde is null then null
    when exists (select 1 from public.customers c
                  where c.id = p_kunde and c.company_id = app.betrieb()) then p_kunde
    else (select p.customer_id from public.projects p
           where p.company_id = app.betrieb() and p.project_number = p_baustelle
           limit 1)
  end
$function$;

revoke all on function app.schein_kunde(uuid, text) from public, anon;
grant execute on function app.schein_kunde(uuid, text) to authenticated;

create or replace function public.angemeldet_pruefen()
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select (select auth.uid()) is not null and app.angemeldet()
$function$;

revoke all on function public.angemeldet_pruefen() from public, anon;
grant execute on function public.angemeldet_pruefen() to authenticated;

CREATE OR REPLACE FUNCTION public.schein_speichern(p_id uuid, p_kopf jsonb, p_zeiten jsonb, p_material jsonb, p_fotos jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  betrieb text := app.betrieb();
  alt public.work_sheets;
  neu public.work_sheets;
  zeile jsonb;
  lauf integer;
begin
  if betrieb is null or not app.angemeldet() then
    raise exception 'Nicht angemeldet' using errcode = '42501';
  end if;

  select * into alt from public.work_sheets where id = p_id;

  if alt.id is null then
    -- Anlegen. Der Zeilenschutz besteht darauf, dass es ein Entwurf auf den
    -- eigenen Namen ist; hier wird nichts zusaetzlich geprueft, sondern nur
    -- gesetzt, was der Aufrufer nicht selbst bestimmen darf.
    neu := jsonb_populate_record(null::public.work_sheets, p_kopf);
    -- P-1 b): ein Kunde, den es im Betrieb nicht (mehr) gibt, wird der der Baustelle.
    neu.customer_id := app.schein_kunde(neu.customer_id, neu.project_number);
    insert into public.work_sheets (
      id, company_id, project_number, customer_id, customer_name, address,
      datum, status, abrechnung, notizen, erstellt_von_uid, erstellt_von_name,
      ersetzt
    ) values (
      p_id, betrieb, neu.project_number, neu.customer_id, neu.customer_name,
      neu.address, neu.datum, 'Entwurf', neu.abrechnung, neu.notizen,
      auth.uid(), neu.erstellt_von_name,
      -- NEU (P4): der stornierte Schein, den dieser ersetzt. Geprüft vom Auslöser.
      neu.ersetzt
    );
  elsif p_kopf is not null then
    /*
      `jsonb_populate_record` mit der ALTEN Zeile als Grundlage: was in
      `p_kopf` nicht vorkommt, behaelt seinen Wert. So ist ein Teilschreiben
      moeglich, ohne dass jedes Feld einzeln abgefragt werden muss.
    */
    neu := jsonb_populate_record(alt, p_kopf);
    neu.customer_id := app.schein_kunde(neu.customer_id, neu.project_number);
    update public.work_sheets set
      project_number = neu.project_number,
      customer_id    = neu.customer_id,
      customer_name  = neu.customer_name,
      address        = neu.address,
      datum          = neu.datum,
      abrechnung     = neu.abrechnung,
      notizen        = neu.notizen
     where id = p_id;
    /*
      NULL GETROFFENE ZEILEN SIND KEIN „GESPEICHERT“ (N-P-7). Der Zeilenschutz
      antwortet einer Rolle ohne Schreibrecht am Schein nicht mit einem
      Fehler, sondern mit null Zeilen; die Funktion gab dann die Kennung
      zurück, und das Ausgangsfach räumte den Vorgang als angekommen weg.
    */
    if not found then
      raise exception 'Diesen Schein darfst du nicht ändern — er bleibt, wie er war.' using errcode = '42501';
    end if;
  end if;

  if p_zeiten is not null then
    delete from public.work_sheet_hours where work_sheet_id = p_id;
    lauf := 0;
    for zeile in select * from jsonb_array_elements(p_zeiten) loop
      insert into public.work_sheet_hours (
        company_id, work_sheet_id, position, datum, mitarbeiter,
        von, bis, pause_min, minuten, taetigkeit, helfer
      ) values (
        betrieb, p_id, lauf, (zeile ->> 'datum')::date, zeile ->> 'mitarbeiter',
        (nullif(zeile ->> 'von', ''))::time, (nullif(zeile ->> 'bis', ''))::time,
        coalesce((zeile ->> 'pause_min')::integer, 0),
        (zeile ->> 'minuten')::integer, zeile ->> 'taetigkeit',
        coalesce((zeile ->> 'helfer')::boolean, false)
      );
      lauf := lauf + 1;
    end loop;
  end if;

  if p_material is not null then
    delete from public.work_sheet_material where work_sheet_id = p_id;
    lauf := 0;
    for zeile in select * from jsonb_array_elements(p_material) loop
      insert into public.work_sheet_material (
        company_id, work_sheet_id, position, name, menge, einheit, material_id
      ) values (
        betrieb, p_id, lauf, zeile ->> 'name',
        (zeile ->> 'menge')::numeric, nullif(zeile ->> 'einheit', ''),
        -- Nur ein Verweis: was keine Kennung ist, wird weggelassen, statt den
        -- ganzen Schein am Speichern zu hindern.
        case when zeile ->> 'material_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             then (zeile ->> 'material_id')::uuid end
      );
      lauf := lauf + 1;
    end loop;
  end if;

  if p_fotos is not null then
    delete from public.work_sheet_photos where work_sheet_id = p_id;
    lauf := 0;
    for zeile in select * from jsonb_array_elements(p_fotos) loop
      insert into public.work_sheet_photos (
        company_id, work_sheet_id, position, pfad, hash, bytes, geraet_zeit
      ) values (
        betrieb, p_id, lauf, zeile ->> 'pfad', zeile ->> 'hash',
        (zeile ->> 'bytes')::bigint,
        -- Als ISO-Zeichenkette, weil `objektAlsZeile` sie so liefert: die
        -- Umrechnung von Millisekunden steht an EINER Stelle, nicht an zweien.
        (zeile ->> 'geraet_zeit')::timestamptz
      );
      lauf := lauf + 1;
    end loop;
  end if;

  return p_id;
end;
$function$;
