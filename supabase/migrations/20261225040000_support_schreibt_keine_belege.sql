-- DER SUPPORT SCHREIBT KEINE SCHEINE UND KEINE RECHNUNGEN — auch nicht an der
-- App vorbei (Durchsicht 23.11.2026, E-S; gefunden beim Bau von Paket 26).
--
-- Zugesagt war es schon: das Band im Einblick sagt es, und die Wege der App
-- (`schein_speichern`, `rechnung_ausstellen`) weisen den Support ab, weil ein
-- Schein ein Beleg mit Unterschrift ist und Rechnungsnummern nur der Betrieb
-- vergibt. Die Schreibregeln der Tabellen kannten aber den Zweig für
-- „Mitarbeiten“: wer die Schnittstelle direkt ansprach, legte einen Schein an,
-- änderte oder verwarf einen fremden Entwurf.
--
-- In den REGELN und nicht im Auslöser: löscht der Support einen Kunden, setzt
-- die Datenbank selbst den Verweis am Beleg zurück. Das läuft an den Regeln
-- vorbei und soll weiter gehen.
--
-- Bleibt gleich: lesen; Zahlungen, Einsätze, Angebote, Lager wie bisher.

alter policy work_sheets_anlegen on public.work_sheets
  with check (company_id = (select app.lesebetrieb())
    and status = 'Entwurf'
    and erstellt_von_uid = (select auth.uid())
    and app.schein_schreibt(erstellt_von_uid));

alter policy work_sheets_aendern on public.work_sheets
  using (company_id = (select app.lesebetrieb()) and app.schein_schreibt(erstellt_von_uid))
  with check (company_id = (select app.lesebetrieb()) and app.schein_schreibt(erstellt_von_uid));

alter policy work_sheet_hours_schreiben on public.work_sheet_hours
  using (company_id = (select app.lesebetrieb()) and app.schein_bearbeitbar(work_sheet_id))
  with check (company_id = (select app.lesebetrieb()) and app.schein_bearbeitbar(work_sheet_id));

alter policy work_sheet_material_schreiben on public.work_sheet_material
  using (company_id = (select app.lesebetrieb()) and app.schein_bearbeitbar(work_sheet_id))
  with check (company_id = (select app.lesebetrieb()) and app.schein_bearbeitbar(work_sheet_id));

alter policy invoices_anlegen on public.invoices
  with check (company_id = (select app.lesebetrieb()) and (select app.ist_buch_oder_spitze()));

alter policy invoice_lines_anlegen on public.invoice_lines
  with check (company_id = (select app.lesebetrieb()) and (select app.ist_buch_oder_spitze()));

alter policy invoice_coverage_anlegen on public.invoice_coverage
  with check (company_id = (select app.lesebetrieb()) and (select app.ist_buch_oder_spitze()));
