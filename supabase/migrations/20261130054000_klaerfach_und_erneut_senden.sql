/*
  NICHT ANGEKOMMENE SCHEINE: KLÄRFACH DES BETRIEBS UND „UNVERÄNDERT ERNEUT
  SENDEN“ (Durchsicht 23.11.2026, Paket 5 nach der Kanzlei-Recherche
  `docs/durchsicht-2026-11-23/umsetzung/kanzlei-recherche.md`, K-6 und K-7;
  Entscheidung des Auftraggebers vom 29.11.2026).

  K-6, KLÄRFACH. Ein Schein, den der Server endgültig ablehnt, lag bisher nur
  auf dem Gerät des Monteurs (Paket 5, P-1). K-6 empfiehlt: am Gerät nur so
  lange wie nötig — bis er den Server erreicht hat, als normaler Schein oder
  hier im Klärfach des Betriebs. Danach geht die Kopie vom Gerät. Gespeichert
  wird, was das Gerät gesichert hat: die Vorgänge des Scheins (Kopf, Zeiten,
  Material, Fotos, beide Unterschriften mit Gerätezeit) und der Grund der
  Ablehnung. Nie still gelöscht: „erledigt“ legt ab, die Zeile bleibt
  (Art. 17 Abs 3 lit e DSGVO — die Unterschrift ist nicht wiederholbar).

  - Schreiben nur über `schein_klaerfall_melden` (jedes angemeldete Mitglied
    des Betriebs, für die eigenen Vorgänge — auch nach einem Rollenwechsel,
    gerade dann) und `schein_klaerfall_erledigen` (wer gemeldet hat, die
    Buchhaltung, die Führung).
  - Lesen: wer gemeldet hat — sonst ließe sich der eigene Schein nicht mehr
    ansehen, als PDF ausgeben, wieder aufnehmen oder erneut senden, sobald
    die Kopie vom Gerät gegangen ist —, die Buchhaltung und die Spitze (K-6:
    „Lesen Büro/Spitze“) sowie die Projektleitung, die jeden Schein schreiben
    darf (`app.schein_schreibt`). Der Supportzugang liest hier nichts
    (`support_niemals`): Kundenunterschriften eines abgelehnten Scheins sind
    keine Betriebsübersicht.
  - Datenauskunft (Mitarbeiter: was er gemeldet hat; Kunde: Fälle mit seinem
    Namen samt seiner Unterschrift) und Löschung einer Person (Mitarbeiter:
    Kennung und Name weg, der Fall bleibt als Beleg; Kunde: aufbewahrt wie
    seine Scheine) — als Textersatz in `person_auskunft` und `person_loeschen`.

  K-7, „UNVERÄNDERT ERNEUT SENDEN“. Das Gerät rechnet beim Unterschreiben die
  Prüfsumme über den unterschriebenen Inhalt (dieselbe Formel wie
  `app.schein_hash`, `shared/scheinHash.ts`) und legt sie zum Vorgang. Beim
  erneuten Senden geht sie mit (`p_geraet_pruefsumme`, `p_erneut`); die
  Datenbank rechnet nach und weist ab, wenn der Schein seit der Unterschrift
  verändert wurde. Die Gerätezeit der Unterschrift bleibt; „eingegangen am“
  ist wie bisher `unterschrieben_am` (Server), dazu hält `erneut_gesendet`
  fest: wann, erster Versuch, abgelehnt wegen. Ein offener Klärfall dieses
  Scheins wird dabei abgelegt.

  `schein_unterschreiben` bekommt zwei Parameter mit Vorgabe `null` — eine
  ältere App ruft weiter mit dreien (Regel 14). Dafür wird die Funktion neu
  angelegt (`drop` + `create`; eine zweite Fassung daneben machte den Aufruf
  mit drei Parametern mehrdeutig); die Rechte werden wiederholt.

  ALTDATEN: unberührt. Bestehende Scheine bekommen die beiden neuen Spalten
  leer; nichts wird nachgerechnet.
*/

alter table public.work_sheets
  add column if not exists geraet_pruefsumme text,
  add column if not exists erneut_gesendet jsonb;

comment on column public.work_sheets.geraet_pruefsumme is
  'K-7: die Prüfsumme, die das Gerät beim Unterschreiben gerechnet hat — nur beim unverändert erneut gesendeten Schein';
comment on column public.work_sheets.erneut_gesendet is
  'K-7: {am, erster_versuch, abgelehnt_wegen} — der Schein kam erst mit einem erneuten Senden an';

