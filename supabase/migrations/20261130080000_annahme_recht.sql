/*
  ANNAHME PER LINK RECHTSSICHER (Durchsicht 23.11.2026: A-9, D2-C13, N-A-1 / E-F20;
  Kanzleirecherche K-4 und K-8, entschieden am 29.11.2026: „nach Recherche bauen“).

  WAS SICH ÄNDERT:
  1. Einstellungen je Betrieb (`companies`): Geschäftsbedingungen als Text
     und/oder PDF (kein Mustertext von Senklot — Vertragsgestaltung liegt beim
     Betrieb), die Rücktrittsbelehrung (leer = Muster nach Anhang I FAGG).
     Das PDF liegt in `annahme_agb_dateien`, je Inhalt einmal (SHA-256) und nie
     überschrieben: ein Link zeigt die Datei, die bei seinem Erzeugen galt.
  2. Der Schnappschuss eines NEUEN Links trägt `fassung: 2` und `recht`:
     Verbraucher ja/nein (Kundenart „privat“, oder ohne Angabe und ohne UID —
     dieselbe Regel wie `istUnternehmerKunde` für die Verzugszinsen), AGB,
     gefüllte Belehrung und Formular. Alles davon ist Teil des Texts, über den
     die Prüfsumme läuft. Alte Links (`fassung: 1`) bleiben, wie sie sind.
  3. Annahme mit E-Mail (Pflicht für Verbraucher), „gelesen“ und dem freiwilligen
     Verlangen nach § 10 FAGG: neue Überladung `angebot_link_annehmen` mit
     sieben Angaben. Die bisherige mit vier bleibt (Regel 14: eine noch nicht
     neu ausgelieferte Edge Function nimmt weiter an wie bisher).
  4. Rücktrittsfunktion nach § 13a FAGG: `angebot_link_vertrag_widerrufen` —
     nur mit dem Schlüssel des Links (über die Edge Function, wie die Annahme),
     im Rate-Limit des Links, solange die Frist läuft.
  5. Zustände: nach „Annahme zurücknehmen“ meldet der Link `zurueckgenommen`
     statt weiter `angenommen` (N-A-1), nach einem Widerruf `vertrag_widerrufen`.
     Der Nachweis der Annahme (Name, Unterschrift, Zeitpunkt) bleibt gespeichert.
  6. Bestätigung (§ 7 Abs 3) und Eingangsbestätigung (§ 13a) gehen über den
     Weg des Belegversands: Protokoll in `beleg_versand` (Arten `annahme`,
     `widerruf`), dasselbe Rate-Limit je Betrieb, Antwortadresse des Betriebs.
  7. Für das Büro: Widerrufe auf der Startseite, bis die Annahme zurückgenommen
     ist; der früheste Arbeitsbeginn ohne Verlangen für die Planung.
  8. Datenauskunft und Löschung: E-Mail und Name des Widerrufs.

  Wiederholt einspielbar (`create or replace`, `if not exists`).
*/

-- ---------------------------------------------------------------------------
-- 1. Einstellungen je Betrieb
-- ---------------------------------------------------------------------------

alter table public.companies
  add column if not exists annahme_agb_text text,
  add column if not exists annahme_agb_pdf text,
  add column if not exists annahme_belehrung text;

alter table public.companies drop constraint if exists companies_annahme_agb_text;
alter table public.companies add constraint companies_annahme_agb_text
  check (annahme_agb_text is null or char_length(btrim(annahme_agb_text)) between 1 and 60000);
alter table public.companies drop constraint if exists companies_annahme_belehrung;
alter table public.companies add constraint companies_annahme_belehrung
  check (annahme_belehrung is null or char_length(btrim(annahme_belehrung)) between 1 and 20000);
alter table public.companies drop constraint if exists companies_annahme_agb_pdf;
alter table public.companies add constraint companies_annahme_agb_pdf
  check (annahme_agb_pdf is null or annahme_agb_pdf ~ '^[0-9a-f]{64}$');

comment on column public.companies.annahme_agb_text is
  'K-4: Geschäftsbedingungen des Betriebs als Text — stehen auf der Annahmeseite und im Schnappschuss neuer Links. Kein Mustertext von Senklot.';
comment on column public.companies.annahme_agb_pdf is
  'K-4: SHA-256 der Geschäftsbedingungen als PDF in annahme_agb_dateien.';
comment on column public.companies.annahme_belehrung is
  'K-4: Rücktrittsbelehrung für Verbraucher als Vorlage mit {unternehmer}; leer = Muster nach Anhang I FAGG (app.annahme_muster).';

create table if not exists public.annahme_agb_dateien (
  id          uuid primary key default gen_random_uuid(),
  company_id  text not null references public.companies(id) on delete cascade,
  sha256      text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  name        text not null check (char_length(name) between 1 and 120),
  bytes       integer not null check (bytes between 5 and 2097152),
  inhalt      bytea not null,
  angelegt_am timestamptz not null default now(),
  unique (company_id, sha256)
);

comment on table public.annahme_agb_dateien is
  'K-4: Geschäftsbedingungen als PDF, je Inhalt einmal und nie überschrieben — ein Annahme-Link zeigt die Datei, die bei seinem Erzeugen galt (Schnappschuss trägt die Prüfsumme).';

alter table public.annahme_agb_dateien enable row level security;
revoke all on public.annahme_agb_dateien from anon, authenticated;
-- Lesen nur über `annahme_agb_datei` und die Edge Function; geschrieben wird nur über `annahme_agb_speichern`.
drop policy if exists annahme_agb_dateien_lesen on public.annahme_agb_dateien;
create policy annahme_agb_dateien_lesen on public.annahme_agb_dateien
  for select using (
    company_id = (select app.lesebetrieb())
    and ((select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze())));
grant select (id, company_id, sha256, name, bytes, angelegt_am) on public.annahme_agb_dateien to authenticated;

drop trigger if exists annahme_agb_dateien_kein_support on public.annahme_agb_dateien;
create trigger annahme_agb_dateien_kein_support
  before insert or update or delete on public.annahme_agb_dateien
  for each row execute function app.support_niemals();

-- Ein Verweis auf eine Datei, die es im Betrieb nicht gibt, wird nicht gespeichert.
create or replace function app.annahme_agb_pruefen() returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
begin
  if new.annahme_agb_pdf is not null and new.annahme_agb_pdf is distinct from old.annahme_agb_pdf
     and not exists (select 1 from public.annahme_agb_dateien d
                      where d.company_id = new.id and d.sha256 = new.annahme_agb_pdf) then
    raise exception 'Diese AGB-Datei gibt es in diesem Betrieb nicht — bitte erneut hochladen' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function app.annahme_agb_pruefen() from public, anon;

drop trigger if exists companies_annahme_agb on public.companies;
create trigger companies_annahme_agb
  before update of annahme_agb_pdf on public.companies
  for each row execute function app.annahme_agb_pruefen();

/*
  Das PDF hochladen: nur die Spitze (wie die übrigen Einstellungen des
  Betriebs). Derselbe Inhalt ein zweites Mal ist dieselbe Zeile.
*/
create or replace function public.annahme_agb_speichern(p_name text, p_inhalt text) returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  betrieb text := (select app.lesebetrieb());
  roh bytea;
  summe text;
  name text := btrim(coalesce(p_name, ''));
