/*
  ERSETZEN AUCH AM FEIERTAG UND IM BETRIEBSURLAUB (Durchsicht 23.11.2026, D4-C1).

  `einsatz_umplanen` wies jeden Zieltag ab, an dem Feiertag oder
  Betriebsurlaub ist. Fürs Verschieben ist das richtig: niemand soll einen
  Einsatz aus Versehen auf den 26. Oktober ziehen. Fällt aber beim Notdienst
  am Feiertag jemand aus, steht der Einsatz dort schon, und nur die Person
  wechselt — gerade dann eilt es. Bleibt der Tag, gilt deshalb:
  - Feiertag: kein Grund mehr, abzuweisen;
  - Betriebsurlaub: nur, wer davon ausgenommen ist, springt ein; alle
    anderen haben frei.
  Alles andere (abwesend, ausgetreten, schon auf der Baustelle) prüft die
  Funktion wie bisher; Verschieben und Kopieren bleiben gleich.

  GEZIELTER TEXTERSATZ am Endstand; fehlt eine Stelle, bricht die Migration ab.
*/
do $migration$
declare
  quelle text := pg_get_functiondef('public.einsatz_umplanen(uuid, date, uuid, boolean)'::regprocedure);
  paar text[];
begin
  if position('nur_person boolean' in quelle) > 0 then
    return;
  end if;
  foreach paar slice 1 in array array[
    array[
      E'  tag_text text := to_char(p_datum, ''DD.MM.YYYY'');\n',
      E'  tag_text text := to_char(p_datum, ''DD.MM.YYYY'');\n  -- Der Tag bleibt, nur die Person wechselt (D4-C1).\n  nur_person boolean;\n'],
    array[
      E'  a := b;\n  ruestliste := null;\n',
      E'  a := b;\n  ruestliste := null;\n  nur_person := not coalesce(p_kopieren, false) and a.date = p_datum;\n'],
    array[
      'if exists (select 1 from app.feiertage(p_datum, p_datum)) then',
      'if not nur_person and exists (select 1 from app.feiertage(p_datum, p_datum)) then'],
    array[
      'where bu.company_id = betrieb and p_datum between bu.von and bu.bis limit 1;',
      E'where bu.company_id = betrieb and p_datum between bu.von and bu.bis\n     and not (nur_person and p_user = any (coalesce(bu.ausgenommen, ''{}''))) limit 1;']] loop
    if position(paar[1] in quelle) = 0 then
      raise exception 'einsatz_umplanen: Stelle fehlt: %', paar[1];
    end if;
    quelle := replace(quelle, paar[1], paar[2]);
  end loop;
  execute quelle;
end
$migration$;