create table if not exists public.schein_klaerfaelle (
  id uuid primary key default gen_random_uuid(),
  company_id text not null references public.companies(id) on delete cascade,
  schein_id uuid not null,
  gemeldet_von uuid,
  gemeldet_von_name text,
  baustelle text,
  kunde_id uuid,
  kunde_name text,
  datum date,
  grund text not null,
  vorgaenge jsonb not null check (jsonb_typeof(vorgaenge) = 'array'),
  geraet_pruefsumme text,
  erster_versuch timestamptz,
  gemeldet_am timestamptz not null default now(),
  aktualisiert_am timestamptz not null default now(),
  erledigt_am timestamptz,
  erledigt_von_name text,
  erledigt_wie text check (erledigt_wie in ('erneut_gesendet', 'wieder_aufgenommen', 'abgelegt')),
  check ((erledigt_am is null) = (erledigt_wie is null))
);

create index if not exists schein_klaerfaelle_betrieb on public.schein_klaerfaelle (company_id, gemeldet_am desc);
create index if not exists schein_klaerfaelle_melder on public.schein_klaerfaelle (gemeldet_von);
create unique index if not exists schein_klaerfaelle_offen
  on public.schein_klaerfaelle (company_id, schein_id) where erledigt_am is null;

alter table public.schein_klaerfaelle enable row level security;

drop policy if exists schein_klaerfaelle_lesen on public.schein_klaerfaelle;
create policy schein_klaerfaelle_lesen on public.schein_klaerfaelle
  for select to authenticated
  using (
    company_id = (select app.lesebetrieb())
    and ((select app.ist_buch_oder_spitze()) or (select app.ist_fuehrung())
         or gemeldet_von = (select auth.uid()))
  );

revoke all on table public.schein_klaerfaelle from public, anon, authenticated;
grant select on table public.schein_klaerfaelle to authenticated;

drop trigger if exists schein_klaerfaelle_support_niemals on public.schein_klaerfaelle;
create trigger schein_klaerfaelle_support_niemals
  before insert or update or delete on public.schein_klaerfaelle
  for each row execute function app.support_niemals();

drop trigger if exists schein_klaerfaelle_betrieb_fest on public.schein_klaerfaelle;
create trigger schein_klaerfaelle_betrieb_fest
  before update on public.schein_klaerfaelle
  for each row execute function app.betrieb_unveraenderlich();

/*
  Einen nicht angekommenen Schein ins Klärfach legen — oder einen offenen
  Fall desselben Scheins ergänzen (die Vorgänge werden nach ihrer Folge
  zusammengelegt, wie auf dem Gerät).
*/
create or replace function public.schein_klaerfall_melden(
  p_schein uuid,
  p_vorgaenge jsonb,
  p_grund text,
  p_geraet_pruefsumme text default null,
  p_erster_versuch timestamptz default null
)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  betrieb text := app.betrieb();
  ich uuid := (select auth.uid());
  kopf jsonb;
  schein public.work_sheets;
  fall public.schein_klaerfaelle;
  kennung uuid;