begin
  if app.hat_rolle(array['Geschäftsführung', 'Administrator']) is not true or betrieb is null then
    raise exception 'Die Geschäftsbedingungen legt die Geschäftsführung fest' using errcode = '42501';
  end if;
  begin
    roh := decode(coalesce(p_inhalt, ''), 'base64');
  exception when others then
    raise exception 'Die Datei ist nicht lesbar' using errcode = '22023';
  end;
  if roh is null or length(roh) < 5 or substring(roh from 1 for 5) <> convert_to('%PDF-', 'UTF8') then
    raise exception 'Die Datei ist kein PDF' using errcode = '22023';
  end if;
  if length(roh) > 2097152 then
    raise exception 'Die Datei ist größer als 2 MB' using errcode = '22023';
  end if;
  name := left(regexp_replace(case when name = '' then 'AGB.pdf' else name end, '[\r\n/\\]', '_', 'g'), 120);
  summe := encode(sha256(roh), 'hex');
  insert into public.annahme_agb_dateien (company_id, sha256, name, bytes, inhalt)
  values (betrieb, summe, name, length(roh), roh)
  on conflict (company_id, sha256) do nothing;
  update public.companies set annahme_agb_pdf = summe where id = betrieb;
  return jsonb_build_object('sha256', summe, 'name', (select d.name from public.annahme_agb_dateien d
                                                       where d.company_id = betrieb and d.sha256 = summe),
                            'bytes', length(roh));
end;
$$;
revoke all on function public.annahme_agb_speichern(text, text) from public, anon;
grant execute on function public.annahme_agb_speichern(text, text) to authenticated;

/* Eine Datei des eigenen Betriebs lesen — für die Einstellungen und das Büro (lesend). */
create or replace function public.annahme_agb_datei(p_sha256 text) returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  d public.annahme_agb_dateien;
begin
  if not ((select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze())) then
    raise exception 'Die Geschäftsbedingungen liest, wer die Angebote liest' using errcode = '42501';
  end if;
  select * into d from public.annahme_agb_dateien x
   where x.company_id = (select app.lesebetrieb()) and x.sha256 = p_sha256;
  if d.id is null then raise exception 'Diese Datei gibt es nicht' using errcode = 'P0002'; end if;
  return jsonb_build_object('name', d.name, 'bytes', d.bytes, 'inhalt', encode(d.inhalt, 'base64'));
end;
$$;
revoke all on function public.annahme_agb_datei(text) from public, anon;
grant execute on function public.annahme_agb_datei(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Verbraucher, Muster, Platzhalter
-- ---------------------------------------------------------------------------

/*
  Wie `istUnternehmerKunde` (`src/lib/uid.ts`, Verzugszinsen): die Kundenart
  entscheidet; ohne Angabe ist Unternehmer, wer eine UID hat. Ohne Kunde gilt
  Verbraucher — die sichere Seite. `tests/supabase/annahmeRecht.test.ts`
  misst beide Regeln an denselben Fällen.
*/
create or replace function app.kunde_ist_verbraucher(p_kundenart text, p_vat_id text) returns boolean
  language sql
  immutable
  set search_path = ''
as $$
  select case
    when p_kundenart = 'unternehmen' then false
    when p_kundenart = 'privat' then true
    else upper(regexp_replace(coalesce(p_vat_id, ''), '[\s.-]', '', 'g')) = ''
  end
$$;
revoke all on function app.kunde_ist_verbraucher(text, text) from public, anon;

/*
  Die Muster nach Anhang I FAGG — derselbe Wortlaut wie `MUSTER_BELEHRUNG`
  und `MUSTER_FORMULAR` in `shared/annahmeRecht.ts` (Prüfung: Text gleich).
  Wortlaut des bisherigen Anhang I (BGBl. I Nr. 33/2014, bis 30.09.2026);
  gegen die RIS-Fassung ab 1.10.2026 abzugleichen.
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

Um Ihr Widerrufsrecht auszuüben, müssen Sie uns ({unternehmer}) mittels einer eindeutigen Erklärung (z. B. ein mit der Post versandter Brief, Telefax oder E-Mail) über Ihren Entschluss, diesen Vertrag zu widerrufen, informieren. Sie können dafür das beigefügte Muster-Widerrufsformular verwenden, das jedoch nicht vorgeschrieben ist. Sie können das Muster-Widerrufsformular oder eine andere eindeutige Erklärung auch auf unserer Webseite (Funktion „Vertrag widerrufen“ auf der Seite dieses Angebots) elektronisch ausfüllen und übermitteln. Machen Sie von dieser Möglichkeit Gebrauch, so werden wir Ihnen unverzüglich (z. B. per E-Mail) eine Bestätigung über den Eingang eines solchen Widerrufs übermitteln.

Zur Wahrung der Widerrufsfrist reicht es aus, dass Sie die Mitteilung über die Ausübung des Widerrufsrechts vor Ablauf der Widerrufsfrist absenden.

Folgen des Widerrufs

Wenn Sie diesen Vertrag widerrufen, haben wir Ihnen alle Zahlungen, die wir von Ihnen erhalten haben, einschließlich der Lieferkosten (mit Ausnahme der zusätzlichen Kosten, die sich daraus ergeben, dass Sie eine andere Art der Lieferung als die von uns angebotene, günstigste Standardlieferung gewählt haben), unverzüglich und spätestens binnen vierzehn Tagen ab dem Tag zurückzuzahlen, an dem die Mitteilung über Ihren Widerruf dieses Vertrags bei uns eingegangen ist. Für diese Rückzahlung verwenden wir dasselbe Zahlungsmittel, das Sie bei der ursprünglichen Transaktion eingesetzt haben, es sei denn, mit Ihnen wurde ausdrücklich etwas anderes vereinbart; in keinem Fall werden Ihnen wegen dieser Rückzahlung Entgelte berechnet.

Haben Sie verlangt, dass die Dienstleistungen während der Widerrufsfrist beginnen soll, so haben Sie uns einen angemessenen Betrag zu zahlen, der dem Anteil der bis zu dem Zeitpunkt, zu dem Sie uns von der Ausübung des Widerrufsrechts hinsichtlich dieses Vertrags unterrichten, bereits erbrachten Dienstleistungen im Vergleich zum Gesamtumfang der im Vertrag vorgesehenen Dienstleistungen entspricht.$$
    when 'formular' then $$Muster-Widerrufsformular

(Wenn Sie den Vertrag widerrufen wollen, dann füllen Sie bitte dieses Formular aus und senden Sie es zurück.)

– An {unternehmer}:

– Hiermit widerrufe(n) ich/wir (*) den von mir/uns (*) abgeschlossenen Vertrag über den Kauf der folgenden Waren (*)/die Erbringung der folgenden Dienstleistung (*)

– Bestellt am (*)/erhalten am (*)

– Name des/der Verbraucher(s)

– Anschrift des/der Verbraucher(s)

– Unterschrift des/der Verbraucher(s) (nur bei Mitteilung auf Papier)

– Datum

(*) Unzutreffendes streichen.$$
    when 'fassung' then 'Muster nach Anhang I FAGG, BGBl. I Nr. 33/2014 (Wortlaut bis 30.09.2026)'
  end
$muster$;
revoke all on function app.annahme_muster(text) from public, anon;
grant execute on function app.annahme_muster(text) to authenticated, service_role;

/*
  `{unternehmer}`: Name, Anschrift, Kontaktzeile — und die Antwortadresse,
  wenn sie dort nicht schon steht. Dieselbe Regel wie `unternehmerAngabe`.
*/
create or replace function app.annahme_unternehmer(p_angaben jsonb, p_mail text) returns text
  language sql
  immutable
  set search_path = ''
as $$
  with w as (
    select btrim(coalesce(p_angaben ->> 'name', '')) as name,
           coalesce(nullif(btrim(coalesce(p_angaben ->> 'addressLine', '')), ''),
                    nullif(concat_ws(', ',
                      nullif(btrim(coalesce(p_angaben ->> 'strasse', '')), ''),
                      nullif(concat_ws(' ', nullif(btrim(coalesce(p_angaben ->> 'plz', '')), ''),
                                            nullif(btrim(coalesce(p_angaben ->> 'ort', '')), '')), '')), ''), '') as anschrift,
           btrim(coalesce(p_angaben ->> 'contactLine', '')) as kontakt,
           btrim(coalesce(p_mail, '')) as mail
  )
  select concat_ws(', ',
           nullif(name, ''), nullif(anschrift, ''), nullif(kontakt, ''),
           case when mail <> '' and position(lower(mail) in lower(kontakt)) = 0 then 'E-Mail: ' || mail end)
    from w
$$;
revoke all on function app.annahme_unternehmer(jsonb, text) from public, anon;
grant execute on function app.annahme_unternehmer(jsonb, text) to authenticated, service_role;

/*
  Die Rücktrittsfrist (14 Tage ab Vertragsabschluss, der Tag des Abschlusses
  zählt nicht mit). Fällt ihr letzter Tag auf Samstag, Sonntag oder einen
  Feiertag, gilt der nächste Werktag — die sichere Seite: so weist die
  Rücktrittsfunktion keinen Widerruf ab, der vielleicht noch rechtzeitig war,
  und die Planung beginnt nicht zu früh.
*/
create or replace function app.ruecktritt_frist_ende(p_abschluss timestamptz) returns date
  language plpgsql
  immutable
  set search_path = ''
as $$
declare
  d date := (p_abschluss at time zone 'Europe/Vienna')::date + 14;
begin
  if p_abschluss is null then return null; end if;
  while extract(isodow from d) in (6, 7) or app.ist_feiertag(d) loop
    d := d + 1;
  end loop;
  return d;
end;
$$;
revoke all on function app.ruecktritt_frist_ende(timestamptz) from public, anon;

/* Der Teil `recht` eines neuen Schnappschusses — aus den Einstellungen von heute und den Firmendaten des Versands. */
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
    'musterFassung', case when verbraucher then app.annahme_muster('fassung') end,
    'belehrungEigen', verbraucher and c.annahme_belehrung is not null);
