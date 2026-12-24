/*
  KLÄRFACH: KEINE UNTERSCHRIFT FÄLLT MEHR WEG (Durchsicht Dezember 2026,
  Bericht 4 Fund 2, Bericht 3 Verdacht 1).

  Lag derselbe Schein abgelehnt auf zwei Geräten, legte
  `schein_klaerfall_melden` beide Meldungen zu EINEM Fall zusammen — nach der
  `folge` der Vorgänge. Die zählt je Gerät ab 1: trugen zwei verschiedene
  Vorgänge zufällig dieselbe, blieb einer übrig. Danach nahm das andere Gerät
  seine Kopie weg, und eine Kundenunterschrift gab es nirgends mehr. Dazu
  gehörte der Fall weiter nur der ersten Person; die zweite sah ihn nicht.

  Unterschriften sind Beweismittel, deshalb im Zweifel ZWEI FÄLLE statt eines
  verworfenen Vorgangs: ein Fall je Person, und für dieselbe Person ein
  eigener je Gerät, sobald sich die Vorgänge widersprechen. Das wiederholte
  oder ergänzte Melden derselben Kopie trifft weiter denselben Fall. Jeder
  Fall bleibt so in sich stimmig — „Unverändert erneut senden“ rechnet die
  Prüfsumme über genau einen Stand.

  GLEICHE SIGNATUR, alte App-Fassungen melden weiter wie bisher. Bestehende
  Fälle bleiben, wie sie sind: was dort schon weggefallen ist, lässt sich
  nicht zurückholen.
*/

-- Bisher eindeutig je Schein — jetzt nur noch zum Finden.
drop index if exists public.schein_klaerfaelle_offen;
create index if not exists schein_klaerfaelle_offen_schein
  on public.schein_klaerfaelle (company_id, schein_id) where erledigt_am is null;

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

  -- Zwei gleichzeitige erste Meldungen desselben Scheins nacheinander: sonst legten beide einen Fall an.
  perform pg_advisory_xact_lock(hashtextextended('schein_klaerfall|' || betrieb || '|' || p_schein::text, 0));

  /*
    ERGÄNZT WIRD NUR DER EIGENE FALL, UND NUR OHNE WIDERSPRUCH. Die Folge
    zählt je Gerät ab 1: steht unter derselben Folge ein Vorgang mit anderem
    Zeitpunkt, stammt er von einem anderen Gerät — dann wird es ein eigener
    Fall. Zuerst kommt der Fall, der schon einen dieser Vorgänge trägt
    (dieselbe Kopie, nach verlorener Antwort oder ergänzt).
  */
  select * into fall from public.schein_klaerfaelle k
   where k.company_id = betrieb and k.schein_id = p_schein and k.erledigt_am is null
     and k.gemeldet_von = ich
     and not exists (
       select 1 from jsonb_array_elements(k.vorgaenge) da
         join jsonb_array_elements(p_vorgaenge) neu on neu ->> 'folge' = da ->> 'folge'
        where neu ->> 'angelegt' is distinct from da ->> 'angelegt')
   order by exists (
       select 1 from jsonb_array_elements(k.vorgaenge) da
         join jsonb_array_elements(p_vorgaenge) neu
           on neu ->> 'folge' = da ->> 'folge' and neu ->> 'angelegt' = da ->> 'angelegt') desc,
     k.gemeldet_am desc
   limit 1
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
               from (select distinct on (coalesce(e ->> 'folge', e::text), e ->> 'angelegt') e as v
                       from jsonb_array_elements(k.vorgaenge || p_vorgaenge) e
                      order by coalesce(e ->> 'folge', e::text), e ->> 'angelegt') x),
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

/*
  Aus `schein_unterschreiben`: der Schein ist angekommen — sein Fall wird
  abgelegt. Seit es mehrere offene Fälle geben kann, NUR der eigene, der
  genau diese Unterschrift trägt (oder noch gar keine): ein Fall mit einer
  anderen Unterschrift, vom zweiten Gerät oder einer anderen Person, bleibt
  offen, bis ihn jemand ansieht und ablegt.
*/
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
   where k.company_id = app.betrieb() and k.schein_id = p_schein and k.erledigt_am is null
     and k.gemeldet_von = (select auth.uid())
     and coalesce((
           select v -> 'daten' -> 'parameter' -> 'p_kunde' ->> 'geraetZeit'
             from jsonb_array_elements(k.vorgaenge) v
            where v -> 'daten' ->> 'funktion' = 'schein_unterschreiben'
            order by (v ->> 'folge')::numeric desc nulls last limit 1), '')
         in ('', (select coalesce(w.unterschrift_kunde ->> 'geraetZeit', '') from public.work_sheets w where w.id = p_schein));
end;
$function$;

revoke all on function app.klaerfall_schliessen(uuid, text) from public, anon;
grant execute on function app.klaerfall_schliessen(uuid, text) to authenticated;