begin
  if ich is null or betrieb is null or not app.betriebsmitglied(betrieb) then
    raise exception 'Nicht angemeldet' using errcode = '42501';
  end if;
  if p_schein is null or coalesce(btrim(p_grund), '') = '' then
    raise exception 'Schein und Grund angeben' using errcode = '22023';
  end if;
  if jsonb_typeof(p_vorgaenge) is distinct from 'array'
     or jsonb_array_length(p_vorgaenge) = 0 or jsonb_array_length(p_vorgaenge) > 50 then
    raise exception 'Die Vorgänge des Scheins fehlen oder sind zu viele' using errcode = '22023';
  end if;
  if octet_length(p_vorgaenge::text) > 4 * 1024 * 1024 then
    raise exception 'Der Schein ist zu groß für das Klärfach' using errcode = '54000';
  end if;
  -- Nur die Vorgänge DIESES Scheins, nur Aufrufe am Schein — und nur die eigenen.
  if exists (
    select 1 from jsonb_array_elements(p_vorgaenge) v
     where v ->> 'zeile' is distinct from p_schein::text
        or v ->> 'tabelle' is distinct from 'work_sheets'
        or (v ->> 'uid' is not null and v ->> 'uid' <> ich::text)) then
    raise exception 'Das Klärfach nimmt nur die eigenen Vorgänge dieses Scheins an' using errcode = '42501';
  end if;

  -- Wofür der Fall steht: der jüngste Kopf vom Gerät, sonst der Stand am Server.
  select v -> 'daten' -> 'parameter' -> 'p_kopf' into kopf
    from jsonb_array_elements(p_vorgaenge) v
   where v -> 'daten' ->> 'funktion' = 'schein_speichern'
     and jsonb_typeof(v -> 'daten' -> 'parameter' -> 'p_kopf') = 'object'
   order by (v ->> 'folge')::numeric desc nulls last
   limit 1;
  select * into schein from public.work_sheets w where w.id = p_schein and w.company_id = betrieb;

  select * into fall from public.schein_klaerfaelle k
   where k.company_id = betrieb and k.schein_id = p_schein and k.erledigt_am is null
   for update;

  if fall.id is null then
    insert into public.schein_klaerfaelle (
      company_id, schein_id, gemeldet_von, gemeldet_von_name, baustelle, kunde_id, kunde_name, datum,
      grund, vorgaenge, geraet_pruefsumme, erster_versuch)
    values (
      betrieb, p_schein, ich, (select u.name from public.users u where u.id = ich),
      coalesce(kopf ->> 'project_number', schein.project_number),
      coalesce(nullif(kopf ->> 'customer_id', '')::uuid, schein.customer_id),
      coalesce(kopf ->> 'customer_name', schein.customer_name),
      coalesce(nullif(kopf ->> 'datum', '')::date, schein.datum),
      btrim(p_grund), p_vorgaenge, p_geraet_pruefsumme, p_erster_versuch)
    returning id into kennung;
  else
    update public.schein_klaerfaelle k
       set vorgaenge = (
             select coalesce(jsonb_agg(x.v order by (x.v ->> 'folge')::numeric nulls last), '[]'::jsonb)
               from (select distinct on (coalesce(e ->> 'folge', e::text)) e as v
                       from jsonb_array_elements(k.vorgaenge || p_vorgaenge) e
                      order by coalesce(e ->> 'folge', e::text)) x),
           grund = btrim(p_grund),
           geraet_pruefsumme = coalesce(p_geraet_pruefsumme, k.geraet_pruefsumme),
           erster_versuch = least(k.erster_versuch, p_erster_versuch),
           baustelle = coalesce(kopf ->> 'project_number', k.baustelle),
           kunde_id = coalesce(nullif(kopf ->> 'customer_id', '')::uuid, k.kunde_id),
           kunde_name = coalesce(kopf ->> 'customer_name', k.kunde_name),
           datum = coalesce(nullif(kopf ->> 'datum', '')::date, k.datum),
           aktualisiert_am = now()
     where k.id = fall.id;
    kennung := fall.id;
  end if;
  return kennung;
end;
$function$;

revoke all on function public.schein_klaerfall_melden(uuid, jsonb, text, text, timestamptz) from public, anon;
grant execute on function public.schein_klaerfall_melden(uuid, jsonb, text, text, timestamptz) to authenticated;