end;
$$;
revoke all on function app.angebot_link_recht(public.quotes, jsonb) from public, anon, authenticated;

/*
  NEU: `fassung: 2` mit `recht` (A-9). Angebot, Kunde und Firmendaten wie
  bisher — der Vergleich „geändert“ (`angebot_link_zustand`) liest weiter
  nur `angebot` und meldet einen offenen Link deshalb nicht als geändert.
*/
create or replace function app.angebot_link_schnappschuss(q public.quotes) returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  angaben jsonb;
begin
  select s.angaben into angaben
    from public.aussteller_staende s
   where s.id = coalesce(q.aussteller_stand, app.aussteller_stand(q.company_id));
  return jsonb_build_object(
    'fassung', 2,
    'angebot', app.angebot_link_inhalt(q),
    'kunde', (select jsonb_build_object('name', k.name, 'address', k.address, 'vatId', k.vat_id)
                from public.customers k where k.id = q.customer_id and k.company_id = q.company_id),
    'aussteller', coalesce(angaben, '{}'::jsonb),
    'recht', app.angebot_link_recht(q, coalesce(angaben, '{}'::jsonb)));
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Annahme und Widerruf am Link
-- ---------------------------------------------------------------------------

alter table public.angebot_links
  add column if not exists angenommen_email text,
  add column if not exists rechtstexte_gelesen boolean,
  add column if not exists vorzeitig_verlangt boolean,
  add column if not exists vertrag_widerrufen_am timestamptz,
  add column if not exists widerruf_name text,
  add column if not exists widerruf_email text,
  add column if not exists widerruf_gemeldet_am timestamptz;

alter table public.angebot_links drop constraint if exists angebot_links_widerruf;
alter table public.angebot_links add constraint angebot_links_widerruf
  check (vertrag_widerrufen_am is null or (angenommen_am is not null and widerruf_name is not null));

comment on column public.angebot_links.angenommen_email is 'K-4: E-Mail des Kunden für die Bestätigung (§ 7 Abs 3 FAGG) und den Widerruf (§ 13a).';
comment on column public.angebot_links.rechtstexte_gelesen is 'K-4: Kästchen „gelesen“ angekreuzt; leer = Annahme über den alten Weg ohne Rechtstexte.';
comment on column public.angebot_links.vorzeitig_verlangt is 'K-4: Verlangen nach § 10 FAGG (Beginn vor Ablauf der Rücktrittsfrist); leer = kein Verbraucher oder alter Weg.';
comment on column public.angebot_links.vertrag_widerrufen_am is 'K-4: Widerruf des Kunden über die Rücktrittsfunktion (§ 13a FAGG).';

/*
  Der Zustand — NEU (N-A-1, K-4): `vertrag_widerrufen` vor allem anderen, und
  `zurueckgenommen`, wenn der Betrieb die Annahme nach diesem Link
  zurückgenommen hat. Ausnahme: das Angebot ist inzwischen wieder angenommen,
  ohne dass ein späterer Link es war (interne Annahme nach der Rücknahme) —
  dann gilt die Annahme wieder, und der Link sagt das.
*/
create or replace function app.angebot_link_zustand(l public.angebot_links, q public.quotes) returns text
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select case
    when l.vertrag_widerrufen_am is not null then 'vertrag_widerrufen'
    when l.angenommen_am is not null
         and q.annahme_zurueckgenommen_am is not null and q.annahme_zurueckgenommen_am >= l.angenommen_am
         and (q.status is distinct from 'Angenommen'
              or exists (select 1 from public.angebot_links x
                          where x.quote_id = l.quote_id and x.id <> l.id and x.angenommen_am > l.angenommen_am))
      then 'zurueckgenommen'
    when l.angenommen_am is not null then 'angenommen'
    when l.abgelehnt_am is not null then 'abgelehnt'
    when l.widerrufen_am is not null then 'widerrufen'
    when (now() at time zone 'Europe/Vienna')::date > l.gueltig_bis then 'abgelaufen'
    when q.id is null or q.status is distinct from 'Versendet' then 'gegenstandslos'
    -- A-3: der Baustelle eines anderen Kunden zugeordnet — der Kunde sieht „gilt nicht mehr“ statt eines Fehlers.
    when app.angebot_fremde_baustelle(q) is not null then 'gegenstandslos'
    when exists (select 1 from public.quotes x
                  where x.id in (select app.angebot_fassungen(q.id))
                    and x.id <> q.id and x.status = 'Angenommen') then 'gegenstandslos'
    -- A4: eine Fassung, die nach diesem Link entstand, überholt ihn.
    when app.angebot_link_neuere_fassung(l) is not null then 'neuere_fassung'
    -- A14: ein leeres Angebot (Link aus der Zeit vor A5) wird nicht angenommen.
    when not app.angebot_hat_position(q.id) then 'gegenstandslos'
    when app.angebot_link_inhalt(q) is distinct from l.schnappschuss -> 'angebot' then 'geaendert'
    else 'offen'
  end
