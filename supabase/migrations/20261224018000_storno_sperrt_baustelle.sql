-- Dezember 2026, G4: Storno einer Anzahlung und Schlussrechnung im selben
-- Augenblick.
--
-- WAS VORHER WAR: Die Schlussrechnung prüft beim Anlegen, dass die abgezogene
-- Anzahlung nicht storniert ist; der Storno prüft, dass die Anzahlung auf
-- keiner gültigen Rechnung abgezogen ist. Liefen beide zugleich, sah keine
-- die andere: die Schlussrechnung zog eine stornierte Anzahlung ab — der
-- Kunde bekam sie zweimal, auf der Stornorechnung und auf der Schlussrechnung.
-- Nachgestellt: `tests/supabase/schlussrechnungStornoGleichzeitig.test.ts`.
--
-- JETZT nimmt der Storno dieselbe Sperre je Baustelle wie das Anlegen. Wer
-- zuerst kommt, gilt; der andere sieht dessen Ergebnis und wird mit der
-- vorhandenen Meldung abgewiesen. Damit „Stornieren und neu ausstellen“ und
-- eine gleichzeitige neue Rechnung einander nicht aussperren, nimmt
-- `rechnung_ausstellen` diese Sperre vor dem Nummernzähler.
--
-- Beide Funktionen sonst unverändert: `rechnung_stornieren` aus
-- `20260926101000_rechnung_nur_ueber_funktionen.sql`, `rechnung_ausstellen` als
-- Ersatz einer Stelle im laufenden Text. Signaturen, Meldungen, Nummern und
-- Rechte bleiben; die alte App merkt nichts. Bestehende Belege unberührt.

create or replace function public.rechnung_stornieren(
  p_id uuid,
  p_grund text
) returns void
  language plpgsql
  set search_path = ''
as $$
declare
  getroffen integer;
  baustelle text;
  betrieb text;
begin
  /*
    NEU (Dezember 2026, G4): DIESELBE SPERRE JE BAUSTELLE wie beim Anlegen
    einer Schluss-, Anzahlungs- oder Teilrechnung (`app.vorrechnungen_pruefen`),
    und vor der Prüfung darunter. Erst die Rechnung, dann die Baustelle — wie
    `rechnung_ersetzen` und `rechnung_storno_aufheben`; in umgekehrter Folge
    warteten zwei Vorgänge aufeinander.
  */
  select i.company_id, i.project_number into betrieb, baustelle
    from public.invoices i
   where i.id = p_id and i.company_id = app.betrieb()
     for update;
  if betrieb is not null then
    perform pg_advisory_xact_lock(hashtext('schlussrechnung:' || betrieb || ':'
      || lower(regexp_replace(trim(coalesce(baustelle, '')), '^PR-', '', 'i'))));
  end if;

  if exists (
    select 1
      from public.invoices i
     where i.company_id = app.betrieb()
       and i.id is distinct from p_id
       and i.payment_status is distinct from 'Storniert'
       and i.vorrechnungen @> jsonb_build_array(jsonb_build_object('invoiceId', p_id::text))
  ) then
    raise exception 'Diese Rechnung ist auf einer anderen abgezogen — erst diese stornieren'
      using errcode = '42501';
  end if;

  perform set_config('app.zahlstand', 'ja', true);
  update public.invoices
     set payment_status = 'Storniert',
         cancellation_note = p_grund,
         cancelled_at = now()
   where id = p_id
     and company_id = app.betrieb()
     and payment_status <> 'Storniert';
  /*
    `get diagnostics` LIEST DIE LETZTE ANWEISUNG — deshalb steht es vor dem
    Zurücksetzen des Merkers (siehe `20260919120000_zahlungseingaenge.sql`).
  */
  get diagnostics getroffen = row_count;
  perform set_config('app.zahlstand', '', true);

  if getroffen = 0 then
    if exists (select 1 from public.invoices i
                where i.id = p_id and i.company_id = app.betrieb()) then
      raise exception 'Diese Rechnung ist bereits storniert' using errcode = '22023';
    end if;
    raise exception 'Diese Rechnung gibt es nicht' using errcode = 'P0002';
  end if;

  update public.time_entries t
     set is_billed = false, invoice_number = null
    from public.invoice_coverage c
   where c.invoice_id = p_id and c.art = 'time_entry' and t.id = c.ziel_id;

  update public.material_orders m
     set is_billed = false, invoice_number = null
    from public.invoice_coverage c
   where c.invoice_id = p_id and c.art = 'material_order' and m.id = c.ziel_id;
end;
$$;

revoke all on function public.rechnung_stornieren(uuid, text) from public, anon;
grant execute on function public.rechnung_stornieren(uuid, text) to authenticated, service_role;

/*
  ERST DIE BAUSTELLE, DANN DER NUMMERNZÄHLER. Die Auslöser von `invoices`
  nehmen die Sperre beim Einfügen ohnehin — da ist der Zähler aber schon
  gesperrt. „Stornieren und neu ausstellen“ nimmt sie jetzt beim Storno, also
  vor dem Zähler; in verschiedener Folge warteten die beiden aufeinander, und
  einer bräche ab.

  Als Ersatz im Text aus der Datenbank, nicht als Neufassung aus einer Datei:
  so bleibt alles andere, wie es gerade läuft (Wächter Textersatz, Z-15).
*/
do $ersatz$
declare
  quelle text := pg_get_functiondef('public.rechnung_ausstellen(jsonb,jsonb,jsonb,text,integer,integer,boolean,uuid)'::regprocedure);
  alt constant text := '  lfd := app.rechnungsnummer_ziehen(jahr, p_wunsch);';
  neu constant text := $neu$  -- NEU (Dezember 2026, G4): erst die Baustelle sperren wie der Storno, dann den Zähler.
  perform pg_advisory_xact_lock(hashtext('schlussrechnung:' || betrieb || ':'
    || lower(regexp_replace(trim(coalesce(p_kopf ->> 'project_number', '')), '^PR-', '', 'i'))));
$neu$;
begin
  if (length(quelle) - length(replace(quelle, alt, ''))) <> length(alt) then
    raise exception 'rechnung_ausstellen: die Stelle vor dem Nummernzähler fehlt oder steht mehrfach da';
  end if;
  execute replace(quelle, alt, neu || alt);
end;
$ersatz$;
