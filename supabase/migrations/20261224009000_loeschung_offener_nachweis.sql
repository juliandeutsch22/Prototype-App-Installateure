/*
  EIN OFFENER NACHWEIS BLEIBT BEI DER LÖSCHUNG NICHT LIEGEN (Prüfung
  24.12.2026, Fund 6).

  Zu einem noch nicht entschiedenen Antrag auf Sonderurlaub kann ein Nachweis
  hochgeladen sein — oft eine Bestätigung vom Arzt. Beim Entscheiden wird die
  Datei entfernt. Wurde die Person vorher gelöscht, blieb sie liegen, und die
  Vorschau sagte nichts davon. Jetzt nennt sie die Vorschau unter `vorher`,
  und gelöscht wird erst nach der Entscheidung. Eine Datei kann die Datenbank
  nicht selbst löschen; das tut die App beim Entscheiden.

  Die Auskunft sagt dazu, DASS ein Nachweis gespeichert ist. Der Pfad und die
  Datei bleiben draußen wie bisher.
*/
do $textersatz$
declare
  quelle text;
  marke text;
  zahl integer;
begin
  quelle := pg_get_functiondef('public.person_loeschen(text,uuid,boolean)'::regprocedure);
  if position('nachweis_pfad' in quelle) = 0 then
    marke := $m$
  sofort jsonb;$m$;
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then raise exception 'Personenlöschung: Einfügestelle (Variable) % mal gefunden', zahl; end if;
    quelle := replace(quelle, marke, marke || $neu$
  vorher jsonb;$neu$);

    marke := $m$    if not p_nur_pruefen then
      delete from app.auszug_arbeitsstand a where a.betrieb = (select app.betrieb());
      delete from public.user_prefs p where p.user_id = p_id;$m$;
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then raise exception 'Personenlöschung: Einfügestelle (Löschen) % mal gefunden', zahl; end if;
    quelle := replace(quelle, marke, $neu$    -- Offene Anträge mit hochgeladenem Nachweis: erst das Entscheiden entfernt die Datei.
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

$neu$ || marke);

    marke := $m$'art', 'mitarbeiter', 'person', person.name, 'geloescht', not p_nur_pruefen,$m$;
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then raise exception 'Personenlöschung: Einfügestelle (Bericht) % mal gefunden', zahl; end if;
    quelle := replace(quelle, marke, marke || $neu$
      'vorher', vorher,$neu$);
    execute quelle;
  end if;

  quelle := pg_get_functiondef('public.person_auskunft(text,uuid,integer)'::regprocedure);
  if position('nachweis_gespeichert' in quelle) = 0 then
    marke := $m$jsonb_agg(to_jsonb(f) - array['company_id', 'nachweis_pfad'] order by f.von)$m$;
    zahl := (length(quelle) - length(replace(quelle, marke, ''))) / length(marke);
    if zahl <> 1 then raise exception 'Datenauskunft: Einfügestelle (Sonderurlaub) % mal gefunden', zahl; end if;
    quelle := replace(quelle, marke, $neu$jsonb_agg((to_jsonb(f) - array['company_id', 'nachweis_pfad'])
                 || jsonb_build_object('nachweis_gespeichert', f.nachweis_pfad is not null) order by f.von)$neu$);
    execute quelle;
  end if;
end;
$textersatz$;