$$;

/*
  Was der Kunde sieht — wie bisher, dazu die beiden neuen Zustände. Sie
  bleiben mindestens 30 Tage nach dem letzten Ereignis lesbar; die
  Rücktrittsfrist (höchstens 14 Tage und ein langes Wochenende) liegt darin.
*/
create or replace function app.angebot_link_kundensicht(l public.angebot_links, q public.quotes) returns text
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  zustand text;
  heute date := (now() at time zone 'Europe/Vienna')::date;
begin
  if l.id is null or app.betrieb_ruht(l.company_id)
     or not app.modul_aktiv(l.company_id, 'angebote.online_annahme') then
    return null;
  end if;
  zustand := app.angebot_link_zustand(l, q);
  if zustand in ('offen', 'neuere_fassung') then
    return zustand;
  end if;
  if zustand = 'angenommen'
     and heute <= greatest(l.gueltig_bis, (l.angenommen_am at time zone 'Europe/Vienna')::date + 30) then
    return zustand;
  end if;
  if zustand = 'zurueckgenommen'
     and heute <= greatest(l.gueltig_bis,
                           (greatest(l.angenommen_am, q.annahme_zurueckgenommen_am) at time zone 'Europe/Vienna')::date + 30) then
    return zustand;
  end if;
  if zustand = 'vertrag_widerrufen'
     and heute <= greatest(l.gueltig_bis, (l.vertrag_widerrufen_am at time zone 'Europe/Vienna')::date + 30) then
    return zustand;
  end if;
  if zustand = 'abgelehnt'
     and heute <= greatest(l.gueltig_bis, (l.abgelehnt_am at time zone 'Europe/Vienna')::date + 30) then
    return zustand;
  end if;
  return null;
end;
$$;

/* Bis wann der Kunde über die Seite widerrufen kann — nur bei Verbrauchern mit Rechtstexten (`fassung` ab 2). */
create or replace function app.angebot_link_widerruf_bis(l public.angebot_links) returns date
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select case
    when l.angenommen_am is not null and l.vertrag_widerrufen_am is null
         and coalesce((l.schnappschuss ->> 'fassung')::integer, 1) >= 2
         and (l.schnappschuss -> 'recht' ->> 'verbraucher') = 'true'
         and (now() at time zone 'Europe/Vienna')::date <= app.ruecktritt_frist_ende(l.angenommen_am)
      then app.ruecktritt_frist_ende(l.angenommen_am)
  end
$$;
revoke all on function app.angebot_link_widerruf_bis(public.angebot_links) from public, anon, authenticated;

/* Hat die (Eingangs-)Bestätigung den Mailserver erreicht? Aus dem Protokoll des Belegversands. */
create or replace function app.annahme_mail_stand(l public.angebot_links, p_art text) returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select jsonb_build_object('zustand', v.zustand, 'am', coalesce(v.erledigt_am, v.angefragt_am), 'fehler', v.fehler)
    from public.beleg_versand v
   where v.quote_id = l.quote_id and v.art = p_art
     and v.angefragt_am >= case p_art when 'widerruf' then l.vertrag_widerrufen_am else l.angenommen_am end
   order by (v.zustand = 'versendet') desc, v.angefragt_am desc
   limit 1
$$;
revoke all on function app.annahme_mail_stand(public.angebot_links, text) from public, anon, authenticated;

/*
  Die Antwort an die Seite — wie bisher; für die entschiedenen Zustände dazu,
  was die Seite nach K-8 sagt (nur Schlüssel mit Wert: ein alter Link ohne
  Rechtstexte antwortet genau wie bisher). Der interne Grund einer Rücknahme
  geht NICHT hinaus.
*/
create or replace function app.angebot_link_antwort(l public.angebot_links, p_zustand text) returns jsonb
  language sql
  stable
  security definer
  set search_path = ''
as $$
  select case when p_zustand = 'neuere_fassung' then
    jsonb_build_object(
      'zustand', p_zustand,
      'firma', l.schnappschuss -> 'aussteller' ->> 'name',
      'angebot', l.schnappschuss -> 'angebot' ->> 'quoteNumber')
  else
    jsonb_build_object(
      'zustand', p_zustand,
      'gueltig_bis', l.gueltig_bis,
      'schnappschuss', l.schnappschuss,
      'pruefsumme', l.schnappschuss_hash)
    || case
         when p_zustand in ('angenommen', 'zurueckgenommen', 'vertrag_widerrufen') then
           jsonb_build_object('entschieden_am', l.angenommen_am, 'name', l.angenommen_name)
           || jsonb_strip_nulls(jsonb_build_object(
                'email', l.angenommen_email,
                'widerruf_bis', app.angebot_link_widerruf_bis(l),
                'bestaetigung', app.annahme_mail_stand(l, 'annahme') ->> 'zustand',
                'zurueckgenommen_am', case when p_zustand = 'zurueckgenommen' then
                  (select q.annahme_zurueckgenommen_am from public.quotes q where q.id = l.quote_id) end,
                'widerrufen_am', l.vertrag_widerrufen_am,
                'widerruf_name', l.widerruf_name,
                'widerruf_email', l.widerruf_email,
                'widerruf_bestaetigung', case when l.vertrag_widerrufen_am is not null then
                  app.annahme_mail_stand(l, 'widerruf') ->> 'zustand' end))
         when p_zustand = 'abgelehnt' then jsonb_build_object('entschieden_am', l.abgelehnt_am, 'name', l.abgelehnt_name)
         else '{}'::jsonb
       end
  end
$$;

/*
  DER KERN DER ANNAHME — der Rumpf von `angebot_link_annehmen` vom Endstand
  (pg_get_functiondef, Paket 3), dazu die Rechtstexte. `p_recht_pruefen`:
  die neue Überladung prüft E-Mail und „gelesen“; die alte (vier Angaben)
  nimmt an wie bisher, damit eine noch nicht neu ausgelieferte Edge Function
  weiter funktioniert (Regel 14) — sie hält dann nichts dazu fest.
*/
create or replace function app.angebot_link_annehmen_kern(
  p_hash text, p_name text, p_unterschrift text, p_bestaetigt boolean,
  p_email text, p_gelesen boolean, p_verlangt boolean, p_recht_pruefen boolean)
returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  l public.angebot_links;
  q public.quotes;
  zustand text;
  name text := btrim(coalesce(p_name, ''));
  email text := nullif(btrim(coalesce(p_email, '')), '');
  recht jsonb;
  verbraucher boolean;
  braucht_gelesen boolean;
  von text;
  vorher jsonb;
  quote_alt jsonb;
  projekt_alt jsonb;
  nummer text;
  neue_baustelle boolean;
  projekt public.projects;
  f record;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select * into l from public.angebot_links where schluessel_hash = p_hash;
  if l.id is null then
    return null;
  end if;
  perform app.angebot_fassungen_sperren(l.quote_id);
  select * into l from public.angebot_links where id = l.id for update;
  select * into q from public.quotes where id = l.quote_id;
  zustand := app.angebot_link_kundensicht(l, q);
  if zustand is null then
    return null;
  end if;
  if not app.angebot_link_anfrage_zaehlen(l.id) then
    return jsonb_build_object('zustand', 'zu_viele');
  end if;
  if zustand <> 'offen' then
    return app.angebot_link_antwort(l, zustand) || jsonb_build_object('neu', false);
  end if;

  if p_bestaetigt is not true then
    raise exception 'Ohne die Bestätigung „verbindlich annehmen“ wird nicht angenommen' using errcode = '22023';
  end if;
  if char_length(name) < 2 or char_length(name) > 120 then
    raise exception 'Bitte den Namen angeben (2 bis 120 Zeichen)' using errcode = '22023';
  end if;
  if p_unterschrift is null or char_length(p_unterschrift) > 500000
     or p_unterschrift !~ '^data:image/png;base64,[A-Za-z0-9+/]+=*$' then
    raise exception 'Die Unterschrift fehlt oder ist kein Bild' using errcode = '22023';
  end if;

  -- K-4: die Rechtstexte des Schnappschusses — nur ab `fassung: 2`.
  recht := case when coalesce((l.schnappschuss ->> 'fassung')::integer, 1) >= 2 then l.schnappschuss -> 'recht' end;
  verbraucher := coalesce((recht ->> 'verbraucher')::boolean, false);
  braucht_gelesen := recht is not null
    and (jsonb_typeof(recht -> 'agb') = 'object' or (verbraucher and jsonb_typeof(recht -> 'belehrung') = 'string'));
  if p_recht_pruefen and recht is not null then
    if braucht_gelesen and p_gelesen is not true then
      raise exception 'Bitte bestätigen, dass Sie die Rechtstexte gelesen haben' using errcode = '22023';
    end if;
    if verbraucher and (email is null or not app.mailadresse_gueltig(email)) then
      raise exception 'Bitte Ihre E-Mail-Adresse angeben — dorthin geht die Bestätigung' using errcode = '22023';
    end if;
  end if;
  if email is not null and not app.mailadresse_gueltig(email) then
    raise exception '„%“ ist keine gültige E-Mail-Adresse', left(email, 80) using errcode = '22023';
  end if;

  von := 'Kunde über Link: ' || name;
  select coalesce(jsonb_object_agg(x.id::text, to_jsonb(x)), '{}'::jsonb) into vorher
    from public.quotes x
   where x.id in (select app.angebot_fassungen(q.id)) and x.id <> q.id and x.status in ('Entwurf', 'Versendet');
  quote_alt := to_jsonb(q);
  select to_jsonb(p) into projekt_alt from public.projects p
   where p.company_id = q.company_id and p.project_number = q.project_number;
  neue_baustelle := projekt_alt is null;

  nummer := app.angebot_annehmen_kern(q.id, l.praefix, l.abrechnung);

  update public.quotes set angenommen_am = now() where id = q.id;
  update public.quotes x
     set aussteller_stand = app.aussteller_stand(x.company_id)
   where x.id in (select (k)::uuid from jsonb_object_keys(vorher) k)
     and x.status = 'Ersetzt' and x.aussteller_stand is null
     and (vorher -> x.id::text ->> 'status') = 'Entwurf';

  update public.angebot_links a
     set angenommen_am = now(), angenommen_name = name, angenommen_unterschrift = p_unterschrift,
         angenommen_email = email,
         rechtstexte_gelesen = case when p_recht_pruefen and recht is not null then coalesce(p_gelesen, false) end,
         vorzeitig_verlangt = case when p_recht_pruefen and verbraucher then coalesce(p_verlangt, false) end
   where a.id = l.id
  returning * into l;

  select * into projekt from public.projects p where p.company_id = q.company_id and p.project_number = nummer;
  if neue_baustelle then
    perform app.journal_kunde_ueber_link('baustelle', null, to_jsonb(projekt), null, 'angelegt', von);
  else
    -- A3: ein Nachtrag über den Link — das gewachsene Budget (und ein Wiederöffnen) steht im Journal der Baustelle.
    perform app.journal_kunde_ueber_link('baustelle', projekt_alt, to_jsonb(projekt),
      array['estimated_hours', 'status'], 'geaendert', von);
  end if;
  select * into q from public.quotes where id = q.id;
  perform app.journal_kunde_ueber_link('angebot', quote_alt, to_jsonb(q), array['status', 'project_number', 'nachtrag'], 'geaendert', von);
  for f in
    select x.* from public.quotes x
     where x.id in (select (k)::uuid from jsonb_object_keys(vorher) k)
     order by x.id
  loop
    perform app.journal_kunde_ueber_link('angebot', vorher -> f.id::text, to_jsonb(f), array['status'], 'geaendert', von);
  end loop;

  perform app.push_anstossen(jsonb_build_object(
    'quelle', 'angebot', 'art', 'link-entschieden',
    'zeile', jsonb_build_object('id', l.id, 'company_id', l.company_id)));

  -- Die Edge Function braucht die Kennung für die Bestätigung; dem Kunden gibt sie sie nicht weiter.
  return app.angebot_link_antwort(l, 'angenommen') || jsonb_build_object('neu', true)
    || case when p_recht_pruefen then jsonb_build_object('link_id', l.id) else '{}'::jsonb end;
end;
$$;
revoke all on function app.angebot_link_annehmen_kern(text, text, text, boolean, text, boolean, boolean, boolean) from public, anon, authenticated;

/* Die bisherige Annahme (vier Angaben) — für eine noch laufende ältere Edge Function. */
create or replace function public.angebot_link_annehmen(p_hash text, p_name text, p_unterschrift text, p_bestaetigt boolean)
returns jsonb
  language sql
  security definer
  set search_path = ''
as $$
  select app.angebot_link_annehmen_kern(p_hash, p_name, p_unterschrift, p_bestaetigt, null, null, null, false)
