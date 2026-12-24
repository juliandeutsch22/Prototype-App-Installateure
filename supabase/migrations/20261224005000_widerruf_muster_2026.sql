/*
  WIDERRUFSBELEHRUNG NACH DEM GELTENDEN MUSTER (24.12.2026).

  WARUM: Anhang I FAGG wurde mit dem Verbraucherrechts-Änderungsgesetz 2026
  (BGBl. I Nr. 59/2026) neu gefasst und gilt nach § 20 FAGG für Verträge, die
  nach dem 30.09.2026 geschlossen werden. Ausgeliefert war der alte Wortlaut,
  weil das RIS beim Bau nicht erreichbar war. Neu sind: kein Telefax mehr in
  der Erklärung, und statt des Satzes über das Formular auf der Webseite der
  Pflichtsatz zur Widerrufsfunktion (§ 13a, Gestaltungshinweis 3). Beide
  Seiten halten denselben Text (`shared/annahmeRecht.ts`, geprüft).

  WAS BLEIBT: Schon erzeugte Links behalten ihren Text (Prüfsumme) — nichts
  wird umgeschrieben. Die Akte zeigt an einem offenen Link, dass er auf der
  alten Fassung beruht; ein vom Betrieb ergänzter Text bleibt seiner, die
  Einstellung weist auf den fehlenden Satz hin.
*/

create or replace function app.annahme_muster(p_art text) returns text
  language sql
  immutable
  set search_path = ''
as $muster$
  select case p_art
    when 'belehrung' then $$Widerrufsbelehrung

Widerrufsrecht

Sie haben das Recht, binnen vierzehn Tagen ohne Angabe von Gründen diesen Vertrag zu widerrufen.

Die Widerrufsfrist beträgt vierzehn Tage ab dem Tag des Vertragsabschlusses.

Um Ihr Widerrufsrecht auszuüben, müssen Sie uns ({unternehmer}) mittels einer eindeutigen Erklärung (z. B. mit der Post versandter Brief oder E-Mail) über Ihren Entschluss, diesen Vertrag zu widerrufen, informieren. Sie können dafür das beigefügte Muster-Widerrufsformular verwenden, das jedoch nicht vorgeschrieben ist. Sie können Ihr Widerrufsrecht auch online unter „Vertrag widerrufen“ auf der Seite dieses Angebots ausüben. Wenn Sie diese Online-Funktion nutzen, übermitteln wir Ihnen auf einem dauerhaften Datenträger (z. B. durch eine E-Mail) unverzüglich eine Eingangsbestätigung mit Informationen zum Inhalt der Widerrufserklärung sowie dem Datum und der Uhrzeit ihres Eingangs.

Zur Wahrung der Widerrufsfrist reicht es aus, dass Sie die Mitteilung über die Ausübung des Widerrufsrechts vor Ablauf der Widerrufsfrist absenden.

Folgen des Widerrufs

Wenn Sie diesen Vertrag widerrufen, haben wir Ihnen alle Zahlungen, die wir von Ihnen erhalten haben, einschließlich der Lieferkosten (mit Ausnahme der zusätzlichen Kosten, die sich daraus ergeben, dass Sie eine andere Art der Lieferung als die von uns angebotene, günstigste Standardlieferung gewählt haben), unverzüglich und spätestens binnen vierzehn Tagen ab dem Tag zurückzuzahlen, an dem die Mitteilung über Ihren Widerruf dieses Vertrags bei uns eingegangen ist. Für diese Rückzahlung verwenden wir dasselbe Zahlungsmittel, das Sie bei der ursprünglichen Transaktion eingesetzt haben, es sei denn, mit Ihnen wurde ausdrücklich etwas anderes vereinbart; in keinem Fall werden Ihnen wegen dieser Rückzahlung Entgelte berechnet.

Haben Sie verlangt, dass die Dienstleistungen während der Widerrufsfrist beginnen soll, so haben Sie uns einen angemessenen Betrag zu zahlen, der dem Anteil der bis zu dem Zeitpunkt, zu dem Sie uns von der Ausübung des Widerrufsrechts hinsichtlich dieses Vertrags unterrichten, bereits erbrachten Dienstleistungen im Vergleich zum Gesamtumfang der im Vertrag vorgesehenen Dienstleistungen entspricht.$$
    when 'formular' then $$Muster-Widerrufsformular

(Wenn Sie den Vertrag widerrufen wollen, dann füllen Sie bitte dieses Formular aus und senden Sie es zurück)

– An {unternehmer}:

– Hiermit widerrufe(n) ich/wir (*) den von mir/uns (*) abgeschlossenen Vertrag über den Kauf der folgenden Waren (*)/die Erbringung der folgenden Dienstleistung (*)

– Bestellt am (*)/erhalten am (*)

– Name des/der Verbraucher(s)

– Anschrift des/der Verbraucher(s)

– Unterschrift des/der Verbraucher(s) (nur bei Mitteilung auf Papier)

– Datum

(*) Unzutreffendes streichen.$$
    when 'fassung' then 'Muster nach Anhang I FAGG in der Fassung BGBl. I Nr. 59/2026 (Verträge ab 1.10.2026)'
  end
$muster$;
revoke all on function app.annahme_muster(text) from public, anon;
grant execute on function app.annahme_muster(text) to authenticated, service_role;

