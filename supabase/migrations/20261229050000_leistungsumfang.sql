-- Durchsicht 23.11.2026, A-10: Der vereinbarte Umfang erreicht die Baustelle.
--
-- WAS VORHER WAR: Die Annahme schreibt in die Beschreibung der Baustelle nur
-- die Anmerkungen und „Aus Angebot …“. Die Positionen — vor Ort die Antwort
-- auf „was ist vereinbart?“ — stehen im Angebot, und das lesen wegen der
-- Preise nur Führung und Buchhaltung.
--
-- JETZT gibt diese Funktion die Positionen der ANGENOMMENEN Angebote einer
-- Baustelle (Hauptangebot und Nachträge) heraus: Art, Bezeichnung, Menge,
-- Einheit. Keine Preise, keine Rabatte, keine Summen. `quotes` und
-- `quote_lines` bleiben verschlossen wie bisher.
--
-- WER: dieselbe Regel wie bei den Plänen (`app.baustelle_einsehbar`) — das
-- Büro jede Baustelle des Betriebs, Monteure die, auf denen sie im Team oder
-- eingeteilt sind. Der Support nicht: Angebote sind ihm verschlossen.
--
-- TEXTZEILEN (`art = 'text'`) gehen nicht mit: dort steht am ehesten ein
-- Preis oder eine Absprache mit dem Kunden. Steht ein Preis in der
-- Bezeichnung einer Position, ist er sichtbar — das kann nur, wer das
-- Angebot schreibt, vermeiden (benannte Grenze).

create or replace function public.baustelle_leistungsumfang(p_projekte uuid[])
  returns jsonb
  language plpgsql
  stable
  security definer
  set search_path = ''
as $$
declare
  betrieb text := app.lesebetrieb();
begin
  if auth.uid() is null or betrieb is null or app.betriebsmitglied(betrieb) is not true then
    raise exception 'Kein Zugriff auf die Baustellen dieses Betriebs' using errcode = '42501';
  end if;
  if cardinality(coalesce(p_projekte, '{}')) > 500 then
    raise exception 'Höchstens 500 Baustellen je Anfrage' using errcode = '22023';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'projekt', p.id, 'angebot', q.id, 'nummer', q.quote_number, 'nachtrag', coalesce(q.nachtrag, false),
             'positionen', zeilen.liste)
           order by p.id, coalesce(q.nachtrag, false), q.angenommen_am nulls first, q.quote_number)
      from public.projects p
      join public.quotes q on q.company_id = p.company_id and q.project_id = p.id and q.status = 'Angenommen'
      cross join lateral (
        select jsonb_agg(jsonb_build_object(
                 'art', l.art, 'label', l.label, 'menge', l.qty, 'einheit', l.unit,
                 'arbeitszeit', coalesce(l.ist_arbeitszeit, false), 'materialId', l.material_id) order by l.position) as liste
          from public.quote_lines l
         where l.quote_id = q.id and l.company_id = q.company_id and l.art in ('position', 'titel')) zeilen
     where p.id = any (coalesce(p_projekte, '{}'))
       and p.company_id = betrieb
       and app.baustelle_einsehbar(p.id) is true
       and zeilen.liste is not null), '[]'::jsonb);
end;
$$;

comment on function public.baustelle_leistungsumfang(uuid[]) is
  'A-10: Positionen der angenommenen Angebote ohne Preise, für jeden, der die Baustelle sieht (Regel der Pläne).';

revoke all on function public.baustelle_leistungsumfang(uuid[]) from public, anon;
grant execute on function public.baustelle_leistungsumfang(uuid[]) to authenticated;