$$;
revoke all on function public.angebot_link_annehmen(text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.angebot_link_annehmen(text, text, text, boolean) to service_role;

/* NEU: die Annahme mit E-Mail, „gelesen“ und Verlangen nach § 10 FAGG. */
create or replace function public.angebot_link_annehmen(
  p_hash text, p_name text, p_unterschrift text, p_bestaetigt boolean,
  p_email text, p_gelesen boolean, p_verlangt boolean)
returns jsonb
  language sql
  security definer
  set search_path = ''
as $$
  select app.angebot_link_annehmen_kern(p_hash, p_name, p_unterschrift, p_bestaetigt, p_email, p_gelesen, p_verlangt, true)
$$;
revoke all on function public.angebot_link_annehmen(text, text, text, boolean, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.angebot_link_annehmen(text, text, text, boolean, text, boolean, boolean) to service_role;

/*
  DIE RÜCKTRITTSFUNKTION (§ 13a FAGG): „Vertrag widerrufen“ → Name, E-Mail →
  „Widerruf bestätigen“. Nur mit dem Schlüssel des Links (die Edge Function
  ruft mit dem Dienstschlüssel, wie bei Annahme und Ablehnung), im
  Rate-Limit des Links, nur bei Verbrauchern mit Rechtstexten und solange die
  Frist läuft. Ein zweiter Widerruf ändert nichts. Das Angebot bleibt
  „Angenommen“ und die Baustelle steht — das Büro nimmt die Annahme zurück
  (Startseite, Angebot); nichts wird still gelöscht.
*/
create or replace function public.angebot_link_vertrag_widerrufen(p_hash text, p_name text, p_email text)
returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  l public.angebot_links;
  q public.quotes;
  zustand text;
  name text := btrim(coalesce(p_name, ''));
  email text := btrim(coalesce(p_email, ''));
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select * into l from public.angebot_links where schluessel_hash = p_hash;
  if l.id is null then
    return null;
  end if;
  perform app.angebot_fassungen_sperren(l.quote_id);
  select * into l from public.angebot_links where id = l.id for update;
  select * into q from public.quotes where id = l.quote_id;
  zustand := app.angebot_link_kundensicht(l, q);
  if zustand is null then
    return null;
  end if;
  if not app.angebot_link_anfrage_zaehlen(l.id) then
    return jsonb_build_object('zustand', 'zu_viele');
  end if;
  if zustand = 'vertrag_widerrufen' then
    return app.angebot_link_antwort(l, zustand) || jsonb_build_object('neu', false);
  end if;
  if zustand not in ('angenommen', 'zurueckgenommen') or app.angebot_link_widerruf_bis(l) is null then
    raise exception 'Über diese Seite lässt sich der Vertrag nicht (mehr) widerrufen — bitte wenden Sie sich an den Betrieb'
      using errcode = '55000';
  end if;
  if char_length(name) < 2 or char_length(name) > 120 then
    raise exception 'Bitte den Namen angeben (2 bis 120 Zeichen)' using errcode = '22023';
  end if;
  if not app.mailadresse_gueltig(email) then
    raise exception 'Bitte Ihre E-Mail-Adresse angeben — dorthin geht die Eingangsbestätigung' using errcode = '22023';
  end if;

  update public.angebot_links a
     set vertrag_widerrufen_am = now(), widerruf_name = name, widerruf_email = email
   where a.id = l.id
  returning * into l;

  perform app.push_anstossen(jsonb_build_object(
    'quelle', 'angebot', 'art', 'link-entschieden',
    'zeile', jsonb_build_object('id', l.id, 'company_id', l.company_id)));
  return app.angebot_link_antwort(l, 'vertrag_widerrufen') || jsonb_build_object('neu', true, 'link_id', l.id);
end;
$$;
revoke all on function public.angebot_link_vertrag_widerrufen(text, text, text) from public, anon, authenticated;
grant execute on function public.angebot_link_vertrag_widerrufen(text, text, text) to service_role;

/* Die AGB-Datei eines Links — für den Kunden, mit dem Schlüssel; zählt im Rate-Limit des Links. */
create or replace function public.angebot_link_agb(p_hash text) returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  l public.angebot_links;
  q public.quotes;
  d public.annahme_agb_dateien;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select * into l from public.angebot_links where schluessel_hash = p_hash;
  if l.id is null then
    return null;
  end if;
  select * into q from public.quotes where id = l.quote_id;
  if app.angebot_link_kundensicht(l, q) is null or app.angebot_link_kundensicht(l, q) = 'neuere_fassung' then
    return null;
  end if;
  if not app.angebot_link_anfrage_zaehlen(l.id) then
    return jsonb_build_object('zustand', 'zu_viele');
  end if;
  select * into d from public.annahme_agb_dateien x
   where x.company_id = l.company_id and x.sha256 = l.schnappschuss -> 'recht' -> 'agb' -> 'pdf' ->> 'sha256';
  if d.id is null then
    return null;
  end if;
  return jsonb_build_object('zustand', 'agb', 'name', d.name, 'inhalt', encode(d.inhalt, 'base64'));
end;
$$;
revoke all on function public.angebot_link_agb(text) from public, anon, authenticated;
grant execute on function public.angebot_link_agb(text) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Bestätigung und Eingangsbestätigung über den Belegversand
-- ---------------------------------------------------------------------------

alter table public.beleg_versand drop constraint if exists beleg_versand_art_check;
alter table public.beleg_versand add constraint beleg_versand_art_check
  check (art in ('rechnung', 'angebot', 'mahnung', 'annahme', 'widerruf'));

-- Bestätigung und Eingangsbestätigung liest, wer die Angebote liest — wie das Angebot selbst.
drop policy if exists beleg_versand_lesen on public.beleg_versand;
create policy beleg_versand_lesen on public.beleg_versand
  for select using (
    (company_id = (select app.lesebetrieb())
      and case art
            when 'rechnung' then (select app.ist_buch_oder_spitze())
            when 'mahnung' then (select app.ist_buch_oder_spitze())
            when 'angebot' then (select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze())
            when 'annahme' then (select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze())
            when 'widerruf' then (select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze())
            else false
          end)
    or company_id = (select app.supportbetrieb()));

/* Wer darf die Mail zu diesem Link auslösen? Die Edge Function nach der Entscheidung des Kunden, sonst die Führung des Betriebs. */
create or replace function app.annahme_mail_link(p_link uuid) returns public.angebot_links
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  l public.angebot_links;
begin
  if app.ist_dienst() then
    select * into l from public.angebot_links where id = p_link;
  else
    if app.hat_rolle(array['Projektleiter', 'Geschäftsführung', 'Administrator']) is not true then
      raise exception 'Die Bestätigung sendet die Führung erneut' using errcode = '42501';
    end if;
    select * into l from public.angebot_links where id = p_link and company_id = (select app.lesebetrieb());
  end if;
  if l.id is null then raise exception 'Annahme-Link nicht gefunden' using errcode = 'P0002'; end if;
  return l;
end;
$$;
revoke all on function app.annahme_mail_link(uuid) from public, anon, authenticated;

/*
  Was die Edge Function für Text und PDF der Mail braucht — aus dem
  Schnappschuss und dem Link, nicht aus dem, was ein Browser schickt.
*/
create or replace function public.annahme_mail_daten(p_link uuid, p_art text) returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  l public.angebot_links;
  c public.companies;
  agb public.annahme_agb_dateien;
begin
  -- Die Edge Function nach einer Entscheidung des Kunden, sonst nur die Führung (Prüfung auch in `app.annahme_mail_link`).
  if not app.ist_dienst() and app.hat_rolle(array['Projektleiter', 'Geschäftsführung', 'Administrator']) is not true then
    raise exception 'Die Bestätigung sendet die Führung erneut' using errcode = '42501';
  end if;
  l := app.annahme_mail_link(p_link);
  if p_art is null or p_art not in ('annahme', 'widerruf') then
    raise exception 'Unbekannte Art: annahme oder widerruf' using errcode = '22023';
  end if;
  if l.angenommen_am is null or (p_art = 'widerruf' and l.vertrag_widerrufen_am is null) then
    raise exception 'Zu diesem Link gibt es nichts zu bestätigen' using errcode = '55000';
  end if;
  if coalesce((l.schnappschuss ->> 'fassung')::integer, 1) < 2 then
    raise exception 'Ein Link ohne Rechtstexte bekommt keine Bestätigung per Mail' using errcode = '55000';
  end if;
  select * into c from public.companies where id = l.company_id;
  if p_art = 'annahme' then
    select * into agb from public.annahme_agb_dateien d
     where d.company_id = l.company_id and d.sha256 = l.schnappschuss -> 'recht' -> 'agb' -> 'pdf' ->> 'sha256';
  end if;
  return jsonb_build_object(
    'art', p_art,
    'firma', coalesce(l.schnappschuss -> 'aussteller' ->> 'name', c.name),
    'aussteller', l.schnappschuss -> 'aussteller',
    'angebot', l.schnappschuss -> 'angebot',
    'recht', l.schnappschuss -> 'recht',
    'kunde', l.schnappschuss -> 'kunde',
    'name', l.angenommen_name,
    'angenommenAm', l.angenommen_am,
    'pruefsumme', l.schnappschuss_hash,
    'verlangt', l.vorzeitig_verlangt,
    'fristEnde', app.ruecktritt_frist_ende(l.angenommen_am),
    'widerrufName', l.widerruf_name,
    'widerrufAm', l.vertrag_widerrufen_am,
    'an', case p_art when 'widerruf' then l.widerruf_email else l.angenommen_email end,
    'agbName', agb.name,
    'agbInhalt', case when agb.id is not null then encode(agb.inhalt, 'base64') end);
end;
$$;
revoke all on function public.annahme_mail_daten(uuid, text) from public, anon;
grant execute on function public.annahme_mail_daten(uuid, text) to authenticated, service_role;

/*
  Wie `beleg_versand_vorbereiten`: Antwortadresse, Rate-Limit, Protokoll —
  für die Bestätigung an den Kunden. Blindkopie an die Antwortadresse: so hat
  der Betrieb die Bestätigung in seinem Postfach.
*/
create or replace function public.annahme_mail_vorbereiten(
  p_link uuid, p_art text, p_betreff text, p_anhang_bytes integer, p_anhang_sha256 text)
returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  l public.angebot_links := app.annahme_mail_link(p_link);
  q public.quotes;
  firma public.companies;
  an text;
  wer text;
  neu uuid;
begin
  if p_art is null or p_art not in ('annahme', 'widerruf') then
    raise exception 'Unbekannte Art: annahme oder widerruf' using errcode = '22023';
  end if;
  an := case p_art when 'widerruf' then l.widerruf_email else l.angenommen_email end;
  if l.angenommen_am is null or (p_art = 'widerruf' and l.vertrag_widerrufen_am is null) then
    raise exception 'Zu diesem Link gibt es nichts zu bestätigen' using errcode = '55000';
  end if;
  if an is null or not app.mailadresse_gueltig(an) then
    raise exception 'Der Kunde hat keine E-Mail-Adresse angegeben — die Bestätigung bitte selbst senden' using errcode = '55000';
  end if;
  if p_betreff is null or char_length(btrim(p_betreff)) not between 1 and 200 or p_betreff ~ '[\r\n]' then
    raise exception 'Der Betreff steht in einer Zeile und hat 1 bis 200 Zeichen.' using errcode = '22023';
  end if;
  if p_anhang_bytes is null or p_anhang_bytes not between 1 and 6291456
     or p_anhang_sha256 is null or p_anhang_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception 'Der Anhang ist leer, zu groß oder ohne Prüfsumme.' using errcode = '22023';
  end if;
  select * into q from public.quotes where id = l.quote_id;
  select * into firma from public.companies where id = l.company_id;
  if firma.beleg_mail_antwort is null then
    raise exception 'Bitte zuerst unter Einstellungen → Rechnungsvorgaben eine Antwortadresse für Belege eintragen — dorthin antwortet der Kunde.'
      using errcode = '55000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('beleg_versand:' || l.company_id, 0));
  if (select count(*) from public.beleg_versand v
       where v.company_id = l.company_id and v.angefragt_am > now() - interval '1 hour') >= 100
     or (select count(*) from public.beleg_versand v
          where v.company_id = l.company_id and v.angefragt_am > now() - interval '1 day') >= 400 then
    raise exception 'Zu viele Mails in kurzer Zeit — bitte später noch einmal versuchen.' using errcode = 'P0429';
  end if;
  if (select count(*) from public.beleg_versand v
       where v.quote_id = l.quote_id and v.art = p_art and v.angefragt_am > now() - interval '1 hour') >= 5 then
    raise exception 'Die Bestätigung zu % ging in der letzten Stunde schon fünfmal hinaus — bitte später noch einmal versuchen.', q.quote_number
      using errcode = 'P0429';
  end if;

  wer := case when app.ist_dienst() then 'Kunde über Link: ' || coalesce(case p_art when 'widerruf' then l.widerruf_name end, l.angenommen_name)
              else (select u.name from public.users u where u.id = auth.uid()) end;
  insert into public.beleg_versand
    (company_id, art, quote_id, beleg_nummer, an, kopie_an, betreff, anhang_name, anhang_bytes, anhang_sha256,
     mit_link, von_uid, von_name)
  values
    (l.company_id, p_art, l.quote_id, q.quote_number, array[an], firma.beleg_mail_antwort, btrim(p_betreff),
     (case p_art when 'annahme' then 'Annahme_' else 'Widerruf_' end) || regexp_replace(q.quote_number, '[^A-Za-z0-9._-]', '_', 'g') || '.pdf',
     p_anhang_bytes, p_anhang_sha256, false, case when app.ist_dienst() then null else auth.uid() end, wer)
  returning id into neu;

  return jsonb_build_object(
    'id', neu, 'nummer', q.quote_number, 'firma', coalesce(l.schnappschuss -> 'aussteller' ->> 'name', firma.name),
    'antwort', firma.beleg_mail_antwort, 'kopie', firma.beleg_mail_antwort, 'an', an,
    'dateiname', (select v.anhang_name from public.beleg_versand v where v.id = neu));
end;
$$;
revoke all on function public.annahme_mail_vorbereiten(uuid, text, text, integer, text) from public, anon;
grant execute on function public.annahme_mail_vorbereiten(uuid, text, text, integer, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Für das Büro
-- ---------------------------------------------------------------------------

/*
  Die Links eines Angebots — vom Endstand (Paket 3, A-3), dazu: was der Kunde
  zu den Rechtstexten angegeben hat, ob die Bestätigungen hinausgingen und
  bis wann ein Widerruf möglich ist. Der Schnappschuss selbst bleibt draußen.
*/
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

/*
  WIDERRUFE AUF DER STARTSEITE: der Kunde hat widerrufen, das Angebot ist
  noch „Angenommen“ — bis die Führung die Annahme zurücknimmt. Für alle, die
  Angebote lesen (Führung, Buchhaltung, Spitze).
*/
create or replace function public.angebot_widerrufe_offen() returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
begin
  if not ((select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze())) then
    raise exception 'Das sieht, wer die Angebote liest' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'link', l.id, 'angebot', q.id, 'nummer', q.quote_number, 'kunde', q.customer_name,
             'baustelle', q.project_number, 'baustelle_id', q.project_id,
             'widerrufen_am', l.vertrag_widerrufen_am, 'name', l.widerruf_name)
             order by l.vertrag_widerrufen_am desc), '[]'::jsonb)
      from public.angebot_links l
      join public.quotes q on q.id = l.quote_id
     where l.company_id = (select app.lesebetrieb())
       and l.vertrag_widerrufen_am is not null
       and q.status = 'Angenommen');