/* Fehlt der Pflichtsatz zur Widerrufsfunktion? Dieselbe Regel wie `belehrungVeraltet`. */
create or replace function app.belehrung_veraltet(p_text text) returns boolean
  language sql
  immutable
  set search_path = ''
as $$
  select position('Sie können Ihr Widerrufsrecht auch online unter'
                  in regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')) = 0
$$;
revoke all on function app.belehrung_veraltet(text) from public, anon;
grant execute on function app.belehrung_veraltet(text) to authenticated, service_role;

/* Vom Endstand (20261130080000); geändert ist nur `musterFassung`. */
create or replace function app.angebot_link_recht(q public.quotes, p_angaben jsonb) returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  c public.companies;
  k public.customers;
  verbraucher boolean;
  unternehmer text;
  pdf public.annahme_agb_dateien;
  agb jsonb := null;
begin
  select * into c from public.companies where id = q.company_id;
  select * into k from public.customers where id = q.customer_id and company_id = q.company_id;
  verbraucher := case when k.id is null then true else app.kunde_ist_verbraucher(k.kundenart, k.vat_id) end;
  unternehmer := app.annahme_unternehmer(p_angaben, c.beleg_mail_antwort);
  if c.annahme_agb_pdf is not null then
    select * into pdf from public.annahme_agb_dateien d where d.company_id = q.company_id and d.sha256 = c.annahme_agb_pdf;
  end if;
  if c.annahme_agb_text is not null or pdf.id is not null then
    agb := jsonb_strip_nulls(jsonb_build_object(
      'text', c.annahme_agb_text,
      'pdf', case when pdf.id is not null then jsonb_build_object('sha256', pdf.sha256, 'name', pdf.name, 'bytes', pdf.bytes) end));
  end if;
  return jsonb_build_object(
    'verbraucher', verbraucher,
    'agb', agb,
    'belehrung', case when verbraucher then replace(coalesce(c.annahme_belehrung, app.annahme_muster('belehrung')), '{unternehmer}', unternehmer) end,
    'formular', case when verbraucher then replace(app.annahme_muster('formular'), '{unternehmer}', unternehmer) end,
    -- Ein ergänzter Text auf der alten Fassung trägt die neue Angabe nicht: sie wäre falsch.
    'musterFassung', case when verbraucher and (c.annahme_belehrung is null or not app.belehrung_veraltet(c.annahme_belehrung))
                          then app.annahme_muster('fassung') end,
    'belehrungEigen', verbraucher and c.annahme_belehrung is not null);
end;
$$;
revoke all on function app.angebot_link_recht(public.quotes, jsonb) from public, anon, authenticated;

/* Vom Endstand (20261130080000); dazu kommt nur `belehrung_veraltet`. */
create or replace function public.angebot_links_stand(p_angebot uuid) returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  q public.quotes;
begin
  if not ((select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze())) then
    raise exception 'Annahme-Links liest, wer die Angebote liest' using errcode = '42501';
  end if;
  select * into q from public.quotes where id = p_angebot and company_id = (select app.lesebetrieb());
  if q.id is null then raise exception 'Angebot nicht gefunden' using errcode = 'P0002'; end if;
  return (
    select coalesce(jsonb_agg(
             to_jsonb(l) - array['schluessel_hash', 'schnappschuss', 'anfragen_fenster_ab', 'anfragen_im_fenster']
             || jsonb_build_object('zustand', app.angebot_link_zustand(l, q),
                                   'neuere_fassung', app.angebot_link_neuere_fassung(l),
                                   -- A-3: warum der Link nicht mehr gilt, steht in der Akte.
                                   'fremde_baustelle', app.angebot_fremde_baustelle(q),
                                   -- K-4: Rechtstexte, Bestätigungen, Frist.
                                   'fassung', coalesce((l.schnappschuss ->> 'fassung')::integer, 1),
                                   'verbraucher', (l.schnappschuss -> 'recht' ->> 'verbraucher') = 'true',
                                   -- Die Belehrung im Link beruht noch auf dem Muster bis 30.09.2026.
                                   'belehrung_veraltet', (l.schnappschuss -> 'recht' ->> 'verbraucher') = 'true'
                                                         and app.belehrung_veraltet(l.schnappschuss -> 'recht' ->> 'belehrung'),
                                   'mit_agb', jsonb_typeof(l.schnappschuss -> 'recht' -> 'agb') = 'object',
                                   'frist_ende', case when (l.schnappschuss -> 'recht' ->> 'verbraucher') = 'true'
                                                      then app.ruecktritt_frist_ende(l.angenommen_am) end,
                                   'widerruf_bis', app.angebot_link_widerruf_bis(l),
                                   'zurueckgenommen_am', case when l.angenommen_am is not null
                                                                and q.annahme_zurueckgenommen_am >= l.angenommen_am
                                                              then q.annahme_zurueckgenommen_am end,
                                   'bestaetigung', case when l.angenommen_am is not null then app.annahme_mail_stand(l, 'annahme') end,
                                   'widerruf_bestaetigung', case when l.vertrag_widerrufen_am is not null
                                                                 then app.annahme_mail_stand(l, 'widerruf') end)
             order by l.erzeugt_am desc, l.id), '[]'::jsonb)
      from public.angebot_links l
     where l.company_id = q.company_id and l.quote_id = q.id);
end;
$$;
revoke all on function public.angebot_links_stand(uuid) from public, anon;
grant execute on function public.angebot_links_stand(uuid) to authenticated;
