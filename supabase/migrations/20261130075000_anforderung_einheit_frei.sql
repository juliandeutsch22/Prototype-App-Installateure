/*
  NEUER BEFUND ZU PAKET 6 (29.11.2026; dieselbe Lücke wie N-M-1, bei
  Anforderungen): EINE FREI GETIPPTE ANFORDERUNG IN ANDERER EINHEIT ALS DER
  ARTIKEL GLEICHEN NAMENS WIRD ÜBER DIE EINKAUFSLISTE NICHT MEHR ROH GEBUCHT
  UND NICHT UMGESCHRIEBEN.

  Nachgestellt (`anforderungEinheitFrei.test.ts`): „3 Pkg Pressfitting 15“
  ohne Katalogartikel, ein Lagerartikel „Pressfitting 15“ in Stk. „Geliefert“
  fand ihn über den Namen (`app.katalogeintrag_passend` fragt nur, ob die Zahl
  zur Einheit passt), buchte +3 Stk und verknüpfte ihn; `app.anforderung_einheit`
  schrieb die Zeile danach auf „3 Stk“ um. Ebenso „beim Händler abgeholt“.

  FASSUNG „NICHT VERKNÜPFEN“ (wie der freie eigene Posten, N-M-1): ist die
  Anforderung über die Einkaufsliste bestellt (`beschaffung = 'einkauf'`) und
  trägt sie eine andere Einheit als der Artikel gleichen Namens, gilt dieser
  Name nicht als Treffer. Sie kommt als Kommissionsware — liegt bei der
  Anforderung, nicht im Bestand —, die Abholung bucht nichts, und „3 Pkg“
  bleibt „3 Pkg“. Im Bestand ändert sich am Ende nichts, wie heute nach
  Lieferung und Abholung (+3, −3) — nur ohne die falsche Zwischenzahl und ohne
  umgeschriebene Zeile. Eine Menge in der Einheit des Artikels zu erfragen
  (wie beim Posten) wäre hier falsch: die Abholung bucht die Zahl der
  Anforderung wieder ab, und die Ware geht ohnehin auf die Baustelle.

  NICHT GEÄNDERT: dieselbe Anforderung in der Einheit des Artikels oder ohne
  Einheit (verknüpft und gebucht wie bisher); eine freie Anforderung, die
  direkt aus dem Regal abgeholt wird (`beschaffung` „lager“ oder offen) —
  dort fehlte die richtige Menge auch vorher, und sie zu erfragen braucht
  eine Frage beim Abholen (benannt in `umsetzung/paket-6.md`). Altdaten: schon
  verknüpfte Zeilen bleiben, wie sie sind.

  Eine Stelle für beide Funktionen (`app.anforderung_katalog`), eingesetzt als
  Textersatz am Endstand von `einkauf_geliefert` und
  `app.anforderung_abschliessen_ganz`.
*/
create or replace function app.anforderung_katalog(a public.material_orders)
 returns uuid
 language sql
 stable security definer
 set search_path to ''
as $function$
  select k.id
    from (select app.katalogeintrag_passend(a.company_id, a.material_name, a.quantity) as id) k
    left join public.materials m on m.id = k.id
   where not coalesce(
           a.beschaffung = 'einkauf'
           and nullif(btrim(coalesce(a.einheit, '')), '') is not null
           and nullif(btrim(coalesce(m.unit, '')), '') is not null
           and app.einheit_norm(a.einheit) is distinct from app.einheit_norm(m.unit),
           false)
$function$;
revoke all on function app.anforderung_katalog(public.material_orders) from public, anon;
-- `einkauf_geliefert` läuft mit den Rechten des Aufrufers.
grant execute on function app.anforderung_katalog(public.material_orders) to authenticated;

do $migration$
declare
  alt_teil text := $t$app.katalogeintrag_passend(a.company_id, a.material_name, a.quantity)$t$;
  neu_teil text := $t$app.anforderung_katalog(a)$t$;
  quelle text;
  f regprocedure;
begin
  foreach f in array array[
    'public.einkauf_geliefert(uuid[], uuid, text, jsonb)'::regprocedure,
    'app.anforderung_abschliessen_ganz(uuid, text, uuid, text)'::regprocedure]
  loop
    quelle := pg_get_functiondef(f);
    if position(neu_teil in quelle) > 0 then
      continue;
    end if;
    if position(alt_teil in quelle) = 0 then
      raise exception '%: Stelle der Namenssuche fehlt', f;
    end if;
    execute replace(quelle, alt_teil, neu_teil);
  end loop;
end;
$migration$;