end;
$$;
revoke all on function public.angebot_widerrufe_offen() from public, anon;
grant execute on function public.angebot_widerrufe_offen() to authenticated;

/*
  DER FRÜHESTE ARBEITSBEGINN (K-4 Nr. 3): hat ein Verbraucher über den Link
  angenommen, ohne den Beginn vor Fristende zu verlangen, ist erst der Tag
  nach der Rücktrittsfrist sicher — wer früher arbeitet, bekommt bei einem
  Rücktritt nichts bezahlt. Die Planung kann darüber; sie sieht die Warnung.
  Dazu ein Widerruf, solange die Annahme nicht zurückgenommen ist.
  Ohne das Recht, Angebote zu lesen: eine leere Liste (kein Fehler — das
  Einsatzformular fragt nur nach).
*/
create or replace function public.baustelle_ruecktrittsfrist(p_baustelle text) returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  heute date := (now() at time zone 'Europe/Vienna')::date;
begin
  if not coalesce((select app.ist_fuehrung()) or (select app.ist_buch_oder_spitze()), false) then
    return '[]'::jsonb;
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'angebot', q.quote_number, 'angenommen_am', l.angenommen_am,
             'frist_ende', app.ruecktritt_frist_ende(l.angenommen_am),
             'fruehester_beginn', app.ruecktritt_frist_ende(l.angenommen_am) + 1,
             'verlangt', l.vorzeitig_verlangt is true,
             'widerrufen_am', l.vertrag_widerrufen_am)
             order by l.angenommen_am), '[]'::jsonb)
      from public.angebot_links l
      join public.quotes q on q.id = l.quote_id
     where l.company_id = (select app.lesebetrieb())
       and q.company_id = l.company_id
       and q.project_number = p_baustelle
       and q.status = 'Angenommen'
       and (l.schnappschuss -> 'recht' ->> 'verbraucher') = 'true'
       and app.angebot_link_zustand(l, q) in ('angenommen', 'vertrag_widerrufen')
       and (l.vertrag_widerrufen_am is not null
            or (l.vorzeitig_verlangt is not true and heute <= app.ruecktritt_frist_ende(l.angenommen_am))));