/* Einen Fall ablegen — nie löschen. */
create or replace function public.schein_klaerfall_erledigen(p_id uuid, p_wie text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  betrieb text := app.betrieb();
  ich uuid := (select auth.uid());
  fall public.schein_klaerfaelle;
begin
  if ich is null or betrieb is null or not app.betriebsmitglied(betrieb) then
    raise exception 'Nicht angemeldet' using errcode = '42501';
  end if;
  if p_wie not in ('erneut_gesendet', 'wieder_aufgenommen', 'abgelegt') then
    raise exception 'Unbekannte Erledigung: %', p_wie using errcode = '22023';
  end if;
  select * into fall from public.schein_klaerfaelle k where k.id = p_id and k.company_id = betrieb for update;
  if fall.id is null then
    raise exception 'Diesen Klärfall gibt es nicht' using errcode = 'P0002';
  end if;
  if fall.gemeldet_von is distinct from ich
     and coalesce(app.ist_buch_oder_spitze(), false) is not true
     and coalesce(app.ist_fuehrung(), false) is not true then
    raise exception 'Ablegen kann, wer ihn gemeldet hat, die Buchhaltung oder die Führung' using errcode = '42501';
  end if;
  if fall.erledigt_am is not null then return; end if;
  update public.schein_klaerfaelle
     set erledigt_am = now(), erledigt_wie = p_wie,
         erledigt_von_name = (select u.name from public.users u where u.id = ich)
   where id = p_id;
end;
$function$;

revoke all on function public.schein_klaerfall_erledigen(uuid, text) from public, anon;
grant execute on function public.schein_klaerfall_erledigen(uuid, text) to authenticated;

/* Aus `schein_unterschreiben` (Rechte des Aufrufers): den offenen Fall eines angekommenen Scheins ablegen. */
create or replace function app.klaerfall_schliessen(p_schein uuid, p_wie text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  update public.schein_klaerfaelle k
     set erledigt_am = now(), erledigt_wie = p_wie,
         erledigt_von_name = (select u.name from public.users u where u.id = (select auth.uid()))
   where k.company_id = app.betrieb() and k.schein_id = p_schein and k.erledigt_am is null;
end;
$function$;

revoke all on function app.klaerfall_schliessen(uuid, text) from public, anon;
grant execute on function app.klaerfall_schliessen(uuid, text) to authenticated;

drop function if exists public.schein_unterschreiben(uuid, jsonb, jsonb);

create or replace function public.schein_unterschreiben(
  p_id uuid,
  p_monteur jsonb,
  p_kunde jsonb,
  p_geraet_pruefsumme text default null,
  p_erneut jsonb default null
)
 returns void
 language plpgsql
 set search_path to ''
as $function$
declare
  getroffen integer;
  am_server text;
begin
  if p_erneut is not null and coalesce(p_geraet_pruefsumme, '') = '' then
    raise exception 'Erneut senden geht nur mit der Prüfsumme vom Unterschreiben' using errcode = '22023';
  end if;

  update public.work_sheets
     set status = 'Unterschrieben',
         unterschrift_monteur = p_monteur,
         unterschrift_kunde = p_kunde,
         unterschrieben_am = now(),
         geraet_pruefsumme = case when p_erneut is not null then p_geraet_pruefsumme end,
         erneut_gesendet = case when p_erneut is not null then jsonb_build_object(
           'am', now(),
           'erster_versuch', p_erneut ->> 'erster_versuch',
           'abgelehnt_wegen', p_erneut ->> 'abgelehnt_wegen') end
   where id = p_id and company_id = app.betrieb();

  get diagnostics getroffen = row_count;
  if getroffen = 0 then
    raise exception 'Diesen Schein gibt es nicht' using errcode = 'P0002';
  end if;

  /*
    K-7: NUR DER UNVERÄNDERTE SCHEIN. Die Datenbank rechnet über den Stand,
    der jetzt eingefroren würde — Inhalt und beide Unterschriften —, mit
    derselben Formel wie das Gerät. Weicht sie ab, geht alles zurück.
  */
  if p_erneut is not null then
    am_server := app.schein_hash(p_id);
    if am_server is distinct from p_geraet_pruefsumme then
      raise exception 'Der Schein wurde seit der Unterschrift verändert — bitte neu unterschreiben lassen.'
        using errcode = '22023';
    end if;
    perform app.klaerfall_schliessen(p_id, 'erneut_gesendet');
  end if;
end;
$function$;

revoke all on function public.schein_unterschreiben(uuid, jsonb, jsonb, text, jsonb) from public, anon;
grant execute on function public.schein_unterschreiben(uuid, jsonb, jsonb, text, jsonb) to authenticated, service_role;

/*
  DATENAUSKUNFT UND LÖSCHUNG EINER PERSON — als Textersatz am Endstand
  (Regel 13). Wiederholt einspielbar: steht `schein_klaerfaelle` schon darin,
  bleibt die Funktion, wie sie ist.
*/
do $textersatz$
declare
  quelle text;
  marke text;
  zahl integer;
begin
  quelle := pg_get_functiondef('public.person_auskunft(text,uuid,integer)'::regprocedure);
  if position('schein_klaerfaelle' in quelle) = 0 then
    marke := $m$    daten := daten || jsonb_build_object('zeitkonto_monatsstaende', ($m$;
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then raise exception 'Datenauskunft: Einfügestelle (Mitarbeiter) % mal gefunden', zahl; end if;
    quelle := replace(quelle, marke, $neu$    -- K-6: nicht angekommene Scheine, die sie gemeldet hat (Klärfach).
    daten := daten || jsonb_build_object('scheine_nicht_angekommen', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'schein', k.schein_id, 'baustelle', k.baustelle, 'datum', k.datum, 'grund', k.grund,
               'gemeldet_am', k.gemeldet_am, 'erledigt_am', k.erledigt_am, 'erledigt_wie', k.erledigt_wie)
               order by k.gemeldet_am), '[]'::jsonb)
        from public.schein_klaerfaelle k where k.company_id = betrieb and k.gemeldet_von = p_id));

$neu$ || marke);

    marke := $m$    ergebnis := jsonb_build_object(
      'art', 'kunde',$m$;
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then raise exception 'Datenauskunft: Einfügestelle (Kunde) % mal gefunden', zahl; end if;
    quelle := replace(quelle, marke, $neu$    -- K-6: nicht angekommene Scheine mit seinem Namen, samt seiner Unterschrift (Klärfach).
    daten := daten || jsonb_build_object('scheine_nicht_angekommen', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'schein', k.schein_id, 'baustelle', k.baustelle, 'datum', k.datum, 'grund', k.grund,
               'gemeldet_am', k.gemeldet_am, 'erledigt_am', k.erledigt_am,
               'unterschrift_kunde', (
                 select v -> 'daten' -> 'parameter' -> 'p_kunde' from jsonb_array_elements(k.vorgaenge) v
                  where v -> 'daten' ->> 'funktion' = 'schein_unterschreiben'
                  order by (v ->> 'folge')::numeric desc nulls last limit 1))
               order by k.gemeldet_am), '[]'::jsonb)
        from public.schein_klaerfaelle k
       where k.company_id = betrieb
         and (k.kunde_id = p_id
              or (k.kunde_id is null and lower(btrim(k.kunde_name)) = lower(btrim(kunde.name))))));