end;
$$;
revoke all on function public.baustelle_ruecktrittsfrist(text) from public, anon;
grant execute on function public.baustelle_ruecktrittsfrist(text) to authenticated;

/*
  Push an die Führung — wie bisher genau einmal je Entscheidung; dazu genau
  einmal je Widerruf (`widerruf_gemeldet_am`). Die Edge Function `push-melden`
  setzt den Titel aus `entscheidung` zusammen: „Angebot … widerrufen“.
*/
create or replace function public.push_angebot_link(p_link uuid) returns jsonb
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  l public.angebot_links;
  q public.quotes;
  entscheidung text;
  name text;
begin
  select * into l from public.angebot_links a where a.id = p_link for update;
  if l.id is null then
    return null;
  end if;
  if l.vertrag_widerrufen_am is not null and l.widerruf_gemeldet_am is null then
    update public.angebot_links a
       set widerruf_gemeldet_am = now(), gemeldet_am = coalesce(a.gemeldet_am, now())
     where a.id = l.id;
    entscheidung := 'widerrufen';
    name := l.widerruf_name;
  elsif l.gemeldet_am is null and (l.angenommen_am is not null or l.abgelehnt_am is not null) then
    update public.angebot_links a set gemeldet_am = now() where a.id = l.id;
    entscheidung := case when l.angenommen_am is not null then 'angenommen' else 'abgelehnt' end;
    name := coalesce(l.angenommen_name, l.abgelehnt_name);
  else
    return null;
  end if;
  select * into q from public.quotes where id = l.quote_id;
  return jsonb_build_object(
    'link', l.id,
    'angebot', q.id,
    'nummer', q.quote_number,
    'entscheidung', entscheidung,
    'name', name,
    'belegschaft', (
      select coalesce(jsonb_agg(jsonb_build_object('uid', u.id, 'role', u.role, 'active', u.active)), '[]'::jsonb)
        from public.users u where u.company_id = l.company_id));
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Datenauskunft und Löschung (Textersatz auf dem Endstand)
-- ---------------------------------------------------------------------------

do $migration$
declare
  quelle text;
  alt_teil constant text := $a$'abgelehnt_grund', a.abgelehnt_grund, 'pruefsumme', a.schnappschuss_hash)$a$;
  neu_teil constant text := $a$'abgelehnt_grund', a.abgelehnt_grund, 'pruefsumme', a.schnappschuss_hash,
                 -- K-4: E-Mail, Rechtstexte, Verlangen und Widerruf über den Link.
                 'angenommen_email', a.angenommen_email, 'rechtstexte_gelesen', a.rechtstexte_gelesen,
                 'vorzeitig_verlangt', a.vorzeitig_verlangt, 'vertrag_widerrufen_am', a.vertrag_widerrufen_am,
                 'widerruf_name', a.widerruf_name, 'widerruf_email', a.widerruf_email)$a$;
  loesch_alt constant text := $a$      if ganz then
        delete from public.customers c where c.id = p_id;$a$;
  loesch_neu constant text := $a$      -- K-4: die E-Mail-Adressen an seinen Annahme-Links; Name und Zeitpunkte bleiben als Nachweis neben dem Angebot.
      update public.angebot_links a
         set angenommen_email = null, widerruf_email = null
        from public.quotes q
       where q.id = a.quote_id
         and a.company_id = betrieb
         and (a.angenommen_email is not null or a.widerruf_email is not null)
         and (q.customer_id = p_id
              or (q.customer_id is null and lower(btrim(q.customer_name)) = lower(btrim(kunde.name))));
      if ganz then
        delete from public.customers c where c.id = p_id;$a$;
begin
  quelle := pg_get_functiondef('public.person_auskunft(text,uuid,integer)'::regprocedure);
  if position('''angenommen_email'', a.angenommen_email' in quelle) = 0 then
    if position(alt_teil in quelle) = 0 then
      raise exception 'person_auskunft: Stelle der Annahme-Links fehlt';
    end if;
    execute replace(quelle, alt_teil, neu_teil);
  end if;

  quelle := pg_get_functiondef('public.person_loeschen(text,uuid,boolean)'::regprocedure);
  if position('set angenommen_email = null, widerruf_email = null' in quelle) = 0 then
    if position(loesch_alt in quelle) = 0 then
      raise exception 'person_loeschen: Stelle der Kundenlöschung fehlt';
    end if;
    execute replace(quelle, loesch_alt, loesch_neu);
  end if;
end;
$migration$;