$neu$ || marke);
    execute quelle;
  end if;

  quelle := pg_get_functiondef('public.person_loeschen(text,uuid,boolean)'::regprocedure);
  if position('schein_klaerfaelle' in quelle) = 0 then
    marke := $m$      'geburtsdatum', (select count(*) from public.geburtsdaten g$m$;
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then raise exception 'Personenlöschung: Einfügestelle (Zählung) % mal gefunden', zahl; end if;
    quelle := replace(quelle, marke, $neu$      -- K-6: von ihr gemeldete Klärfälle — Kennung und Name gehen, der Fall bleibt als Beleg.
      'scheine_nicht_angekommen', (select count(*) from public.schein_klaerfaelle k
                                    where k.company_id = betrieb and k.gemeldet_von = p_id),
$neu$ || marke);

    marke := $m$      delete from public.geburtsdaten g where g.company_id = betrieb and g.user_id = p_id;$m$;
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then raise exception 'Personenlöschung: Einfügestelle (Löschen) % mal gefunden', zahl; end if;
    quelle := replace(quelle, marke, marke || $neu$
      update public.schein_klaerfaelle k set gemeldet_von = null, gemeldet_von_name = 'Gelöschtes Konto'
       where k.company_id = betrieb and k.gemeldet_von = p_id;$neu$);

    marke := $m$        select jsonb_build_object('was', 'Angebote', 'anzahl', count(*),$m$;
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then raise exception 'Personenlöschung: Einfügestelle (Kunde) % mal gefunden', zahl; end if;
    quelle := replace(quelle, marke, $neu$        select jsonb_build_object('was', 'Nicht angekommene Scheine samt Unterschrift (Klärfach)', 'anzahl', count(*),
                                  'bis', max(app.aufbewahrt_bis(coalesce(k.datum, k.gemeldet_am::date))), 'grund', rechtsgrund)
          from public.schein_klaerfaelle k
         where k.company_id = betrieb
           and (k.kunde_id = p_id or lower(btrim(k.kunde_name)) = lower(btrim(kunde.name)))
        union all
$neu$ || marke);
    execute quelle;
  end if;
end;
$textersatz$;

/*
  KUNDEN ZUSAMMENFÜHREN (F9): das Klärfach trägt `kunde_id` — beim
  Zusammenführen wandert der Bezug mit, wie bei den Scheinen. Ohne Eintrag in
  `app.kundenbezug_tabellen()` weigerte sich das Zusammenführen (Wächter
  `app.kundenbezug_unbekannt`), statt den Bezug zu verlieren.
*/
create or replace function app.kundenbezug_tabellen()
 returns text[]
 language sql
 immutable
 set search_path to ''
as $function$
  select array[
    'aenderungsjournal', 'auftragseingaenge', 'invoices', 'liegenschaft_beteiligte', 'projects',
    'quotes', 'schein_klaerfaelle', 'termine', 'uid_pruefungen', 'wartungen', 'work_sheets'
  ]::text[]
$function$;

do $textersatz$
declare
  quelle text;
  marke text;
  zahl integer;
begin
  quelle := pg_get_functiondef('public.kunden_zusammenfuehren(uuid,uuid,jsonb,text)'::regprocedure);
  if position('schein_klaerfaelle' in quelle) = 0 then
    marke := $m$  update public.aenderungsjournal x set kunde_id = p_bleibt where x.company_id = betrieb and x.kunde_id = p_geht;$m$;
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then raise exception 'Zusammenführen: Einfügestelle % mal gefunden', zahl; end if;
    quelle := replace(quelle, marke, marke || $neu$
  -- K-6: der Bezug eines nicht angekommenen Scheins im Klärfach.
  update public.schein_klaerfaelle x set kunde_id = p_bleibt where x.company_id = betrieb and x.kunde_id = p_geht;$neu$);
    execute quelle;
  end if;
end;
$textersatz$;
